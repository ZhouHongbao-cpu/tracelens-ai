"""TraceLens JSON v1 schema definitions, pricing tables, and strict validators."""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional, Tuple

SCHEMA_VERSION = "tracelens/v1"

VALID_KINDS: Tuple[str, ...] = ("llm", "tool", "rag", "guardrail", "retry")
VALID_STATUSES: Tuple[str, ...] = ("ok", "warning", "error", "blocked")

# Per-million-token USD pricing: (input_per_1m, output_per_1m, display_label)
MODEL_PRICING: Dict[str, Dict[str, Any]] = {
    "gpt-4o": {"input": 2.50, "output": 10.00, "label": "GPT-4o"},
    "claude-sonnet-4": {"input": 3.00, "output": 15.00, "label": "Claude Sonnet 4"},
    "gemini-2.5-flash": {"input": 0.15, "output": 0.60, "label": "Gemini 2.5 Flash"},
    "qwen-plus": {"input": 0.40, "output": 1.20, "label": "Qwen-Plus"},
    "deepseek-v3": {"input": 0.27, "output": 1.10, "label": "DeepSeek-V3"},
    "llama-3.3-70b": {"input": 0.59, "output": 0.79, "label": "Llama 3.3 70B"},
}

CACHE_READ_DISCOUNT = 0.5


@dataclass
class TracePolicy:
    """Declarative execution & safety policy attached to a TraceLens run."""

    max_steps: int = 12
    max_step_tokens: int = 6000
    max_total_cost_usd: float = 0.15
    max_consecutive_same_tool: int = 3
    allowed_tools: List[str] = field(default_factory=list)
    require_hitl_tools: List[str] = field(default_factory=list)
    block_pii_in_tool_args: bool = True

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: Optional[Dict[str, Any]]) -> "TracePolicy":
        if not isinstance(data, dict):
            return cls()
        return cls(
            max_steps=_coerce_positive_int(data.get("max_steps"), 12, minimum=1),
            max_step_tokens=_coerce_positive_int(data.get("max_step_tokens"), 6000, minimum=100),
            max_total_cost_usd=_coerce_non_negative_float(data.get("max_total_cost_usd"), 0.15),
            max_consecutive_same_tool=_coerce_positive_int(
                data.get("max_consecutive_same_tool"), 3, minimum=2
            ),
            allowed_tools=_coerce_str_list(data.get("allowed_tools")),
            require_hitl_tools=_coerce_str_list(data.get("require_hitl_tools")),
            block_pii_in_tool_args=bool(data.get("block_pii_in_tool_args", True)),
        )


@dataclass
class TraceStep:
    """Single step recorded in an agentic workflow execution trace."""

    step_id: str
    name: str
    kind: str = "llm"
    status: str = "ok"
    parent_id: Optional[str] = None
    start_ms: int = 0
    duration_ms: int = 0
    model: Optional[str] = None
    tokens_in: int = 0
    tokens_out: int = 0
    tokens_cached: int = 0
    tool_name: Optional[str] = None
    hitl_approved: bool = False
    input: Any = None
    output: Any = None
    tags: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class TraceDocument:
    """Top-level TraceLens JSON v1 envelope."""

    trace_id: str
    title: str
    category: str = "general"
    summary: str = ""
    agent_name: str = "agent"
    default_model: str = "gpt-4o"
    started_at: str = ""
    policy: TracePolicy = field(default_factory=TracePolicy)
    steps: List[TraceStep] = field(default_factory=list)
    schema_version: str = SCHEMA_VERSION

    def to_dict(self) -> Dict[str, Any]:
        return {
            "schema_version": self.schema_version,
            "trace_id": self.trace_id,
            "title": self.title,
            "category": self.category,
            "summary": self.summary,
            "agent_name": self.agent_name,
            "default_model": self.default_model,
            "started_at": self.started_at,
            "policy": self.policy.to_dict(),
            "steps": [step.to_dict() for step in self.steps],
        }


def _coerce_positive_int(val: Any, default: int, minimum: int = 0) -> int:
    if isinstance(val, bool) or val is None:
        return default
    try:
        parsed = int(val)
    except (TypeError, ValueError):
        return default
    return max(minimum, parsed)


def _coerce_non_negative_float(val: Any, default: float) -> float:
    if isinstance(val, bool) or val is None:
        return default
    try:
        parsed = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(parsed) or parsed < 0:
        return default
    return parsed


def _coerce_str_list(val: Any) -> List[str]:
    if not isinstance(val, list):
        return []
    return [str(item).strip() for item in val if item is not None and str(item).strip()]


def _validate_non_negative_int_field(step: Dict[str, Any], key: str, idx: int) -> Tuple[Optional[int], Optional[str]]:
    raw = step.get(key, 0)
    if raw is None:
        return 0, None
    if isinstance(raw, bool):
        return None, f"steps[{idx}].{key} must be a non-negative integer"
    try:
        num = float(raw)
    except (TypeError, ValueError):
        return None, f"steps[{idx}].{key} must be numeric"
    if not math.isfinite(num) or num < 0:
        return None, f"steps[{idx}].{key} must be finite and >= 0"
    return int(round(num)), None


