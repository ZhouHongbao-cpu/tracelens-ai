# TraceLens AI

**Zero-Dependency Visual Replay, Cost Profiler & Policy Guardrail Debugger for Agentic Workflows**

> **GenHacks 2026 Track**: `AI, Agentic Systems, Cybersecurity, and Dev Tools`  
> **Live Interactive Workbench**: https://zhouhongbao-cpu.github.io/tracelens-ai/  
> **GitHub Repository**: https://github.com/ZhouHongbao-cpu/tracelens-ai  
> **License**: Apache-2.0 | **Runtime Dependencies**: `0` | **Outbound Network Calls**: `0`

---

## Why TraceLens AI?

Multi-step AI agents rarely fail cleanly—they fail **silently and expensively**:

- A coding agent gets stuck in a repeated tool retry loop and burns through token budgets.
- A RAG workflow issues redundant retrieval queries while snowballing context windows past 8,000+ tokens.
- An enterprise workflow agent calls an unapproved tool, skips human-in-the-loop (HITL) approval on a sensitive action, or passes sensitive fields into tool arguments.
- A multi-agent researcher executes independent sibling tool calls sequentially, adding seconds of avoidable latency.

Most observability platforms require cloud accounts, heavy SDK dependency trees, and shipping proprietary traces to third-party servers. **TraceLens AI** takes a **local-first, zero-dependency, deterministic** approach: inspect, replay, simulate model costs, and enforce policy guardrails directly in your browser or CI pipeline—with **zero external dependencies and zero outbound network calls**.

---

## Architecture Overview

```mermaid
flowchart LR
    A["Agentic Workflow"] --> B["Python SDK (TraceRecorder / trace_step)"]
    B --> C["TraceLens JSON v1 (tracelens/v1)"]
    C --> D["Python CLI Analyzer (python -m tracelens)"]
    C --> E["Browser Workbench (docs/index.html)"]
    D --> F["JSON Summary / Standalone HTML / Policy JSON / CI Gate"]
    E --> G["Waterfall Timeline & SVG DAG"]
    E --> H["Time-Travel Replay Scrubber"]
    E --> I["6-Model What-If Cost Simulator & Live Policy Playground"]
```

Both the **Python CLI engine (`tracelens/`)** and the **client-side browser engine (`docs/engine/analyzer.js`)** implement the same frozen `tracelens/v1` trace contract and deterministic rule set so local debugging, web demos, and CI checks stay completely aligned.

---

## Interactive Web Workbench (`docs/`)

