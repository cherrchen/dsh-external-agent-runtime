# ADR-0006: 默认零注入与 Session 作用域工具授权

## Status

Accepted

## Date

2026-12-11

## Context

AD-04/05/06/07 要求：禁止接入 DSH PTC；默认不向外部 Agent 注入任何工具；向其他插件提供协议无关的 Tool Contribution API；工具授权与 Session、贡献者、生命周期绑定，撤销后即使 Agent 缓存了旧定义也必须拒绝；不得假定 Agent 支持运行中动态更新 MCP Server。

## Decision

1. **四个独立动作**：register（贡献者声明工具与 handler）、attach（注入某个 Session）、grant（授权该 Session 执行，可带过期时间与次数上限）、execute（每次调用时重新校验）。任何一步都不隐含下一步。合同见 `packages/contracts/src/tools.ts`。
2. **贡献者作用域**：API 以 `contributor(id)` 返回贡献者门面；宿主（DSH 适配层）根据调用插件身份分配 `id`，贡献者只能操作自己的工具。插件卸载时调用 `dispose()` 撤销其全部注册、注入与授权。
3. **调用时授权检查**（全部在 core，顺序固定）：Session 处于可服务状态 → 工具已注册且未注销 → 工具代次（generation）与暴露时一致 → 已注入该 Session → 存在未撤销、未过期、未用尽的 grant → 参数通过 JSON Schema 校验 → 执行（带超时与取消）。每次尝试写入审计记录。
4. **真正的零注入**：Session 没有任何已注入工具时，不向 Harness 传递任何 MCP Server（不传空的 bridge）。Session 创建/恢复前已注入工具时，ACP Adapter 在原生 `session/new` / `session/resume` 中附带 Session 专属 MCP 端点。
5. **诚实的暴露状态**：运行中新增工具时，若该 Session 已有 bridge 端点，则更新工具列表并发送 MCP `tools/list_changed`，报告 `refresh-unverified`（Harness 是否重新读取不可观测）；若没有端点且 Harness 不支持运行中添加 MCP Server，则报告 `pending`（下次创建/恢复时暴露）或 `unavailable`，不伪造支持。
6. **端点隔离**：每个 Session 一个 MCP 端点（HTTP 端点使用不可猜测的路径与 Bearer token；stdio 端点由本地代理进程经带 token 的本地连接回到 Host），端点关闭后其上的调用失败；代次号使旧端点、旧定义上的调用被拒绝。
7. **安全边界声明**：Session 作用域工具授权只约束「贡献的工具」，不约束外部 Harness 自身的文件、终端与网络权限，也不能替代 OS Sandbox。

## Alternatives Considered

- **默认总是挂载一个空 bridge**：便于后续动态添加，但改变了 Harness 的工具/MCP 面，违反零注入。
- **在 Adapter 内做授权**：每个 Adapter 重复实现，且 Adapter 不得拥有安全决策。
- **注册即可用 / 注入即授权**：违反 AD-06。

## Consequences

- 安全关键路径集中在 core，可用 Test Adapter 完整测试正反向用例（M4 安全测试）。
- 某些 Harness 只能在会话创建/恢复时接收工具，Fusion Mode 等调用方需在创建会话前完成 attach。

## Related Documents

- [工具贡献与授权模型](../architecture/tool-authority.md)
- [Port 与 Adapter 合同](../architecture/port-contracts.md)
