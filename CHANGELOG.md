<div align="center">

# Changelog

中文 | [English](./CHANGELOG.en.md)

</div>

本文件记录每个**已发布**版本对使用者可见的变更。

- 格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 安装方式、受支持的上游运行时与已知限制见 [README](./README.md)。
- 每个版本的实施证据、编号口径与发布状态见[路线图 §进度总账](./docs/roadmap/README.md#进度总账)；GitHub Release 的正文由 `scripts/release-notes.mjs` 从 commit 历史生成，是本文件之外的完整原始清单。

## [0.0.1] - 2026-12-12

### Added

- **DSH External Agent Runtime（`dsh-ear`）首个版本**：把 Codex、Claude Code、Devin、OpenCode 等外部智能体宿主经 ACP 接入 DeepSeek Harness（DSH）的运行时框架与可发布插件包。
  - **Runtime Core**（`@dsh-ear/core`）：协议无关的会话生命周期、输入调度、取消/恢复与工具授权（`@dsh-ear/contracts` 公共类型、`@dsh-ear/testing` 测试替身）。
  - **Generic ACP Adapter**（`@dsh-ear/adapter-acp`）：ACP v1 传输、会话/配置/权限投影。
  - **DSH Integration Adapter**（`@dsh-ear/adapter-dsh`）：外部会话作为原生 agent 发布、fail-closed `agent/created` veto、未注册 preset 哨兵（插件缺席窗口的第二道防线）、审批桥（映射到原生 ApprovalPanel，仅 allow-once/reject-once）、`externalAgentRuntime` 会话投影。
  - **MCP 工具桥**（`@dsh-ear/tool-bridge-mcp`）：会话级端点——回环 Streamable HTTP + stdio 代理，Bearer 认证。
  - **可发布包 `dsh-ear`**（`packages/plugin`）：兼容性门禁（`externalAgentRuntimeCompat`）、宿主服务行（`ctx.externalAgentRuntime`）、浏览器 client 图锚点（原生 UI 复用：会话节点渲染、徽标/配置弹窗/审批入口）、原生 Remote namespace `externalAgentRuntime`。
  - **工程与验证**：精确版本 allowlist（当前 `0.2.2-rc.5`）、`unsupported`/`mixed`/`incomplete` 判定、升级车道、协议回放与真实 Agent 验证（Devin / OpenCode / Antigravity fixture 级 VERIFIED）、真实 Host 集成车道、Playwright 浏览器 E2E、打包产物冒烟、架构边界门禁与覆盖率基线。
- 仓库由通用脚手架演进而来：发布包名 `dsh-ear`、仓库 `github.com/cherrchen/dsh-ear`、环境变量 `DSH_EAR_COMPAT`；记录命名空间 `plugin:dsh-ear/*`。

### Fixed

- 修复首次安装时未配置外部 Agent 导致插件无法启用的问题。
- 浏览器的 Agent 选择器仅接收展示信息，启动参数、环境变量和运行时选项保留在宿主端。
- 并发恢复同一会话时共用一个 Agent。永久恢复失败会释放空闲等待者，工具发布失败会关闭新建的端点。

[0.0.1]: https://github.com/cherrchen/dsh-ear/releases/tag/v0.0.1
