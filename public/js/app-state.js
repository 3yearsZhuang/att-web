'use strict';

// ===== 应用共享状态（由 app.js 与拆分出的 app-*.js 共享的全局词法绑定）=====
// 控制器见 app.js，持久化见 app-store.js，渲染见 app-render.js，评测见 app-eval.js，窗口/布局/快捷键见 app-layout.js。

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
// 评测 / LLM / 爬取请求共用的自增消息 ID。
let msgId = 0;
