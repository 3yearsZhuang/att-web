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
  filter: 'all',
  progress: {}, // {problemId: {solved: bool, attempted: bool, code: {}, time: timestamp}}
};

const TEMPLATES = {
  cpp: `#include <iostream>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    \n    // 在此编写代码\n    \n    return 0;\n}`,
  c: `#include <stdio.h>\n\nint main() {\n    // 在此编写代码\n    return 0;\n}`,
  python: `import sys\ninput = sys.stdin.readline\n\ndef main():\n    # 在此编写代码\n    pass\n\nif __name__ == '__main__':\n    main()`,
  java: `import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // 在此编写代码\n    }\n}`
};

const CODE_TEMPLATE_STORAGE_KEY = 'att-code-templates';
const CODE_TEMPLATE_LANGUAGE_NAMES = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };
let customCodeTemplates = loadCustomCodeTemplates();
let templateEditorLang = 'cpp';
let templateDrafts = {};

function loadCustomCodeTemplates() {
  try {
    const saved = JSON.parse(localStorage.getItem(CODE_TEMPLATE_STORAGE_KEY) || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    const templates = {};
    for (const lang of Object.keys(TEMPLATES)) {
      if (typeof saved[lang] === 'string' && saved[lang].trim()) templates[lang] = saved[lang];
    }
    return templates;
  } catch (e) {
    console.warn('读取自定义代码模板失败', e);
    return {};
  }
}

function getCodeTemplate(lang) {
  return Object.prototype.hasOwnProperty.call(customCodeTemplates, lang)
    ? customCodeTemplates[lang] : TEMPLATES[lang];
}

function setCodeTemplateStatus(message, tone = 'fg3') {
  const status = document.getElementById('templateStatus');
  status.textContent = message;
  status.style.color = `var(--${tone})`;
}

function isTemplateDirty() {
  return document.getElementById('templateEditor').value !== getCodeTemplate(templateEditorLang);
}

function syncTemplateStatus() {
  if (isTemplateDirty()) setCodeTemplateStatus('有未保存的修改', 'yellow');
  else setCodeTemplateStatus('');
}

function renderCodeTemplateEditor() {
  const hasCustom = Object.prototype.hasOwnProperty.call(customCodeTemplates, templateEditorLang);
  const origin = document.getElementById('templateOrigin');
  const value = Object.prototype.hasOwnProperty.call(templateDrafts, templateEditorLang)
    ? templateDrafts[templateEditorLang] : getCodeTemplate(templateEditorLang);
  document.getElementById('templateLanguage').value = templateEditorLang;
  document.getElementById('templateEditor').value = value;
  origin.textContent = hasCustom ? '自定义模板' : '内置默认模板';
  origin.classList.toggle('custom', hasCustom);

  const applyButton = document.getElementById('btnApplyCodeTemplate');
  const matchesEditor = !!state.currentProblem && templateEditorLang === state.currentLang;
  applyButton.disabled = !matchesEditor;
  applyButton.title = !state.currentProblem
    ? '请先从题库选择一道题'
    : (matchesEditor ? '保存模板并替换当前编辑器中的代码' : '模板语言需与当前编辑器语言一致');
}

function openCodeTemplateEditor() {
  templateDrafts = {};
  templateEditorLang = state.currentLang;
  renderCodeTemplateEditor();
  setCodeTemplateStatus('');
  document.getElementById('codeTemplateOverlay').classList.add('show');
  setTimeout(() => document.getElementById('templateEditor').focus(), 0);
}

function closeCodeTemplateEditor(force = false) {
  const overlay = document.getElementById('codeTemplateOverlay');
  if (!force && overlay.classList.contains('show') && isTemplateDirty() &&
      !confirm('当前模板有未保存的修改，确定放弃并关闭吗？')) return;
  overlay.classList.remove('show');
  templateDrafts = {};
  document.getElementById('btnCodeTemplates').focus();
}

function saveCustomCodeTemplate(showFeedback = true) {
  const source = document.getElementById('templateEditor').value;
  const languageName = CODE_TEMPLATE_LANGUAGE_NAMES[templateEditorLang];
  if (!source.trim()) {
    setCodeTemplateStatus('模板内容不能为空', 'red');
    if (showFeedback) showToast('模板内容不能为空', 'error');
    return false;
  }
  const next = { ...customCodeTemplates, [templateEditorLang]: source };
  try {
    localStorage.setItem(CODE_TEMPLATE_STORAGE_KEY, JSON.stringify(next));
    customCodeTemplates = next;
  } catch (e) {
    setCodeTemplateStatus('保存失败：浏览器本地存储不可用', 'red');
    if (showFeedback) showToast('模板保存失败，请检查浏览器存储权限', 'error');
    return false;
  }
  delete templateDrafts[templateEditorLang];
  renderCodeTemplateEditor();
  setCodeTemplateStatus(`${languageName} 模板已保存`, 'green');
  if (showFeedback) showToast(`${languageName} 代码模板已保存`, 'success');
  return true;
}

function resetCustomCodeTemplate() {
  const languageName = CODE_TEMPLATE_LANGUAGE_NAMES[templateEditorLang];
  const editor = document.getElementById('templateEditor');
  const hasCustom = Object.prototype.hasOwnProperty.call(customCodeTemplates, templateEditorLang);
  if (!hasCustom && editor.value === TEMPLATES[templateEditorLang]) {
    setCodeTemplateStatus('当前已经是内置默认模板');
    return;
  }
  if (!confirm(`确定恢复 ${languageName} 的内置模板吗？当前自定义模板或未保存的修改将被清除。`)) return;
  const next = { ...customCodeTemplates };
  delete next[templateEditorLang];
  try {
    localStorage.setItem(CODE_TEMPLATE_STORAGE_KEY, JSON.stringify(next));
    customCodeTemplates = next;
  } catch (e) {
    setCodeTemplateStatus('恢复失败：浏览器本地存储不可用', 'red');
    return;
  }
  delete templateDrafts[templateEditorLang];
  renderCodeTemplateEditor();
  setCodeTemplateStatus(`已恢复 ${languageName} 内置模板，当前题目代码未改动`, 'green');
}

function applyCustomCodeTemplate() {
  if (!state.currentProblem || templateEditorLang !== state.currentLang) return;
  const source = document.getElementById('templateEditor').value;
  if (!source.trim()) {
    saveCustomCodeTemplate(false);
    return;
  }
  const codeInput = document.getElementById('codeInput');
  const languageName = CODE_TEMPLATE_LANGUAGE_NAMES[templateEditorLang];
  if (codeInput.value.trim() && codeInput.value !== source &&
      !confirm(`应用模板会替换当前 ${languageName} 代码，已填写的内容将被覆盖。是否继续？`)) return;
  if (!saveCustomCodeTemplate(false)) return;
  codeInput.value = source;
  clearCodeDiagnostics();
  updateLineNumbers();
  saveCode();
  closeCodeTemplateEditor(true);
  showToast(`${languageName} 模板已保存并应用`, 'success');
}

function setupCodeTemplates() {
  const editor = document.getElementById('templateEditor');
  document.getElementById('btnCodeTemplates').onclick = openCodeTemplateEditor;
  document.getElementById('btnCloseCodeTemplates').onclick = () => closeCodeTemplateEditor();
  document.getElementById('btnSaveCodeTemplate').onclick = () => saveCustomCodeTemplate();
  document.getElementById('btnApplyCodeTemplate').onclick = applyCustomCodeTemplate;
  document.getElementById('btnResetCodeTemplate').onclick = resetCustomCodeTemplate;
  document.getElementById('templateLanguage').onchange = (event) => {
    if (isTemplateDirty()) templateDrafts[templateEditorLang] = editor.value;
    else delete templateDrafts[templateEditorLang];
    templateEditorLang = event.target.value;
    renderCodeTemplateEditor();
    syncTemplateStatus();
    editor.focus();
  };
  document.getElementById('codeTemplateOverlay').onclick = (event) => {
    if (event.target.id === 'codeTemplateOverlay') closeCodeTemplateEditor();
  };
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.getElementById('codeTemplateOverlay').classList.contains('show')) {
      closeCodeTemplateEditor();
    }
  });
  editor.oninput = syncTemplateStatus;
  editor.onkeydown = (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.substring(0, start) + '    ' + editor.value.substring(end);
      editor.selectionStart = editor.selectionEnd = start + 4;
      syncTemplateStatus();
    } else if (event.ctrlKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      saveCustomCodeTemplate();
    }
  };
}

let codeSaveTimer = null;

