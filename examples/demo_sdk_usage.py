"""Minimal 5-line SDK instrumentation example for TraceLens AI.

Run from the repository root:
    python examples/demo_sdk_usage.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tracelens import TracePolicy, TraceRecorder, analyze_trace, trace_step
from tracelens.cli import format_cli_summary


@trace_step(name="Retrieve Support Docs", kind="rag", tool_name="kb_search")
def retrieve_docs(query: str) -> dict:
    return {"query": query, "hits": 4, "top_score": 0.89}


@trace_step(name="Synthesize Answer", kind="llm", model="qwen-plus")
def synthesize_answer(context: dict) -> dict:
    return {
        "answer": f"Resolved query based on {context['hits']} docs.",
        "tokens_in": 1240,
        "tokens_out": 260,
        "tokens_cached": 300,
    }


def main() -> None:
    policy = TracePolicy(
        max_steps=8,
        max_step_tokens=4000,
        max_total_cost_usd=0.05,
        allowed_tools=["kb_search"],
        block_pii_in_tool_args=True,
    )
    with TraceRecorder(
        title="SDK Quickstart Demo Trace",
        agent_name="demo-support-agent",
        default_model="qwen-plus",
        policy=policy,
    ) as rec:
        docs = retrieve_docs("how to rotate sso certificate")
        synthesize_answer(docs)

    report = analyze_trace(rec.to_dict())
    print(format_cli_summary(report))


if __name__ == "__main__":
    main()