def validate_trace(data: Any) -> Tuple[bool, Optional[str], Optional[Dict[str, Any]]]:
    """Validate and normalize an arbitrary JSON object into TraceLens JSON v1.

    Returns:
        `(ok, error_message, normalized_trace_dict)`
    """
    if not isinstance(data, dict):
        return False, "Trace root must be a JSON object.", None

    schema_ver = data.get("schema_version")
    if schema_ver != SCHEMA_VERSION:
        return (
            False,
            f"Unsupported or missing schema_version (expected '{SCHEMA_VERSION}', got {schema_ver!r}).",
            None,
        )

    trace_id = data.get("trace_id")
    if not isinstance(trace_id, str) or not trace_id.strip():
        return False, "Missing required non-empty string field 'trace_id'.", None

    title = data.get("title")
    if not isinstance(title, str) or not title.strip():
        return False, "Missing required non-empty string field 'title'.", None

    raw_steps = data.get("steps")
    if not isinstance(raw_steps, list) or len(raw_steps) == 0:
        return False, "Field 'steps' must be a non-empty list.", None

    default_model = str(data.get("default_model") or "gpt-4o").strip()
    if default_model not in MODEL_PRICING:
        default_model = "gpt-4o"

    policy_raw = data.get("policy")
    if policy_raw is not None and not isinstance(policy_raw, dict):
        return False, "Field 'policy' must be a JSON object when provided.", None
    policy = TracePolicy.from_dict(policy_raw)

    normalized_steps: List[Dict[str, Any]] = []
    seen_ids: set[str] = set()

    for idx, raw_step in enumerate(raw_steps):
        if not isinstance(raw_step, dict):
            return False, f"steps[{idx}] must be a JSON object.", None

        step_id = raw_step.get("step_id")
        if not isinstance(step_id, str) or not step_id.strip():
            return False, f"steps[{idx}].step_id must be a non-empty string.", None
        step_id = step_id.strip()
        if step_id in seen_ids:
            return False, f"Duplicate step_id '{step_id}' found at steps[{idx}].", None
        seen_ids.add(step_id)

        name = raw_step.get("name")
        if not isinstance(name, str) or not name.strip():
            return False, f"steps[{idx}].name must be a non-empty string.", None

        kind = str(raw_step.get("kind") or "").strip().lower()
        if kind not in VALID_KINDS:
            return (
                False,
                f"steps[{idx}].kind '{kind}' is invalid (expected one of {', '.join(VALID_KINDS)}).",
                None,
            )

        status = str(raw_step.get("status") or "ok").strip().lower()
        if status not in VALID_STATUSES:
            return (
                False,
                f"steps[{idx}].status '{status}' is invalid (expected one of {', '.join(VALID_STATUSES)}).",
                None,
            )

        numeric_fields: Dict[str, int] = {}
        for field_name in ("start_ms", "duration_ms", "tokens_in", "tokens_out", "tokens_cached"):
            val, err = _validate_non_negative_int_field(raw_step, field_name, idx)
            if err:
                return False, err, None
            assert val is not None
            numeric_fields[field_name] = val

        if numeric_fields["tokens_cached"] > numeric_fields["tokens_in"] and numeric_fields["tokens_in"] > 0:
            numeric_fields["tokens_cached"] = numeric_fields["tokens_in"]

        parent_id = raw_step.get("parent_id")
        if parent_id is not None:
            parent_id = str(parent_id).strip() or None

        step_model = raw_step.get("model")
        if step_model is not None:
            step_model = str(step_model).strip() or None

        tool_name = raw_step.get("tool_name")
        if tool_name is not None:
            tool_name = str(tool_name).strip() or None

        tags = _coerce_str_list(raw_step.get("tags"))

        normalized_steps.append(
            {
                "step_id": step_id,
                "parent_id": parent_id,
                "name": name.strip(),
                "kind": kind,
                "status": status,
                "start_ms": numeric_fields["start_ms"],
                "duration_ms": numeric_fields["duration_ms"],
                "model": step_model,
                "tokens_in": numeric_fields["tokens_in"],
                "tokens_out": numeric_fields["tokens_out"],
                "tokens_cached": numeric_fields["tokens_cached"],
                "tool_name": tool_name,
                "hitl_approved": bool(raw_step.get("hitl_approved", False)),
                "input": raw_step.get("input"),
                "output": raw_step.get("output"),
                "tags": tags,
            }
        )

    normalized: Dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "trace_id": trace_id.strip(),
        "title": title.strip(),
        "category": str(data.get("category") or "general").strip(),
        "summary": str(data.get("summary") or "").strip(),
        "agent_name": str(data.get("agent_name") or "agent").strip(),
        "default_model": default_model,
        "started_at": str(data.get("started_at") or "").strip(),
        "policy": policy.to_dict(),
        "steps": normalized_steps,
    }
    return True, None, normalized
