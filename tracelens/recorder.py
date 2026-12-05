"""Lightweight zero-dependency TraceRecorder SDK and @trace_step decorator."""

from __future__ import annotations

import contextvars
import datetime
import functools
import json
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, TypeVar, Union

from .schema import SCHEMA_VERSION, VALID_KINDS, VALID_STATUSES, TraceDocument, TracePolicy, TraceStep

F = TypeVar("F", bound=Callable[..., Any])

_ACTIVE_RECORDER: contextvars.ContextVar[Optional["TraceRecorder"]] = contextvars.ContextVar(
    "tracelens_active_recorder", default=None
)


def _safe_serialize(value: Any, max_chars: int = 1200) -> Any:
    """Convert arbitrary Python objects into JSON-safe payloads without side effects."""
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return value if len(value) <= max_chars else value[: max_chars - 3] + "..."
    if isinstance(value, dict):
        return {str(k): _safe_serialize(v, max_chars=max_chars) for k, v in list(value.items())[:30]}
    if isinstance(value, (list, tuple)):
        return [_safe_serialize(v, max_chars=max_chars) for v in list(value)[:30]]
    text = repr(value)
    return text if len(text) <= max_chars else text[: max_chars - 3] + "..."


class StepHandle:
    """Mutable handle yielded by `TraceRecorder.step(...)` for updating metadata mid-step."""

    def __init__(self, step: TraceStep) -> None:
        self._step = step

    @property
    def step_id(self) -> str:
        return self._step.step_id

    def set_tokens(self, tokens_in: int = 0, tokens_out: int = 0, tokens_cached: int = 0) -> None:
        self._step.tokens_in = max(0, int(tokens_in))
        self._step.tokens_out = max(0, int(tokens_out))
        self._step.tokens_cached = max(0, min(self._step.tokens_in, int(tokens_cached)))

    def set_output(self, output: Any) -> None:
        self._step.output = _safe_serialize(output)

    def set_status(self, status: str) -> None:
        norm = str(status).strip().lower()
        if norm in VALID_STATUSES:
            self._step.status = norm

    def add_tag(self, tag: str) -> None:
        cleaned = str(tag).strip()
        if cleaned and cleaned not in self._step.tags:
            self._step.tags.append(cleaned)


class _StepContext:
    """Context manager recording nested parent/child spans and elapsed milliseconds."""

    def __init__(
        self,
        recorder: "TraceRecorder",
        name: str,
        kind: str = "llm",
        tool_name: Optional[str] = None,
        model: Optional[str] = None,
        tokens_in: int = 0,
        tokens_out: int = 0,
        tokens_cached: int = 0,
        hitl_approved: bool = False,
        input_data: Any = None,
        tags: Optional[List[str]] = None,
        parent_id: Optional[str] = None,
    ) -> None:
        self._recorder = recorder
        self._name = name
        self._kind = kind if kind in VALID_KINDS else "tool"
        self._tool_name = tool_name
        self._model = model
        self._tokens_in = max(0, int(tokens_in))
        self._tokens_out = max(0, int(tokens_out))
        self._tokens_cached = max(0, min(self._tokens_in, int(tokens_cached)))
        self._hitl_approved = bool(hitl_approved)
        self._input_data = _safe_serialize(input_data)
        self._tags = list(tags) if tags else []
        self._explicit_parent = parent_id
        self._start_perf: float = 0.0
        self._step: Optional[TraceStep] = None

    def __enter__(self) -> StepHandle:
        self._start_perf = time.perf_counter()
        start_ms = self._recorder._elapsed_ms(self._start_perf)
        parent = (
            self._explicit_parent
            if self._explicit_parent is not None
            else self._recorder._current_parent_id()
        )
        step_id = self._recorder._next_step_id()
        model_val = self._model if self._model is not None else (
            self._recorder.default_model if self._kind == "llm" else None
        )
        self._step = TraceStep(
            step_id=step_id,
            parent_id=parent,
            name=self._name,
            kind=self._kind,
            status="ok",
            start_ms=start_ms,
            duration_ms=0,
            model=model_val,
            tokens_in=self._tokens_in,
            tokens_out=self._tokens_out,
            tokens_cached=self._tokens_cached,
            tool_name=self._tool_name,
            hitl_approved=self._hitl_approved,
            input=self._input_data,
            output=None,
            tags=self._tags,
        )
        self._recorder._append_step(self._step)
        self._recorder._push_parent(step_id)
        return StepHandle(self._step)

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> bool:
        assert self._step is not None
        elapsed = int(round((time.perf_counter() - self._start_perf) * 1000.0))
        self._step.duration_ms = max(0, elapsed)
        if exc_type is not None:
            self._step.status = "error"
            self._step.output = {
                "error_type": getattr(exc_type, "__name__", str(exc_type)),
                "message": _safe_serialize(str(exc_val), max_chars=300),
            }
        self._recorder._pop_parent(self._step.step_id)
        return False


