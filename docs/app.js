/* TraceLens AI — Interactive Workbench Controller (Zero-Dependency, Strict DOM-Safe)
 * Consumes window.TRACELENS_SAMPLES and window.TraceLensEngine.
 * All dynamic strings are rendered exclusively via textContent / createElement / createElementNS.
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var HEALTH_RING_CIRCUMFERENCE = 2 * Math.PI * 26;
  var MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
  var DEFAULT_HITL_TOOLS = ["issue_refund", "wire_transfer", "delete_record", "delete_records", "execute_payment", "modify_permissions", "git_push", "send_external_email"];
  var SEVERITY_RANK = { high: 3, critical: 4, medium: 2, low: 1 };

  var state = {
    samples: [],
    activeSampleIdx: 0,
    trace: null,
    report: null,
    selectedModel: null,
    policyOverride: null,
    baseHitlTools: [],
    selectedStepId: null,
    activeView: "waterfall",
    replayIndex: 0,
    replayTimer: null,
    replaySpeed: 1,
    dagZoom: 1
  };

  var dom = {};

  function $(id) {
    return document.getElementById(id);
  }

  function clearEl(el) {
    if (!el) return;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        node.setAttribute(k, String(attrs[k]));
      });
    }
    return node;
  }

  function safeNum(val, fallback) {
    var n = Number(val);
    return isFinite(n) ? n : (fallback || 0);
  }

  function formatUsd(val) {
    var n = safeNum(val, 0);
    if (n === 0) return "$0.0000";
    if (Math.abs(n) < 0.0001) return (n < 0 ? "-$" : "$") + Math.abs(n).toFixed(6);
    return (n < 0 ? "-$" : "$") + Math.abs(n).toFixed(4);
  }

  function formatInt(val) {
    return Math.round(safeNum(val, 0)).toLocaleString("en-US");
  }

  function formatMs(val) {
    var ms = Math.round(safeNum(val, 0));
    if (ms >= 10000) {
      return (ms / 1000).toFixed(2) + " s";
    }
    return ms.toLocaleString("en-US") + " ms";
  }

  function truncate(str, maxLen) {
    var s = String(str || "");
    if (s.length <= maxLen) return s;
    return s.slice(0, Math.max(1, maxLen - 1)) + "…";
  }

  function showToast(message, isError) {
    if (!dom.toast) return;
    dom.toast.textContent = String(message || "");
    dom.toast.classList.toggle("toast-error", Boolean(isError));
    dom.toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function () {
      dom.toast.classList.remove("show");
    }, 3200);
  }

  function downloadFile(filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType || "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function copyToClipboard(text, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast((label || "Content") + " copied to clipboard");
      }).catch(function () {
        fallbackCopy(text, label);
      });
    } else {
      fallbackCopy(text, label);
    }
  }

  function fallbackCopy(text, label) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast((label || "Content") + " copied to clipboard");
    } catch (e) {
      showToast("Unable to copy in this browser context", true);
    }
    document.body.removeChild(ta);
  }

  function getSafeKind(kind) {
    var k = String(kind || "tool").toLowerCase();
    if (k === "llm" || k === "tool" || k === "rag" || k === "guardrail" || k === "retry") {
      return k;
    }
    return "tool";
  }

  function getSafeStatus(status) {
    var s = String(status || "ok").toLowerCase();
    if (s === "ok" || s === "warning" || s === "error" || s === "blocked") {
      return s;
    }
    return "ok";
  }

  function getScenarioShortLabel(trace, idx) {
    var id = String((trace && trace.trace_id) || "").toLowerCase();
    var title = String((trace && trace.title) || "");
    if (id.indexOf("rag") >= 0) return "RAG Bloat";
    if (id.indexOf("coding") >= 0 || id.indexOf("loop") >= 0) return "Retry Loop";
    if (id.indexOf("finance") >= 0 || id.indexOf("policy") >= 0) return "Policy Violation";
    if (id.indexOf("research") >= 0 || id.indexOf("parallel") >= 0) return "Parallel Opt";
    if (trace && trace._isCustom) return "Custom Trace";
    return title ? truncate(title, 22) : "Scenario #" + (idx + 1);
  }

  /* ==================== Safe Syntax-Highlighted JSON Renderer ==================== */
  function renderSafeJsonViewer(container, value) {
    clearEl(container);
    var formatted;
    if (value === undefined) {
      formatted = "null";
    } else if (typeof value === "string") {
      try {
        formatted = JSON.stringify(JSON.parse(value), null, 2);
      } catch (e) {
        formatted = JSON.stringify(value, null, 2);
      }
    } else {
      try {
        formatted = JSON.stringify(value, null, 2);
      } catch (e) {
        formatted = String(value);
      }
    }

    var tokenRe = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;
    var lastIdx = 0;
    var match;
    var frag = document.createDocumentFragment();

    while ((match = tokenRe.exec(formatted)) !== null) {
      if (match.index > lastIdx) {
        frag.appendChild(document.createTextNode(formatted.slice(lastIdx, match.index)));
      }
      var tok = match[0];
      var cls = "tok-num";
      if (tok.charAt(0) === '"') {
        cls = tok.charAt(tok.length - 1) === ":" ? "tok-key" : "tok-str";
      } else if (tok === "true" || tok === "false") {
        cls = "tok-bool";
      } else if (tok === "null") {
        cls = "tok-null";
      }
      frag.appendChild(el("span", cls, tok));
      lastIdx = tokenRe.lastIndex;
    }
    if (lastIdx < formatted.length) {
      frag.appendChild(document.createTextNode(formatted.slice(lastIdx)));
    }
    container.appendChild(frag);
    return formatted;
  }

  /* ==================== Policy State Helpers ==================== */
  function extractPolicyFromTrace(trace) {
    var p = (trace && trace.policy && typeof trace.policy === "object") ? trace.policy : {};
    var hitlList = Array.isArray(p.require_hitl_tools) ? p.require_hitl_tools.slice() : [];
    state.baseHitlTools = hitlList.length > 0 ? hitlList.slice() : DEFAULT_HITL_TOOLS.slice();

    return {
      max_steps: Math.max(3, Math.min(20, Math.round(safeNum(p.max_steps, 12)))),
      max_step_tokens: Math.max(1000, Math.min(12000, Math.round(safeNum(p.max_step_tokens, 6000) / 500) * 500)),
      max_total_cost_usd: Math.max(0.01, Math.min(0.5, Number(safeNum(p.max_total_cost_usd, 0.1).toFixed(2)))),
      max_consecutive_same_tool: Math.max(1, Math.min(6, Math.round(safeNum(p.max_consecutive_same_tool, 2)))),
      allowed_tools: Array.isArray(p.allowed_tools) ? p.allowed_tools.slice() : null,
      require_hitl_tools: hitlList.slice(),
      block_pii_in_tool_args: p.block_pii_in_tool_args !== false
    };
  }

  function syncPolicyInputsFromState() {
    var p = state.policyOverride || {};
    var maxSteps = Math.max(3, Math.min(20, Math.round(safeNum(p.max_steps, 12))));
    var maxStepTok = Math.max(1000, Math.min(12000, Math.round(safeNum(p.max_step_tokens, 6000))));
    var maxRetries = Math.max(1, Math.min(6, Math.round(safeNum(p.max_consecutive_same_tool, 2))));
    var maxCost = Math.max(0.01, Math.min(0.5, safeNum(p.max_total_cost_usd, 0.1)));
    var blockPii = p.block_pii_in_tool_args !== false;
    var reqHitl = Array.isArray(p.require_hitl_tools) && p.require_hitl_tools.length > 0;

    dom.polMaxSteps.value = String(maxSteps);
    dom.valMaxSteps.textContent = String(maxSteps);

    dom.polMaxStepTokens.value = String(maxStepTok);
    dom.valMaxStepTokens.textContent = formatInt(maxStepTok);

    dom.polMaxRetries.value = String(maxRetries);
    dom.valMaxRetries.textContent = String(maxRetries);

    dom.polMaxCost.value = maxCost.toFixed(2);
    dom.valMaxCost.textContent = "$" + maxCost.toFixed(2);

    dom.polBlockPii.checked = blockPii;
    dom.polRequireHitl.checked = reqHitl;
  }

  function readPolicyOverrideFromInputs() {
    var prev = state.policyOverride || {};
    var next = {
      max_steps: parseInt(dom.polMaxSteps.value, 10) || 12,
      max_step_tokens: parseInt(dom.polMaxStepTokens.value, 10) || 6000,
      max_consecutive_same_tool: parseInt(dom.polMaxRetries.value, 10) || 2,
      max_total_cost_usd: parseFloat(dom.polMaxCost.value) || 0.1,
      allowed_tools: Array.isArray(prev.allowed_tools) ? prev.allowed_tools.slice() : null,
      block_pii_in_tool_args: Boolean(dom.polBlockPii.checked),
      require_hitl_on_sensitive: Boolean(dom.polRequireHitl.checked),
      require_hitl_tools: dom.polRequireHitl.checked ? state.baseHitlTools.slice() : []
    };

    dom.valMaxSteps.textContent = String(next.max_steps);
    dom.valMaxStepTokens.textContent = formatInt(next.max_step_tokens);
    dom.valMaxRetries.textContent = String(next.max_consecutive_same_tool);
    dom.valMaxCost.textContent = "$" + next.max_total_cost_usd.toFixed(2);

    state.policyOverride = next;
    recomputeAndRender();
  }

  /* ==================== Engine Analysis & Indexing ==================== */
  function getStepMetricsMap() {
    var map = new Map();
    var arr = (state.report && Array.isArray(state.report.stepMetrics)) ? state.report.stepMetrics : [];
    arr.forEach(function (m) {
      if (m && m.stepId) map.set(m.stepId, m);
    });
    return map;
  }

  function getFindingsByStepMap() {
    var map = new Map();
    var findings = (state.report && Array.isArray(state.report.findings)) ? state.report.findings : [];
    findings.forEach(function (f) {
      var ids = Array.isArray(f.stepIds) ? f.stepIds : [];
      ids.forEach(function (sid) {
        if (!map.has(sid)) map.set(sid, []);
        map.get(sid).push(f);
      });
    });
    return map;
  }

  function getHighestSeverityForStep(stepFindings, stepMetric, step) {
    var best = 0;
    var label = "";
    (stepFindings || []).forEach(function (f) {
      var sev = String(f.severity || "low").toLowerCase();
      var rank = SEVERITY_RANK[sev] || 1;
      if (rank > best) {
        best = rank;
        label = sev === "critical" ? "high" : sev;
      }
    });
    if ((stepMetric && stepMetric.blockedByPolicy) || (step && (step.status === "blocked" || step.status === "error"))) {
      return "high";
    }
    return label;
  }

  function recomputeAndRender() {
    var engine = window.TraceLensEngine;
    if (!engine || typeof engine.analyzeTrace !== "function" || !state.trace) {
      showToast("TraceLensEngine is unavailable. Check engine/analyzer.js.", true);
      return;
    }

    try {
      state.report = engine.analyzeTrace(state.trace, state.policyOverride, state.selectedModel);
    } catch (err) {
      showToast("Analysis error: " + (err && err.message ? err.message : String(err)), true);
      return;
    }

    var steps = Array.isArray(state.trace.steps) ? state.trace.steps : [];
    if (steps.length === 0) {
      state.selectedStepId = null;
      state.replayIndex = 0;
    } else {
      var exists = steps.some(function (s) { return s.step_id === state.selectedStepId; });
      if (!exists) {
        state.selectedStepId = steps[0].step_id;
      }
      if (state.replayIndex <= 0 || state.replayIndex > steps.length) {
        state.replayIndex = steps.length;
      }
    }

    renderMetaRibbon();
    renderKpis();
    renderReplayScrubber();
    renderWaterfall();
    renderDag();
    renderInspector();
    renderFindings();
    renderCostSimulator();
  }

  /* ==================== Render: Sample Tabs & Meta ==================== */
  function renderSampleTabs() {
    clearEl(dom.sampleTabs);
    state.samples.forEach(function (sample, idx) {
      var btn = el("button", "scenario-btn" + (idx === state.activeSampleIdx ? " active" : ""));
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", idx === state.activeSampleIdx ? "true" : "false");

      var topRow = el("div", "scenario-btn-top");
      topRow.appendChild(el("span", "scenario-cat", sample._isCustom ? "CUSTOM JSON" : (sample.category || "SCENARIO")));
      var stepLen = Array.isArray(sample.steps) ? sample.steps.length : 0;
      topRow.appendChild(el("span", "scenario-steps-tag mono", stepLen + " steps"));

      var nameEl = el("div", "scenario-name", getScenarioShortLabel(sample, idx));
      nameEl.title = sample.title || "";

      btn.appendChild(topRow);
      btn.appendChild(nameEl);
      btn.addEventListener("click", function () {
        loadSampleByIndex(idx);
      });
      dom.sampleTabs.appendChild(btn);
    });
  }

  function renderMetaRibbon() {
    var t = state.trace || {};
    var steps = Array.isArray(t.steps) ? t.steps : [];
    dom.metaCategory.textContent = t._isCustom ? "CUSTOM" : (t.category || "AGENT TRACE");
    dom.metaTitle.textContent = t.title || t.trace_id || "Untitled Trace";
    dom.metaSummary.textContent = t.summary || "";
    dom.metaAgent.textContent = "Agent: " + (t.agent_name || "unknown");
    dom.metaTraceId.textContent = "ID: " + (t.trace_id || "-");
    dom.metaStepsCount.textContent = steps.length + " steps";
  }

  /* ==================== Render: Top KPI Strip ==================== */
  function renderKpis() {
    var r = state.report || {};
    var score = Math.max(0, Math.min(100, Math.round(safeNum(r.healthScore, 0))));
    var offset = HEALTH_RING_CIRCUMFERENCE * (1 - score / 100);
    var color = "var(--green)";
    var label = "Healthy";
    if (score < 60) {
      color = "var(--red)";
      label = "Critical Risk";
    } else if (score < 85) {
      color = "var(--amber)";
      label = "Needs Tuning";
    }

    dom.healthRingArc.style.strokeDashoffset = offset.toFixed(2);
    dom.healthRingArc.style.stroke = color;
    dom.kpiHealthVal.textContent = String(score);
    dom.kpiHealthVal.style.color = color;
    dom.kpiHealthLabel.textContent = label;
    dom.kpiHealthLabel.style.color = color;

    dom.kpiCostVal.textContent = formatUsd(r.totalCostUsd);
    dom.kpiCostSub.textContent = "Model: " + (r.model || state.selectedModel || "-");

    var tokIn = safeNum(r.totalTokensIn, 0);
    var tokOut = safeNum(r.totalTokensOut, 0);
    var tokCached = safeNum(r.totalTokensCached, 0);
    dom.kpiTokensVal.textContent = formatInt(tokIn + tokOut);
    dom.kpiTokensSub.textContent = "In " + formatInt(tokIn) + " · Out " + formatInt(tokOut) + " · Cached " + formatInt(tokCached);

    dom.kpiLatencyVal.textContent = formatMs(r.totalDurationMs);
    dom.kpiLatencySub.textContent = "Total trace span (" + ((state.trace && state.trace.steps) ? state.trace.steps.length : 0) + " steps)";

    var findings = Array.isArray(r.findings) ? r.findings : [];
    var highC = 0, medC = 0, lowC = 0;
    findings.forEach(function (f) {
      var sev = String(f.severity || "low").toLowerCase();
      if (sev === "high" || sev === "critical") highC += 1;
      else if (sev === "medium") medC += 1;
      else lowC += 1;
    });
    dom.kpiAlertsVal.textContent = String(findings.length);
    dom.kpiAlertsVal.style.color = highC > 0 ? "var(--red)" : (medC > 0 ? "var(--amber)" : "var(--green)");
    dom.kpiAlertsSub.textContent = highC + " high · " + medC + " medium · " + lowC + " low";

    var saveUsd = safeNum(r.estimatedSavingsUsd, 0);
    var saveMs = safeNum(r.estimatedLatencySavedMs, 0);
    dom.kpiSavingsCost.textContent = "-" + formatUsd(Math.abs(saveUsd));
    dom.kpiSavingsLatency.textContent = "Latency: -" + formatMs(Math.abs(saveMs));
  }

  /* ==================== Render: Time-Travel Replay Scrubber ==================== */
  function stopReplayTimer() {
    if (state.replayTimer) {
      clearInterval(state.replayTimer);
      state.replayTimer = null;
    }
    dom.iconPlay.classList.remove("hidden");
    dom.iconPause.classList.add("hidden");
    dom.btnReplayPlayText.textContent = "Replay";
  }

  function startReplay() {
    var steps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
    if (steps.length === 0) return;

    if (state.replayTimer) {
      stopReplayTimer();
      return;
    }

    if (state.replayIndex >= steps.length) {
      state.replayIndex = 1;
      applyReplayPosition(true);
    }

    dom.iconPlay.classList.add("hidden");
    dom.iconPause.classList.remove("hidden");
    dom.btnReplayPlayText.textContent = "Pause";

    var intervalMs = state.replaySpeed === 2 ? 360 : 750;
    state.replayTimer = setInterval(function () {
      var currentSteps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
      if (state.replayIndex >= currentSteps.length) {
        stopReplayTimer();
        return;
      }
      state.replayIndex += 1;
      applyReplayPosition(true);
    }, intervalMs);
  }

  function applyReplayPosition(syncSelectedStep) {
    var steps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
    if (steps.length === 0) return;
    state.replayIndex = Math.max(1, Math.min(steps.length, state.replayIndex));
    if (syncSelectedStep) {
      var activeStep = steps[state.replayIndex - 1];
      if (activeStep) {
        state.selectedStepId = activeStep.step_id;
      }
    }
    renderReplayScrubber();
    renderWaterfall();
    renderDag();
    renderInspector();
  }

  function renderReplayScrubber() {
    var steps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
    var total = steps.length;
    dom.replaySlider.min = "1";
    dom.replaySlider.max = String(Math.max(1, total));
    dom.replaySlider.value = String(Math.max(1, Math.min(total || 1, state.replayIndex || total || 1)));

    if (total === 0) {
      dom.replayStepCaption.textContent = "Step 0 / 0";
      dom.replayElapsed.textContent = "0 ms";
      dom.replayCumTokens.textContent = "0";
      dom.replayCumCost.textContent = "$0.0000";
      clearEl(dom.replaySparkline);
      return;
    }

    var k = Math.max(1, Math.min(total, state.replayIndex));
    var metricsMap = getStepMetricsMap();
    var cumTokensSeries = [];
    var runningTok = 0;
    var runningCost = 0;
    var elapsedAtK = 0;
    var tokensAtK = 0;
    var costAtK = 0;

    steps.forEach(function (step, idx) {
      var tok = safeNum(step.tokens_in, 0) + safeNum(step.tokens_out, 0);
      var m = metricsMap.get(step.step_id);
      var stepCost = m ? safeNum(m.costUsd, 0) : 0;
      runningTok += tok;
      runningCost += stepCost;
      cumTokensSeries.push(runningTok);

      if (idx + 1 <= k) {
        var endMs = safeNum(step.start_ms, 0) + safeNum(step.duration_ms, 0);
        if (endMs > elapsedAtK) elapsedAtK = endMs;
        tokensAtK = runningTok;
        costAtK = runningCost;
      }
    });

    var currentStep = steps[k - 1];
    dom.replayStepCaption.textContent = "Step " + k + " / " + total + " · " + truncate(currentStep.name || currentStep.step_id, 28);
    dom.replayElapsed.textContent = formatMs(elapsedAtK);
    dom.replayCumTokens.textContent = formatInt(tokensAtK);
    dom.replayCumCost.textContent = formatUsd(costAtK);

    renderReplaySparkline(cumTokensSeries, k);
  }

  function renderReplaySparkline(series, activeCount) {
    clearEl(dom.replaySparkline);
    if (!series || series.length === 0) return;

    var w = 180;
    var h = 38;
    var padX = 5;
    var padY = 5;
    var maxVal = Math.max(1, series[series.length - 1]);
    var n = series.length;

    function pt(idx, val) {
      var x = n === 1 ? w / 2 : padX + (idx / (n - 1)) * (w - padX * 2);
      var y = h - padY - (val / maxVal) * (h - padY * 2);
      return [x, y];
    }

    var fullPoints = series.map(function (v, i) {
      var p = pt(i, v);
      return p[0].toFixed(1) + "," + p[1].toFixed(1);
    }).join(" ");

    dom.replaySparkline.appendChild(svgEl("polyline", {
      points: fullPoints,
      fill: "none",
      stroke: "rgba(148,163,184,0.35)",
      "stroke-width": "1.6",
      "stroke-dasharray": "3 2"
    }));

    var activeSlice = series.slice(0, activeCount);
    var activeCoords = activeSlice.map(function (v, i) { return pt(i, v); });
    var activePoints = activeCoords.map(function (p) {
      return p[0].toFixed(1) + "," + p[1].toFixed(1);
    }).join(" ");

    if (activeCoords.length >= 2) {
      var areaPoints = activePoints + " " +
        activeCoords[activeCoords.length - 1][0].toFixed(1) + "," + (h - padY) + " " +
        activeCoords[0][0].toFixed(1) + "," + (h - padY);
      dom.replaySparkline.appendChild(svgEl("polygon", {
        points: areaPoints,
        fill: "rgba(56,189,248,0.18)"
      }));
    }

    dom.replaySparkline.appendChild(svgEl("polyline", {
      points: activePoints,
      fill: "none",
      stroke: "#38BDF8",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    }));

    var lastPt = activeCoords[activeCoords.length - 1];
    dom.replaySparkline.appendChild(svgEl("circle", {
      cx: lastPt[0].toFixed(1),
      cy: lastPt[1].toFixed(1),
      r: "3.2",
      fill: "#10B981",
      stroke: "#0B1120",
      "stroke-width": "1.2"
    }));
  }

  /* ==================== Render: Waterfall Timeline ==================== */
  function renderWaterfall() {
    clearEl(dom.waterfallRuler);
    clearEl(dom.waterfallList);

    var steps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
    if (steps.length === 0) {
      dom.waterfallList.appendChild(el("div", "findings-empty", "No steps found in this trace."));
      return;
    }

    var totalSpan = safeNum(state.report && state.report.totalDurationMs, 0);
    steps.forEach(function (s) {
      var end = safeNum(s.start_ms, 0) + safeNum(s.duration_ms, 0);
      if (end > totalSpan) totalSpan = end;
    });
    if (totalSpan <= 0) totalSpan = 1;

    // 5 ruler ticks
    for (var tIdx = 0; tIdx <= 4; tIdx += 1) {
      var tickMs = Math.round((totalSpan * tIdx) / 4);
      dom.waterfallRuler.appendChild(el("span", "", formatMs(tickMs)));
    }

    var metricsMap = getStepMetricsMap();
    var findingsByStep = getFindingsByStepMap();

    steps.forEach(function (step, idx) {
      var stepNum = idx + 1;
      var kind = getSafeKind(step.kind);
      var status = getSafeStatus(step.status);
      var sm = metricsMap.get(step.step_id);
      var sf = findingsByStep.get(step.step_id) || [];
      var highestSev = getHighestSeverityForStep(sf, sm, step);
      var isBlocked = (sm && sm.blockedByPolicy) || status === "blocked";

      var classes = ["wf-row"];
      if (step.step_id === state.selectedStepId) classes.push("selected");
      if (stepNum === state.replayIndex) classes.push("replay-active");
      if (stepNum > state.replayIndex) classes.push("replay-future");
      if (highestSev === "high") classes.push("has-high");
      else if (highestSev === "medium") classes.push("has-medium");

      var row = el("div", classes.join(" "));
      row.setAttribute("role", "listitem");
      row.setAttribute("tabindex", "0");
      row.dataset.stepId = step.step_id;

      // Left meta column
      var meta = el("div", "wf-meta");
      meta.appendChild(el("span", "wf-idx", "#" + stepNum));
      meta.appendChild(el("span", "kind-badge kind-" + kind, kind));
      var nameNode = el("span", "wf-name", step.name || step.step_id);
      nameNode.title = (step.name || step.step_id) + (step.tool_name ? " (" + step.tool_name + ")" : "");
      meta.appendChild(nameNode);

      if (highestSev === "high" || highestSev === "medium") {
        var dot = el("span", "wf-flag-dot wf-flag-" + highestSev);
        dot.title = sf.length > 0 ? sf[0].title : "Policy / status alert";
        meta.appendChild(dot);
      }

      // Right proportional timeline bar column
      var trackCol = el("div", "wf-track-col");
      var track = el("div", "wf-track");
      var leftPct = Math.max(0, Math.min(98, (safeNum(step.start_ms, 0) / totalSpan) * 100));
      var widthPct = Math.max(1.8, Math.min(100 - leftPct, (safeNum(step.duration_ms, 0) / totalSpan) * 100));

      var bar = el("div", "wf-bar wf-bar-" + (isBlocked ? "blocked" : kind));
      bar.style.left = leftPct.toFixed(2) + "%";
      bar.style.width = widthPct.toFixed(2) + "%";
      track.appendChild(bar);

      var statsLine = el("div", "wf-stats-line");
      var tokSum = safeNum(step.tokens_in, 0) + safeNum(step.tokens_out, 0);
      var leftStat = formatMs(step.duration_ms) + " @ +" + formatMs(step.start_ms);
      var rightStat = (tokSum > 0 ? formatInt(tokSum) + " tok" : (step.tool_name || kind)) +
        (sm && sm.costUsd > 0 ? " · " + formatUsd(sm.costUsd) : "") +
        (isBlocked ? " · BLOCKED" : "");
      statsLine.appendChild(el("span", "", leftStat));
      statsLine.appendChild(el("span", "", rightStat));

      trackCol.appendChild(track);
      trackCol.appendChild(statsLine);

      row.appendChild(meta);
      row.appendChild(trackCol);

      row.addEventListener("click", function () {
        selectStep(step.step_id, false);
      });
      row.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          selectStep(step.step_id, false);
        }
      });

      dom.waterfallList.appendChild(row);
    });
  }

  /* ==================== Render: Interactive SVG DAG Graph ==================== */
  function renderDag() {
    clearEl(dom.dagSvg);
    var steps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
    if (steps.length === 0) return;

    var stepMap = new Map();
    var childrenMap = new Map();
    var stepIndexMap = new Map();
    steps.forEach(function (s, i) {
      stepMap.set(s.step_id, s);
      stepIndexMap.set(s.step_id, i + 1);
      childrenMap.set(s.step_id, []);
    });

    var roots = [];
    steps.forEach(function (s) {
      if (s.parent_id && stepMap.has(s.parent_id) && s.parent_id !== s.step_id) {
        childrenMap.get(s.parent_id).push(s.step_id);
      } else {
        roots.push(s.step_id);
      }
    });

    // BFS depth assignment with cycle protection
    var depthMap = new Map();
    var queue = [];
    roots.forEach(function (rid) {
      depthMap.set(rid, 0);
      queue.push(rid);
    });

    while (queue.length > 0) {
      var curr = queue.shift();
      var d = depthMap.get(curr);
      var kids = childrenMap.get(curr) || [];
      kids.forEach(function (kid) {
        if (!depthMap.has(kid)) {
          depthMap.set(kid, d + 1);
          queue.push(kid);
        }
      });
    }

    // Fallback for any disconnected cycles
    steps.forEach(function (s) {
      if (!depthMap.has(s.step_id)) {
        depthMap.set(s.step_id, 0);
      }
    });

    var layers = [];
    steps.forEach(function (s) {
      var dep = depthMap.get(s.step_id);
      while (layers.length <= dep) layers.push([]);
      layers[dep].push(s);
    });

    var nodeW = 196;
    var nodeH = 66;
    var colGap = 44;
    var rowGap = 24;
    var padX = 28;
    var padY = 28;

    var maxRows = 1;
    layers.forEach(function (layer) {
      if (layer.length > maxRows) maxRows = layer.length;
    });

    var canvasW = Math.max(660, padX * 2 + layers.length * nodeW + Math.max(0, layers.length - 1) * colGap);
    var canvasH = Math.max(420, padY * 2 + maxRows * nodeH + Math.max(0, maxRows - 1) * rowGap);

    dom.dagSvg.setAttribute("viewBox", "0 0 " + canvasW + " " + canvasH);
    dom.dagSvg.setAttribute("width", String(Math.round(canvasW * state.dagZoom)));
    dom.dagSvg.setAttribute("height", String(Math.round(canvasH * state.dagZoom)));

    // Arrowhead defs
    var defs = svgEl("defs");
    var marker = svgEl("marker", {
      id: "dagArrow",
      viewBox: "0 0 10 10",
      refX: "8",
      refY: "5",
      markerWidth: "6",
      markerHeight: "6",
      orient: "auto-start-reverse"
    });
    marker.appendChild(svgEl("path", { d: "M 0 1.5 L 8 5 L 0 8.5 z", fill: "#64748B" }));
    defs.appendChild(marker);

    var markerHi = svgEl("marker", {
      id: "dagArrowHi",
      viewBox: "0 0 10 10",
      refX: "8",
      refY: "5",
      markerWidth: "6",
      markerHeight: "6",
      orient: "auto-start-reverse"
    });
    markerHi.appendChild(svgEl("path", { d: "M 0 1.5 L 8 5 L 0 8.5 z", fill: "#38BDF8" }));
    defs.appendChild(markerHi);
    dom.dagSvg.appendChild(defs);

    var posMap = new Map();
    layers.forEach(function (layer, colIdx) {
      var totalLayerH = layer.length * nodeH + Math.max(0, layer.length - 1) * rowGap;
      var startY = Math.max(padY, (canvasH - totalLayerH) / 2);
      var x = padX + colIdx * (nodeW + colGap);
      layer.forEach(function (s, rowIdx) {
        posMap.set(s.step_id, {
          x: x,
          y: startY + rowIdx * (nodeH + rowGap)
        });
      });
    });

    // Draw edges first
    var edgeGroup = svgEl("g");
    steps.forEach(function (s) {
      if (!s.parent_id || !posMap.has(s.parent_id) || s.parent_id === s.step_id) return;
      var from = posMap.get(s.parent_id);
      var to = posMap.get(s.step_id);
      var x1 = from.x + nodeW;
      var y1 = from.y + nodeH / 2;
      var x2 = to.x;
      var y2 = to.y + nodeH / 2;
      var dx = Math.max(24, (x2 - x1) * 0.5);
      var isRelated = s.step_id === state.selectedStepId || s.parent_id === state.selectedStepId;
      var stepNum = stepIndexMap.get(s.step_id) || 1;
      var isFuture = stepNum > state.replayIndex;

      var pathD = "M " + x1 + " " + y1 + " C " + (x1 + dx) + " " + y1 + ", " + (x2 - dx) + " " + y2 + ", " + x2 + " " + y2;
      edgeGroup.appendChild(svgEl("path", {
        d: pathD,
        fill: "none",
        stroke: isRelated ? "#38BDF8" : "rgba(148, 163, 184, 0.45)",
        "stroke-width": isRelated ? "2.2" : "1.5",
        "stroke-opacity": isFuture ? "0.22" : "1",
        "marker-end": isRelated ? "url(#dagArrowHi)" : "url(#dagArrow)"
      }));
    });
    dom.dagSvg.appendChild(edgeGroup);

    // Draw nodes
    var metricsMap = getStepMetricsMap();
    var findingsByStep = getFindingsByStepMap();
    var kindColors = {
      llm: "#38BDF8",
      tool: "#A78BFA",
      rag: "#10B981",
      guardrail: "#F59E0B",
      retry: "#F43F5E"
    };
    var isLight = document.documentElement.getAttribute("data-theme") === "light";
    var cardFill = isLight ? "#FFFFFF" : "#111C33";
    var textMain = isLight ? "#0F172A" : "#F1F5F9";
    var textSub = isLight ? "#64748B" : "#94A3B8";

    var nodeGroup = svgEl("g");
    steps.forEach(function (s) {
      var pos = posMap.get(s.step_id);
      var stepNum = stepIndexMap.get(s.step_id) || 1;
      var kind = getSafeKind(s.kind);
      var sm = metricsMap.get(s.step_id);
      var sf = findingsByStep.get(s.step_id) || [];
      var highestSev = getHighestSeverityForStep(sf, sm, s);
      var isSelected = s.step_id === state.selectedStepId;
      var isFuture = stepNum > state.replayIndex;

      var strokeColor = isSelected ? "#38BDF8" :
        (highestSev === "high" ? "#F43F5E" :
          (highestSev === "medium" ? "#F59E0B" : (isLight ? "rgba(15,23,42,0.18)" : "rgba(148,163,184,0.28)")));

      var g = svgEl("g", {
        class: "dag-node" + (isFuture ? " replay-future" : ""),
        transform: "translate(" + pos.x + "," + pos.y + ")"
      });

      g.appendChild(svgEl("rect", {
        class: "dag-node-rect",
        x: 0,
        y: 0,
        width: nodeW,
        height: nodeH,
        rx: 9,
        fill: cardFill,
        stroke: strokeColor,
        "stroke-width": isSelected ? "2.4" : (highestSev ? "1.8" : "1.2")
      }));

      // Left kind stripe
      g.appendChild(svgEl("rect", {
        x: 0,
        y: 0,
        width: 5,
        height: nodeH,
        rx: 2,
        fill: kindColors[kind] || "#38BDF8"
      }));

      // Step header line
      var tHead = svgEl("text", {
        x: 13,
        y: 19,
        fill: kindColors[kind] || "#38BDF8",
        "font-size": "10",
        "font-weight": "700",
        "font-family": "ui-monospace, Consolas, monospace"
      });
      tHead.textContent = "#" + stepNum + " · " + kind.toUpperCase() + (sm && sm.blockedByPolicy ? " · BLOCKED" : "");
      g.appendChild(tHead);

      // Alert indicator dot
      if (highestSev === "high" || highestSev === "medium") {
        g.appendChild(svgEl("circle", {
          cx: nodeW - 13,
          cy: 15,
          r: 4.5,
          fill: highestSev === "high" ? "#F43F5E" : "#F59E0B"
        }));
      }

      // Step title
      var tTitle = svgEl("text", {
        x: 13,
        y: 38,
        fill: textMain,
        "font-size": "12",
        "font-weight": "700",
        "font-family": "system-ui, -apple-system, sans-serif"
      });
      tTitle.textContent = truncate(s.name || s.step_id, 22);
      g.appendChild(tTitle);

      // Step bottom stats
      var tokSum = safeNum(s.tokens_in, 0) + safeNum(s.tokens_out, 0);
      var tFoot = svgEl("text", {
        x: 13,
        y: 55,
        fill: textSub,
        "font-size": "10",
        "font-family": "ui-monospace, Consolas, monospace"
      });
      tFoot.textContent = formatMs(s.duration_ms) + " · " + (tokSum > 0 ? formatInt(tokSum) + " tok" : (s.tool_name || s.status || "ok"));
      g.appendChild(tFoot);

      g.addEventListener("click", function () {
        selectStep(s.step_id, false);
      });

      nodeGroup.appendChild(g);
    });
    dom.dagSvg.appendChild(nodeGroup);
  }

  /* ==================== Render: Step Inspector ==================== */
  function renderInspector() {
    var steps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
    var step = null;
    for (var i = 0; i < steps.length; i += 1) {
      if (steps[i].step_id === state.selectedStepId) {
        step = steps[i];
        break;
      }
    }
    if (!step && steps.length > 0) {
      step = steps[0];
      state.selectedStepId = step.step_id;
    }

    if (!step) {
      dom.inspectorStepId.textContent = "-";
      dom.inspectorStepName.textContent = "No step selected";
      clearEl(dom.inspectorBadges);
      clearEl(dom.inspFlagsList);
      clearEl(dom.inspInputJson);
      clearEl(dom.inspOutputJson);
      return;
    }

    var metricsMap = getStepMetricsMap();
    var findingsByStep = getFindingsByStepMap();
    var sm = metricsMap.get(step.step_id);
    var sf = findingsByStep.get(step.step_id) || [];
    var kind = getSafeKind(step.kind);
    var status = (sm && sm.blockedByPolicy) ? "blocked" : getSafeStatus(step.status);

    dom.inspectorStepId.textContent = step.step_id || "-";
    dom.inspectorStatus.textContent = status.toUpperCase();
    dom.inspectorStatus.className = "status-pill status-" + status;

    clearEl(dom.inspectorBadges);
    dom.inspectorBadges.appendChild(el("span", "kind-badge kind-" + kind, kind));
    if (step.model) {
      dom.inspectorBadges.appendChild(el("span", "meta-chip", "model: " + step.model));
    }
    if (step.tool_name) {
      dom.inspectorBadges.appendChild(el("span", "meta-chip", "tool: " + step.tool_name));
    }
    if (step.hitl_approved === true) {
      dom.inspectorBadges.appendChild(el("span", "pill pill-safe", "HITL Approved"));
    } else if (step.hitl_approved === false && step.tool_name) {
      dom.inspectorBadges.appendChild(el("span", "sev-badge sev-badge-high", "HITL Missing"));
    }
    if (Array.isArray(step.tags)) {
      step.tags.slice(0, 4).forEach(function (tg) {
        dom.inspectorBadges.appendChild(el("span", "meta-chip", "#" + tg));
      });
    }

    dom.inspectorStepName.textContent = step.name || step.step_id;
    dom.inspectorParentLine.textContent = "parent_id: " + (step.parent_id || "root (none)");

    dom.inspTiming.textContent = "+" + formatMs(step.start_ms) + " / " + formatMs(step.duration_ms);
    var tIn = safeNum(step.tokens_in, 0);
    var tOut = safeNum(step.tokens_out, 0);
    var tCached = safeNum(step.tokens_cached, 0);
    dom.inspTokens.textContent = formatInt(tIn) + " / " + formatInt(tOut) + (tCached > 0 ? " (" + formatInt(tCached) + " cached)" : "");
    dom.inspCost.textContent = formatUsd(sm ? sm.costUsd : 0);

    var totalTok = safeNum(state.report && state.report.totalTokensIn, 0) + safeNum(state.report && state.report.totalTokensOut, 0);
    var sharePct = totalTok > 0 ? (((tIn + tOut) / totalTok) * 100).toFixed(1) + "%" : "0.0%";
    dom.inspShare.textContent = sharePct;

    // Diagnostic Flags on this step
    clearEl(dom.inspFlagsList);
    dom.inspFlagsCount.textContent = String(sf.length);
    if (sf.length === 0) {
      dom.inspFlagsList.appendChild(el("div", "insp-flag-empty", "Clean step — no active diagnostic or policy breaches."));
    } else {
      sf.forEach(function (f) {
        var sev = String(f.severity || "medium").toLowerCase();
        var card = el("div", "insp-flag-card sev-" + (sev === "critical" ? "high" : sev));
        card.appendChild(el("strong", "", "[" + String(f.rule || "ALERT") + "] " + (f.title || "")));
        if (f.detail) {
          card.appendChild(el("div", "", f.detail));
        }
        dom.inspFlagsList.appendChild(card);
      });
    }

    state._lastInputText = renderSafeJsonViewer(dom.inspInputJson, step.input);
    state._lastOutputText = renderSafeJsonViewer(dom.inspOutputJson, step.output);
  }

  /* ==================== Render: Diagnostic Findings ==================== */
  function renderFindings() {
    clearEl(dom.findingsList);
    var findings = (state.report && Array.isArray(state.report.findings)) ? state.report.findings.slice() : [];
    dom.findingsCountBadge.textContent = String(findings.length);

    if (findings.length === 0) {
      dom.findingsList.appendChild(el("div", "findings-empty", "All 5 diagnostic checks passed under current policy thresholds."));
      return;
    }

    findings.sort(function (a, b) {
      var ra = SEVERITY_RANK[String(a.severity || "low").toLowerCase()] || 0;
      var rb = SEVERITY_RANK[String(b.severity || "low").toLowerCase()] || 0;
      return rb - ra;
    });

    findings.forEach(function (f) {
      var rawSev = String(f.severity || "low").toLowerCase();
      var sev = rawSev === "critical" ? "high" : (rawSev === "high" || rawSev === "medium" ? rawSev : "low");
      var card = el("div", "finding-card sev-" + sev);

      var top = el("div", "finding-top");
      var ruleWrap = el("div", "finding-rule-wrap");
      ruleWrap.appendChild(el("span", "sev-badge sev-badge-" + sev, sev));
      ruleWrap.appendChild(el("span", "finding-rule", f.rule || "DIAGNOSTIC"));
      top.appendChild(ruleWrap);

      var saveParts = [];
      if (safeNum(f.estimatedCostSaveUsd, 0) > 0) saveParts.push("-" + formatUsd(f.estimatedCostSaveUsd));
      if (safeNum(f.estimatedLatencySaveMs, 0) > 0) saveParts.push("-" + formatMs(f.estimatedLatencySaveMs));
      if (saveParts.length > 0) {
        top.appendChild(el("span", "finding-save-tag", "Est. save: " + saveParts.join(" · ")));
      }
      card.appendChild(top);

      card.appendChild(el("div", "finding-title", f.title || "Issue detected"));
      if (f.detail) {
        card.appendChild(el("div", "finding-detail", f.detail));
      }
      if (f.suggestion) {
        card.appendChild(el("div", "finding-suggestion", "Fix: " + f.suggestion));
      }

      var stepIds = Array.isArray(f.stepIds) ? f.stepIds : [];
      if (stepIds.length > 0) {
        var links = el("div", "finding-step-links");
        stepIds.forEach(function (sid) {
          var jumpBtn = el("button", "step-jump-btn", "Jump → " + sid);
          jumpBtn.type = "button";
          jumpBtn.addEventListener("click", function () {
            selectStep(sid, true);
          });
          links.appendChild(jumpBtn);
        });
        card.appendChild(links);
      }

      dom.findingsList.appendChild(card);
    });
  }

  /* ==================== Render: What-If Cost Simulator ==================== */
  function renderCostSimulator() {
    var comp = (state.report && Array.isArray(state.report.modelComparison)) ? state.report.modelComparison : [];
    var currentModel = (state.report && state.report.model) || state.selectedModel || "";

    // Sync select dropdown options
    clearEl(dom.modelSelect);
    comp.forEach(function (item) {
      var opt = document.createElement("option");
      opt.value = item.model;
      opt.textContent = item.label || item.model;
      if (item.model === currentModel) opt.selected = true;
      dom.modelSelect.appendChild(opt);
    });

    clearEl(dom.modelComparisonBars);
    if (comp.length === 0) {
      dom.modelComparisonBars.appendChild(el("div", "panel-caption", "No model comparison data available."));
      return;
    }

    var maxCost = 0;
    var minCost = Infinity;
    comp.forEach(function (item) {
      var c = safeNum(item.costUsd, 0);
      if (c > maxCost) maxCost = c;
      if (c < minCost) minCost = c;
    });
    if (maxCost <= 0) maxCost = 1;

    comp.forEach(function (item) {
      var cost = safeNum(item.costUsd, 0);
      var delta = safeNum(item.deltaPct, 0);
      var isSel = item.model === currentModel;
      var isBest = cost === minCost && maxCost > 0;

      var row = el("div", "model-bar-row" + (isSel ? " selected" : ""));
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");

      var head = el("div", "model-bar-head");
      var nameBox = el("span", "model-bar-name");
      nameBox.appendChild(el("span", "", item.label || item.model));
      if (isBest) {
        nameBox.appendChild(el("span", "best-tag", "Best Value"));
      }
      head.appendChild(nameBox);

      var nums = el("span", "model-bar-nums");
      nums.appendChild(el("span", "", formatUsd(cost)));
      var deltaCls = delta < -0.5 ? "delta-save" : (delta > 0.5 ? "delta-up" : "delta-flat");
      var deltaTxt = Math.abs(delta) < 0.5 ? "base" : ((delta > 0 ? "+" : "") + Math.round(delta) + "%");
      nums.appendChild(el("span", deltaCls, "(" + deltaTxt + ")"));
      head.appendChild(nums);

      var track = el("div", "model-bar-track");
      var fill = el("div", "model-bar-fill");
      fill.style.width = Math.max(4, Math.min(100, (cost / maxCost) * 100)).toFixed(1) + "%";
      track.appendChild(fill);

      row.appendChild(head);
      row.appendChild(track);

      var switchFn = function () {
        state.selectedModel = item.model;
        recomputeAndRender();
        showToast("Simulated pricing switched to " + (item.label || item.model));
      };
      row.addEventListener("click", switchFn);
      row.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          switchFn();
        }
      });

      dom.modelComparisonBars.appendChild(row);
    });
  }

  /* ==================== Navigation & Interaction ==================== */
  function selectStep(stepId, ensureVisibleInReplay) {
    var steps = (state.trace && Array.isArray(state.trace.steps)) ? state.trace.steps : [];
    var idx = -1;
    for (var i = 0; i < steps.length; i += 1) {
      if (steps[i].step_id === stepId) {
        idx = i;
        break;
      }
    }
    if (idx < 0) return;

    state.selectedStepId = stepId;
    if (ensureVisibleInReplay && idx + 1 > state.replayIndex) {
      stopReplayTimer();
      state.replayIndex = idx + 1;
      renderReplayScrubber();
    }
    renderWaterfall();
    renderDag();
    renderInspector();

    if (ensureVisibleInReplay && state.activeView === "waterfall") {
      var escapedId = (typeof CSS !== "undefined" && CSS.escape)
        ? CSS.escape(stepId)
        : String(stepId).replace(/["\\]/g, "\\$&");
      var targetRow = dom.waterfallList.querySelector('[data-step-id="' + escapedId + '"]');
      if (targetRow && targetRow.scrollIntoView) {
        targetRow.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  function switchView(viewName) {
    state.activeView = viewName === "dag" ? "dag" : "waterfall";
    var isDag = state.activeView === "dag";

    dom.tabWaterfall.classList.toggle("active", !isDag);
    dom.tabWaterfall.setAttribute("aria-selected", !isDag ? "true" : "false");
    dom.tabDag.classList.toggle("active", isDag);
    dom.tabDag.setAttribute("aria-selected", isDag ? "true" : "false");

    dom.viewWaterfall.classList.toggle("hidden", isDag);
    dom.viewDag.classList.toggle("hidden", !isDag);

    if (isDag) renderDag();
  }

  function loadSampleByIndex(idx) {
    if (idx < 0 || idx >= state.samples.length) return;
    stopReplayTimer();
    state.activeSampleIdx = idx;
    state.trace = state.samples[idx];
    state.selectedModel = state.trace.default_model || "gpt-4o";
    state.policyOverride = extractPolicyFromTrace(state.trace);
    state.replayIndex = Array.isArray(state.trace.steps) ? state.trace.steps.length : 0;
    state.selectedStepId = (Array.isArray(state.trace.steps) && state.trace.steps.length > 0)
      ? state.trace.steps[0].step_id
      : null;

    syncPolicyInputsFromState();
    renderSampleTabs();
    recomputeAndRender();
  }

  /* ==================== Custom JSON Import ==================== */
  function handleImportedFile(file) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      showToast("File exceeds 5 MB limit for local browser inspection.", true);
      return;
    }

    var reader = new FileReader();
    reader.onload = function (ev) {
      var raw = String((ev && ev.target && ev.target.result) || "");
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        showToast("Invalid JSON syntax: " + e.message, true);
        return;
      }

      var engine = window.TraceLensEngine;
      if (!engine || typeof engine.validateTraceSchema !== "function") {
        showToast("Schema validator unavailable.", true);
        return;
      }

      var check = engine.validateTraceSchema(parsed);
      if (!check || !check.ok || !check.normalizedTrace) {
        showToast("Schema validation failed: " + ((check && check.error) || "Invalid TraceLens v1 JSON"), true);
        return;
      }

      var customTrace = check.normalizedTrace;
      customTrace._isCustom = true;
      state.samples.push(customTrace);
      loadSampleByIndex(state.samples.length - 1);
      showToast("Imported custom trace: " + (customTrace.title || customTrace.trace_id));
    };
    reader.onerror = function () {
      showToast("Failed to read file.", true);
    };
    reader.readAsText(file, "utf-8");
  }

  /* ==================== Theme Toggle ==================== */
  function applyTheme(theme) {
    var t = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    dom.themeIconSun.classList.toggle("hidden", t === "light");
    dom.themeIconMoon.classList.toggle("hidden", t === "dark");
    try {
      localStorage.setItem("tracelens_theme", t);
    } catch (e) {
      // Ignore storage restrictions in private mode
    }
    if (state.trace && state.activeView === "dag") {
      renderDag();
    }
  }

  /* ==================== Event Bindings & Bootstrap ==================== */
  function bindEvents() {
    dom.btnThemeToggle.addEventListener("click", function () {
      var curr = document.documentElement.getAttribute("data-theme");
      applyTheme(curr === "dark" ? "light" : "dark");
    });

    dom.tabWaterfall.addEventListener("click", function () { switchView("waterfall"); });
    dom.tabDag.addEventListener("click", function () { switchView("dag"); });

    // DAG zoom controls
    dom.btnDagZoomIn.addEventListener("click", function () {
      state.dagZoom = Math.min(1.8, Number((state.dagZoom + 0.15).toFixed(2)));
      dom.dagZoomLabel.textContent = Math.round(state.dagZoom * 100) + "%";
      renderDag();
    });
    dom.btnDagZoomOut.addEventListener("click", function () {
      state.dagZoom = Math.max(0.6, Number((state.dagZoom - 0.15).toFixed(2)));
      dom.dagZoomLabel.textContent = Math.round(state.dagZoom * 100) + "%";
      renderDag();
    });
    dom.btnDagZoomReset.addEventListener("click", function () {
      state.dagZoom = 1;
      dom.dagZoomLabel.textContent = "100%";
      renderDag();
    });

    // Replay controls
    dom.btnReplayPlay.addEventListener("click", startReplay);
    dom.btnReplayPrev.addEventListener("click", function () {
      stopReplayTimer();
      state.replayIndex = Math.max(1, state.replayIndex - 1);
      applyReplayPosition(true);
    });
    dom.btnReplayNext.addEventListener("click", function () {
      var maxSteps = (state.trace && state.trace.steps) ? state.trace.steps.length : 1;
      stopReplayTimer();
      state.replayIndex = Math.min(maxSteps, state.replayIndex + 1);
      applyReplayPosition(true);
    });
    dom.btnReplayEnd.addEventListener("click", function () {
      var maxSteps = (state.trace && state.trace.steps) ? state.trace.steps.length : 1;
      stopReplayTimer();
      state.replayIndex = maxSteps;
      applyReplayPosition(false);
    });
    dom.btnReplaySpeed.addEventListener("click", function () {
      state.replaySpeed = state.replaySpeed === 1 ? 2 : 1;
      dom.btnReplaySpeed.textContent = state.replaySpeed + "x";
      if (state.replayTimer) {
        stopReplayTimer();
        startReplay();
      }
    });
    dom.replaySlider.addEventListener("input", function () {
      stopReplayTimer();
      state.replayIndex = parseInt(dom.replaySlider.value, 10) || 1;
      applyReplayPosition(true);
    });

    // Model selector
    dom.modelSelect.addEventListener("change", function () {
      state.selectedModel = dom.modelSelect.value;
      recomputeAndRender();
      showToast("Simulated model switched to " + state.selectedModel);
    });

    // Live Policy Playground controls
    [dom.polMaxSteps, dom.polMaxStepTokens, dom.polMaxRetries, dom.polMaxCost].forEach(function (inp) {
      inp.addEventListener("input", readPolicyOverrideFromInputs);
    });
    [dom.polBlockPii, dom.polRequireHitl].forEach(function (chk) {
      chk.addEventListener("change", readPolicyOverrideFromInputs);
    });

    dom.btnResetPolicy.addEventListener("click", function () {
      if (!state.trace) return;
      state.policyOverride = extractPolicyFromTrace(state.trace);
      syncPolicyInputsFromState();
      recomputeAndRender();
      showToast("Policy reset to trace defaults");
    });

    dom.btnApplyRecommended.addEventListener("click", function () {
      if (!state.report || !state.report.recommendedPolicy) {
        showToast("No recommended policy changes available");
        return;
      }
      var rec = state.report.recommendedPolicy;
      state.policyOverride = {
        max_steps: safeNum(rec.max_steps, state.policyOverride.max_steps),
        max_step_tokens: safeNum(rec.max_step_tokens, state.policyOverride.max_step_tokens),
        max_total_cost_usd: safeNum(rec.max_total_cost_usd, state.policyOverride.max_total_cost_usd),
        max_consecutive_same_tool: safeNum(rec.max_consecutive_same_tool, state.policyOverride.max_consecutive_same_tool),
        allowed_tools: Array.isArray(rec.allowed_tools) ? rec.allowed_tools.slice() : state.policyOverride.allowed_tools,
        require_hitl_tools: Array.isArray(rec.require_hitl_tools) ? rec.require_hitl_tools.slice() : state.baseHitlTools.slice(),
        block_pii_in_tool_args: rec.block_pii_in_tool_args !== false
      };
      if (state.policyOverride.require_hitl_tools.length > 0) {
        state.baseHitlTools = state.policyOverride.require_hitl_tools.slice();
      }
      syncPolicyInputsFromState();
      recomputeAndRender();
      showToast("Applied hardened recommended policy");
    });

    // Copy buttons
    dom.btnCopyInput.addEventListener("click", function () {
      copyToClipboard(state._lastInputText || "{}", "Step Input JSON");
    });
    dom.btnCopyOutput.addEventListener("click", function () {
      copyToClipboard(state._lastOutputText || "{}", "Step Output JSON");
    });

    // File import + full-page drag & drop
    dom.btnImport.addEventListener("click", function () {
      dom.fileInput.value = "";
      dom.fileInput.click();
    });
    dom.fileInput.addEventListener("change", function () {
      if (dom.fileInput.files && dom.fileInput.files[0]) {
        handleImportedFile(dom.fileInput.files[0]);
      }
    });

    var dragDepth = 0;
    window.addEventListener("dragenter", function (ev) {
      ev.preventDefault();
      dragDepth += 1;
      dom.dropOverlay.classList.add("visible");
      dom.dropOverlay.setAttribute("aria-hidden", "false");
    });
    window.addEventListener("dragover", function (ev) {
      ev.preventDefault();
    });
    window.addEventListener("dragleave", function (ev) {
      ev.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        dom.dropOverlay.classList.remove("visible");
        dom.dropOverlay.setAttribute("aria-hidden", "true");
      }
    });
    window.addEventListener("drop", function (ev) {
      ev.preventDefault();
      dragDepth = 0;
      dom.dropOverlay.classList.remove("visible");
      dom.dropOverlay.setAttribute("aria-hidden", "true");
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]) {
        handleImportedFile(ev.dataTransfer.files[0]);
      }
    });

    // Exports
    dom.btnExportHtml.addEventListener("click", function () {
      var engine = window.TraceLensEngine;
      if (!engine || typeof engine.exportAuditHtml !== "function" || !state.trace || !state.report) {
        showToast("HTML export engine unavailable.", true);
        return;
      }
      var html = engine.exportAuditHtml(state.trace, state.report);
      var fname = "tracelens_audit_" + (state.trace.trace_id || "report") + ".html";
      downloadFile(fname, html, "text/html;charset=utf-8");
      showToast("Exported offline HTML audit report");
    });

    dom.btnExportPolicy.addEventListener("click", function () {
      var engine = window.TraceLensEngine;
      var policyObj = (state.report && state.report.recommendedPolicy) || state.policyOverride || {};
      var jsonStr = (engine && typeof engine.exportPolicyJson === "function")
        ? engine.exportPolicyJson(policyObj)
        : JSON.stringify(policyObj, null, 2);
      var fname = "tracelens_policy_" + ((state.trace && state.trace.trace_id) || "recommended") + ".json";
      downloadFile(fname, jsonStr, "application/json;charset=utf-8");
      showToast("Exported recommended policy JSON");
    });
  }

  function cacheDom() {
    [
      "dropOverlay", "fileInput", "btnImport", "btnExportPolicy", "btnExportHtml",
      "btnThemeToggle", "themeIconSun", "themeIconMoon", "sampleTabs",
      "metaCategory", "metaTitle", "metaSummary", "metaAgent", "metaTraceId", "metaStepsCount",
      "healthRingArc", "kpiHealthVal", "kpiHealthLabel", "kpiHealthSub",
      "kpiCostVal", "kpiCostSub", "kpiTokensVal", "kpiTokensSub",
      "kpiLatencyVal", "kpiLatencySub", "kpiAlertsVal", "kpiAlertsSub",
      "kpiSavingsCost", "kpiSavingsLatency",
      "btnReplayPlay", "iconPlay", "iconPause", "btnReplayPlayText",
      "btnReplayPrev", "btnReplayNext", "btnReplayEnd", "btnReplaySpeed",
      "replayStepCaption", "replaySlider", "replayElapsed", "replayCumTokens", "replayCumCost", "replaySparkline",
      "tabWaterfall", "tabDag", "viewWaterfall", "viewDag", "waterfallRuler", "waterfallList",
      "btnDagZoomOut", "btnDagZoomIn", "btnDagZoomReset", "dagZoomLabel", "dagCanvasWrap", "dagSvg",
      "inspectorStepId", "inspectorStatus", "inspectorBadges", "inspectorStepName", "inspectorParentLine",
      "inspTiming", "inspTokens", "inspCost", "inspShare", "inspFlagsCount", "inspFlagsList",
      "btnCopyInput", "btnCopyOutput", "inspInputJson", "inspOutputJson",
      "findingsCountBadge", "btnApplyRecommended", "findingsList",
      "modelSelect", "modelComparisonBars",
      "btnResetPolicy", "polMaxSteps", "valMaxSteps", "polMaxStepTokens", "valMaxStepTokens",
      "polMaxRetries", "valMaxRetries", "polMaxCost", "valMaxCost", "polBlockPii", "polRequireHitl",
      "toast"
    ].forEach(function (id) {
      dom[id] = $(id);
    });
  }

  function init() {
    cacheDom();

    var savedTheme = "dark";
    try {
      savedTheme = localStorage.getItem("tracelens_theme") || "dark";
    } catch (e) {
      savedTheme = "dark";
    }
    applyTheme(savedTheme);
    bindEvents();

    if (Array.isArray(window.TRACELENS_SAMPLES) && window.TRACELENS_SAMPLES.length > 0) {
      state.samples = window.TRACELENS_SAMPLES.slice();
      loadSampleByIndex(0);
    } else {
      dom.metaTitle.textContent = "Waiting for sample traces (data/sample_traces.js)";
      showToast("No built-in sample traces found. You can still import a TraceLens JSON file.", true);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
