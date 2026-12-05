"""Comprehensive unittest suite for TraceLens AI (25 tests, zero third-party deps)."""

from __future__ import annotations

import ast
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from tracelens import (
    MODEL_PRICING,
    SCHEMA_VERSION,
    TracePolicy,
    TraceRecorder,
    analyze_trace,
    export_policy_json,
    render_html_report,
    trace_step,
    validate_trace,
)
from tracelens.analyzer import (
    RULE_CONTEXT_BLOAT_SPIKE,
    RULE_POLICY_GUARDRAIL_BREACH,
    RULE_REDUNDANT_RAG_RETRIEVAL,
    RULE_SERIAL_LATENCY_BOTTLENECK,
    RULE_TOOL_RETRY_LOOP,
    compute_step_cost_usd,
)

EXAMPLES_DIR = ROOT_DIR / "examples"


def _make_clean_parallel_trace() -> dict:
    """Return a clean, parallelized, policy-compliant trace that must produce zero findings."""
    return {
        "schema_version": SCHEMA_VERSION,
        "trace_id": "tr_clean_001",
        "title": "Clean Parallel Compliant Agent",
        "category": "clean",
        "summary": "Well-optimized workflow with concurrent tool fan-out and HITL approval.",
        "agent_name": "clean-agent",
        "default_model": "gemini-2.5-flash",
        "started_at": "2026-12-05T10:30:00Z",
        "policy": {
            "max_steps": 10,
            "max_step_tokens": 5000,
            "max_total_cost_usd": 0.05,
            "max_consecutive_same_tool": 3,
            "allowed_tools": ["kb_search", "fetch_metrics", "fetch_docs", "issue_refund"],
            "require_hitl_tools": ["issue_refund"],
            "block_pii_in_tool_args": True,
        },
        "steps": [
            {
                "step_id": "s1",
                "parent_id": None,
                "name": "Plan",
                "kind": "llm",
                "status": "ok",
                "start_ms": 0,
                "duration_ms": 300,
                "model": "gemini-2.5-flash",
                "tokens_in": 900,
                "tokens_out": 150,
                "tokens_cached": 200,
                "tool_name": None,
                "hitl_approved": False,
                "input": {"task": "Summarize status"},
                "output": {"plan": "parallel_fetch"},
                "tags": ["planner"],
            },
            {
                "step_id": "s2",
                "parent_id": "s1",
                "name": "Search Docs",
                "kind": "rag",
                "status": "ok",
                "start_ms": 310,
                "duration_ms": 400,
                "model": None,
                "tokens_in": 0,
                "tokens_out": 0,
                "tokens_cached": 0,
                "tool_name": "kb_search",
                "hitl_approved": False,
                "input": {"query": "kubernetes pod autoscaling policy"},
                "output": {"hits": 3},
                "tags": ["rag"],
            },
            {
                "step_id": "s3",
                "parent_id": "s1",
                "name": "Fetch Latency Metrics",
                "kind": "tool",
                "status": "ok",
                "start_ms": 315,
                "duration_ms": 380,
                "model": None,
                "tokens_in": 0,
                "tokens_out": 0,
                "tokens_cached": 0,
                "tool_name": "fetch_metrics",
                "hitl_approved": False,
                "input": {"service": "gateway-api"},
                "output": {"p95_ms": 42},
                "tags": ["tool"],
            },
            {
                "step_id": "s4",
                "parent_id": "s1",
                "name": "Fetch Release Notes",
                "kind": "tool",
                "status": "ok",
                "start_ms": 320,
                "duration_ms": 360,
                "model": None,
                "tokens_in": 0,
                "tokens_out": 0,
                "tokens_cached": 0,
                "tool_name": "fetch_docs",
                "hitl_approved": False,
                "input": {"release": "v2.4"},
                "output": {"notes": 5},
                "tags": ["tool"],
            },
            {
                "step_id": "s5",
                "parent_id": "s1",
                "name": "Approved Refund Action",
                "kind": "tool",
                "status": "ok",
                "start_ms": 730,
                "duration_ms": 180,
                "model": None,
                "tokens_in": 0,
                "tokens_out": 0,
                "tokens_cached": 0,
                "tool_name": "issue_refund",
                "hitl_approved": True,
                "input": {"invoice_id": "INV-1001", "amount_usd": 25.0},
                "output": {"refund_id": "RF-99"},
                "tags": ["hitl-approved"],
            },
            {
                "step_id": "s6",
                "parent_id": "s1",
                "name": "Final Synthesis",
                "kind": "llm",
                "status": "ok",
                "start_ms": 930,
                "duration_ms": 410,
                "model": "gemini-2.5-flash",
                "tokens_in": 1500,
                "tokens_out": 280,
                "tokens_cached": 600,
                "tool_name": None,
                "hitl_approved": False,
                "input": {"merged": True},
                "output": {"summary": "All systems healthy."},
                "tags": ["final"],
            },
        ],
    }


