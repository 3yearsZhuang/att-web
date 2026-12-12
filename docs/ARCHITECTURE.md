# 架构说明

## 运行形态

ATT 有两种共享同一套服务端代码的运行形态。

- Web 模式由 `src/server/index.js` 启动，默认使用 HTTP `9877` 和 WebSocket `9876`。
- 桌面模式由 `src/desktop/main.js` 启动 Electron。Electron 先创建只监听 `127.0.0.1` 的动态端口服务，再把页面地址交给窗口。

桌面版把内置题库复制到 Electron 的 `userData/data` 目录。每次启动会更新 `problems.json`，已有的 `testdata` 不会被覆盖。

## 目录边界

| 目录 | 职责 |
| --- | --- |
| `public/` | 可静态托管的 HTML、CSS 和浏览器端 JavaScript |
| `src/server/` | HTTP 服务、WebSocket 调度和浏览器模式入口 |
| `src/server/services/` | 评测、爬题、模型接口、测试用例解析与持久化 |
| `src/desktop/` | Electron 主进程、窗口生命周期与用户数据迁移 |
| `data/` | 内置题库和随软件分发的判题数据 |
| `test/` | Node.js 内置测试运行器的回归测试 |
| `scripts/` | 静态检查等开发脚本 |
| `build/` | 安装包图标等 electron-builder 构建资源 |
| `release/` | 生成的 Windows 安装包，不进入 Git |

## 数据流

浏览器通过 HTTP 获取页面和题库，通过 WebSocket 发送编译、运行、提交、爬题和模型请求。评测服务只在本机启动，源码由服务端写入临时目录并交给已安装的编译器或解释器执行。

提交时优先读取 `data/testdata/<题号>.json`。该文件不存在或没有有效用例时，使用请求内携带的题目测试快照。模型生成用例使用原子写入，避免中途失败留下损坏的 JSON。

## 安全边界

- Electron 渲染进程关闭 Node.js 集成，并启用上下文隔离和 Chromium 沙箱。
- 桌面服务只监听回环地址，使用系统分配的空闲端口。
- HTTP 静态文件处理会拒绝越过 `public/` 的路径。
- API Key 保存在 Chromium 的本地站点存储中。它不会被写入项目文件，但会以明文形式留在当前用户配置目录。
- 用户源码以启动软件的系统账号运行。只应执行可信代码。
