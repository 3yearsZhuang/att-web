'use strict';

// ===== 应用主控制器：初始化、选题、侧栏 / 面板联动与对外桥接 =====
// 共享状态见 app-state.js，持久化见 app-store.js，渲染见 app-render.js，评测见 app-eval.js，布局与窗口见 app-layout.js。
// 统计 / 欢迎页见 stats.js，爬取与 AI 造数据见 crawl.js，设置页见 settings.js，公共工具见 core.js。

async function init() {
  // Load problems
  try {
    const resp = await fetch('problems.json');
    if (!resp.ok) throw new Error('无法读取内置题库');
    const problems = await resp.json();
    if (!Array.isArray(problems)) throw new Error('内置题库必须是数组');
    state.problems = problems;
    state.builtinTests = new Map(problems.map((p) => [p.id, (p.tests || []).map((test) => ({ ...test }))]));
  } catch (e) {
    console.warn('读取内置题库失败', e);
  }
  await refreshCachedBuiltinTests();
  try {
    mergeImportedProblems(JSON.parse(localStorage.getItem('att-imported-problems') || '[]'), false);
  } catch (e) {
    console.warn('读取本地题库失败', e);
  }
  applyCustomTests();

  // Load progress
  const saved = safeJsonParse(localStorage.getItem('att-progress'), {});
  state.progress = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  loadActivity();
  loadCountdowns();
  loadHeatmapMetric();

  // Load settings
  const desktopWsUrl = new URLSearchParams(window.location.search).get('ws');
  const wsUrl = desktopWsUrl || localStorage.getItem('att-ws-url') || 'ws://127.0.0.1:9876';
  document.getElementById('wsUrl').value = wsUrl;

  // Load LLM config
  setupLLMSettings();

  refreshProblemList();
  renderWelcome();
  refreshCrawlFolderSelect();
  renderCountdownUi();
  startCountdownTimer();
  connectWS();

  setupSidebarDrawer();
  setupTitlebarControls();
  // 搜索
  document.getElementById('searchInput').addEventListener('input', () => {
    renderProblemList();
  });
  document.getElementById('welcome').addEventListener('click', handleWelcomeClick);
  document.getElementById('mainBadges').addEventListener('click', (event) => {
    const badge = event.target?.closest?.('#badgeProblemFolder');
    if (!badge || !state.currentProblem) return;
    if (window.ATTLibrary?.openMoveDialog) window.ATTLibrary.openMoveDialog('problem', state.currentProblem.id);
    else showToast('资料库模块未加载', 'error');
  });
  document.getElementById('statsContent').addEventListener('click', (event) => {
    const countdownButton = event.target?.closest?.('[data-countdown-action]');
    if (countdownButton) {
      handleCountdownAction(countdownButton.dataset.countdownAction, countdownButton.dataset.countdownId);
      return;
    }
    const heatCell = event.target?.closest?.('[data-heat-date]');
    if (heatCell) {
      selectHeatCell(heatCell.dataset.heatDate);
      return;
    }
    const row = event.target?.closest?.('[data-stat-folder]');
    if (!row) return;
    document.querySelector('.tab[data-tab="problem"]')?.click();
    window.ATTLibrary?.focusFolder?.(row.dataset.statFolder || '');
  });
  document.getElementById('statsContent').addEventListener('change', (event) => {
    if (event.target?.id === 'heatmapMetric') setHeatmapMetric(event.target.value);
  });
  document.getElementById('btnCountdownSave')?.addEventListener('click', saveCountdownDialog);
  document.getElementById('btnCountdownCancel')?.addEventListener('click', closeCountdownDialog);
  document.getElementById('countdownDialogOverlay')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeCountdownDialog();
  });
  document.getElementById('countdownTitleInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveCountdownDialog();
    }
  });
  document.getElementById('countdownTargetInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveCountdownDialog();
    }
  });
  document.getElementById('sidebarCountdown')?.addEventListener('click', jumpToCountdownSection);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.getElementById('countdownDialogOverlay')?.classList.contains('show')) {
      closeCountdownDialog();
    }
  });
  document.getElementById('crawlTargetFolder')?.addEventListener('change', handleCrawlTargetChange);

  // Event listeners
  document.getElementById('btnRandom').onclick = pickRandomProblem;

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
      if (tab.dataset.tab === 'stats') renderStats();
    };
  });

  document.getElementById('langSelect').onchange = (e) => {
    flushCodeSave();
    state.currentLang = e.target.value;
    if (state.currentProblem) loadCode();
    window.KouhuMode?.onLanguageChanged?.(state.currentLang);
  };

  document.getElementById('btnJudge').onclick = judge;
  document.getElementById('btnRun').onclick = runCode;
  document.getElementById('btnCompile').onclick = compileCode;
  document.getElementById('btnClearResults').onclick = () => {
    state.visibleEvaluationId = null;
    state.results = [];
    renderResults();
  };

  // Code editor
  const codeInput = document.getElementById('codeInput');
  codeInput.oninput = () => {
    window.ATTCodeErrors?.handleInput?.();
    updateLineNumbers();
    window.ATTAutoComplete?.handleInput?.();
  };
  codeInput.onkeydown = (e) => {
    if (window.ATTAutoComplete?.handleKeyDown?.(e)) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = codeInput.selectionStart;
      const end = codeInput.selectionEnd;
      codeInput.value = codeInput.value.substring(0, start) + '    ' + codeInput.value.substring(end);
      codeInput.selectionStart = codeInput.selectionEnd = start + 4;
      window.ATTCodeErrors?.handleInput?.();
      updateLineNumbers();
      queueCodeSave();
      window.ATTAutoComplete?.close?.();
    }
  };

  // Settings
  setupCodeTemplates();
  document.getElementById('btnConnect').onclick = connectWS;

  // Panel tabs (样例/结果/提交)
  document.querySelectorAll('.panel-tab').forEach((t) => {
    t.onclick = () => {
      switchPanel(t.dataset.ptab);
      if (t.dataset.ptab === 'submissions') renderSubmissions();
    };
  });
  document.getElementById('btnAddTC').onclick = addTC;
  document.getElementById('samplesBody').addEventListener('input', onSampleEdit);
  document.getElementById('samplesBody').addEventListener('click', (e) => {
    const del = e.target?.closest?.('.tc-del');
    if (!del) return;
    const index = Number(del.dataset.index);
    if (Number.isInteger(index)) deleteTC(index);
  });
  document.getElementById('resultsBody').addEventListener('click', (e) => {
    const item = e.target?.closest?.('.diag-item');
    if (item) {
      const index = Number(item.dataset.diagIndex);
      if (Number.isInteger(index)) window.ATTCodeErrors?.jumpTo?.(index);
      return;
    }
    const head = e.target?.closest?.('.test-case-head');
    if (head) head.nextElementSibling?.classList.toggle('open');
  });
  document.getElementById('subsBody').addEventListener('click', (e) => {
    const head = e.target?.closest?.('.sub-head2');
    if (head) head.nextElementSibling?.classList.toggle('open');
  });
  document.getElementById('resultsBody').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const head = e.target?.closest?.('.test-case-head');
    if (!head) return;
    e.preventDefault();
    head.nextElementSibling?.classList.toggle('open');
  });
  document.getElementById('subsBody').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const head = e.target?.closest?.('.sub-head2');
    if (!head) return;
    e.preventDefault();
    head.nextElementSibling?.classList.toggle('open');
  });
  document.getElementById('wsUrl').onchange = (e) => {
    localStorage.setItem('att-ws-url', e.target.value);
    connectWS();
  };

  // Import
  const importArea = document.getElementById('importArea');
  const importFile = document.getElementById('importFile');
  importArea.onclick = () => importFile.click();
  importFile.onchange = handleImport;
  importArea.ondragover = (e) => {
    e.preventDefault();
    importArea.style.borderColor = 'var(--accent)';
  };
  importArea.ondragleave = () => {
    importArea.style.borderColor = '';
  };
  importArea.ondrop = (e) => {
    e.preventDefault();
    importArea.style.borderColor = '';
    if (e.dataTransfer.files[0]) {
      importFile.files = e.dataTransfer.files;
      handleImport();
    }
  };

  document.getElementById('btnExport').onclick = exportProgress;
  document.getElementById('btnReset').onclick = resetAllProgress;

  // Crawl buttons
  document.getElementById('btnCrawlCF').onclick = () => {
    const url = document.getElementById('cfUrl').value.trim();
    if (!url) {
      showToast('请输入 Codeforces 题目 URL', 'error');
      return;
    }
    requestCrawl({ type: 'crawl-cf', url });
  };
  document.getElementById('btnCrawlCFContest').onclick = () => {
    const contestId = document.getElementById('cfContest').value.trim();
    if (!contestId) {
      showToast('请输入比赛 ID', 'error');
      return;
    }
    requestCrawl({ type: 'crawl-cf', contestId });
  };
  document.getElementById('btnCrawlLG').onclick = () => {
    const pid = document.getElementById('lgPid').value.trim();
    if (!pid) {
      showToast('请输入洛谷题号', 'error');
      return;
    }
    requestCrawl({ type: 'crawl-lg', pid });
  };
  document.getElementById('btnCrawlLGPs').onclick = () => {
    const psId = document.getElementById('lgPsId').value.trim();
    if (!psId) {
      showToast('请输入题单 ID', 'error');
      return;
    }
    requestCrawl({ type: 'crawl-lg', psId });
  };
  const handleCrawlAction = (e) => {
    const button = e.target?.closest?.('[data-crawl-action]');
    if (!button) return;
    const action = button.dataset.crawlAction;
    if (action === 'add') addCrawledProblem();
    else if (action === 'add-batch') addCrawledBatch();
    else if (action === 'ai') aiGenerateForCrawled();
    else if (action === 'ai-batch') queueBatchAI();
    else if (action === 'ai-one') {
      const index = Number(button.dataset.index);
      if (Number.isInteger(index)) queueBatchAI([index]);
    } else if (action === 'open-existing') {
      const problem = state.problems.find((p) => p.id === Number(button.dataset.id));
      if (problem) {
        window.ATTLibrary?.revealProblem?.(problem.id);
        document.querySelector('.tab[data-tab="problem"]')?.click();
        selectProblem(problem);
      }
    }
  };
  document.getElementById('crawlActions').addEventListener('click', handleCrawlAction);
  document.getElementById('crawlResultBody').addEventListener('click', handleCrawlAction);
  document.getElementById('agentActions').addEventListener('click', handleCrawlAction);

  // 恢复上次选择的界面语言（需等页面文案渲染完成后执行）
  window.UILanguage?.init?.();
}

