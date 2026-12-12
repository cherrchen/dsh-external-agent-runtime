# 使用外部 Agent

本指南面向**DSH 使用者**：如何配置外部 Agent（ACP Harness）、创建外部会话、理解审批与配置语义、以及已知限制。架构与接缝细节见 [DSH 集成](../architecture/dsh-integration.md) 与 [事件投影](../architecture/event-projection.md)；各真实 Agent 的实测能力见 [兼容矩阵](../reference/agent-compatibility-matrix.md)。

## 这个插件做什么

插件把外部 Agent Harness（经 ACP 协议启动的进程，如 `devin acp`、`opencode acp`）接入 DSH：外部会话是**正式的 DSH 会话**——出现在原生会话列表、用原生 composer 提交/排队/停止、历史可回放、宿主重启后自动恢复。区别在于：模型调用、推理、工具执行都发生在 Harness 进程内，DSH 只观察并如实呈现，**不虚构**原生模型事件。

## 1. 配置 agents[]

外部 Agent 在 service 行的 cordis config 里声明（默认空——不配置就没有可创建的外部会话）。每个条目：

```yaml
- id: dsh-ear-service
  config:
    agents:
      - id: devin # 稳定 id，创建会话时引用
        displayName: Devin # 可选，默认同 id
        command: devin # 可执行名或绝对路径
        args: [acp] # ACP 入口参数
        env: # 可选：追加到继承环境的变量（可能含敏感值，永不进日志）
          SOME_FLAG: '1'
        # flavor / hostCapabilities / runtimeOptions：可选的 runtime 扩展，见 ADR-0005/AD-05
```

把它写进你的组合 patch（与 `dsh plugin add` 安装的插件行并存），然后 `dsh --profile web --dump-config` 确认 service 行带上了 `config.agents`。已验证的启动命令清单见[兼容矩阵 §1](../reference/agent-compatibility-matrix.md)。

## 2. 创建外部会话

两处入口（同一个对话框）：

- **会话 Hero**：空白会话页顶部的「New external session」；
- **侧边栏底部**：Sessions 列表下方的同名动作（任何页面都可用）。

对话框里选一个已配置的 Agent、确认工作目录（默认当前 workspace 目录，可手动改或浏览选择），点 Create。宿主完成创建事务后自动打开新会话。创建出的会话与原生会话并列于侧边栏，标题取自首条被接纳的输入。

## 3. 对话体验

- **Composer**：原生提交、排队、停止全部可用。停止会把 runtime turn 取消，时间线出现「turn cancelled」通知。
- **时间线节点**（全部带 `External` 来源标记）：
  - `external-message`：Harness 回报的助手/用户文本（Markdown 渲染）；
  - `external-reasoning`：Harness 自报的思考内容（折叠，标注「Reported by the harness」）；
  - `external-tool`：观察到的工具调用卡片——标题、状态、输入、输出（含 diff 与 terminal 引用），标注「Executed by \<harness\>」。DSH 没有执行它；
  - `external-plan`：Harness 发布的计划快照；
  - `external-notice`：非 completed 的 turn 结局（cancelled / failed / refused 等）与 runtime 级失败。
- **会话头部徽标**：显示 `External` 标签、agent id 与运行状态（starting/running/idle/detached/closed/failed），齿轮打开配置弹窗。注意：**空白会话期**（首个 turn 开始前）原生会隐藏整个会话头部 chrome，徽标与齿轮暂时不可见——此时用 composer 上方的提示条入口（见 §4）。
- **重连与历史**：刷新页面或重启宿主后，会话从侧边栏重开，历史按原生事件窗口回放出**相同的节点序列**；宿主重启后的恢复走 lazy attach——你发消息前不会重新拉起 Harness 进程。

## 4. 权限审批

Harness 发起 `session/request_permission` 时，请求经宿主审批桥进入**原生 ApprovalPanel**（与原生工具审批同一个界面）：

- 「Allow once」→ Harness 收到其提供的 `allow-once` 选项；「Reject」→ `reject-once`。**永远不会**替你选择 `allow-always`/`reject-always`——原生审批结果没有「总是」语义。
- 宿主的审批策略（含自动批准 / `never` 档位）同样治理这些请求；审批服务缺席、请求已过期、或 Harness 没提供对应选项时，请求按 `cancelled` 结算（fail closed，绝不自动允许）。
- 这只约束 Harness **询问**你的权限；它不限制 Harness 自身的文件/终端/网络权限，也不约束其自有工具的权限模型。

## 5. 配置选项（模型 / 模式 / 推理强度）

配置权威属于外部 Runtime：Harness 自己通告的 config options（ACP `configOptions`，如 model / mode / thought_level）按类别分组显示在配置弹窗里。

- **入口**：composer 上方提示条的 **Settings** 按钮（任何时候可用），或会话头部徽标的齿轮（非空白会话）。
- **生效方式**：选择即经 Remote → runtime → ACP `session/set_config_option` 下发；Harness 回报 `config.updated` 后界面自动刷新。
- **原生模型选择器不适用**：外部会话的模型由 Harness 决定。原生 picker 没有按会话隐藏的接缝，因此仍然可见但菜单为空（没有可选的原生模型）；此时请用上面的配置弹窗。对原生模型发起选择会得到 `UNSUPPORTED` 拒绝——外部 Runtime 的配置权威不会被覆盖。

## 6. 工具贡献（可选）

其他 cordis 插件可以向外部会话贡献 MCP 工具（零注入默认；attach+grant 后 Harness 才能看到）。见 [工具贡献指南](./tool-contribution.md)。

## 7. 已知限制

- **fork 不支持**：对外部会话做原生 fork 会被创建 veto 拒绝（继承前缀携带所有权标记）。
- **steer/inject 取决于 Harness**：runtime 未协商 steering 时 `steer` 报 `UNSUPPORTED`，绝不静默转排队。
- **审批粒度**：只映射 `allow-once`/`reject-once`；Harness 若只给 `*_always` 选项将得到 `cancelled`。
- **能力因 Agent 而异**：resume 策略（`resume`/`load`）、config options、MCP http/stdio 支持都以各 Agent 实测为准——查[兼容矩阵](../reference/agent-compatibility-matrix.md)，未验证组合标 `NOT VERIFIED`。
- **冷取消**：宿主冷会话上的原生 `session.cancel` 返回 `session/not-found`（上游 cancel 不做冷恢复）。
- **插件缺席窗口**：插件未加载时 veto 监听器不存在，原生 resume 理论上可接管外部会话（上游缺口，见 [upstream-proposals](../reference/upstream-proposals.md)）。

## 排障

- **「New external session」对话框为空 / 无 Agent 可选**：`agents[]` 未配置或 service 行 config 未生效——`dsh --profile web --dump-config` 核对。
- **会话没有 External 徽标**：该会话不是外部会话（原生会话本就不显示）；空白期徽标被原生 chrome 隐藏，发首条消息后出现。
- **权限请求显示 cancelled**：审批策略拒绝、turn 已关闭、或 Harness 未提供 `allow-once`/`reject-once` 选项——查 host 日志中 `approval ask … failed closed` 告警。
- **模型选项改了不生效**：确认走的是配置弹窗（runtime 权威）而非原生模型选择器（对外部会话恒 `UNSUPPORTED`）；Harness 未实现该 config option 时以其回报为准。
