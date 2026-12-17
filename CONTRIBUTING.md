# 提交规范与协作流程

本项目的 `main` 分支始终保持可用。所有改动——包括文档和依赖升级——都通过分支加 Pull Request（PR）合入，不直接向 `main` 推送。

## 1. 开始改动前

```bash
git switch main
git pull --rebase origin main
git switch -c <类型>/<简短说明>
```

分支名使用小写英文和连字符，前缀与提交类型一致：

| 前缀 | 用途 | 示例 |
|---|---|---|
| `feat/` | 新功能 | `feat/custom-code-templates` |
| `fix/` | 修复缺陷 | `fix/crawl-progress-stuck` |
| `docs/` | 只改文档 | `docs/contributing-guide` |
| `refactor/` | 不改变行为的重构 | `refactor/split-translator` |
| `test/` | 补充或修复测试 | `test/template-smoke` |
| `chore/` | 构建、依赖、配置 | `chore/pr-workflow` |

## 2. 提交代码

- **小步提交**：一个提交只做一件事；功能、测试、文档可以分多次提交。
- **提交信息**：第一行写 `<类型>: <做了什么>`（不超过 72 个字符），空一行后可补充原因或细节。

  ```text
  feat: add per-language custom code templates

  Keep unsaved template drafts when switching languages in the modal.
  ```

  常用类型：`feat`、`fix`、`docs`、`refactor`、`test`、`chore`。破坏性改动在类型后加 `!`，并在正文说明迁移方式。
- **提交前检查**：

  ```bash
  git status
  git diff --staged
  ```

  确认没有把 `node_modules/`、`release/`、`.env`、API Key、压缩包等无关或敏感文件带进来（`.gitignore` 已覆盖常见项，但不要依赖它兜底）。

## 3. 本地验证

运行应用只需要运行时依赖（`npm ci --omit=dev`）。提交前请安装开发依赖（`ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci` 可跳过 Electron 二进制下载）并执行：

```bash
npm run verify
npm run lint
npm run format:check
```

- `npm run verify` 会依次执行 `scripts/check.js`（全部 JS 语法、必需资源文件、题库完整性与口胡 Skill 结构）和 `npm test`。
- `npm run lint` 运行 ESLint（flat config），`npm run format:check` 检查 Prettier 格式；提交前可先运行 `npm run format` 自动格式化（当前格式范围包含 JS / JSON / YAML，不含厂商目录、HTML、CSS 与 Markdown 文档）。
- 改了界面：在浏览器中或启动桌面端实际点一遍相关路径，再补一个针对新交互的 DOM 冒烟测试（可参考 `test/` 中的现有用例）。
- 改了服务端消息协议：补 WebSocket 集成测试，并同步更新 `README.md` 的「WebSocket 消息」表格。
- 改了爬题、翻译等需要外网的逻辑：至少保证不联网时也有明确报错或降级，不要在测试里依赖真实外网。

## 4. 推送分支并创建 PR

```bash
git push -u origin <分支名>
```

推送后打开仓库页面，按提示点击 **Compare & pull request**，填写标题和说明（模板会自动带出改动内容、验证方式、影响范围三节）。标题沿用提交信息的格式，例如 `feat: add per-language custom code templates`。

PR 合并前确认：

1. **Checks** 中的 `verify` 显示绿色通过；
2. **Files changed** 自己完整看过一遍，没有误改和多余文件；
3. 如果改了界面或通信协议，说明里补充截图或手动验证过的路径。

## 5. 合并与收尾

- 推荐使用 **Squash and merge**：把一个 PR 的多个提交压成一个进入 `main`，历史更干净；合并时把 squash 提交信息改成最终想要的标题。
- 合并后删除远程分支，本地同步：

  ```bash
  git switch main
  git pull --rebase origin main
  git branch -D <分支名>
  ```

## 6. 几条约定的硬规则

- 不直接向 `main` 推送；不在共享分支上使用 `git reset --hard` 或强推。
- 已经推送的错误提交用 `git revert <提交号>` 生成反向提交来修正。
- 不提交压缩包（`*.zip` 已在 `.gitignore` 中）；需要分发安装包时使用 GitHub Releases。
- `main` 已开启分支保护（**Settings → Branches**）：必须经 PR 合并、`verify` 状态检查通过，且对管理员同样生效；禁止强推和删除 `main`。当前 `required_approving_review_count = 0`（无需人工批准），因此自己的 PR 在检查通过后即可直接 Squash 合并。

## 7. 出问题时

- PR 的 `verify` 失败：在本分支修复后再次推送，PR 会自动更新并重跑检查。
- 需要基于新 `main` 更新 PR：`git switch <分支名> && git rebase origin/main`，再 `git push --force-with-lease` 推送自己的分支（仅限自己的未合并分支）。
- 合并后才发现问题：新开一个 `fix/` 分支提交修复，再走一次 PR；不要重写已经进入 `main` 的历史。
