# Devpost Submission Copy — GenHacks 2026

> Ready-to-paste submission kit for **GenHacks 2026** (`Track: AI, Agentic Systems, Cybersecurity, and Dev Tools`).

---

## Quick Form Fields (Copy & Paste)

- **Project Name**: `TraceLens AI`
- **Tagline (96 / 100 chars)**: `Zero-dependency visual replay, cost profiler & policy guardrail debugger for AI agent workflows.`
- **Track**: `AI, Agentic Systems, Cybersecurity, and Dev Tools`
- **Built With**: `python`, `javascript`, `html5`, `css3`, `svg`, `github-pages`
- **Try It Out / Live Demo URL**: `https://zhouhongbao-cpu.github.io/tracelens-ai/`
- **GitHub Repository URL**: `https://github.com/ZhouHongbao-cpu/tracelens-ai`
- **License**: `Apache-2.0`

---

## Project Story (Devpost Markdown Body)

### Inspiration

As developers ship multi-step AI agents—combining LLMs, RAG pipelines, and tool calling—failures no longer look like clean stack traces. Instead, an agent silently enters a tool retry loop, snowballs its prompt context past 8,000 tokens, invokes a sensitive tool without human-in-the-loop (HITL) approval, leaks sensitive fields into tool arguments, or wastes seconds executing independent tool calls sequentially.

When we tried debugging our own agentic workflows, existing observability tools asked for cloud sign-ups, API keys, bulky SDK dependency trees, and uploading internal traces to third-party SaaS backends. We wanted something that feels like **Chrome DevTools meets a policy firewall for AI agents**: instant in the browser, deterministic in CI, completely local-first, and built with zero runtime dependencies.

### What it does

**TraceLens AI** is a zero-dependency visual replay workbench, cost profiler, and policy guardrail debugger built around an open, lightweight trace schema (`tracelens/v1`):

- **Interactive Browser Workbench (Zero Install, Zero CDN)**: Hosted on GitHub Pages (and runnable offline via `docs/index.html`), featuring 4 realistic multi-step agent traces (`RAG Context Bloat`, `Coding Retry Loop`, `Finance Policy Guardrail Violation`, and `Multi-Agent Parallel Optimization`) plus drag-and-drop JSON upload for custom traces.
- **Dual Execution Views + Time-Travel Replay**: Inspect exact step timings in a **Waterfall Timeline**, switch to an interactive **SVG DAG Topology** rendered from `parent_id` edges, inspect formatted input/output JSON per step, and scrub through **Time-Travel Replay** (`Step 1 .. N`) to watch cumulative tokens and cost evolve in real time.
- **5 Deterministic Diagnostic Rules**: Automatically flags `TOOL_RETRY_LOOP`, `CONTEXT_BLOAT_SPIKE`, `POLICY_GUARDRAIL_BREACH` (unauthorized tools, missing HITL confirmation, synthetic PII/token patterns in tool arguments), `REDUNDANT_RAG_RETRIEVAL`, and `SERIAL_LATENCY_BOTTLENECK`—computing an overall Health Score (`0–100`), estimated cost/latency savings, and a recommended policy.
- **What-If 6-Model Cost Simulator & Live Policy Playground**: Compare projected trace costs instantaneously across `gpt-4o`, `claude-sonnet-4`, `gemini-2.5-flash`, `qwen-plus`, `deepseek-v3`, and `llama-3.3-70b`, and toggle policy sliders/switches live to see which steps get blocked before production deployment.
- **Pure-Stdlib Python SDK & CI CLI Gate**: Instrument any Python agent with `TraceRecorder` / `@trace_step`, run `python -m tracelens analyze <trace.json>`, export self-contained HTML audit reports or recommended policy JSONs, and enforce `--fail-on-high` gates directly inside CI/CD pipelines.

### How we built it

We designed **TraceLens AI** around a dual-runtime architecture sharing one strict `tracelens/v1` JSON contract:

