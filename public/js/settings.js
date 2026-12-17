'use strict';

// ===== 设置页：代码模板、LLM 接口、题库导入导出与进度重置 =====

const TEMPLATES = {
  cpp: `#include <iostream>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    \n    // 在此编写代码\n    \n    return 0;\n}`,
  c: `#include <stdio.h>\n\nint main() {\n    // 在此编写代码\n    return 0;\n}`,
  python: `import sys\ninput = sys.stdin.readline\n\ndef main():\n    # 在此编写代码\n    pass\n\nif __name__ == '__main__':\n    main()`,
  java: `import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // 在此编写代码\n    }\n}`,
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
  return Object.prototype.hasOwnProperty.call(customCodeTemplates, lang) ? customCodeTemplates[lang] : TEMPLATES[lang];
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
    ? templateDrafts[templateEditorLang]
    : getCodeTemplate(templateEditorLang);
  document.getElementById('templateLanguage').value = templateEditorLang;
  document.getElementById('templateEditor').value = value;
  origin.textContent = hasCustom ? '自定义模板' : '内置默认模板';
  origin.classList.toggle('custom', hasCustom);

  const applyButton = document.getElementById('btnApplyCodeTemplate');
  const matchesEditor = !!state.currentProblem && templateEditorLang === state.currentLang;
  applyButton.disabled = !matchesEditor;
  applyButton.title = !state.currentProblem
    ? '请先从题库选择一道题'
    : matchesEditor
      ? '保存模板并替换当前编辑器中的代码'
      : '模板语言需与当前编辑器语言一致';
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
  if (
    !force &&
    overlay.classList.contains('show') &&
    isTemplateDirty() &&
    !confirm('当前模板有未保存的修改，确定放弃并关闭吗？')
  )
    return;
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
  if (
    codeInput.value.trim() &&
    codeInput.value !== source &&
    !confirm(`应用模板会替换当前 ${languageName} 代码，已填写的内容将被覆盖。是否继续？`)
  )
    return;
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

const llmPresets = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  moonshot: { baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  zhipu: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  dashscope: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-haiku-4-5' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  custom: { baseUrl: '', model: '' },
};

const llmFields = {
  provider: { input: 'llmProvider', storage: 'att-llm-provider' },
  apiKey: { input: 'llmApiKey', storage: 'att-llm-key' },
  baseUrl: { input: 'llmBaseUrl', storage: 'att-llm-url' },
  model: { input: 'llmModel', storage: 'att-llm-model' },
  temperature: { input: 'llmTemp', storage: 'att-llm-temp' },
};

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
    provider,
    apiKey: config.apiKey || '',
    baseUrl: config.baseUrl ?? preset.baseUrl,
    model: config.model ?? preset.model,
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
  setLLMStatus(
    config.apiKey || (config.provider === 'custom' && config.baseUrl && config.model)
      ? '已保存在浏览器，等待连接'
      : '将使用评测服务配置',
    'fg3',
  );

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
      if (error) {
        setLLMStatus(error, 'red');
        return;
      }
    }
    for (const [field, { storage }] of Object.entries(llmFields)) localStorage.setItem(storage, String(updated[field]));
    syncLLMConfig(updated);
  };
  document.getElementById('btnTestLLM').onclick = () => {
    const updated = getLLMConfig();
    const error = validateLLMConfig(updated);
    if (error) {
      setLLMStatus(error, 'red');
      return;
    }
    requestLLM('llm-test', updated, '测试中…', '评测服务未连接，无法测试');
  };
  document.getElementById('btnListModels').onclick = () => {
    const updated = getLLMConfig();
    const error = validateLLMConfig(updated, false);
    if (error) {
      setLLMStatus(error, 'red');
      return;
    }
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
    const names = models
      .map((model) => (typeof model === 'string' ? model : model?.id || model?.name))
      .filter((name) => typeof name === 'string' && name)
      .slice(0, 200);
    const options = names.map((name) => {
      const option = document.createElement('option');
      option.value = name;
      return option;
    });
    document.getElementById('llmModelList').replaceChildren(...options);
    const input = document.getElementById('llmModel');
    if (names.length && !input.value.trim()) input.value = names[0];
    if (names.length) input.focus();
    setLLMStatus(
      names.length ? `已拉取 ${names.length} 个模型` : '服务没有返回可选模型',
      names.length ? 'green' : 'yellow',
    );
  }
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
    } catch (err) {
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

function resetAllProgress() {
  if (
    !confirm(
      '确定要重置所有进度吗？此操作不可撤销。\n\n将清空：已通过/已尝试记录、提交记录、学习热力图。\n保留：代码草稿、题库、电子书、视频、文件夹、AI 问答。',
    )
  )
    return;
  clearTimeout(codeSaveTimer);
  codeSaveTimer = null;
  state.progress = {};
  localStorage.removeItem('att-progress');
  // 同步清理提交记录与学习活动，避免重置后统计页/热力图仍显示旧数据
  localStorage.removeItem('att-submissions');
  localStorage.removeItem('att-activity-v1');
  activityState = { version: 1, days: {}, backfilled: false };
  selectedHeatDate = null;
  loadCode();
  refreshProblemList();
  renderStats();
  showToast('进度已重置', 'success');
}
