'use strict';

(() => {
  const STORAGE_KEY = 'att-kouhu-v1';
  const MAX_NARRATION_LENGTH = 12000;
  const SUPPORTED_LANGUAGES = new Set(['cpp', 'c', 'python', 'java']);

  const state = {
    visible: false,
    context: null,
    requestId: null,
    busy: false,
    result: null,
    saveTimer: null,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function currentBridge() {
    return window.ATT || null;
  }

  function contextKey(problemId, language) {
    return `${problemId}:${language}`;
  }

  function readVault() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{"version":1,"entries":{}}');
      if (!parsed || typeof parsed !== 'object') throw new Error();
      if (!parsed.entries || typeof parsed.entries !== 'object') parsed.entries = {};
      parsed.version = 1;
      return parsed;
    } catch {
      return { version: 1, entries: {} };
    }
  }

  function writeVault(vault) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(vault));
      return true;
    } catch (error) {
      currentBridge()?.showToast?.('口胡草稿保存失败，本地存储空间可能已满', 'error');
      console.warn('保存口胡数据失败', error);
      return false;
    }
  }

  function entryFor(problemId, language, create = false) {
    const vault = readVault();
    const key = contextKey(problemId, language);
    if (!vault.entries[key] && create) {
      vault.entries[key] = {
        narrative: '',
        result: null,
        applied: null,
        attempts: [],
        updatedAt: Date.now(),
      };
      writeVault(vault);
    }
    return { vault, key, entry: vault.entries[key] || null };
  }

  function saveCurrentDraft() {
    if (!state.context) return;
    const narration = $('kouhuNarration').value.slice(0, MAX_NARRATION_LENGTH);
    const { vault, key, entry } = entryFor(state.context.problemId, state.context.language, true);
    const target = entry || vault.entries[key];
    target.narrative = narration;
    target.updatedAt = Date.now();
    if (state.result) target.result = state.result;
    writeVault(vault);
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveCurrentDraft, 500);
  }

  const escapeHtml = window.ATTUtil.escapeHtml;

  function languageName(language) {
    return { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' }[language] || language;
  }

  function verdictName(verdict) {
    return { AC: '通过', WA: '答案错误', CE: '编译错误', TLE: '超时', RE: '运行时错误' }[verdict] || verdict;
  }

  function setStatus(message, tone = '') {
    const element = $('kouhuStatus');
    element.textContent = message;
    element.className = 'kouhu-status' + (tone ? ' ' + tone : '');
  }

  function setBusy(busy) {
    state.busy = busy;
    $('btnKouhuGenerate').disabled = busy;
    $('btnKouhuGenerate').textContent = busy ? '生成中…' : '按口述生成';
  }

  function setPreview(result) {
    state.result = result || null;
    const preview = $('kouhuCodePreview');
    const badge = $('kouhuAuditBadge');
    const auditBox = $('kouhuAuditBox');
    const applyButton = $('btnKouhuApply');
    const copyButton = $('btnKouhuCopy');
    preview.value = result?.code || '';
    copyButton.disabled = !result?.code;
    applyButton.disabled = !result?.code || result.applyable === false;

    if (!result) {
      badge.textContent = '尚未生成';
      badge.className = 'kouhu-chip';
      auditBox.hidden = true;
      auditBox.innerHTML = '';
      return;
    }

    const audit = result.audit || {};
    const violations = Array.isArray(audit.violations) ? audit.violations : [];
    if (result.applyable) {
      badge.textContent = '约束审查通过';
      badge.className = 'kouhu-chip ok';
      auditBox.hidden = true;
      auditBox.innerHTML = '';
      return;
    }

    badge.textContent = '约束审查未通过';
    badge.className = 'kouhu-chip bad';
    auditBox.hidden = false;
    auditBox.innerHTML = `
      <b>代码包含口述未支持的决定，已禁止应用。</b>
      ${
        violations.length
          ? `<ul>${violations
              .map(
                (item) => `
        <li>${escapeHtml(item.reason || item.kind || '未通过约束审查')}${item.evidence ? ` <code>${escapeHtml(item.evidence)}</code>` : ''}</li>
      `,
              )
              .join('')}</ul>`
          : ''
      }
    `;
  }

  function renderProblemBrief(problem) {
    const brief = $('kouhuProblemBrief');
    if (!problem) {
      brief.innerHTML = '<p>请先选择一道题。</p>';
      return;
    }
    const samples = Array.isArray(problem.tests) ? problem.tests.slice(0, 2) : [];
    const rich = (value, fallback) =>
      window.ATTRichText?.render
        ? window.ATTRichText.render(value || fallback)
        : escapeHtml(value || fallback).replace(/\n/g, '<br>');
    brief.innerHTML = `
      <h3>题目描述</h3>
      <div class="rich-text">${rich(problem.description, '无')}</div>
      <h3>输入格式</h3>
      <div class="rich-text">${rich(problem.input_format, '无')}</div>
      <h3>输出格式</h3>
      <div class="rich-text">${rich(problem.output_format, '无')}</div>
      <h3>数据范围</h3>
      <div class="rich-text">${rich(problem.constraints, '无')}</div>
      <h3>限制</h3>
      <p>${escapeHtml(problem.time_limit ?? 1000)} ms / ${escapeHtml(problem.memory_limit ?? 256)} MB</p>
      ${
        samples.length
          ? `<h3>可见样例</h3>${samples
              .map(
                (sample, index) => `
        <p><b>输入 ${index + 1}</b></p><pre>${escapeHtml(sample.input ?? '(空)')}</pre>
        <p><b>输出 ${index + 1}</b></p><pre>${escapeHtml(sample.output ?? '(空)')}</pre>
      `,
              )
              .join('')}`
          : ''
      }
    `;
  }

  function renderReport(entry) {
    const report = $('kouhuReport');
    const attempt = entry?.lastAttempt;
    if (!attempt) {
      report.hidden = true;
      report.innerHTML = '';
      return;
    }

    const applied = entry.lastReview || entry.applied || {};
    const omissions = Array.isArray(applied.omissions) ? applied.omissions : [];
    const ambiguities = Array.isArray(applied.ambiguities) ? applied.ambiguities : [];
    const pending = Array.isArray(applied.pendingDecisions) ? applied.pendingDecisions : [];
    const outcome =
      attempt.verdict === 'AC'
        ? '本次口述足以完成隐藏测试。'
        : '本次代码没有完全通过，下面只揭示题面涉及、但口述没有明确的部分。';

    report.hidden = false;
    report.innerHTML = `
      <h3>提交后复盘 · ${escapeHtml(verdictName(attempt.verdict))} · ${Number(attempt.passed) || 0}/${Number(attempt.total) || 0}</h3>
      <p>${escapeHtml(outcome)}</p>
      ${
        omissions.length
          ? `<b>口述中未说明的题面要求</b><ul>${omissions
              .map(
                (item) => `
        <li>${escapeHtml(item.topic || '未命名事项')}${item.problemReference ? `。题面依据：${escapeHtml(item.problemReference)}` : ''}</li>
      `,
              )
              .join('')}</ul>`
          : '<p>没有发现明确的题面遗漏项。</p>'
      }
      ${
        ambiguities.length
          ? `<b>仍存在歧义</b><ul>${ambiguities
              .map(
                (item) => `
        <li>${escapeHtml(item.topic || '未命名事项')}${item.reason ? `。${escapeHtml(item.reason)}` : ''}</li>
      `,
              )
              .join('')}</ul>`
          : ''
      }
      ${
        pending.length
          ? `<b>生成时未替你决定</b><ul>${pending
              .map(
                (item) => `
        <li>${escapeHtml(item.topic || '未命名事项')}${item.reason ? `。${escapeHtml(item.reason)}` : ''}</li>
      `,
              )
              .join('')}</ul>`
          : ''
      }
      <div class="kouhu-report-meta">本题口胡尝试 ${entry.attempts?.length || 1} 次 · ${attempt.maxTime || 0} ms${attempt.error ? ` · ${escapeHtml(attempt.error)}` : ''}</div>
    `;
  }

  function loadContext(problem, language, preserveVisibility = true) {
    const bridge = currentBridge();
    const resolvedProblem = problem || bridge?.getCurrentProblem?.() || null;
    const resolvedLanguage = language || bridge?.getCurrentLanguage?.() || 'cpp';
    if (!resolvedProblem) {
      state.context = null;
      $('kouhuProblemTitle').textContent = '请选择题目';
      renderProblemBrief(null);
      return;
    }

    state.context = {
      problemId: resolvedProblem.id,
      language: resolvedLanguage,
    };
    $('kouhuProblemTitle').textContent = `${String(resolvedProblem.id).padStart(3, '0')}. ${resolvedProblem.title}`;
    $('kouhuLanguageSelect').value = resolvedLanguage;
    renderProblemBrief(resolvedProblem);

    const { entry } = entryFor(resolvedProblem.id, resolvedLanguage, true);
    $('kouhuNarration').value = entry?.narrative || '';
    updateCharCount();
    setPreview(entry?.result || null);
    renderReport(entry);
    setStatus(entry?.lastAttempt ? '本题已有挑战记录，可继续口述重试' : '等待口述');

    if (preserveVisibility && state.visible) {
      $('problemTab').style.display = 'none';
      $('kouhuWorkspace').hidden = false;
      setTimeout(() => $('kouhuNarration').focus(), 0);
    }
  }

  function updateCharCount() {
    const length = $('kouhuNarration').value.length;
    $('kouhuCharCount').textContent = `${length} / ${MAX_NARRATION_LENGTH}`;
    $('kouhuCharCount').style.color = length > MAX_NARRATION_LENGTH * 0.9 ? 'var(--yellow)' : '';
  }

  function openMode() {
    const bridge = currentBridge();
    const problem = bridge?.getCurrentProblem?.();
    if (!problem) {
      bridge?.showToast?.('请先选择题库中的一道题', 'error');
      return;
    }
    state.visible = true;
    loadContext(problem, bridge.getCurrentLanguage());
  }

  function closeMode() {
    saveCurrentDraft();
    state.visible = false;
    $('kouhuWorkspace').hidden = true;
    $('problemTab').style.display = 'flex';
    setBusy(false);
  }

  function generateCode() {
    if (state.busy || !state.context) return;
    const bridge = currentBridge();
    const problem = bridge?.getCurrentProblem?.();
    if (!problem || problem.id !== state.context.problemId) {
      bridge?.showToast?.('当前题目已经变化，请重新进入口胡挑战', 'error');
      loadContext(problem, bridge?.getCurrentLanguage?.());
      return;
    }
    const narration = $('kouhuNarration').value.trim();
    if (!narration) {
      setStatus('请先说出完整解题思路', 'bad');
      $('kouhuNarration').focus();
      return;
    }

    const config = bridge.getLLMConfig();
    const useForm = config.apiKey || config.provider === 'custom';
    if (useForm) {
      const error = bridge.validateLLMConfig(config);
      if (error) {
        setStatus('AI 配置不完整 · ' + error, 'bad');
        return;
      }
    }

    const id = bridge.nextMessageId();
    const message = {
      type: 'kouhu-generate',
      id,
      problem: {
        ...problem,
        tests: (Array.isArray(problem.tests) ? problem.tests : []).slice(0, 2),
      },
      language: state.context.language,
      narration,
    };
    if (useForm) message.llmConfig = config;

    if (!bridge.sendMessage(message)) {
      setStatus('评测服务未连接，无法调用 AI', 'bad');
      return;
    }

    state.requestId = id;
    setBusy(true);
    setPreview(null);
    setStatus('AI 正在阅读口述并生成代码…', 'active');
    saveCurrentDraft();
  }

  function handleMessage(message) {
    if (!message || state.requestId == null) return;
    if (message.id !== state.requestId) return;
    if (message.type === 'kouhu-progress') {
      setStatus(message.message || '正在生成…', 'active');
      return;
    }
    if (message.type !== 'kouhu-result') return;

    state.requestId = null;
    setBusy(false);
    if (message.error) {
      state.result = null;
      setStatus('生成失败 · ' + message.error, 'bad');
      currentBridge()?.showToast?.(message.error, 'error');
      return;
    }

    const result = { ...message };
    delete result.type;
    delete result.id;
    setPreview(result);
    saveCurrentDraft();
    if (result.applyable) {
      setStatus(`已按口述生成 ${languageName(result.language)} 代码，等待应用`, 'ok');
    } else {
      setStatus('约束审查未通过，代码不能应用到编辑器', 'bad');
    }
  }

  async function copyPreview() {
    const code = $('kouhuCodePreview').value;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      currentBridge()?.showToast?.('代码已复制', 'success');
    } catch {
      const preview = $('kouhuCodePreview');
      preview.removeAttribute('readonly');
      preview.select();
      document.execCommand('copy');
      preview.setAttribute('readonly', 'readonly');
      currentBridge()?.showToast?.('代码已复制', 'success');
    }
  }

  function applyPreview() {
    if (!state.result?.applyable) return;
    const bridge = currentBridge();
    const problem = bridge?.getCurrentProblem?.();
    const language = bridge?.getCurrentLanguage?.();
    if (!problem || !state.context || problem.id !== state.context.problemId || language !== state.context.language) {
      bridge?.showToast?.('题目或语言已变化，请重新生成', 'error');
      return;
    }

    const warning =
      '\n\nAI 会自动补全读入、初始化、循环、输出等常规框架代码，但不会补齐口述中未说明的关键算法步骤。提交隐藏测试后，可在口胡挑战中查看遗漏复盘。';
    if (!confirm('应用后会把当前语言的代码替换为口胡生成结果。' + warning + '\n\n继续应用？')) return;

    bridge.setCode(state.result.code);
    const { vault, key, entry } = entryFor(state.context.problemId, state.context.language, true);
    const target = entry || vault.entries[key];
    target.applied = {
      code: state.result.code,
      language: state.result.language,
      at: Date.now(),
      steps: state.result.explicitSteps || [],
      omissions: state.result.omissions || [],
      ambiguities: state.result.ambiguities || [],
      pendingDecisions: state.result.pendingDecisions || [],
      audit: state.result.audit || {},
      skillVersion: state.result.skillVersion || '',
    };
    target.updatedAt = Date.now();
    writeVault(vault);
    closeMode();
    bridge.showToast('口胡代码已应用，提交后可在「口胡挑战」查看复盘', 'success');
  }

  function getSubmissionContext(problemId, language, code) {
    const { entry, key } = entryFor(problemId, language, false);
    if (!entry?.applied || entry.applied.code !== code) return null;
    return {
      key,
      problemId,
      language,
      at: entry.applied.at,
      omissions: entry.applied.omissions || [],
      ambiguities: entry.applied.ambiguities || [],
      pendingDecisions: entry.applied.pendingDecisions || [],
      steps: entry.applied.steps || [],
      audit: entry.applied.audit || {},
      skillVersion: entry.applied.skillVersion || '',
    };
  }

  function recordJudgeResult(context, result) {
    if (!context) return;
    const { vault, key, entry } = entryFor(context.problemId, context.language, false);
    if (!entry) return;
    entry.lastReview = {
      omissions: context.omissions || [],
      ambiguities: context.ambiguities || [],
      pendingDecisions: context.pendingDecisions || [],
      steps: context.steps || [],
      skillVersion: context.skillVersion || '',
      appliedAt: context.at,
    };
    entry.lastAttempt = {
      verdict: result.verdict,
      passed: result.passed,
      total: result.total,
      maxTime: result.maxTime,
      error: result.error,
      at: result.at,
    };
    if (!Array.isArray(entry.attempts)) entry.attempts = [];
    entry.attempts.unshift({ ...entry.lastAttempt });
    if (entry.attempts.length > 20) entry.attempts.length = 20;
    entry.updatedAt = Date.now();
    writeVault(vault);

    if (state.context && contextKey(state.context.problemId, state.context.language) === key) {
      renderReport(entry);
      setStatus(
        result.verdict === 'AC' ? '口胡挑战通过，复盘已更新' : '口胡挑战结束，复盘已更新',
        result.verdict === 'AC' ? 'ok' : 'bad',
      );
    }
  }

  function changeLanguage(language) {
    if (!SUPPORTED_LANGUAGES.has(language)) return;
    saveCurrentDraft();
    currentBridge()?.setLanguage?.(language);
    if (state.context) state.context.language = language;
    loadContext(currentBridge()?.getCurrentProblem?.(), language);
  }

  function onProblemChanged(problem) {
    if (!problem) return;
    if (state.visible) {
      saveCurrentDraft();
      loadContext(problem, currentBridge()?.getCurrentLanguage?.() || state.context?.language || 'cpp');
    } else if (!state.context) {
      state.context = { problemId: problem.id, language: currentBridge()?.getCurrentLanguage?.() || 'cpp' };
    }
  }

  function onLanguageChanged(language) {
    if (!state.visible) return;
    saveCurrentDraft();
    loadContext(currentBridge()?.getCurrentProblem?.(), language);
  }

  function onDisconnected() {
    if (!state.requestId) return;
    state.requestId = null;
    setBusy(false);
    setStatus('与评测服务的连接已断开，请重连后重试', 'bad');
  }

  function bindEvents() {
    $('btnKouhuMode').onclick = openMode;
    $('btnKouhuBack').onclick = closeMode;
    $('btnKouhuGenerate').onclick = generateCode;
    $('btnKouhuCopy').onclick = copyPreview;
    $('btnKouhuApply').onclick = applyPreview;
    $('kouhuLanguageSelect').onchange = (event) => changeLanguage(event.target.value);
    $('kouhuNarration').addEventListener('input', () => {
      updateCharCount();
      scheduleSave();
    });
    document.addEventListener(
      'keydown',
      (event) => {
        if (!state.visible) return;
        if (event.key === 'Escape' && !event.isComposing) {
          closeMode();
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          event.stopImmediatePropagation();
          generateCode();
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b' && !event.isComposing) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      true,
    );
    window.addEventListener('pagehide', saveCurrentDraft);
  }

  window.KouhuMode = Object.freeze({
    handleMessage,
    getSubmissionContext,
    recordJudgeResult,
    onProblemChanged,
    onLanguageChanged,
    onDisconnected,
  });

  bindEvents();
})();