1. **Pure Python Standard Library Core (`tracelens/`)**: Built the schema validator (`schema.py`), non-intrusive instrumentation recorder (`recorder.py`), deterministic rule & cost engine (`analyzer.py`), and CLI (`cli.py`) using only Python's standard library—zero third-party packages and zero outbound network module imports.
2. **Client-Side JS Engine & DevTools UI (`docs/`)**: Implemented a matching zero-dependency JavaScript diagnostic engine (`docs/engine/analyzer.js`), 4 synthetic high-fidelity multi-step agent trace fixtures (`docs/data/sample_traces.js`), and a responsive Dark/Light DevTools workbench (`docs/index.html`, `docs/styles.css`, `docs/app.js`) with dynamic SVG DAG rendering, safe DOM manipulation (`textContent` / strict HTML escaping), and one-click HTML/JSON report export.
3. **Automated Quality & Security Verification (`tests/`)**: Wrote **25 unit tests** in Python's built-in `unittest` covering SDK trace generation, precision and zero-false-positive behavior across all 5 rules, 6-model pricing parity, What-If policy overrides, CLI `--fail-on-high` exit codes, HTML escaping, and an AST-level check proving zero outbound network imports.

### Challenges we ran into

- **Keeping Python and Browser Engines in Parity**: Ensuring that deterministic rule findings, Health Score math, model pricing deltas, and policy override outputs match cleanly across both the Python CLI and browser JS workbench without a shared build bundler required freezing a strict `tracelens/v1` schema up front.
- **Zero-CDN Interactive Visualization & XSS Safety**: Building a crisp waterfall timeline, parent-child SVG DAG layout, and cost comparison charts in pure HTML/CSS/SVG/JS—while safely rendering arbitrary user-uploaded JSON traces without introducing DOM XSS—required strict text-node rendering and explicit HTML escaping for exported single-file reports.
- **Actionable Signal Without False-Positive Noise**: Designing deterministic thresholds for retry loops, context spikes, duplicate RAG queries, and parallelizable sibling spans so that healthy agent traces stay clean while genuine anti-patterns trigger clear, quantified savings.

### Accomplishments that we're proud of

- **True Zero-Dependency, Zero-Network Engineering**: Both the Python CLI/SDK and the GitHub Pages Web Workbench run completely offline with zero third-party packages, zero CDN requests, and zero telemetry—ideal for security-conscious teams and hackathon judges alike.
- **Unified Cost + Performance + Security Lens**: Rather than treating agent cost optimization, latency debugging, and policy guardrails as separate tools, TraceLens AI connects them in one interactive loop where every policy change immediately updates findings, health scores, and exportable guardrails.
- **Verified Engineering Rigor**: Backed by **25 automated unit tests**, synthetic-only fixtures (`demo-user@example.invalid` / `TEST_TOKEN_PLACEHOLDER`), Apache-2.0 licensing, and a clear defensive `SECURITY.md`.

### What we learned

- Deterministic rule engines catch a remarkably high percentage of real-world agentic failures (retry spirals, context bloat, missing HITL gates, serial fan-out) in milliseconds and at zero inference cost—making them a natural first line of defense before heavier evaluation pipelines.
- Pairing trace visualization with **interactive What-If controls** (model switching + live policy sliders) turns static logs into an intuitive decision tool that developers immediately act on.

### What's next for TraceLens AI

- **OpenTelemetry (`OTLP`) & Framework Adapters**: Add zero-dependency importers to convert OpenTelemetry GenAI spans, LangGraph, CrewAI, and MCP tool logs into `tracelens/v1`.
- **Multi-Trace Diffing & Regression Tracking**: Compare "before vs. after" prompt/policy runs side by side in the browser and CI to verify cost drops and zero guardrail regressions.
- **Custom Declarative Policy Packs**: Allow teams to share versioned JSON policy packs tailored to finance, healthcare, and internal developer workflows.
