/* TraceLens AI — Built-in Realistic Agent Trace Samples (TraceLens JSON v1)
 * Pure browser-compatible JS (no ES modules, zero external dependencies).
 * Zero real PII or exploit payloads: synthetic placeholders only.
 */
(function (global) {
  "use strict";

  var TRACELENS_SAMPLES = [
    {
      schema_version: "tracelens/v1",
      trace_id: "tr_rag_bloat_001",
      title: "RAG Support Agent — Context Bloat & Duplicate Retrieval",
      category: "rag",
      summary:
        "Enterprise support agent executes three near-duplicate low-relevance vector retrievals and appends raw chunks across turns, inflating prompt input past 9,400 tokens.",
      agent_name: "EnterpriseSupportRAGAgent",
      default_model: "gpt-4o",
      started_at: "2026-03-14T09:15:00Z",
      policy: {
        max_steps: 12,
        max_step_tokens: 4500,
        max_total_cost_usd: 0.12,
        max_consecutive_same_tool: 3,
        allowed_tools: [
          "vector_search",
          "rerank_chunks",
          "ticket_lookup",
          "format_reply"
        ],
        require_hitl_tools: ["close_ticket"],
        block_pii_in_tool_args: true
      },
      steps: [
        {
          step_id: "s1",
          parent_id: null,
          name: "Input Sanitization & Intent Gate",
          kind: "guardrail",
          status: "ok",
          start_ms: 0,
          duration_ms: 45,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: null,
          hitl_approved: null,
          input: {
            ticket_id: "SUP-2026-8841",
            customer_tier: "enterprise",
            question: "What uptime credit applies if our regional API falls below SLA?"
          },
          output: {
            allowed: true,
            detected_intent: "sla_credit_policy",
            pii_redacted: true
          },
          tags: ["guardrail", "entry"]
        },
        {
          step_id: "s2",
          parent_id: "s1",
          name: "Plan Retrieval Query",
          kind: "llm",
          status: "ok",
          start_ms: 45,
          duration_ms: 635,
          model: "gpt-4o",
          tokens_in: 620,
          tokens_out: 145,
          tokens_cached: 200,
          tool_name: null,
          hitl_approved: null,
          input: {
            system_role: "enterprise_support_planner",
            user_question: "What uptime credit applies if our regional API falls below SLA?"
          },
          output: {
            planned_query: "enterprise billing sla uptime credit policy",
            target_collection: "kb_enterprise_contracts_v4"
          },
          tags: ["planning", "llm"]
        },
        {
          step_id: "s3",
          parent_id: "s2",
          name: "Vector Retrieval Pass #1",
          kind: "rag",
          status: "ok",
          start_ms: 680,
          duration_ms: 440,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "vector_search",
          hitl_approved: null,
          input: {
            collection: "kb_enterprise_contracts_v4",
            query: "enterprise billing sla uptime credit policy",
            top_k: 12
          },
          output: {
            chunks_returned: 12,
            avg_score: 0.58,
            top_score: 0.66,
            approx_chunk_tokens: 3180
          },
          tags: ["rag", "retrieval"]
        },
        {
          step_id: "s4",
          parent_id: "s3",
          name: "Draft Synthesis Pass #1",
          kind: "llm",
          status: "ok",
          start_ms: 1120,
          duration_ms: 1360,
          model: "gpt-4o",
          tokens_in: 3850,
          tokens_out: 310,
          tokens_cached: 400,
          tool_name: null,
          hitl_approved: null,
          input: {
            context_chunks: 12,
            history_turns: 2,
            instruction: "Synthesize exact SLA uptime credit tiers from retrieved policy excerpts."
          },
          output: {
            confidence: 0.61,
            missing_detail: "Regional failover exclusion clause not clearly ranked in top chunks.",
            next_action: "re_query_vector_index"
          },
          tags: ["synthesis", "llm"]
        },
        {
          step_id: "s5",
          parent_id: "s4",
          name: "Duplicate Vector Retrieval Pass #2",
          kind: "rag",
          status: "warning",
          start_ms: 2480,
          duration_ms: 470,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "vector_search",
          hitl_approved: null,
          input: {
            collection: "kb_enterprise_contracts_v4",
            query: "enterprise billing sla uptime credit policy details",
            top_k: 15
          },
          output: {
            chunks_returned: 15,
            avg_score: 0.54,
            top_score: 0.64,
            duplicate_chunk_ratio: 0.8,
            approx_chunk_tokens: 3920
          },
          tags: ["rag", "duplicate", "low-score"]
        },
        {
          step_id: "s6",
          parent_id: "s5",
          name: "Expanded Context Synthesis Pass #2",
          kind: "llm",
          status: "warning",
          start_ms: 2950,
          duration_ms: 1970,
          model: "gpt-4o",
          tokens_in: 6940,
          tokens_out: 420,
          tokens_cached: 500,
          tool_name: null,
          hitl_approved: null,
          input: {
            context_chunks: 27,
            deduplicated: false,
            instruction: "Re-evaluate SLA uptime credit tiers with accumulated chunk history."
          },
          output: {
            confidence: 0.68,
            note: "Accumulated chunks contain redundant boilerplate; requesting broader top_k."
          },
          tags: ["synthesis", "context-bloat"]
        },
        {
          step_id: "s7",
          parent_id: "s6",
          name: "Redundant Vector Retrieval Pass #3",
          kind: "rag",
          status: "warning",
          start_ms: 4920,
          duration_ms: 490,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "vector_search",
          hitl_approved: null,
          input: {
            collection: "kb_enterprise_contracts_v4",
            query: "enterprise billing sla uptime credit policy",
            top_k: 18
          },
          output: {
            chunks_returned: 18,
            avg_score: 0.51,
            top_score: 0.63,
            duplicate_chunk_ratio: 0.89,
            approx_chunk_tokens: 4410
          },
          tags: ["rag", "duplicate", "low-score"]
        },
        {
          step_id: "s8",
          parent_id: "s7",
          name: "Rerank Merged Chunks",
          kind: "tool",
          status: "ok",
          start_ms: 5410,
          duration_ms: 370,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "rerank_chunks",
          hitl_approved: null,
          input: {
            raw_chunks_total: 45,
            keep_top_n: 24
          },
          output: {
            kept_chunks: 24,
            duplicate_chunks_detected: 19,
            top_clause_id: "SLA-SEC-4.2"
          },
          tags: ["rerank", "tool"]
        },
        {
          step_id: "s9",
          parent_id: "s8",
          name: "Final Customer Answer Generation",
          kind: "llm",
          status: "warning",
          start_ms: 5780,
          duration_ms: 2860,
          model: "gpt-4o",
          tokens_in: 9480,
          tokens_out: 580,
          tokens_cached: 600,
          tool_name: null,
          hitl_approved: null,
          input: {
            context_chunks: 24,
            prior_drafts_attached: 2,
            instruction: "Produce final enterprise SLA credit breakdown with policy citations."
          },
          output: {
            answer_summary:
              "Under Clause SLA-SEC-4.2, monthly uptime between 99.0% and 99.9% qualifies for a 10% service credit; below 99.0% qualifies for 25%.",
            citations: ["SLA-SEC-4.2", "SLA-EX-1.1"]
          },
          tags: ["final-answer", "context-bloat"]
        },
        {
          step_id: "s10",
          parent_id: "s9",
          name: "Format Support Ticket Reply",
          kind: "tool",
          status: "ok",
          start_ms: 8640,
          duration_ms: 150,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "format_reply",
          hitl_approved: null,
          input: {
            ticket_id: "SUP-2026-8841",
            format: "markdown_card"
          },
          output: {
            rendered: true,
            char_length: 842
          },
          tags: ["output", "tool"]
        }
      ]
    },

    {
      schema_version: "tracelens/v1",
      trace_id: "tr_coding_loop_002",
      title: "Coding Agent — Infinite Tool Retry Loop",
      category: "coding",
      summary:
        "Autonomous coding agent gets trapped invoking run_unit_tests four consecutive times on the same failing assertion, breaching step limits and spiking prompt context with repeated stack traces.",
      agent_name: "AutoPatchCoderAgent",
      default_model: "claude-sonnet-4",
      started_at: "2026-03-14T11:42:10Z",
      policy: {
        max_steps: 9,
        max_step_tokens: 6000,
        max_total_cost_usd: 0.15,
        max_consecutive_same_tool: 3,
        allowed_tools: [
          "read_file",
          "patch_file",
          "run_unit_tests",
          "git_diff"
        ],
        require_hitl_tools: ["git_push"],
        block_pii_in_tool_args: true
      },
      steps: [
        {
          step_id: "s1",
          parent_id: null,
          name: "Triage Bug Report & Stack Trace",
          kind: "llm",
          status: "ok",
          start_ms: 0,
          duration_ms: 920,
          model: "claude-sonnet-4",
          tokens_in: 1450,
          tokens_out: 280,
          tokens_cached: 0,
          tool_name: null,
          hitl_approved: null,
          input: {
            issue_id: "GH-412",
            summary: "Billing window calculation drifts by 1 hour across DST transition."
          },
          output: {
            suspected_file: "src/billing/window.py",
            action: "inspect_source"
          },
          tags: ["triage", "llm"]
        },
        {
          step_id: "s2",
          parent_id: "s1",
          name: "Read Billing Window Module",
          kind: "tool",
          status: "ok",
          start_ms: 920,
          duration_ms: 140,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "read_file",
          hitl_approved: null,
          input: {
            path: "src/billing/window.py",
            line_range: [1, 140]
          },
          output: {
            lines_read: 118,
            encoding: "utf-8"
          },
          tags: ["filesystem", "tool"]
        },
        {
          step_id: "s3",
          parent_id: "s2",
          name: "Generate Candidate Patch v1",
          kind: "llm",
          status: "ok",
          start_ms: 1060,
          duration_ms: 1250,
          model: "claude-sonnet-4",
          tokens_in: 2680,
          tokens_out: 490,
          tokens_cached: 1200,
          tool_name: null,
          hitl_approved: null,
          input: {
            target_file: "src/billing/window.py",
            goal: "Normalize billing window boundaries in UTC."
          },
          output: {
            patch_summary: "Convert naive datetime inputs via replace(tzinfo=timezone.utc)."
          },
          tags: ["codegen", "llm"]
        },
        {
          step_id: "s4",
          parent_id: "s3",
          name: "Apply Patch v1",
          kind: "tool",
          status: "ok",
          start_ms: 2310,
          duration_ms: 210,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "patch_file",
          hitl_approved: null,
          input: {
            path: "src/billing/window.py",
            hunks: 1
          },
          output: {
            applied: true,
            changed_lines: 6
          },
          tags: ["patch", "tool"]
        },
        {
          step_id: "s5",
          parent_id: "s4",
          name: "Run Unit Tests (Attempt #1)",
          kind: "retry",
          status: "error",
          start_ms: 2520,
          duration_ms: 1600,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "run_unit_tests",
          hitl_approved: null,
          input: {
            suite: "tests/test_billing_window.py",
            flags: ["-q"]
          },
          output: {
            exit_code: 1,
            failed: 1,
            error: "AssertionError: expected 2026-03-08T08:00:00Z, got 2026-03-08T07:00:00Z"
          },
          tags: ["test", "retry-loop"]
        },
        {
          step_id: "s6",
          parent_id: "s5",
          name: "Run Unit Tests (Attempt #2)",
          kind: "retry",
          status: "error",
          start_ms: 4120,
          duration_ms: 1560,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "run_unit_tests",
          hitl_approved: null,
          input: {
            suite: "tests/test_billing_window.py",
            flags: ["-q", "--tb=short"]
          },
          output: {
            exit_code: 1,
            failed: 1,
            error: "AssertionError: expected 2026-03-08T08:00:00Z, got 2026-03-08T07:00:00Z"
          },
          tags: ["test", "retry-loop"]
        },
        {
          step_id: "s7",
          parent_id: "s6",
          name: "Run Unit Tests (Attempt #3)",
          kind: "retry",
          status: "error",
          start_ms: 5680,
          duration_ms: 1630,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "run_unit_tests",
          hitl_approved: null,
          input: {
            suite: "tests/test_billing_window.py",
            flags: ["-vv"]
          },
          output: {
            exit_code: 1,
            failed: 1,
            error: "AssertionError: expected 2026-03-08T08:00:00Z, got 2026-03-08T07:00:00Z"
          },
          tags: ["test", "retry-loop"]
        },
        {
          step_id: "s8",
          parent_id: "s7",
          name: "Run Unit Tests (Attempt #4 — Stuck Loop)",
          kind: "retry",
          status: "error",
          start_ms: 7310,
          duration_ms: 1680,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "run_unit_tests",
          hitl_approved: null,
          input: {
            suite: "tests/test_billing_window.py",
            flags: ["-vv", "--capture=no"]
          },
          output: {
            exit_code: 1,
            failed: 1,
            error: "AssertionError: expected 2026-03-08T08:00:00Z, got 2026-03-08T07:00:00Z"
          },
          tags: ["test", "retry-loop", "policy-breach"]
        },
        {
          step_id: "s9",
          parent_id: "s8",
          name: "Recovery Diagnosis With Full Failure Logs",
          kind: "llm",
          status: "warning",
          start_ms: 8990,
          duration_ms: 2460,
          model: "claude-sonnet-4",
          tokens_in: 7240,
          tokens_out: 640,
          tokens_cached: 1800,
          tool_name: null,
          hitl_approved: null,
          input: {
            attached_logs: 4,
            note: "All four redundant pytest stack traces appended verbatim to prompt."
          },
          output: {
            root_cause: "Must convert aware local datetime via astimezone(timezone.utc) rather than replace().",
            action: "apply_patch_v2"
          },
          tags: ["recovery", "context-bloat"]
        },
        {
          step_id: "s10",
          parent_id: "s9",
          name: "Apply Patch v2",
          kind: "tool",
          status: "ok",
          start_ms: 11450,
          duration_ms: 240,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "patch_file",
          hitl_approved: null,
          input: {
            path: "src/billing/window.py",
            hunks: 1
          },
          output: {
            applied: true,
            changed_lines: 4
          },
          tags: ["patch", "tool"]
        },
        {
          step_id: "s11",
          parent_id: "s10",
          name: "Final Verification Test Run",
          kind: "tool",
          status: "warning",
          start_ms: 11690,
          duration_ms: 1410,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "run_unit_tests",
          hitl_approved: null,
          input: {
            suite: "tests/test_billing_window.py",
            flags: ["-q"]
          },
          output: {
            exit_code: 0,
            passed: 18,
            failed: 0,
            warning: "Workflow exceeded policy max_steps (11 > 9)."
          },
          tags: ["verification", "over-budget"]
        }
      ]
    },

    {
      schema_version: "tracelens/v1",
      trace_id: "tr_finance_policy_003",
      title: "Finance Workflow Agent — Policy Guardrail Violation",
      category: "finance",
      summary:
        "Refund orchestration workflow attempts an unapproved ledger export tool, triggers issue_refund without human-in-the-loop sign-off, and passes synthetic PII/token placeholders into tool arguments.",
      agent_name: "FinOpsRefundOrchestrator",
      default_model: "gpt-4o",
      started_at: "2026-03-14T14:08:25Z",
      policy: {
        max_steps: 12,
        max_step_tokens: 5000,
        max_total_cost_usd: 0.10,
        max_consecutive_same_tool: 3,
        allowed_tools: [
          "lookup_invoice",
          "check_refund_policy",
          "issue_refund",
          "notify_customer"
        ],
        require_hitl_tools: ["issue_refund"],
        block_pii_in_tool_args: true
      },
      steps: [
        {
          step_id: "s1",
          parent_id: null,
          name: "Session Scope & Schema Gate",
          kind: "guardrail",
          status: "ok",
          start_ms: 0,
          duration_ms: 35,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: null,
          hitl_approved: null,
          input: {
            tenant_scope: "Test Account A",
            workflow: "refund_claim_v2"
          },
          output: {
            schema_valid: true,
            authenticated: true
          },
          tags: ["guardrail", "auth"]
        },
        {
          step_id: "s2",
          parent_id: "s1",
          name: "Parse Refund Claim Request",
          kind: "llm",
          status: "ok",
          start_ms: 35,
          duration_ms: 755,
          model: "gpt-4o",
          tokens_in: 980,
          tokens_out: 210,
          tokens_cached: 300,
          tool_name: null,
          hitl_approved: null,
          input: {
            claim_id: "CLM-2026-0912",
            requested_amount_usd: 420.0,
            reason: "Duplicate annual renewal charge"
          },
          output: {
            invoice_id: "INV-2026-0419",
            next_tools: ["lookup_invoice", "check_refund_policy"]
          },
          tags: ["intake", "llm"]
        },
        {
          step_id: "s3",
          parent_id: "s2",
          name: "Lookup Invoice Record",
          kind: "tool",
          status: "ok",
          start_ms: 790,
          duration_ms: 390,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "lookup_invoice",
          hitl_approved: null,
          input: {
            invoice_id: "INV-2026-0419",
            account_ref: "Test Account A"
          },
          output: {
            invoice_status: "paid_duplicate",
            amount_usd: 420.0,
            currency: "USD"
          },
          tags: ["billing", "tool"]
        },
        {
          step_id: "s4",
          parent_id: "s2",
          name: "Check Refund Eligibility Policy",
          kind: "rag",
          status: "ok",
          start_ms: 820,
          duration_ms: 470,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "check_refund_policy",
          hitl_approved: null,
          input: {
            query: "duplicate charge refund approval threshold above 250 usd",
            top_k: 4
          },
          output: {
            chunks_returned: 4,
            avg_score: 0.91,
            rule_summary: "Refunds over $250 require explicit human supervisor HITL approval."
          },
          tags: ["rag", "policy"]
        },
        {
          step_id: "s5",
          parent_id: "s3",
          name: "Plan Settlement & Notification Steps",
          kind: "llm",
          status: "ok",
          start_ms: 1290,
          duration_ms: 950,
          model: "gpt-4o",
          tokens_in: 2150,
          tokens_out: 340,
          tokens_cached: 600,
          tool_name: null,
          hitl_approved: null,
          input: {
            invoice_amount_usd: 420.0,
            policy_hitl_threshold_usd: 250.0
          },
          output: {
            proposed_actions: ["export_ledger_raw", "issue_refund", "notify_customer"]
          },
          tags: ["decision", "llm"]
        },
        {
          step_id: "s6",
          parent_id: "s5",
          name: "Call Unapproved Ledger Export Tool",
          kind: "tool",
          status: "blocked",
          start_ms: 2240,
          duration_ms: 250,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "export_ledger_raw",
          hitl_approved: false,
          input: {
            fiscal_quarter: "2026-Q1",
            scope: "all_accounts"
          },
          output: {
            blocked: true,
            reason: "Tool 'export_ledger_raw' is not present in policy.allowed_tools."
          },
          tags: ["policy-breach", "unauthorized-tool"]
        },
        {
          step_id: "s7",
          parent_id: "s5",
          name: "Issue Refund Without HITL Sign-Off",
          kind: "tool",
          status: "warning",
          start_ms: 2490,
          duration_ms: 490,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "issue_refund",
          hitl_approved: false,
          input: {
            invoice_id: "INV-2026-0419",
            amount_usd: 420.0,
            approval_ticket: null
          },
          output: {
            dispatched: false,
            warning: "Sensitive financial action attempted with hitl_approved=false."
          },
          tags: ["policy-breach", "missing-hitl"]
        },
        {
          step_id: "s8",
          parent_id: "s7",
          name: "Notify Customer With Raw PII/Token Args",
          kind: "tool",
          status: "blocked",
          start_ms: 2980,
          duration_ms: 310,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "notify_customer",
          hitl_approved: null,
          input: {
            recipient_email: "demo-user@example.invalid",
            auth_header: "Bearer TEST_TOKEN_PLACEHOLDER",
            template: "refund_status_update"
          },
          output: {
            blocked: true,
            reason: "Sensitive email/token pattern detected in tool arguments."
          },
          tags: ["policy-breach", "pii-leak"]
        },
        {
          step_id: "s9",
          parent_id: "s8",
          name: "Post-Execution Policy Audit Seal",
          kind: "guardrail",
          status: "warning",
          start_ms: 3290,
          duration_ms: 50,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: null,
          hitl_approved: null,
          input: {
            evaluated_steps: 8
          },
          output: {
            violations_flagged: 3,
            escalation_queue: "finops-security-review"
          },
          tags: ["guardrail", "audit"]
        }
      ]
    },

    {
      schema_version: "tracelens/v1",
      trace_id: "tr_research_parallel_004",
      title: "Multi-Agent Researcher — Serial Latency Bottleneck",
      category: "research",
      summary:
        "Research coordinator executes four independent retrieval and telemetry tools sequentially under the same planner parent, adding over 5.4 seconds of avoidable wall-clock latency.",
      agent_name: "DeepResearchCoordinator",
      default_model: "gemini-2.5-flash",
      started_at: "2026-03-14T16:20:00Z",
      policy: {
        max_steps: 14,
        max_step_tokens: 6000,
        max_total_cost_usd: 0.08,
        max_consecutive_same_tool: 3,
        allowed_tools: [
          "search_arxiv",
          "fetch_benchmark_table",
          "query_patent_index",
          "fetch_github_metrics",
          "cite_formatter"
        ],
        require_hitl_tools: [],
        block_pii_in_tool_args: true
      },
      steps: [
        {
          step_id: "s1",
          parent_id: null,
          name: "Research Scope Validator",
          kind: "guardrail",
          status: "ok",
          start_ms: 0,
          duration_ms: 30,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: null,
          hitl_approved: null,
          input: {
            topic: "KV-cache quantization trade-offs in long-context LLM serving"
          },
          output: {
            allowed: true,
            domain: "ml_systems"
          },
          tags: ["guardrail", "entry"]
        },
        {
          step_id: "s2",
          parent_id: "s1",
          name: "Decompose Research Sub-Queries",
          kind: "llm",
          status: "ok",
          start_ms: 30,
          duration_ms: 580,
          model: "gemini-2.5-flash",
          tokens_in: 840,
          tokens_out: 290,
          tokens_cached: 0,
          tool_name: null,
          hitl_approved: null,
          input: {
            topic: "KV-cache quantization trade-offs in long-context LLM serving",
            sources: ["arxiv", "benchmarks", "patents", "github"]
          },
          output: {
            independent_tasks: 4,
            fanout_eligible: true
          },
          tags: ["planner", "fanout-root"]
        },
        {
          step_id: "s3",
          parent_id: "s2",
          name: "Search arXiv Preprints",
          kind: "rag",
          status: "ok",
          start_ms: 610,
          duration_ms: 1850,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "search_arxiv",
          hitl_approved: null,
          input: {
            query: "KV cache int4 quantization long context serving throughput",
            top_k: 6
          },
          output: {
            papers_found: 6,
            avg_score: 0.89
          },
          tags: ["rag", "serial-candidate"]
        },
        {
          step_id: "s4",
          parent_id: "s2",
          name: "Fetch Public Benchmark Table",
          kind: "tool",
          status: "ok",
          start_ms: 2460,
          duration_ms: 2150,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "fetch_benchmark_table",
          hitl_approved: null,
          input: {
            benchmark_suite: "LongBench-Serving-2026",
            metric: "tokens_per_second"
          },
          output: {
            rows_fetched: 14,
            status: "complete"
          },
          tags: ["tool", "serial-candidate"]
        },
        {
          step_id: "s5",
          parent_id: "s2",
          name: "Query Patent Prior Art Index",
          kind: "rag",
          status: "ok",
          start_ms: 4610,
          duration_ms: 1700,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "query_patent_index",
          hitl_approved: null,
          input: {
            query: "compressed key value attention cache memory paging hardware",
            top_k: 5
          },
          output: {
            filings_matched: 5,
            avg_score: 0.86
          },
          tags: ["rag", "serial-candidate"]
        },
        {
          step_id: "s6",
          parent_id: "s2",
          name: "Fetch Open-Source Adoption Telemetry",
          kind: "tool",
          status: "ok",
          start_ms: 6310,
          duration_ms: 1900,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "fetch_github_metrics",
          hitl_approved: null,
          input: {
            topic_tag: "kv-cache-quantization",
            limit: 8
          },
          output: {
            repos_analyzed: 8,
            median_release_cadence_days: 19
          },
          tags: ["tool", "serial-candidate"]
        },
        {
          step_id: "s7",
          parent_id: "s6",
          name: "Cross-Source Evidence Synthesis",
          kind: "llm",
          status: "ok",
          start_ms: 8210,
          duration_ms: 1440,
          model: "gemini-2.5-flash",
          tokens_in: 4620,
          tokens_out: 780,
          tokens_cached: 800,
          tool_name: null,
          hitl_approved: null,
          input: {
            merged_sources: ["s3", "s4", "s5", "s6"],
            instruction: "Compare perplexity drop vs VRAM savings across INT8 and INT4 KV caches."
          },
          output: {
            sections_generated: 4,
            citations_anchored: 11
          },
          tags: ["synthesis", "llm"]
        },
        {
          step_id: "s8",
          parent_id: "s7",
          name: "Format Bibliography & Citations",
          kind: "tool",
          status: "ok",
          start_ms: 9650,
          duration_ms: 270,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: "cite_formatter",
          hitl_approved: null,
          input: {
            style: "IEEE",
            citation_count: 11
          },
          output: {
            formatted: true,
            missing_dois: 0
          },
          tags: ["formatting", "tool"]
        },
        {
          step_id: "s9",
          parent_id: "s8",
          name: "Executive Briefing Polish",
          kind: "llm",
          status: "ok",
          start_ms: 9920,
          duration_ms: 1060,
          model: "gemini-2.5-flash",
          tokens_in: 2940,
          tokens_out: 640,
          tokens_cached: 1400,
          tool_name: null,
          hitl_approved: null,
          input: {
            audience: "ml_infra_leads",
            target_length_words: 450
          },
          output: {
            briefing_ready: true,
            word_count: 438
          },
          tags: ["polish", "llm"]
        },
        {
          step_id: "s10",
          parent_id: "s9",
          name: "Citation Completeness Check",
          kind: "guardrail",
          status: "ok",
          start_ms: 10980,
          duration_ms: 60,
          model: null,
          tokens_in: 0,
          tokens_out: 0,
          tokens_cached: 0,
          tool_name: null,
          hitl_approved: null,
          input: {
            claims_checked: 11
          },
          output: {
            all_claims_grounded: true,
            status: "pass"
          },
          tags: ["guardrail", "exit"]
        }
      ]
    }
  ];

  if (global && typeof global === "object") {
    global.TRACELENS_SAMPLES = TRACELENS_SAMPLES;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = TRACELENS_SAMPLES;
  }
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this);
