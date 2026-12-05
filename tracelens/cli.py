"""Zero-dependency CLI entrypoint for TraceLens AI."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from .analyzer import analyze_trace, export_policy_json, render_html_report
from .schema import MODEL_PRICING


def _ensure_utf8_streams() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except OSError:
                pass


def format_cli_summary(report: Dict[str, Any]) -> str:
    """Format a compact, high-signal terminal diagnostic summary."""
    lines: List[str] = [
        "=" * 72,
        f"TraceLens AI | {report['title']} ({report['trace_id']})",
        "=" * 72,
        f"Agent         : {report['agent_name']} | Model: {report['model']} | Steps: {report['step_count']}",
        f"Health Score  : {report['health_score']}/100",
        f"Total Cost    : ${report['total_cost_usd']:.5f} (Est. Savings: ${report['estimated_savings_usd']:.5f})",
        f"Total Tokens  : in={report['total_tokens_in']:,}, out={report['total_tokens_out']:,}, cached={report['total_tokens_cached']:,}",
        f"Total Latency : {report['total_duration_ms']:,} ms (Est. Saved: {report['estimated_latency_saved_ms']:,} ms)",
        "-" * 72,
    ]
    findings = report.get("findings", [])
    if findings:
        lines.append(f"Diagnostic Findings ({len(findings)}):")
        for item in findings:
            steps_str = ",".join(item.get("step_ids", []))
            lines.append(
                f"  [{item['id']}] [{item['severity'].upper()}] {item['rule']} (steps: {steps_str})"
            )
            lines.append(f"      Title      : {item['title']}")
            lines.append(f"      Detail     : {item['detail']}")
            lines.append(f"      Suggestion : {item['suggestion']}")
    else:
        lines.append("Diagnostic Findings (0): All checks passed cleanly.")

    lines.append("-" * 72)
    lines.append("Model What-If Cost Comparison:")
    for mc in report.get("model_comparison", []):
        sign = "+" if mc["delta_pct"] > 0 else ""
        marker = " *" if mc["model"] == report["model"] else "  "
        lines.append(
            f"{marker} {mc['model']:<18} ${mc['cost_usd']:.5f}  ({sign}{mc['delta_pct']:.1f}%)"
        )
    lines.append("=" * 72)
    return "\n".join(lines)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="tracelens",
        description="TraceLens AI — Offline Visual Replay, Cost Profiler & Policy Guardrail Debugger",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    analyze_p = subparsers.add_parser(
        "analyze",
        help="Analyze a TraceLens JSON v1 file for cost, latency, and policy issues.",
    )
    analyze_p.add_argument("trace_file", help="Path to the TraceLens JSON v1 file.")
    analyze_p.add_argument(
        "--model",
        dest="model",
        choices=list(MODEL_PRICING.keys()),
        default=None,
        help="Override model pricing for What-If cost simulation.",
    )
    analyze_p.add_argument(
        "--json",
        dest="as_json",
        action="store_true",
        help="Print structured diagnostic report as JSON.",
    )
    analyze_p.add_argument(
        "--html",
        dest="html_out",
        default=None,
        help="Write a self-contained single-file HTML audit report to this path.",
    )
    analyze_p.add_argument(
        "--export-policy",
        dest="policy_out",
        default=None,
        help="Write the recommended policy guardrail JSON to this path.",
    )
    analyze_p.add_argument(
        "--max-steps",
        type=int,
        default=None,
        help="What-If override for policy.max_steps.",
    )
    analyze_p.add_argument(
        "--max-step-tokens",
        type=int,
        default=None,
        help="What-If override for policy.max_step_tokens.",
    )
    analyze_p.add_argument(
        "--max-cost",
        type=float,
        default=None,
        help="What-If override for policy.max_total_cost_usd.",
    )
    analyze_p.add_argument(
        "--max-consecutive-tool",
        type=int,
        default=None,
        help="What-If override for policy.max_consecutive_same_tool.",
    )
    analyze_p.add_argument(
        "--fail-on-high",
        action="store_true",
        help="Exit with code 1 if any HIGH severity diagnostic finding is detected.",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    _ensure_utf8_streams()
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "analyze":
        trace_path = Path(args.trace_file)
        if not trace_path.is_file():
            print(f"[ERROR] Trace file not found: {args.trace_file}", file=sys.stderr)
            return 2

        try:
            raw_obj = json.loads(trace_path.read_text(encoding="utf-8-sig"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            print(f"[ERROR] Failed to read or parse JSON trace: {exc}", file=sys.stderr)
            return 2

        policy_override: Dict[str, Any] = {}
        if args.max_steps is not None:
            policy_override["max_steps"] = args.max_steps
        if args.max_step_tokens is not None:
            policy_override["max_step_tokens"] = args.max_step_tokens
        if args.max_cost is not None:
            policy_override["max_total_cost_usd"] = args.max_cost
        if args.max_consecutive_tool is not None:
            policy_override["max_consecutive_same_tool"] = args.max_consecutive_tool

        try:
            report = analyze_trace(
                raw_obj,
                policy_override=policy_override or None,
                model_override=args.model,
            )
        except ValueError as exc:
            print(f"[ERROR] {exc}", file=sys.stderr)
            return 2

        if args.html_out:
            out_html = Path(args.html_out)
            out_html.parent.mkdir(parents=True, exist_ok=True)
            out_html.write_text(render_html_report(raw_obj, report), encoding="utf-8")

        if args.policy_out:
            out_pol = Path(args.policy_out)
            out_pol.parent.mkdir(parents=True, exist_ok=True)
            out_pol.write_text(export_policy_json(report["recommended_policy"]), encoding="utf-8")

        if args.as_json:
            print(json.dumps(report, ensure_ascii=False, indent=2))
        else:
            print(format_cli_summary(report))

        if args.fail_on_high and any(f.get("severity") == "high" for f in report.get("findings", [])):
            return 1
        return 0

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
