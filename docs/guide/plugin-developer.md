# 插件开发者指南：消费外部 Agent Runtime

本指南面向**要写另一个 DSH cordis 插件、消费本框架能力的开发者**：如何拿到 `ctx.externalAgentRuntime`，用 Runtime API 管理外部会话、用 Tool Contribution API 向外部会话贡献工具，以及生命周期、错误码与能力检查的约定。可运行的最小示例见 [`examples/tool-contributor/`](../../examples/tool-contributor/)；真实 host 上的端到端验证见 `tests/integration/dsh-host-tools.spec.ts`。

完整类型级 API 参考见 [public-api](../reference/public-api.md)；工具授权模型（四个独立动作、执行时重检、审计）见 [工具权限架构](../architecture/tool-authority.md) 与 ADR-0008。

## 1. 前提与接入方式

本插件提供两个 cordis 服务（宿主半部启动后即存在）：

| 服务名                 | 内容                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `externalAgentRuntime` | 组合根的 `RuntimeService`：`ExternalAgentRuntimeApi` 全部方法 + `tools`（Tool Contribution API）+ `dispose()`              |
| `externalAgentDsh`     | `DshIntegrationService`：DSH 宿主侧的 live agent 表、binding 查询、会话创建/恢复/关闭（比 runtime API 多一层宿主生命周期） |

消费方在自己的 `cordis.patch.yml` 行里声明 `inject`，服务缺席时该行**不会启动**（cordis 语义，绝不静默降级）：

```yaml
- insert:
    - id: my-plugin
      name: my-plugin-package
      inject:
        - externalAgentRuntime # 或 externalAgentDsh，需要哪个注哪个
```

```js
export function apply(ctx) {
  const runtime = ctx.externalAgentRuntime // ExternalAgentRuntimeApi + tools + dispose
  const dsh = ctx.externalAgentDsh // DshIntegrationService（可选注入）
}
```

> `@dsh-ear/*` 包是私有 workspace 包、不进 npm；消费方拿到的是**结构化类型**（cordis `Context` 的服务槽是动态的）。类型参考以 [public-api](../reference/public-api.md) 为准，示例用 JSDoc/结构对齐即可。

## 2. Runtime API 速览

`ctx.externalAgentRuntime` 的方法（签名与语义详见 public-api §2）：

- **定义与探测**：`listAgents()`、`probeAgent(agentId, signal?)` → `AgentProbe`（`reachable`/`auth`/`agentInfo`/`protocolVersion`/`problems`）。创建会话前先 probe 是推荐姿势。
- **会话**：`createSession({agentId, cwd, sessionId?, host?, signal?})` → `RuntimeSessionHandle`；`resumeSession(id, {attach:'eager'|'lazy'})` 重挂持久化 binding（`lazy` 不启动 Harness 进程，首次输入才 attach）；`getSession`/`getBinding`/`listBindings` 查询。
- **会话句柄**：`snapshot()`、`capabilities()`、`submit(content, {mode?, inputId?})`（`queue`/`steer`）、`withdraw`、`cancel({clearQueue})`、`configOptions()`/`setConfigOption(id, value)`、`respondToPermission`、`subscribe(listener)`、`whenIdle()`、`detach()`（保 binding 释放连接）、`close()`（终态）。
- **生命周期**：宿主卸载本插件时 `dispose()` 由组合根统一调用；你的插件不需要（也不应该）自己 dispose runtime。

要点：**`submit` 的 `steer` 模式在 runtime 未协商 steering 时抛 `UNSUPPORTED`**——先查 `snapshot().capabilities` / `capabilities()` 再决定投递方式；`resumeSession` 对 `closed`/`unrecoverable` binding 抛 `INVALID_STATE`/`RESUME_UNAVAILABLE`（fail-closed，不会静默新建会话）。

`ctx.externalAgentDsh`（`DshIntegrationService`）面向"这个会话在 DSH 里的宿主身份"：`liveAgents()`（SessionId → `LiveExternalAgent{agent, session, runtime, binding, dispose()}`）、`createSession({agentId, cwd, sessionId?})`、`resumeSession(sessionId)`、`getBinding`/`listBindings`、`closeSession(sessionId)`。普通插件优先用 `externalAgentRuntime`；需要 DSH session/agent 对象本体时才用 `externalAgentDsh`。

## 3. Tool Contribution API（向外部会话贡献工具）

四个动作互不蕴含（AD-06/AD-07）：**register → attach → grant →（harness 调用时）execute**。注册本身不向任何 Harness 注入任何东西。

```js
const contributor = runtime.tools.contributor('my-plugin.tools') // id 由宿主按插件身份约束

const reg = contributor.register(
  {
    name: 'repo_stats', // ^[a-zA-Z][a-zA-Z0-9_-]{0,63}$
    description: '…',
    inputSchema: { type: 'object', properties: { … }, additionalProperties: false },
    // outputSchema / annotations / timeoutMs 可选
  },
  async (args, ctx2) => {
    // ctx2: { executionId, sessionId, toolId, grantId, signal }
    // signal 在超时/取消/revoke/会话关闭/贡献者 dispose 时 abort
    return { content: [{ type: 'text', text: '…' }], structuredContent?, isError? }
  },
)
```

