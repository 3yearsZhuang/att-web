// ===== 应用主控制器：状态、初始化、做题、评测、样例与结果 =====
// 统计/欢迎页见 stats.js，爬取与 AI 造数据见 crawl.js，设置页见 settings.js，公共工具见 core.js。

// ===== State =====
const state = {
  problems: [],
  builtinTests: new Map(),
  importedProblems: [],
  currentProblem: null,
  currentLang: 'cpp',
  results: [],
  resultsRunMode: false,
  codeDiagnostics: [],
  pendingEvaluations: new Map(),
  visibleEvaluationId: null,
  pendingAI: new Map(),
  llmRequests: {},
  llmStatusRequestId: null,
  crawlRequestId: null,
  ws: null,
  wsConnected: false,
  progress: {}, // {problemId: {solved: bool, attempted: bool, code: {}, time: timestamp}}
};

// 识别旧版内置用例的缓存，保留用户后来生成的判题用例。
const previousBuiltinTestHashes = {
  40: '5eb812fd57693081674dda36c3337e8e4da807a9d8f15650395c2aff511ce0c9',
  41: '24fcf752bc0d671d7f3b5011c8aa7cf48286bbeda818be36c3d7de890eab4b69',
  48: '3187c85c86c615b665b2423276a1e12d24594c07307096e6cc24fd4878b9cca0',
  58: '06594a5fdb368311b12760dce7a6b7869a2fb02b70cb52513fe5cdc18ed39fdc',
  96: '5f41972aaea74df05f6fe0e12fada35d183c5adde000636369830ca35f88e7cc',
  109: '9cab770e5ec374484d96918522496fb2f57dff345ab16d88ead30e685ab19a7d',
  112: '3af0794da2b9d77be4b6b3c1fc697c71516bf64e62e567aa1dd65592428ff53f',
  130: '82bd5659dff0ac3d059993f4a1ebc3bc9f02669a68126233e31722bdcabe9e72',
};

let codeSaveTimer = null;

// ===== 窄屏侧栏抽屉 + 宽屏折叠 =====
function isNarrowLayout() {
  return window.matchMedia('(max-width: 1024px)').matches;
}

function setSidebarOpen(open) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  const toggle = document.getElementById('btnSidebarToggle');
  if (!sidebar || !backdrop) return;
  const shouldOpen = Boolean(open) && isNarrowLayout();
  sidebar.classList.toggle('open', shouldOpen);
  backdrop.hidden = !shouldOpen;
  backdrop.classList.toggle('show', shouldOpen);
  toggle?.setAttribute('aria-expanded', String(shouldOpen || !sidebar.classList.contains('collapsed')));
}

function closeSidebar() {
  setSidebarOpen(false);
}

// 宽屏折叠/展开侧栏（窄屏则走抽屉）
function toggleSidebarCollapsed() {
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('btnSidebarToggle');
  if (!sidebar) return;
  if (isNarrowLayout()) {
    setSidebarOpen(!sidebar.classList.contains('open'));
    return;
  }
  const collapsed = sidebar.classList.toggle('collapsed');
  toggle?.classList.toggle('collapsed', collapsed);
  toggle?.setAttribute('aria-expanded', String(!collapsed));
  toggle?.setAttribute('aria-label', collapsed ? '展开资料库' : '收起资料库');
  toggle?.setAttribute('title', collapsed ? '展开资料库' : '收起资料库');
}

function setupSidebarDrawer() {
  const toggle = document.getElementById('btnSidebarToggle');
  const backdrop = document.getElementById('sidebarBackdrop');
  toggle?.addEventListener('click', toggleSidebarCollapsed);
  backdrop?.addEventListener('click', closeSidebar);
  window.addEventListener('resize', () => {
    if (!isNarrowLayout()) closeSidebar();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.getElementById('sidebar')?.classList.contains('open')) closeSidebar();
  });
}

// ===== 自定义标题栏（桌面端无边框窗口） =====
function setupTitlebarControls() {
  const desktop = window.attDesktop;
  const titlebar = document.getElementById('titlebar');
  if (!desktop || !desktop.windowControls) {
    // 网页版：隐藏自定义标题栏
    if (titlebar) titlebar.style.display = 'none';
    document.body.classList.remove('is-desktop');
    return;
  }
  document.body.classList.add('is-desktop');
  const maximizeBtn = document.getElementById('btnWinMax');

  function applyMaximizedState(maximized) {
    if (!maximizeBtn) return;
    maximizeBtn.classList.toggle('restore', Boolean(maximized));
    maximizeBtn.title = maximized ? '还原' : '最大化';
    maximizeBtn.setAttribute('aria-label', maximized ? '还原' : '最大化');
    if (maximized) {
      maximizeBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 11 11"><rect x="1.5" y="2.5" width="6" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M3.5 1.5 H8.5 A1 1 0 0 1 9.5 2.5 V7.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';
    } else {
      maximizeBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 11 11"><rect x="1.5" y="1.5" width="8" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';
    }
  }

  document.getElementById('btnWinMin')?.addEventListener('click', () => desktop.windowControls.minimize());
  document.getElementById('btnWinMax')?.addEventListener('click', async () => {
    const maximized = await desktop.windowControls.toggleMaximize();
    applyMaximizedState(maximized);
  });
  document.getElementById('btnWinClose')?.addEventListener('click', () => desktop.windowControls.close());

  desktop.windowControls.onState((state) => {
    if (typeof state.maximized === 'boolean') applyMaximizedState(state.maximized);
  });
  desktop.windowControls.isMaximized?.().then(applyMaximizedState).catch(() => {});
}

