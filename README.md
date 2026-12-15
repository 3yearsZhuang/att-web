# Algorithm Training Tool (ATT)

ATT 是面向算法课程和竞赛备考的本地练习软件。页面在同一处提供选题、代码编辑、样例运行、提交判题、题面/界面翻译、电子书阅读和口胡挑战，内置 **133 道题、318 组样例**，支持 C++、C、Python 和 Java。侧栏资料库使用文件夹树整理题目与电子书；电子书支持导入 EPUB、TXT 和 Markdown 并在内置阅读器中阅读。安装依赖及所需工具链后，题库、编辑、运行、判题、阅读和进度统计可离线使用；翻译功能需要联网或配置模型接口。

[快速开始](#快速开始) · [做题与题库](#做题与题库) · [资料库与电子书](#资料库与电子书) · [判题规则](#判题规则) · [AI 造数据](#ai-造数据) · [口胡挑战](#口胡挑战) · [技术参考](#技术参考) · [自检与排查](#自检与排查)

## 快速开始

### 安装与启动

推荐 **Node.js 24.15.0 或更新的 24.x 版本**。`package.json` 声明最低版本为 Node.js 22.12。安装依赖和语言工具链时请预留网络连接。

在项目目录执行

```sh
npm ci --omit=dev
npm start
```

浏览器版打开 [http://127.0.0.1:9877](http://127.0.0.1:9877)。页面通过 HTTP 加载题库，通过 `ws://127.0.0.1:9876` 连接评测服务。点「运行」前先确认页面显示「已连接」。

开发桌面版时安装完整依赖并运行

```sh
npm ci
npm run desktop
```

桌面版会在 `127.0.0.1` 上使用系统分配的空闲端口，不需要手动设置 WebSocket 地址。生成 Windows 安装包和便携版可运行 `npm run dist`，产物位于 `release/`。

Windows 浏览器版也可以双击 [start.bat](./start.bat)。脚本使用默认端口，并会结束它在这两个端口上找到的 Node 监听进程。机器上同时运行其他 Node 服务时，优先使用上面的命令手动启动。

### 语言工具链

按需安装一种或多种语言，并确认相应命令在 `PATH` 上可执行。

| 语言 | 命令和要求 |
| --- | --- |
| C++ | `g++`，支持 C++17 |
| C | `gcc`，支持 C11 |
| Python | Python 3，Windows 使用 `python`，macOS 和 Linux 使用 `python3` |
| Java | JDK，提供 `javac` 和 `java`，程序入口为 `Main` 类 |

### 启动时更换端口

例如，在 PowerShell 中用 HTTP 端口 `9887` 和 WebSocket 端口 `9886` 启动。

```powershell
$env:ATT_HTTP_PORT = '9887'
$env:ATT_PORT = '9886'
npm start
```

在 Bash 中可运行 `ATT_HTTP_PORT=9887 ATT_PORT=9886 npm start`。打开 `http://localhost:9887`，在「设置」里把评测服务地址调整为 `ws://localhost:9886`。浏览器按站点地址保存进度，HTTP 端口变化后会使用另一份浏览器存储。

### 版本更新检查

软件启动约 1.5 秒后会自动检查更新，之后每 5 分钟检查一次，并在回到页面或恢复联网时补查。检查由本机服务请求 GitHub 的公开接口，结果在服务端缓存 10 分钟；可通过环境变量 `GITHUB_TOKEN` 提高 API 限额，不联网时只会静默跳过，不影响离线使用。

发现比当前版本更新的 GitHub Release 或 `main` 分支版本号后，顶部「检查更新」按钮会高亮为「⬆ 有新版本 vX.Y.Z」并提示一次。点击可查看更新说明、下载安装包或便携版；「稍后提醒」在 24 小时内不再弹出，「忽略此版本」不再为该版本显示提示。也可以在「设置 → 关于」中手动检查，手动检查会绕过服务端缓存（15 秒内重复点击除外）。

**Windows 安装版支持自动更新（1.5.5 起）**：软件启动后由 `electron-updater` 检查 GitHub Release，发现新版本时在后台自动下载安装包；下载完成后会自动弹出更新提醒，确认「立即重启更新」即可静默安装并重启，顶部按钮同时变为「⏻ 重启更新 vX.Y.Z」。直接退出软件也会在退出后自动安装，无需手动下载，也不需要再打开 GitHub。选择「稍后提醒」后 24 小时内不再弹窗。启动后约 4 秒检查一次，之后每 30 分钟检查一次。便携版不支持自更新，仍会显示手动下载链接；1.5.5 之前的旧安装版需要手动安装一次 1.5.5 才能获得自动更新能力。

发布自动更新版本时，需要同时上传 `npm run dist` 生成的 `latest.yml`（以及按需上传 `.blockmap`）和安装包；安装版读取的是 `latest.yml` 中的版本与文件信息。是否更新以 `package.json` 的版本号为准：发布新版本时请递增版本号并推送。GitHub Release 附件的文件名包含 `Setup` 的 `.exe` 视为安装包，其余 `.exe` 视为便携版；只有 `main` 分支版本号提高、尚无对应 Release 时会提示查看最新提交。可用 `ATT_UPDATE_REPO=owner/repo` 临时指定其他 GitHub 仓库作为更新源。

## 做题与题库

1. **选题。** 侧栏资料库用文件夹树组织题目与电子书，可按标题、标签、作者或文件名搜索，也可按难度筛选。「随机一题」优先选择尚未尝试的题，并会自动展开题目所在文件夹。
2. **写代码并调试。** 切换到所需语言，在「样例」面板添加或编辑输入和期望输出。按 `Ctrl+B` 或点「运行」批量执行。编辑器内按 `Ctrl+S` 可立即保存草稿，切题或切换语言时也会保存。在「设置 → 代码模板」中可按语言自定义新题的初始代码；模板保存在当前浏览器，已有草稿不受影响，也可在确认后保存并应用到当前代码。编译或运行出错时，编辑器会在对应行叠加高亮和红色/橙色波浪线、把行号标红，并在「结果」面板列出可点击的错误项（含行号、列号与报错信息）；点击错误项会跳转到代码中的出错位置，修改该行后对应标注自动消失。「编译」「运行」「提交」都会触发这套报错定位。
3. **提交并复盘。** 按 `Ctrl+Enter` 或点「提交」。在「结果」查看用例通过情况，在「提交」回看每题最近 30 条记录及其代码快照。
4. **翻译题面。** 打开非中文题面（如从 Codeforces 爬取的英文题）时会自动弹出 Chrome 风格的「翻译英语页面？」提示：选择目标语言（默认中文简体），可勾选「始终翻译」让后续外语题面自动翻译，点「翻译」即可翻译标题、描述、格式与数据范围；也可在题面面板工具栏手动翻译，并在免费引擎与 AI 翻译间切换。译文会在当前会话内缓存，可随时切换原文/译文。
5. **语言翻译器。** 点右上角「🌐 翻译器」打开浮窗，可翻译任意文本，支持中、英、日、法、德、西互译。默认使用**免费翻译引擎**（Bing 翻译，国内网络可直连；失败自动切换 Google 备用通道），无需任何 API 配置，联网即可用；也可切换到 AI 翻译（需 LLM 配置）。支持粘贴页面选中文本、交换语言、勾选「自动」后输入停顿即自动翻译、复制译文，按 `Ctrl+Enter` 快速翻译。
6. **整页语言切换。** 点右上角「🈶 界面语言」选择目标语言，系统会把当前页面所有界面文案批量翻译并替换；默认使用免费翻译引擎（无需配置），也可在弹窗中切换为 AI 翻译（需 LLM 配置）。选择「简体中文」可恢复原文。语言偏好保存在浏览器 `att-ui-lang`，再次打开会自动恢复；翻译结果按语言缓存在浏览器中。
7. **题面渲染与原题链接。** 题目描述、输入格式、输出格式和数据范围支持 Markdown（标题、加粗、列表、引用、代码块、表格、链接、图片）与 LaTeX 数学公式（`$...$`、`$$...$$`、`\(...\)`、`\[...\]`）。渲染库随项目放在 `public/vendor/`，离线可用；题面中的原始 HTML 会被转义，链接在桌面端用系统浏览器打开。爬取 Codeforces 带图题目时，题面图片会下载到 `data/problem-images/` 并改写为站内地址 `/api/problem-images/...`，断网也能显示；下载失败的图片保留原始地址，手动导入的 Markdown 图片仍按原始地址联网加载。爬取得到且有来源地址的题目会在题面标题下方及爬取预览卡片中显示「原题链接 ↗」，在新标签页或系统浏览器中打开原题页面。

### 导入自定义题库

在「设置」的题库导入区选择 JSON 文件。文件顶层为数组。每题填写正安全整数 `id`（可写为十进制字符串）和非空 `title`。`tags` 与 `tests` 可省略。若提供 `tests`，每条用例都要有字符串 `input` 和 `output`，空字符串可表示空输入或输出。系统按题号和已填写的来源 URL 去重。

```json
[
  {
    "id": 20001,
    "title": "两数之和",
    "description": "读入同一行的两个整数，输出它们的和。",
    "difficulty": "easy",
    "tags": ["入门"],
    "tests": [{ "input": "1 2\n", "output": "3\n" }]
  }
]
```

### 从题站获取题目

「爬取」页接受 Codeforces 单题 URL 或比赛 ID、洛谷题号或题单 ID。需要评测服务和对应站点可访问。所有爬取结果会在预览及加入题库前自动转换为简体中文，覆盖标题、题目描述、输入输出格式和数据范围；原本为中文的字段不会重复翻译，公式、变量和测试用例保持原样。外语题面使用免费翻译服务，需要网络；翻译失败时会明确提示，不会把未翻译结果当作成功结果返回。洛谷题面会保留原始 Markdown / LaTeX，并读取 `background`、`description`、`formatI`、`formatO` 与 `limits`（时间毫秒、内存 KB 换算为 MB）。Codeforces 的题目元数据取自官方 API，题面与样例取自题目页 HTML：官方题目页有 Cloudflare 防护，直接请求会返回 403 验证页，因此服务端会依次尝试直连、Google 翻译代理和 allorigins 代理，直到拿到含 `problem-statement` 的页面；随后解析题目描述、输入输出格式、`Note`、时间/内存限制以及 `sample-tests` 中的全部输入输出样例（兼容新版 `data-content` 与旧版 `<pre>` 写法），并把 Codeforces 的 `$$$...$$$` / `$$$$...$$$$` 公式转换为 `$...$` / `$$...$$`。题面中的图片会在爬取时下载到 `data/problem-images/`，题面里的图片地址改写为本地地址 `/api/problem-images/<hash>.<ext>`（按内容哈希去重，单张上限 10 MB、每题最多 30 张）；下载失败或不是受支持的位图格式时保留原链接，不会影响题目入库。所有来源都失败时会明确报错，不再静默回退成只有标题的题目。AI 造数据的入口只在「爬取」页：单题预览缺少样例时会自动调用，已有样例时可在爬取结果中点击「AI 补充造数据」。整场比赛或洛谷题单的批量结果中，每道题的卡片都提供「AI 造数据」按钮，也可以点击顶部「AI 造数据（N 题）」按顺序为尚未生成的题目逐题生成，全部完成后可「全部重新生成（AI）」。把抓取的单题加入题库时，前两组用例显示为样例，完整用例用作该题的提交测试集；批量加入时已生成 AI 数据的题目使用「自带样例 + AI 用例」的完整判题集，并可保存为可见样例。

## 资料库与电子书

**文件夹整理。** 侧栏默认把题目放在「未分类」中，点击「＋ 新建文件夹」可创建自定义文件夹（支持嵌套子文件夹）。文件夹支持重命名、删除（其中的内容会移到上一级，不会被删除），悬停或聚焦时显示操作按钮。题目和电子书可以：

- 直接拖拽到任意文件夹或「未分类」；
- 点击条目右侧的 `⇄` 按钮，在弹窗中选择目标文件夹，或「新建文件夹并移动过去」；
- 在文件夹内通过搜索框按关键词检索，搜索结果会标注所属文件夹路径。

文件夹结构和分配关系保存在当前浏览器（桌面版保存在应用用户数据目录）；删除文件夹不会删除题目和电子书文件。

**导入电子书。** 点击「导入电子书」或将文件拖到某个文件夹行上即可导入，支持 **EPUB、TXT、Markdown（.md）**，单个文件上限 80 MB。先点击某个文件夹再点「导入电子书」，新书会直接放进该文件夹；否则放进「未分类」。导入时服务端会解析书籍：

- EPUB：读取 `container.xml` 与 OPF，按 `spine` 顺序提取章节，读取 `dc:title` / `dc:creator`，并用 EPUB3 `nav` 或 NCX 目录补全章节标题；章节内的插图保存到 `data/ebooks/<id>/`，正文中的图片地址改写为站内地址 `/api/ebooks/<id>/assets/<hash>.<ext>`；脚本、样式、事件属性、`javascript:` 链接等会被清理，只保留安全的排版标签。
- TXT：自动识别 UTF-8 / UTF-16 / GB18030 编码，按「第 X 章 / Chapter N / 序章 / 前言」等标题分章；没有章节标题时按约 12000 字分节。
- Markdown：按一、二级标题分章，使用内置 markdown-it 渲染并转义原始 HTML。

**阅读器。** 点击侧栏中的电子书即可打开阅读器：左侧目录列出全部章节，顶部可切换章节、上一章 / 下一章、调整字号、显示或隐藏目录。阅读进度（章节与滚动位置）和字号会按书记住，下次打开自动恢复；`←` / `→` 键可翻章，`Esc` 或「✕ 关闭」返回欢迎页。阅读器与做题区互斥：打开电子书时不会误触发 `Ctrl+Enter` 提交等做题快捷键，重新选择题目即可回到代码界面。删除电子书会同时移除 `data/ebooks/` 中对应的解析结果和图片资源。

## 判题规则

| 操作 | 用例来源 | 影响范围 |
| --- | --- | --- |
| **运行** | 当前页面可见、可编辑的样例 | 用于调试，显示实际输出与样例期望输出 |
| **提交** | 优先读取 `data/testdata/<题号>.json` 中有效且非空的 `tests`。本地文件缺少可用用例时，使用请求中的提交用例快照 | 更新通过状态和提交记录 |

纯本地练习依靠两套用例区分样例调试与提交判定。选题时会为提交保留一份原始用例快照，因此更改可见样例的期望输出只会影响「运行」。生成 AI 数据后，提交优先使用落盘文件中的完整用例。

服务端为每次评测创建临时工作目录，同一批次编译一次，再顺序运行用例，完成后清理产物。Python 的编译阶段执行语法检查。编译限时 **15 秒**，单组运行限时 **5 秒**。通过判定要求进程正常退出、未超时，且实际输出与期望输出在统一换行并去除首尾空白后完全一致。题面显示的时间和内存字段用于题目信息展示，当前服务使用上述固定超时。

## AI 造数据

AI 造数据的入口只在「爬取」页：爬取的单题没有自带样例时会自动生成；已有样例时可在爬取结果中点击「AI 补充造数据」或「重新生成」。整场 Codeforces 比赛或洛谷题单的批量爬取结果支持逐题或整场排队生成：每题卡片有独立的「AI 造数据」按钮和状态提示，顶部按钮按顺序逐题调用模型（同时只发送一个请求），已完成的题目可以单独「重新生成」。题库中已有题目的「样例」面板不再提供 AI 造数据按钮，可手动添加或编辑样例。

在「设置 → LLM 接口」选择服务商，填写 Base URL、模型 ID 和 API Key。可填写接口前缀或完整端点。服务支持 Chat Completions、Responses 和 Anthropic Messages。自定义的无鉴权兼容接口可以留空 API Key。

- **测试连接**调用当前表单里的模型，检查它能否返回文本。支持模型列表端点的服务可使用「拉取」。
- **保存并同步**把配置保存在当前浏览器，并同步到该浏览器的评测连接。造数据也可以直接使用当前表单中的有效配置。
- **AI 造数据**请求模型生成 5 组用例，并读取其中有效的结果。解析支持 JSON 数组、代码围栏，以及 `tests`、`test_cases`、`cases` 等包装字段。生成用例保留合法的空输入或空输出。

服务端把原始样例和新用例合并写入 `data/testdata/<题号>.json`，文件包含 `id`、`title`、`model`、`savedAt`、`officialCount` 和 `tests`。在爬取结果中生成时，页面会在完成后提供「加入题库」按钮，加入后前两组显示为可见样例，提交使用保存的完整用例；批量生成时每题使用预先分配且不与现有题库冲突的题号保存，整场「全部加入题库」后这些题号保持不变，已生成用例会写入对应题目的判题测试集。桌面版写入用户配置目录，不修改安装包内的数据。长期使用的生成用例建议用参考解核对输入和答案。

命令行可通过 `LLM_PROVIDER`、`LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL` 和 `LLM_TEMPERATURE` 设置服务端默认配置。造数据按**本次请求配置 → 当前连接配置 → 服务端环境变量**的顺序选取配置。

## 口胡挑战

口胡挑战是题目页中的可选模式。选择题库题目并打开代码区后，点击工具栏的「✦ 口胡挑战」即可进入。用户描述完整解法，AI 阅读题面后直接生成当前语言的代码。

挑战规则由仓库内的 [kouhu-mode Skill](./skills/kouhu-mode/SKILL.md) 约束。

- 用户口述是算法决策的唯一来源。
- 题面只用于理解输入输出、数据范围和检查遗漏，不会自动补齐用户没有说出的算法。
- 循环规则、数据结构、边界情况、特殊分支、初始化方式和并列处理都必须明确口述。
- AI 可以生成语言模板、输入输出解析和题面要求的框架代码。
- 未描述的决定以遗漏项或 `TODO(KOUHU)` 保留，不会由 AI 猜测。
- 生成完成后还会执行一次独立审查。审查发现代码存在口述未支持的逻辑时，代码预览仍可查看，但「应用到编辑器」会被禁用。
- 隐藏测试不会发送给模型。挑战提交后，页面根据公开题面和本次口述显示遗漏复盘。

口胡草稿、生成结果、已应用代码和挑战记录按「题目 ID + 语言」保存在浏览器 `att-kouhu-v1` 中。应用代码后可以继续使用普通编译、样例运行和隐藏测试提交。只有编辑器里的代码仍与口胡应用结果完全一致时，本次提交才会计入口胡挑战记录。

口胡挑战复用「设置 → LLM 接口」中的模型配置。一次生成包含代码生成和约束审查两次模型调用。

## 技术参考

### 组件与数据

`public/` 使用原生 HTML、CSS 和 JavaScript。模块划分、桌面数据目录及安全边界见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。题面 Markdown 与 LaTeX 由 `public/js/rich-text.js` 调用 `public/vendor/` 下的 markdown-it 和 KaTeX 渲染，来源版本与许可见 [public/vendor/README.md](./public/vendor/README.md)；两个库缺失时自动退回纯文本。代码报错由 `public/js/diagnostics.js` 解析 g++/gcc、javac、Python 的编译与运行时报错，`public/js/code-errors.js` 负责在编辑器上绘制行高亮、波浪线并支持点击定位。版本更新检查由 `src/server/services/update-checker.js` 提供 `GET /api/update-check`（`force=1` 强制刷新，默认走 10 分钟缓存），`public/js/update-check.js` 负责定时轮询、更新弹窗和提示；桌面安装版还通过 `src/desktop/main.js` 与 `preload.js` 接入 `electron-updater` 自动下载，并在弹窗中提供「立即重启更新」。

```text
浏览器 ── HTTP 9877 ──────► src/server ──► public/、data/problems.json
                                     └──► data/problem-images/、data/ebooks/
浏览器 ── WebSocket 9876 ─► src/server ──► 本机编译器、解释器和 JVM
                                      ├──► data/testdata/、模型接口与题站
                                      └──► skills/kouhu-mode/SKILL.md
```

| 数据 | 位置 |
| --- | --- |
| 题库和已生成的判题用例 | [data/problems.json](./data/problems.json)、`data/testdata/<题号>.json` |
| 爬取题目的本地题面图片 | `data/problem-images/` |
| 导入的电子书解析结果与插图 | `data/ebooks/<id>.json`、`data/ebooks/<id>/`（桌面版位于用户数据目录） |
| 做题状态、代码草稿、提交记录 | 浏览器 `att-progress`、`att-submissions` |
| 四种语言的自定义代码模板 | 浏览器 `att-code-templates` |
| 导入题目、编辑后的样例、提交用例快照 | 浏览器 `att-imported-problems`、`att-custom-tests`、`att-judge-tests` |
| 服务地址、面板布局和已保存的模型配置 | 浏览器 `att-ws-url`、`att-split`、`att-llm-*` |
| 口胡草稿、生成结果和挑战记录 | 浏览器 `att-kouhu-v1` |
| 自动翻译外语题面的偏好 | 浏览器 `att-auto-translate` |
| 界面语言偏好和界面翻译缓存 | 浏览器 `att-ui-lang`、`att-ui-dict-<语言>` |
| 更新检查忽略的版本、已提示的版本和稍后提醒 | 浏览器 `att-update-ignored-version`、`att-update-notified-version`、`att-update-snooze` |

「导出进度」把做题状态和草稿写入 `att-progress-YYYY-MM-DD.json`，用于查看和归档。「导入题库」读取题目数组。「重置」清除做题状态和草稿。完整迁移涉及浏览器站点数据和项目的 `data/testdata/` 文件。

已保存的 API Key 以明文写入浏览器本地存储，经 WebSocket 发送给评测服务，再由评测服务用它向所配置的模型端点认证。AI 造数据发送题面、约束及最多三组原始样例。口胡挑战发送净化后的题面、最多两组可见样例、目标语言和用户口述，不会发送隐藏测试。题面翻译与界面翻译在 AI 引擎下会把题面字段或界面文案发送给所配置的模型；免费引擎会把对应文本发送给 Bing / Google 公共翻译接口。爬题自动翻译只发送识别为外语的题面字段，测试用例不参与翻译。评测时，源码通过 WebSocket 交给本机服务执行。

评测使用启动服务的系统账号权限，HTTP 和 WebSocket 默认监听所有网络接口。请在本机运行可信代码，并通过防火墙限制其他设备对两个端口的访问。题面里的 Markdown 图片可能加载外部 `http(s)` 地址（爬取时已下载成功的本地缓存图片除外），只应导入来源可信的题库。电子书导入接口只接受 EPUB / TXT / Markdown，会清理正文中的脚本和危险链接；上传接口没有登录校验，请只在可信的本机网络中使用，不要将服务直接暴露到公网。

### 电子书 HTTP 接口

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/ebooks` | 列出全部电子书元数据（标题、作者、格式、章节数、大小、导入时间） |
| `POST /api/ebooks?name=<文件名>` | 以请求体原始字节上传并解析电子书，成功返回 `201` 与 `{ ok, ebook }` |
| `GET /api/ebooks/<id>` | 读取解析后的章节 HTML |
| `GET /api/ebooks/<id>/assets/<文件>` | 读取 EPUB 插图（只允许 `<32位哈希>.<png/jpg/gif/webp/bmp>`） |
| `DELETE /api/ebooks/<id>` | 删除电子书及其资源 |

### WebSocket 消息

消息为 JSON 对象。评测和模型响应以 `id` 对应请求。爬取进度和结果使用 `requestId` 对应请求，单题结果中的 `id` 是题号。

| 请求 `type` | 主要字段 | 响应 `type` 和结果 |
| --- | --- | --- |
| `ping` | — | `pong` |
| `compile` | `id`、`language`、`sourceCode` | `compile-result`，含 `compiled` 或 `error` |
| `run` | `id`、`language`、`sourceCode`、`input`、可选 `slotIndex` | `run-result`，含退出状态和输出 |
| `run-batch` | `id`、`language`、`sourceCode`、`inputs` | `run-batch-result`，结果通过 `slotIndex` 对应用例 |
| `judge` | `id`、`problem`、`language`、`sourceCode` | `judge-result`，`source` 为 `local` 或 `builtin`，并返回 `results` 或 `error` |
| `crawl-cf` / `crawl-lg` | `id`、`url` 或 `contestId`、`pid` 或 `psId` | `crawl-progress` → `crawl-result`，单题返回题目信息，批量返回 `problems` |
| `set-llm-config` | `id` 和模型配置字段 | `llm-config-set`，含 `ok` 和可选 `model` |
| `llm-test` / `llm-list-models` | `id` 和模型配置字段 | `llm-test-result` / `llm-models-result` |
| `generate-tests` | `id`、`problem`、可选 `llmConfig` | `agent-progress` → `agent-result`，成功时含 `tests`、`judgeTests`、`savedTo` |
| `kouhu-generate` | `id`、`problem`、`language`、`narration`、可选 `llmConfig` | `kouhu-progress` → `kouhu-result`，含代码、遗漏项、审查结果和 `applyable` |
| `translate-problem` | `id`、`targetLang`（`zh-CN` / `en`）、`problem`、可选 `llmConfig` | `translate-result`，成功时含 `translation`、`model` |
| `translate-problem-free` | `id`、`targetLang`、`problem` | `translate-result`，成功时含 `translation`、`model`；免费引擎，无需 `llmConfig` |
| `translate-text` | `id`、`text`、`sourceLang`、`targetLang`、可选 `llmConfig` | `translate-text-result`，成功时含 `translation`、`model` |
| `translate-free` | `id`、`text`、`sourceLang`、`targetLang` | `translate-free-result`，成功时含 `translation`、`model`；免费引擎，无需 `llmConfig` |
| `translate-page` | `id`、`strings`、`targetLang`、可选 `llmConfig` | `translate-page-result`，成功时含 `translations`、`model` |
| `translate-page-free` | `id`、`strings`、`targetLang` | `translate-page-result`，成功时含 `translations`、`model`；免费引擎，无需 `llmConfig` |

`language` 取 `cpp`、`c`、`python` 或 `java`。提交结果的 `results` 用例对象包含从 0 开始的 `id`，以及 `pass`、`stdout`、`stderr`、`code`、`signal`、`timeOut`、`time`、`expected` 和 `actual`。`time` 以毫秒计。`source: "builtin"` 表示使用随请求提交的用例，来源可以是内置题或导入题。

`problem` 沿用上文的题库结构。评测请求通过 `problem.tests` 携带提交用例。模型配置字段为 `provider`、`apiKey`、`baseUrl`、`model` 和 `temperature`。生成结果中的 `tests` 是新增用例，`judgeTests` 包含原始样例和新增用例。

## 自检与排查

### 验证运行和提交

在新浏览器配置中启动服务，选择第 1 题 **A+B Problem** 和 Python，用下面的代码运行样例并提交。两次都应显示 `3 / 3`。

```python
print(sum(map(int, input().split())))
```

把第一组可见样例的期望输出改成 `999`。再次「运行」应为 `2 / 3`，再次「提交」应为 `3 / 3`。刷新后检查修改的样例和代码草稿是否保留。这个流程可同时验证连接、语言工具链、样例保存和提交用例的来源。

修改代码后可运行 `npm run verify`。它会检查所有 JavaScript 文件、题库完整性、口胡 Skill 结构和构建资源清单，并执行测试用例解析、数据持久化、HTTP/WebSocket、口胡模式、翻译服务、报错解析、更新检查、电子书解析/接口及 Python 判题回归测试。修改 Skill 后还可以使用 `skill-creator` 附带的 `quick_validate.py` 校验目录。

所有改动请走分支加 Pull Request 合入 `main`，提交信息、验证要求和分支保护见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

### 常见问题

| 现象 | 排查方法 |
| --- | --- |
| 页面空白或题库加载失败 | 启动服务后，从 HTTP 地址打开页面，再检查 `/health` 和 `/problems.json` 是否可访问。 |
| 网页显示「未连接」 | 确认 `npm start` 的日志、端口是否被占用，并核对「设置」里的 WebSocket 地址。 |
| 编译失败或提示找不到命令 | 在启动服务的同一终端运行相应工具链的版本命令，修正 `PATH` 后重启服务。 |
| 测试模型返回 `401` / `403` | 检查当前表单里的 API Key、账户权限和模型权限。 |
| 模型返回 `404` 或响应不是 JSON | 检查 Base URL 指向的接口及模型 ID。支持列表接口时，可先点「拉取」。 |
| 模型没有返回正文或可用用例 | 查看页面提示里的结束原因和接口报错，确认模型支持所用接口，再重试生成。 |
| 检查更新失败或提示频率受限 | 确认本机能访问 GitHub；匿名 API 每小时限额 60 次，可设置 `GITHUB_TOKEN` 提高限额。服务端缓存 10 分钟，稍后重试即可，不影响离线评测。 |

## 许可

[MIT](./LICENSE) © 2026 wait-yyy

> 本文档由 AI 辅助整理。