典型流程（对选中的会话）：

```js
const exposure = await contributor.attach(sessionId, reg.toolId) // → ToolExposure{state}
// state: 'exposed' | 'pending' | 'refresh-unverified' | 'unavailable'{reason}
// 如实上报；不要把 'pending' 当 'exposed' 用
const grant = contributor.grant(sessionId, reg.toolId, { expiresAt?, maxCalls? })
// 之后 revoke / detach / reg.dispose() / 会话关闭 / contributor.dispose() 任一发生，
// harness 缓存的旧定义再调也会被拒（UNAUTHORIZED）
```

- `contributor(id)`：同 id 返回同一 live facade；只能操作**自己**注册的工具。
- `register` 抛 `CONFLICT`（同 contributor 重名）、`INVALID_INPUT`（名字/schema 非法）、`INVALID_STATE`（dispose 后）。
- `attach` 不授权执行；`grant` 不注入定义——两个都做了 harness 才看得到且能调。
- `list(sessionId)` → `SessionToolView[]`（definition + exposure + `authorized`）做发现；`contributor.dispose()` 幂等，吊销其全部 grant/attach/registration——**插件卸载语义就是 contributor.dispose()**，在 `ctx.effect` 里挂清理函数。
- 会话工具权限只管贡献工具：**不限制 Harness 自有文件/终端/网络权限，也不是 OS 沙箱**。

## 4. 错误处理

跨端口的失败统一是 `RuntimeError`（`error.code` 分支，**不要**按 message 判断）。完整码表见 public-api §5；常用：

| code                  | 语义                                                  |
| --------------------- | ----------------------------------------------------- |
| `UNSUPPORTED`         | 能力未协商/未实现（steer、config、cancel 等）         |
| `NOT_FOUND`           | 引用的定义/会话/binding/请求不存在                    |
| `INVALID_STATE`       | 生命周期状态禁止该操作（closed/failed 会话）          |
| `INVALID_INPUT`       | schema/id/cwd/content 校验失败                        |
| `CONFLICT`            | 重复注册/命名冲突                                     |
| `AUTH_REQUIRED`       | Harness 需要先登录                                    |
| `RESUME_UNAVAILABLE`  | 持久化 binding 无法原生恢复（fail-closed）            |
| `UNAUTHORIZED`        | 工具调用无 grant / grant 已吊销或耗尽                 |
| `RUNTIME_*`           | Harness 进程/传输层失败（EXITED/START_FAILED/FAILED） |
| `CANCELLED`/`TIMEOUT` | 调用方取消 / 超时                                     |
| `INTERNAL`            | 框架自身意外失败                                      |

## 5. 能力检查（capability gating）

不要假设能力——每个会话的 `capabilities()` 由当前连接协商得出（`undefined` = 未 attach）：

- 读 `handle.snapshot().capabilities`（`AgentCapabilities`：steering、fork、MCP transport、config options 等字段以 contracts 为准）；
- config 类操作先 `configOptions()` 看 Harness 实际通告了什么，`setConfigOption` 对未知 option/值抛 `INVALID_INPUT`；
- 事件订阅 `handle.subscribe(listener)` 拿 `RuntimeEvent` 流（turn/config/permission/session.state 等），记得保存返回的退订函数；
- `whenIdle()` 等"无 turn 在跑且队列空"；`detach()` 释放连接保 binding（Harness 进程随之结束，下次输入重 attach）；`close()` 终态。

## 6. 生命周期与卸载

- 你的插件 `apply(ctx)` 里做的事，卸载时由 cordis 逆序回收：`ctx.effect(() => cleanup, '…')` 注册的清理函数会跑；
- 贡献工具必须在 `ctx.effect` 清理里 `await contributor.dispose()`（见 §3）——漏了会留下 grant/attachment 残留（runtime dispose 也会兜底，但审计语义要求显式）；
- runtime/binding 的持久化归框架：宿主重启后 active binding 由 `externalAgentDsh` 冷重注册，你的插件重启后重新 `contributor()` + 按需 attach/grant 即可，**不要**自己持久化 session↔tool 映射（需要的话存你自己的插件存储）。

## 7. 不要做的事

- 不要伪造原生 DSH 模型调用/工具执行事件来"复用"原生 UI——非等价事件走插件自己的呈现（见 [事件投影](../architecture/event-projection.md)）；
- 不要绕过 Tool Contribution API 直接 spawn/控制 Harness 进程；
- 不要在日志/持久化里写 `env` 值或 Harness 凭据（AD-05）；
- 不要假设 `agents[]` 里一定有某个 agent——`listAgents()` 可能为空，用 `probeAgent` 兜底。
