# 架构说明

ATT 由两个共享同一套服务端代码的运行形态（浏览器 Web 版与 Electron 桌面版）、一个原生前端（无框架、模块化 JS）和一组 Node.js 服务端模块组成。本文按「运行形态 → 目录边界 → 数据流 → 前端模块 → 服务端模块 → 安全边界」的顺序说明整体架构。

[运行形态](#运行形态) · [目录边界](#目录边界) · [数据流](#数据流) · [前端模块](#前端模块) · [服务端模块](#服务端模块) · [安全边界](#安全边界)

## 运行形态

ATT 有两种共享同一套服务端代码的运行形态。

- **Web 模式**：由 `src/server/index.js` 启动，默认使用 HTTP `9877` 和 WebSocket `9876`。
- **桌面模式**：由 `src/desktop/main.js` 启动 Electron。Electron 先创建只监听 `127.0.0.1` 的动态端口服务，再把页面地址交给窗口。

桌面版把内置题库复制到 Electron 的 `userData/data` 目录。每次启动会更新 `problems.json`，已有的 `testdata` 不会被覆盖。

## 目录边界

| 目录 | 职责 |
| --- | --- |
| `public/` | 可静态托管的 HTML、CSS 和浏览器端 JavaScript；`public/vendor/` 存放随项目分发的 markdown-it 与 KaTeX |
| `src/server/` | HTTP 服务、WebSocket 调度和浏览器模式入口 |
| `src/server/services/` | 评测、爬题、模型接口、口胡代码生成、题面/界面翻译、测试用例解析与持久化 |
| `src/server/utils/` | 公共工具：balanced-json、codeforces-html、http-client、rich-text-source |
| `skills/` | 随软件分发、约束口胡模式模型行为的标准 Skill |
| `src/desktop/` | Electron 主进程、窗口生命周期与用户数据迁移 |
| `data/` | 内置题库、随软件分发的判题数据；用户数据目录下的 `problem-images/` 缓存爬取题目的题面图片，`ebooks/` 保存导入电子书的解析结果与插图（PDF 另含每页文字层），`videos/` 保存导入的视频与索引 |
| `test/` | Node.js 内置测试运行器的回归测试 |
| `scripts/` | 静态检查等开发脚本 |
| `build/` | 安装包图标等 electron-builder 构建资源 |
| `release/` | 生成的 Windows 安装包，不进入 Git |

## 数据流

浏览器通过 HTTP 获取页面和题库，通过 WebSocket 发送编译、运行、提交、爬题、AI 造数据和口胡生成请求。评测服务只在本机启动，源码由服务端写入临时目录并交给已安装的编译器或解释器执行。

提交时优先读取 `data/testdata/<题号>.json`。该文件不存在或没有有效用例时，使用请求内携带的题目测试快照。模型生成用例使用原子写入，避免中途失败留下损坏的 JSON。

## 前端模块

前端使用原生 HTML、CSS 和 JavaScript，按功能拆分为多个顶层脚本（仍是无需构建的经典脚本，共享全局词法作用域，按依赖顺序加载；完整 ES Module 迁移可后续渐进完成）。公共工具集中在 `public/js/core.js`（最先加载，暴露 `window.ATTUtil` 与全局 `escapeHtml` / `html` / `raw` / `formatTime` / `formatSize` / `safeJsonParse` / `safeHttpUrl` / `showToast`）。`html` 是默认转义的安全模板标签：插值统一按 HTML 文本转义，数组展开，仅 `html` 返回值与 `raw()` 包装的受信任 HTML（如题面 Markdown/LaTeX 渲染结果）原样输出；`app-render.js` 的全部动态拼装已迁移到该模板，其他模块继续使用 `escapeHtml`，后续可逐步收敛。各模块通过 `window.ATT` 暴露的桥接方法访问当前题目、模型配置、WebSocket 消息发送和提示能力，避免直接耦合 `app.js` 内部状态。

| 模块 | 职责 |
| --- | --- |
| `core.js` | 公共工具（HTML 转义、`html` / `raw` 安全模板、格式化、安全 JSON 解析、Toast 提示） |
| `app-state.js` | 应用共享状态（题目、草稿、判题结果、待处理请求、进度等） |
| `app-store.js` | 本地持久化（代码草稿、判题测试集、自定义样例、提交记录、导入题目） |
| `app-render.js` | 题目列表、题面、判题结果、报错面板、样例与提交记录渲染（统一使用 `html` 模板） |
| `app-eval.js` | WebSocket 连接、提交 / 运行 / 编译、判题消息处理与 AC/WA/TLE/CE/RE 判定 |
| `app-layout.js` | 侧栏抽屉、无边框标题栏、快捷键、三栏拖动、面板浮窗 / 独立窗口 |
| `app.js` | 启动初始化、选题与面板联动、事件编排与 `window.ATT` 桥接 |
| `rich-text.js` | 题面 Markdown / LaTeX 渲染 |
| `diagnostics.js` / `code-errors.js` | 编译/运行报错解析与编辑器行内标注 |
| `syntax-highlight.js` / `autocomplete.js` | 语法高亮层与代码补全候选 |
| `theme.js` | 主题切换、窗口透明度、自定义背景图片 |
| `settings.js` | 代码模板、LLM 接口配置、题库导入导出、进度重置 |
| `stats.js` | 学习热力图、倒计时、欢迎页与统计页 |
| `crawl.js` | 爬取保存目标、AI 造数据批量队列 |
| `library.js` | 侧栏资料库文件夹树、条目分配与联动 |
| `ebook-reader.js` | 电子书阅读器 |
| `video-player.js` | 视频播放器 |
| `study-quiz.js` | AI 记忆问答抽屉 |
| `kouhu.js` | 口胡挑战 |
| `translate.js` | 题面翻译、通用语言翻译器 |
| `ui-language.js` | 整页界面语言切换 |
| `update-check.js` | 版本更新检查与提醒 |

### 资料库（library.js）

侧栏资料库由 `public/js/library.js` 实现，`localStorage` 的 `att-library-v1` 保存文件夹树、条目归属映射与折叠状态：

- **文件夹树**：`folders: [{ id, name, parentId, builtin? }]`，内置三类默认分类文件夹（`builtin-notes` 文件笔记 / `builtin-videos` 视频 / `builtin-problems` 题目，通过 `builtin` 字段标记），加载时自动补齐并固定为根目录前 3 项。
- **归属映射**：`problemFolders` / `ebookFolders` / `videoFolders`，未显式归类的条目按类型自动解析到对应默认分类；内置分类文件夹只接收对应类型、不可删除但可重命名或建子文件夹。
- **联动**：`app.js` 的 `renderProblemList()` 在检测到 `window.ATTLibrary` 时委托给资料库渲染；资料库通过 `window.ATT` 暴露的 `getProblems` / `getProgress` / `selectProblem` / `showToast` / `refreshCrawlFolderSelect` / `refreshProblemFolderBadge` / `refreshWelcome` 访问题目与进度并通知联动更新，不直接读写 `app.js` 内部状态。
- **事件委托**：文件夹与条目的增删改、拖拽移动、搜索、键盘操作和移动弹窗都通过 `#problemList` 上的事件委托处理，兼容 CSP。

`ATTLibrary` 对外提供 `listFolders`（含 `builtin` 标记）、`getDefaultFolderId`、`assignProblems`、`getProblemFolder`、`getEbookFolder`、`getVideoFolder`、`getFolderStats`、`getContinueReading`、`getContinueWatching`、`revealProblem` / `revealEbook` / `revealVideo`、`focusFolder`、`openMoveDialog`、`openEbookById`、`openVideoById`、`updateVideoMeta` 等方法，供爬取页保存目标、题目/阅读器/播放器头部标签、统计页文件夹进度和欢迎页「继续上次」复用。随机抽题会调用 `ATTLibrary.revealProblem(id)` 展开目标文件夹。

电子书列表来自服务端 `GET /api/ebooks`，视频列表来自 `GET /api/videos`；导入采用 `POST /api/ebooks?name=<文件名>` / `POST /api/videos?name=<文件名>` 原始字节上传（不依赖 multipart，视频使用 XHR 显示上传进度），成功后写入 `ebookFolders` / `videoFolders`（选中的自定义文件夹优先，选中的默认分类文件夹不匹配类型时回落到对应默认分类）。爬取页保存目标只列出题目默认分类与自定义文件夹，未指定时保存到 `builtin-problems`。

### 阅读器（ebook-reader.js）

点击资料库电子书时拉取章节 JSON，在题目工作区内显示 `#readerView`（目录、章节下拉框、进度、上一页/下一页、定位、关闭）。

- **PDF 模式**：章节包含 `.pdf-page` 时进入，把所有章节的页面 HTML 连续拼接到 `#readerContent`，通过页面元素 `data-page` 建立页码到章节的映射；工具栏显示缩放（`data-zoom` 控制页面宽度，适应宽度最大 900 px，固定档位 75%–200% 可横向滚动）与页码输入框，滚动时用 `requestAnimationFrame` 检测当前页并同步目录高亮、章节下拉框与进度，`scrollToPdfPage` 负责定位，页面图片加载失败时加 `.pdf-page-failed` 并可点击重试。
- **其他格式**：显示字号（A−/A+）、阅读宽度（`data-width`：680/840/1060 px）与主题（`.reader-theme-dark/sepia/light` 覆盖阅读器内 CSS 变量）。

进度与设置分别保存在 `localStorage` 的 `att-reader-progress`（按书记录章节/页码与滚动比例，PDF 额外记录 `pdfPage` 与整本 `ratio`）与 `att-reader-settings`（字号、目录显隐、主题、宽度与 PDF 缩放）。标题栏显示格式、页数/章节数、`原版渲染`/`文字模式` 徽章与所属文件夹标签（`ATTLibrary.getEbookFolder`）。「📁 定位」会关闭阅读器并调用 `ATTLibrary.revealEbook` 展开、选中并滚动到该书。

阅读器与做题区互斥：打开时隐藏 `#problemTab` 与口胡工作区，`app.js` 的 `judge` / `runCode` / `compileCode` 和做题快捷键会通过 `isReaderActive()` 跳过，`selectProblem` 会调用 `ATTEbookReader.hide()` 关闭阅读器。

### 播放器（video-player.js）

`window.ATTVideoPlayer` 提供 `open` / `close` / `hide` / `refreshHeader` / `forgetProgress` / `getCurrentId` / `getContext` / `isOpen`，在 `#videoView` 中显示 `#videoPlayer`，与阅读器、做题区互斥。

- **进度**：`att-video-progress-v1` 按视频记录 `position` / `duration` / `updatedAt`（节流 2.5 秒并在暂停、拖动、关闭时强制保存），`att-video-settings` 保存倍速；加载元数据后通过 `PATCH /api/videos/<id>` 回写时长，并按上次位置恢复播放（距结尾 3 秒内从头播放）。
- **错误处理**：解码失败时按 `MediaError.code` 在 `#videoEmpty` 给出转码建议。
- **继续观看**：资料库通过 `ATTLibrary.getContinueWatching()` 读取最近观看进度，供欢迎页「继续观看」使用。

### AI 记忆问答（study-quiz.js）

`window.ATTStudyQuiz` 提供 `openForEbook` / `openForVideo` / `hide` / `isOpen` / `removeSource`，在 `#quizPanel` 抽屉中提供范围与题量选择、视频抽帧（独立 `<video>` + canvas，每约 15 秒一帧、最多 8 帧，上传 base64 JPEG）、补充文字输入（可关闭抽帧仅用文字）、生成请求、问答展示 / 显示答案 / 记忆标记 / 问答组管理。

- **数据**：问答保存在 `att-quiz-v1`（按 `ebook:<id>` / `video:<id>` 最多保留 12 组，加载时清洗非法结构）。
- **配置**：调用模型配置读取已保存的 `att-llm-*`，未保存时由服务端回退环境变量。
- **生命周期**：重新打开或关闭抽屉会中止进行中的生成与抽帧；删除电子书 / 视频时通过 `removeSource` 清理对应缓存。
- **上下文**：`ATTEbookReader.getContext` 提供当前页码 / 章节与目录，`ATTVideoPlayer.getContext` 提供当前播放位置与时长；打开其他阅读内容或关闭阅读器 / 播放器时会收起抽屉，抽屉打开期间阅读器翻页与播放器快捷键暂停响应。

### 学习热力图与倒计时（stats.js）

- **热力图**：`att-activity-v1` 按本地日期（`YYYY-MM-DD`，非 UTC）保存 `{ days: { [date]: { submissions, solved, solvedIds } }, backfilled }`，首次加载时从 `att-submissions` 回填历史提交数与每题最早 AC 日期；`handleJudgeResult` 在每次提交后调用 `recordActivity` 累加提交数，并在 `verdict === 'AC' && !progress.solved` 时把题目记为新通过。`att-heatmap-metric` 保存统计口径（`submissions` / `solved`），热力图以周一为一周开始渲染 53 列 × 7 行、颜色分 0–4 档，点击单元格显示当天详情。
- **倒计时**：`att-countdowns-v1` 保存倒计时数组 `[{ id, title, targetAt, createdAt }]`，`tickCountdowns` 每秒更新欢迎页、侧栏与统计页中的 `[data-countdown-clock]` 元素，到达目标时间后显示「已到达」。

### 题面渲染与原题链接（rich-text.js）

题面富文本由 `public/js/rich-text.js` 统一渲染：先抽出 `$...$`、`$$...$$`、`\(...\)`、`\[...\]` 数学片段交给 KaTeX（跳过代码块与行内代码），剩余部分由 markdown-it 渲染，禁止原始 HTML，最后把占位符换回公式 HTML。`translate.js`、`app.js` 的降级渲染和 `kouhu.js` 的题面预览都调用它，翻译后的题面同样走这条渲染链路。

题目带有 `source_url` 时，`translate.js` 的题面渲染和 `app.js` 的降级渲染都会在标题下方输出 `.problem-source-link`（仅接受 `http(s)` 地址，`target="_blank"` 并在桌面端交由系统浏览器打开），爬取预览的单题与批量卡片也会显示同一链接。

### 报错定位（diagnostics.js + code-errors.js）

代码报错定位由两个模块完成：

- `public/js/diagnostics.js`：解析评测服务返回的编译器或解释器原始输出（g++/gcc 的 `file:line:col: error` 与 caret 范围、javac 多语言错误及 caret 行、Python `SyntaxError` 块与 `Sorry:` 单行错误、Python/Java 运行时堆栈），生成 `{ stage, line, column, endColumn, message }` 诊断数组。
- `public/js/code-errors.js`：根据诊断在编辑器文本层上方绘制行高亮与波浪线，同步行号标红与滚动，并在 `app.js` 渲染「结果」面板时提供点击跳转到代码行列的能力。

### 语法高亮与代码补全

- `public/js/syntax-highlight.js`（`window.ATTSyntax`）：逐词法切分 C++ / C / Python / Java 源码，输出 `tok-keyword` / `tok-type` / `tok-string` / `tok-number` / `tok-comment` / `tok-preproc` / `tok-literal` / `tok-builtin` / `tok-function` 等片段并转义 HTML。界面中 `#codeHighlight` 高亮层位于透明文字的 `#codeInput` 之下（`body.syntax-ready` 时文字透明、`caret-color` 保留），滚动同步；输入法组合期间临时显示原始文字。颜色变量 `--syn-*` 在主题表中按四套主题分别定义；`app.js` 的 `updateLineNumbers` 会触发其刷新，语言切换后自动重新着色。
- `public/js/autocomplete.js`（`window.ATTAutoComplete`）：按语言维护关键字、容器、标准库与常用方法词典；输入前缀达到 2 个字符时在光标附近弹出候选（`getCandidates` 去重、前缀优先、长度次之），`Tab` / `Enter` 采用当前候选并替换当前单词、`↑` / `↓` 切换、`Esc` 关闭、`Ctrl+Space` 强制唤出；补全后派发一次 `input` 事件但不立即再次弹窗。弹窗位置用镜像元素测量光标坐标，`app.js` 的 `codeInput.oninput` / `onkeydown` 分别接入 `handleInput` 与 `handleKeyDown`，无候选时 `Tab` 仍插入四个空格。

### 主题、透明度与自定义背景

`public/js/theme.js` 负责外观设置：`att-theme` 保存四套主题（写入 `body[data-theme]` 并设置 `colorScheme`），`att-window-opacity` 在桌面端经 `attDesktop.setOpacity` 调整主窗口与面板窗口透明度；自定义背景通过文件选择读入本机图片，经 canvas 缩放并压成 WebP/JPEG（上限约 3.2MB data URL）存入 `att-custom-bg`，遮罩深浅存入 `att-custom-bg-dim`，通过 `body.has-custom-bg` 与 `--custom-bg-image` / `--custom-bg-mask-alpha` 叠加在主题底色之上（浅色主题用白色遮罩基色 `--custom-bg-mask-rgb`），`themes.css` 中更高的选择器优先级保证浅色主题下也能覆盖默认渐变。

桌面窗口的最大化 / 还原由 `src/desktop/main.js` 的 `toggleMainWindowMaximize` 处理：最大化前记录窗口边界（`normalWindowBounds`），还原时调用 `unmaximize()` 并在透明度/无边框窗口未恢复原尺寸时用 `setBounds` 兜底，同时通过 `att:window-state` 推送状态同步标题栏按钮图标。

代码编辑后会移除已改动行对应的诊断，下次编译或运行重新解析；原始报错文本始终保留在可展开的详情中。

### 窄屏抽屉

窄屏（≤ 1024 px）下侧栏退化为抽屉：`#btnSidebarToggle` 打开 / 收起，`#sidebarBackdrop` 提供遮罩与点击关闭，`app.js` 的 `setupSidebarDrawer` / `closeSidebar` 负责交互并在点击条目后自动收起。

## 服务端模块

### 口胡（kouhu.js）

口胡生成由 `src/server/services/kouhu.js` 执行。服务先净化题面并截取最多两组可见样例，再读取 `skills/kouhu-mode/SKILL.md` 作为系统约束。

- **第一次模型调用**：把用户口述翻译为代码，同时记录明确步骤、歧义和遗漏。
- **第二次模型调用**：独立审查候选代码。审查失败时前端保留预览并禁用应用。

浏览器端 `public/js/kouhu.js` 按题目和语言保存口述、当前结果、已应用代码和挑战记录。只有编辑器源码与已应用结果完全一致时，下一次隐藏测试提交才会关联到该口胡挑战。提交后复盘使用生成时记录的遗漏项，避免后续草稿覆盖历史结果。

### 电子书（ebooks.js）

电子书服务以 `data/ebooks/` 为根目录：

- **存储**：索引文件 `index.json` 保存元数据列表，每本书的内容存为 `<id>.json`（`{ meta, chapters, textPages? }`），EPUB 插图存放在 `<id>/` 目录；`textPages` 仅 PDF 保存，为每页的文字层（图片渲染模式在渲染页面后额外调用 `getTextContent` 提取，文字模式直接由页面 HTML 生成），供 AI 记忆问答按页码范围提取材料。
- **解析器**：导入时按扩展名选择解析器。
  - **EPUB**：使用 `adm-zip` 读取 `META-INF/container.xml`、OPF 的 metadata / manifest / spine，按 spine 顺序抽取章节并解析 EPUB3 `nav` 或 NCX 目录标题；正文经 `sanitizeHtml` 仅保留白名单排版标签，移除脚本、样式、事件属性与 `javascript:` 链接，`<image>` 转为 `<img>`，插图经路径归一化后按内容哈希命名保存并改写为 `/api/ebooks/<id>/assets/<hash>.<ext>`。
  - **PDF**：通过动态 `import()` 加载 `pdfjs-dist` 的 legacy 构建，并优先用 `@napi-rs/canvas` 在服务端把每页按原版式渲染为 WebP 图片（3 倍清晰度、最长边 2200 px、质量 86，超限时降质或转 JPEG），按内容哈希命名存入 `<id>/` 并改写为 `/api/ebooks/<id>/assets/<hash>.<ext>`，页面 HTML 带 `width` / `height` 预留比例；章节按页划分（不超过 300 页时每页一章，更多页时合并页码），完整保留排版与插图；单页渲染失败时重试低倍率（1.5×）再退回该页 `getTextContent` 文字，不影响其他页；渲染上限 1500 页、单页 4 MB、总量 300 MB，超过上限或 canvas 不可用时整本退回逐页文字提取（按坐标重建段落、传入 `cmaps` / `standard_fonts` 路径支持中文、按书签或约 80 节分章，最多 4000 页），读取 PDF 元数据标题/作者并在 meta 写入 `renderMode` 与 `pageCount`，加密 PDF 返回明确错误。
  - **HTML**：读取 `<title>` 后按 `<h1>` / `<h2>` 分章并走 `sanitizeHtml` 清洗。
  - **TXT**：支持 UTF-8/UTF-16/GB18030 解码并按章节标题分章。
  - **Markdown**：复用内置 markdown-it 渲染并禁止原始 HTML。
- **限制**：单文件 80 MB、最多 600 章、单章 2 MB HTML、最多 800 张插图、单图 10 MB，并在解压前检查 ZIP 条目声明大小（单条目 64 MB、总解压 300 MB，防止压缩炸弹），写入使用临时文件加重命名保证原子性，失败时清理半成品。
- **HTTP 路由**：`src/server/http-server.js` 中处理 `GET/POST /api/ebooks`、`GET/DELETE /api/ebooks/<id>` 与只读资源 `GET /api/ebooks/<id>/assets/<file>`，资源文件名严格匹配 32 位十六进制哈希与位图扩展名，防止目录穿越；`HEAD` 请求只返回响应头与 `Content-Length`，不发送响应体。

### 视频（videos.js）

视频服务以 `data/videos/` 为根目录：

- **存储**：索引文件 `index.json` 保存元数据（`id`、`title`、`fileName`、`format`、`mime`、`size`、`duration`、`createdAt`），视频文件保存为 `<id>.<扩展名>`。
- **导入**：支持 MP4/M4V、WebM、OGV/OGG、MOV，单文件上限 2 GB；`importStream` 在写入前校验扩展名，通过 `Readable` 管道写入 `.upload-<id>.tmp` 临时文件并在完成后原子重命名，超限时返回 `VideoError(413)` 并继续消费请求流，索引缺失时按目录文件重建。
- **HTTP 路由**：处理 `GET/HEAD/POST /api/videos`、`GET/HEAD/PATCH/DELETE /api/videos/<id>` 与 `GET/HEAD /api/videos/<id>/stream`。`parseRangeHeader` 只接受单段 `bytes=a-b` / `a-` / `-n` 范围，合法范围返回 `206`、`Content-Range` 与 `Accept-Ranges: bytes`，多段或越界返回 `416` 与 `Content-Range: bytes */size`；流读取使用 `fs.createReadStream({ start, end })` 并在响应关闭时销毁流。

### AI 记忆问答服务端（study-quiz.js + llm.js）

服务端由 `src/server/services/study-quiz.js` 与 `http-server.js` 的 `POST /api/study-quiz` 实现。

- **电子书分支**：按 `pageStart/pageEnd`（PDF 分页阅读模式）或 `chapterStart/chapterEnd`（其他格式与纯文字模式的 PDF，从 1 开始）调用 `extractEbookMaterial` 提取文字；PDF 优先读取书的 `textPages`，旧书回退到从章节 HTML 的 `.pdf-page[data-page]` 拆分文字，扫描版 / 无文字层的旧图片 PDF 返回 422 提示重新导入；材料超过 10000 字时截断并返回 `meta.truncated`。
- **视频分支**：`extractVideoMaterial` 校验时间段、补充文字（上限 4000 字）与帧数据（`image/jpeg` / `png` / `webp`、单帧上限 2 MB、最多 10 帧，接受 data URL 或纯 base64）。
- **消息构建**：`buildQuizMessages` 生成要求输出 `{"questions":[{"question","answer","hint"}]}` 的提示词，视频帧以 `{ type: "image", mime, data }` 块附在 user 消息中。
- **协议转换**：`llm.js` 的 `convertMessages` 按协议转换为 Chat Completions 的 `image_url`、Anthropic Messages 的 `image` base64 块或 Responses 的 `input_image`。
- **响应解析**：`parseQuizResponse` 支持代码围栏、顶层数组及 `questions` / `items` / `data.questions` 等包装并去重；缺少 API Key / 模型或 Base URL 无效返回 400，模型调用失败或无法解析返回 502。

### 翻译（translator.js）

翻译由 `src/server/services/translator.js` 提供，同时支持免费引擎和 AI 引擎：

- **免费引擎**：优先调用 Bing 网页翻译，失败时切换到 Google，无需 API Key，但需要联网。
- **AI 引擎**：复用「设置 → LLM 接口」的模型配置。
- **爬题翻译**：爬题结果在返回前端前会把仍为外语的题面字段转换为简体中文，公式和样例保持原样。

浏览器端 `public/js/translate.js` 负责题面翻译工具栏、Chrome 风格翻译提示和通用语言翻译器；`public/js/ui-language.js` 负责整页界面语言切换，按语言缓存译文并监听后续动态渲染的文案做增量补翻。

### Codeforces 爬取（codeforces.js + codeforces-html.js）

- **元数据**：官方 API 提供题目标题、标签与评分（`problemset.problems` 在内存中缓存 10 分钟，单题与整场比赛共用一次请求）。
- **题面抓取**：题目页 HTML 依次尝试直连、Google 翻译代理（`codeforces-com.translate.goog`，目标语言保持英文以避免改写原文）和 allorigins 代理，任一来源返回含 `problem-statement` 的页面即采用；全部失败时报错而不是返回只有标题的题目。
- **HTML 解析**：按 `<div>` 标签配对提取 `problem-statement`、`header`（时间/内存限制）、正文、`input-specification`、`output-specification`、`sample-tests` 与 `note`，样例优先读 `<pre data-content>`、旧版页面回退到 `<pre>` 文本，并把 `$$$...$$$` / `$$$$...$$$$` 公式转成 `$...$` / `$$...$$`。
- **公式保护**：免费翻译前的 `protectMathTokens` 会先整体保护这些公式片段以及 Markdown 图片，防止译文改动公式或本地图片地址。

### 题面图片本地缓存（problem-images.js）

`buildCodeforcesProblem` 之后按 Markdown 图片语法扫描 `description`、`input_format`、`output_format`、`constraints`，用二进制请求（`http-client.js` 的 `fetchBuffer`，带超时与大小上限）下载图片，通过文件头识别 PNG/JPEG/GIF/WebP/BMP/ICO/AVIF，按 URL 的 SHA-256 前 32 位命名写入 `data/problem-images/<hash>.<ext>`，并把地址改写为 `/api/problem-images/<hash>.<ext>`。

- 同一 URL 并发请求会合并，已有文件直接复用，下载失败或格式不受支持时保留原链接并记录警告。
- 单题最多缓存 30 张、单张上限 10 MB。
- 翻译在图片本地化之后执行，`protectMathTokens` 会保护这些本地图片语法。
- HTTP 服务只按 `IMAGE_FILE_PATTERN` 允许的哈希文件名从图片目录读取文件，返回对应的 `image/*` 类型和长缓存头，拒绝目录穿越。

### 批量爬取与 AI 造数据（crawl.js）

批量爬取（Codeforces 整场、洛谷题单）在 `public/js/crawl.js` 中由 `crawledBatch` 保存每题预先分配且不与现有题库冲突的题号、自带样例与 AI 判题集；`queueBatchAI` / `runNextBatchAI` 维护串行队列，同一时间只发送一个 `generate-tests` 请求，卡片状态与顶部按钮随 `agent-progress` / `agent-result` 更新，生成结果会在「全部加入题库」时写入对应题目的判题测试集，若该题已提前加入题库也会通过 `applyGeneratedTests` 同步。

爬取页的保存目标由 `#crawlTargetFolder` 选择并记录在 `localStorage` 的 `att-crawl-target-folder`（可选题目默认分类、自定义文件夹或就地新建），单题与批量加入题库时调用 `ATTLibrary.assignProblems` 把新题写入目标文件夹。各模块读取本地数据统一经 `core.js` 的 `safeJsonParse`，损坏的 `localStorage` 不会阻止启动；做题快捷键在弹窗打开、阅读器打开或焦点位于输入控件时跳过。

### 版本更新检查（update-checker.js）

- **服务端**：请求 GitHub Releases、`main` 分支的 `package.json` 与最新提交，按语义化版本比较本地与远端版本，结果经 `GET /api/update-check`（`force=1` 绕过缓存）返回，并在服务端缓存成功结果 10 分钟、失败结果 1 分钟。Release 附件按文件名区分安装包（含 `Setup` 的 `.exe`/`.msi`）与便携版（其余 `.exe`）。
- **浏览器端**：`public/js/update-check.js` 在启动后、每 5 分钟、回到页面和恢复联网时检查更新，发现新版本时高亮顶部按钮、弹出更新说明，并用浏览器本地存储记录忽略的版本与 24 小时稍后提醒。网络失败时自动检查静默跳过，不影响离线使用。

### 桌面自动更新（main.js + preload.js）

桌面安装版的自动更新由 `src/desktop/main.js` 中的 `electron-updater` 完成：

- 打包时根据 `package.json` 的 `build.publish`（GitHub `wait-yyy/att-web`）生成 `app-update.yml`，安装版启动约 4 秒后检查一次、之后每 30 分钟检查，发现新版本自动在后台下载。
- 下载进度和就绪状态通过 IPC `att:update-state` 经 `src/desktop/preload.js` 暴露的 `window.attDesktop.updater` 同步给页面，页面顶部按钮与更新弹窗据此显示下载进度和「立即重启更新」。
- 下载完成（`ready`）时页面会自动弹出更新弹窗提醒确认，并隐藏 GitHub 下载入口，按 24 小时稍后提醒与忽略版本记录去重。
- `autoInstallOnAppQuit` 打开，下载完成后正常退出也会安装；点击立即更新时主进程调用 `autoUpdater.quitAndInstall(true, true)` 静默安装并重启。
- 开发模式（`!app.isPackaged`）和便携版（`PORTABLE_EXECUTABLE_*`）禁用自动更新，只保留手动下载链接。
- 发布新版本时必须把 `npm run dist` 生成的 `latest.yml` 一并上传到 GitHub Release。
- 页面运行在 `sandbox: true` 且启用上下文隔离，只通过 preload 暴露最小化的更新接口。

## 安全边界

- Electron 渲染进程关闭 Node.js 集成，并启用上下文隔离和 Chromium 沙箱。
- 桌面服务只监听回环地址，使用系统分配的空闲端口。
- HTTP 静态文件处理会拒绝越过 `public/` 的路径；`/api/problem-images/` 只允许 `<32位哈希>.<受支持扩展名>` 形式的文件名，只从 `data/problem-images/` 读取；`/api/ebooks/<id>/assets/` 同样只允许 32 位哈希位图文件名。
- 电子书上传限制 80 MB，正文与图片在服务端解析、清洗后入库（PDF 由 `pdfjs-dist` 在服务端解析并限制 4000 页，单页 4 MB / 总量 300 MB），前端不直接渲染原始 EPUB / HTML 电子书标记。
- 视频上传只接受白名单扩展名且限制 2 GB，视频 ID 由服务端生成并严格校验格式，播放流只读取索引记录对应的 `data/videos/` 文件，响应带 `X-Content-Type-Options: nosniff`；上传接口无鉴权，仅适用于本机或可信网络。
- AI 记忆问答接口 `POST /api/study-quiz` 请求体上限 16 MB，只读取所选页 / 章节的电子书文字或客户端提供的视频帧与补充文字发送给已配置的模型，帧数据校验 MIME、base64 与大小，响应不包含 API Key。
- 页面 CSP 只允许同源脚本和样式，题面中的原始 HTML 由 markdown-it 转义；图片允许同源本地缓存及 `http(s)` 远程地址，可能存在加载外部图片的隐私影响。
- 页面交互不依赖内联事件处理器：动态渲染的删除、展开、爬取结果操作、资料库、阅读器、视频、热力图与 AI 问答等按钮统一通过 `data-*` 属性和事件委托绑定，避免被 CSP 拦截。
- API Key 保存在 Chromium 的本地站点存储中。它不会被写入项目文件，但会以明文形式留在当前用户配置目录。
- 口胡服务仅向模型发送公开题面、最多两组可见样例、目标语言和用户口述，不会发送隐藏测试数据。
- 题面翻译与界面翻译使用 AI 引擎时会向所配置的模型发送题面字段或界面文案；使用免费引擎时会把这些文本发送给 Bing / Google 公共翻译接口。爬题自动翻译只发送识别为外语的题面字段，测试用例不参与翻译。
- 用户源码以启动软件的系统账号运行。`src/server/services/evaluator.js` 只提供尽力而为的资源护栏：全平台的墙钟超时与 2MB 输出截断；编译 15 秒；单组运行采用题目 `time_limit`（200ms–15s，缺省 5 秒）与 `memory_limit`（64–2048MB）；POSIX 下通过 `/bin/sh` 的 `ulimit -t` / `ulimit -f` 限制 CPU 时间与单文件写入，在支持 `RLIMIT_AS` 的系统上限制虚拟地址空间（Java 改用 `-Xmx`），Windows 仅依赖超时与 `taskkill /T`。这些限制不是安全沙箱，无法隔离文件系统与网络访问，只应执行可信代码。
- 更新检查只由服务端请求 GitHub 的公开接口（可附带 `GITHUB_TOKEN`），不上传任何本地数据；版本号、更新说明和下载链接均来自 GitHub API，前端用 `textContent` 或富文本渲染器展示，外链通过新窗口打开。
