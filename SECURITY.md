# Security Policy

## Defensive-Only & Offline-First Posture

**TraceLens AI** is designed strictly as a defensive observability, cost-profiling, and policy guardrail debugging toolkit for AI agent workflows.

1. **Zero Network Imports & Local-First Processing**
   - The Python SDK and CLI (`tracelens/`) depend exclusively on the Python Standard Library (`json`, `re`, `argparse`, `dataclasses`, `html`, `pathlib`, `time`, `uuid`, etc.) with **zero third-party runtime packages** and **zero outbound network module imports** (verified by automated AST unit tests).
   - The interactive Web Workbench (`docs/`) executes 100% client-side in the browser with **zero external CDN dependencies** and sends **zero telemetry or trace payloads** to any remote server.
2. **Zero Real PII & Synthetic Fixtures Only**
   - All bundled example traces (`examples/` and `docs/data/sample_traces.js`) use synthetic placeholders such as `demo-user@example.invalid` and `TEST_TOKEN_PLACEHOLDER` exclusively to demonstrate policy guardrail detection (`POLICY_GUARDRAIL_BREACH`).
   - Do **not** commit production traces containing real API keys, customer PII, or proprietary secrets to public repositories.
3. **Output & DOM Safety**
   - All dynamic trace fields rendered in the Web Workbench use safe DOM text assignment (`textContent`) or explicit HTML escaping to prevent DOM-based injection.
   - Exported standalone HTML audit reports escape all untrusted trace fields prior to serialization.
4. **Scope & Non-Goals**
   - TraceLens AI does not execute user-supplied agent code, does not issue live LLM API requests, and does not contain offensive payloads or scanning capabilities.

---

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `0.1.x` / `main` | Yes |

---

## Reporting a Vulnerability

If you discover a security bug (such as an HTML/SVG escaping issue in exported reports, schema validation bypass, or unintended data handling behavior):

1. **Do not open a public GitHub Issue** with sensitive details prior to coordination.
2. Report privately via **GitHub Security Advisories** on the repository:
   `https://github.com/ZhouHongbao-cpu/tracelens-ai/security/advisories/new`
3. Include a minimal, fully sanitized reproduction using synthetic placeholder traces (`<conceptual_placeholder>` / `demo-user@example.invalid`) and expected vs. observed behavior.

We follow Coordinated Vulnerability Disclosure (CVD): reports are acknowledged promptly, verified against minimal synthetic inputs, and disclosed only after a defensive patch is verified and released.
