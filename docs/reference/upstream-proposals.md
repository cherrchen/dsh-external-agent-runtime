# 上游最小改进提案（草案）

本文整理本项目已识别、但当前只能绕行的 DSH 上游缺口，以及可提交的最小上游提案正文。**草案状态：未提交；是否提请上游由维护者决定。** 相关决策见 [ADR-0004](../decisions/ADR-0004-dsh-integration-plugin-owned-external-agent.md)、[ADR-0007](../decisions/ADR-0007-event-projection-and-durable-records.md)。

## 提案 1：外部 Agent 会话的持久所有权标记（fail-closed 冷恢复缺口）

### 问题

树外插件可以把自有 `Agent` 实现经 `agents.enter/announce` 挂进 DSH，但原生 `session/fork`、会话恢复（`agents.resume` → factory）路径对「这条 Session 属于哪个 Agent 实现」没有持久判断依据：

- 插件的 veto 依赖 serial `agent/created` 监听器与插件自有 binding 存储（[ADR-0004](../decisions/ADR-0004-dsh-integration-plugin-owned-external-agent.md) 决策 4）；
- **插件未加载时（卸载、或兼容门禁拒绝该版本）没有监听器**——**已部分缓解**：external session 的 header 现在写入刻意未注册的 preset 哨兵（`EXTERNAL_SESSION_AGENT_PRESET`），原生 controller 的 `resolve()` 系冷恢复路径在 `ctx.agents.resume` 之前经 `composeAgent` → `presets.resolve` 以 `agent-preset/not-found` 失败关闭；**残余**：`session/create` 的 `claim`/`reuseLive`/`reuseSetup` blank-reuse 用**请求方** preset 直走 `agents.resume`（workspace 作用域「新建会话」点击可命中 blank external session；cwd-only 刻意调用不要求 workspace 成员）、fork/subagent 等绕过 `presetForObservation` 的直调路径、以及不挂 `agent-preset-registry` 的 profile（acp/sdk/default）——这些仍可能在插件缺席时把 external session 原生接管；
- fork 出的原生子会话没有 binding，veto 只能依赖「继承前缀含插件记录」这一间接证据。

### 提案（最小改动，二选一或组合）

**A. Session header 持久所有权字段**：`SessionHeader` 增加可选字段（如 `agentOwner?: string`，取值为注册的 Agent 实现标识）；持久层创建时写入。原生 factory 的 resume/admission 路径在 header 存在 `agentOwner` 且与 factory 所属实现不符时拒绝（fail closed），并在错误信息中给出 owner。外部实现由插件在创建事务中写入该字段。此方案把所有权判据放进持久层，插件缺席时依然生效。

**B. Registry 恢复准入钩子**：`AgentRegistry` 增加公开的 serial `agent/resume-admission`（或 waterfall）事件/钩子，`agents.resume` 在调用 factory 前 dispatch；任一监听器可抛错拒绝恢复。树外插件据此在不依赖 `agent/created` 时序的前提下拦截。此方案更通用，但依赖插件仍在场——**不能单独关闭「插件缺席」窗口**，建议与 A 组合。

### 影响面

- A 需要 `SESSION_FORMAT_VERSION` 评估与持久层迁移策略（新增可选 header 字段，旧读者按未知字段策略处理）；B 只新增公开事件，无格式变更。
- 两者都不改变现有原生 agent 行为（`agentOwner` 缺省 = 原生）。

## 提案 2：允许树外插件声明 ignorable Session 事件（ADR-0007 方案 D）

### 问题

`session.append(type, data)` 追加的自定义 `SessionEventMap` 事件不带 `ignorable: true` 信封标记；`validateStoredEvents` 在重启读路径拒绝「未知且非 ignorable」类型（`dsh-session-persistence` `storage-contract.ts`）。树外插件因此**无法安全地**向 Session 日志写入自有事件类型——唯一公开出口是 `appendPluginRecord`，而上游文档把它限定为 `packages/experimental/` 内部使用（`verify-plugin-record-callers` 门禁；非运行时强制，属使用策略而非能力限制）。本项目目前以此受限依赖交付（ADR-0007 方案 A）。

### 提案（最小改动）

任选其一：

1. **`session.append` 增加显式 ignorable 选项**：如 `append(type, data, { ignorable?: boolean })`，仅允许插件前缀命名空间（如 `plugin:<owner>/`）或显式 capability 声明的类型使用，防止插件把必需事件标成可忽略而破坏读者。
2. **放宽 `appendPluginRecord` 的使用策略**：将「仅 `packages/experimental/`」改为「任何插件可用，但记录必须带 owner 前缀且被标记为 best-effort/可迁移丢失」，与现有实现语义一致。

方案 1 更干净（语义显式、读者策略不变）；方案 2 改动最小（仅文档/门禁策略）。

### 影响面

- 读路径 `validateStoredEvents` 不变；写入侧新增一个受约束的公开能力。
- 对本项目：若被接受，可移除 `appendPluginRecord` 受限依赖登记（ADR-0002 受限依赖清单），改用正式 API。

## 备选（不提请上游时的现状）

- 提案 1 未被接受：插件加载时 veto 兜底；**preset 哨兵已把插件缺席窗口从「必然原生接管」缓解为「仅残余路径可接管」**（残余清单见提案 1 问题节与 [DSH Integration](../architecture/dsh-integration.md) §5）；卸载插件前仍应先显式关闭其 external sessions（`externalAgentDsh.closeSession`），哨兵之前创建的旧会话没有该保护。
- 提案 2 未被接受：维持 `appendPluginRecord` 受限依赖（单模块隔离、读者容忍缺失），或退回 ADR-0007 方案 B（外部输出仅存插件自有存储，UI 复用度下降）。
