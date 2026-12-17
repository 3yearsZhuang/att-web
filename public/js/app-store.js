'use strict';

// ===== 持久化层：代码草稿、判题测试集、自定义样例、提交记录、导入题目 =====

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
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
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
    const original = state.importedProblems.find((problem) => problem.id === p.id) || p;
    map[p.id] = (original.tests || []).map((t) => ({ input: t.input, output: t.output }));
    try {
      localStorage.setItem('att-judge-tests', JSON.stringify(map));
    } catch (e) {
      console.warn('保存判题测试集失败', e);
    }
  }
  return map[p.id];
}
function setJudgeTests(p, arr) {
  const map = loadJudgeTestMap();
  map[p.id] = arr;
  try {
    localStorage.setItem('att-judge-tests', JSON.stringify(map));
  } catch (e) {
    console.warn('保存判题测试集失败', e);
  }
}

// -- 测试样例编辑器 (CPH 风格) --
function applyCustomTests(problems = state.problems) {
  try {
    const saved = safeJsonParse(localStorage.getItem('att-custom-tests'), {});
    if (!saved || typeof saved !== 'object') return;
    problems.forEach((p) => {
      if (!Array.isArray(saved[p.id])) return;
      ensureJudgeTests(p);
      p.tests = saved[p.id];
    });
  } catch (e) {
    console.warn('applyCustomTests failed', e);
  }
}

function persistCustomTests(p = state.currentProblem) {
  if (!p) return;
  const parsed = safeJsonParse(localStorage.getItem('att-custom-tests'), {});
  const map = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  map[p.id] = p.tests || [];
  localStorage.setItem('att-custom-tests', JSON.stringify(map));
}

function addSubmission(rec) {
  const parsed = safeJsonParse(localStorage.getItem('att-submissions'), {});
  const all = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  if (!Array.isArray(all[rec.problemId])) all[rec.problemId] = [];
  const submissions = all[rec.problemId];
  submissions.unshift(rec);
  submissions.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (b.requestId ?? 0) - (a.requestId ?? 0));
  if (submissions.length > 30) submissions.length = 30;
  try {
    localStorage.setItem('att-submissions', JSON.stringify(all));
  } catch (e) {
    console.warn('保存提交记录失败', e);
  }
  if (state.currentProblem?.id === rec.problemId) renderSubmissions();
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
  if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string')) {
    throw new Error(`题目 ${id} 的标签必须是字符串数组`);
  }
  if (
    !Array.isArray(tests) ||
    tests.some((test) => !test || typeof test.input !== 'string' || typeof test.output !== 'string')
  ) {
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
  const ids = new Set(state.problems.map((p) => p.id));
  const urls = new Set(state.problems.map((p) => p.source_url).filter(Boolean));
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
  const entries = added.map((p) => ({
    ...p,
    tests: p.tests.slice(0, p._sampleCount ?? p.tests.length).map((test) => ({ ...test })),
  }));
  state.problems.push(...entries);
  state.problems.sort((a, b) => a.id - b.id);
  return entries;
}
