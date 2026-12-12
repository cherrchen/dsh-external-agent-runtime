# ADR-0008: 第三方依赖与复用评估

## Status

Accepted

## Date

2026-12-11

## Context

任务要求优先复用官方协议 SDK 与成熟基础设施，所有第三方复用需经过 License、维护状态、依赖边界、安全性与适用性检查，不得整体移植其他项目的业务编排系统。仓库安全策略要求新依赖版本发布超过 7 天，且不放宽 `minimumReleaseAge`。

## Decision

| 依赖                                                                               | 用途 / 所在包                                | License    | 维护状态（2026-12-11）                                           | 版本策略                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------- | -------------------------------------------- | ---------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@agentclientprotocol/sdk`                                                         | ACP 协议、JSON-RPC 与类型；`adapter-acp`     | Apache-2.0 | 官方 SDK，高频发布（2.14.0 于 2026-12-10）                       | 选用发布已超过 7 天的最新版本（2026-12-11 时为 `2.12.1`），精确 pin                                                                                                                                                                                     |
| `@modelcontextprotocol/server`（MCP TypeScript SDK v2 的 server 包）               | Session 作用域 MCP Server；`tool-bridge-mcp` | Apache-2.0 | 官方 SDK（2.4.0 于 2026-10-23；2.5.0 于 2026-12-08 尚不足 7 天） | 精确 pin `2.4.0`；它同时是 ACP SDK 的可选 peer（`^2.4.0`），依赖面（zod、`@modelcontextprotocol/core`、`@opentelemetry/api`）明显小于 v1 的 `@modelcontextprotocol/sdk`（express、hono 等）。M4 实现时若其 transport 不满足需求，再评估 v1 并更新本 ADR |
| `ajv`                                                                              | Schema Validator Port 的实现；`plugin`       | MIT        | 成熟（8.20.0 于 2026-04-24 发布）                                | 精确 pin `8.20.0`；默认 draft-07，`$schema` 声明 2020-12 时按其编译，`strict`+`allErrors`，错误规整为 `$.path` 风格；编译失败 → `INVALID_INPUT`                                                                                                         |
| `@modelcontextprotocol/client`                                                     | 测试用真实 MCP 客户端；根 devDependencies    | Apache-2.0 | 官方 SDK（2.4.0 于 2026-10-23）                                  | 精确 pin `2.4.0`，仅测试/安全 spec 使用，不进任何包的运行时依赖                                                                                                                                                                                         |
| `prettier` / `oxlint` / `vitest` / `@vitest/coverage-v8` / `tsdown` / `typescript` | 工具链（devDependencies）                    | MIT        | 成熟                                                             | 发布超过 7 天的版本                                                                                                                                                                                                                                     |

参考项目（只读参考，不移植代码）：T3 Code（Provider Adapter / Capability / Transcript 测试思路）、Orca（共享 ACP Adapter 的进程与会话管理思路）、ACPX（ACP Client 行为）、`dsh-acp-adapter`（各 Agent 的 ACP 入口命令与兼容经验）、`dsh-loop-dock`（Session binding 记录方式）。以上均为 MIT License。若后续确需复用其中代码片段，需在代码处注明来源与 License，并在本 ADR 追加记录。

## Alternatives Considered

- **自行实现 ACP JSON-RPC**：重复实现标准协议，违反复用原则。
- **自行实现 MCP Server**：同上，违反复用原则。
- **MCP SDK v1（`@modelcontextprotocol/sdk`）**：功能完整，但运行时依赖面大（express、hono、cors 等）；作为 v2 不满足需求时的后备。

## Consequences

- 协议演进跟随官方 SDK；SDK 升级同样遵守 7 天规则，并须通过协议回放测试。
- `core` 与 `contracts` 不引入任何第三方运行时依赖（`arch:check` 强制）。

## Related Documents

- [ADR-0003 包拓扑](./ADR-0003-hexagonal-monorepo-topology.md)
- [ADR-0006 工具授权](./ADR-0006-zero-injection-session-scoped-tool-authority.md)
