'use strict';

// ===== 爬取页：保存目标文件夹、爬取结果、AI 造数据队列 =====

// ===== 爬取题目保存目标文件夹 =====
const CRAWL_TARGET_KEY = 'att-crawl-target-folder';
const CRAWL_NEW_FOLDER_VALUE = '__new__';

function crawlCompatibleFolders() {
  return (window.ATTLibrary?.listFolders?.() || []).filter((folder) => !folder.builtin || folder.builtin === 'problem');
}

function getCrawlTargetFolderId() {
  const folders = crawlCompatibleFolders();
  const defaultId = window.ATTLibrary?.getDefaultFolderId?.('problem') || null;
  const saved = localStorage.getItem(CRAWL_TARGET_KEY);
  if (saved && folders.some((folder) => folder.id === saved)) return saved;
  const selected = window.ATTLibrary?.getSelectedFolderId?.();
  if (selected && folders.some((folder) => folder.id === selected)) return selected;
  return defaultId;
}

function crawlTargetLabel(folderId) {
  if (!folderId) return '题目';
  const folder = (window.ATTLibrary?.listFolders?.() || []).find((item) => item.id === folderId);
  return folder?.path || '题目';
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
  const isDefault = folderId && folderId === window.ATTLibrary?.getDefaultFolderId?.('problem');
  hint.textContent = folderId
    ? `加入题库时自动放入「${crawlTargetLabel(folderId)}」${isDefault ? '（默认分类）' : ''}`
    : '加入题库时自动放入「题目」（默认分类）';
}

function updateCrawlTargetNotes() {
  const label = crawlTargetLabel(currentCrawlTarget().id);
  document.querySelectorAll('.crawl-target-note').forEach((el) => {
    el.textContent = `保存到：📁 ${label}`;
  });
}

function refreshCrawlFolderSelect(preferredId) {
  const select = document.getElementById('crawlTargetFolder');
  if (!select) return;
  const folders = crawlCompatibleFolders();
  const defaultId = window.ATTLibrary?.getDefaultFolderId?.('problem') || '';
  let target = preferredId === undefined ? getCrawlTargetFolderId() : preferredId || null;
  if (target && !folders.some((folder) => folder.id === target)) target = null;
  if (!target) target = defaultId || null;
  const options = folders.map((folder) => {
    const isDefault = folder.builtin === 'problem';
    const indent = folder.depth > 0 ? `${'　'.repeat(folder.depth)}└ ` : '';
    return `<option value="${escapeAttr(folder.id)}">${isDefault ? '⭐ ' : ''}📁 ${escapeHtml(indent + folder.path)}${isDefault ? '（默认分类）' : ''}</option>`;
  });
  options.push(`<option value="${CRAWL_NEW_FOLDER_VALUE}">＋ 新建文件夹…</option>`);
  select.innerHTML = options.join('');
  select.value = target || '';
  try {
    localStorage.setItem(CRAWL_TARGET_KEY, target || '');
  } catch (e) {
    /* ignore */
  }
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
        try {
          localStorage.setItem(CRAWL_TARGET_KEY, folder.id);
        } catch (e) {
          /* ignore */
        }
        refreshCrawlFolderSelect(folder.id);
        showToast(`已新建文件夹「${folder.name}」，爬取题目将保存到这里`, 'success');
      },
    });
    return;
  }
  try {
    localStorage.setItem(CRAWL_TARGET_KEY, value);
  } catch (e) {
    /* ignore */
  }
  updateCrawlTargetHint();
  updateCrawlTargetNotes();
}