function refreshProblemList() {
  document.getElementById('problemCount').textContent = state.problems.length;
  renderProblemList();
  updateProgressRing();
}

function refreshProblemFolderBadge() {
  const el = document.getElementById('badgeProblemFolder');
  const problem = state.currentProblem;
  if (!el || !problem) return;
  const info = window.ATTLibrary?.getProblemFolder?.(problem.id);
  el.textContent = `📁 ${info?.path || '未分类'}`;
}

function pickRandomProblem() {
  if (!state.problems.length) {
    showToast('题库为空，可先在「爬取」页导入题目', 'error');
    return;
  }
  const base = state.problems;
  const isSolved = (p) => !!(state.progress[p.id] || {}).solved;
  const isAttempted = (p) => !!(state.progress[p.id] || {}).attempted;
  const notWritten = base.filter((p) => !isSolved(p) && !isAttempted(p));
  const unsolved = base.filter((p) => !isSolved(p));
  let pool, label;
  if (notWritten.length) {
    pool = notWritten;
    label = `还剩「没写过」${notWritten.length} 题`;
  } else if (unsolved.length) {
    pool = unsolved;
    label = `「没写过」的已抽完，退抽未AC共 ${unsolved.length} 题`;
  } else {
    showToast('🎉 所有题目都已通过，没有可抽的题了', 'success');
    return;
  }
  const p = pool[Math.floor(Math.random() * pool.length)];
  // 清空搜索，确保抽中的题在列表中可见并可点击
  document.getElementById('searchInput').value = '';
  window.ATTLibrary?.revealProblem?.(p.id);
  renderProblemList();
  selectProblem(p);
  const el = document.querySelector(`.problem-item[data-id="${p.id}"]`);
  if (el) {
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 2400);
  }
  showToast(`🎲 随机选中 ${String(p.id).padStart(3, '0')}. ${p.title}（${label}）`, 'success');
}