class TestSchemaValidation(unittest.TestCase):
    def test_01_valid_trace_passes_and_normalizes(self) -> None:
        ok, err, norm = validate_trace(_make_clean_parallel_trace())
        self.assertTrue(ok, msg=err)
        self.assertIsNone(err)
        assert norm is not None
        self.assertEqual(norm["schema_version"], SCHEMA_VERSION)
        self.assertEqual(len(norm["steps"]), 6)

    def test_02_rejects_wrong_schema_version_and_empty_steps(self) -> None:
        bad_ver = _make_clean_parallel_trace()
        bad_ver["schema_version"] = "tracelens/v99"
        ok, err, _ = validate_trace(bad_ver)
        self.assertFalse(ok)
        self.assertIn("schema_version", err or "")

        empty_steps = _make_clean_parallel_trace()
        empty_steps["steps"] = []
        ok2, err2, _ = validate_trace(empty_steps)
        self.assertFalse(ok2)
        self.assertIn("steps", err2 or "")

    def test_03_rejects_invalid_kind_status_and_negative_metrics(self) -> None:
        bad_kind = _make_clean_parallel_trace()
        bad_kind["steps"][0]["kind"] = "arbitrary_exec"
        ok, err, _ = validate_trace(bad_kind)
        self.assertFalse(ok)
        self.assertIn("kind", err or "")

        bad_tokens = _make_clean_parallel_trace()
        bad_tokens["steps"][0]["tokens_in"] = -50
        ok2, err2, _ = validate_trace(bad_tokens)
        self.assertFalse(ok2)
        self.assertIn("tokens_in", err2 or "")

    def test_04_rejects_duplicate_step_ids(self) -> None:
        dup = _make_clean_parallel_trace()
        dup["steps"][1]["step_id"] = "s1"
        ok, err, _ = validate_trace(dup)
        self.assertFalse(ok)
        self.assertIn("Duplicate step_id", err or "")