Open the [Live Interactive Workbench](https://zhouhongbao-cpu.github.io/tracelens-ai/)—or double-click `docs/index.html` offline with **zero CDN requests**:

1. **Instant Scenarios + Custom Upload**: Switch between 4 realistic multi-step agent traces (`RAG Bloat`, `Retry Loop`, `Policy Violation`, `Parallel Opt`) or drag-and-drop any `tracelens/v1` JSON file.
2. **Dual Execution Views**: Inspect exact timing bars in the **Waterfall Timeline**, toggle to an **Interactive SVG DAG** topology built from `parent_id` edges, and click any step to inspect formatted JSON input/output, token share, and rule findings.
3. **Time-Travel Replay Scrubber**: Press Play/Pause or scrub across `Step 1 .. N` to watch cumulative tokens, running cost, and step activations unfold step by step.
4. **What-If 6-Model Cost Simulator**: Recalculate total trace cost across 6 frontier and open-weight models in one click with live bar-chart comparisons.
5. **Live Policy Guardrail Playground & One-Click Export**: Adjust `Max Steps`, `Max Step Tokens`, `Max Consecutive Same Tool`, `Block PII in Tool Args`, and `Require HITL on Sensitive Tools` for instant re-diagnosis—then export a self-contained **HTML Audit Report** or **Recommended Policy JSON**.

---

## Five Deterministic Diagnostic Rules

TraceLens AI focuses on transparent, reproducible engineering and governance checks (no black-box LLM-as-a-judge required):

| Rule Code | High-Level Domain | What It Detects | Recommended Remediation |
| :--- | :--- | :--- | :--- |
| `TOOL_RETRY_LOOP` | Reliability & Cost Control | Consecutive repeated calls to the same tool exceeding `max_consecutive_same_tool` or overall step budget (`max_steps`). | Enforce per-tool retry caps, exponential backoff, and deterministic loop-break fallbacks. |
| `CONTEXT_BLOAT_SPIKE` | Prompt & Token Efficiency | Single-step input token surges exceeding `max_step_tokens` or rapid cumulative prompt growth across turns. | Apply sliding-window compaction, structured state summaries, and retrieved chunk budgets. |
| `POLICY_GUARDRAIL_BREACH` | Access Control & Data Governance | Calls outside `allowed_tools`, missing HITL approval on `require_hitl_tools`, or synthetic PII/token patterns in tool arguments when `block_pii_in_tool_args` is enabled. | Enforce server-side tool allowlists, mandatory HITL confirmation tokens, and argument redaction. |
| `REDUNDANT_RAG_RETRIEVAL` | Retrieval Efficiency | Duplicate or overlapping RAG retrieval steps returning low marginal value within the same trace. | Add query normalization/caching, document deduplication, and retrieval budget limits. |
| `SERIAL_LATENCY_BOTTLENECK` | Execution Performance | Independent sibling tool/RAG steps sharing a `parent_id` executed sequentially instead of concurrently. | Fan out independent sibling calls concurrently (`asyncio.gather` / parallel DAG branches). |

Every analysis outputs a `health_score` (`0–100`), per-step cost/flag metrics, `estimated_savings_usd`, `estimated_latency_saved_ms`, and an actionable `recommended_policy`.

---

## Supported Model Cost Matrix (What-If Simulator & CLI)

Reference pricing in USD per 1M tokens (used identically by CLI and Web Workbench for reproducible relative comparisons):

| Model ID | Input ($ / 1M tokens) | Output ($ / 1M tokens) |
| :--- | :---: | :---: |
| `gpt-4o` | `$2.50` | `$10.00` |
| `claude-sonnet-4` | `$3.00` | `$15.00` |
| `gemini-2.5-flash` | `$0.15` | `$0.60` |
| `qwen-plus` | `$0.40` | `$1.20` |
| `deepseek-v3` | `$0.27` | `$1.10` |
| `llama-3.3-70b` | `$0.59` | `$0.79` |

---

## Quick Start

### 1. Run CLI Diagnostics & CI Policy Gate (Python 3.10+, Zero Installs Required)

```bash
# Clone the repository
git clone https://github.com/ZhouHongbao-cpu/tracelens-ai.git
cd tracelens-ai

# Analyze a bundled trace with terminal summary
python -m tracelens analyze examples/rag_context_bloat.json

# Simulate another model, export standalone HTML + recommended policy, and fail CI on high-severity findings
python -m tracelens analyze examples/finance_policy_guardrail.json \
  --model gemini-2.5-flash \
  --html audit_report.html \
  --export-policy recommended_policy.json \
  --fail-on-high

# Machine-readable JSON output for automation pipelines
python -m tracelens analyze examples/coding_retry_loop.json --json
```

Bundled `tracelens/v1` example traces in `examples/`:
- `examples/rag_context_bloat.json` — Context snowballing & duplicate RAG retrieval
- `examples/coding_retry_loop.json` — Consecutive tool retry loop & step budget overrun
- `examples/finance_policy_guardrail.json` — Unauthorized tool call, missing HITL approval, and synthetic placeholder PII (`demo-user@example.invalid` / `TEST_TOKEN_PLACEHOLDER`)
- `examples/research_parallel_opt.json` — Sequential sibling research calls eligible for parallel fan-out

### 2. Instrument Your Own Agent in ~5 Lines (Python SDK)

```python
from tracelens.recorder import TraceRecorder

with TraceRecorder(title="Support Agent Run", agent_name="support-bot", default_model="gpt-4o") as rec:
    with rec.step("Retrieve KB", kind="rag", tokens_in=1200, tokens_out=150):
        pass  # your retrieval logic
    with rec.step("Draft Answer", kind="llm", tokens_in=2400, tokens_out=420):
        pass  # your model call
    rec.save("my_trace.json")
```

See `examples/demo_sdk_usage.py` for a full runnable example using both `TraceRecorder` and `@trace_step`, plus programmatic analysis via `tracelens.analyzer`.

### 3. Run the Automated Unit Test Suite

```bash
python -m unittest discover -s tests -v
```

The suite includes **25 unit tests** covering SDK trace recording, exact detection and zero-false-positive behavior across all 5 diagnostic rules, 6-model cost recalculation, What-If policy overrides, HTML/JSON report generation, `--fail-on-high` CLI exit codes, and automated **zero-dependency / zero-network import verification**.

---

## Zero-Dependency & Security-First Verification

- **Pure Python Standard Library**: `tracelens/` has no entries in `dependencies` inside `pyproject.toml` and never imports outbound networking libraries (`socket`, `urllib`, `http`, `requests`, `httpx`, etc.)—enforced automatically in `tests/test_tracelens.py`.
- **100% Client-Side Offline Workbench**: `docs/` ships zero external CDN scripts/fonts and renders all user-supplied trace fields through safe DOM text APIs (`textContent`) and strict HTML escaping.
- **Synthetic Fixtures Only**: All sample traces contain synthetic placeholders (`demo-user@example.invalid`, `TEST_TOKEN_PLACEHOLDER`) and zero real credentials or personal data. See [SECURITY.md](SECURITY.md) for full details.

---

## Repository Structure

```text
TraceLens-AI/
├── README.md                                 # Project overview, rules, SDK & CLI guide
├── LICENSE                                   # Apache License 2.0
├── SECURITY.md                               # Defensive-only & zero-network security policy
├── pyproject.toml                            # Zero-dependency Python packaging & CLI entry point
├── tracelens/                                # Pure stdlib Python SDK, analyzer & CLI
│   ├── __init__.py
│   ├── __main__.py
│   ├── schema.py                             # tracelens/v1 validation & normalization
│   ├── recorder.py                           # TraceRecorder context manager & @trace_step decorator
│   ├── analyzer.py                           # 5 deterministic rules, 6-model profiler & HTML export
│   └── cli.py                                # CLI interface & --fail-on-high CI gate
├── docs/                                     # GitHub Pages interactive Web Workbench (0 CDN)
│   ├── .nojekyll
│   ├── index.html
│   ├── styles.css
│   ├── app.js                                # Waterfall, SVG DAG, Time-Travel & Playground UI
│   ├── data/sample_traces.js                 # 4 built-in realistic agent traces
│   └── engine/analyzer.js                    # Pure browser JS rule & cost simulation engine
├── examples/                                 # 4 sample JSON traces + runnable SDK demo
│   ├── rag_context_bloat.json
│   ├── coding_retry_loop.json
│   ├── finance_policy_guardrail.json
│   ├── research_parallel_opt.json
│   └── demo_sdk_usage.py
├── tests/                                    # Automated unittest suite (25 tests)
│   └── test_tracelens.py
└── submission_devpost/                       # GenHacks 2026 submission copy & demo script
    ├── DEVPOST_SUBMISSION_COPY.md
    └── voiceover_script_85s.md
```

---

## License

Licensed under the [Apache License 2.0](LICENSE) — Copyright 2026 Hongbao Zhou.