class TraceRecorder:
    """Context manager for recording agentic workflow executions into TraceLens JSON v1."""

    def __init__(
        self,
        title: str,
        agent_name: str = "agent",
        default_model: str = "gpt-4o",
        category: str = "general",
        summary: str = "",
        policy: Optional[Union[TracePolicy, Dict[str, Any]]] = None,
        trace_id: Optional[str] = None,
    ) -> None:
        self.trace_id = trace_id or f"tr_{uuid.uuid4().hex[:12]}"
        self.title = title
        self.agent_name = agent_name
        self.default_model = default_model
        self.category = category
        self.summary = summary
        if isinstance(policy, TracePolicy):
            self.policy = policy
        elif isinstance(policy, dict):
            self.policy = TracePolicy.from_dict(policy)
        else:
            self.policy = TracePolicy()
        self.started_at = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self._t0 = time.perf_counter()
        self._steps: List[TraceStep] = []
        self._parent_stack: List[str] = []
        self._counter = 0
        self._ctx_token: Optional[contextvars.Token[Optional["TraceRecorder"]]] = None

    def __enter__(self) -> "TraceRecorder":
        self._t0 = time.perf_counter()
        self._ctx_token = _ACTIVE_RECORDER.set(self)
        return self

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> bool:
        if self._ctx_token is not None:
            _ACTIVE_RECORDER.reset(self._ctx_token)
            self._ctx_token = None
        return False

    def _elapsed_ms(self, now_perf: Optional[float] = None) -> int:
        ref = time.perf_counter() if now_perf is None else now_perf
        return max(0, int(round((ref - self._t0) * 1000.0)))

    def _next_step_id(self) -> str:
        self._counter += 1
        return f"s{self._counter}"

    def _current_parent_id(self) -> Optional[str]:
        return self._parent_stack[-1] if self._parent_stack else None

    def _push_parent(self, step_id: str) -> None:
        self._parent_stack.append(step_id)

    def _pop_parent(self, step_id: str) -> None:
        if self._parent_stack and self._parent_stack[-1] == step_id:
            self._parent_stack.pop()

    def _append_step(self, step: TraceStep) -> None:
        self._steps.append(step)

    def step(
        self,
        name: str,
        kind: str = "llm",
        tool_name: Optional[str] = None,
        model: Optional[str] = None,
        tokens_in: int = 0,
        tokens_out: int = 0,
        tokens_cached: int = 0,
        hitl_approved: bool = False,
        input_data: Any = None,
        tags: Optional[List[str]] = None,
        parent_id: Optional[str] = None,
    ) -> _StepContext:
        """Create a timed child span context manager."""
        return _StepContext(
            recorder=self,
            name=name,
            kind=kind,
            tool_name=tool_name,
            model=model,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            tokens_cached=tokens_cached,
            hitl_approved=hitl_approved,
            input_data=input_data,
            tags=tags,
            parent_id=parent_id,
        )

    def record_step(
        self,
        name: str,
        kind: str = "tool",
        status: str = "ok",
        duration_ms: int = 0,
        start_ms: Optional[int] = None,
        parent_id: Optional[str] = None,
        model: Optional[str] = None,
        tokens_in: int = 0,
        tokens_out: int = 0,
        tokens_cached: int = 0,
        tool_name: Optional[str] = None,
        hitl_approved: bool = False,
        input_data: Any = None,
        output_data: Any = None,
        tags: Optional[List[str]] = None,
    ) -> TraceStep:
        """Directly append a completed TraceStep (useful for replay or synthetic instrumentation)."""
        norm_kind = kind if kind in VALID_KINDS else "tool"
        norm_status = status if status in VALID_STATUSES else "ok"
        step = TraceStep(
            step_id=self._next_step_id(),
            parent_id=parent_id if parent_id is not None else self._current_parent_id(),
            name=name,
            kind=norm_kind,
            status=norm_status,
            start_ms=self._elapsed_ms() if start_ms is None else max(0, int(start_ms)),
            duration_ms=max(0, int(duration_ms)),
            model=model if model is not None else (self.default_model if norm_kind == "llm" else None),
            tokens_in=max(0, int(tokens_in)),
            tokens_out=max(0, int(tokens_out)),
            tokens_cached=max(0, min(max(0, int(tokens_in)), int(tokens_cached))),
            tool_name=tool_name,
            hitl_approved=bool(hitl_approved),
            input=_safe_serialize(input_data),
            output=_safe_serialize(output_data),
            tags=list(tags) if tags else [],
        )
        self._steps.append(step)
        return step

    @property
    def steps(self) -> List[TraceStep]:
        return list(self._steps)

    def to_document(self) -> TraceDocument:
        return TraceDocument(
            schema_version=SCHEMA_VERSION,
            trace_id=self.trace_id,
            title=self.title,
            category=self.category,
            summary=self.summary,
            agent_name=self.agent_name,
            default_model=self.default_model,
            started_at=self.started_at,
            policy=self.policy,
            steps=list(self._steps),
        )

    def to_dict(self) -> Dict[str, Any]:
        return self.to_document().to_dict()

    def to_json(self, indent: int = 2) -> str:
        return json.dumps(self.to_dict(), ensure_ascii=False, indent=indent)

    def save(self, path: Union[str, Path]) -> Path:
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(self.to_json(indent=2) + "\n", encoding="utf-8")
        return target