function isReaderActive() {
  const reader = document.getElementById('readerView');
  const video = document.getElementById('videoView');
  return Boolean((reader && !reader.hidden) || (video && !video.hidden));
}

function showWelcomeView() {
  flushCodeSave();
  window.ATTEbookReader?.hide?.();
  window.ATTVideoPlayer?.hide?.();
  state.currentProblem = null;
  state.visibleEvaluationId = null;
  const welcome = document.getElementById('welcome');
  const problemTab = document.getElementById('problemTab');
  const kouhu = document.getElementById('kouhuWorkspace');
  const readerView = document.getElementById('readerView');
  const videoView = document.getElementById('videoView');
  if (problemTab) problemTab.style.display = 'none';
  if (kouhu) kouhu.hidden = true;
  if (readerView) readerView.hidden = true;
  if (videoView) videoView.hidden = true;
  if (welcome) welcome.style.display = '';
  document.querySelector('.tab[data-tab="problem"]')?.click();
  document.getElementById('mainTitle').textContent = '选择题目开始训练';
  document.getElementById('mainBadges').innerHTML = '';
  renderWelcome();
  renderProblemList();
}

function selectProblem(problem) {
  flushCodeSave();
  window.ATTEbookReader?.hide?.();
  window.ATTVideoPlayer?.hide?.();
  state.currentProblem = problem;
  state.visibleEvaluationId = null;
  state.results = [];

  document.getElementById('welcome').style.display = 'none';
  document.getElementById('readerView').hidden = true;
  const videoView = document.getElementById('videoView');
  if (videoView) videoView.hidden = true;
  document.getElementById('problemTab').style.display = 'flex';

  document.getElementById('mainTitle').textContent = `${String(problem.id).padStart(3, '0')}. ${problem.title}`;

  const badges = document.getElementById('mainBadges');
  const diffMap = { easy: '简单', medium: '中等', hard: '困难' };
  const diffClass = Object.hasOwn(diffMap, problem.difficulty) ? problem.difficulty : 'medium';
  const tags = Array.isArray(problem.tags) ? problem.tags : [];
  badges.innerHTML = html`<span class="badge ${diffClass}">${diffMap[diffClass]}</span
    >${tags.map((t) => html`<span class="badge tag">${t}</span>`)}${problemFolderBadgeHtml(problem)}`;

  if (window.TranslateMode?.onProblemChanged) {
    window.TranslateMode.onProblemChanged(problem);
  } else {
    renderPlainProblemDescription(problem);
  }

  loadCode();
  renderResults();
  ensureJudgeTests(problem); // 先固化隐藏集，再做任何样例编辑，防止隐藏集被样例污染
  renderSamples();
  renderSubmissions();
  switchPanel('samples');
  renderProblemList();
  window.KouhuMode?.onProblemChanged?.(problem);
}

