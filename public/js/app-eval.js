'use strict';

// ===== 评测层：WebSocket 连接、提交 / 运行 / 编译、判题结果处理与判定 =====

let wsRetryTimer = null;

function setWSStatus(cls, text) {
  const pill = document.getElementById('statusDot');
  pill.className = 'status-pill ' + cls;
  document.getElementById('statusText').textContent = text;
  document.getElementById('wsStatus').textContent = text;
  document.getElementById('wsStatus').style.color = cls === 'online' ? 'var(--green)' : 'var(--red)';
}

function connectWS() {
  const url = document.getElementById('wsUrl').value;
  const oldSocket = state.ws;
  state.ws = null;
  state.wsConnected = false;
  state.pendingEvaluations.clear();
  state.visibleEvaluationId = null;
  clearAIRequests();
  if (oldSocket) oldSocket.close();

  try {
    const socket = new WebSocket(url);
    state.ws = socket;
    socket.onopen = () => {
      if (state.ws !== socket) return;
      state.wsConnected = true;
      if (wsRetryTimer) {
        clearInterval(wsRetryTimer);
        wsRetryTimer = null;
      }
      setWSStatus('online', '已连接');
      document.getElementById('wsHint').style.display = 'none';
      showToast('评测服务已连接', 'success');
      if (localStorage.getItem(llmFields.apiKey.storage) !== null) syncLLMConfig(getLLMConfig(true));
    };
    socket.onclose = () => {
      if (state.ws !== socket) return;
      state.wsConnected = false;
      state.pendingEvaluations.clear();
      state.visibleEvaluationId = null;
      clearAIRequests();
      window.KouhuMode?.onDisconnected?.();
      window.TranslateMode?.onDisconnected?.();
      window.UILanguage?.onDisconnected?.();
      setWSStatus('offline', '未连接');
      document.getElementById('wsHint').style.display = 'inline';
      // 自动重试
      if (!wsRetryTimer) {
        wsRetryTimer = setInterval(() => {
          if (!state.wsConnected) connectWS();
        }, 3000);
      }
    };
    socket.onerror = () => {
      if (state.ws !== socket) return;
      state.wsConnected = false;
      setWSStatus('offline', '连接失败');
      document.getElementById('wsHint').style.display = 'inline';
    };
    socket.onmessage = (event) => {
      if (state.ws !== socket) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (e) {
        console.warn('收到无法解析的评测服务消息', e);
        return;
      }
      handleWSMessage(msg);
    };
  } catch (e) {
    setWSStatus('offline', '地址无效');
    document.getElementById('wsHint').style.display = 'inline';
  }
}

function sendWS(msg) {
  if (state.ws?.readyState !== WebSocket.OPEN) {
    showToast('评测服务未连接，请先在设置中连接', 'error');
    return false;
  }
  try {
    state.ws.send(JSON.stringify(msg));
    return true;
  } catch (e) {
    showToast('无法发送评测请求，请重连后重试', 'error');
    return false;
  }
}

function sendEvaluation(message, request) {
  if (!sendWS(message)) return false;
  state.pendingEvaluations.set(message.id, request);
  state.visibleEvaluationId = message.id;
  return true;
}