const llmPresets = {
  openai:     { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  deepseek:   { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  moonshot:   { baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  zhipu:      { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  dashscope:  { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  anthropic:  { baseUrl: 'https://api.anthropic.com', model: 'claude-haiku-4-5' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  custom:     { baseUrl: '', model: '' },
};

const llmFields = {
  provider: { input: 'llmProvider', storage: 'att-llm-provider' },
  apiKey: { input: 'llmApiKey', storage: 'att-llm-key' },
  baseUrl: { input: 'llmBaseUrl', storage: 'att-llm-url' },
  model: { input: 'llmModel', storage: 'att-llm-model' },
  temperature: { input: 'llmTemp', storage: 'att-llm-temp' },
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
  document.querySelectorAll('.filter-btn[data-diff]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.filter-btn[data-diff]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.filter = btn.dataset.diff;
      renderProblemList();
    };
  });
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
  };
  codeInput.onkeydown = (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = codeInput.selectionStart;
      const end = codeInput.selectionEnd;
      codeInput.value = codeInput.value.substring(0, start) + '    ' + codeInput.value.substring(end);
      codeInput.selectionStart = codeInput.selectionEnd = start + 4;
      window.ATTCodeErrors?.handleInput?.();
      updateLineNumbers();
      queueCodeSave();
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
  document.getElementById('btnReset').onclick = () => {
    if (confirm('确定要重置所有进度吗？此操作不可撤销。')) {
      clearTimeout(codeSaveTimer);
      codeSaveTimer = null;
      state.progress = {};
      localStorage.removeItem('att-progress');
      loadCode();
      refreshProblemList();
      renderStats();
      showToast('进度已重置', 'success');
    }
  };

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
  if (state.filter !== 'all') filtered = filtered.filter(p => p.difficulty === state.filter);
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

// ===== 学习记录 / 热力图 =====
const ACTIVITY_KEY = 'att-activity-v1';
const HEATMAP_METRIC_KEY = 'att-heatmap-metric';
let activityState = { version: 1, days: {}, backfilled: false };
let heatmapMetric = 'submissions';
let selectedHeatDate = null;

function localDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeActivityDay(raw) {
  const submissions = Math.max(0, Math.floor(Number(raw?.submissions) || 0));
  const rawIds = Array.isArray(raw?.solvedIds) ? raw.solvedIds : [];
  const solvedIds = Array.from(new Set(rawIds.map(Number).filter(id => Number.isSafeInteger(id) && id > 0)));
  const solved = solvedIds.length ? solvedIds.length : Math.max(0, Math.floor(Number(raw?.solved) || 0));
  return { submissions, solved, solvedIds };
}

function saveActivity() {
  try {
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify(activityState));
  } catch (e) {
    console.warn('保存学习记录失败', e);
  }
}

function backfillActivity() {
  const all = safeJsonParse(localStorage.getItem('att-submissions'), {});
  if (!all || typeof all !== 'object' || Array.isArray(all)) return;
  const firstSolvedAt = new Map();
  const perDay = new Map();
  for (const [problemKey, subs] of Object.entries(all)) {
    const problemId = Number(problemKey);
    if (!Array.isArray(subs)) continue;
    for (const sub of subs) {
      const at = Number(sub?.at);
      if (!Number.isFinite(at) || at <= 0) continue;
      const key = localDateKey(at);
      if (!perDay.has(key)) perDay.set(key, { submissions: 0, solvedIds: new Set() });
      perDay.get(key).submissions += 1;
      if (sub?.verdict === 'AC' && Number.isSafeInteger(problemId) && problemId > 0) {
        const prev = firstSolvedAt.get(problemId);
        if (prev === undefined || at < prev) firstSolvedAt.set(problemId, at);
      }
    }
  }
  for (const [problemId, at] of firstSolvedAt) {
    const key = localDateKey(at);
    if (!perDay.has(key)) perDay.set(key, { submissions: 0, solvedIds: new Set() });
    perDay.get(key).solvedIds.add(problemId);
  }
  for (const [key, info] of perDay) {
    const day = activityState.days[key] || { submissions: 0, solved: 0, solvedIds: [] };
    day.submissions = Math.max(day.submissions || 0, info.submissions);
    const ids = new Set([...(Array.isArray(day.solvedIds) ? day.solvedIds : []), ...info.solvedIds]);
    day.solvedIds = Array.from(ids);
    day.solved = Math.max(day.solved || 0, day.solvedIds.length);
    activityState.days[key] = day;
  }
}

function loadActivity() {
  const parsed = safeJsonParse(localStorage.getItem(ACTIVITY_KEY), null);
  const days = {};
  if (parsed && typeof parsed === 'object' && parsed.days && typeof parsed.days === 'object' && !Array.isArray(parsed.days)) {
    for (const [key, value] of Object.entries(parsed.days)) {
      if (!parseDateKey(key)) continue;
      days[key] = normalizeActivityDay(value);
    }
  }
  activityState = { version: 1, days, backfilled: Boolean(parsed?.backfilled) };
  if (!activityState.backfilled) {
    backfillActivity();
    activityState.backfilled = true;
    saveActivity();
  }
}

function loadHeatmapMetric() {
  try {
    const saved = localStorage.getItem(HEATMAP_METRIC_KEY);
    if (saved === 'solved' || saved === 'submissions') heatmapMetric = saved;
  } catch { /* ignore */ }
}

function setHeatmapMetric(metric) {
  if (metric !== 'solved' && metric !== 'submissions') return;
  heatmapMetric = metric;
  try { localStorage.setItem(HEATMAP_METRIC_KEY, metric); } catch { /* ignore */ }
  renderStats();
}

function recordActivity({ problemId, newlySolved = false, at = Date.now() }) {
  const key = localDateKey(at);
  const day = activityState.days[key] || { submissions: 0, solved: 0, solvedIds: [] };
  day.submissions = (day.submissions || 0) + 1;
  if (newlySolved && Number.isSafeInteger(Number(problemId))) {
    const id = Number(problemId);
    if (!Array.isArray(day.solvedIds)) day.solvedIds = [];
    if (!day.solvedIds.includes(id)) {
      day.solvedIds.push(id);
      day.solved = day.solvedIds.length;
    }
  }
  activityState.days[key] = day;
  saveActivity();
  refreshActivityUi();
}

function refreshActivityUi() {
  if (document.getElementById('tab-stats')?.classList.contains('active')) {
    renderStats();
    return;
  }
  const welcome = document.getElementById('welcome');
  if (welcome && welcome.style.display !== 'none') renderWelcome();
}

function computeActivityStats() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = localDateKey(today);
  let totalSubmissions = 0;
  let totalSolved = 0;
  let activeDays = 0;
  for (const day of Object.values(activityState.days)) {
    totalSubmissions += day.submissions || 0;
    totalSolved += day.solved || 0;
    if ((day.submissions || 0) > 0) activeDays += 1;
  }
  let currentStreak = 0;
  const cursor = new Date(today);
  if (!((activityState.days[todayKey]?.submissions || 0) > 0)) cursor.setDate(cursor.getDate() - 1);
  while ((activityState.days[localDateKey(cursor)]?.submissions || 0) > 0) {
    currentStreak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  const activeKeys = Object.keys(activityState.days)
    .filter(key => (activityState.days[key]?.submissions || 0) > 0)
    .sort();
  let longestStreak = 0;
  let run = 0;
  let prevDate = null;
  for (const key of activeKeys) {
    const date = parseDateKey(key);
    if (!date) continue;
    if (prevDate) {
      const diff = Math.round((date - prevDate) / 86400000);
      run = diff === 1 ? run + 1 : 1;
    } else {
      run = 1;
    }
    prevDate = date;
    if (run > longestStreak) longestStreak = run;
  }
  let weekSubmissions = 0;
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    weekSubmissions += activityState.days[localDateKey(d)]?.submissions || 0;
  }
  const todayDay = activityState.days[todayKey] || { submissions: 0, solved: 0 };
  return {
    totalSubmissions,
    totalSolved,
    activeDays,
    currentStreak,
    longestStreak,
    weekSubmissions,
    today: { submissions: todayDay.submissions || 0, solved: todayDay.solved || 0 },
  };
}

function activitySummaryText() {
  const stats = computeActivityStats();
  if (stats.totalSubmissions === 0) {
    return '还没有做题记录：提交一次代码，热力图就会点亮今天';
  }
  return `🔥 连续学习 ${stats.currentStreak} 天 · 今日提交 ${stats.today.submissions} 次 · 近 7 天提交 ${stats.weekSubmissions} 次`;
}

function heatLevel(count, metric) {
  if (!(count > 0)) return 0;
  if (metric === 'solved') return count >= 5 ? 4 : (count >= 3 ? 3 : (count >= 2 ? 2 : 1));
  return count >= 10 ? 4 : (count >= 6 ? 3 : (count >= 3 ? 2 : 1));
}

function heatmapDetailHtml(dateKey) {
  const date = parseDateKey(dateKey);
  if (!date) return '点击任意一天查看当天详情';
  const day = activityState.days[dateKey] || { submissions: 0, solved: 0, solvedIds: [] };
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const names = (Array.isArray(day.solvedIds) ? day.solvedIds : []).map(id => {
    const problem = state.problems.find(item => item.id === id);
    return problem ? `${String(id).padStart(3, '0')} ${problem.title}` : `#${id}`;
  });
  const solvedText = day.solved
    ? `新通过 ${day.solved} 题${names.length ? `（${names.slice(0, 5).map(escapeHtml).join('、')}${names.length > 5 ? ` 等 ${names.length} 题` : ''}）` : ''}`
    : '没有新通过题目';
  return `<b>${dateKey}</b>（${weekdays[date.getDay()]}）· 提交 <b>${day.submissions}</b> 次 · ${solvedText}`;
}

function selectHeatCell(dateKey) {
  if (!parseDateKey(dateKey)) return;
  selectedHeatDate = dateKey;
  document.querySelectorAll('#statsContent .heat-cell.selected').forEach(el => el.classList.remove('selected'));
  document.querySelectorAll(`#statsContent .heat-cell[data-heat-date="${dateKey}"]`).forEach(el => el.classList.add('selected'));
  const detail = document.getElementById('heatmapDetail');
  if (detail) detail.innerHTML = heatmapDetailHtml(dateKey);
}

function renderHeatmapSection() {
  const metric = heatmapMetric;
  const stats = computeActivityStats();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = localDateKey(today);
  const dayOffset = (today.getDay() + 6) % 7; // 周一为一周的开始
  const start = new Date(today);
  start.setDate(start.getDate() - dayOffset - 52 * 7);
  const weeks = 53;
  const monthLabels = [];
  const columns = [];
  let lastMonth = -1;
  for (let w = 0; w < weeks; w += 1) {
    const weekStart = new Date(start);
    weekStart.setDate(start.getDate() + w * 7);
    const month = weekStart.getMonth();
    if (month !== lastMonth) {
      monthLabels.push(`<span class="heat-month" style="grid-column:${w + 1}">${month + 1}月</span>`);
      lastMonth = month;
    }
    let cells = '';
    for (let d = 0; d < 7; d += 1) {
      const date = new Date(weekStart);
      date.setDate(weekStart.getDate() + d);
      const key = localDateKey(date);
      if (date > today) {
        cells += '<span class="heat-cell future" aria-hidden="true"></span>';
        continue;
      }
      const day = activityState.days[key] || { submissions: 0, solved: 0, solvedIds: [] };
      const count = metric === 'solved' ? day.solved : day.submissions;
      const level = heatLevel(count, metric);
      const label = `${key} · 提交 ${day.submissions} 次 · 新通过 ${day.solved} 题`;
      cells += `<button type="button" tabindex="-1" class="heat-cell level-${level}${selectedHeatDate === key ? ' selected' : ''}" data-heat-date="${key}" title="${escapeAttr(label)}" aria-label="${escapeAttr(label)}"></button>`;
    }
    columns.push(`<div class="heat-col">${cells}</div>`);
  }
  const metricHint = metric === 'solved'
    ? '当前按「新通过题数」着色：同一天首次 AC 的题目才计入。'
    : '当前按「提交次数」着色：每次提交（含未通过）都会计入。';
  return `<div class="stats-section heatmap-section">
    <div class="stats-section-head">
      <h3>学习热力图</h3>
      <label class="heatmap-metric-label" for="heatmapMetric">统计口径
        <select id="heatmapMetric">
          <option value="submissions"${metric === 'submissions' ? ' selected' : ''}>提交次数</option>
          <option value="solved"${metric === 'solved' ? ' selected' : ''}>新通过题数</option>
        </select>
      </label>
    </div>
    <p class="stats-section-hint">最近一年每天的学习记录；点击任意一天查看当天详情。${metricHint}</p>
    <div class="heatmap-summary">
      <span class="heatmap-chip">累计提交 <b>${stats.totalSubmissions}</b> 次</span>
      <span class="heatmap-chip">新通过 <b>${stats.totalSolved}</b> 题</span>
      <span class="heatmap-chip">活跃 <b>${stats.activeDays}</b> 天</span>
      <span class="heatmap-chip">当前连续 <b>${stats.currentStreak}</b> 天</span>
      <span class="heatmap-chip">最长连续 <b>${stats.longestStreak}</b> 天</span>
    </div>
    <div class="heatmap-scroll">
      <div class="heatmap">
        <div class="heatmap-months" aria-hidden="true">${monthLabels.join('')}</div>
        <div class="heatmap-body">
          <div class="heatmap-weekdays" aria-hidden="true"><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span></div>
          <div class="heatmap-grid" role="img" aria-label="学习热力图">${columns.join('')}</div>
        </div>
      </div>
    </div>
    <div class="heatmap-footer">
      <span class="heatmap-detail" id="heatmapDetail">${heatmapDetailHtml(selectedHeatDate || todayKey)}</span>
      <span class="heatmap-legend">少 <i class="heat-cell level-0"></i><i class="heat-cell level-1"></i><i class="heat-cell level-2"></i><i class="heat-cell level-3"></i><i class="heat-cell level-4"></i> 多</span>
    </div>
  </div>`;
}

// ===== 倒计时 =====
const COUNTDOWN_KEY = 'att-countdowns-v1';
let countdowns = [];
let countdownDialog = null;
let countdownTimer = null;

function loadCountdowns() {
  const parsed = safeJsonParse(localStorage.getItem(COUNTDOWN_KEY), []);
  countdowns = Array.isArray(parsed)
    ? parsed
      .filter(item => item && typeof item.id === 'string' && typeof item.title === 'string' && Number.isFinite(item.targetAt))
      .map(item => ({
        id: item.id,
        title: item.title.trim().slice(0, 40) || '倒计时',
        targetAt: item.targetAt,
        createdAt: Number(item.createdAt) || Date.now(),
      }))
    : [];
}

function saveCountdowns() {
  try {
    localStorage.setItem(COUNTDOWN_KEY, JSON.stringify(countdowns));
  } catch {
    showToast('保存倒计时失败：本地存储不可用', 'error');
  }
}

function sortedCountdowns() {
  return [...countdowns].sort((a, b) => a.targetAt - b.targetAt);
}

function nearestCountdown(now = Date.now()) {
  return sortedCountdowns().find(item => item.targetAt > now) || null;
}

function countdownParts(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

function formatDateTimeLocal(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDateTimeText(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '-';
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function countdownClockHtml(item, compact = false) {
  if (compact) {
    return `<span class="countdown-clock compact" data-countdown-clock="${escapeAttr(item.id)}"><span data-cd="days">0</span>天 <span data-cd="hours">00</span>:<span data-cd="minutes">00</span>:<span data-cd="seconds">00</span></span>`;
  }
  return `<span class="countdown-clock" data-countdown-clock="${escapeAttr(item.id)}">
    <span class="cd-num" data-cd="days">0</span><span class="cd-unit">天</span>
    <span class="cd-num" data-cd="hours">00</span><span class="cd-unit">时</span>
    <span class="cd-num" data-cd="minutes">00</span><span class="cd-unit">分</span>
    <span class="cd-num" data-cd="seconds">00</span><span class="cd-unit">秒</span>
  </span>`;
}

function countdownWelcomeHtml() {
  const nearest = nearestCountdown();
  if (!nearest) {
    return `<div class="welcome-countdown empty">
      <button type="button" class="welcome-countdown-empty" data-welcome-action="countdown-new">⏳ 还没有倒计时 · 添加考试 / 比赛倒计时 →</button>
    </div>`;
  }
  return `<div class="welcome-countdown">
    <button type="button" class="welcome-countdown-main" data-welcome-action="countdown-manage" title="点击查看全部倒计时">
      <span class="welcome-countdown-label">⏳ 距离「<b>${escapeHtml(nearest.title)}</b>」还有</span>
      ${countdownClockHtml(nearest)}
    </button>
    <button type="button" class="btn btn-ghost btn-sm" data-welcome-action="countdown-new">＋ 新建</button>
  </div>`;
}

function renderCountdownSection() {
  const now = Date.now();
  const items = sortedCountdowns();
  const nearest = nearestCountdown(now);
  const list = items.length
    ? items.map(item => {
      const ended = item.targetAt <= now;
      const isNearest = Boolean(nearest && nearest.id === item.id);
      return `<div class="countdown-item ${ended ? 'ended' : ''} ${isNearest ? 'nearest' : ''}">
        <div class="countdown-item-main">
          <div class="countdown-item-title">${escapeHtml(item.title)}${isNearest ? '<span class="countdown-nearest-tag">最近</span>' : ''}${ended ? '<span class="countdown-ended-tag">已到达</span>' : ''}</div>
          <div class="countdown-item-date">目标时间：${escapeHtml(formatDateTimeText(item.targetAt))}</div>
        </div>
        <div class="countdown-item-time">${ended ? '<span class="cd-ended">已到达</span>' : countdownClockHtml(item)}</div>
        <div class="countdown-item-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-countdown-action="edit" data-countdown-id="${escapeAttr(item.id)}">编辑</button>
          <button type="button" class="btn btn-ghost btn-sm" data-countdown-action="delete" data-countdown-id="${escapeAttr(item.id)}">删除</button>
        </div>
      </div>`;
    }).join('')
    : '<div class="countdown-empty">还没有倒计时。可以添加考试、比赛或截止日期，欢迎页与侧栏会实时显示最近一项。</div>';
  return `<div class="stats-section" id="countdownSection">
    <div class="stats-section-head">
      <h3>倒计时</h3>
      <button type="button" class="btn btn-ghost btn-sm" data-countdown-action="new">＋ 新建倒计时</button>
    </div>
    ${list}
  </div>`;
}

function tickCountdowns() {
  const now = Date.now();
  document.querySelectorAll('[data-countdown-clock]').forEach(clock => {
    const item = countdowns.find(entry => entry.id === clock.dataset.countdownClock);
    if (!item) return;
    const remaining = item.targetAt - now;
    if (remaining <= 0) {
      if (!clock.classList.contains('ended')) {
        clock.classList.add('ended');
        clock.innerHTML = '<span class="cd-ended">已到达</span>';
      }
      return;
    }
    const parts = countdownParts(remaining);
    const set = (key, value) => {
      const node = clock.querySelector(`[data-cd="${key}"]`);
      if (node) node.textContent = value;
    };
    set('days', String(parts.days));
    set('hours', String(parts.hours).padStart(2, '0'));
    set('minutes', String(parts.minutes).padStart(2, '0'));
    set('seconds', String(parts.seconds).padStart(2, '0'));
  });
}

function startCountdownTimer() {
  if (countdownTimer) return;
  countdownTimer = setInterval(tickCountdowns, 1000);
}

function renderSidebarCountdown() {
  const el = document.getElementById('sidebarCountdown');
  if (!el) return;
  const nearest = nearestCountdown();
  if (!nearest) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  el.hidden = false;
  el.title = `距离「${nearest.title}」还有 · 点击查看全部倒计时`;
  el.innerHTML = `<span class="sc-icon">⏳</span><span class="sc-title">${escapeHtml(nearest.title)}</span>${countdownClockHtml(nearest, true)}`;
  tickCountdowns();
}

function renderCountdownUi() {
  renderSidebarCountdown();
  renderWelcome();
  if (document.getElementById('tab-stats')?.classList.contains('active')) renderStats();
  tickCountdowns();
}

function openCountdownDialog(options = {}) {
  const overlay = document.getElementById('countdownDialogOverlay');
  const title = document.getElementById('countdownDialogTitle');
  const titleInput = document.getElementById('countdownTitleInput');
  const targetInput = document.getElementById('countdownTargetInput');
  const status = document.getElementById('countdownDialogStatus');
  if (!overlay || !titleInput || !targetInput) return;
  const item = options.id ? countdowns.find(entry => entry.id === options.id) : null;
  countdownDialog = { id: item ? item.id : null };
  if (title) title.textContent = item ? '编辑倒计时' : '新建倒计时';
  if (status) status.textContent = '';
  titleInput.value = item ? item.title : '';
  if (item) {
    targetInput.value = formatDateTimeLocal(item.targetAt);
  } else {
    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 7);
    defaultDate.setHours(9, 0, 0, 0);
    targetInput.value = formatDateTimeLocal(defaultDate.getTime());
  }
  overlay.classList.add('show');
  setTimeout(() => titleInput.focus(), 0);
}

function closeCountdownDialog() {
  document.getElementById('countdownDialogOverlay')?.classList.remove('show');
  countdownDialog = null;
}

function saveCountdownDialog() {
  if (!countdownDialog) return;
  const titleInput = document.getElementById('countdownTitleInput');
  const targetInput = document.getElementById('countdownTargetInput');
  const status = document.getElementById('countdownDialogStatus');
  const title = String(titleInput?.value || '').trim();
  if (!title) {
    if (status) status.textContent = '请输入倒计时名称';
    titleInput?.focus();
    return;
  }
  if (title.length > 40) {
    if (status) status.textContent = '名称不能超过 40 个字符';
    return;
  }
  const targetAt = targetInput?.value ? new Date(targetInput.value).getTime() : NaN;
  if (!Number.isFinite(targetAt)) {
    if (status) status.textContent = '请选择有效的目标时间';
    targetInput?.focus();
    return;
  }
  if (countdownDialog.id) {
    const item = countdowns.find(entry => entry.id === countdownDialog.id);
    if (!item) {
      closeCountdownDialog();
      return;
    }
    item.title = title;
    item.targetAt = targetAt;
    showToast(`倒计时「${title}」已更新`, 'success');
  } else {
    const id = `cd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    countdowns.push({ id, title, targetAt, createdAt: Date.now() });
    showToast(`已创建倒计时「${title}」`, 'success');
  }
  saveCountdowns();
  closeCountdownDialog();
  renderCountdownUi();
}

function deleteCountdown(id) {
  const item = countdowns.find(entry => entry.id === id);
  if (!item) return;
  if (!confirm(`确定删除倒计时「${item.title}」吗？`)) return;
  countdowns = countdowns.filter(entry => entry.id !== id);
  saveCountdowns();
  renderCountdownUi();
  showToast(`已删除倒计时「${item.title}」`, 'success');
}

function jumpToStatsTab() {
  const statsTab = document.querySelector('.tab[data-tab="stats"]');
  if (statsTab && !statsTab.classList.contains('active')) statsTab.click();
  else if (document.getElementById('tab-stats')?.classList.contains('active')) renderStats();
}

function jumpToCountdownSection() {
  jumpToStatsTab();
  requestAnimationFrame(() => {
    document.getElementById('countdownSection')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  });
}

function handleCountdownAction(action, id) {
  if (action === 'new') openCountdownDialog();
  else if (action === 'edit') openCountdownDialog({ id });
  else if (action === 'delete') deleteCountdown(id);
  else if (action === 'manage') jumpToCountdownSection();
}

// ===== 欢迎页（快捷操作 + 继续上次）=====
function formatVideoTime(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function latestSubmissionProblem() {
  const all = safeJsonParse(localStorage.getItem('att-submissions'), {});
  if (!all || typeof all !== 'object') return null;
  let bestId = null;
  let bestAt = -1;
  for (const [id, subs] of Object.entries(all)) {
    if (!Array.isArray(subs) || !subs.length) continue;
    for (const sub of subs) {
      const at = Number(sub?.at) || 0;
      if (at > bestAt) { bestAt = at; bestId = Number(id); }
    }
  }
  if (bestId === null) return null;
  return state.problems.find(p => p.id === bestId) || null;
}

function renderWelcome() {
  const welcome = document.getElementById('welcome');
  if (!welcome) return;
  const continueReading = window.ATTLibrary?.getContinueReading?.() || null;
  const continueWatching = window.ATTLibrary?.getContinueWatching?.() || null;
  const lastProblem = latestSubmissionProblem();
  const recent = [];
  if (lastProblem) {
    recent.push(`<button type="button" class="welcome-recent-item" data-welcome-action="continue-problem" data-id="${lastProblem.id}">
      <span class="welcome-recent-tag">继续做题</span>
      <span class="welcome-recent-title">${String(lastProblem.id).padStart(3, '0')}. ${escapeHtml(lastProblem.title)}</span>
      <span class="welcome-recent-go">打开 →</span>
    </button>`);
  }
  if (continueReading?.ebook) {
    const totalUnits = continueReading.total || continueReading.ebook.chapterCount || '?';
    const unit = continueReading.unit || '章';
    const chapterLabel = `第 ${(continueReading.index ?? continueReading.chapter) + 1} / ${totalUnits} ${unit}`;
    recent.push(`<button type="button" class="welcome-recent-item" data-welcome-action="continue-ebook" data-id="${escapeHtml(continueReading.ebook.id)}">
      <span class="welcome-recent-tag green">继续阅读</span>
      <span class="welcome-recent-title">《${escapeHtml(continueReading.ebook.title)}》 · ${chapterLabel}${continueReading.percent ? ` · ${continueReading.percent}%` : ''}</span>
      <span class="welcome-recent-go">打开 →</span>
    </button>`);
  }
  if (continueWatching?.video) {
    const watching = continueWatching;
    const progressText = watching.finished
      ? '已看完'
      : `看到 ${formatVideoTime(watching.position)} / ${watching.duration ? formatVideoTime(watching.duration) : '?'} · ${watching.percent}%`;
    recent.push(`<button type="button" class="welcome-recent-item" data-welcome-action="continue-video" data-id="${escapeHtml(watching.video.id)}">
      <span class="welcome-recent-tag purple">继续观看</span>
      <span class="welcome-recent-title">🎬 ${escapeHtml(watching.video.title)} · ${progressText}</span>
      <span class="welcome-recent-go">打开 →</span>
    </button>`);
  }
  welcome.innerHTML = `
    <div class="welcome-logo">AT</div>
    <h2>欢迎使用 Algorithm <span>Training</span></h2>
    <p class="welcome-sub">从左侧资料库选择题目、电子书或视频；也可以先爬取题目并直接指定保存到某个文件夹。</p>
    ${countdownWelcomeHtml()}
    <button type="button" class="welcome-activity" data-welcome-action="stats" title="查看学习热力图与详细统计">
      <span>${escapeHtml(activitySummaryText())}</span>
      <span class="welcome-activity-go">查看热力图 →</span>
    </button>
    <div class="welcome-actions">
      <button type="button" class="welcome-action" data-welcome-action="random">
        <span class="welcome-action-icon">🎲</span>
        <span class="welcome-action-title">随机一题</span>
        <span class="welcome-action-desc">${state.problems.length ? `从 ${state.problems.length} 题中抽一题` : '题库为空，可先爬取题目'}</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="crawl">
        <span class="welcome-action-icon">🕸</span>
        <span class="welcome-action-title">爬取题目</span>
        <span class="welcome-action-desc">洛谷 / Codeforces，可指定文件夹</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="import-ebook">
        <span class="welcome-action-icon">📚</span>
        <span class="welcome-action-title">导入电子书</span>
        <span class="welcome-action-desc">EPUB / PDF / TXT / Markdown / HTML</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="import-video">
        <span class="welcome-action-icon">🎬</span>
        <span class="welcome-action-title">导入视频</span>
        <span class="welcome-action-desc">MP4 / WebM / OGV / MOV，可放进文件夹</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="new-folder">
        <span class="welcome-action-icon">📁</span>
        <span class="welcome-action-title">新建文件夹</span>
        <span class="welcome-action-desc">给题目、电子书和视频分类</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="stats">
        <span class="welcome-action-icon">📊</span>
        <span class="welcome-action-title">学习统计</span>
        <span class="welcome-action-desc">热力图 · 倒计时 · 文件夹进度</span>
      </button>
    </div>
    ${recent.length ? `<div class="welcome-recent"><div class="welcome-recent-head">继续上次</div>${recent.join('')}</div>` : ''}
    <p class="welcome-foot">提交 / 评测 / AI 使用本机服务；网页版可通过 <b>start.bat</b> 启动</p>
  `;
  tickCountdowns();
}

function handleWelcomeClick(event) {
  const button = event.target?.closest?.('[data-welcome-action]');
  if (!button) return;
  const action = button.dataset.welcomeAction;
  if (action === 'random') pickRandomProblem();
  else if (action === 'crawl') document.querySelector('.tab[data-tab="crawl"]')?.click();
  else if (action === 'import-ebook') document.getElementById('btnImportEbook')?.click();
  else if (action === 'import-video') document.getElementById('btnImportVideo')?.click();
  else if (action === 'new-folder') window.ATTLibrary?.openFolderDialog?.({ mode: 'new', parentId: null });
  else if (action === 'stats') jumpToStatsTab();
  else if (action === 'countdown-new') openCountdownDialog();
  else if (action === 'countdown-manage') jumpToCountdownSection();
  else if (action === 'continue-problem') {
    const problem = state.problems.find(p => p.id === Number(button.dataset.id));
    if (problem) {
      window.ATTLibrary?.revealProblem?.(problem.id);
      selectProblem(problem);
    }
  } else if (action === 'continue-ebook') {
    window.ATTLibrary?.openEbookById?.(button.dataset.id);
  } else if (action === 'continue-video') {
    window.ATTLibrary?.openVideoById?.(button.dataset.id);
  }
}

// ===== 爬取题目保存目标文件夹 =====
const CRAWL_TARGET_KEY = 'att-crawl-target-folder';
const CRAWL_NEW_FOLDER_VALUE = '__new__';

function getCrawlTargetFolderId() {
  const folders = window.ATTLibrary?.listFolders?.() || [];
  const saved = localStorage.getItem(CRAWL_TARGET_KEY);
  if (saved !== null) {
    if (!saved) return null;
    if (folders.some(folder => folder.id === saved)) return saved;
  }
  const selected = window.ATTLibrary?.getSelectedFolderId?.();
  if (selected && folders.some(folder => folder.id === selected)) return selected;
  return null;
}

function crawlTargetLabel(folderId) {
  if (!folderId) return '未分类';
  const folder = (window.ATTLibrary?.listFolders?.() || []).find(item => item.id === folderId);
  return folder?.path || '未分类';
}

function currentCrawlTarget() {
  const select = document.getElementById('crawlTargetFolder');
  const value = select?.value;
  if (value && value !== CRAWL_NEW_FOLDER_VALUE) return { id: value, label: crawlTargetLabel(value) };
  const fallback = getCrawlTargetFolderId();
  return { id: fallback, label: crawlTargetLabel(fallback) };
}

function updateCrawlTargetHint() {
  const select = document.getElementById('crawlTargetFolder');
  const hint = document.getElementById('crawlTargetHint');
  if (!select || !hint) return;
  if (select.value === CRAWL_NEW_FOLDER_VALUE) {
    hint.textContent = '创建新文件夹并设为保存位置';
    return;
  }
  const folderId = select.value || null;
  hint.textContent = folderId
    ? `加入题库时自动放入「${crawlTargetLabel(folderId)}」`
    : '加入题库时不归入文件夹（可在左侧拖拽分类）';
}

function updateCrawlTargetNotes() {
  const label = crawlTargetLabel(currentCrawlTarget().id);
  document.querySelectorAll('.crawl-target-note').forEach(el => {
    el.textContent = `保存到：📁 ${label}`;
  });
}

function refreshCrawlFolderSelect(preferredId) {
  const select = document.getElementById('crawlTargetFolder');
  if (!select) return;
  const folders = window.ATTLibrary?.listFolders?.() || [];
  let target = preferredId === undefined ? getCrawlTargetFolderId() : (preferredId || null);
  if (target && !folders.some(folder => folder.id === target)) target = null;
  const options = ['<option value="">📥 未分类</option>'];
  for (const folder of folders) {
    const indent = folder.depth > 0 ? `${'　'.repeat(folder.depth)}└ ` : '';
    options.push(`<option value="${escapeAttr(folder.id)}">📁 ${escapeHtml(indent + folder.path)}</option>`);
  }
  options.push(`<option value="${CRAWL_NEW_FOLDER_VALUE}">＋ 新建文件夹…</option>`);
  select.innerHTML = options.join('');
  select.value = target || '';
  try { localStorage.setItem(CRAWL_TARGET_KEY, target || ''); } catch (e) { /* ignore */ }
  updateCrawlTargetHint();
  updateCrawlTargetNotes();
}

function handleCrawlTargetChange(event) {
  const select = event.target;
  const value = select.value;
  if (value === CRAWL_NEW_FOLDER_VALUE) {
    select.value = getCrawlTargetFolderId() || '';
    updateCrawlTargetHint();
    window.ATTLibrary?.openFolderDialog?.({
      mode: 'new',
      parentId: null,
      title: '新建文件夹',
      hint: '创建后会立即设为爬取题目的保存位置。',
      keepSelection: true,
      onCreated: (folder) => {
        try { localStorage.setItem(CRAWL_TARGET_KEY, folder.id); } catch (e) { /* ignore */ }
        refreshCrawlFolderSelect(folder.id);
        showToast(`已新建文件夹「${folder.name}」，爬取题目将保存到这里`, 'success');
      },
    });
    return;
  }
  try { localStorage.setItem(CRAWL_TARGET_KEY, value); } catch (e) { /* ignore */ }
  updateCrawlTargetHint();
  updateCrawlTargetNotes();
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
  const activeDiff = document.querySelector('.filter-btn[data-diff].active')?.dataset.diff || 'all';
  let base = state.problems;
  if (activeDiff !== 'all') {
    const filtered = base.filter(p => p.difficulty === activeDiff);
    if (filtered.length) base = filtered;
    else {
      document.querySelectorAll('.filter-btn[data-diff]').forEach(b => b.classList.toggle('active', b.dataset.diff === 'all'));
      state.filter = 'all';
    }
  }
  const isSolved = p => !!(state.progress[p.id] || {}).solved;
  const isAttempted = p => !!(state.progress[p.id] || {}).attempted;
  const notWritten = base.filter(p => !isSolved(p) && !isAttempted(p));
  const unsolved = base.filter(p => !isSolved(p));
  let pool, label;
  if (notWritten.length) { pool = notWritten; label = `还剩「没写过」${notWritten.length} 题`; }
  else if (unsolved.length) { pool = unsolved; label = `「没写过」的已抽完，退抽未AC共 ${unsolved.length} 题`; }
  else { showToast('🎉 当前范围内所有题目都已通过，没有可抽的题了', 'success'); return; }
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

function setLLMStatus(message, tone) {
  const el = document.getElementById('llmStatus');
  el.textContent = message;
  el.style.color = `var(--${tone})`;
}

function getLLMConfig(saved = false) {
  const config = {};
  for (const [field, { input, storage }] of Object.entries(llmFields)) {
    config[field] = saved ? localStorage.getItem(storage) : document.getElementById(input).value.trim();
  }
  const provider = Object.hasOwn(llmPresets, config.provider) ? config.provider : 'openai';
  const preset = llmPresets[provider];
  const temperature = parseFloat(config.temperature);
  return {
    provider, apiKey: config.apiKey || '',
    baseUrl: config.baseUrl ?? preset.baseUrl, model: config.model ?? preset.model,
    temperature: Number.isFinite(temperature) ? temperature : 0.7,
    anthropic: provider === 'anthropic',
  };
}

function validateLLMConfig(config, requireModel = true) {
  if (!config.apiKey && config.provider !== 'custom') return '请填写 API Key';
  try {
    const url = new URL(config.baseUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return 'Base URL 必须使用 HTTP 或 HTTPS';
  } catch (e) {
    return '请填写有效的 Base URL';
  }
  if (requireModel && !config.model) return '请填写 Model';
  return '';
}

function requestLLM(type, config, waitingText, offlineText) {
  const id = ++msgId;
  state.llmStatusRequestId = id;
  if (!sendWS({ type, id, ...config })) {
    delete state.llmRequests[type];
    setLLMStatus(offlineText, 'yellow');
    return;
  }
  state.llmRequests[type] = id;
  setLLMStatus(waitingText, 'yellow');
}

function syncLLMConfig(config) {
  requestLLM('set-llm-config', config, '已保存在浏览器，正在同步…', '已保存在浏览器，连接后同步');
}

function setupLLMSettings() {
  const config = getLLMConfig(true);
  for (const [field, { input }] of Object.entries(llmFields)) {
    document.getElementById(input).value = String(config[field]);
  }
  setLLMStatus(config.apiKey || (config.provider === 'custom' && config.baseUrl && config.model)
    ? '已保存在浏览器，等待连接' : '将使用评测服务配置', 'fg3');

  const provider = document.getElementById('llmProvider');
  const discardStatus = () => {
    delete state.llmRequests['llm-test'];
    delete state.llmRequests['llm-list-models'];
    state.llmStatusRequestId = null;
    setLLMStatus('配置已修改，当前表单可用于测试或造数据', 'fg3');
  };
  provider.onchange = () => {
    const preset = llmPresets[provider.value];
    document.getElementById('llmBaseUrl').value = preset.baseUrl;
    document.getElementById('llmModel').value = preset.model;
    document.getElementById('llmModelList').replaceChildren();
    discardStatus();
  };
  for (const { input } of Object.values(llmFields)) {
    if (input !== 'llmProvider') document.getElementById(input).oninput = discardStatus;
  }
  document.getElementById('btnSaveLLM').onclick = () => {
    const updated = getLLMConfig();
    if (updated.apiKey || updated.provider === 'custom') {
      const error = validateLLMConfig(updated);
      if (error) { setLLMStatus(error, 'red'); return; }
    }
    for (const [field, { storage }] of Object.entries(llmFields)) localStorage.setItem(storage, String(updated[field]));
    syncLLMConfig(updated);
  };
  document.getElementById('btnTestLLM').onclick = () => {
    const updated = getLLMConfig();
    const error = validateLLMConfig(updated);
    if (error) { setLLMStatus(error, 'red'); return; }
    requestLLM('llm-test', updated, '测试中…', '评测服务未连接，无法测试');
  };
  document.getElementById('btnListModels').onclick = () => {
    const updated = getLLMConfig();
    const error = validateLLMConfig(updated, false);
    if (error) { setLLMStatus(error, 'red'); return; }
    requestLLM('llm-list-models', updated, '正在拉取模型…', '评测服务未连接，无法拉取模型');
  };
}

function handleLLMResponse(msg, requestType) {
  if (msg.id !== state.llmRequests[requestType]) return;
  delete state.llmRequests[requestType];
  if (msg.id !== state.llmStatusRequestId) return;
  if (msg.error || msg.ok === false) {
    setLLMStatus(msg.error || '请求失败', 'red');
    return;
  }
  if (requestType === 'set-llm-config') {
    setLLMStatus(msg.model ? `已同步到评测服务（${msg.model}）` : '已同步，将使用评测服务配置', 'green');
  } else if (requestType === 'llm-test') {
    setLLMStatus(`连接成功（${msg.model}，${msg.latency} ms），造数据可使用当前配置`, 'green');
  } else {
    const models = Array.isArray(msg.models) ? msg.models : [];
    const names = models.map(model => typeof model === 'string' ? model : model?.id || model?.name)
      .filter(name => typeof name === 'string' && name).slice(0, 200);
    const options = names.map(name => {
      const option = document.createElement('option');
      option.value = name;
      return option;
    });
    document.getElementById('llmModelList').replaceChildren(...options);
    const input = document.getElementById('llmModel');
    if (names.length && !input.value.trim()) input.value = names[0];
    if (names.length) input.focus();
    setLLMStatus(names.length ? `已拉取 ${names.length} 个模型` : '服务没有返回可选模型', names.length ? 'green' : 'yellow');
  }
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
      const msg = JSON.parse(event.data);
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
}

// —— AI 造数据（仅用于「爬取」页获取的题目）：题面+已有样例交给模型，生成后服务端落盘 testdata/，提交时取用 ——
function startAIGeneration(problem) {
  if ([...state.pendingAI.values()].some(request => request.problem.id === problem.id)) {
    showToast('这道题正在生成测试数据');
    return;
  }
  const tests = generatedTestCases(problem.tests);
  const request = { problem, tests };
  const config = getLLMConfig();
  const useForm = config.apiKey || config.provider === 'custom';
  if (useForm) {
    const error = validateLLMConfig(config);
    if (error) {
      setAIStatus(request, 'AI 生成失败：' + error, 'red');
      return;
    }
  }
  const id = ++msgId;
  const message = { type: 'generate-tests', id, problem: { ...problem, tests } };
  if (useForm) message.llmConfig = config;
  if (!sendWS(message)) {
    setAIStatus(request, '评测服务未连接或发送失败，连接后重试', 'red');
    return;
  }
  state.pendingAI.set(id, request);
  setAIStatus(request, 'AI 正在生成测试数据…', 'yellow');
}

function setAIStatus(request, text, tone) {
  if (crawledProblem !== request.problem) return;
  const status = document.getElementById('agentStatus');
  status.textContent = text;
  status.style.color = `var(--${tone})`;
}

function clearAIRequests() {
  for (const request of state.pendingAI.values()) {
    setAIStatus(request, '评测服务已断开，连接后重新生成', 'red');
  }
  state.pendingAI.clear();
  batchAIQueue = [];
  if (batchAIInFlight !== null) {
    const active = crawledBatch[batchAIInFlight];
    if (active) {
      active.status = 'error';
      active.statusText = '评测服务已断开，连接后重新生成';
      active.tone = 'red';
      updateBatchCard(batchAIInFlight);
    }
    batchAIInFlight = null;
  }
  crawledBatch.forEach((item, index) => {
    if (item.status !== 'queued') return;
    item.status = 'idle';
    item.statusText = '等待生成已取消';
    item.tone = 'fg3';
    updateBatchCard(index);
  });
  if (crawledBatch.length) renderBatchActions();
  const syncing = state.llmStatusRequestId === state.llmRequests['set-llm-config'];
  if (Object.values(state.llmRequests).includes(state.llmStatusRequestId)) {
    setLLMStatus(syncing ? '已保存在浏览器，连接后同步' : '评测服务已断开，连接后重试', 'yellow');
  }
  state.llmRequests = {};
  state.llmStatusRequestId = null;
  state.crawlRequestId = null;
  document.getElementById('crawlProgress').style.display = 'none';
}

function generatedTestCases(tests) {
  return Array.isArray(tests)
    ? tests.filter(test => test && typeof test.input === 'string' && typeof test.output === 'string')
    : [];
}

function applyGeneratedTests(problem, tests, judgeTests) {
  setJudgeTests(problem, judgeTests);
  problem.tests = [...(problem.tests || []), ...tests.slice(0, 2)
    .map(test => ({ ...test, _custom: true, _generated: true }))];
  persistCustomTests(problem);
  if (state.currentProblem?.id === problem.id) renderSamples();
}

function handleAIMessage(msg) {
  const request = state.pendingAI.get(msg.id);
  if (!request) return;
  if (request.batchIndex !== undefined) {
    handleBatchAIMessage(request, msg);
    return;
  }
  if (msg.type === 'agent-progress') {
    setAIStatus(request, msg.message || 'AI 正在生成测试数据…', 'yellow');
    return;
  }
  state.pendingAI.delete(msg.id);
  const tests = generatedTestCases(msg.tests);
  if (msg.error || !tests.length) {
    setAIStatus(request, 'AI 生成失败：' + (msg.error || '模型没有返回有效用例'), 'red');
    return;
  }
  const returnedJudgeTests = generatedTestCases(msg.judgeTests);
  const judgeTests = returnedJudgeTests.length ? returnedJudgeTests : [...request.tests, ...tests];
  try {
    const added = state.problems.find(p => p.id === request.problem.id && p.source_url === request.problem.source_url);
    if (added) applyGeneratedTests(added, tests, judgeTests);
    if (request.problem === crawledProblem) {
      agentGeneratedTests = judgeTests;
      document.getElementById('crawlActions').innerHTML =
        `<button type="button" class="btn btn-green" data-crawl-action="add">加入题库（${judgeTests.length} 组用例）</button>
         <span class="crawl-target-note">保存到：📁 ${escapeHtml(crawlTargetLabel(getCrawlTargetFolderId()))}</span>`;
      document.getElementById('agentActions').innerHTML =
        '<button type="button" class="btn btn-ghost" data-crawl-action="ai">重新生成</button>';
    }
    setAIStatus(request, `已生成 ${tests.length} 组用例，判题共 ${judgeTests.length} 组${msg.savedTo ? '，已存入本地评测服务' : ''}`, 'green');
  } catch (e) {
    setAIStatus(request, '生成完成，但保存浏览器数据失败：' + e.message, 'red');
  }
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
}

// ===== Stats =====
function renderFolderStatsHtml() {
  const rows = window.ATTLibrary?.getFolderStats?.() || [];
  if (!rows.length) return '';
  const items = rows.map(row => {
    const pct = row.problemCount ? Math.round(row.solvedCount / row.problemCount * 100) : 0;
    const indent = row.depth > 0 ? `<span class="folder-stat-indent">${'　'.repeat(row.depth)}└ </span>` : '';
    return `<button type="button" class="folder-stat-row" data-stat-folder="${escapeAttr(row.id)}" title="点击在左侧资料库中查看「${escapeAttr(row.path)}」">
      <span class="folder-stat-name">${indent}📁 ${escapeHtml(row.name)}</span>
      <span class="folder-stat-meta">${row.problemCount} 题${row.ebookCount ? ` · ${row.ebookCount} 本` : ''}${row.videoCount ? ` · ${row.videoCount} 个视频` : ''}</span>
      <span class="folder-stat-track"><span class="folder-stat-fill" style="width:${pct}%"></span></span>
      <span class="folder-stat-count">${row.problemCount ? `${row.solvedCount}/${row.problemCount}` : '—'}</span>
    </button>`;
  }).join('');
  return `<div class="stats-section">
    <h3>资料库文件夹进度</h3>
    <p class="stats-section-hint">包含子文件夹；点击任意文件夹可跳转到左侧资料库查看。</p>
    <div class="folder-stat-list">${items}</div>
  </div>`;
}

function renderStats() {
  const content = document.getElementById('statsContent');
  const total = state.problems.length;
  const solved = state.problems.filter(p => state.progress[p.id]?.solved).length;
  const attempted = state.problems.filter(p => state.progress[p.id]?.attempted).length;
  
  const easyTotal = state.problems.filter(p => p.difficulty === 'easy').length;
  const easySolved = state.problems.filter(p => p.difficulty === 'easy' && state.progress[p.id]?.solved).length;
  const medTotal = state.problems.filter(p => p.difficulty === 'medium').length;
  const medSolved = state.problems.filter(p => p.difficulty === 'medium' && state.progress[p.id]?.solved).length;
  const hardTotal = state.problems.filter(p => p.difficulty === 'hard').length;
  const hardSolved = state.problems.filter(p => p.difficulty === 'hard' && state.progress[p.id]?.solved).length;
  
  // Tag stats
  const tagMap = Object.create(null);
  state.problems.forEach(p => {
    (Array.isArray(p.tags) ? p.tags : []).forEach(t => {
      if (!tagMap[t]) tagMap[t] = { total: 0, solved: 0 };
      tagMap[t].total++;
      if (state.progress[p.id]?.solved) tagMap[t].solved++;
    });
  });
  const tags = Object.entries(tagMap).sort((a,b) => b[1].solved - a[1].solved);
  
  const easyPct = easyTotal ? Math.round(easySolved / easyTotal * 100) : 0;
  const medPct = medTotal ? Math.round(medSolved / medTotal * 100) : 0;
  const hardPct = hardTotal ? Math.round(hardSolved / hardTotal * 100) : 0;
  
  content.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card green">
        <div class="stat-value">${solved}</div>
        <div class="stat-label">已通过</div>
      </div>
      <div class="stat-card yellow">
        <div class="stat-value">${attempted}</div>
        <div class="stat-label">已尝试</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${total}</div>
        <div class="stat-label">总题数</div>
      </div>
      <div class="stat-card green">
        <div class="stat-value">${total ? Math.round(solved / total * 100) : 0}%</div>
        <div class="stat-label">总通过率</div>
      </div>
    </div>
    
    ${renderHeatmapSection()}
    ${renderCountdownSection()}
    
    <div class="stats-section">
      <h3>难度进度</h3>
      <div class="diff-list">
        <div class="diff-row">
          <span class="diff-name easy">简单</span>
          <div class="diff-track"><div class="diff-fill easy" style="width:${easyPct}%"></div></div>
          <span class="diff-count">${easySolved}/${easyTotal}</span>
        </div>
        <div class="diff-row">
          <span class="diff-name medium">中等</span>
          <div class="diff-track"><div class="diff-fill medium" style="width:${medPct}%"></div></div>
          <span class="diff-count">${medSolved}/${medTotal}</span>
        </div>
        <div class="diff-row">
          <span class="diff-name hard">困难</span>
          <div class="diff-track"><div class="diff-fill hard" style="width:${hardPct}%"></div></div>
          <span class="diff-count">${hardSolved}/${hardTotal}</span>
        </div>
      </div>
    </div>
    
    ${renderFolderStatsHtml()}
    
    <div class="stats-section">
      <h3>标签统计</h3>
      <div class="tag-cloud">
        ${tags.map(([tag, s]) => 
          `<div class="tag-item">${escapeHtml(tag)} <span class="count">${s.solved}/${s.total}</span></div>`
        ).join('')}
      </div>
    </div>
  `;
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

function handleImport() {
  const importFile = document.getElementById('importFile');
  const file = importFile.files[0];
  if (!file) return;
  importFile.value = '';
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const problems = JSON.parse(e.target.result);
      const added = mergeImportedProblems(problems);
      applyCustomTests(added);
      refreshProblemList();
      showToast(`已导入 ${added.length} 道题目，跳过 ${problems.length - added.length} 道重复题目`, 'success');
    } catch(err) {
      showToast('导入失败: ' + err.message, 'error');
    }
  };
  reader.onerror = () => showToast('无法读取题库文件', 'error');
  reader.readAsText(file);
}

function exportProgress() {
  const data = {
    progress: state.progress,
    exportDate: new Date().toISOString(),
    problemCount: state.problems.length,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `att-progress-${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('进度已导出', 'success');
}

// ===== Crawl Functions =====
let crawledProblem = null;
let agentGeneratedTests = [];
let crawledBatch = [];
let batchAIQueue = [];
let batchAIInFlight = null;

function requestCrawl(message) {
  const id = ++msgId;
  if (!sendWS({ ...message, id })) return;
  state.crawlRequestId = id;
  document.getElementById('crawlProgress').style.display = 'flex';
  document.getElementById('crawlProgressText').textContent = '正在读取题目…';
}

function prepareCrawledProblem(problem, usedIds) {
  let id = problem.id;
  if (!Number.isSafeInteger(id) || id <= 0 || usedIds.has(id)) {
    id = Date.now();
    while (usedIds.has(id)) id++;
  }
  usedIds.add(id);
  return { ...problem, id };
}

function displayCrawlResult(msg) {
  const section = document.getElementById('crawlResultSection');
  const body = document.getElementById('crawlResultBody');
  const actions = document.getElementById('crawlActions');
  const title = document.getElementById('crawlResultTitle');
  const agentSection = document.getElementById('agentSection');

  section.style.display = 'block';
  agentSection.style.display = 'none';
  crawledProblem = null;
  agentGeneratedTests = [];
  crawledBatch = [];
  batchAIQueue = [];
  batchAIInFlight = null;

  // 批量结果
  if (msg.problems && Array.isArray(msg.problems)) {
    title.textContent = `(${msg.problems.length} 道题目)`;
    const usedIds = new Set(state.problems.map(p => p.id));
    crawledBatch = msg.problems.map(problem => {
      const existing = problem.source_url
        ? state.problems.find(p => p.source_url === problem.source_url) : null;
      const prepared = existing ? { ...problem, id: existing.id } : prepareCrawledProblem(problem, usedIds);
      const official = generatedTestCases(prepared.tests);
      return {
        problem: prepared,
        officialTests: official,
        allTests: official,
        status: 'idle',
        statusText: official.length
          ? `已含 ${official.length} 组自带样例，可点击「AI 造数据」补充`
          : '无自带样例，可点击「AI 造数据」生成',
        tone: 'fg3',
      };
    });
    renderCrawledBatch();
    renderBatchActions();
    return;
  }

  // 单题结果
  title.textContent = '';
  const diffMap = { easy: '简单', medium: '中等', hard: '困难' };
  const diffClass = msg.difficulty || 'medium';
  const sourceLink = problemSourceLink(msg.source_url);
  body.innerHTML = `<div class="crawl-problem-card">
    <div class="cp-title">${escapeHtml(msg.title)}</div>
    <div class="cp-meta"><span class="badge ${diffClass}">${diffMap[diffClass] || '中等'}</span> ${msg.tags?.map(t=>`<span class="badge tag">${escapeHtml(t)}</span>`).join('') || ''}</div>
    ${sourceLink ? `<div class="cp-source">${sourceLink}</div>` : ''}
    <div class="cp-desc">${escapeHtml((msg.description || '').substring(0, 500))}${(msg.description||'').length > 500 ? '...' : ''}</div>
  </div>`;

  if (msg.source_url && state.problems.some(p => p.source_url === msg.source_url)) {
    const existing = state.problems.find(p => p.source_url === msg.source_url);
    const folderInfo = window.ATTLibrary?.getProblemFolder?.(existing.id);
    const folderLabel = folderInfo?.path || '未分类';
    actions.innerHTML = `<span class="crawl-existing-note">该题已在题库中 · 当前文件夹：📁 ${escapeHtml(folderLabel)}</span>
      <button type="button" class="btn btn-ghost" data-crawl-action="open-existing" data-id="${existing.id}">打开该题</button>`;
    return;
  }
  const usedIds = new Set(state.problems.map(p => p.id));
  const alreadyGenerating = [...state.pendingAI.values()].find(request =>
    msg.source_url && request.problem.source_url === msg.source_url);
  for (const request of state.pendingAI.values()) usedIds.add(request.problem.id);
  // 在 AI 生成前分配 ID，保证服务端测试数据与题库使用同一个 ID。
  crawledProblem = alreadyGenerating?.problem ?? prepareCrawledProblem(msg, usedIds);

  if (msg.tests && msg.tests.length > 0) {
    // 已带样例（如洛谷官方样例）
    agentGeneratedTests = [];
    actions.innerHTML = `<button type="button" class="btn btn-green" data-crawl-action="add">加入题库 (${msg.tests.length} 组用例)</button>
      <button type="button" class="btn btn-ghost" data-crawl-action="ai">AI 补充造数据</button>
      <span class="crawl-target-note">保存到：📁 ${escapeHtml(crawlTargetLabel(getCrawlTargetFolderId()))}</span>`;
    agentSection.style.display = 'block';
    const status = document.getElementById('agentStatus');
    status.textContent = alreadyGenerating ? 'AI 正在生成测试数据…' : '已含官方样例，可直接加入题库';
    status.style.color = alreadyGenerating ? 'var(--yellow)' : 'var(--fg3)';
    document.getElementById('agentActions').innerHTML = '';
  } else {
    // 无样例 → 自动触发 AI 造数据（Codeforces 常见）
    actions.innerHTML = `<button type="button" class="btn btn-ghost" data-crawl-action="ai" title="手动重新生成">手动 AI 造数据</button>
      <span class="crawl-target-note">保存到：📁 ${escapeHtml(crawlTargetLabel(getCrawlTargetFolderId()))}</span>`;
    agentSection.style.display = 'block';
    const status = document.getElementById('agentStatus');
    status.textContent = '该题无自带样例';
    status.style.color = 'var(--fg3)';
    document.getElementById('agentActions').innerHTML = '';
    // 自动触发（带样例的题不自动）；
    if (alreadyGenerating) setAIStatus(alreadyGenerating, 'AI 正在生成测试数据…', 'yellow');
    else aiGenerateForCrawled();
  }
}

function renderCrawledBatch() {
  const body = document.getElementById('crawlResultBody');
  const diffMap = { easy: '简单', medium: '中等', hard: '困难' };
  body.innerHTML = crawledBatch.map((item, i) => {
    const p = item.problem;
    const diffClass = p.difficulty || 'medium';
    const desc = String(p.description || '');
    const sourceLink = problemSourceLink(p.source_url);
    const buttonLabel = item.status === 'done' ? '重新生成'
      : (item.status === 'error' ? '重试' : 'AI 造数据');
    return `<div class="crawl-problem-card" data-idx="${i}">
      <div class="cp-title">${String(i + 1)}. ${escapeHtml(p.title)}</div>
      <div class="cp-meta"><span class="badge ${diffClass}">${diffMap[diffClass] || '中等'}</span> ${(p.tags || []).map(t => `<span class="badge tag">${escapeHtml(t)}</span>`).join('')}${sourceLink ? ` <span class="cp-source-inline">${sourceLink}</span>` : ''}</div>
      <div class="cp-desc">${escapeHtml(desc.substring(0, 200))}${desc.length > 200 ? '...' : ''}</div>
      <div class="cp-ai-row">
        <span class="cp-ai-status" style="color:var(--${item.tone})">${escapeHtml(item.statusText)}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-crawl-action="ai-one" data-index="${i}">${buttonLabel}</button>
      </div>
    </div>`;
  }).join('');
}

function updateBatchCard(index) {
  const item = crawledBatch[index];
  const card = document.querySelector(`.crawl-problem-card[data-idx="${index}"]`);
  if (!item || !card) return;
  const status = card.querySelector('.cp-ai-status');
  if (status) {
    status.textContent = item.statusText;
    status.style.color = `var(--${item.tone})`;
  }
  const button = card.querySelector('[data-crawl-action="ai-one"]');
  if (button) {
    const busy = item.status === 'generating' || item.status === 'queued';
    button.disabled = busy;
    button.textContent = item.status === 'generating' ? '生成中…'
      : (item.status === 'queued' ? '等待中…'
        : (item.status === 'done' ? '重新生成' : (item.status === 'error' ? '重试' : 'AI 造数据')));
  }
}

function renderBatchActions() {
  const actions = document.getElementById('crawlActions');
  if (!actions || !crawledBatch.length) return;
  const total = crawledBatch.length;
  const active = batchAIQueue.length > 0 || batchAIInFlight !== null;
  const done = crawledBatch.filter(item => item.status === 'done').length;
  let label;
  if (active) label = `AI 造数据中 ${done}/${total}…`;
  else if (done === total) label = '全部重新生成（AI）';
  else if (done > 0) label = `AI 造数据（剩余 ${total - done} 题）`;
  else label = `AI 造数据（${total} 题）`;
  actions.innerHTML = `<button type="button" class="btn btn-green" data-crawl-action="add-batch">全部加入题库</button>
    <button type="button" class="btn btn-ghost" data-crawl-action="ai-batch" ${active ? 'disabled' : ''}>${label}</button>
    <span class="crawl-target-note">保存到：📁 ${escapeHtml(crawlTargetLabel(getCrawlTargetFolderId()))}</span>`;
}

function queueBatchAI(indices) {
  if (!crawledBatch.length) return;
  const config = getLLMConfig();
  const useForm = config.apiKey || config.provider === 'custom';
  if (useForm) {
    const error = validateLLMConfig(config);
    if (error) { showToast('AI 生成失败：' + error, 'error'); return; }
  }
  const targets = Array.isArray(indices)
    ? indices
    : crawledBatch.map((item, i) => (item.status === 'done' ? -1 : i)).filter(i => i >= 0);
  const queue = targets.length ? targets : crawledBatch.map((_, i) => i);
  let queued = 0;
  for (const index of queue) {
    const item = crawledBatch[index];
    if (!item || item.status === 'generating' || item.status === 'queued') continue;
    item.status = 'queued';
    item.statusText = '等待 AI 生成…';
    item.tone = 'yellow';
    batchAIQueue.push(index);
    updateBatchCard(index);
    queued++;
  }
  if (!queued) return;
  renderBatchActions();
  runNextBatchAI();
}

function runNextBatchAI() {
  if (batchAIInFlight !== null) return;
  const index = batchAIQueue.shift();
  if (index === undefined) { renderBatchActions(); return; }
  const item = crawledBatch[index];
  if (!item) { runNextBatchAI(); return; }
  item.status = 'generating';
  item.statusText = 'AI 正在生成测试数据…';
  item.tone = 'yellow';
  updateBatchCard(index);
  renderBatchActions();

  const tests = generatedTestCases(item.problem.tests);
  const request = { problem: item.problem, tests, batchIndex: index };
  const config = getLLMConfig();
  const useForm = config.apiKey || config.provider === 'custom';
  const id = ++msgId;
  const message = { type: 'generate-tests', id, problem: { ...item.problem, tests } };
  if (useForm) message.llmConfig = config;
  if (!sendWS(message)) {
    item.status = 'error';
    item.statusText = 'AI 生成失败：评测服务未连接或发送失败，连接后重试';
    item.tone = 'red';
    updateBatchCard(index);
    runNextBatchAI();
    return;
  }
  state.pendingAI.set(id, request);
  batchAIInFlight = index;
}

function handleBatchAIMessage(request, msg) {
  const index = request.batchIndex;
  const item = crawledBatch[index];
  if (msg.type === 'agent-progress') {
    if (item) {
      item.statusText = msg.message || 'AI 正在生成测试数据…';
      updateBatchCard(index);
    }
    return;
  }
  state.pendingAI.delete(msg.id);
  const finish = () => {
    if (batchAIInFlight === index) batchAIInFlight = null;
    renderBatchActions();
    runNextBatchAI();
  };
  const tests = generatedTestCases(msg.tests);
  if (msg.error || !tests.length) {
    if (item) {
      item.status = 'error';
      item.statusText = 'AI 生成失败：' + (msg.error || '模型没有返回有效用例');
      item.tone = 'red';
      updateBatchCard(index);
    }
    finish();
    return;
  }
  const returnedJudgeTests = generatedTestCases(msg.judgeTests);
  const judgeTests = returnedJudgeTests.length ? returnedJudgeTests : [...request.tests, ...tests];
  try {
    if (item) {
      item.allTests = judgeTests;
      item.status = 'done';
      item.statusText = `已生成 ${tests.length} 组用例，判题共 ${judgeTests.length} 组${msg.savedTo ? '，已存入本地评测服务' : ''}`;
      item.tone = 'green';
      updateBatchCard(index);
      const added = state.problems.find(p => p.id === item.problem.id && p.source_url === item.problem.source_url);
      if (added) applyGeneratedTests(added, tests, judgeTests);
    }
  } catch (e) {
    if (item) {
      item.status = 'error';
      item.statusText = '生成完成，但保存浏览器数据失败：' + e.message;
      item.tone = 'red';
      updateBatchCard(index);
    }
  }
  finish();
}

function aiGenerateForCrawled() {
  if (!crawledProblem) return;
  startAIGeneration(crawledProblem);
}

function addCrawledProblem() {
  if (!crawledProblem) return;
  // Agent 生成的用例（或官方样例+AI 合并）
  const allTests = agentGeneratedTests.length > 0 ? agentGeneratedTests : (crawledProblem.tests || []);
  const target = currentCrawlTarget();
  try {
    const [problem] = mergeImportedProblems([{
      ...crawledProblem, tests: allTests, _officialTests: crawledProblem.tests || [], _sampleCount: 2,
    }]);
    if (!problem) {
      showToast('该题或其编号已在题库中', 'error');
      return;
    }
    setJudgeTests(problem, allTests.map(t => ({ input: t.input, output: t.output })));
    if (target.id) window.ATTLibrary?.assignProblems?.([problem.id], target.id);
    applyCustomTests([problem]);
    refreshProblemList();
    const folderText = target.id ? `，已放入「${target.label}」` : '';
    showToast(`已加入题库: ${problem.title}（样例 ${problem.tests.length} / 隐藏集 ${allTests.length}）${folderText}`, 'success');
    document.querySelector('.tab[data-tab="problem"]').click();
    selectProblem(problem);
  } catch (e) {
    showToast('加入题库失败: ' + e.message, 'error');
  }
}

function addCrawledBatch() {
  if (!crawledBatch.length) { showToast('没有可加入的题目', 'error'); return; }
  const target = currentCrawlTarget();
  const payload = crawledBatch.map(item => {
    const official = generatedTestCases(item.problem.tests);
    const hasAI = item.status === 'done' && Array.isArray(item.allTests) && item.allTests.length > 0;
    const entry = { ...item.problem, tests: hasAI ? item.allTests : official };
    if (hasAI) {
      entry._officialTests = official;
      entry._sampleCount = Math.max(1, official.length);
    }
    return entry;
  });
  try {
    const added = mergeImportedProblems(payload);
    for (const item of crawledBatch) {
      if (item.status !== 'done' || !Array.isArray(item.allTests) || !item.allTests.length) continue;
      const targetProblem = state.problems.find(p => p.id === item.problem.id && p.source_url === item.problem.source_url);
      if (targetProblem) setJudgeTests(targetProblem, item.allTests.map(t => ({ input: t.input, output: t.output })));
    }
    if (target.id && added.length) window.ATTLibrary?.assignProblems?.(added.map(p => p.id), target.id);
    applyCustomTests(added);
    if (added.length) window.ATTLibrary?.revealProblem?.(added[0].id);
    refreshProblemList();
    const skipped = payload.length - added.length;
    const aiCount = crawledBatch.filter(item => item.status === 'done').length;
    const folderText = target.id && added.length ? `，已放入「${target.label}」` : '';
    showToast(`已加入 ${added.length} 道题目，跳过 ${skipped} 道重复题目${aiCount ? `（${aiCount} 题已含 AI 造数据）` : ''}${folderText}`, 'success');
  } catch (e) {
    showToast('加入题库失败: ' + e.message, 'error');
  }
}

// ===== Utils =====
function updateLineNumbers() {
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
  s2.addEventListener('mousedown', (e) => beginDrag('s2', e));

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

function safeJsonParse(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (e) {
    console.warn('读取本地数据失败，已使用默认值', e);
    return fallback;
  }
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeHttpUrl(value) {
  const url = String(value ?? '').trim();
  return /^https?:\/\//i.test(url) ? url : '';
}

// 原题链接：只接受 http(s) 地址，在新窗口/系统浏览器中打开
function problemSourceLink(url, label = '原题链接 ↗') {
  const safe = safeHttpUrl(url);
  if (!safe) return '';
  return `<a class="problem-source-link" href="${escapeAttr(safe)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(safe)}">${label}</a>`;
}

let toastTimer = null;
function showToast(msg, type) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast show ' + (type || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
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
  getLLMConfig: () => getLLMConfig(),
  validateLLMConfig,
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
