# 架构总览

本文描述 DSH External Agent Runtime Framework 的目标架构与当前实现状态。产品定义见 [产品定义](../requirements/product-definition.md)；包拓扑决策见 [ADR-0003](../decisions/ADR-0003-hexagonal-monorepo-topology.md)。

## 1. 定位

本项目是一个**独立的 Agent Runtime Service**，不是 ACP-to-LLM Adapter，也不是另一个 Agent Harness：

- 外部 Harness（Codex、Claude Code、Devin、OpenCode……）保留自己的模型调用、认证、Prompt、Skills、MCP、上下文管理、Agent Loop、原生工具与 PTC（AD-01）；
- Runtime Service 只负责**会话生命周期、输入调度、能力适配、事件投影、运行时身份持久化与工具授权**；
- DSH Integration Adapter 把 Runtime Session 映射为 DSH 公共 `Agent` 合同的 ExternalAgent，与原生 Agent 共存（AD-02、[ADR-0004](../decisions/ADR-0004-dsh-integration-plugin-owned-external-agent.md)）。

## 2. 六边形结构

```text
                    ┌──────────────────────────── plugin（Composition Root）────────────────────────────┐
                    │                                                                                    │
  DSH Host ◄──── adapter-dsh ──► [Agent Application Port]                                              │
  (ctx.agents,       (ExternalAgent        │                                                           │
   sessions, UI)      Facade)              ▼                                                           │
                                   ┌──────────────── core ────────────────┐                            │
  其他插件 ────────► [Tool Contribution Port] │ Runtime Registry · Agent Registry │                     │
  (Fusion Mode…)                   │ Session Manager · Input Dispatcher   │                            │
                                   │ Capability Model · Event Contract     │                            │
                                   │ Tool Authority · Binding             │                            │
                                   └──┬──────────┬──────────┬──────────┬──┘                            │
                     [Agent Runtime Port] [Tool Exposure] [Persistence] [Host Capability]              │
                                      │          │           │             │                           │
                                adapter-acp  tool-bridge-mcp  plugin 存储   plugin（DSH 提供的基础设施）  │
                                      │          │                                                     │
                                 ACP Agent ◄── MCP（Session 作用域端点）                                 │
                    └────────────────────────────────────────────────────────────────────────────────────┘
```

- **Driving（入站）Port**：Agent Application Port（`ExternalAgentRuntimeApi`）与 Tool Contribution Port（`ToolContributionApi`），定义在 `@dsh-ear/contracts`，由 core 实现。
- **Driven（出站）Port**：Agent Runtime Port / Agent Session Port、Tool Exposure Port、Persistence Port、Host Capability Port、Schema Validator Port，定义在 `@dsh-ear/core/ports`，由 Adapter 实现。
- Adapter 之间互不依赖；组装只在 `plugin` 中发生。

合同细节见 [Port 与 Adapter 合同](./port-contracts.md)。

## 3. 关键运行时流程

1. **创建**：DSH 客户端经插件 Remote API 选择 Agent → `adapter-dsh` 调用 `createSession` → core 经 Runtime Port 启动 Harness、创建原生会话、持久化 Runtime Binding → `adapter-dsh` 用公开事务创建 DSH Session 并登记 ExternalAgent。
2. **输入**：原生 Composer → Session Controller → `ctx.agents.get()` 命中 ExternalAgent → `followup` / `steer` → core Input Dispatcher → Runtime Port `prompt` / `steer`。
3. **观察**：Harness 通知 → Adapter 翻译为 `RuntimeEvent` → core 封装为带序号的 envelope → `adapter-dsh` 投影为 DSH Session 事件 → 原生/插件 UI 渲染。
4. **恢复**：Host 重启 → 插件按 Binding 懒恢复 ExternalAgent；原生 Factory 对 External Session 的恢复被 fail-closed 拒绝。详见 [会话生命周期](./session-lifecycle.md) 与 [DSH Integration](./dsh-integration.md)。
5. **工具贡献**：其他插件 register → attach → grant → Harness 经 Session 作用域 MCP 端点调用 → core 每次调用重新授权。详见 [工具贡献与授权模型](./tool-authority.md)。

## 4. 当前实现状态

进度的唯一真源是 [路线图](../roadmap/README.md)。截至 M3：

- 已实现：Monorepo 工具链、`@dsh-ear/contracts` 公共合同、`@dsh-ear/core` 的 Port 定义与应用服务（Registry、Session Manager、生命周期、能力模型、输入调度、事件合同、Binding、工具授权）、`@dsh-ear/testing` Test Adapter 与合同/安全测试、`@dsh-ear/adapter-acp` Generic ACP Adapter（[ACP Adapter 说明](./acp-adapter.md)）、`@dsh-ear/adapter-dsh` DSH Integration（[DSH Integration](./dsh-integration.md)，真实 Host 验证通过）；
- 尚未实现：MCP Bridge（M4）、UI 投影（M5）。
