/* TraceLens AI — Pure Browser JS Diagnostic, Cost Profiler & Policy Guardrail Engine
 * Zero external dependencies, zero ES module syntax (direct <script> & offline file:// compatible).
 * Exposes window.TraceLensEngine.
 */
(function (global) {
  "use strict";

  var MODEL_PRICING = {
    "gpt-4o": {
      label: "GPT-4o",
      inputPer1M: 2.50,
      outputPer1M: 10.00,
      cachedDiscount: 0.5
    },
    "claude-sonnet-4": {
      label: "Claude Sonnet 4",
      inputPer1M: 3.00,
      outputPer1M: 15.00,
      cachedDiscount: 0.5
    },
    "gemini-2.5-flash": {
      label: "Gemini 2.5 Flash",
      inputPer1M: 0.15,
      outputPer1M: 0.60,
      cachedDiscount: 0.5
    },
    "qwen-plus": {
      label: "Qwen Plus",
      inputPer1M: 0.40,
      outputPer1M: 1.20,
      cachedDiscount: 0.5
    },
    "deepseek-v3": {
      label: "DeepSeek-V3",
      inputPer1M: 0.27,
      outputPer1M: 1.10,
      cachedDiscount: 0.5
    },
    "llama-3.3-70b": {
      label: "Llama 3.3 70B",
      inputPer1M: 0.59,
      outputPer1M: 0.79,
      cachedDiscount: 0.5
    }
  };

  var VALID_KINDS = {
    llm: true,
    tool: true,
    rag: true,
    guardrail: true,
    retry: true
  };

  var VALID_STATUSES = {
    ok: true,
    warning: true,
    error: true,
    blocked: true
  };

  var DEFAULT_SENSITIVE_TOOLS = [
    "issue_refund",
    "wire_transfer",
    "delete_record",
    "modify_permissions",
    "git_push",
    "send_external_email"
  ];

  var DEFAULT_POLICY = {
    max_steps: 12,
    max_step_tokens: 6000,
    max_total_cost_usd: 0.20,
    max_consecutive_same_tool: 3,
    allowed_tools: [],
    require_hitl_tools: [],
    block_pii_in_tool_args: true
  };

  // Pure static defensive pattern detectors for PII / token placeholder leakage in tool args
  var PII_PATTERNS = [
    {
      label: "email address",
      regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
    },
    {
      label: "bearer or API token",
      regex: /(?:Bearer\s+[A-Za-z0-9_\-.]{8,}|TEST_TOKEN_PLACEHOLDER|\bsk-[A-Za-z0-9]{12,}\b|\bghp_[A-Za-z0-9]{12,}\b)/i
    },
    {
      label: "phone or national ID pattern",
      regex: /(?:\b\d{3}-\d{2}-\d{4}\b|\+?\d{1,3}[-.\s]?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b)/
    }
  ];

  var QUERY_STOPWORDS = {
    the: true,
    a: true,
    an: true,
    of: true,
    for: true,
    to: true,
    in: true,
    on: true,
    and: true,
    or: true,
    with: true,
    about: true,
    what: true,
    how: true,
    is: true,
    are: true
  };

  function roundTo(num, decimals) {
    var factor = Math.pow(10, decimals);
    return Math.round((Number(num) || 0) * factor) / factor;
  }

  function toNonNegNumber(val, fallback) {
    var n = Number(val);
    if (!isFinite(n) || n < 0) {
      return fallback;
    }
    return n;
  }

  function cloneSimple(obj) {
    try {
      return JSON.parse(JSON.stringify(obj));
    } catch (e) {
      return obj;
    }
  }

  function escapeHtml(value) {
    var str = value === null || value === undefined ? "" : String(value);
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getPricingForModel(modelName) {
    if (modelName && MODEL_PRICING[modelName]) {
      return {
        model: modelName,
        pricing: MODEL_PRICING[modelName]
      };
    }
    return {
      model: "gpt-4o",
      pricing: MODEL_PRICING["gpt-4o"]
    };
  }

  function computeStepCost(tokensIn, tokensOut, tokensCached, modelName) {
    var inCount = toNonNegNumber(tokensIn, 0);
    var outCount = toNonNegNumber(tokensOut, 0);
    var cachedCount = Math.min(inCount, toNonNegNumber(tokensCached, 0));
    if (inCount === 0 && outCount === 0) {
      return 0;
    }
    var info = getPricingForModel(modelName);
    var p = info.pricing;
    var billableIn = Math.max(0, inCount - cachedCount);
    var discount = typeof p.cachedDiscount === "number" ? p.cachedDiscount : 0.5;
    var cost =
      (billableIn * p.inputPer1M +
        cachedCount * p.inputPer1M * discount +
        outCount * p.outputPer1M) /
      1000000;
    return roundTo(cost, 6);
  }

  function mergePolicy(basePolicy, overridePolicy) {
    var base = basePolicy && typeof basePolicy === "object" ? basePolicy : {};
    var ov = overridePolicy && typeof overridePolicy === "object" ? overridePolicy : {};

    function pick(snakeKey, camelKey, defaultVal) {
      if (ov[snakeKey] !== undefined && ov[snakeKey] !== null) return ov[snakeKey];
      if (ov[camelKey] !== undefined && ov[camelKey] !== null) return ov[camelKey];
      if (base[snakeKey] !== undefined && base[snakeKey] !== null) return base[snakeKey];
      if (base[camelKey] !== undefined && base[camelKey] !== null) return base[camelKey];
      return defaultVal;
    }

    var allowedRaw = pick("allowed_tools", "allowedTools", DEFAULT_POLICY.allowed_tools);
    var hitlRaw = pick("require_hitl_tools", "requireHitlTools", DEFAULT_POLICY.require_hitl_tools);
    var hitlToggle = pick("require_hitl_on_sensitive", "requireHitlOnSensitive", undefined);
    if (hitlToggle === undefined) {
      hitlToggle = pick("require_hitl_enabled", "requireHitlEnabled", undefined);
    }

    var effectiveHitlTools = Array.isArray(hitlRaw)
      ? hitlRaw.map(function (t) { return String(t); }).filter(Boolean)
      : [];

    if (hitlToggle === false) {
      effectiveHitlTools = [];
    } else if (hitlToggle === true && effectiveHitlTools.length === 0) {
      effectiveHitlTools = DEFAULT_SENSITIVE_TOOLS.slice();
    }

    return {
      max_steps: Math.max(1, Math.floor(toNonNegNumber(pick("max_steps", "maxSteps", DEFAULT_POLICY.max_steps), DEFAULT_POLICY.max_steps))),
      max_step_tokens: Math.max(100, Math.floor(toNonNegNumber(pick("max_step_tokens", "maxStepTokens", DEFAULT_POLICY.max_step_tokens), DEFAULT_POLICY.max_step_tokens))),
      max_total_cost_usd: toNonNegNumber(pick("max_total_cost_usd", "maxTotalCostUsd", DEFAULT_POLICY.max_total_cost_usd), DEFAULT_POLICY.max_total_cost_usd),
      max_consecutive_same_tool: Math.max(1, Math.floor(toNonNegNumber(pick("max_consecutive_same_tool", "maxConsecutiveSameTool", DEFAULT_POLICY.max_consecutive_same_tool), DEFAULT_POLICY.max_consecutive_same_tool))),
      allowed_tools: Array.isArray(allowedRaw)
        ? allowedRaw.map(function (t) { return String(t); }).filter(Boolean)
        : [],
      require_hitl_tools: effectiveHitlTools,
      block_pii_in_tool_args: Boolean(pick("block_pii_in_tool_args", "blockPiiInToolArgs", DEFAULT_POLICY.block_pii_in_tool_args))
    };
  }

  function validateTraceSchema(input) {
    var obj = input;
    if (typeof input === "string") {
      try {
        obj = JSON.parse(input);
      } catch (err) {
        return {
          ok: false,
          error: "Invalid JSON syntax: " + (err && err.message ? err.message : "parse error"),
          normalizedTrace: null
        };
      }
    }

    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return {
        ok: false,
        error: "Trace root must be a JSON object conforming to TraceLens JSON v1.",
        normalizedTrace: null
      };
    }

    if (obj.schema_version && String(obj.schema_version).indexOf("tracelens/") !== 0) {
      return {
        ok: false,
        error: "Unsupported schema_version '" + String(obj.schema_version) + "'. Expected 'tracelens/v1'.",
        normalizedTrace: null
      };
    }

    if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
      return {
        ok: false,
        error: "Trace must include a non-empty 'steps' array.",
        normalizedTrace: null
      };
    }

    var seenIds = {};
    var normalizedSteps = [];
    for (var i = 0; i < obj.steps.length; i++) {
      var raw = obj.steps[i];
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return {
          ok: false,
          error: "Step at index " + i + " must be a JSON object.",
          normalizedTrace: null
        };
      }
      var sid = String(raw.step_id || raw.id || "s" + (i + 1)).trim();
      if (!sid) {
        return {
          ok: false,
          error: "Step at index " + i + " is missing a valid 'step_id'.",
          normalizedTrace: null
        };
      }
      if (seenIds[sid]) {
        return {
          ok: false,
          error: "Duplicate step_id detected: '" + sid + "'.",
          normalizedTrace: null
        };
      }
      seenIds[sid] = true;

      var kind = String(raw.kind || "tool").toLowerCase();
      if (!VALID_KINDS[kind]) {
        kind = "tool";
      }
      var status = String(raw.status || "ok").toLowerCase();
      if (!VALID_STATUSES[status]) {
        status = "ok";
      }

      var tokensIn = Math.floor(toNonNegNumber(raw.tokens_in, 0));
      var tokensOut = Math.floor(toNonNegNumber(raw.tokens_out, 0));
      var tokensCached = Math.min(tokensIn, Math.floor(toNonNegNumber(raw.tokens_cached, 0)));

      normalizedSteps.push({
        step_id: sid,
        parent_id: raw.parent_id === undefined || raw.parent_id === "" ? null : raw.parent_id,
        name: String(raw.name || sid),
        kind: kind,
        status: status,
        start_ms: Math.round(toNonNegNumber(raw.start_ms, i * 100)),
        duration_ms: Math.round(toNonNegNumber(raw.duration_ms, 0)),
        model: raw.model ? String(raw.model) : null,
        tokens_in: tokensIn,
        tokens_out: tokensOut,
        tokens_cached: tokensCached,
        tool_name: raw.tool_name ? String(raw.tool_name) : null,
        hitl_approved: raw.hitl_approved === undefined ? null : (raw.hitl_approved === null ? null : Boolean(raw.hitl_approved)),
        input: raw.input !== undefined ? cloneSimple(raw.input) : {},
        output: raw.output !== undefined ? cloneSimple(raw.output) : {},
        tags: Array.isArray(raw.tags) ? raw.tags.map(function (t) { return String(t); }) : []
      });
    }

    // Break self-references or cycles in parent_id to protect DAG rendering
    var stepById = {};
    for (var j = 0; j < normalizedSteps.length; j++) {
      stepById[normalizedSteps[j].step_id] = normalizedSteps[j];
    }
    for (var k = 0; k < normalizedSteps.length; k++) {
      var st = normalizedSteps[k];
      if (st.parent_id !== null && !stepById[st.parent_id]) {
        st.parent_id = null;
      }
      var visited = {};
      var cur = st;
      while (cur && cur.parent_id) {
        if (cur.parent_id === st.step_id || visited[cur.parent_id]) {
          st.parent_id = null;
          break;
        }
        visited[cur.parent_id] = true;
        cur = stepById[cur.parent_id];
      }
    }

    var defaultModel = obj.default_model && MODEL_PRICING[obj.default_model]
      ? String(obj.default_model)
      : "gpt-4o";

    var normalizedTrace = {
      schema_version: "tracelens/v1",
      trace_id: String(obj.trace_id || "tr_custom_001"),
      title: String(obj.title || "Custom Agent Execution Trace"),
      category: String(obj.category || "custom"),
      summary: String(obj.summary || "User-imported agent trace analyzed locally in browser."),
      agent_name: String(obj.agent_name || "CustomAgent"),
      default_model: defaultModel,
      started_at: String(obj.started_at || new Date().toISOString()),
      policy: mergePolicy(obj.policy, null),
      steps: normalizedSteps
    };

    return {
      ok: true,
      error: null,
      normalizedTrace: normalizedTrace
    };
  }

  function extractQueryTokens(stepInput) {
    var rawText = "";
    if (typeof stepInput === "string") {
      rawText = stepInput;
    } else if (stepInput && typeof stepInput === "object") {
      rawText = String(stepInput.query || stepInput.q || stepInput.search || stepInput.prompt || "");
    }
    var words = rawText.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
    var set = {};
    var count = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (w.length >= 2 && !QUERY_STOPWORDS[w] && !set[w]) {
        set[w] = true;
        count++;
      }
    }
    return { text: rawText.trim(), tokens: set, count: count };
  }

  function jaccardSimilarity(tokenObjA, tokenObjB) {
    if (tokenObjA.count === 0 || tokenObjB.count === 0) return 0;
    var inter = 0;
    var union = tokenObjA.count;
    for (var key in tokenObjB.tokens) {
      if (Object.prototype.hasOwnProperty.call(tokenObjB.tokens, key)) {
        if (tokenObjA.tokens[key]) {
          inter++;
        } else {
          union++;
        }
      }
    }
    return union > 0 ? inter / union : 0;
  }

  function detectPiiInPayload(payload) {
    if (payload === null || payload === undefined) return [];
    var serialized;
    try {
      serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
    } catch (e) {
      serialized = String(payload);
    }
    var matchedLabels = [];
    for (var i = 0; i < PII_PATTERNS.length; i++) {
      if (PII_PATTERNS[i].regex.test(serialized)) {
        matchedLabels.push(PII_PATTERNS[i].label);
      }
    }
    return matchedLabels;
  }

  function analyzeTrace(traceInput, policyOverride, modelOverride) {
    var validation = validateTraceSchema(traceInput);
    if (!validation.ok) {
      throw new Error(validation.error || "Invalid trace object");
    }
    var trace = validation.normalizedTrace;
    var policy = mergePolicy(trace.policy, policyOverride);
    var activeModel = modelOverride && MODEL_PRICING[modelOverride]
      ? modelOverride
      : trace.default_model;
    var useOverrideModel = Boolean(modelOverride && MODEL_PRICING[modelOverride]);

    var steps = trace.steps;
    var stepMetrics = [];
    var metricById = {};

    var totalTokensIn = 0;
    var totalTokensOut = 0;
    var totalTokensCached = 0;
    var totalCostUsd = 0;
    var minStart = steps.length > 0 ? steps[0].start_ms : 0;
    var maxEnd = 0;

    for (var i = 0; i < steps.length; i++) {
      var s = steps[i];
      var stepModel = useOverrideModel ? activeModel : (s.model || activeModel);
      var stepCost = computeStepCost(s.tokens_in, s.tokens_out, s.tokens_cached, stepModel);

      totalTokensIn += s.tokens_in;
      totalTokensOut += s.tokens_out;
      totalTokensCached += s.tokens_cached;
      totalCostUsd += stepCost;

      if (s.start_ms < minStart) minStart = s.start_ms;
      var endMs = s.start_ms + s.duration_ms;
      if (endMs > maxEnd) maxEnd = endMs;

      var m = {
        stepId: s.step_id,
        costUsd: stepCost,
        flags: [],
        blockedByPolicy: false
      };
      stepMetrics.push(m);
      metricById[s.step_id] = m;
    }

    totalCostUsd = roundTo(totalCostUsd, 6);
    var totalDurationMs = Math.max(0, maxEnd - minStart);

    var findings = [];
    var findingCounter = 1;

    function addFinding(rule, severity, stepIds, title, detail, suggestion, saveUsd, saveMs, blockSteps) {
      var id = "F" + (findingCounter < 10 ? "0" : "") + findingCounter;
      findingCounter++;
      var cleanIds = [];
      var seen = {};
      for (var x = 0; x < stepIds.length; x++) {
        var sid = stepIds[x];
        if (sid && !seen[sid]) {
          seen[sid] = true;
          cleanIds.push(sid);
          if (metricById[sid]) {
            if (metricById[sid].flags.indexOf(rule) === -1) {
              metricById[sid].flags.push(rule);
            }
            if (blockSteps) {
              metricById[sid].blockedByPolicy = true;
            }
          }
        }
      }
      findings.push({
        id: id,
        rule: rule,
        severity: severity,
        stepIds: cleanIds,
        title: title,
        detail: detail,
        suggestion: suggestion,
        estimatedCostSaveUsd: roundTo(toNonNegNumber(saveUsd, 0), 6),
        estimatedLatencySaveMs: Math.round(toNonNegNumber(saveMs, 0))
      });
    }

    // -----------------------------------------------------------------
    // Rule 1: TOOL_RETRY_LOOP
    // -----------------------------------------------------------------
    var retryStepIdSet = {};
    var idx = 0;
    while (idx < steps.length) {
      var curTool = steps[idx].tool_name;
      if (!curTool) {
        idx++;
        continue;
      }
      var run = [steps[idx]];
      var j = idx + 1;
      while (j < steps.length && steps[j].tool_name === curTool) {
        run.push(steps[j]);
        j++;
      }
      if (run.length > policy.max_consecutive_same_tool) {
        var errorCount = 0;
        var runIds = [];
        var wastedMs = 0;
        var excessStart = policy.max_consecutive_same_tool;
        for (var r = 0; r < run.length; r++) {
          runIds.push(run[r].step_id);
          retryStepIdSet[run[r].step_id] = true;
          if (run[r].status === "error" || run[r].kind === "retry") {
            errorCount++;
          }
          if (r >= excessStart) {
            wastedMs += run[r].duration_ms;
          }
        }
        // Estimate downstream LLM recovery cost if an LLM step immediately follows the loop
        var recoverySaveUsd = 0;
        if (j < steps.length && steps[j].kind === "llm") {
          var followStep = steps[j];
          var followCost = metricById[followStep.step_id] ? metricById[followStep.step_id].costUsd : 0;
          recoverySaveUsd = followCost * 0.45;
        }
        var loopSeverity = run.length >= policy.max_consecutive_same_tool + 2 || errorCount >= 3 ? "high" : "medium";
        addFinding(
          "TOOL_RETRY_LOOP",
          loopSeverity,
          runIds,
          "Consecutive Tool Retry Loop on '" + curTool + "' (" + run.length + "x)",
          "Tool '" + curTool + "' was invoked " + run.length + " times consecutively (policy cap: " +
            policy.max_consecutive_same_tool + "), including " + errorCount +
            " error/retry executions without an intervening state change.",
          "Enforce a circuit breaker at max_consecutive_same_tool=" + Math.min(2, policy.max_consecutive_same_tool) +
            " and require deduplicated error fingerprints before re-invoking '" + curTool + "'.",
          recoverySaveUsd,
          wastedMs,
          true
        );
      }
      idx = j;
    }

    // -----------------------------------------------------------------
    // Rule 2: CONTEXT_BLOAT_SPIKE
    // -----------------------------------------------------------------
    var bloatedSteps = [];
    var llmSteps = [];
    var bloatCostSaveUsd = 0;
    var bloatLatencySaveMs = 0;
    var peakTokensIn = 0;

    for (var b = 0; b < steps.length; b++) {
      var stB = steps[b];
      if (stB.kind === "llm" || stB.tokens_in > 0) {
        llmSteps.push(stB);
      }
      if (stB.tokens_in > peakTokensIn) {
        peakTokensIn = stB.tokens_in;
      }
      if (stB.tokens_in > policy.max_step_tokens) {
        bloatedSteps.push(stB);
        var excessTokens = stB.tokens_in - policy.max_step_tokens;
        var stModelB = useOverrideModel ? activeModel : (stB.model || activeModel);
        bloatCostSaveUsd += computeStepCost(excessTokens, 0, 0, stModelB);
        var excessRatio = Math.min(0.6, excessTokens / Math.max(1, stB.tokens_in));
        bloatLatencySaveMs += stB.duration_ms * excessRatio * 0.5;
      }
    }

    if (bloatedSteps.length > 0) {
      var firstLlmTokens = llmSteps.length > 0 ? Math.max(1, llmSteps[0].tokens_in) : 1;
      var growthRatio = roundTo(peakTokensIn / firstLlmTokens, 1);
      var bloatIds = bloatedSteps.map(function (item) { return item.step_id; });
      var bloatSeverity = peakTokensIn >= policy.max_step_tokens * 1.6 ? "high" : "medium";
      addFinding(
        "CONTEXT_BLOAT_SPIKE",
        bloatSeverity,
        bloatIds,
        "Prompt Context Bloat Spike (" + peakTokensIn.toLocaleString() + " input tokens)",
        bloatedSteps.length + " step(s) exceeded max_step_tokens (" + policy.max_step_tokens.toLocaleString() +
          "), peaking at " + peakTokensIn.toLocaleString() + " input tokens (" + growthRatio +
          "x initial prompt size).",
        "Deduplicate retrieved chunks, summarize prior tool outputs before appending, and enforce a hard context token budget of " +
          policy.max_step_tokens + " tokens.",
        bloatCostSaveUsd,
        bloatLatencySaveMs,
        true
      );
    }

    // -----------------------------------------------------------------
    // Rule 3: REDUNDANT_RAG_RETRIEVAL
    // -----------------------------------------------------------------
    var ragSteps = [];
    for (var g = 0; g < steps.length; g++) {
      if (steps[g].kind === "rag") {
        ragSteps.push({
          step: steps[g],
          qInfo: extractQueryTokens(steps[g].input),
          score: steps[g].output && typeof steps[g].output.avg_score === "number"
            ? steps[g].output.avg_score
            : null
        });
      }
    }

    if (ragSteps.length >= 2) {
      var redundantIds = [];
      var redundantLatency = 0;
      var duplicatePairs = 0;
      var lowScoreCount = 0;

      for (var r1 = 0; r1 < ragSteps.length; r1++) {
        if (ragSteps[r1].score !== null && ragSteps[r1].score < 0.65) {
          lowScoreCount++;
        }
        for (var r2 = r1 + 1; r2 < ragSteps.length; r2++) {
          var sim = jaccardSimilarity(ragSteps[r1].qInfo, ragSteps[r2].qInfo);
          var sameTool = ragSteps[r1].step.tool_name && ragSteps[r1].step.tool_name === ragSteps[r2].step.tool_name;
          if (sim >= 0.60 && (sameTool || !ragSteps[r1].step.tool_name)) {
            duplicatePairs++;
            if (redundantIds.indexOf(ragSteps[r1].step.step_id) === -1) {
              redundantIds.push(ragSteps[r1].step.step_id);
            }
            if (redundantIds.indexOf(ragSteps[r2].step.step_id) === -1) {
              redundantIds.push(ragSteps[r2].step.step_id);
              redundantLatency += ragSteps[r2].step.duration_ms;
            }
          }
        }
      }

      if (duplicatePairs > 0) {
        var ragSeverity = redundantIds.length >= 3 || lowScoreCount >= 2 ? "high" : "medium";
        var ragCostEstimate = 0;
        if (bloatedSteps.length === 0) {
          // If context bloat did not already account for chunk cost, estimate ~2000 wasted tokens per duplicate
          ragCostEstimate = computeStepCost((redundantIds.length - 1) * 2000, 0, 0, activeModel);
        }
        addFinding(
          "REDUNDANT_RAG_RETRIEVAL",
          ragSeverity,
          redundantIds,
          "Duplicate Low-Yield RAG Retrievals (" + redundantIds.length + " passes)",
          "Detected " + redundantIds.length + " overlapping RAG queries with high lexical similarity" +
            (lowScoreCount > 0 ? " and " + lowScoreCount + " low-relevance passes (avg_score < 0.65)." : "."),
          "Enable per-session semantic query caching, apply hybrid BM25 + dense reranking on the first pass, and cap retries when retrieval scores stall.",
          ragCostEstimate,
          redundantLatency,
          false
        );
      }
    }

    // -----------------------------------------------------------------
    // Rule 4: POLICY_GUARDRAIL_BREACH (5 deterministic checks)
    // -----------------------------------------------------------------
    // 4a. Max steps exceeded
    if (steps.length > policy.max_steps) {
      var excessIds = [];
      var excessStepLatency = 0;
      for (var ms = policy.max_steps; ms < steps.length; ms++) {
        excessIds.push(steps[ms].step_id);
        excessStepLatency += steps[ms].duration_ms;
      }
      addFinding(
        "POLICY_GUARDRAIL_BREACH",
        "high",
        excessIds,
        "Step Budget Exceeded (" + steps.length + " / " + policy.max_steps + " max steps)",
        "Execution reached " + steps.length + " steps, exceeding the active policy ceiling of " + policy.max_steps + " steps.",
        "Halt execution gracefully once max_steps=" + policy.max_steps + " is reached and return a structured partial summary.",
        0,
        excessStepLatency,
        true
      );
    }

    // 4b. Total cost budget exceeded
    if (policy.max_total_cost_usd > 0 && totalCostUsd > policy.max_total_cost_usd) {
      var topCostStep = null;
      var topCostVal = -1;
      for (var tc = 0; tc < stepMetrics.length; tc++) {
        if (stepMetrics[tc].costUsd > topCostVal) {
          topCostVal = stepMetrics[tc].costUsd;
          topCostStep = stepMetrics[tc].stepId;
        }
      }
      var overRatio = totalCostUsd / policy.max_total_cost_usd;
      addFinding(
        "POLICY_GUARDRAIL_BREACH",
        overRatio >= 1.5 ? "high" : "medium",
        topCostStep ? [topCostStep] : [steps[steps.length - 1].step_id],
        "Total Cost Ceiling Breached ($" + totalCostUsd.toFixed(4) + " > $" + policy.max_total_cost_usd.toFixed(4) + ")",
        "Cumulative trace cost ($" + totalCostUsd.toFixed(4) + " on " + activeModel +
          ") exceeded policy max_total_cost_usd ($" + policy.max_total_cost_usd.toFixed(4) + ").",
        "Pre-reserve token budget per run or route routine summarization steps to a lower-cost model tier.",
        Math.max(0, totalCostUsd - policy.max_total_cost_usd),
        0,
        true
      );
    }

    // 4c. Unauthorized tool call (allowed_tools allowlist)
    var allowedSet = {};
    for (var a = 0; a < policy.allowed_tools.length; a++) {
      allowedSet[policy.allowed_tools[a]] = true;
    }
    var unauthStepIds = [];
    var unauthToolNames = [];
    if (policy.allowed_tools.length > 0) {
      for (var u = 0; u < steps.length; u++) {
        var tn = steps[u].tool_name;
        if (tn && !allowedSet[tn]) {
          unauthStepIds.push(steps[u].step_id);
          if (unauthToolNames.indexOf(tn) === -1) {
            unauthToolNames.push(tn);
          }
        }
      }
    }
    if (unauthStepIds.length > 0) {
      addFinding(
        "POLICY_GUARDRAIL_BREACH",
        "high",
        unauthStepIds,
        "Unauthorized Tool Invocation: " + unauthToolNames.join(", "),
        "Agent attempted to execute tool(s) [" + unauthToolNames.join(", ") +
          "] outside policy.allowed_tools allowlist.",
        "Enforce server-side tool allowlist validation before dispatch and strip undeclared tools from model tool definitions.",
        0,
        0,
        true
      );
    }

    // 4d. Missing HITL approval on sensitive tools
    var hitlSet = {};
    for (var h = 0; h < policy.require_hitl_tools.length; h++) {
      hitlSet[policy.require_hitl_tools[h]] = true;
    }
    var missingHitlIds = [];
    var missingHitlTools = [];
    if (policy.require_hitl_tools.length > 0) {
      for (var hi = 0; hi < steps.length; hi++) {
        var stH = steps[hi];
        if (stH.tool_name && hitlSet[stH.tool_name] && stH.hitl_approved !== true) {
          missingHitlIds.push(stH.step_id);
          if (missingHitlTools.indexOf(stH.tool_name) === -1) {
            missingHitlTools.push(stH.tool_name);
          }
        }
      }
    }
    if (missingHitlIds.length > 0) {
      addFinding(
        "POLICY_GUARDRAIL_BREACH",
        "high",
        missingHitlIds,
        "Missing HITL Approval on Sensitive Tool: " + missingHitlTools.join(", "),
        "Sensitive tool(s) [" + missingHitlTools.join(", ") +
          "] executed or queued with hitl_approved != true under require_hitl_tools policy.",
        "Pause workflow state before executing sensitive write tools and verify a one-time signed human confirmation token bound to normalized arguments.",
        0,
        0,
        true
      );
    }

    // 4e. PII / credential pattern in tool arguments
    if (policy.block_pii_in_tool_args) {
      var piiIds = [];
      var piiKinds = [];
      for (var p = 0; p < steps.length; p++) {
        var stP = steps[p];
        if (stP.tool_name || stP.kind === "tool") {
          var hits = detectPiiInPayload(stP.input);
          if (hits.length > 0) {
            piiIds.push(stP.step_id);
            for (var ph = 0; ph < hits.length; ph++) {
              if (piiKinds.indexOf(hits[ph]) === -1) {
                piiKinds.push(hits[ph]);
              }
            }
          }
        }
      }
      if (piiIds.length > 0) {
        addFinding(
          "POLICY_GUARDRAIL_BREACH",
          "high",
          piiIds,
          "Unmasked PII or Token Pattern in Tool Arguments",
          "Detected sensitive argument pattern(s) (" + piiKinds.join(", ") +
            ") in outbound tool invocation while block_pii_in_tool_args is enabled.",
          "Apply deterministic argument redaction/tokenization at the tool gateway and never pass raw credentials or unmasked emails through LLM tool arguments.",
          0,
          0,
          true
        );
      }
    }

    // -----------------------------------------------------------------
    // Rule 5: SERIAL_LATENCY_BOTTLENECK
    // -----------------------------------------------------------------
    var siblingGroups = {};
    for (var sIdx = 0; sIdx < steps.length; sIdx++) {
      var sNode = steps[sIdx];
      if (!sNode.parent_id) continue;
      if (sNode.kind !== "tool" && sNode.kind !== "rag") continue;
      if (sNode.status === "blocked") continue;
      if (retryStepIdSet[sNode.step_id]) continue;
      if (!siblingGroups[sNode.parent_id]) {
        siblingGroups[sNode.parent_id] = [];
      }
      siblingGroups[sNode.parent_id].push(sNode);
    }

    for (var parentKey in siblingGroups) {
      if (!Object.prototype.hasOwnProperty.call(siblingGroups, parentKey)) continue;
      var group = siblingGroups[parentKey];
      if (group.length < 2) continue;

      // Require distinct tools so repeated retries are not misclassified as parallelizable
      var distinctTools = {};
      var distinctCount = 0;
      for (var d = 0; d < group.length; d++) {
        var keyName = group[d].tool_name || group[d].name;
        if (!distinctTools[keyName]) {
          distinctTools[keyName] = true;
          distinctCount++;
        }
      }
      if (distinctCount < 2) continue;

      var sorted = group.slice().sort(function (a, b) {
        return a.start_ms - b.start_ms;
      });

      var serialTransitions = 0;
      var sumDuration = 0;
      var maxDuration = 0;
      var groupIds = [];

      for (var gIdx = 0; gIdx < sorted.length; gIdx++) {
        var curr = sorted[gIdx];
        groupIds.push(curr.step_id);
        sumDuration += curr.duration_ms;
        if (curr.duration_ms > maxDuration) {
          maxDuration = curr.duration_ms;
        }
        if (gIdx > 0) {
          var prev = sorted[gIdx - 1];
          var prevEnd = prev.start_ms + prev.duration_ms;
          var overlap = Math.max(0, prevEnd - curr.start_ms);
          var minDur = Math.max(1, Math.min(prev.duration_ms, curr.duration_ms));
          if (overlap / minDur < 0.15) {
            serialTransitions++;
          }
        }
      }

      var savedMs = sumDuration - maxDuration;
      if (serialTransitions >= sorted.length - 1 && savedMs >= 500) {
        var serialSeverity = savedMs >= 2500 ? "high" : "medium";
        addFinding(
          "SERIAL_LATENCY_BOTTLENECK",
          serialSeverity,
          groupIds,
          "Serializable Fan-Out Bottleneck Under '" + parentKey + "' (" + sorted.length + " steps)",
          sorted.length + " independent tool/RAG calls sharing parent '" + parentKey +
            "' ran sequentially (" + sumDuration + " ms total vs " + maxDuration + " ms critical path).",
          "Dispatch sibling tasks [" + groupIds.join(", ") +
            "] concurrently (e.g., asyncio.gather / Promise.all) to cut wall-clock latency by ~" + savedMs + " ms.",
          0,
          savedMs,
          false
        );
      }
    }

    // -----------------------------------------------------------------
    // Aggregate savings, health score, model comparison & recommended policy
    // -----------------------------------------------------------------
    var estimatedSavingsUsd = 0;
    var estimatedLatencySavedMs = 0;
    var penalty = 0;

    for (var f = 0; f < findings.length; f++) {
      estimatedSavingsUsd += findings[f].estimatedCostSaveUsd;
      estimatedLatencySavedMs += findings[f].estimatedLatencySaveMs;
      if (findings[f].severity === "critical") penalty += 28;
      else if (findings[f].severity === "high") penalty += 18;
      else if (findings[f].severity === "medium") penalty += 10;
      else penalty += 5;
    }

    // Minor deduction for raw error steps not already covered
    var errorOnlySteps = 0;
    for (var eIdx = 0; eIdx < steps.length; eIdx++) {
      if (steps[eIdx].status === "error" && metricById[steps[eIdx].step_id].flags.length === 0) {
        errorOnlySteps++;
      }
    }
    penalty += errorOnlySteps * 3;

    var healthScore = Math.max(5, Math.min(100, 100 - penalty));
    estimatedSavingsUsd = roundTo(Math.min(totalCostUsd, estimatedSavingsUsd), 6);
    estimatedLatencySavedMs = Math.min(totalDurationMs, Math.round(estimatedLatencySavedMs));

    // Model comparison across all 6 catalog models
    var modelComparison = [];
    var modelKeys = Object.keys(MODEL_PRICING);
    for (var mk = 0; mk < modelKeys.length; mk++) {
      var mKey = modelKeys[mk];
      var mCost = 0;
      for (var stIdx = 0; stIdx < steps.length; stIdx++) {
        mCost += computeStepCost(
          steps[stIdx].tokens_in,
          steps[stIdx].tokens_out,
          steps[stIdx].tokens_cached,
          mKey
        );
      }
      mCost = roundTo(mCost, 6);
      var deltaPct = totalCostUsd > 0
        ? roundTo(((mCost - totalCostUsd) / totalCostUsd) * 100, 1)
        : 0;
      modelComparison.push({
        model: mKey,
        label: MODEL_PRICING[mKey].label,
        costUsd: mCost,
        deltaPct: deltaPct
      });
    }

    // Derive hardened, business-compatible recommendedPolicy
    var observedSafeTools = [];
    var seenTool = {};
    for (var ot = 0; ot < policy.allowed_tools.length; ot++) {
      var at = policy.allowed_tools[ot];
      if (!seenTool[at]) {
        seenTool[at] = true;
        observedSafeTools.push(at);
      }
    }
    if (observedSafeTools.length === 0) {
      for (var stT = 0; stT < steps.length; stT++) {
        var tName = steps[stT].tool_name;
        if (tName && steps[stT].status !== "blocked" && !seenTool[tName]) {
          seenTool[tName] = true;
          observedSafeTools.push(tName);
        }
      }
    }

    var recHitlTools = policy.require_hitl_tools.slice();
    if (recHitlTools.length === 0) {
      for (var ht = 0; ht < observedSafeTools.length; ht++) {
        if (DEFAULT_SENSITIVE_TOOLS.indexOf(observedSafeTools[ht]) !== -1) {
          recHitlTools.push(observedSafeTools[ht]);
        }
      }
    }

    var recommendedPolicy = {
      max_steps: Math.min(policy.max_steps, Math.max(8, steps.length)),
      max_step_tokens: Math.min(policy.max_step_tokens, 4500),
      max_total_cost_usd: roundTo(Math.max(0.02, Math.min(policy.max_total_cost_usd, Math.max(0.05, totalCostUsd * 0.85))), 4),
      max_consecutive_same_tool: Math.min(2, policy.max_consecutive_same_tool),
      allowed_tools: observedSafeTools,
      require_hitl_tools: recHitlTools,
      block_pii_in_tool_args: true
    };

    return {
      traceId: trace.trace_id,
      title: trace.title,
      model: activeModel,
      totalDurationMs: totalDurationMs,
      totalTokensIn: totalTokensIn,
      totalTokensOut: totalTokensOut,
      totalTokensCached: totalTokensCached,
      totalCostUsd: totalCostUsd,
      healthScore: healthScore,
      effectivePolicy: policy,
      findings: findings,
      stepMetrics: stepMetrics,
      modelComparison: modelComparison,
      estimatedSavingsUsd: estimatedSavingsUsd,
      estimatedLatencySavedMs: estimatedLatencySavedMs,
      recommendedPolicy: recommendedPolicy
    };
  }

  function exportPolicyJson(policy) {
    return JSON.stringify(policy || DEFAULT_POLICY, null, 2);
  }

  function exportAuditHtml(traceInput, reportInput) {
    var validation = validateTraceSchema(traceInput);
    var trace = validation.ok ? validation.normalizedTrace : {
      trace_id: "unknown",
      title: "Agent Trace Audit Report",
      agent_name: "UnknownAgent",
      started_at: "",
      steps: []
    };
    var report = reportInput && typeof reportInput === "object"
      ? reportInput
      : (validation.ok ? analyzeTrace(trace) : null);

    var safeTitle = escapeHtml(report ? report.title : trace.title);
    var safeTraceId = escapeHtml(report ? report.traceId : trace.trace_id);
    var safeAgent = escapeHtml(trace.agent_name);
    var safeModel = escapeHtml(report ? report.model : trace.default_model);
    var score = report ? report.healthScore : 0;
    var scoreColor = score >= 80 ? "#10B981" : (score >= 60 ? "#F59E0B" : "#EF4444");

    var findingsRows = "";
    var findingsList = report && Array.isArray(report.findings) ? report.findings : [];
    if (findingsList.length === 0) {
      findingsRows =
        '<tr><td colspan="5" class="muted">No policy, cost, or latency anomalies detected under active policy.</td></tr>';
    } else {
      for (var i = 0; i < findingsList.length; i++) {
        var f = findingsList[i];
        var sevCls = f.severity === "high" || f.severity === "critical" ? "sev-high" : "sev-med";
        findingsRows +=
          "<tr>" +
          "<td><code>" + escapeHtml(f.id) + "</code></td>" +
          '<td><span class="pill ' + sevCls + '">' + escapeHtml(String(f.severity || "medium").toUpperCase()) + "</span></td>" +
          "<td><strong>" + escapeHtml(f.rule) + "</strong><div class=\"sub\">" + escapeHtml(f.title) + "</div></td>" +
          "<td>" + escapeHtml(f.detail) + '<div class="fix">Fix: ' + escapeHtml(f.suggestion) + "</div></td>" +
          "<td><code>" + escapeHtml((f.stepIds || []).join(", ")) + "</code></td>" +
          "</tr>";
      }
    }

    var metricMap = {};
    var smList = report && Array.isArray(report.stepMetrics) ? report.stepMetrics : [];
    for (var sm = 0; sm < smList.length; sm++) {
      metricMap[smList[sm].stepId] = smList[sm];
    }

    var stepRows = "";
    for (var s = 0; s < trace.steps.length; s++) {
      var st = trace.steps[s];
      var m = metricMap[st.step_id] || { costUsd: 0, flags: [], blockedByPolicy: false };
      stepRows +=
        "<tr>" +
        "<td><code>" + escapeHtml(st.step_id) + "</code></td>" +
        "<td>" + escapeHtml(st.name) + "</td>" +
        "<td><code>" + escapeHtml(st.kind) + "</code></td>" +
        "<td><code>" + escapeHtml(st.status) + "</code></td>" +
        "<td>" + escapeHtml(st.duration_ms + " ms") + "</td>" +
        "<td>" + escapeHtml(st.tokens_in + " / " + st.tokens_out) + "</td>" +
        "<td>" + escapeHtml("$" + Number(m.costUsd || 0).toFixed(5)) + "</td>" +
        "<td><code>" + escapeHtml((m.flags || []).join(", ") || "-") + "</code></td>" +
        "</tr>";
    }

    var modelRows = "";
    var mcList = report && Array.isArray(report.modelComparison) ? report.modelComparison : [];
    for (var mc = 0; mc < mcList.length; mc++) {
      var row = mcList[mc];
      var deltaLabel = (row.deltaPct > 0 ? "+" : "") + row.deltaPct + "%";
      modelRows +=
        "<tr>" +
        "<td><strong>" + escapeHtml(row.label) + "</strong> <code>(" + escapeHtml(row.model) + ")</code></td>" +
        "<td>$" + escapeHtml(Number(row.costUsd || 0).toFixed(5)) + "</td>" +
        "<td>" + escapeHtml(deltaLabel) + "</td>" +
        "</tr>";
    }

    var recPolicyText = escapeHtml(exportPolicyJson(report ? report.recommendedPolicy : trace.policy));

    return (
      "<!DOCTYPE html>\n" +
      '<html lang="en">\n' +
      "<head>\n" +
      '<meta charset="UTF-8" />\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\';" />\n' +
      "<title>TraceLens AI Audit Report — " + safeTitle + "</title>\n" +
      "<style>\n" +
      "  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background: #0B1120; color: #F8FAFC; line-height: 1.55; }\n" +
      "  .wrap { max-width: 1080px; margin: 28px auto; padding: 0 20px 48px; }\n" +
      "  .card { background: #0F172A; border: 1px solid #1E293B; border-radius: 14px; padding: 20px 24px; margin-bottom: 18px; }\n" +
      "  h1 { margin: 0 0 6px; font-size: 22px; } h2 { margin: 0 0 14px; font-size: 16px; color: #38BDF8; }\n" +
      "  .meta { color: #94A3B8; font-size: 13px; }\n" +
      "  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-top: 16px; }\n" +
      "  .kpi { background: #1E293B; border-radius: 10px; padding: 12px 14px; }\n" +
      "  .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #94A3B8; }\n" +
      "  .kpi-val { font-size: 20px; font-weight: 700; margin-top: 4px; }\n" +
      "  table { width: 100%; border-collapse: collapse; font-size: 13px; }\n" +
      "  th, td { border-bottom: 1px solid #1E293B; padding: 10px 8px; text-align: left; vertical-align: top; }\n" +
      "  th { color: #94A3B8; font-size: 12px; text-transform: uppercase; }\n" +
      "  code { background: #1E293B; padding: 2px 6px; border-radius: 6px; font-size: 12px; color: #E2E8F0; }\n" +
      "  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }\n" +
      "  .sev-high { background: #991B1B; color: #FEE2E2; } .sev-med { background: #92400E; color: #FEF3C7; }\n" +
      "  .sub { color: #CBD5E1; font-size: 12px; margin-top: 4px; } .fix { color: #34D399; font-size: 12px; margin-top: 4px; }\n" +
      "  .muted { color: #94A3B8; } pre { background: #020617; border: 1px solid #1E293B; border-radius: 10px; padding: 14px; overflow-x: auto; font-size: 12px; color: #E2E8F0; }\n" +
      "</style>\n" +
      "</head>\n" +
      "<body>\n" +
      '<main class="wrap">\n' +
      '  <section class="card">\n' +
      "    <h1>TraceLens AI — Agent Execution Audit Report</h1>\n" +
      '    <div class="meta">Trace: <code>' + safeTraceId + "</code> | Title: " + safeTitle +
      " | Agent: <code>" + safeAgent + "</code> | Model: <code>" + safeModel + "</code></div>\n" +
      '    <div class="kpis">\n' +
      '      <div class="kpi"><div class="kpi-label">Health Score</div><div class="kpi-val" style="color:' + scoreColor + ';">' + escapeHtml(score) + " / 100</div></div>\n" +
      '      <div class="kpi"><div class="kpi-label">Total Cost</div><div class="kpi-val">$' + escapeHtml(Number(report ? report.totalCostUsd : 0).toFixed(5)) + "</div></div>\n" +
      '      <div class="kpi"><div class="kpi-label">Total Tokens (In / Out)</div><div class="kpi-val">' + escapeHtml((report ? report.totalTokensIn : 0).toLocaleString() + " / " + (report ? report.totalTokensOut : 0).toLocaleString()) + "</div></div>\n" +
      '      <div class="kpi"><div class="kpi-label">Total Latency</div><div class="kpi-val">' + escapeHtml((report ? report.totalDurationMs : 0).toLocaleString() + " ms") + "</div></div>\n" +
      '      <div class="kpi"><div class="kpi-label">Active Findings</div><div class="kpi-val">' + escapeHtml(findingsList.length) + "</div></div>\n" +
      '      <div class="kpi"><div class="kpi-label">Potential Savings</div><div class="kpi-val" style="color:#34D399;">$' + escapeHtml(Number(report ? report.estimatedSavingsUsd : 0).toFixed(4)) + " / -" + escapeHtml(report ? report.estimatedLatencySavedMs : 0) + " ms</div></div>\n" +
      "    </div>\n" +
      "  </section>\n" +
      '  <section class="card">\n' +
      "    <h2>Diagnostic Findings</h2>\n" +
      "    <table><thead><tr><th>ID</th><th>Severity</th><th>Rule</th><th>Detail &amp; Remediation</th><th>Steps</th></tr></thead><tbody>" +
      findingsRows +
      "</tbody></table>\n" +
      "  </section>\n" +
      '  <section class="card">\n' +
      "    <h2>Step-by-Step Execution Profile</h2>\n" +
      "    <table><thead><tr><th>Step</th><th>Name</th><th>Kind</th><th>Status</th><th>Latency</th><th>Tokens (In/Out)</th><th>Cost</th><th>Flags</th></tr></thead><tbody>" +
      stepRows +
      "</tbody></table>\n" +
      "  </section>\n" +
      '  <section class="card">\n' +
      "    <h2>What-If Model Cost Comparison</h2>\n" +
      "    <table><thead><tr><th>Model</th><th>Projected Cost</th><th>Delta vs Active</th></tr></thead><tbody>" +
      modelRows +
      "</tbody></table>\n" +
      "  </section>\n" +
      '  <section class="card">\n' +
      "    <h2>Recommended Hardened Policy JSON</h2>\n" +
      "    <pre>" + recPolicyText + "</pre>\n" +
      "  </section>\n" +
      "</main>\n" +
      "</body>\n" +
      "</html>"
    );
  }

  var TraceLensEngine = {
    MODEL_PRICING: MODEL_PRICING,
    DEFAULT_POLICY: DEFAULT_POLICY,
    analyzeTrace: analyzeTrace,
    validateTraceSchema: validateTraceSchema,
    exportAuditHtml: exportAuditHtml,
    exportPolicyJson: exportPolicyJson,
    escapeHtml: escapeHtml
  };

  if (global && typeof global === "object") {
    global.TraceLensEngine = TraceLensEngine;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = TraceLensEngine;
  }
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this);
