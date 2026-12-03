# Algorithm Training Tool (ATT)

![License](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-339933.svg)
![Offline First](https://img.shields.io/badge/Offline-First-1e5bb5.svg)
![Languages](https://img.shields.io/badge/Judge-C%2B%2B%20%C2%B7%20C%20%C2%B7%20Python%20%C2%B7%20Java-8fb1ff.svg)

> 可离线运行的算法学习助手 —— 一页之内完成「选 → 写 → 测 → 判」训练闭环。

ATT 是一个面向算法课学习与考证备战（NOIP / CSP / 蓝桥杯等）的本地训练平台。它把「题库、编辑器、评测机」装进一个零构建的静态页面 + 一个 Node 服务里：内置 133 题分级题库，支持 C++ / C / Python / Java 本地编译评测；提交判定使用与可编辑样例**完全解耦**的隐藏测试集；题目缺少测试数据时，可由你配置的 LLM 自动生成 5 组并落盘为本地评分基准。除可选的 AI 造数据与爬题出网外，全部能力**断网可用、零外部依赖**。

[快速开始](#快速开始) · [系统架构](#系统架构) · [判题链路（防作弊设计）](#判题链路防作弊设计) · [WS 协议](#ws-协议参考) · [FAQ](#常见问题)

---

## 目录

- [功能特性](#功能特性)
- [系统架构](#系统架构)
- [目录结构](#目录结构)
- [快速开始](#快速开始)
- [使用指南](#使用指南)
- [判题链路（防作弊设计）](#判题链路防作弊设计)
- [AI 造数据](#ai-造数据)
- [WS 协议参考](#ws-协议参考)
- [配置说明](#配置说明)
- [数据存储与隐私](#数据存储与隐私)
- [质量保障](#质量保障)
- [常见问题](#常见问题)
- [已知限制](#已知限制)
- [许可](#许可)

---

## 功能特性

### 核心模块

| 模块 | 说明 |
|------|------|
| **离线刷题与评测引擎** | 三栏界面（题库 / 题面与代码 / 训练面板）；`g++` · `gcc` · `python` · `javac` 四语言编译运行、多测试点自动判定（AC / WA / TLE / CE / RE） |
| **防作弊判题** | 样例仅供调试、可随意编辑；提交判定走隐藏测试集 + 本地 `testdata/` 权威基准，页面上改什么都不会影响判定 |
| **题库** | 133 题内置（简单 63 / 中等 60 / 困难 10，42 个标签），另支持 JSON 导入无限扩展 |

### 辅助模块

| 模块 | 说明 |
|------|------|
| **AI 造数据** | 把题目交给配置的 LLM 生成 5 组测试数据，归一化后写入 `testdata/{题号}.json`，此后提交判题直接取用 |
| **洛谷 / Codeforces 爬题** | 单题 / 题单 / 整场比赛三个粒度；官方样例自动合并；CF 无样例题自动触发 AI 补数据 |
| **随机一题** | 优先抽取「没写过」（未 AC 且未尝试）的题并高亮定位；纯本地逻辑，服务不在线也能用 |
| **进度统计** | 进度环、难度分布、标签云；提交记录留存最近 30 条（判定 / 用例通过率 / 耗时 / 代码快照） |
| **导入与备份** | JSON 题库一键导入；进度数据导出为 JSON 便于换机迁移 |
| **布局记忆** | 三栏拖拽分屏（题面 | 代码 | 面板），宽度本地记忆，刷新不丢 |

### 交互细节

- 快捷键：`Ctrl+B` 运行全部样例 · `Ctrl+Enter` 提交 · `Ctrl+S` 保存代码 · 编辑器内 `Tab` 输入 4 空格
- 代码自动保存（输入 1 秒防抖），切题 / 关页前强制落盘；每题按语言独立保存草稿
- 连接断线自动重连（3 秒间隔），重连后自动同步 LLM 配置
- 样例面板可直接编辑输入 / 期望输出（供「运行」调试），修改 800ms 防抖自动持久化
- 编译错误面板带行号高亮与关键错误行提取
- 双栏滚动条、深色科技风主题（PrimeDark 2.0）

## 系统架构

```
┌────────────────────────────────────────────────────────────────┐
│ 浏览器（纯静态 index.html，零构建 · 零框架 · 零外部资源）              │
│                                                                │
│  三栏界面                                                        │
│  ├─ 题库栏：搜索 · 难度筛选 · 随机一题 · 进度环                       │
│  ├─ 中栏：题面描述 × 代码编辑 × 编译/运行/提交                        │
│  └─ 训练面板：样例编辑 · 评测结果 · 提交记录                          │
│                                                                │
│  localStorage（用户数据层）                                        │
│  att-progress / att-custom-tests / att-judge-tests /              │
│  att-submissions / att-imported-problems / att-llm-* / att-split  │
└────────────┬───────────────────────────────┬────────────────────┘
             │ HTTP  :9877（页面与静态资源）     │ WebSocket :9876（指令通道）
             ▼                               ▼
┌────────────────────────────────────────────────────────────────┐
│ Node 服务 server.js                                              │
│                                                                │
│  ┌─ 评测引擎 ────────────────────────────────────────────┐      │
│  │  g++ -O2 -std=c++17 / gcc -O2 -std=c11                │      │
│  │  python -X utf8 / javac -encoding UTF-8               │      │
│  │  临时目录编译 → 多用例喂 stdin → 比对 stdout → 判定      │      │
│  └───────────────────────────────────────────────────────┘      │
│  ┌─ LLM 集成层 ─────────────────────────────────────────┐      │
│  │  OpenAI 兼容 /chat/completions + Anthropic /v1/messages │   │
│  │  8 家厂商预设 · 测试连接 · 拉模型列表 · 造测试数据          │      │
│  └───────────────────────────────────────────────────────┘      │
│  ┌─ 爬题模块 ────────────────────────────────────────────┐     │
│  │  洛谷：cookie 会话 + <script id="lentille-context"> JSON│      │
│  │  Codeforces：problemset.problems API                    │      │
│  └───────────────────────────────────────────────────────┘      │
└────────────┬────────────────────────────────────────────────┘
             │ 本地文件（权威判题基准）
             ▼
┌────────────────────────────────────────────────────────────────┐
│  problems.json（内置 133 题）      testdata/{题号}.json（AI 生成）   │
└────────────────────────────────────────────────────────────────┘
```

三层职责一览：

| 层 | 组成 | 职责 |
|----|------|------|
| 界面层 | `index.html`（原生 HTML/CSS/JS） | 交互、渲染、快捷键、本地数据管理、WS 消息编排 |
| 服务层 | `server.js`（Node，运行时依赖仅 `ws`） | 双端口服务、四语言评测链、LLM 适配、爬题、testdata 落盘 |
| 数据层 | `problems.json` / `testdata/` / localStorage | 内置题库、本地评分基准、用户进度与配置 |

设计原则：

1. **离线优先**——没有网络时除 AI / 爬题外全部功能照常
2. **判题权在服务端**——浏览器端没有任何「可信」数据，判定基准是本地文件
3. **零构建**——前端无打包器无框架，改 HTML 刷新即生效
4. **数据本地**——不上传任何用户数据，出网请求仅两条且直达官方端点

## 目录结构

```
att-web/
├── index.html          # 前端单页：全部 UI 与交互逻辑（~2100 行）
├── server.js           # Node 服务：评测 / LLM / 爬题 / testdata 落盘（~1000 行）
├── problems.json       # 内置题库（133 题）
├── testdata/           # AI 生成测试数据（testdata/{题号}.json，权威判题基准）
│   └── 21002.json      #   示例：官方 1 组 + AI 5 组
├── start.bat           # Windows 一键启动（自动清旧实例）
├── package.json        # name/version/scripts/engines
├── package-lock.json
├── LICENSE             # MIT
└── README.md           # 本文档
```

## 快速开始

### 环境要求

| 项 | 要求 | 说明 |
|----|------|------|
| Node.js | ≥ 18（开发验证于 Node 24） | 运行 `server.js` |
| C/C++ 评测 | `g++` / `gcc` 在 PATH | 如 MinGW / MSYS2 |
| Python 评测 | `python` 可执行 | |
| Java 评测 | `javac` + `java` 在 PATH | 主类名须为 `Main` |
| AI 造数据 | LLM API Key | 可选；OpenAI 兼容或 Anthropic 系任一 |
| 爬题 | 可访问洛谷 / Codeforces | 可选 |

### Windows（推荐）

双击 `start.bat`，脚本自动完成：

1. 检查 Node → 缺 `node_modules/ws` 时自动 `npm install ws`
2. **结束占用 9876/9877 的旧 node 实例**（保证每次双击都运行最新代码）
3. 新窗口启动 `node server.js`，自检双端口监听
4. 打开浏览器 `http://localhost:9877`

### macOS / Linux

```bash
npm install          # 仅安装 ws
node server.js       # 或 npm start
# 浏览器打开 http://localhost:9877
```

> **必须通过 HTTP 访问**。直接 `file://` 打开 `index.html` 会因浏览器 CORS 策略无法加载 `problems.json`，页面题库为空。

### 修改端口

```bash
ATT_PORT=9876 ATT_HTTP_PORT=9877 node server.js   # bash
$env:ATT_PORT=9886; $env:ATT_HTTP_PORT=9887; node server.js   # PowerShell
```

## 使用指南

### 基本训练流程

1. **选题**：左侧题库栏搜索 / 难度筛选（全部/简单/中等/困难），或点 🎲 **随机一题**
2. **写代码**：中栏编辑器（模板按语言预置）；`Ctrl+S` 保存、`Ctrl+B` 跑样例、`Ctrl+Enter` 提交
3. **调样例**：右侧「样例」面板直接编辑输入/期望输出，点「▶ 运行」逐用例比对（stderr 红色显示、退出码/信号/耗时）
4. **提交**：「⚡ 提交」按隐藏测试集判定；「结果」面板看逐用例通过情况；「提交」面板看历史记录（AC/WA/TLE/CE/RE + 代码快照）

### 随机一题

按「没写过」优先级抽样：

1. 优先抽「未 AC 且未尝试」的题；此池空了退抽「未 AC」；全部 AC 时提示
2. 抽中自动重置搜索/筛选到全量视图、滚动定位并蓝色闪烁高亮
3. toast 显示题号与剩余可抽量
4. **纯本地逻辑**——评测服务不在线也完全可用

### 爬取题目

「爬取」页四种粒度：

| 来源 | 输入 | 说明 |
|------|------|------|
| Codeforces 单题 | 题目 URL | 从 URL 解析 contest/problem 调 problemset API |
| Codeforces 整场 | 比赛 ID | 拉全部题目元数据 |
| 洛谷单题 | 题号（`P1000` 或 `1000`） | cookie 会话 + 页面内嵌 JSON 提取样例 |
| 洛谷题单 | 题单 ID | 拉题单内全部题目 |

爬取结果「加入题库」时：前 2 组作为可见样例，**全部用例进入隐藏集**；题号冲突时自动分配时间戳 ID。洛谷自带样例的题不自动触发 AI；CF 无样例题自动生成（进度可见）。

### 进度与备份

- 「统计」页：通过率、难度分布（易/中/难三段占比）、42 个标签的通过统计
- 「设置」页：导入 JSON 题库（格式见下）；导出进度 JSON（文件名 `att-progress-YYYY-MM-DD.json`）——换浏览器 / 换机可导回
- 「重置」清空全部进度（不可撤销）

**导入题库格式**（每题必填 `id`（正整数）、`title`（非空）、`tests` 数组且 `input`/`output` 均为字符串）：

```json
[
  {
    "id": 20001,
    "title": "自定义题：两数之和",
    "difficulty": "easy",
    "tags": ["自定义"],
    "tests": [{ "input": "1 2", "output": "3" }]
  }
]
```

## 判题链路（防作弊设计）

训练工具最容易「自欺」的地方：如果期望输出可以自己改，跑全对毫无意义。ATT 的解法是把**判题依据与用户可编辑数据彻底解耦**：

```
                用户可见层                    权威判题层（不可见不可改）
┌─────────────────────────────┐      ┌─────────────────────────────┐
│ 样例面板（可编辑）              │      │ ① 隐藏测试集                  │
│  - 「运行」比对用              │      │   选题瞬间固化，页面永不回显      │
│  - 仅供调试                   │      │ ② testdata/{题号}.json        │
└─────────────────────────────┘      │   服务端本地文件，AI 造数据落盘  │
                                     └─────────────────────────────┘
```

**提交判定顺序**（服务端执行，浏览器无法干预）：

```
提交 (judge)
   │
   ├─ testdata/{题号}.json 存在？── 是 ──► 以文件为测试集（source: local）
   │                                  （页面传来的 tests 被完全忽略）
   └─ 否 ──► 用消息内隐藏集快照判定（source: builtin）
              （选题瞬间从官方题固化，样例怎么改都不影响）
```

两条保证：

1. **选题即固化**——切到某题的瞬间，其隐藏集已从官方数据快照进 localStorage，之后的样例增删改与之无关
2. **落盘即权威**——一旦该题有 `testdata/` 文件，判定只认文件；页面传输的任何数据都被忽略

**当场验证方法**：把可见样例的期望输出改成 `999` 再提交——判定结果不变（该用例按真实期望值判）。「运行」会按改过的假值报错（这正是调试面板的用途），但「提交」绝不受影响。

## AI 造数据

### 配置（设置页）

| 字段 | 说明 |
|------|------|
| 服务商预设 | OpenAI / DeepSeek / Moonshot / 智谱 / 通义 / Anthropic / OpenRouter / 自定义（OpenAI 兼容）——选定自动填 Base URL 与默认模型 |
| API Key | 仅存浏览器 localStorage，出网直达所选厂商 |
| Base URL | 如 `https://api.deepseek.com`；填了自定义地址则按 OpenAI 兼容处理 |
| Model | 可点「拉取」从 `/models` 列出该 Key 可用模型填入下拉 |
| 温度 | 生成测试数据建议 0 ~ 0.7 |

「测试连接」发一条极小请求验证连通与延迟（思考型模型空响应也视为连通——小额输出仍在思考段属正常现象）。「保存并同步」把配置存本地并同步给服务进程（对 AI 造数据生效，密钥不出本机）。

### 生成流程

点「✨ AI 造数据」后服务端执行：

1. **组提示词**——题面全文（标题/描述/输入输出格式/数据范围）+ 官方样例前 3 组作为格式参考（few-shot 示例：5 组要求、输出约定、多行 `\n`）
2. **调模型**——`max_tokens 8192`，请求直发你配置的厂商
3. **解析归一**——剥 ```` ```json ```` 围栏 → 括号平衡截取数组 → `JSON.parse` → 每条归一为非空 `{input, output}`（数组值按行拼接，兼容 `stdin/expected` 等别名）；解析不出有效用例时报错并附 LLM 原文前 200 字
4. **落盘**——与官方原始样例合并写入 `testdata/{题号}.json`（原子写入：tmp 文件 + rename，避免半截文件）；文件含 `id/title/model/savedAt/officialCount/tests`

### 生成后的数据结构

```json
{
  "id": 21002,
  "title": "[NOIP 2002 普及组] 过河卒",
  "model": "deepseek-flash",
  "savedAt": "2026-12-02T17:32:33.000Z",
  "officialCount": 1,
  "tests": [
    { "input": "6 6 3 3", "output": "..." },   // 官方样例在前
    { "input": "1 1 0 1", "output": "..." }    // AI 生成 5 组在后
  ]
}
```

前 2 组进可见样例（带「自定义」徽标）供调试，其余全部进入隐藏判题基准；此后每次提交读取本地文件判定。

## WS 协议参考

前端与 `server.js` 之间全部交互走 `ws://localhost:9876` 的 JSON 消息（请求带自增 `id`，响应以同 `id` 回应；爬取类消息用 `requestId`）。完整消息表：

| 客户端发送 | 服务端响应 | 用途 |
|------|------|------|
| `{type:"ping"}` | `{type:"pong"}` | 连通性探测 |
| `{type:"set-llm-config", id, provider, apiKey, baseUrl, model, temperature, anthropic}` | `{type:"llm-config-set", id, ok, model}` | 同步 LLM 配置到服务进程 |
| `{type:"llm-test", id, ...config}` | `{type:"llm-test-result", id, ok, model, latency, echo}` / `+error` | 测试 LLM 连通 |
| `{type:"llm-list-models", id, ...config}` | `{type:"llm-models-result", id, models}` / `+error` | 拉取可用模型列表 |
| `{type:"compile", id, language, sourceCode}` | `{type:"compile-result", id, ...result}` | 仅编译 |
| `{type:"run", id, language, sourceCode, input, slotIndex}` | `{type:"run-result", id, slotIndex, ...result}` | 单输入运行（调试路径） |
| `{type:"run-batch", id, language, sourceCode, inputs[]}` | `{type:"run-batch-result", id, results[]}` / `+error` | 一编译多输入跑全部样例 |
| `{type:"judge", id, problem, language, sourceCode}` | `{type:"judge-result", id, source:"local"/"builtin", results[]}` | 提交判定（testdata 优先） |
| `{type:"crawl-cf", id, url}` / `{type:"crawl-cf", id, contestId}` | `{type:"crawl-progress", requestId}` → `{type:"crawl-result", requestId, ...problem}` | CF 单题 / 整场爬取 |
| `{type:"crawl-lg", id, pid}` / `{type:"crawl-lg", id, psId}` | 同上 | 洛谷单题 / 题单爬取 |
| `{type:"generate-tests", id, problem, llmConfig?}` | `{type:"agent-progress", id, stage}` → `{type:"agent-result", id, tests, savedTo}` / `+error` | AI 造数据并落盘 |
| 未知 type | `{type:"error", message}` | 兜底 |

判定结果用例对象结构：

```json
{
  "slotIndex": 0,
  "input": "...",
  "expected": "...",
  "stdout": "程序实际输出",
  "stderr": "错误输出（调试模式显示）",
  "code": 0,
  "signal": null,
  "timeOut": false,
  "time": 12,
  "pass": true
}
```

## 配置说明

| 配置项 | 默认 | 覆盖方式 | 说明 |
|--------|------|---------|------|
| WebSocket 端口 | 9876 | 环境变量 `ATT_PORT` | 评测指令通道 |
| HTTP 端口 | 9877 | 环境变量 `ATT_HTTP_PORT` | 页面与静态资源 |
| WS 服务地址 | `ws://localhost:9876` | 设置页「服务地址」（存 localStorage） | 非本机部署时改这里 |
| LLM 配置 | 各厂商预设 | 设置页（5 个 localStorage 键） | 详见 [AI 造数据](#ai-造数据) |
| 环境变量 Key | 无 | `LLM_API_KEY` | 服务端兜底配置（页面配置优先） |

编译参数（四语言实测命令行）：

| 语言 | 编译 | 运行 |
|------|------|------|
| C++ | `g++ -O2 -std=c++17 -DONLINE_JUDGE` | 产物 `.exe` 直接执行 |
| C | `gcc -O2 -std=c11 -DONLINE_JUDGE` | 同上 |
| Python | `python -X utf8 -m py_compile` | `python -X utf8 solution.py` |
| Java | `javac -encoding UTF-8`（主类名须为 `Main`） | `java -Dstdout.encoding=UTF-8 -cp . Main` |

> Windows 注意：产物统一加 `.exe` 后缀；编译产物待全部用例跑完再清理；输入通过 `proc.stdin` 喂入（避免程序等输入而超时）。

## 数据存储与隐私

**不上传任何用户信息**。所有数据分两类存放：

| 数据 | 存放处 | 键 / 文件 |
|------|--------|-----------|
| 进度（solved/attempted/代码草稿） | 浏览器 localStorage | `att-progress` |
| 可见样例（用户编辑后的） | localStorage | `att-custom-tests` |
| 隐藏测试集（判题快照） | localStorage | `att-judge-tests` |
| 提交记录（每题最近 30 条） | localStorage | `att-submissions` |
| 导入的题目 | localStorage | `att-imported-problems` |
| LLM 配置（含 Key） | localStorage | `att-llm-provider/key/url/model/temp` |
| 面板布局 | localStorage | `att-split` |
| WS 地址 | localStorage | `att-ws-url` |
| 题库 / AI 测试数据 | 本地文件 | `problems.json` / `testdata/*.json` |

出网请求仅两种，且直连官方端点、无中间层：①LLM 请求只发往你在设置页配置的厂商地址；②爬题只访问洛谷 / Codeforces 官方站点。断网时除 AI 与爬题外全部功能正常。

## 质量保障

交付前两类自动化验证（测试脚本随开发会话留存，jsdom 列为 devDependency）：

### 服务端全链（真实编译执行，非 mock）

| 组 | 内容 | 结果 |
|----|------|------|
| 全链路 | 生成 → `testdata/` 落盘 → 提交按本地文件判题（真实 `g++` 编译运行）；消息内故意携带**篡改过的假测试集**，结果仍 8/8 按文件判定 | 18/18 |
| 边界 | 思考型空响应（HTTP 200 空 content）、无 id 在途题不落盘、未落盘题回退 builtin、`savedTo` 为空 | 7/7 |
| 回归 | 历史缺陷复现（Result 属性覆盖、356 进程残留、题目引用污染等） | 60+ 项累计 |

### 页面行为（jsdom 逐模块执行）

| 组 | 内容 | 结果 |
|----|------|------|
| 渲染 | 133 题列表、进度环、搜索/筛选、随机抽样 | 7/7 |
| 交互 | 快捷键、样例编辑持久化、LLM 配置联动、断线恢复 | 7/7 |

> 质量哲学：**验证真实编译运行与端到端链路**，不做「仅连通性」的假绿。

## 常见问题

**Q：双击 start.bat 后页面报「未连接」？**
看 ATT-Server 窗口是否启动成功（双端口监听）；若端口被其他程序占用，脚本会自动结束旧 node 实例；仍失败则改用 `ATT_PORT`/`ATT_HTTP_PORT` 换端口启动。

**Q：重启后功能还是旧代码行为？**
旧实例占端口、新进程静默失败是历史根因。`start.bat` 现在启动前自动结束占用端口的旧 node；确认你运行的是仓库内最新 `start.bat`。

**Q：提交结果和样例运行不一致？**
设计行为：提交按隐藏集 / `testdata/` 判定，样例仅调试用（防作弊解耦），详见[判题链路](#判题链路防作弊设计)。

**Q：AI 造数据失败提示「返回空内容」？**
典型为思考型模型把 token 消耗在推理段，终答为空。换输出稳定的模型（`deepseek-chat` / `glm-4-flash` 等）或降低温度重试；错误信息含模型名、`finish_reason` 与响应原文片段，可直接定位。

**Q：CF 爬题只有标题没有题面？**
Codeforces 页面被 Cloudflare 拦截（403）时只能取元数据（标题/标签）。可用 AI 造数据补测试集，照样训练。

**Q：AI 生成的测试数据可信吗？**
建议抽查（`testdata/*.json` 为纯文本可直接编辑修正）。大模型可能给出错误期望输出；把它视为「快速扩展数据」的辅助，关键判定仍以官方样例/人工校验数据为准。落盘文件不覆盖官方样例（生成时自动带在文件前部）。

**Q：file:// 打开页面空白？**
CORS 限制导致题库加载失败。经 HTTP 访问：`start.bat` 或 `node server.js` 后开 `http://localhost:9877`。

**Q：换电脑怎么迁移数据？**
设置页「导出进度数据」下载 JSON；新机导入题库与数据（注意：隐藏集与提交记录依赖题号一致）。

**Q：支持哪些浏览器？**
任一现代 Chromium / Firefox / Safari。无 IE 支持。

## 已知限制

- 一键启动脚本仅 Windows；macOS / Linux 需手动 `node server.js`
- 评测依赖本机工具链（g++ / python / javac）在 PATH；Java 主类名须为 `Main`
- 隐藏集与 testdata 的 ID 体系面向单用户；多人多机共享题库时 AI 落盘数据不随 localStorage 走（文件在仓库/目录里）
- AI 生成测试数据建议人工抽查后作为长期判题基准（纯文本可手工修正）
- 并发评测无队列：同一时刻大量提交会排队执行，极端情况可能等待
- Windows 下载产物 `.exe` 后缀；其他平台产物无后缀（平台自适应）

## 许可

[MIT](./LICENSE) © 2026 wait-yyy

> AI生成
