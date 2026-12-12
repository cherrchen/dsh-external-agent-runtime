<div align="center">

# tool-contributor（示例插件）

中文 | [English](./README.en.md)

</div>

一个最小的第三方 DSH cordis 插件示例：向**外部 Agent 会话**贡献工具。它演示 `ctx.externalAgentRuntime.tools`（Tool Contribution API）的完整生命周期——register → attach → grant →（Harness 调用）→ revoke/dispose。

对应文档：[插件开发者指南](../../docs/guide/plugin-developer.md) · [工具贡献指南](../../docs/guide/tool-contribution.md) · [public-api](../../docs/reference/public-api.md) §2.3 · [工具权限架构](../../docs/architecture/tool-authority.md)。

## 它做什么

- `cordis.patch.yml` 挂一行，`inject: [externalAgentRuntime]`——本插件（`dsh-ear`）缺席或兼容门禁拒绝时该行不启动；
- `apply(ctx)` 拿 `runtime.tools.contributor('example.tools')`，注册两个工具：`echo`（回显参数）与 `host_uptime`（返回宿主进程 uptime）；
- 提供 `exampleContributor` cordis 服务：`registrations`（toolId）、`calls`（宿主内执行证据）、`attachAndGrant(sessionId)`（一步完成注入+授权）、`contributor`（完整 facade，供 revoke/detach/list）；
- `ctx.effect` 清理里 `contributor.dispose()`——插件卸载即吊销全部 grant/attachment/registration。

## 安装与使用

把本目录作为一个 bundle 插件装进 DSH（与运行时插件并存）：

```sh
dsh plugin --profile web add /path/to/examples/tool-contributor
```

**注册 ≠ 注入 ≠ 授权**：光 `register` 不会向任何 Harness 暴露工具。要让某个外部会话能用，需对**选中的会话**执行：

```js
const tools = ctx.get('exampleContributor') // 或注入/查找该服务
await tools.attachAndGrant(sessionId, { maxCalls: 10 }) // 可选 grant 约束
// 之后：tools.contributor.revoke(grant.grantId) / detach / dispose
```

哪些会话获得工具、何时 attach，是**消费方自己的策略**——本示例不替任何会话做决定（真实场景可由你的 UI/Remote 层、会话投影 fold 或固定清单驱动）。

## 验证语义

- Harness 侧看到工具需 attach **且**（会话下次创建/重挂时）mcpServers 注入生效——`attach` 返回的 `ToolExposure.state` 如实报告 `exposed`/`pending`/`refresh-unverified`/`unavailable`；
- revoke / detach / `dispose()` / 会话关闭后，即使 Harness 缓存了旧工具定义，再调用也会被拒（`UNAUTHORIZED`，审计记录 `ToolAuditRecord`）；
- 会话工具权限只管贡献工具，不限制 Harness 自有工具，也不是 OS 沙箱。

## 文件

- `index.js` — 插件本体（零依赖、无构建步骤；JSDoc 注释即类型参考）
- `cordis.patch.yml` — bundle patch（单行 insert + inject）
- `package.json` — `dsh.bundle.patch` 声明