function loadCode() {
  if (!state.currentProblem) return;
  const prog = state.progress[state.currentProblem.id];
  const codeInput = document.getElementById('codeInput');
  codeInput.value = prog?.code?.[state.currentLang] ?? getCodeTemplate(state.currentLang);
  clearCodeDiagnostics();
  updateLineNumbers();
}

function switchPanel(name) {
  document.querySelectorAll('.panel-tab').forEach((t) => t.classList.toggle('active', t.dataset.ptab === name));
  document.querySelectorAll('.panel-content').forEach((c) => c.classList.toggle('active', c.id === 'ptab-' + name));
  if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
}

function addTC() {
  const p = state.currentProblem;
  if (!p) return;
  if (!p.tests) p.tests = [];
  p.tests.push({ input: '', output: '', _custom: true });
  persistCustomTests();
  renderSamples();
  showToast('已新增用例，可直接编辑', 'success');
}

function deleteTC(i) {
  const p = state.currentProblem;
  if (!p || !p.tests) return;
  if (!confirm(`确定删除用例 ${i + 1}？`)) return;
  p.tests.splice(i, 1);
  persistCustomTests();
  renderSamples();
}

function onSampleEdit(e) {
  const m = (e.target.id || '').match(/^tc-(in|out)-(\d+)$/);
  if (!m) return;
  const idx = parseInt(m[2], 10);
  const field = m[1] === 'in' ? 'input' : 'output';
  const p = state.currentProblem;
  if (!p || !p.tests || !p.tests[idx]) return;
  p.tests[idx][field] = e.target.value;
  persistCustomTests();
  clearTimeout(window._tcToastTimer);
  window._tcToastTimer = setTimeout(() => showToast('用例修改已保存', 'success'), 800);
}

// Auto-save code on input and before the page closes.
document.getElementById('codeInput').addEventListener('input', queueCodeSave);
window.addEventListener('pagehide', flushCodeSave);

window.ATT = Object.freeze({
  getCurrentProblem: () => state.currentProblem,
  getCurrentLanguage: () => state.currentLang,
  getCurrentCode: () => document.getElementById('codeInput').value,
  getProblems: () => state.problems,
  getProgress: () => state.progress,
  selectProblem,
  showWelcomeView,
  refreshProblemFolderBadge,
  refreshCrawlFolderSelect,
  refreshWelcome: renderWelcome,
  getLLMConfig: (saved) => getLLMConfig(saved === true),
  validateLLMConfig,
  closeSidebar,
  sendMessage: sendWS,
  nextMessageId: () => ++msgId,
  showToast,
  setCode(code) {
    const input = document.getElementById('codeInput');
    input.value = String(code ?? '');
    clearCodeDiagnostics();
    updateLineNumbers();
    queueCodeSave();
  },
  setLanguage(language) {
    if (!Object.hasOwn(TEMPLATES, language) || language === state.currentLang) return;
    flushCodeSave();
    state.currentLang = language;
    document.getElementById('langSelect').value = language;
    if (state.currentProblem) loadCode();
  },
});

// Start
init();
