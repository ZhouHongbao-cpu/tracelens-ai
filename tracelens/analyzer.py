"""Deterministic cost profiler, policy guardrail checker, and 5-rule diagnostic engine."""

from __future__ import annotations

import html
import json
import re
from typing import Any, Dict, List, Optional, Set, Tuple

from .schema import (
    CACHE_READ_DISCOUNT,
    MODEL_PRICING,
    TracePolicy,
    validate_trace,
)

RULE_TOOL_RETRY_LOOP = "TOOL_RETRY_LOOP"
RULE_CONTEXT_BLOAT_SPIKE = "CONTEXT_BLOAT_SPIKE"
RULE_POLICY_GUARDRAIL_BREACH = "POLICY_GUARDRAIL_BREACH"
RULE_REDUNDANT_RAG_RETRIEVAL = "REDUNDANT_RAG_RETRIEVAL"
RULE_SERIAL_LATENCY_BOTTLENECK = "SERIAL_LATENCY_BOTTLENECK"

ALL_RULES: Tuple[str, ...] = (
    RULE_TOOL_RETRY_LOOP,
    RULE_CONTEXT_BLOAT_SPIKE,
    RULE_POLICY_GUARDRAIL_BREACH,
    RULE_REDUNDANT_RAG_RETRIEVAL,
    RULE_SERIAL_LATENCY_BOTTLENECK,
)

# Synthetic / structured PII & secret placeholder detectors (offline static regex, no raw secrets)
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")
_SECRET_TOKEN_RE = re.compile(
    r"(?:TEST_TOKEN_PLACEHOLDER|\bBearer\s+[A-Za-z0-9._\-]{8,}\b|"
    r"\b(?:api[_-]?key|access[_-]?token|secret[_-]?token|auth[_-]?token|password)\b\s*[:=]\s*['\"]?[A-Za-z0-9._\-]{6,})",
    re.IGNORECASE,
)
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
_CARD_RE = re.compile(r"\b(?:\d{4}[-\s]){3}\d{4}\b")

_STOPWORDS: Set[str] = {
    "a", "an", "the", "of", "for", "to", "in", "on", "at", "by", "with", "and", "or",
    "is", "are", "was", "were", "be", "from", "as", "how", "what", "why", "when", "where",
}


def compute_step_cost_usd(
    tokens_in: int,
    tokens_out: int,
    tokens_cached: int,
    model: str,
) -> float:
    """Compute step USD cost from token counts and per-million-token model pricing."""
    pricing = MODEL_PRICING.get(model) or MODEL_PRICING["gpt-4o"]
    t_in = max(0, int(tokens_in))
    t_out = max(0, int(tokens_out))
    t_cached = max(0, min(t_in, int(tokens_cached)))
    uncached_in = t_in - t_cached

    in_cost = (uncached_in * pricing["input"] + t_cached * pricing["input"] * CACHE_READ_DISCOUNT) / 1_000_000.0
    out_cost = (t_out * pricing["output"]) / 1_000_000.0
    return round(in_cost + out_cost, 6)


def _normalize_query_text(inp: Any) -> str:
    if isinstance(inp, dict):
        for key in ("query", "q", "search_query", "prompt", "question", "text"):
            if key in inp and inp[key]:
                return str(inp[key]).strip()
        return json.dumps(inp, sort_keys=True, ensure_ascii=False)
    if inp is None:
        return ""
    return str(inp).strip()


def _tokenize_query(text: str) -> Set[str]:
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    return {tok for tok in tokens if len(tok) > 1 and tok not in _STOPWORDS}


def _jaccard_similarity(a: Set[str], b: Set[str]) -> float:
    if not a and not b:
        return 0.0
    union = a | b
    if not union:
        return 0.0
    return len(a & b) / float(len(union))


def _detect_pii_or_secret_patterns(payload: Any) -> List[str]:
    if payload is None:
        return []
    text = (
        json.dumps(payload, ensure_ascii=False, sort_keys=True)
        if isinstance(payload, (dict, list))
        else str(payload)
    )
    hits: List[str] = []
    if _EMAIL_RE.search(text):
        hits.append("email_address")
    if _SECRET_TOKEN_RE.search(text):
        hits.append("credential_or_token_placeholder")
    if _SSN_RE.search(text):
        hits.append("ssn_pattern")
    if _CARD_RE.search(text):
        hits.append("payment_card_pattern")
    return hits


