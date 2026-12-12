# 发版流程（Release Workflow）

本文档描述从版本号变更到 npm 发布与 GitHub Release 的完整流程。构建、测试与冒烟的细节见 [plugin-development-workflow.md](./plugin-development-workflow.md)，本文不重复。

## 发版模型

**手动打 tag 触发**：准备（同步发布状态文档 + 写 CHANGELOG）→ 版本号由 `scripts/bump-version.mjs` 写入 `package.json` → 打上 `v<version>` 标签并推送 → GitHub Actions 完成其余一切：

```text
# ① 准备：改文档与 CHANGELOG，提交
pnpm release patch --tag   # ② 改版本号 → commit → tag v<version>
git push origin main
# 等待该提交的 CI 全部通过，再推送标签
git push origin vX.Y.Z
        ↓ 触发 .github/workflows/release.yml
verify（等待标签提交在 main 上的 CI 通过） → publish（npm publish + GitHub Release）
```

## 发版前的准备

发版由 tag 触发，所以一切准备都发生在打 tag **之前**，先推送版本提交，确认 CI 通过后再推送标签：

1. **同步发布状态文档**。发布状态的唯一真源是[路线图 §进度总账](../roadmap/README.md#进度总账)，先把那里从"未发版"改成"随 `vX.Y.Z` 发版"；README 的支持版本说明与 `docs/` 下各 README 的版本句随之对齐。发版后**不要**再回头补这些句子，否则 tag 指向的树与它自己的文档不一致。
2. **写 CHANGELOG 条目**。在 [`CHANGELOG.md`](../../CHANGELOG.md)（英文对应 [`CHANGELOG.en.md`](../../CHANGELOG.en.md)）中新增 `## [X.Y.Z] - YYYY-MM-DD`，按 Added / Changed / Fixed 归类**使用者可见**的变更，不兼容变更单独成段写在最前；末尾的比较链接要指向新 tag。中英两份必须同批更新——它们是同一份逻辑文档，中文为准。
3. **本地跑一遍与 CI 相同的完整门禁**（见文末「验证」），全绿之后才进入 bump。

CHANGELOG 与 GitHub Release 正文的分工是刻意的，不要用其中一个替代另一个：CHANGELOG 是人工整理、跨版本累积的对外变更记录，随仓库与 npm 包一起发布；Release 正文由 `scripts/release-notes.mjs` 从 commit 历史生成，是同一版本的原始清单。

## 一次性配置

- **包名可用**：发布包是**无 scope** 的 `dsh-ear`（`packages/plugin/package.json`）。npm 上该名字必须未被占用，且你有发布权限；scope 注册一节不再适用。
- **Trusted publishing（OIDC）**：包在 npm 上存在后，在其 Publish settings → Trusted publisher 中登记本仓库与 `release.yml`。此后发布凭 GitHub Actions 的 OIDC 身份完成（`id-token: write` 权限），仓库不保存任何 npm 凭证，也无需配置 Secret。若在 npm 侧登记了 environment 名，还需给 publish job 声明同名 `environment:`。

## 版本号变更：`scripts/bump-version.mjs`

通过 `pnpm release` 调用（等价于 `node scripts/bump-version.mjs`）：

```sh
pnpm release patch                 # 0.1.0 -> 0.1.1
pnpm release minor                 # 0.1.0 -> 0.2.0
pnpm release major                 # 1.0.0
pnpm release 1.2.3                 # 直接指定版本
pnpm release prerelease --pre rc   # 0.2.0 -> 0.2.0-rc.1（再跑一次 rc.2、rc.3…）
```

行为：

- 默认只改写 `package.json` 的 `version`（保持文件其余部分逐字节不变），打印 `旧版本 -> 新版本`；
- `--tag`：改完后把 `package.json` 单独提交（`chore(release): v<version>`）并打 annotated tag `v<version>`。改写前若有任何已跟踪文件改动（包括插件 manifest）或该 tag 已存在，脚本拒绝执行——发版提交不允许夹带无关变更。

## Release Note：`scripts/release-notes.mjs`

```sh
node scripts/release-notes.mjs v0.1.0   # 本地预览，输出 markdown
```

读取 `git log <上一tag>..<当前tag>`，按 conventional commits 分类（Features / Bug Fixes / Improvements / Documentation / Other Changes），每条附 commit 链接；首个版本无上一 tag 时输出全部历史。发版 tag 必须在本地存在（`--tag` 打出的 tag 天然满足）。workflow 内的 GitHub Release 正文即由该脚本生成。

## Tag 规范与版本一致性

- tag 形如 `v0.1.0`，必须等于 `v` + **`packages/plugin/package.json`** 的 `version`（`scripts/bump-version.mjs` 只改这一个 manifest）。`release.yml` 在 publish 前强制校验，不一致直接失败——tag 与包内容永不错位。
- 先推送 main，等版本提交的 CI 通过后，再单独推送标签。

## `release.yml` 流程

1. **verify** 仅由版本标签推送触发。标签提交、工作流提交和 `main` 顶端必须一致。只接受同仓库、同一 SHA、`main` 分支、`push` 事件的最新 `ci.yml` 运行。若 CI 仍在执行则等待，不重复运行矩阵。约 3 分钟仍无匹配记录、等待超时、分支前进或结论不是 `success` 都会阻止发布。CI 的 `gate` 要求全部验证与宿主测试成功。若 CI 重跑成功且提交仍为 main 顶端，可重跑该标签的失败任务。同一标签的发布串行执行。
2. **publish**（`needs: verify`，ubuntu-latest）：
   - 检出 verify 已确认的 SHA，再次检查标签指向，校验 tag 与 **`packages/plugin/package.json`** 的 `version` 一致（发布版本的唯一载体；根 `package.json` 是私有 workspace 根，不参与发版）；
   - `pnpm install --frozen-lockfile && pnpm build`（`lib/` 不进 git，tarball 必须现构建；client 制品须在 pack 前就绪）；
   - `pnpm --filter dsh-ear pack --pack-destination "$GITHUB_WORKSPACE/dist"` 生成唯一 tarball。插件的 prepack 从根目录同步双语 CHANGELOG，自动转换仓库文档链接。生成副本不提交；
   - `node packages/plugin/scripts/check-pack.mjs "$tarball"` 校验该文件的包名、版本、必备文件、exports、patch 行和共享 chunk。本地 `pnpm pack:check` 默认自建临时包；
   - `npm publish "$TARBALL" --access public --provenance` 使用 npm trusted publishing 发布同一文件，随后 `gh release create` 附上该文件及生成的说明。

## 首次发布

首发 `0.0.1` 已由 npm 接收，原工作流取消后不再重复发布。恢复步骤使用 npm 已发布归档，比对其 SHA-512 和包内容，再补齐 GitHub Release。npm 来源证明指向首次运行的工作流提交 `cfd2006`。[可信发布者](https://docs.npmjs.com/trusted-publishers/)由包维护者在 npm 侧登记，工作流只使用 OIDC，无静态令牌回退。

## 验证

- 本地执行 `pnpm compat:check && pnpm verify:all`，另跑 `pnpm test`、`pnpm test:host` 与 `pnpm test:e2e`。跨平台结果以 CI 为准。
- 打 tag 前确认：`package.json` 的 `version`、CHANGELOG 的新条目（中英两份）与即将打出的 tag 三者指的是同一个版本。
- 发版完成后到 [npmjs 包页面](https://www.npmjs.com/package/dsh-ear) 与 GitHub Releases 页面确认版本、附件与 Release Note。