// —— AI 造数据（仅用于「爬取」页获取的题目）：题面+已有样例交给模型，生成后服务端落盘 testdata/，提交时取用 ——
function startAIGeneration(problem) {
  if ([...state.pendingAI.values()].some((request) => request.problem.id === problem.id)) {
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
    ? tests.filter((test) => test && typeof test.input === 'string' && typeof test.output === 'string')
    : [];
}

function applyGeneratedTests(problem, tests, judgeTests) {
  setJudgeTests(problem, judgeTests);
  problem.tests = [
    ...(problem.tests || []),
    ...tests.slice(0, 2).map((test) => ({ ...test, _custom: true, _generated: true })),
  ];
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
    const added = state.problems.find(
      (p) => p.id === request.problem.id && p.source_url === request.problem.source_url,
    );
    if (added) applyGeneratedTests(added, tests, judgeTests);
    if (request.problem === crawledProblem) {
      agentGeneratedTests = judgeTests;
      document.getElementById('crawlActions').innerHTML =
        `<button type="button" class="btn btn-green" data-crawl-action="add">加入题库（${judgeTests.length} 组用例）</button>
         <span class="crawl-target-note">保存到：📁 ${escapeHtml(crawlTargetLabel(getCrawlTargetFolderId()))}</span>`;
      document.getElementById('agentActions').innerHTML =
        '<button type="button" class="btn btn-ghost" data-crawl-action="ai">重新生成</button>';
    }
    setAIStatus(
      request,
      `已生成 ${tests.length} 组用例，判题共 ${judgeTests.length} 组${msg.savedTo ? '，已存入本地评测服务' : ''}`,
      'green',
    );
  } catch (e) {
    setAIStatus(request, '生成完成，但保存浏览器数据失败：' + e.message, 'red');
  }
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
    const usedIds = new Set(state.problems.map((p) => p.id));
    crawledBatch = msg.problems.map((problem) => {
      const existing = problem.source_url ? state.problems.find((p) => p.source_url === problem.source_url) : null;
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
    <div class="cp-meta"><span class="badge ${diffClass}">${diffMap[diffClass] || '中等'}</span> ${msg.tags?.map((t) => `<span class="badge tag">${escapeHtml(t)}</span>`).join('') || ''}</div>
    ${sourceLink ? `<div class="cp-source">${sourceLink}</div>` : ''}
    <div class="cp-desc">${escapeHtml((msg.description || '').substring(0, 500))}${(msg.description || '').length > 500 ? '...' : ''}</div>
  </div>`;

  if (msg.source_url && state.problems.some((p) => p.source_url === msg.source_url)) {
    const existing = state.problems.find((p) => p.source_url === msg.source_url);
    const folderInfo = window.ATTLibrary?.getProblemFolder?.(existing.id);
    const folderLabel = folderInfo?.path || '未分类';
    actions.innerHTML = `<span class="crawl-existing-note">该题已在题库中 · 当前文件夹：📁 ${escapeHtml(folderLabel)}</span>
      <button type="button" class="btn btn-ghost" data-crawl-action="open-existing" data-id="${existing.id}">打开该题</button>`;
    return;
  }
  const usedIds = new Set(state.problems.map((p) => p.id));
  const alreadyGenerating = [...state.pendingAI.values()].find(
    (request) => msg.source_url && request.problem.source_url === msg.source_url,
  );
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
  body.innerHTML = crawledBatch
    .map((item, i) => {
      const p = item.problem;
      const diffClass = p.difficulty || 'medium';
      const desc = String(p.description || '');
      const sourceLink = problemSourceLink(p.source_url);
      const buttonLabel = item.status === 'done' ? '重新生成' : item.status === 'error' ? '重试' : 'AI 造数据';
      return `<div class="crawl-problem-card" data-idx="${i}">
      <div class="cp-title">${String(i + 1)}. ${escapeHtml(p.title)}</div>
      <div class="cp-meta"><span class="badge ${diffClass}">${diffMap[diffClass] || '中等'}</span> ${(p.tags || []).map((t) => `<span class="badge tag">${escapeHtml(t)}</span>`).join('')}${sourceLink ? ` <span class="cp-source-inline">${sourceLink}</span>` : ''}</div>
      <div class="cp-desc">${escapeHtml(desc.substring(0, 200))}${desc.length > 200 ? '...' : ''}</div>
      <div class="cp-ai-row">
        <span class="cp-ai-status" style="color:var(--${item.tone})">${escapeHtml(item.statusText)}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-crawl-action="ai-one" data-index="${i}">${buttonLabel}</button>
      </div>
    </div>`;
    })
    .join('');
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
    button.textContent =
      item.status === 'generating'
        ? '生成中…'
        : item.status === 'queued'
          ? '等待中…'
          : item.status === 'done'
            ? '重新生成'
            : item.status === 'error'
              ? '重试'
              : 'AI 造数据';
  }
}

function renderBatchActions() {
  const actions = document.getElementById('crawlActions');
  if (!actions || !crawledBatch.length) return;
  const total = crawledBatch.length;
  const active = batchAIQueue.length > 0 || batchAIInFlight !== null;
  const done = crawledBatch.filter((item) => item.status === 'done').length;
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
    if (error) {
      showToast('AI 生成失败：' + error, 'error');
      return;
    }
  }
  const targets = Array.isArray(indices)
    ? indices
    : crawledBatch.map((item, i) => (item.status === 'done' ? -1 : i)).filter((i) => i >= 0);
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
  if (index === undefined) {
    renderBatchActions();
    return;
  }
  const item = crawledBatch[index];
  if (!item) {
    runNextBatchAI();
    return;
  }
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
      const added = state.problems.find((p) => p.id === item.problem.id && p.source_url === item.problem.source_url);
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
  const allTests = agentGeneratedTests.length > 0 ? agentGeneratedTests : crawledProblem.tests || [];
  const target = currentCrawlTarget();
  try {
    const [problem] = mergeImportedProblems([
      {
        ...crawledProblem,
        tests: allTests,
        _officialTests: crawledProblem.tests || [],
        _sampleCount: 2,
      },
    ]);
    if (!problem) {
      showToast('该题或其编号已在题库中', 'error');
      return;
    }
    setJudgeTests(
      problem,
      allTests.map((t) => ({ input: t.input, output: t.output })),
    );
    if (target.id) window.ATTLibrary?.assignProblems?.([problem.id], target.id);
    applyCustomTests([problem]);
    refreshProblemList();
    const folderText = target.id ? `，已放入「${target.label}」` : '';
    showToast(
      `已加入题库: ${problem.title}（样例 ${problem.tests.length} / 隐藏集 ${allTests.length}）${folderText}`,
      'success',
    );
    document.querySelector('.tab[data-tab="problem"]').click();
    selectProblem(problem);
  } catch (e) {
    showToast('加入题库失败: ' + e.message, 'error');
  }
}

function addCrawledBatch() {
  if (!crawledBatch.length) {
    showToast('没有可加入的题目', 'error');
    return;
  }
  const target = currentCrawlTarget();
  const payload = crawledBatch.map((item) => {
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
      const targetProblem = state.problems.find(
        (p) => p.id === item.problem.id && p.source_url === item.problem.source_url,
      );
      if (targetProblem)
        setJudgeTests(
          targetProblem,
          item.allTests.map((t) => ({ input: t.input, output: t.output })),
        );
    }
    if (target.id && added.length)
      window.ATTLibrary?.assignProblems?.(
        added.map((p) => p.id),
        target.id,
      );
    applyCustomTests(added);
    if (added.length) window.ATTLibrary?.revealProblem?.(added[0].id);
    refreshProblemList();
    const skipped = payload.length - added.length;
    const aiCount = crawledBatch.filter((item) => item.status === 'done').length;
    const folderText = target.id && added.length ? `，已放入「${target.label}」` : '';
    showToast(
      `已加入 ${added.length} 道题目，跳过 ${skipped} 道重复题目${aiCount ? `（${aiCount} 题已含 AI 造数据）` : ''}${folderText}`,
      'success',
    );
  } catch (e) {
    showToast('加入题库失败: ' + e.message, 'error');
  }
}
