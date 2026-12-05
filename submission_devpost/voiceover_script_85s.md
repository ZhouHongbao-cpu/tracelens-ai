# TraceLens AI — 85-Second Demo Video Voiceover Script

> **Format**: 5-Act Structure | **Target Runtime**: ~85 seconds (well under the 3-minute Devpost limit)  
> **Pacing**: ~210 spoken words (~145–155 words/min, clear and conversational)  
> **Visual Setup**: Browser open to `https://zhouhongbao-cpu.github.io/tracelens-ai/` (Dark Mode) + Terminal window ready in `TraceLens-AI/`

---

## Act 1 (0:00–0:15) — The Hook & Problem
- **On-Screen Action**: Show the TraceLens AI Workbench landing view with the KPI bar and `RAG Support Agent` loaded. Briefly hover over the high token count and active alerts.
- **Voiceover**:
  > "AI agents don't usually crash with clean stack traces—they fail silently. A retry loop burns your budget, a RAG prompt bloats past eight thousand tokens, or an agent calls a sensitive tool without approval. Meet **TraceLens AI**: a zero-dependency visual replay workbench, cost profiler, and policy guardrail debugger for agentic workflows."

---

## Act 2 (0:15–0:34) — Visual Replay: Waterfall, SVG DAG & Time-Travel
- **On-Screen Action**: Click the `Coding Agent — Infinite Tool Retry Loop` sample. Point to the highlighted red retry bars in the **Waterfall Timeline**, click the **DAG Graph** tab to show the interactive SVG tree, then click a flagged step to open the **Step Inspector** and drag the **Time-Travel Replay Scrubber** across steps 1 to N.
- **Voiceover**:
  > "Running 100% locally in your browser with zero CDN requests or cloud sign-ups, TraceLens AI turns any agent trace into an interactive waterfall and SVG DAG topology. With the time-travel scrubber, you can replay execution step by step—watching cumulative tokens, latency, and a runaway tool retry loop unfold, then click any step to inspect its exact payload and root cause."

---

## Act 3 (0:34–0:53) — Live Policy Guardrail Playground
- **On-Screen Action**: Switch to the `Finance Workflow Agent — Policy Guardrail Violation` sample. Highlight the `POLICY_GUARDRAIL_BREACH` alerts (unauthorized tool, missing HITL on `issue_refund`, synthetic placeholder `demo-user@example.invalid`). Toggle `Require HITL on Sensitive Tools` and `Block PII in Tool Args`, and adjust `Max Step Tokens` to show instant live recalculation.
- **Voiceover**:
  > "Now let's check security governance. In this finance workflow trace—using purely synthetic placeholder data—TraceLens flags an unapproved tool call, a refund missing human-in-the-loop confirmation, and sensitive argument patterns. Using the Live Policy Playground, you can tune step caps, HITL gates, and PII rules and watch alerts and health scores recalculate in milliseconds."

---

## Act 4 (0:53–1:09) — What-If 6-Model Cost Simulator & Parallel Optimization
- **On-Screen Action**: Switch to `Multi-Agent Researcher — Serial Latency Bottleneck` showing the sequential sibling spans and estimated latency savings. Click through the **What-If Model Simulator** from `claude-sonnet-4` / `gpt-4o` to `gemini-2.5-flash` and `deepseek-v3` to animate the cost comparison bars, then click **Export HTML Report** and **Export Policy JSON**.
- **Voiceover**:
  > "Need faster, cheaper runs? TraceLens pinpoints sequential sibling calls you can parallelize, and lets you simulate costs across six frontier and open-weight models in one click—then export a self-contained HTML audit report or policy JSON."

---

## Act 5 (1:09–1:25) — Zero-Dependency Python SDK, CLI Gate & Closing
- **On-Screen Action**: Switch to terminal and run `python -m tracelens analyze examples/finance_policy_guardrail.json --fail-on-high`, followed by `python -m unittest discover -s tests -v` showing all tests passing cleanly. End on the Live Demo URL + GitHub repo card.
- **Voiceover**:
  > "For production CI/CD, our pure Python standard-library SDK and CLI run with zero third-party packages and zero outbound network calls—verified by our automated unit test suite and ready to block risky agent regressions via `--fail-on-high`. TraceLens AI is open source under Apache 2.0—try the live workbench today!"