def get_active_recorder() -> Optional[TraceRecorder]:
    """Return the active `TraceRecorder` in the current execution context, if any."""
    return _ACTIVE_RECORDER.get()


def trace_step(
    name: Optional[str] = None,
    kind: str = "tool",
    tool_name: Optional[str] = None,
    model: Optional[str] = None,
    hitl_approved: bool = False,
    tags: Optional[List[str]] = None,
) -> Callable[[F], F]:
    """Decorator that automatically instruments a function when a TraceRecorder is active."""

    def _decorator(func: F) -> F:
        step_name = name or func.__name__
        resolved_tool = tool_name if tool_name is not None else (func.__name__ if kind in ("tool", "retry") else None)

        @functools.wraps(func)
        def _wrapper(*args: Any, **kwargs: Any) -> Any:
            recorder = get_active_recorder()
            if recorder is None:
                return func(*args, **kwargs)
            in_payload: Dict[str, Any] = {}
            if args:
                in_payload["args"] = _safe_serialize(list(args))
            if kwargs:
                in_payload["kwargs"] = _safe_serialize(kwargs)
            with recorder.step(
                name=step_name,
                kind=kind,
                tool_name=resolved_tool,
                model=model,
                hitl_approved=hitl_approved,
                input_data=in_payload or None,
                tags=tags,
            ) as handle:
                result = func(*args, **kwargs)
                if isinstance(result, dict) and ("tokens_in" in result or "tokens_out" in result):
                    handle.set_tokens(
                        tokens_in=int(result.get("tokens_in", 0) or 0),
                        tokens_out=int(result.get("tokens_out", 0) or 0),
                        tokens_cached=int(result.get("tokens_cached", 0) or 0),
                    )
                handle.set_output(result)
                return result

        return _wrapper  # type: ignore[return-value]

    return _decorator