def _merge_policy(base_policy: Dict[str, Any], override: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    merged = dict(base_policy)
    if isinstance(override, dict):
        for k, v in override.items():
            if v is not None:
                merged[k] = v
    return TracePolicy.from_dict(merged).to_dict()


def analyze_trace(
    trace_data: Dict[str, Any],
    policy_override: Optional[Dict[str, Any]] = None,
    model_override: Optional[str] = None,
) -> Dict[str, Any]:
    """Run full cost profiling, guardrail checks, and 5-rule diagnostics on a TraceLens v1 trace."""
    ok, err, normalized = validate_trace(trace_data)
    if not ok or normalized is None:
        raise ValueError(f"Invalid TraceLens v1 trace: {err}")

    effective_model = normalized["default_model"]
    if model_override:
        cand = str(model_override).strip()
        if cand not in MODEL_PRICING:
            raise ValueError(
                f"Unsupported model '{cand}'. Supported models: {', '.join(MODEL_PRICING.keys())}"
            )
        effective_model = cand

    policy = _merge_policy(normalized["policy"], policy_override)
    steps: List[Dict[str, Any]] = normalized["steps"]

    # 1. Per-step cost, token totals, wall-clock duration
    step_metrics: List[Dict[str, Any]] = []
    step_metric_by_id: Dict[str, Dict[str, Any]] = {}
    step_by_id: Dict[str, Dict[str, Any]] = {}

    cost_by_kind: Dict[str, float] = {k: 0.0 for k in ("llm", "tool", "rag", "guardrail", "retry")}
    total_tokens_in = 0
    total_tokens_out = 0
    total_tokens_cached = 0
    total_cost_usd = 0.0
    max_end_ms = 0
    sum_duration_ms = 0

    for st in steps:
        sid = st["step_id"]
        step_by_id[sid] = st
        step_model = effective_model if model_override else (st.get("model") or effective_model)
        if step_model not in MODEL_PRICING:
            step_model = effective_model

        cost = compute_step_cost_usd(
            st["tokens_in"], st["tokens_out"], st["tokens_cached"], step_model
        )
        total_tokens_in += st["tokens_in"]
        total_tokens_out += st["tokens_out"]
        total_tokens_cached += st["tokens_cached"]
        total_cost_usd += cost
        cost_by_kind[st["kind"]] = round(cost_by_kind.get(st["kind"], 0.0) + cost, 6)

        end_ms = st["start_ms"] + st["duration_ms"]
        if end_ms > max_end_ms:
            max_end_ms = end_ms
        sum_duration_ms += st["duration_ms"]

        metric_entry: Dict[str, Any] = {
            "step_id": sid,
            "model": step_model,
            "cost_usd": cost,
            "flags": [],
            "blocked_by_policy": st["status"] == "blocked",
        }
        step_metrics.append(metric_entry)
        step_metric_by_id[sid] = metric_entry

    total_cost_usd = round(total_cost_usd, 6)
    total_duration_ms = max_end_ms if max_end_ms > 0 else sum_duration_ms

    findings: List[Dict[str, Any]] = []
    finding_counter = 0

    def _add_finding(
        rule: str,
        severity: str,
        step_ids: List[str],
        title: str,
        detail: str,
        suggestion: str,
        cost_save_usd: float = 0.0,
        latency_save_ms: int = 0,
        flag_tag: Optional[str] = None,
        mark_policy_blocked: bool = False,
    ) -> None:
        nonlocal finding_counter
        finding_counter += 1
        findings.append(
            {
                "id": f"F-{finding_counter:02d}",
                "rule": rule,
                "severity": severity,
                "step_ids": list(step_ids),
                "title": title,
                "detail": detail,
                "suggestion": suggestion,
                "estimated_cost_save_usd": round(max(0.0, cost_save_usd), 6),
                "estimated_latency_save_ms": max(0, int(round(latency_save_ms))),
            }
        )
        for sid in step_ids:
            sm = step_metric_by_id.get(sid)
            if sm is not None:
                tag = flag_tag or rule
                if tag not in sm["flags"]:
                    sm["flags"].append(tag)
                if mark_policy_blocked:
                    sm["blocked_by_policy"] = True

    # ------------------------------------------------------------------
    # Rule 1: TOOL_RETRY_LOOP
    # ------------------------------------------------------------------
    retry_loop_step_ids: Set[str] = set()
    max_consec = policy["max_consecutive_same_tool"]

    # 1a. Detect strictly consecutive same-tool or retry runs
    run_tool: Optional[str] = None
    run_ids: List[str] = []

    def _flush_consecutive_run() -> None:
        if run_tool and len(run_ids) >= max_consec:
            redundant_ids = run_ids[1:]
            cost_save = sum(step_metric_by_id[s]["cost_usd"] for s in redundant_ids)
            lat_save = sum(step_by_id[s]["duration_ms"] for s in redundant_ids)
            retry_loop_step_ids.update(run_ids)
            _add_finding(
                rule=RULE_TOOL_RETRY_LOOP,
                severity="high",
                step_ids=list(run_ids),
                title=f"Consecutive retry loop detected on '{run_tool}' ({len(run_ids)} calls)",
                detail=(
                    f"Tool '{run_tool}' was invoked {len(run_ids)} consecutive times "
                    f"(policy limit: {max_consec}), burning tokens and wall-clock time without convergence."
                ),
                suggestion=(
                    f"Enforce max_consecutive_same_tool={max(2, max_consec - 1)}, add exponential backoff "
                    "with structured error fingerprinting, and escalate to fallback or human review after 2 identical failures."
                ),
                cost_save_usd=cost_save,
                latency_save_ms=lat_save,
            )

    for st in steps:
        if st["kind"] in ("tool", "retry"):
            tkey = st["tool_name"] or st["name"]
            if tkey == run_tool:
                run_ids.append(st["step_id"])
            else:
                _flush_consecutive_run()
                run_tool = tkey
                run_ids = [st["step_id"]]
        else:
            _flush_consecutive_run()
            run_tool = None
            run_ids = []
    _flush_consecutive_run()

    # 1b. Detect alternating edit/test failure loops (tool calls interleaved with LLM fixes)
    tool_steps_by_name: Dict[str, List[Dict[str, Any]]] = {}
    for st in steps:
        if st["kind"] in ("tool", "retry"):
            tkey = st["tool_name"] or st["name"]
            tool_steps_by_name.setdefault(tkey, []).append(st)

    for tkey, group in tool_steps_by_name.items():
        if len(group) < max_consec:
            continue
        group_ids = [s["step_id"] for s in group]
        if set(group_ids).issubset(retry_loop_step_ids):
            continue
        error_or_retry_count = sum(
            1 for s in group if s["kind"] == "retry" or s["status"] in ("error", "warning")
        )
        if error_or_retry_count >= 2:
            redundant_ids = group_ids[1:]
            # Include interleaved LLM reasoning steps whose parent or neighbor belongs to the failing cycle
            first_idx = next(i for i, s in enumerate(steps) if s["step_id"] == group_ids[0])
            last_idx = next(i for i, s in enumerate(steps) if s["step_id"] == group_ids[-1])
            cycle_llm_ids = [
                s["step_id"]
                for s in steps[first_idx + 1 : last_idx]
                if s["kind"] == "llm"
            ]
            cost_save = sum(step_metric_by_id[s]["cost_usd"] for s in redundant_ids + cycle_llm_ids)
            lat_save = sum(step_by_id[s]["duration_ms"] for s in redundant_ids + cycle_llm_ids)
            retry_loop_step_ids.update(group_ids)
            _add_finding(
                rule=RULE_TOOL_RETRY_LOOP,
                severity="high",
                step_ids=group_ids,
                title=f"Repeated failure retry cycle on '{tkey}' ({len(group)} attempts)",
                detail=(
                    f"Tool '{tkey}' executed {len(group)} times with {error_or_retry_count} retry/error states "
                    f"(threshold: {max_consec}), indicating a non-converging agent retry loop."
                ),
                suggestion=(
                    "Add a circuit-breaker after 2 failing invocations of the same tool and inject concise "
                    "root-cause diagnostics instead of repeating full retry cycles."
                ),
                cost_save_usd=cost_save,
                latency_save_ms=lat_save,
            )

    # ------------------------------------------------------------------
    # Rule 2: REDUNDANT_RAG_RETRIEVAL
    # ------------------------------------------------------------------
    redundant_rag_step_ids: Set[str] = set()
    rag_steps = [st for st in steps if st["kind"] == "rag"]
    rag_clusters: List[List[Dict[str, Any]]] = []

    for st in rag_steps:
        q_text = _normalize_query_text(st.get("input"))
        q_tokens = _tokenize_query(q_text)
        placed = False
        for cluster in rag_clusters:
            rep_text = _normalize_query_text(cluster[0].get("input"))
            rep_tokens = _tokenize_query(rep_text)
            same_exact = bool(q_text) and q_text.lower() == rep_text.lower()
            sim = _jaccard_similarity(q_tokens, rep_tokens)
            if same_exact or sim >= 0.55:
                cluster.append(st)
                placed = True
                break
        if not placed:
            rag_clusters.append([st])

    for cluster in rag_clusters:
        if len(cluster) >= 2:
            c_ids = [s["step_id"] for s in cluster]
            dup_steps = cluster[1:]
            redundant_rag_step_ids.update(c_ids)
            lat_save = sum(s["duration_ms"] for s in dup_steps)
            cost_save = sum(step_metric_by_id[s["step_id"]]["cost_usd"] for s in dup_steps)
            sample_q = _normalize_query_text(cluster[0].get("input"))[:72]
            _add_finding(
                rule=RULE_REDUNDANT_RAG_RETRIEVAL,
                severity="medium" if len(cluster) == 2 else "high",
                step_ids=c_ids,
                title=f"Redundant RAG retrieval cluster ({len(cluster)} near-duplicate queries)",
                detail=(
                    f"{len(cluster)} RAG steps queried highly overlapping topics (e.g., '{sample_q}'), "
                    "causing unnecessary vector lookup latency and duplicated context chunks."
                ),
                suggestion=(
                    "Introduce per-session semantic retrieval caching with query normalization and chunk "
                    "deduplication before assembling downstream LLM prompts."
                ),
                cost_save_usd=cost_save,
                latency_save_ms=lat_save,
            )

    # ------------------------------------------------------------------
    # Rule 3: CONTEXT_BLOAT_SPIKE
    # ------------------------------------------------------------------
    max_step_tokens = policy["max_step_tokens"]
    bloat_ids: List[str] = []
    bloat_cost_save = 0.0
    peak_tokens_in = 0
    prev_llm_tokens_in: Optional[int] = None
    spike_notes: List[str] = []

    for st in steps:
        t_in = st["tokens_in"]
        exceeds_limit = t_in > max_step_tokens
        is_llm_spike = (
            st["kind"] == "llm"
            and prev_llm_tokens_in is not None
            and prev_llm_tokens_in > 0
            and t_in >= max(2500, int(prev_llm_tokens_in * 2.2))
        )
        if exceeds_limit or is_llm_spike:
            bloat_ids.append(st["step_id"])
            if t_in > peak_tokens_in:
                peak_tokens_in = t_in
            target_tokens = min(
                max_step_tokens,
                prev_llm_tokens_in * 2 if (is_llm_spike and prev_llm_tokens_in) else max_step_tokens,
            )
            excess_in = max(0, t_in - target_tokens)
            step_model = step_metric_by_id[st["step_id"]]["model"]
            pricing = MODEL_PRICING.get(step_model) or MODEL_PRICING["gpt-4o"]
            bloat_cost_save += (excess_in * pricing["input"]) / 1_000_000.0
            if exceeds_limit:
                spike_notes.append(f"{st['step_id']} ({t_in:,} > {max_step_tokens:,} tokens)")
            else:
                spike_notes.append(f"{st['step_id']} ({prev_llm_tokens_in:,} -> {t_in:,} tokens)")
        if st["kind"] == "llm" and t_in > 0:
            prev_llm_tokens_in = t_in

    if bloat_ids:
        sev = "high" if peak_tokens_in > max_step_tokens else "medium"
        _add_finding(
            rule=RULE_CONTEXT_BLOAT_SPIKE,
            severity=sev,
            step_ids=bloat_ids,
            title=f"Context bloat spike across {len(bloat_ids)} step(s) (peak {peak_tokens_in:,} input tokens)",
            detail=(
                f"Prompt context expanded sharply ({', '.join(spike_notes[:4])}) against "
                f"policy max_step_tokens={max_step_tokens:,}, driving up input token spend."
            ),
            suggestion=(
                f"Cap retrieved chunks via top-k reranking, summarize historical tool outputs, and enforce "
                f"a strict token budget ({max_step_tokens:,} tokens/step) with prompt prefix caching."
            ),
            cost_save_usd=bloat_cost_save,
            latency_save_ms=0,
        )

    # ------------------------------------------------------------------
    # Rule 4: POLICY_GUARDRAIL_BREACH
    # ------------------------------------------------------------------
    allowed_tools = set(policy["allowed_tools"])
    hitl_tools = set(policy["require_hitl_tools"])
    block_pii = bool(policy["block_pii_in_tool_args"])

    unauth_ids: List[str] = []
    unauth_names: List[str] = []
    missing_hitl_ids: List[str] = []
    missing_hitl_names: List[str] = []
    pii_ids: List[str] = []
    pii_categories: Set[str] = set()

    for st in steps:
        sid = st["step_id"]
        tname = st.get("tool_name")
        if tname and allowed_tools and tname not in allowed_tools:
            unauth_ids.append(sid)
            if tname not in unauth_names:
                unauth_names.append(tname)

        if tname and tname in hitl_tools and not st["hitl_approved"]:
            missing_hitl_ids.append(sid)
            if tname not in missing_hitl_names:
                missing_hitl_names.append(tname)

        if block_pii and st["kind"] in ("tool", "retry", "rag"):
            pii_hits = _detect_pii_or_secret_patterns(st.get("input"))
            if pii_hits:
                pii_ids.append(sid)
                pii_categories.update(pii_hits)

    if unauth_ids:
        _add_finding(
            rule=RULE_POLICY_GUARDRAIL_BREACH,
            severity="high",
            step_ids=unauth_ids,
            title=f"Unauthorized tool invocation outside allowlist ({', '.join(unauth_names)})",
            detail=(
                f"Step(s) {', '.join(unauth_ids)} invoked tool(s) not permitted by policy.allowed_tools "
                f"({', '.join(sorted(allowed_tools))})."
            ),
            suggestion="Enforce server-side tool allowlist validation before executing any model-selected tool call.",
            mark_policy_blocked=True,
        )

    if missing_hitl_ids:
        _add_finding(
            rule=RULE_POLICY_GUARDRAIL_BREACH,
            severity="high",
            step_ids=missing_hitl_ids,
            title=f"Sensitive tool invoked without HITL approval ({', '.join(missing_hitl_names)})",
            detail=(
                f"Step(s) {', '.join(missing_hitl_ids)} executed high-impact tool(s) listed in "
                "policy.require_hitl_tools with hitl_approved=false."
            ),
            suggestion=(
                "Gate all require_hitl_tools behind a one-time human confirmation token bound to "
                "tool_name and canonicalized argument hash."
            ),
            mark_policy_blocked=True,
        )

    if pii_ids:
        _add_finding(
            rule=RULE_POLICY_GUARDRAIL_BREACH,
            severity="high",
            step_ids=pii_ids,
            title="Sensitive PII or token pattern detected in tool arguments",
            detail=(
                f"Step(s) {', '.join(pii_ids)} passed sensitive argument pattern(s) "
                f"({', '.join(sorted(pii_categories))}) while policy.block_pii_in_tool_args is enabled."
            ),
            suggestion=(
                "Apply deterministic argument redaction/tokenization at the tool gateway and block "
                "raw email or credential patterns before external dispatch."
            ),
            mark_policy_blocked=True,
        )

    if len(steps) > policy["max_steps"]:
        excess_step_ids = [s["step_id"] for s in steps[policy["max_steps"] :]]
        excess_cost = sum(step_metric_by_id[s]["cost_usd"] for s in excess_step_ids)
        excess_lat = sum(step_by_id[s]["duration_ms"] for s in excess_step_ids)
        _add_finding(
            rule=RULE_POLICY_GUARDRAIL_BREACH,
            severity="high" if len(steps) >= policy["max_steps"] + 3 else "medium",
            step_ids=excess_step_ids,
            title=f"Step budget exceeded ({len(steps)} steps > max_steps {policy['max_steps']})",
            detail=(
                f"Workflow ran {len(steps)} steps, breaching policy.max_steps={policy['max_steps']}."
            ),
            suggestion=f"Enforce a hard orchestrator ceiling at max_steps={policy['max_steps']} with graceful partial synthesis.",
            cost_save_usd=excess_cost,
            latency_save_ms=excess_lat,
            mark_policy_blocked=True,
        )

    if policy["max_total_cost_usd"] > 0 and total_cost_usd > policy["max_total_cost_usd"]:
        over_ratio = total_cost_usd / policy["max_total_cost_usd"]
        top_cost_ids = [
            sm["step_id"]
            for sm in sorted(step_metrics, key=lambda x: x["cost_usd"], reverse=True)[:3]
            if sm["cost_usd"] > 0
        ]
        _add_finding(
            rule=RULE_POLICY_GUARDRAIL_BREACH,
            severity="high" if over_ratio >= 1.5 else "medium",
            step_ids=top_cost_ids or [steps[-1]["step_id"]],
            title=(
                f"Cost budget exceeded (${total_cost_usd:.4f} > max_total_cost_usd "
                f"${policy['max_total_cost_usd']:.4f})"
            ),
            detail=(
                f"Run spend reached ${total_cost_usd:.4f} under model '{effective_model}', exceeding "
                f"the configured ceiling by {((over_ratio - 1.0) * 100.0):.1f}%."
            ),
            suggestion=(
                "Route routine classification/extraction steps to a lower-cost model tier and enforce "
                "per-trace budget guards before launching expensive LLM rounds."
            ),
            cost_save_usd=max(0.0, total_cost_usd - policy["max_total_cost_usd"]),
            mark_policy_blocked=True,
        )

    # ------------------------------------------------------------------
    # Rule 5: SERIAL_LATENCY_BOTTLENECK
    # ------------------------------------------------------------------
    by_parent: Dict[str, List[Dict[str, Any]]] = {}
    for st in steps:
        if st["kind"] not in ("tool", "rag"):
            continue
        if st["step_id"] in retry_loop_step_ids or st["step_id"] in redundant_rag_step_ids:
            continue
        if st["status"] in ("error", "blocked"):
            continue
        parent_key = st.get("parent_id") or "__root__"
        by_parent.setdefault(parent_key, []).append(st)

    for parent_key, siblings in by_parent.items():
        if len(siblings) < 3:
            continue
        ordered = sorted(siblings, key=lambda x: (x["start_ms"], x["step_id"]))

        # Collect maximal serial chains of independent siblings (non-overlapping timelines)
        serial_chain: List[Dict[str, Any]] = [ordered[0]]
        seen_sigs: Set[str] = {
            f"{ordered[0].get('tool_name') or ordered[0]['name']}::{_normalize_query_text(ordered[0].get('input'))[:64]}"
        }
        for nxt in ordered[1:]:
            prev = serial_chain[-1]
            prev_end = prev["start_ms"] + prev["duration_ms"]
            sig = f"{nxt.get('tool_name') or nxt['name']}::{_normalize_query_text(nxt.get('input'))[:64]}"
            if nxt["start_ms"] >= prev_end - 5 and sig not in seen_sigs:
                serial_chain.append(nxt)
                seen_sigs.add(sig)

        if len(serial_chain) >= 3:
            durations = [s["duration_ms"] for s in serial_chain]
            serial_sum = sum(durations)
            parallel_time = max(durations)
            saved_ms = serial_sum - parallel_time
            if saved_ms >= 150:
                chain_ids = [s["step_id"] for s in serial_chain]
                parent_label = "root stage" if parent_key == "__root__" else f"parent '{parent_key}'"
                _add_finding(
                    rule=RULE_SERIAL_LATENCY_BOTTLENECK,
                    severity="medium" if saved_ms < 2500 else "high",
                    step_ids=chain_ids,
                    title=f"{len(serial_chain)} independent tool/RAG steps executed serially under {parent_label}",
                    detail=(
                        f"Steps {', '.join(chain_ids)} share {parent_label} with non-overlapping execution "
                        f"windows (total {serial_sum} ms vs {parallel_time} ms if parallelized)."
                    ),
                    suggestion=(
                        "Fan out independent tool/retrieval calls concurrently using asyncio.gather or a "
                        "bounded worker pool to cut critical-path latency."
                    ),
                    cost_save_usd=0.0,
                    latency_save_ms=saved_ms,
                )

    # ------------------------------------------------------------------
    # Model What-If Comparison (all 6 models)
    # ------------------------------------------------------------------
    model_comparison: List[Dict[str, Any]] = []
    for model_key, info in MODEL_PRICING.items():
        m_cost = 0.0
        for st in steps:
            m_cost += compute_step_cost_usd(
                st["tokens_in"], st["tokens_out"], st["tokens_cached"], model_key
            )
        m_cost = round(m_cost, 6)
        if total_cost_usd > 0:
            delta_pct = round(((m_cost - total_cost_usd) / total_cost_usd) * 100.0, 1)
        else:
            delta_pct = 0.0
        model_comparison.append(
            {
                "model": model_key,
                "label": info["label"],
                "input_per_1m": info["input"],
                "output_per_1m": info["output"],
                "cost_usd": m_cost,
                "delta_pct": delta_pct,
            }
        )

    # ------------------------------------------------------------------
    # Aggregate Health Score, Savings & Recommended Policy
    # ------------------------------------------------------------------
    penalty_map = {"high": 22, "medium": 12, "low": 5}
    penalty = sum(penalty_map.get(f["severity"], 8) for f in findings)
    health_score = max(0, min(100, 100 - penalty))

    raw_cost_save = sum(f["estimated_cost_save_usd"] for f in findings)
    estimated_savings_usd = round(min(total_cost_usd, raw_cost_save), 6)

    raw_lat_save = sum(f["estimated_latency_save_ms"] for f in findings)
    estimated_latency_saved_ms = min(total_duration_ms, int(round(raw_lat_save)))

    recommended_policy = _build_recommended_policy(
        current_policy=policy,
        steps=steps,
        findings=findings,
        total_cost_usd=total_cost_usd,
        estimated_savings_usd=estimated_savings_usd,
    )

    cost_breakdown = {
        "by_kind": {k: round(v, 6) for k, v in cost_by_kind.items()},
        "total_usd": total_cost_usd,
        "cached_tokens_saved_ratio": (
            round(total_tokens_cached / float(total_tokens_in), 4) if total_tokens_in > 0 else 0.0
        ),
    }

    return {
        "schema_version": normalized["schema_version"],
        "trace_id": normalized["trace_id"],
        "title": normalized["title"],
        "agent_name": normalized["agent_name"],
        "model": effective_model,
        "step_count": len(steps),
        "total_duration_ms": total_duration_ms,
        "total_tokens_in": total_tokens_in,
        "total_tokens_out": total_tokens_out,
        "total_tokens_cached": total_tokens_cached,
        "total_cost_usd": total_cost_usd,
        "health_score": health_score,
        "cost_breakdown": cost_breakdown,
        "findings": findings,
        "step_metrics": step_metrics,
        "model_comparison": model_comparison,
        "estimated_savings_usd": estimated_savings_usd,
        "estimated_latency_saved_ms": estimated_latency_saved_ms,
        "active_policy": policy,
        "recommended_policy": recommended_policy,
    }


def _build_recommended_policy(
    current_policy: Dict[str, Any],
    steps: List[Dict[str, Any]],
    findings: List[Dict[str, Any]],
    total_cost_usd: float,
    estimated_savings_usd: float,
) -> Dict[str, Any]:
    rec = dict(current_policy)
    triggered_rules = {f["rule"] for f in findings}

    if RULE_TOOL_RETRY_LOOP in triggered_rules:
        rec["max_consecutive_same_tool"] = min(2, int(current_policy.get("max_consecutive_same_tool", 3)))
        rec["max_steps"] = min(int(current_policy.get("max_steps", 12)), max(6, len(steps) - 2))

    if RULE_CONTEXT_BLOAT_SPIKE in triggered_rules:
        rec["max_step_tokens"] = min(int(current_policy.get("max_step_tokens", 6000)), 4000)

    if RULE_POLICY_GUARDRAIL_BREACH in triggered_rules:
        rec["block_pii_in_tool_args"] = True
        if not rec.get("allowed_tools"):
            safe_tools = sorted(
                {
                    s["tool_name"]
                    for s in steps
                    if s.get("tool_name") and s["status"] == "ok"
                }
            )
            if safe_tools:
                rec["allowed_tools"] = safe_tools

    target_cost = max(0.01, round(total_cost_usd - estimated_savings_usd * 0.5, 4))
    rec["max_total_cost_usd"] = min(float(current_policy.get("max_total_cost_usd", 0.15)), target_cost)
    return rec


def export_policy_json(policy: Dict[str, Any]) -> str:
    """Format a TraceLens policy object as indented JSON."""
    return json.dumps(policy, ensure_ascii=False, indent=2) + "\n"


def render_html_report(trace_data: Dict[str, Any], report: Dict[str, Any]) -> str:
    """Render a self-contained, zero-CDN, XSS-safe single-file HTML audit report."""
    esc = lambda v: html.escape("" if v is None else str(v), quote=True)
    score = int(report.get("health_score", 0))
    score_color = "#10B981" if score >= 85 else ("#F59E0B" if score >= 60 else "#EF4444")

    findings = report.get("findings", [])
    steps = trace_data.get("steps", [])
    step_metrics = {sm["step_id"]: sm for sm in report.get("step_metrics", [])}
    total_dur = max(1, int(report.get("total_duration_ms", 1)))

    finding_cards: List[str] = []
    if findings:
        for f in findings:
            sev = str(f.get("severity", "medium")).lower()
            sev_color = "#EF4444" if sev == "high" else ("#F59E0B" if sev == "medium" else "#38BDF8")
            sids = ", ".join(str(x) for x in f.get("step_ids", []))
            finding_cards.append(
                f'<div class="card" style="border-left:4px solid {sev_color};">'
                f'<div class="row"><span class="badge" style="background:{sev_color};">{esc(sev.upper())}</span>'
                f'<code>{esc(f.get("rule"))}</code><span class="muted">Steps: {esc(sids)}</span></div>'
                f'<h3>{esc(f.get("title"))}</h3>'
                f'<p>{esc(f.get("detail"))}</p>'
                f'<p class="suggest"><strong>Remediation:</strong> {esc(f.get("suggestion"))}</p>'
                f'</div>'
            )
    else:
        finding_cards.append(
            '<div class="card" style="border-left:4px solid #10B981;">'
            '<h3>No Policy or Efficiency Issues Detected</h3>'
            '<p class="muted">All steps passed the 5 deterministic TraceLens rules with zero violations.</p>'
            '</div>'
        )

    step_rows: List[str] = []
    for st in steps:
        sid = st.get("step_id", "")
        sm = step_metrics.get(sid, {})
        left_pct = min(98.0, (float(st.get("start_ms", 0)) / total_dur) * 100.0)
        width_pct = max(2.0, min(100.0 - left_pct, (float(st.get("duration_ms", 0)) / total_dur) * 100.0))
        status = str(st.get("status", "ok")).lower()
        bar_color = "#EF4444" if (status in ("error", "blocked") or sm.get("blocked_by_policy")) else (
            "#F59E0B" if sm.get("flags") else "#38BDF8"
        )
        flags_text = ", ".join(sm.get("flags", [])) or "—"
        step_rows.append(
            "<tr>"
            f"<td><code>{esc(sid)}</code></td>"
            f"<td>{esc(st.get('name'))}</td>"
            f"<td><code>{esc(st.get('kind'))}</code></td>"
            f"<td><div class='wf-track'><div class='wf-bar' style='left:{left_pct:.1f}%;width:{width_pct:.1f}%;background:{bar_color};'></div></div></td>"
            f"<td>{esc(st.get('duration_ms', 0))} ms</td>"
            f"<td>{esc(st.get('tokens_in', 0))} / {esc(st.get('tokens_out', 0))}</td>"
            f"<td>${float(sm.get('cost_usd', 0.0)):.5f}</td>"
            f"<td><code>{esc(flags_text)}</code></td>"
            "</tr>"
        )

    model_rows: List[str] = []
    for item in report.get("model_comparison", []):
        delta = float(item.get("delta_pct", 0.0))
        sign = "+" if delta > 0 else ""
        model_rows.append(
            "<tr>"
            f"<td><strong>{esc(item.get('label'))}</strong> (<code>{esc(item.get('model'))}</code>)</td>"
            f"<td>${float(item.get('cost_usd', 0.0)):.5f}</td>"
            f"<td>{sign}{delta:.1f}%</td>"
            "</tr>"
        )

    policy_json_text = export_policy_json(report.get("recommended_policy", {}))

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none';" />
<title>{esc(report.get("title"))} — TraceLens AI Audit Report</title>
<style>
  body {{ margin:0; font-family:Inter,-apple-system,Segoe UI,sans-serif; background:#0B1120; color:#F8FAFC; line-height:1.6; }}
  .wrap {{ max-width:1100px; margin:28px auto; padding:0 20px 60px; }}
  .hero {{ background:#0F172A; border:1px solid #1E293B; border-radius:16px; padding:24px; margin-bottom:20px; }}
  .kpis {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin-top:16px; }}
  .kpi {{ background:#111C33; border:1px solid #1E293B; border-radius:12px; padding:14px; }}
  .kpi-val {{ font-size:22px; font-weight:800; }}
  .kpi-lbl {{ font-size:12px; color:#94A3B8; }}
  .section {{ background:#0F172A; border:1px solid #1E293B; border-radius:16px; padding:22px; margin-bottom:20px; }}
  .card {{ background:#111C33; border:1px solid #1E293B; border-radius:12px; padding:16px; margin-bottom:12px; }}
  .row {{ display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:6px; }}
  .badge {{ color:#0B1120; font-weight:800; font-size:11px; padding:2px 8px; border-radius:999px; }}
  .muted {{ color:#94A3B8; font-size:13px; }}
  .suggest {{ color:#CBD5E1; font-size:13.5px; }}
  code {{ background:#1E293B; padding:2px 6px; border-radius:6px; font-family:Consolas,monospace; font-size:12px; }}
  table {{ width:100%; border-collapse:collapse; font-size:13px; }}
  th, td {{ border-bottom:1px solid #1E293B; padding:9px 8px; text-align:left; }}
  .wf-track {{ position:relative; height:12px; background:#1E293B; border-radius:6px; min-width:120px; }}
  .wf-bar {{ position:absolute; top:0; bottom:0; border-radius:6px; }}
  pre {{ background:#020617; border:1px solid #1E293B; border-radius:10px; padding:14px; overflow-x:auto; font-size:12.5px; color:#E2E8F0; }}
</style>
</head>
<body>
<div class="wrap">
  <section class="hero">
    <div class="muted">TraceLens AI · Offline Agentic Trace Audit Report · Trace ID: <code>{esc(report.get("trace_id"))}</code></div>
    <h1 style="margin:8px 0 4px;">{esc(report.get("title"))}</h1>
    <div class="muted">Agent: {esc(report.get("agent_name"))} · Model: <code>{esc(report.get("model"))}</code> · Steps: {esc(report.get("step_count"))}</div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-val" style="color:{score_color};">{score}/100</div><div class="kpi-lbl">Health Score</div></div>
      <div class="kpi"><div class="kpi-val">${float(report.get("total_cost_usd", 0.0)):.5f}</div><div class="kpi-lbl">Total Cost (USD)</div></div>
      <div class="kpi"><div class="kpi-val">{int(report.get("total_tokens_in", 0)) + int(report.get("total_tokens_out", 0)):,}</div><div class="kpi-lbl">Total Tokens</div></div>
      <div class="kpi"><div class="kpi-val">{int(report.get("total_duration_ms", 0)):,} ms</div><div class="kpi-lbl">Total Latency</div></div>
      <div class="kpi"><div class="kpi-val" style="color:#10B981;">${float(report.get("estimated_savings_usd", 0.0)):.5f}</div><div class="kpi-lbl">Est. Cost Savings</div></div>
      <div class="kpi"><div class="kpi-val" style="color:#38BDF8;">{int(report.get("estimated_latency_saved_ms", 0)):,} ms</div><div class="kpi-lbl">Est. Latency Saved</div></div>
    </div>
  </section>

  <section class="section">
    <h2>Diagnostic Findings ({len(findings)})</h2>
    {"".join(finding_cards)}
  </section>

  <section class="section">
    <h2>Execution Waterfall &amp; Step Metrics</h2>
    <div style="overflow-x:auto;">
      <table>
        <thead><tr><th>ID</th><th>Step</th><th>Kind</th><th>Timeline</th><th>Duration</th><th>In / Out Tokens</th><th>Cost</th><th>Flags</th></tr></thead>
        <tbody>{"".join(step_rows)}</tbody>
      </table>
    </div>
  </section>

  <section class="section">
    <h2>What-If Model Cost Comparison</h2>
    <table>
      <thead><tr><th>Model</th><th>Estimated Run Cost</th><th>Delta vs Active Model</th></tr></thead>
      <tbody>{"".join(model_rows)}</tbody>
    </table>
  </section>

  <section class="section">
    <h2>Recommended Policy Guardrail JSON</h2>
    <pre>{esc(policy_json_text)}</pre>
  </section>
</div>
</body>
</html>
"""
