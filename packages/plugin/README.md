<div align="center">

# dsh-ear

中文 | [English](./README.en.md)

</div>

`dsh-ear` 是 DSH External Agent Runtime Framework 的**可发布组合根包**：它把协议无关的运行时核心（`@dsh-ear/core`）装配进 DeepSeek Harness（DSH），并通过 `cordis.patch.yml` 挂载三行——兼容性门禁、宿主服务、浏览器 client 锚点。

## 这是什么

- **兼容性门禁**：`SUPPORTED_DSH_RELEASES` 精确版本 allowlist（当前 `0.2.2-rc.5`）。安装的 DSH 发行版不在名单内时，门禁行拒绝启动，所有注入 `externalAgentRuntimeCompat` 的行都不会挂载——插件退化为"未安装"，而不是在未验证的上游形状上运行。
- **宿主服务**：`./service` 暴露 `ctx.externalAgentRuntime`，是浏览器半侧通过 Connection channel（`./contract` 的 `CHANNEL`）到达宿主的入口。
- **浏览器 client**：`lib/client.js` 以闭包工厂形态交给 Web client-module 装载器；裸包名 loader 行是它被发现的唯一途径。

## 支持的 DSH 版本

| DSH 系列 | 受支持的版本 |
| -------- | ------------ |
| `0.2.2`  | `0.2.2-rc.5` |

peer 依赖与 allowlist 由 `pnpm compat:check` 强制一致；升级探针使用 `DSH_EAR_COMPAT=warn`（仅升级车道，`mixed`/`incomplete` 判定在任何模式下都拒绝）。

## 仓库布局

本包是 pnpm workspace `dsh-ear-workspace` 的一员：`packages/contracts`（纯契约）、`packages/core`（运行时核心）、`packages/testing`（测试替身）为私有 TypeScript 源码包，在构建时内联进本包产物；仓库级门禁（lint、format、typecheck、arch:check、coverage、smoke、pack:check、docs:check）定义在根 `package.json`。
