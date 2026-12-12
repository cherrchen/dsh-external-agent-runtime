# ADR-0003: 六边形架构与 Monorepo 包拓扑

## Status

Accepted

## Date

2026-12-11

## Context

本项目要长期承载异构的外部原生 Harness（ACP、未来的 Codex App Server、Claude Agent SDK 等），并通过 DSH Integration Adapter 映射为 DSH ExternalAgent（AD-02、AD-03）。核心领域必须独立于 DSH、Cordis、ACP SDK 与任何厂商 SDK；具体 Adapter 不得相互依赖；组装由 Composition Root 完成。DSH 插件以单个 npm 包经 `dsh plugin add` 安装。

## Decision

1. 采用 TypeScript + pnpm Workspace Monorepo，内部包使用私有作用域 `@dsh-ear/*`，以源码导出（`exports` 指向 `src/index.ts`）并以 `workspace:*` 引用。
2. 包与依赖方向（箭头表示「可以依赖」）：

   ```text
   contracts  ←  core  ←  adapter-acp
                      ←  tool-bridge-mcp
                      ←  adapter-dsh
                      ←  testing
   plugin（Composition Root）→ 以上全部
   ```

   - `contracts`：公共、协议无关的类型与错误模型，零运行时依赖；
   - `core`：domain / application / ports，只依赖 `contracts`；
   - `adapter-acp`、`tool-bridge-mcp`、`adapter-dsh`：各自只依赖 `contracts` 与 `core`，互不依赖；
   - `testing`：Test Adapter 与测试替身，只用于工程测试；
   - `plugin`：唯一可发布包 `dsh-ear`，是 Composition Root，负责依赖注入与 DSH bundle 挂载。

3. 发布拓扑：只发布 `plugin`。tsdown 把 `@dsh-ear/*` 内联打包，`@deepseek-ai/*` 保持 external（peer）。公共 API 类型从发布包的入口再导出，发布产物中不得残留 `@dsh-ear/*` 引用（`pack:check` 断言）。
4. 依赖边界由 `pnpm arch:check`（`scripts/check-architecture.mjs`，基于 TypeScript Compiler API）自动检查：工作区依赖白名单、禁止的外部前缀（core/contracts 禁止 `@deepseek-ai/`、`cordis`、`@agentclientprotocol/`、`@modelcontextprotocol/`、`node:child_process` / `node:net` / `node:http`）、禁止跨包深路径、导入必须在 package.json 声明、禁止包图循环。
5. 与任务书建议结构的调整：
   - `agent-registry` 不单独成包：Agent Registry 是核心领域的一部分，放入 `core`（它只依赖 Persistence Port 的 `AgentDefinitionSource`）；
   - `ui` 暂不单独成包：客户端代码在 M5 前没有实际职责，先作为 `plugin` 的 client 入口；若 M5 的 renderer 规模需要，再拆出 `packages/ui`；
   - 不提前创建空壳包：`adapter-acp`、`tool-bridge-mcp`、`adapter-dsh` 在各自里程碑开始时创建。

## Alternatives Considered

- **单包 + 目录约定**：无法用包边界与自动检查阻止 core 引入 DSH/ACP 依赖。
- **每个包独立发布**：DSH 插件加载机制只需要一个插件包；多包发布会引入版本协调与安装复杂度，且内部包没有稳定公共语义。
- **dependency-cruiser 等第三方边界工具**：可行，但仓库已有 TypeScript，自写检查器规则更贴合本项目（工作区依赖白名单、package.json 声明一致性），且无新增依赖。

## Consequences

- Core 可在没有 DSH 与 ACP 的环境中完整测试（G1）。
- 新增 Harness 协议只需新增一个实现 Agent Runtime Port 的 Adapter 包，并在 Composition Root 注册。
- 内部包无独立版本；公共合同的稳定性通过发布包的公共入口与 contracts 测试维护。

## Related Documents

- [架构总览](../architecture/overview.md)
- [Port 与 Adapter 合同](../architecture/port-contracts.md)
- [ADR-0002 上游耦合策略](./ADR-0002-upstream-coupling-policy.md)
