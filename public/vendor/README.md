# 第三方前端资源

这里的文件是从 npm 包中原样拷贝的浏览器构建产物，随项目一起分发，页面不从 CDN 加载，保证离线可用。

| 目录 | 来源 | 版本 | 许可 | 说明 |
| --- | --- | --- | --- | --- |
| `katex/` | [KaTeX](https://katex.org/)（npm `katex`） | 0.19.1 | MIT | `katex.min.js`、`katex.min.css` 来自 `dist/`，`fonts/` 只保留浏览器优先使用的 `.woff2` 子集（20 个文件）。 |
| `markdown-it/` | [markdown-it](https://github.com/markdown-it/markdown-it)（npm `markdown-it`） | 15.1.0 | MIT | `markdown-it.min.js` 来自 `dist/browser/markdown-it.umd.min.js`。 |

升级步骤：安装新版本到临时 `node_modules`，把上述文件重新拷贝到对应目录，同步更新本表的版本号，然后运行 `npm run verify` 并手动打开一道含 Markdown / LaTeX 的题检查渲染效果。

各目录内的 `LICENSE` 为原始许可文本，请勿删除。
