# ADR-0007: 事件投影与 DSH 持久化记录

## Status

Accepted — 维护者于 2026-12-11 Architecture Alignment 选定方案 A（见「Architecture Alignment 结论」）

## Date

2026-12-11

## Context

AD-09 要求区分外部 Harness 自行执行的工具、通过 MCP 调用的贡献工具与 ACP 宿主能力；外部 Tool Call 只做观察与投影；不得伪造模型请求、Token Usage、System Prompt 或不可观察的内部推理步骤。M5 要求最大限度复用 DSH 原生 UI，不可等价映射的事件使用扩展事件与对应 Renderer。

DSH `0.2.2-rc.5` 的事实（[接缝调查 §4](../reference/dsh-upstream-seams.md#4-session-与持久化)）：

- 原生事件中，`step/start` 表示「一次模型调用及其工具执行」，`assistant/message` 嵌入「精确的模型流」，`tool/call` 表示「模型请求了一次（由 DSH 执行的）工具调用」，`request/header` 是模型请求头。外部 Harness 的模型调用不可观察。
- 树外插件自定义的 `SessionEventMap` 事件若不带 `ignorable: true`，重启后整个 Session 无法被读取；`session.append` 不提供该标记。
- 唯一写 `ignorable` 记录的公开函数 `appendPluginRecord` 被上游文档限定为仅仓库内 experimental 包可用。

## Decision

1. **使用的原生事件**（语义等价、不虚构）：`turn/start`、`user/message`（真实被接纳的用户输入）、`turn/end`（真实结局：`completed` / `aborted` / `error` 等），以及 ExternalAgent 的 Inbox 变化 `agent/inbox/spliced`。
2. **不使用的原生事件**：`step/start` / `step/end`、`request/header`、`request/context`、`system/message`、`assistant/attempt`、`tool/call` / `tool/result`、`model/selection`。外部 Harness 的消息、推理、工具观察、计划、权限请求等不映射为这些事件。
3. **外部输出的持久化**：以 `plugin:dsh-ear/<kind>` 形式的 ignorable 插件记录写入 Session 日志，由插件的 Conversation Event Definition 与 Renderer 呈现（复用 DSH 原生展示组件）。同时，Runtime Core 的投影契约（`RuntimeEvent`）保持与持久化方式无关，DSH 侧写入策略封装在 `adapter-dsh` 的单一模块中，可替换。

## Architecture Alignment 结论

维护者选定 **方案 A**：通过 `appendPluginRecord` 写入 ignorable 插件记录。约束：

- 调用只出现在 `adapter-dsh` 的单一持久化模块中，作为**受限依赖**登记在兼容矩阵与 ADR-0002 的上游耦合清单中；
- 插件必须容忍记录在上游格式迁移中丢失（读路径对缺失/未知记录降级显示，而不是失败）；
- Runtime Binding 不只依赖 Session 日志中的记录，以插件自有存储为准（见 ADR-0004）；
- 方案 D 的上游提案正文由本项目在 docs 中准备，是否提交由维护者决定。

## 备选方案

写入 ignorable 记录只能通过 `appendPluginRecord`，而上游文档禁止树外插件调用。可选方案：

| 方案                                                   | 说明                                                                                                 | 影响                                                                                |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A. 使用 `appendPluginRecord`（推荐，需记录为受限依赖） | 公开导出、运行时可用、重启/fork 保留、社区插件已在使用                                               | 违反上游的使用策略（非运行时强制）；格式迁移仅 best-effort 保留，插件需容忍记录丢失 |
| B. 外部输出仅存插件自有存储                            | Session 日志只含原生 turn/user 事件，外部输出由插件 Remote API 提供给自有 UI                         | 不违反上游策略；但无法复用 Conversation 的事件窗口、分页与重连，UI 复用度显著下降   |
| C. 映射为原生 `assistant/message` + 合成 `step`        | 原生 UI 直接展示                                                                                     | 虚构模型调用与步骤，违反 AD-09，**不采用**                                          |
| D. 上游最小改进提案                                    | 允许树外插件声明 ignorable 事件（如 `session.append` 的显式 ignorable 选项或插件记录白名单策略放宽） | 长期正确方案；需上游接受，不能作为当前交付依赖                                      |

原推荐：短期 A，同时准备 D 的上游提案；若维护者否决 A，则退回 B。维护者已选定 A。

## Consequences

- 原生会话列表、轮次结构、用户消息、排队与停止状态完全复用原生 UI。
- 外部输出依赖插件 renderer；插件卸载后这些记录被原生读者忽略（ignorable），Session 仍可读，但外部输出不可见；Runtime Binding 记录同样 ignorable，因此 fail-closed 不能依赖「读者拒绝未知事件」，而依赖 ADR-0004 的 `agent/created` 拦截与插件的 binding 存储。

## Related Documents

- [事件投影合同](../architecture/event-projection.md)
- [ADR-0004](./ADR-0004-dsh-integration-plugin-owned-external-agent.md)
- [DSH 上游接缝调查](../reference/dsh-upstream-seams.md)