function handleWSMessage(msg) {
  window.KouhuMode?.handleMessage?.(msg);
  window.TranslateMode?.handleMessage?.(msg);
  window.UILanguage?.handleMessage?.(msg);
  if (msg.type === 'crawl-progress') {
    const requestId = msg.requestId ?? msg.id;
    if (state.crawlRequestId === null || (requestId != null && requestId !== state.crawlRequestId)) return;
    document.getElementById('crawlProgress').style.display = 'flex';
    document.getElementById('crawlProgressText').textContent = msg.message || '处理中...';
  } else if (msg.type === 'crawl-result') {
    if (state.crawlRequestId === null || msg.requestId !== state.crawlRequestId) return;
    state.crawlRequestId = null;
    document.getElementById('crawlProgress').style.display = 'none';
    if (msg.error) showToast(msg.error, 'error');
    else displayCrawlResult(msg);
  } else if (msg.type === 'agent-result' || msg.type === 'agent-progress') {
    handleAIMessage(msg);
  } else if (msg.type === 'judge-result' || msg.type === 'run-batch-result') {
    const request = state.pendingEvaluations.get(msg.id);
    if (request?.resultType !== msg.type) return;
    state.pendingEvaluations.delete(msg.id);
    const visible = state.currentProblem?.id === request.problemId && state.visibleEvaluationId === msg.id;
    if (msg.type === 'judge-result') handleJudgeResult(msg, request, visible);
    else if (visible) handleSampleRunResult(msg, request.tests);
  } else if (msg.type === 'run-result') {
    // 兼容单个 run（旧路径/调试）
    showToast(
      msg.error ? '运行失败:' + msg.error.substring(0, 80) : `运行完成 exit=${msg.code} ${msg.time}ms`,
      msg.error || msg.code !== 0 ? 'error' : 'success',
    );
  } else if (msg.type === 'compile-result') {
    if (msg.error) {
      state.results = [{ error: msg.error, stage: 'compile' }];
      state.resultsRunMode = false;
      state.visibleEvaluationId = null;
      renderResults();
      switchPanel('results');
      const count = state.codeDiagnostics.length;
      showToast(count ? `编译失败：${count} 个错误` : '编译失败: ' + msg.error.substring(0, 100), 'error');
    } else {
      if (!state.results.length || state.results[0]?.error) {
        state.results = [];
        renderResults();
      } else {
        clearCodeDiagnostics();
      }
      showToast('编译成功', 'success');
    }
  } else if (msg.type === 'llm-test-result') {
    handleLLMResponse(msg, 'llm-test');
  } else if (msg.type === 'llm-models-result') {
    handleLLMResponse(msg, 'llm-list-models');
  } else if (msg.type === 'llm-config-set') {
    handleLLMResponse(msg, 'set-llm-config');
  } else if (msg.type === 'error' && msg.id != null && msg.id === state.crawlRequestId) {
    state.crawlRequestId = null;
    document.getElementById('crawlProgress').style.display = 'none';
    showToast(msg.message || '抓取题目失败', 'error');
  }
}

function showEvaluationResults(results, runMode) {
  state.results = results;
  state.resultsRunMode = runMode;
  renderResults();
  switchPanel('results');
}

function handleJudgeResult(msg, request, visible) {
  const results = msg.results || [];
  const verdict = msg.error ? 'CE' : computeVerdict(results);
  const passed = results.filter((r) => r.pass).length;
  const total = results.length || request.hiddenCount;
  const maxTime = results.reduce((max, r) => Math.max(max, r.time || 0), 0);
  const failures = results.flatMap((r, index) => (r.pass ? [] : [`#${index + 1}(${testVerdict(r)})`]));

  let newlySolved = false;
  if (!msg.error) {
    const progress = (state.progress[request.problemId] ||= {});
    progress.attempted = true;
    if (verdict === 'AC' && !progress.solved) newlySolved = true;
    if (verdict === 'AC') progress.solved = true;
    localStorage.setItem('att-progress', JSON.stringify(state.progress));
    renderProblemList();
    updateProgressRing();
  }
  addSubmission({
    problemId: request.problemId,
    requestId: msg.id,
    at: request.at,
    timeStr: new Date(request.at).toLocaleString('zh-CN', { hour12: false }),
    lang: request.lang,
    code: request.code,
    verdict,
    passed,
    total,
    maxTime,
    detail: failures.join('　'),
  });
  recordActivity({ problemId: request.problemId, newlySolved, at: request.at });
  window.KouhuMode?.recordJudgeResult?.(request.kouhuChallenge, {
    verdict,
    passed,
    total,
    maxTime,
    error: msg.error || null,
    at: request.at,
  });

  if (!visible) return;
  showEvaluationResults(msg.error ? [{ error: msg.error, stage: msg.stage }] : results, false);
  const verdictNames = { AC: '通过', WA: '答案错误', TLE: '超时', CE: '编译错误', RE: '运行时错误' };
  showToast(`${verdictNames[verdict]} · ${passed}/${total}（隐藏集）`, verdict === 'AC' ? 'success' : 'error');
}

