"""TraceLens AI — Zero-Dependency Visual Replay, Cost Profiler & Policy Guardrail Debugger."""

from __future__ import annotations

from .analyzer import analyze_trace, export_policy_json, render_html_report
from .recorder import StepHandle, TraceRecorder, get_active_recorder, trace_step
from .schema import (
    MODEL_PRICING,
    SCHEMA_VERSION,
    VALID_KINDS,
    VALID_STATUSES,
    TraceDocument,
    TracePolicy,
    TraceStep,
    validate_trace,
)

__all__ = [
    "SCHEMA_VERSION",
    "MODEL_PRICING",
    "VALID_KINDS",
    "VALID_STATUSES",
    "TracePolicy",
    "TraceStep",
    "TraceDocument",
    "TraceRecorder",
    "StepHandle",
    "get_active_recorder",
    "trace_step",
    "validate_trace",
    "analyze_trace",
    "render_html_report",
    "export_policy_json",
]

__version__ = "0.1.0"