class TestRecorderSdk(unittest.TestCase):
    def test_05_recorder_nested_spans_parent_linkage_and_save_reload(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_file = Path(tmp) / "recorded.json"
            with TraceRecorder(
                title="Nested SDK Recording",
                agent_name="test-agent",
                default_model="qwen-plus",
                policy=TracePolicy(max_steps=8),
            ) as rec:
                with rec.step("Root Plan", kind="llm") as root_h:
                    root_h.set_tokens(tokens_in=500, tokens_out=100, tokens_cached=100)
                    with rec.step("Child Tool", kind="tool", tool_name="calc") as child_h:
                        child_h.set_output({"value": 42})
                    root_h.set_output({"done": True})
            rec.save(out_file)

            loaded = json.loads(out_file.read_text(encoding="utf-8"))
            ok, err, norm = validate_trace(loaded)
            self.assertTrue(ok, msg=err)
            assert norm is not None
            self.assertEqual(len(norm["steps"]), 2)
            self.assertIsNone(norm["steps"][0]["parent_id"])
            self.assertEqual(norm["steps"][1]["parent_id"], norm["steps"][0]["step_id"])
            self.assertEqual(norm["steps"][0]["tokens_in"], 500)

    def test_06_trace_step_decorator_passthrough_without_active_recorder(self) -> None:
        @trace_step(name="Standalone Add", kind="tool")
        def add(a: int, b: int) -> int:
            return a + b

        self.assertEqual(add(3, 4), 7)

    def test_07_trace_step_decorator_records_inside_context_and_captures_errors(self) -> None:
        @trace_step(name="LLM Step", kind="llm", model="deepseek-v3")
        def fake_llm(prompt: str) -> dict:
            return {"text": prompt, "tokens_in": 800, "tokens_out": 200}

        @trace_step(name="Failing Tool", kind="tool", tool_name="broken_tool")
        def failing_tool() -> None:
            raise RuntimeError("simulated timeout")

        with TraceRecorder(title="Decorator Test", default_model="deepseek-v3") as rec:
            fake_llm("hello")
            with self.assertRaises(RuntimeError):
                failing_tool()

        doc = rec.to_dict()
        self.assertEqual(len(doc["steps"]), 2)
        self.assertEqual(doc["steps"][0]["tokens_in"], 800)
        self.assertEqual(doc["steps"][1]["status"], "error")
        self.assertEqual(doc["steps"][1]["output"]["error_type"], "RuntimeError")


class TestDiagnosticRulesAndExamples(unittest.TestCase):
    def _load_example(self, filename: str) -> dict:
        return json.loads((EXAMPLES_DIR / filename).read_text(encoding="utf-8"))

    def test_08_clean_trace_zero_false_positives_health_100(self) -> None:
        report = analyze_trace(_make_clean_parallel_trace())
        self.assertEqual(report["findings"], [])
        self.assertEqual(report["health_score"], 100)
        self.assertEqual(report["estimated_savings_usd"], 0.0)
        self.assertEqual(report["estimated_latency_saved_ms"], 0)

    def test_09_example_rag_context_bloat_triggers_bloat_and_duplicate_rag(self) -> None:
        trace = self._load_example("rag_context_bloat.json")
        report = analyze_trace(trace)
        rules = {f["rule"] for f in report["findings"]}
        self.assertIn(RULE_REDUNDANT_RAG_RETRIEVAL, rules)
        self.assertIn(RULE_CONTEXT_BLOAT_SPIKE, rules)
        rag_findings = [f for f in report["findings"] if f["rule"] == RULE_REDUNDANT_RAG_RETRIEVAL]
        self.assertEqual(rag_findings[0]["step_ids"], ["s2", "s4", "s5"])
        self.assertLess(report["health_score"], 70)
        self.assertGreater(report["estimated_savings_usd"], 0.0)
        self.assertGreaterEqual(report["estimated_latency_saved_ms"], 1000)

    def test_10_example_coding_retry_loop_triggers_retry_loop_and_budget_breach(self) -> None:
        trace = self._load_example("coding_retry_loop.json")
        report = analyze_trace(trace)
        rules = {f["rule"] for f in report["findings"]}
        self.assertIn(RULE_TOOL_RETRY_LOOP, rules)
        self.assertIn(RULE_POLICY_GUARDRAIL_BREACH, rules)
        retry_findings = [f for f in report["findings"] if f["rule"] == RULE_TOOL_RETRY_LOOP]
        self.assertEqual(retry_findings[0]["severity"], "high")
        self.assertGreaterEqual(len(retry_findings[0]["step_ids"]), 4)

    def test_11_example_finance_policy_guardrail_triggers_all_three_policy_checks(self) -> None:
        trace = self._load_example("finance_policy_guardrail.json")
        report = analyze_trace(trace)
        policy_findings = [f for f in report["findings"] if f["rule"] == RULE_POLICY_GUARDRAIL_BREACH]
        titles = " | ".join(f["title"].lower() for f in policy_findings)
        self.assertIn("unauthorized tool", titles)
        self.assertIn("hitl", titles)
        self.assertIn("pii", titles)
        blocked_steps = {sm["step_id"] for sm in report["step_metrics"] if sm["blocked_by_policy"]}
        self.assertTrue({"s4", "s5", "s6"}.issubset(blocked_steps))

    def test_12_example_research_parallel_opt_triggers_only_serial_bottleneck(self) -> None:
        trace = self._load_example("research_parallel_opt.json")
        report = analyze_trace(trace)
        rules = [f["rule"] for f in report["findings"]]
        self.assertEqual(rules, [RULE_SERIAL_LATENCY_BOTTLENECK])
        self.assertEqual(report["findings"][0]["step_ids"], ["s2", "s3", "s4", "s5"])
        # Serial sum = 1120+1280+960+1140 = 4500; parallel max = 1280; saved = 3220 ms
        self.assertEqual(report["estimated_latency_saved_ms"], 3220)

    def test_13_alternating_edit_test_error_cycle_detected_as_retry_loop(self) -> None:
        with TraceRecorder(title="Alternating Loop", default_model="gpt-4o") as rec:
            for i in range(3):
                rec.record_step(f"Patch {i}", kind="tool", tool_name="patch_file", duration_ms=100, start_ms=i * 600)
                rec.record_step(
                    f"Test {i}",
                    kind="retry" if i > 0 else "tool",
                    status="error",
                    tool_name="run_tests",
                    duration_ms=250,
                    start_ms=i * 600 + 120,
                )
                rec.record_step(
                    f"Think {i}",
                    kind="llm",
                    tokens_in=1000,
                    tokens_out=150,
                    duration_ms=200,
                    start_ms=i * 600 + 380,
                )
        report = analyze_trace(rec.to_dict())
        rules = {f["rule"] for f in report["findings"]}
        self.assertIn(RULE_TOOL_RETRY_LOOP, rules)

    def test_14_parallel_overlapping_tools_do_not_false_positive_serial_bottleneck(self) -> None:
        report = analyze_trace(_make_clean_parallel_trace())
        rules = {f["rule"] for f in report["findings"]}
        self.assertNotIn(RULE_SERIAL_LATENCY_BOTTLENECK, rules)

    def test_15_context_bloat_relative_spike_without_exceeding_max_step_tokens(self) -> None:
        trace = _make_clean_parallel_trace()
        trace["policy"]["max_step_tokens"] = 10000
        trace["steps"][0]["tokens_in"] = 1000
        trace["steps"][5]["tokens_in"] = 4000  # 4x jump and >= 2500
        report = analyze_trace(trace)
        rules = {f["rule"] for f in report["findings"]}
        self.assertIn(RULE_CONTEXT_BLOAT_SPIKE, rules)


class TestPricingWhatIfAndExports(unittest.TestCase):
    def test_16_six_model_pricing_formula_exactness(self) -> None:
        self.assertEqual(len(MODEL_PRICING), 6)
        # 1M uncached input + 1M output on gpt-4o = $2.50 + $10.00 = $12.50
        self.assertAlmostEqual(compute_step_cost_usd(1_000_000, 1_000_000, 0, "gpt-4o"), 12.50, places=5)
        # 1M cached input (50% discount) + 0 output on claude-sonnet-4 = $1.50
        self.assertAlmostEqual(
            compute_step_cost_usd(1_000_000, 0, 1_000_000, "claude-sonnet-4"), 1.50, places=5
        )
        # gemini-2.5-flash 1M in + 1M out = $0.75
        self.assertAlmostEqual(
            compute_step_cost_usd(1_000_000, 1_000_000, 0, "gemini-2.5-flash"), 0.75, places=5
        )

    def test_17_model_override_and_six_model_comparison(self) -> None:
        trace = json.loads((EXAMPLES_DIR / "rag_context_bloat.json").read_text(encoding="utf-8"))
        rep_gpt = analyze_trace(trace, model_override="gpt-4o")
        rep_flash = analyze_trace(trace, model_override="gemini-2.5-flash")
        rep_claude = analyze_trace(trace, model_override="claude-sonnet-4")

        self.assertEqual(len(rep_gpt["model_comparison"]), 6)
        self.assertLess(rep_flash["total_cost_usd"], rep_gpt["total_cost_usd"])
        self.assertGreater(rep_claude["total_cost_usd"], rep_gpt["total_cost_usd"])
        self.assertEqual(rep_flash["model"], "gemini-2.5-flash")

    def test_18_what_if_policy_override_dynamically_toggles_alerts(self) -> None:
        clean = _make_clean_parallel_trace()
        self.assertEqual(analyze_trace(clean)["findings"], [])

        strict = analyze_trace(clean, policy_override={"max_step_tokens": 1200, "max_steps": 4})
        rules = {f["rule"] for f in strict["findings"]}
        self.assertIn(RULE_CONTEXT_BLOAT_SPIKE, rules)
        self.assertIn(RULE_POLICY_GUARDRAIL_BREACH, rules)

        fin = json.loads((EXAMPLES_DIR / "finance_policy_guardrail.json").read_text(encoding="utf-8"))
        no_pii_rep = analyze_trace(fin, policy_override={"block_pii_in_tool_args": False})
        pii_titles = [f["title"].lower() for f in no_pii_rep["findings"] if "pii" in f["title"].lower()]
        self.assertEqual(pii_titles, [])

    def test_19_html_report_xss_escaping_and_csp_header(self) -> None:
        trace = _make_clean_parallel_trace()
        trace["title"] = '<script>alert("xss")</script>Audit'
        trace["steps"][0]["name"] = '<img src=x onerror=alert(1)>'
        report = analyze_trace(trace)
        html_doc = render_html_report(trace, report)

        self.assertIn("<!DOCTYPE html>", html_doc)
        self.assertIn('http-equiv="Content-Security-Policy"', html_doc)
        self.assertNotIn('<script>alert("xss")</script>', html_doc)
        self.assertNotIn("<img src=x onerror=alert(1)>", html_doc)
        self.assertIn("&lt;script&gt;", html_doc)

    def test_20_export_policy_json_is_valid_json(self) -> None:
        trace = json.loads((EXAMPLES_DIR / "coding_retry_loop.json").read_text(encoding="utf-8"))
        report = analyze_trace(trace)
        raw = export_policy_json(report["recommended_policy"])
        parsed = json.loads(raw)
        self.assertIn("max_consecutive_same_tool", parsed)
        self.assertLessEqual(parsed["max_consecutive_same_tool"], 2)


class TestCliAndCompliance(unittest.TestCase):
    def _run_cli(self, *cli_args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, "-m", "tracelens", *cli_args],
            cwd=str(ROOT_DIR),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )

    def test_21_cli_analyze_text_and_json_modes(self) -> None:
        proc_txt = self._run_cli("analyze", str(EXAMPLES_DIR / "rag_context_bloat.json"))
        self.assertEqual(proc_txt.returncode, 0, msg=proc_txt.stderr)
        self.assertIn("CONTEXT_BLOAT_SPIKE", proc_txt.stdout)
        self.assertIn("REDUNDANT_RAG_RETRIEVAL", proc_txt.stdout)

        proc_json = self._run_cli(
            "analyze",
            str(EXAMPLES_DIR / "research_parallel_opt.json"),
            "--model",
            "qwen-plus",
            "--json",
        )
        self.assertEqual(proc_json.returncode, 0, msg=proc_json.stderr)
        payload = json.loads(proc_json.stdout)
        self.assertEqual(payload["model"], "qwen-plus")
        self.assertEqual(payload["estimated_latency_saved_ms"], 3220)

    def test_22_cli_html_and_policy_export_flags(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            html_path = Path(tmp) / "audit.html"
            pol_path = Path(tmp) / "policy.json"
            proc = self._run_cli(
                "analyze",
                str(EXAMPLES_DIR / "finance_policy_guardrail.json"),
                "--html",
                str(html_path),
                "--export-policy",
                str(pol_path),
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            self.assertTrue(html_path.is_file())
            self.assertTrue(pol_path.is_file())
            self.assertIn("TraceLens AI", html_path.read_text(encoding="utf-8"))
            self.assertTrue(json.loads(pol_path.read_text(encoding="utf-8"))["block_pii_in_tool_args"])

    def test_23_cli_fail_on_high_exit_codes_and_missing_file(self) -> None:
        proc_high = self._run_cli(
            "analyze", str(EXAMPLES_DIR / "coding_retry_loop.json"), "--fail-on-high"
        )
        self.assertEqual(proc_high.returncode, 1)

        with tempfile.TemporaryDirectory() as tmp:
            clean_file = Path(tmp) / "clean.json"
            clean_file.write_text(json.dumps(_make_clean_parallel_trace()), encoding="utf-8")
            proc_clean = self._run_cli("analyze", str(clean_file), "--fail-on-high")
            self.assertEqual(proc_clean.returncode, 0)

        proc_missing = self._run_cli("analyze", str(EXAMPLES_DIR / "nonexistent_trace.json"))
        self.assertEqual(proc_missing.returncode, 2)

    def test_24_demo_sdk_usage_script_executes_cleanly(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(EXAMPLES_DIR / "demo_sdk_usage.py")],
            cwd=str(ROOT_DIR),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)
        self.assertIn("Health Score  : 100/100", proc.stdout)

    def test_25_ast_zero_third_party_deps_and_zero_network_imports(self) -> None:
        """Self-verification: tracelens package uses stdlib only and imports zero network modules."""
        stdlib_names = set(sys.stdlib_module_names) | {"__future__", "tracelens"}
        forbidden_network = {
            "socket",
            "ssl",
            "http",
            "urllib",
            "ftplib",
            "smtplib",
            "poplib",
            "imaplib",
            "telnetlib",
            "xmlrpc",
            "requests",
            "httpx",
            "aiohttp",
            "paramiko",
        }
        pkg_dir = ROOT_DIR / "tracelens"
        py_files = sorted(pkg_dir.rglob("*.py"))
        self.assertGreaterEqual(len(py_files), 5)

        third_party_hits = []
        network_hits = []
        for py_file in py_files:
            tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        root_mod = alias.name.split(".")[0]
                        if root_mod not in stdlib_names:
                            third_party_hits.append((py_file.name, root_mod))
                        if root_mod in forbidden_network:
                            network_hits.append((py_file.name, root_mod))
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    root_mod = node.module.split(".")[0]
                    if root_mod not in stdlib_names:
                        third_party_hits.append((py_file.name, root_mod))
                    if root_mod in forbidden_network:
                        network_hits.append((py_file.name, root_mod))

        self.assertEqual(third_party_hits, [], f"Unexpected third-party imports: {third_party_hits}")
        self.assertEqual(network_hits, [], f"Forbidden network imports detected: {network_hits}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