function handleSampleRunResult(msg, tests) {
  if (msg.error) {
    showEvaluationResults([{ error: msg.error, stage: 'compile' }], true);
    showToast('编译失败（运行中止）', 'error');
    return;
  }
  const results = tests.map((t, index) => {
    const r = (msg.results || []).find((result) => result.slotIndex === index) || {};
    const expected = t.output.replace(/\r\n/g, '\n').trim();
    const actual = (r.stdout || '').replace(/\r\n/g, '\n').trim();
    const pass = r.code === 0 && expected === actual && !r.timeOut;
    return { ...r, pass, code: r.code ?? -1, time: r.time || 0, expected, actual, tcInput: t.input };
  });
  showEvaluationResults(results, true);
  const passed = results.filter((r) => r.pass).length;
  showToast(`样例运行 ${passed}/${tests.length}`, passed === tests.length ? 'success' : 'error');
}

// ===== Actions =====
function judge() {
  if (!state.currentProblem || isReaderActive()) return;
  saveCode();
  const code = document.getElementById('codeInput').value;
  if (!code.trim()) {
    showToast('请先编写代码', 'error');
    return;
  }

  const hidden = ensureJudgeTests(state.currentProblem);
  if (!hidden.length) {
    showToast('隐藏测试集为空，无法判定', 'error');
    return;
  }

  const message = {
    type: 'judge',
    id: ++msgId,
    problem: { ...state.currentProblem, tests: hidden },
    language: state.currentLang,
    sourceCode: code,
  };
  const kouhuChallenge =
    window.KouhuMode?.getSubmissionContext?.(state.currentProblem.id, state.currentLang, code) || null;
  const request = {
    resultType: 'judge-result',
    problemId: state.currentProblem.id,
    lang: message.language,
    code,
    at: Date.now(),
    hiddenCount: hidden.length,
    kouhuChallenge,
  };
  if (!sendEvaluation(message, request)) return;
  showToast(`已提交，正在跑 ${hidden.length} 组隐藏测试…`);
}

function runCode() {
  if (!state.currentProblem || isReaderActive()) return;
  saveCode();
  const code = document.getElementById('codeInput').value;
  if (!code.trim()) {
    showToast('请先编写代码', 'error');
    return;
  }
  const tests = (state.currentProblem.tests || [])
    .map((t) => ({ input: t.input ?? '', output: t.output ?? '', generated: t._generated }))
    .filter((t) => t.generated || t.input.trim() !== '' || t.output.trim() !== '');
  if (!tests.length) {
    showToast('暂无可运行样例，请先在「样例」中点击「+ 新增」填写', 'error');
    switchPanel('samples');
    return;
  }

  const message = {
    type: 'run-batch',
    id: ++msgId,
    language: state.currentLang,
    sourceCode: code,
    inputs: tests.map((t) => t.input),
    timeLimitMs: state.currentProblem.time_limit,
    memoryLimitMb: state.currentProblem.memory_limit,
  };
  const request = { resultType: 'run-batch-result', problemId: state.currentProblem.id, tests };
  if (!sendEvaluation(message, request)) return;
  showToast(`正在运行 ${tests.length} 组样例…`);
}

function compileCode() {
  if (isReaderActive()) return;
  saveCode();
  const code = document.getElementById('codeInput').value;
  if (!code.trim()) {
    showToast('请先编写代码', 'error');
    return;
  }

  sendWS({
    type: 'compile',
    id: ++msgId,
    language: state.currentLang,
    sourceCode: code,
  });
}

function testVerdict(result) {
  if (result.pass) return 'AC';
  if (result.timeOut) return 'TLE';
  if (result.signal || (typeof result.code === 'number' && result.code !== 0)) return 'RE';
  return 'WA';
}

function computeVerdict(results) {
  const verdicts = results.map(testVerdict);
  if (verdicts.length && verdicts.every((v) => v === 'AC')) return 'AC';
  if (verdicts.includes('TLE')) return 'TLE';
  if (verdicts.includes('RE')) return 'RE';
  return 'WA';
}