// ===== Init =====
async function init() {
  // Load problems
  try {
    const resp = await fetch('problems.json');
    if (!resp.ok) throw new Error('无法读取内置题库');
    const problems = await resp.json();
    if (!Array.isArray(problems)) throw new Error('内置题库必须是数组');
    state.problems = problems;
    state.builtinTests = new Map(problems.map(p => [p.id, (p.tests || []).map(test => ({ ...test }))]));
  } catch(e) {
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
  document.getElementById('searchInput').addEventListener('input', () => { renderProblemList(); });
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
    if (event.key === 'Enter') { event.preventDefault(); saveCountdownDialog(); }
  });
  document.getElementById('countdownTargetInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); saveCountdownDialog(); }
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
  
  document.querySelectorAll('.tab').forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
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
  document.querySelectorAll('.panel-tab').forEach(t => {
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
  importArea.ondragover = (e) => { e.preventDefault(); importArea.style.borderColor = 'var(--accent)'; };
  importArea.ondragleave = () => { importArea.style.borderColor = ''; };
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
    if (!url) { showToast('请输入 Codeforces 题目 URL', 'error'); return; }
    requestCrawl({ type: 'crawl-cf', url });
  };
  document.getElementById('btnCrawlCFContest').onclick = () => {
    const contestId = document.getElementById('cfContest').value.trim();
    if (!contestId) { showToast('请输入比赛 ID', 'error'); return; }
    requestCrawl({ type: 'crawl-cf', contestId });
  };
  document.getElementById('btnCrawlLG').onclick = () => {
    const pid = document.getElementById('lgPid').value.trim();
    if (!pid) { showToast('请输入洛谷题号', 'error'); return; }
    requestCrawl({ type: 'crawl-lg', pid });
  };
  document.getElementById('btnCrawlLGPs').onclick = () => {
    const psId = document.getElementById('lgPsId').value.trim();
    if (!psId) { showToast('请输入题单 ID', 'error'); return; }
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
      const problem = state.problems.find(p => p.id === Number(button.dataset.id));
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

// ===== Problem List =====
function refreshProblemList() {
  document.getElementById('problemCount').textContent = state.problems.length;
  renderProblemList();
  updateProgressRing();
}

function renderProblemList() {
  if (window.ATTLibrary?.render) {
    window.ATTLibrary.render();
    return;
  }
  const list = document.getElementById('problemList');
  const kw = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  let filtered = state.problems;
  if (kw) filtered = filtered.filter(p =>
    p.title.toLowerCase().includes(kw) ||
    (p.source || '').toLowerCase().includes(kw) ||
    (p.tags || []).some(t => String(t).toLowerCase().includes(kw))
  );
  
  list.innerHTML = filtered.map(p => {
    const prog = state.progress[p.id];
    const status = prog?.solved ? 'solved' : (prog?.attempted ? 'attempted' : '');
    const src = p.source === 'luogu' ? 'lg' : (p.source === 'codeforces' ? 'CF' : '');
    return `<div class="problem-item ${state.currentProblem?.id === p.id ? 'active' : ''}" data-id="${p.id}">
      <span class="pstatus ${status}"></span>
      <span class="pid">${String(p.id).padStart(3,'0')}</span>
      ${src ? `<span class="src-badge">${src}</span>` : ''}
      <span class="ptitle">${escapeHtml(p.title)}</span>
    </div>`;
  }).join('') || '<p style="color:var(--fg3);text-align:center;padding:24px 10px;font-size:12.5px">无匹配题目</p>';
  
  list.querySelectorAll('.problem-item').forEach(item => {
    item.onclick = () => {
      const id = parseInt(item.dataset.id);
      const problem = state.problems.find(p => p.id === id);
      if (problem) selectProblem(problem);
    };
  });
}

function updateProgressRing() {
  const total = state.problems.length || 1;
  const solved = state.problems.filter(p => state.progress[p.id]?.solved).length;
  const attempted = state.problems.filter(p => state.progress[p.id]?.attempted).length;
  const pct = Math.round(solved / total * 100);
  const C = 2 * Math.PI * 19;
  document.getElementById('ringFg').style.strokeDashoffset = String(C * (1 - solved / total));
  document.getElementById('ringVal').textContent = pct + '%';
  document.getElementById('ptSolved').textContent = solved;
  document.getElementById('ptAttempted').textContent = `已尝试 ${attempted} 题`;
  document.getElementById('ringFg').style.stroke = pct >= 60 ? 'var(--green)' : 'var(--accent)';
}


function problemFolderBadgeHtml(problem) {
  if (!problem || !window.ATTLibrary?.getProblemFolder) return '';
  const info = window.ATTLibrary.getProblemFolder(problem.id);
  return `<button type="button" class="badge folder-badge" id="badgeProblemFolder" title="所属文件夹，点击可移动到其他文件夹">📁 ${escapeHtml(info?.path || '未分类')}</button>`;
}

function refreshProblemFolderBadge() {
  const el = document.getElementById('badgeProblemFolder');
  const problem = state.currentProblem;
  if (!el || !problem) return;
  const info = window.ATTLibrary?.getProblemFolder?.(problem.id);
  el.textContent = `📁 ${info?.path || '未分类'}`;
}

// ===== 随机抽题（纯本地，无需评测服务）=====
// 优先抽「没写过」（未AC且未尝试）；若都写过，退而抽「未AC」；全都AC则提示
function pickRandomProblem() {
  if (!state.problems.length) { showToast('题库为空，可先在「爬取」页导入题目', 'error'); return; }
  const base = state.problems;
  const isSolved = p => !!(state.progress[p.id] || {}).solved;
  const isAttempted = p => !!(state.progress[p.id] || {}).attempted;
  const notWritten = base.filter(p => !isSolved(p) && !isAttempted(p));
  const unsolved = base.filter(p => !isSolved(p));
  let pool, label;
  if (notWritten.length) { pool = notWritten; label = `还剩「没写过」${notWritten.length} 题`; }
  else if (unsolved.length) { pool = unsolved; label = `「没写过」的已抽完，退抽未AC共 ${unsolved.length} 题`; }
  else { showToast('🎉 所有题目都已通过，没有可抽的题了', 'success'); return; }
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

// ===== Select Problem =====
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
  
  document.getElementById('mainTitle').textContent = `${String(problem.id).padStart(3,'0')}. ${problem.title}`;
  
  const badges = document.getElementById('mainBadges');
  const diffMap = { easy: '简单', medium: '中等', hard: '困难' };
  const tags = Array.isArray(problem.tags) ? problem.tags : [];
  badges.innerHTML = `<span class="badge ${problem.difficulty}">${diffMap[problem.difficulty] || '中等'}</span>` +
    tags.map(t => `<span class="badge tag">${escapeHtml(t)}</span>`).join('') +
    problemFolderBadgeHtml(problem);
  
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

// 题面富文本渲染（Markdown / LaTeX），模块不可用时退回纯文本
function renderRichText(value) {
  if (window.ATTRichText?.render) return window.ATTRichText.render(value);
  return escapeHtml(value).replace(/\n/g, '<br>');
}

// 题面翻译模块不可用时的降级渲染
function renderPlainProblemDescription(problem) {
  const desc = document.getElementById('problemDesc');
  const sourceLink = problemSourceLink(problem.source_url);
  desc.innerHTML = `
    <h2>${escapeHtml(problem.title)}</h2>
    ${sourceLink ? `<div class="problem-source">${sourceLink}</div>` : ''}
    <div class="section"><h3>题目描述</h3><div class="rich-text">${renderRichText(problem.description)}</div></div>
    <div class="section"><h3>输入格式</h3><div class="rich-text">${renderRichText(problem.input_format)}</div></div>
    <div class="section"><h3>输出格式</h3><div class="rich-text">${renderRichText(problem.output_format)}</div></div>
    <div class="section"><h3>数据范围</h3><div class="rich-text">${renderRichText(problem.constraints)}</div></div>
    <div class="section"><h3>时间/内存限制</h3><p>${escapeHtml(problem.time_limit ?? 1000)}ms / ${escapeHtml(problem.memory_limit ?? 256)}MB</p></div>
    <div class="section"><h3>测试用例</h3><p>共 ${(problem.tests || []).length} 组，可在右侧「样例」标签中编辑</p></div>
  `;
}

function loadCode() {
  if (!state.currentProblem) return;
  const prog = state.progress[state.currentProblem.id];
  const codeInput = document.getElementById('codeInput');
  codeInput.value = prog?.code?.[state.currentLang] ?? getCodeTemplate(state.currentLang);
  clearCodeDiagnostics();
  updateLineNumbers();
}

function queueCodeSave() {
  clearTimeout(codeSaveTimer);
  codeSaveTimer = setTimeout(saveCode, 1000);
}

function flushCodeSave() {
  if (codeSaveTimer !== null) saveCode();
}

function saveCode() {
  clearTimeout(codeSaveTimer);
  codeSaveTimer = null;
  if (!state.currentProblem) return;
  const id = state.currentProblem.id;
  if (!state.progress[id]) state.progress[id] = {};
  if (!state.progress[id].code) state.progress[id].code = {};
  state.progress[id].code[state.currentLang] = document.getElementById('codeInput').value;
  localStorage.setItem('att-progress', JSON.stringify(state.progress));
}

// ===== WebSocket =====
function setWSStatus(cls, text) {
  const pill = document.getElementById('statusDot');
  pill.className = 'status-pill ' + cls;
  document.getElementById('statusText').textContent = text;
  document.getElementById('wsStatus').textContent = text;
  document.getElementById('wsStatus').style.color = cls === 'online' ? 'var(--green)' : 'var(--red)';
}

let wsRetryTimer = null;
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
      if (wsRetryTimer) { clearInterval(wsRetryTimer); wsRetryTimer = null; }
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
  } catch(e) {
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

let msgId = 0;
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
    showToast(msg.error ? '运行失败:' + msg.error.substring(0, 80) : `运行完成 exit=${msg.code} ${msg.time}ms`, msg.error || msg.code !== 0 ? 'error' : 'success');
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
  const passed = results.filter(r => r.pass).length;
  const total = results.length || request.hiddenCount;
  const maxTime = results.reduce((max, r) => Math.max(max, r.time || 0), 0);
  const failures = results.flatMap((r, index) => r.pass ? [] : [`#${index + 1}(${testVerdict(r)})`]);

  let newlySolved = false;
  if (!msg.error) {
    const progress = state.progress[request.problemId] ||= {};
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
    verdict, passed, total, maxTime,
    detail: failures.join('　'),
  });
  recordActivity({ problemId: request.problemId, newlySolved, at: request.at });
  window.KouhuMode?.recordJudgeResult?.(request.kouhuChallenge, {
    verdict, passed, total, maxTime, error: msg.error || null, at: request.at,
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
    const r = (msg.results || []).find(result => result.slotIndex === index) || {};
    const expected = t.output.replace(/\r\n/g, '\n').trim();
    const actual = (r.stdout || '').replace(/\r\n/g, '\n').trim();
    const pass = r.code === 0 && expected === actual && !r.timeOut;
    return { ...r, pass, code: r.code ?? -1, time: r.time || 0, expected, actual, tcInput: t.input };
  });
  showEvaluationResults(results, true);
  const passed = results.filter(r => r.pass).length;
  showToast(`样例运行 ${passed}/${tests.length}`, passed === tests.length ? 'success' : 'error');
}

// ===== Actions =====
function judge() {
  if (!state.currentProblem || isReaderActive()) return;
  saveCode();
  const code = document.getElementById('codeInput').value;
  if (!code.trim()) { showToast('请先编写代码', 'error'); return; }
  
  const hidden = ensureJudgeTests(state.currentProblem);
  if (!hidden.length) { showToast('隐藏测试集为空，无法判定', 'error'); return; }
  
  const message = {
    type: 'judge',
    id: ++msgId,
    problem: { ...state.currentProblem, tests: hidden },
    language: state.currentLang,
    sourceCode: code,
  };
  const kouhuChallenge = window.KouhuMode?.getSubmissionContext?.(
    state.currentProblem.id,
    state.currentLang,
    code,
  ) || null;
  const request = {
    resultType: 'judge-result', problemId: state.currentProblem.id, lang: message.language,
    code, at: Date.now(), hiddenCount: hidden.length, kouhuChallenge,
  };
  if (!sendEvaluation(message, request)) return;
  showToast(`已提交，正在跑 ${hidden.length} 组隐藏测试…`);
}

function runCode() {
  if (!state.currentProblem || isReaderActive()) return;
  saveCode();
  const code = document.getElementById('codeInput').value;
  if (!code.trim()) { showToast('请先编写代码', 'error'); return; }
  const tests = (state.currentProblem.tests || [])
    .map(t => ({ input: t.input ?? '', output: t.output ?? '', generated: t._generated }))
    .filter(t => t.generated || t.input.trim() !== '' || t.output.trim() !== '');
  if (!tests.length) { showToast('暂无可运行样例，请先在「样例」中点击「+ 新增」填写', 'error'); switchPanel('samples'); return; }

  const message = {
    type: 'run-batch',
    id: ++msgId,
    language: state.currentLang,
    sourceCode: code,
    inputs: tests.map(t => t.input),
  };
  const request = { resultType: 'run-batch-result', problemId: state.currentProblem.id, tests };
  if (!sendEvaluation(message, request)) return;
  showToast(`正在运行 ${tests.length} 组样例…`);
}

function compileCode() {
  if (isReaderActive()) return;
  saveCode();
  const code = document.getElementById('codeInput').value;
  if (!code.trim()) { showToast('请先编写代码', 'error'); return; }
  
  sendWS({
    type: 'compile',
    id: ++msgId,
    language: state.currentLang,
    sourceCode: code,
  });
}

// ===== Render Results =====
function parseErrorDiagnostics(raw, stage) {
  try {
    const diagnostics = window.ATTDiagnostics?.parseError?.(raw, { language: state.currentLang, stage });
    return Array.isArray(diagnostics) ? diagnostics : [];
  } catch (e) {
    console.warn('解析报错信息失败', e);
    return [];
  }
}

function applyCodeDiagnostics(diagnostics) {
  state.codeDiagnostics = diagnostics;
  if (diagnostics.length) window.ATTCodeErrors?.setDiagnostics?.(diagnostics);
  else window.ATTCodeErrors?.clear?.();
}

function clearCodeDiagnostics() {
  state.codeDiagnostics = [];
  window.ATTCodeErrors?.clear?.();
}

function diagnosticLocationText(diag) {
  if (!Number.isInteger(diag.line)) return diag.stage === 'runtime' ? '运行时错误' : '编译错误';
  return diag.column ? `第 ${diag.line} 行，第 ${diag.column} 列` : `第 ${diag.line} 行`;
}

function renderDiagnosticList(diagnostics) {
  return `<div class="diag-list">${diagnostics.map((diag, index) => {
    const runtime = diag.stage === 'runtime';
    return `<button type="button" class="diag-item${runtime ? ' runtime' : ''}" data-diag-index="${index}" title="点击跳转到代码中的位置">
      <span class="diag-icon">!</span>
      <span class="diag-content">
        <span class="diag-loc">${escapeHtml(diagnosticLocationText(diag))}</span>
        <span class="diag-msg">${escapeHtml(diag.message)}</span>
      </span>
      <span class="diag-jump">定位 ↗</span>
    </button>`;
  }).join('')}</div>`;
}

function renderRawErrorLines(err) {
  return String(err).split('\n').map((line) => {
    const isError = /error:|Error:|错误|undefined reference|ld returned/.test(line);
    const fileMatch = line.match(/^([^\s(]+\.(?:cpp|c|h|hpp|java|py)):(\d+):/);
    const filePart = fileMatch ? `<span class="err-file">${escapeHtml(fileMatch[1])}</span>:${fileMatch[2]}:` : '';
    const contentPart = fileMatch ? escapeHtml(line.substring(fileMatch[0].length)) : escapeHtml(line);
    return `<div class="${isError ? 'err-line' : ''}">${filePart}${contentPart}</div>`;
  }).join('');
}

function renderCompileErrorPanel(err, stage, diagnostics) {
  const runtime = stage === 'runtime';
  const title = runtime ? '运行出错' : '编译失败';
  const stageLabel = runtime ? '运行阶段' : '编译阶段';
  const count = diagnostics.length;
  const detail = count
    ? `${renderDiagnosticList(diagnostics)}<details class="compile-raw"><summary>原始报错信息</summary><pre>${escapeHtml(err)}</pre></details>`
    : `<pre>${renderRawErrorLines(err)}</pre>`;
  const note = count
    ? '点击错误项可跳转到代码对应行；编辑器中的红色波浪线和行号标红表示出错位置。'
    : '提示：请检查代码语法、缺少的头文件、变量声明等问题。常见原因：缺少 #include、变量未声明、括号不匹配等。';
  return `<div class="compile-error-panel${runtime ? ' runtime' : ''}">
    <div class="compile-error-header">
      <span class="err-icon">!</span>
      <span class="err-title">${title}</span>
      ${count ? `<span class="err-count">${count} 个错误</span>` : ''}
      <span class="err-stage">${stageLabel}</span>
    </div>
    <div class="compile-error-body">
      ${detail}
      <div class="err-note">${note}</div>
    </div>
  </div>`;
}

function collectRuntimeDiagnostics(results) {
  const found = [];
  const seen = new Set();
  for (const result of results || []) {
    if (!result || result.pass || typeof result.stderr !== 'string' || !result.stderr.trim()) continue;
    for (const diag of parseErrorDiagnostics(result.stderr, 'runtime')) {
      const key = `${diag.line ?? ''}:${diag.column ?? ''}:${diag.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(diag);
      if (found.length >= 20) return found;
    }
  }
  return found;
}

function renderRuntimeErrorBanner(diagnostics) {
  return `<div class="compile-error-panel runtime">
    <div class="compile-error-header">
      <span class="err-icon">!</span>
      <span class="err-title">运行时错误</span>
      <span class="err-count">${diagnostics.length} 处</span>
      <span class="err-stage">程序运行阶段</span>
    </div>
    <div class="compile-error-body">
      ${renderDiagnosticList(diagnostics)}
      <div class="err-note">点击错误项可跳转到代码对应行；橙色波浪线标出运行出错位置。</div>
    </div>
  </div>`;
}

function renderResults() {
  const body = document.getElementById('resultsBody');
  const passRate = document.getElementById('passRate');
  
  if (!state.results.length) {
    body.innerHTML = '<p style="color:var(--fg3);text-align:center;padding:20px">提交后此处显示用例结果</p>';
    passRate.textContent = '- / -';
    passRate.className = 'pass-rate';
    clearCodeDiagnostics();
    return;
  }
  
  if (state.results[0]?.error) {
    const err = state.results[0].error;
    const stage = state.results[0].stage === 'runtime' ? 'runtime' : 'compile';
    const diagnostics = parseErrorDiagnostics(err, stage);
    applyCodeDiagnostics(diagnostics);
    body.innerHTML = renderCompileErrorPanel(err, stage, diagnostics);
    passRate.textContent = stage === 'runtime' ? '运行出错' : '编译失败';
    passRate.className = 'pass-rate none-pass';
    return;
  }
  
  const passed = state.results.filter(r => r.pass).length;
  const total = state.results.length;
  passRate.textContent = `${passed} / ${total}`;
  passRate.className = 'pass-rate ' + (passed === total ? 'all-pass' : (passed === 0 ? 'none-pass' : ''));

  const runtimeDiagnostics = collectRuntimeDiagnostics(state.results);
  applyCodeDiagnostics(runtimeDiagnostics);
  
  body.innerHTML = (runtimeDiagnostics.length ? renderRuntimeErrorBanner(runtimeDiagnostics) : '') + state.results.map((r, i) => {
    const cls = r.pass ? 'pass' : 'fail';
    const statusText = r.pass ? '通过' : '失败';
    const isRun = state.resultsRunMode === true;
    const expectedBlock = isRun
      ? `<div class="label">期望输出（样例）</div><pre>${escapeHtml(r.expected || '(空)')}</pre>`
      : (r.pass ? '' : `<div class="label">期望输出 <span style="color:var(--yellow)">（隐藏测试集，不可见）</span></div><pre style="color:var(--fg3);font-style:italic">使用隐藏测试集判定，期望输出不展示</pre>`);
    const inputBlock = isRun
      ? `<div class="label">输入（样例 ${i + 1}）</div><pre>${escapeHtml(r.tcInput || '(空)')}</pre>`
      : '';
    return `<div class="test-case ${cls}">
      <div class="test-case-head" role="button" tabindex="0">
        <span class="tc-id">${isRun ? '样例' : '用例'} ${i + 1}</span>
        <span class="tc-status ${cls}">${statusText}</span>
        <span class="tc-time">${r.timeOut ? '超时' : r.time + 'ms'}</span>
      </div>
      <div class="test-case-body">
        ${inputBlock}
        ${r.code !== 0 ? `<div class="label">退出码: ${r.code}${r.signal ? ' (信号: ' + r.signal + ')' : ''}</div>` : ''}
        ${r.stderr ? `<div class="label">标准错误</div><pre style="color:var(--red)">${escapeHtml(r.stderr)}</pre>` : ''}
        <div class="label">程序输出</div>
        <pre>${escapeHtml(r.actual || '(空)')}</pre>
        ${expectedBlock}
      </div>
    </div>`;
  }).join('');
  if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
}

// ===== 隐藏测试集（提交判定专用，与样例解耦） =====
async function refreshCachedBuiltinTests() {
  const key = 'att-judge-tests';
  const saved = localStorage.getItem(key);
  if (!saved || !globalThis.crypto?.subtle) return;
  try {
    const testsById = JSON.parse(saved);
    let changed = false;
    for (const problem of state.problems) {
      const previous = previousBuiltinTestHashes[problem.id];
      if (!previous || !Array.isArray(testsById[problem.id])) continue;
      const bytes = new TextEncoder().encode(JSON.stringify(testsById[problem.id]));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      if (hash === previous) {
        testsById[problem.id] = problem.tests;
        changed = true;
      }
    }
    if (changed && localStorage.getItem(key) === saved) localStorage.setItem(key, JSON.stringify(testsById));
  } catch (e) {
    console.warn('更新内置判题缓存失败', e);
  }
}

function loadJudgeTestMap() {
  const parsed = safeJsonParse(localStorage.getItem('att-judge-tests'), {});
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function ensureJudgeTests(p) {
  const map = loadJudgeTestMap();
  if (!Array.isArray(map[p.id])) {
    const original = state.importedProblems.find(problem => problem.id === p.id) || p;
    map[p.id] = (original.tests || []).map(t => ({ input: t.input, output: t.output }));
    try { localStorage.setItem('att-judge-tests', JSON.stringify(map)); } catch (e) { console.warn('保存判题测试集失败', e); }
  }
  return map[p.id];
}
function setJudgeTests(p, arr) {
  const map = loadJudgeTestMap();
  map[p.id] = arr;
  try { localStorage.setItem('att-judge-tests', JSON.stringify(map)); } catch (e) { console.warn('保存判题测试集失败', e); }
}
// ===== 右侧面板：样例 / 结果 / 提交 =====
function switchPanel(name) {
  document.querySelectorAll('.panel-tab').forEach(t => t.classList.toggle('active', t.dataset.ptab === name));
  document.querySelectorAll('.panel-content').forEach(c => c.classList.toggle('active', c.id === 'ptab-' + name));
  if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
}

// -- 测试样例编辑器 (CPH 风格) --
function applyCustomTests(problems = state.problems) {
  try {
    const saved = safeJsonParse(localStorage.getItem('att-custom-tests'), {});
    if (!saved || typeof saved !== 'object') return;
    problems.forEach(p => {
      if (!Array.isArray(saved[p.id])) return;
      ensureJudgeTests(p);
      p.tests = saved[p.id];
    });
  } catch (e) { console.warn('applyCustomTests failed', e); }
}

function renderSamples() {
  const p = state.currentProblem;
  if (!p) return;
  const tests = p.tests || [];
  document.getElementById('sampleCount').textContent = `共 ${tests.length} 组用例`;
  const body = document.getElementById('samplesBody');
  if (!tests.length) {
    body.innerHTML = '<p style="color:var(--fg3);text-align:center;padding:20px">暂无用例，点击「+ 新增用例」</p>';
    if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
    return;
  }
  body.innerHTML = tests.map((t, i) => `
    <div class="tc-card">
      <div class="tc-card-head">
        <span class="num">用例 ${i + 1}</span>
        <span class="tc-src-badge ${t._custom ? 'custom' : ''}">${t._custom ? '自定义' : '内置'}</span>
        <button type="button" class="tc-del" data-index="${i}" title="删除该用例">删除</button>
      </div>
      <div class="tc-card-body">
        <div class="tc-field-label">输入</div>
        <textarea class="tc-textarea" id="tc-in-${i}" rows="2">${escapeHtml(t.input || '')}</textarea>
        <div class="tc-field-label mt">期望输出</div>
        <textarea class="tc-textarea" id="tc-out-${i}" rows="2">${escapeHtml(t.output || '')}</textarea>
      </div>
    </div>`).join('');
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

function persistCustomTests(p = state.currentProblem) {
  if (!p) return;
  const parsed = safeJsonParse(localStorage.getItem('att-custom-tests'), {});
  const map = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  map[p.id] = p.tests || [];
  localStorage.setItem('att-custom-tests', JSON.stringify(map));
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

// -- 提交记录 --
function testVerdict(result) {
  if (result.pass) return 'AC';
  if (result.timeOut) return 'TLE';
  if (result.signal || (typeof result.code === 'number' && result.code !== 0)) return 'RE';
  return 'WA';
}

function computeVerdict(results) {
  const verdicts = results.map(testVerdict);
  if (verdicts.length && verdicts.every(v => v === 'AC')) return 'AC';
  if (verdicts.includes('TLE')) return 'TLE';
  if (verdicts.includes('RE')) return 'RE';
  return 'WA';
}

function addSubmission(rec) {
  const parsed = safeJsonParse(localStorage.getItem('att-submissions'), {});
  const all = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  if (!Array.isArray(all[rec.problemId])) all[rec.problemId] = [];
  const submissions = all[rec.problemId];
  submissions.unshift(rec);
  submissions.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (b.requestId ?? 0) - (a.requestId ?? 0));
  if (submissions.length > 30) submissions.length = 30;
  try { localStorage.setItem('att-submissions', JSON.stringify(all)); } catch (e) { console.warn('保存提交记录失败', e); }
  if (state.currentProblem?.id === rec.problemId) renderSubmissions();
}

function renderSubmissions() {
  const p = state.currentProblem;
  if (!p) return;
  const body = document.getElementById('subsBody');
  const stats = document.getElementById('subStats');
  const all = safeJsonParse(localStorage.getItem('att-submissions'), {});
  const subs = Array.isArray(all?.[p.id]) ? all[p.id] : [];
  if (!subs.length) {
    stats.textContent = '暂无提交';
    body.innerHTML = '<p style="color:var(--fg3);text-align:center;padding:20px">点击「提交」后此处显示评测记录<br>（AC / WA / TLE / CE / RE）</p>';
    if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
    return;
  }
  const acs = subs.filter(s => s.verdict === 'AC').length;
  stats.textContent = `本题 ${subs.length} 次提交 · AC ${acs}/${subs.length}`;
  const vname = { AC: '通过', WA: '答案错误', TLE: '超时', CE: '编译错误', RE: '运行时错误' };
  body.innerHTML = subs.map((s, i) => `
    <div class="sub-card ${s.verdict}">
      <div class="sub-head2" role="button" tabindex="0">
        <span class="idx">#${subs.length - i}</span>
        <span class="when">${s.timeStr}</span>
        <span class="verdict ${s.verdict}">${vname[s.verdict] || s.verdict}</span>
        <span class="score">${s.passed}/${s.total} · ${s.maxTime || 0}ms</span>
      </div>
      <div class="sub-detail">
        <div class="sub-stat-line">语言：${s.lang} · 判定：${s.verdict}${s.detail ? ' · 失败用例：' + s.detail : ''}</div>
        <div class="tc-field-label mt">提交代码</div>
        <div class="code-view">${escapeHtml(s.code || '')}</div>
      </div>
    </div>`).join('');
  if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
}

// ===== Import/Export =====
function normalizeImportedProblem(problem) {
  const rawId = problem?.id;
  const id = typeof rawId === 'string' && /^\d+$/.test(rawId.trim()) ? Number(rawId) : rawId;
  if (!Number.isSafeInteger(id) || id <= 0 || typeof problem.title !== 'string' || !problem.title.trim()) {
    throw new Error('每道题须有正整数 ID 和非空标题');
  }
  const tags = problem.tags ?? [];
  const tests = problem.tests ?? [];
  if (!Array.isArray(tags) || tags.some(tag => typeof tag !== 'string')) {
    throw new Error(`题目 ${id} 的标签必须是字符串数组`);
  }
  if (!Array.isArray(tests) || tests.some(test => !test || typeof test.input !== 'string' || typeof test.output !== 'string')) {
    throw new Error(`题目 ${id} 的用例必须包含字符串 input 和 output`);
  }
  return {
    ...problem,
    id,
    difficulty: ['easy', 'medium', 'hard'].includes(problem.difficulty) ? problem.difficulty : 'medium',
    source: typeof problem.source === 'string' ? problem.source : '',
    source_url: typeof problem.source_url === 'string' ? problem.source_url : '',
    tags,
    tests,
  };
}

function mergeImportedProblems(problems, save = true) {
  if (!Array.isArray(problems)) throw new Error('题库必须是数组');
  const ids = new Set(state.problems.map(p => p.id));
  const urls = new Set(state.problems.map(p => p.source_url).filter(Boolean));
  const added = [];
  for (const problem of problems.map(normalizeImportedProblem)) {
    if (ids.has(problem.id) || (problem.source_url && urls.has(problem.source_url))) continue;
    ids.add(problem.id);
    if (problem.source_url) urls.add(problem.source_url);
    added.push(problem);
  }
  if (!added.length) return [];
  const imported = [...state.importedProblems, ...added];
  if (save) localStorage.setItem('att-imported-problems', JSON.stringify(imported));
  state.importedProblems = imported;
  const entries = added.map(p => ({
    ...p,
    tests: p.tests.slice(0, p._sampleCount ?? p.tests.length).map(test => ({ ...test })),
  }));
  state.problems.push(...entries);
  state.problems.sort((a, b) => a.id - b.id);
  return entries;
}

// ===== Utils =====
function updateLineNumbers() {
  window.ATTSyntax?.refresh?.();
  if (window.ATTCodeErrors?.refreshGutter) {
    window.ATTCodeErrors.refreshGutter();
    return;
  }
  const lines = document.getElementById('codeInput').value.split('\n').length;
  document.getElementById('lineNumbers').innerHTML = Array.from({length: lines}, (_, i) => i + 1).join('<br>');
  document.getElementById('lineNumbers').scrollTop = 0;
}

// ===== 快捷键 =====
function hasOpenModal() {
  return Boolean(document.querySelector('.modal-overlay.show'));
}

function isTypingTarget(target) {
  if (!target || !target.tagName) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

function bindShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey) return;
    if (hasOpenModal()) return;
    const target = e.target;
    if (isTypingTarget(target) && target.id !== 'codeInput') return;
    const key = e.key.toLowerCase();
    if (key === 'enter') { e.preventDefault(); if (state.currentProblem && !isReaderActive()) judge(); }
    else if (key === 'b') { e.preventDefault(); if (state.currentProblem && !isReaderActive()) runCode(); }
    else if (key === 's') {
      if (target && target.id === 'codeInput') {
        e.preventDefault(); saveCode(); showToast('代码已保存', 'success');
      }
    }
  });
}
bindShortcuts();

// ===== Splitter Drag（题面 | 代码 | 面板 三栏，两个拖动条） =====
function initSplitters() {
  const container = document.getElementById('problemTab');
  const s1 = document.getElementById('splitter1');
  const s2 = document.getElementById('splitter2');
  const left = document.getElementById('problemDesc');     // 题面
  const mid = document.querySelector('.code-area');        // 代码区
  const right = document.querySelector('.results-panel');  // 样例/结果/提交
  if (!container || !s1 || !s2 || !left || !mid || !right) return;

  const SW = 8;                                  // 分割条宽度（与 .splitter CSS 同步）
  const MIN_L = 240, MIN_M = 320, MIN_R = 260;   // 三栏最小可读宽度
  const LS_KEY = 'att-split';

  // 面板宽度：优先读内联 flex-basis（拖动冻结值），否则用渲染宽度
  function paneW(el) {
    const m = /0 0 ([\d.]+)px/.exec(el.style.flex || '');
    if (m) return parseFloat(m[1]);
    const r = el.getBoundingClientRect();
    return (r && r.width) || 0;
  }

  // 恢复上次的拖动布局
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (saved && typeof saved.l === 'number' && typeof saved.r === 'number' &&
        saved.l >= MIN_L && saved.r >= MIN_R) {
      left.style.flex = `0 0 ${saved.l}px`;
      right.style.flex = `0 0 ${saved.r}px`;
      mid.style.flex = '1 1 0%';
    }
  } catch (e) {}

  let dragWhich = null; // 's1' | 's2'

  function beginDrag(which, e) {
    e.preventDefault();
    dragWhich = which;
    // 拖动开始瞬间：把左右两栏冻结为当前宽度（px 基数），本栏随鼠标变化，中栏吸收差值
    left.style.flex = `0 0 ${Math.max(paneW(left), MIN_L)}px`;
    right.style.flex = `0 0 ${Math.max(paneW(right), MIN_R)}px`;
    mid.style.flex = '1 1 0%';
    (which === 's1' ? s1 : s2).classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }

  s1.addEventListener('mousedown', (e) => beginDrag('s1', e));
  s2.addEventListener('mousedown', (e) => {
    // 面板已弹出为独立窗口（内嵌面板隐藏）时，右侧分隔条不响应
    if (document.body.classList.contains('panel-popped')) return;
    beginDrag('s2', e);
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragWhich) return;
    const rect = container.getBoundingClientRect();
    const T = rect.width;
    if (!T || T < 600) return; // 面板未显示或窗口过窄时不处理
    if (dragWhich === 's1') {
      // splitter1 拖动：题面栏宽跟随鼠标，代码区吸收，右栏冻结
      const maxL = Math.max(T - 2 * SW - MIN_M - paneW(right), MIN_L);
      const w = Math.min(Math.max(e.clientX - rect.left, MIN_L), maxL);
      left.style.flex = `0 0 ${w}px`;
    } else {
      // splitter2 拖动：右栏宽跟随鼠标（从容器右缘计算），代码区吸收，左栏冻结
      const maxR = Math.max(T - 2 * SW - MIN_M - paneW(left), MIN_R);
      const w = Math.min(Math.max(rect.right - e.clientX, MIN_R), maxR);
      right.style.flex = `0 0 ${w}px`;
    }
  });

  document.addEventListener('mouseup', () => {
    if (!dragWhich) return;
    s1.classList.remove('dragging');
    s2.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    dragWhich = null;
    try { localStorage.setItem(LS_KEY, JSON.stringify({ l: paneW(left), r: paneW(right) })); } catch (e) {}
  });
}

// Init splitters after DOM ready
setTimeout(initSplitters, 100);

// ===== 右侧面板：弹出为独立浮窗 / 还原嵌入 =====
const PANEL_FLOAT_KEY = 'att-panel-floated';

// 桌面端：面板是否已弹出为独立系统窗口（区别于网页端的 DOM 浮窗）
let panelWindowOpen = false;

// 面板已弹出为独立窗口时，隐藏主窗口里的内嵌面板（让出空间）
function setPanelPopped(popped) {
  document.body.classList.toggle('panel-popped', Boolean(popped));
}

// 把当前面板内容推送给独立窗口（桌面端）
function syncPanelToWindow() {
  const panel = window.attDesktop?.panel;
  if (!panel || !panelWindowOpen) return;
  const passRate = document.getElementById('passRate');
  const activeTab = document.querySelector('.panel-tab.active')?.dataset?.ptab || 'samples';
  panel.sync({
    title: '样例 / 结果 / 提交',
    theme: window.ATTTheme?.get?.() || document.body.getAttribute('data-theme') || 'deep-black',
    samplesHtml: document.getElementById('samplesBody')?.innerHTML || '',
    resultsHtml: document.getElementById('resultsBody')?.innerHTML || '',
    subsHtml: document.getElementById('subsBody')?.innerHTML || '',
    sampleCount: document.getElementById('sampleCount')?.textContent || '',
    passRate: passRate ? { text: passRate.textContent || '- / -', cls: passRate.className.replace('pass-rate', '').trim() } : { text: '- / -', cls: '' },
    subStats: document.getElementById('subStats')?.textContent || '',
    activeTab,
  });
}

// 桌面端打开独立窗口，网页端走 DOM 浮窗
function openPanelWindow() {
  const panel = window.attDesktop?.panel;
  if (panel) {
    panelWindowOpen = true;
    setPanelPopped(true);
    panel.open().then(() => {
      syncPanelToWindow();
    }).catch(() => {
      panelWindowOpen = false;
      setPanelPopped(false);
    });
  }
}

function initPanelFloat() {
  const panel = document.querySelector('.results-panel');
  const floatBtn = document.getElementById('btnPanelFloat');
  const embedBtn = document.getElementById('btnPanelEmbed');
  const closeBtn = document.getElementById('btnPanelClose');
  const handle = document.getElementById('panelFloatHandle');
  if (!panel || !floatBtn) return;
  const isDesktop = Boolean(window.attDesktop?.panel);

  // 恢复上次的浮窗状态与位置（仅网页端 DOM 浮窗）
  function restoreState() {
    if (isDesktop) return;
    try {
      const saved = JSON.parse(localStorage.getItem(PANEL_FLOAT_KEY) || 'null');
      if (!saved || !saved.floated) return;
      const problemTab = document.getElementById('problemTab');
      if (problemTab && problemTab.style.display === 'none') return;
      floatPanel();
      if (typeof saved.x === 'number' && typeof saved.y === 'number') {
        panel.style.left = `${Math.max(0, saved.x)}px`;
        panel.style.top = `${Math.max(0, saved.y)}px`;
      }
      if (typeof saved.w === 'number' && saved.w >= 320) panel.style.width = `${saved.w}px`;
      if (typeof saved.h === 'number' && saved.h >= 240) panel.style.height = `${saved.h}px`;
    } catch (e) {}
  }

  function saveState() {
    if (isDesktop) return;
    const floated = panel.classList.contains('floated');
    if (!floated) {
      try { localStorage.setItem(PANEL_FLOAT_KEY, JSON.stringify({ floated: false })); } catch (e) {}
      return;
    }
    const rect = panel.getBoundingClientRect();
    try {
      localStorage.setItem(PANEL_FLOAT_KEY, JSON.stringify({
        floated: true, x: rect.left, y: rect.top, w: rect.width, h: rect.height,
      }));
    } catch (e) {}
  }

  function floatPanel() {
    if (panel.classList.contains('floated')) return;
    const rect = panel.getBoundingClientRect();
    panel.classList.add('floated');
    document.body.classList.add('panel-floated-dom');
    const w = 460, h = 420;
    const vw = window.innerWidth, vh = window.innerHeight;
    const left = Math.max(12, Math.min(vw - w - 24, vw - rect.width - 24));
    const top = Math.max(50, vh - h - 60);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${w}px`;
    panel.style.height = `${h}px`;
    floatBtn.classList.add('embedded');
    floatBtn.title = '还原嵌入到右侧栏';
    floatBtn.setAttribute('aria-label', '还原嵌入到右侧栏');
    saveState();
  }

  function embedPanel() {
    if (!panel.classList.contains('floated')) return;
    panel.classList.remove('floated');
    document.body.classList.remove('panel-floated-dom');
    panel.style.left = '';
    panel.style.top = '';
    panel.style.width = '';
    panel.style.height = '';
    floatBtn.classList.remove('embedded');
    floatBtn.title = '将面板弹出为独立可拖动的浮窗';
    floatBtn.setAttribute('aria-label', '弹出面板为独立浮窗');
    saveState();
  }

  // 桌面端：点击弹出 → 打开独立窗口（主窗口内嵌面板隐藏）；再点 → 关闭独立窗口并恢复内嵌
  function handleFloatClick() {
    if (isDesktop) {
      if (panelWindowOpen) {
        panelWindowOpen = false;
        setPanelPopped(false);
        window.attDesktop.panel.close();
        setFloatBtnEmbedded(false);
      } else {
        openPanelWindow();
        setFloatBtnEmbedded(true);
      }
      return;
    }
    // 网页端：DOM 浮窗
    if (panel.classList.contains('floated')) embedPanel();
    else floatPanel();
  }

  function setFloatBtnEmbedded(embedded) {
    floatBtn.classList.toggle('embedded', embedded);
    floatBtn.title = embedded ? '还原嵌入到右侧栏' : '将面板弹出为独立可拖动的浮窗';
    floatBtn.setAttribute('aria-label', embedded ? '还原嵌入到右侧栏' : '弹出面板为独立浮窗');
  }

  floatBtn.addEventListener('click', handleFloatClick);
  embedBtn?.addEventListener('click', () => {
    if (isDesktop) {
      panelWindowOpen = false;
      setPanelPopped(false);
      window.attDesktop.panel.close();
      setFloatBtnEmbedded(false);
    } else {
      embedPanel();
    }
  });
  closeBtn?.addEventListener('click', () => {
    if (isDesktop) {
      panelWindowOpen = false;
      setPanelPopped(false);
      window.attDesktop.panel.close();
      setFloatBtnEmbedded(false);
    } else {
      embedPanel();
    }
  });

  // 桌面端：监听独立窗口关闭事件（用户点了窗口上的 ×），主窗口恢复内嵌面板
  if (isDesktop && window.attDesktop.panel.onWindowClosed) {
    window.attDesktop.panel.onWindowClosed(() => {
      panelWindowOpen = false;
      setPanelPopped(false);
      setFloatBtnEmbedded(false);
    });
  }

  // 拖拽：通过浮窗标题栏把手（仅网页端 DOM 浮窗）
  if (handle && !isDesktop) {
    let dragging = false;
    let startX = 0, startY = 0, origX = 0, origY = 0;
    handle.addEventListener('mousedown', (e) => {
      if (!panel.classList.contains('floated')) return;
      if (e.button !== 0) return;
      dragging = true;
      const rect = panel.getBoundingClientRect();
      startX = e.clientX; startY = e.clientY;
      origX = rect.left; origY = rect.top;
      e.preventDefault();
      document.body.style.userSelect = 'none';
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      const vw = window.innerWidth, vh = window.innerHeight;
      const nx = Math.max(0, Math.min(origX + dx, vw - 40));
      const ny = Math.max(40, Math.min(origY + dy, vh - 40));
      panel.style.left = `${nx}px`;
      panel.style.top = `${ny}px`;
    });
    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.userSelect = '';
      saveState();
    });
  }

  // 拖拽/缩放结束时保存状态（仅网页端）
  panel.addEventListener('mouseup', () => {
    if (!isDesktop && panel.classList.contains('floated')) saveState();
  });

  // 桌面端：若页面重载时独立面板窗口仍开着，保持「已弹出」状态（主窗口内嵌面板隐藏）
  if (isDesktop && typeof window.attDesktop.panel.isOpen === 'function') {
    window.attDesktop.panel.isOpen().then((open) => {
      if (!open) return;
      panelWindowOpen = true;
      setPanelPopped(true);
      setFloatBtnEmbedded(true);
      syncPanelToWindow();
    }).catch(() => {});
  }

  restoreState();
}

setTimeout(initPanelFloat, 150);

// 原题链接：只接受 http(s) 地址，在新窗口/系统浏览器中打开
function problemSourceLink(url, label = '原题链接 ↗') {
  const safe = safeHttpUrl(url);
  if (!safe) return '';
  return `<a class="problem-source-link" href="${escapeAttr(safe)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(safe)}">${label}</a>`;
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
