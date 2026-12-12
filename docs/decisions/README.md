<div align="center">

# 决策记录（Architecture Decision Records）

中文 | [English](./README.en.md)

</div>

## 这里存放什么

Architecture Decision Records（ADR），用于记录重要架构与工程决策：

- Context（背景）；
- Decision（决策）；
- Alternatives（备选方案）；
- Consequences（影响）。

## 不应该存放什么

- 未形成决策的讨论或提案；
- 日常开发计划（放入 `../plans/`）。

## 当前状态

- [ADR-0001-dsh-compat-contract.md](./ADR-0001-dsh-compat-contract.md) — DSH 兼容性代码契约：精确版本 allowlist、`dsh-ear-compat` 启动门禁、混装 fail loud、`packages/plugin/src/compat/` 适配层、升级车道不自动扩大矩阵（Accepted）。
- [ADR-0002-upstream-coupling-policy.md](./ADR-0002-upstream-coupling-policy.md) — 上游耦合策略：只允许包入口导入、精确 pin 版本、升级 smoke、可选 peer 动态导入（Accepted）。
- [ADR-0003-hexagonal-monorepo-topology.md](./ADR-0003-hexagonal-monorepo-topology.md) — 六边形 monorepo 拓扑：contracts/core/testing/plugin 包边界与依赖方向。
- [ADR-0004-dsh-integration-plugin-owned-external-agent.md](./ADR-0004-dsh-integration-plugin-owned-external-agent.md) — 以插件拥有的 ExternalAgent 接入 DSH，不替换原生 Factory。
- [ADR-0005-dsh-baseline-0-2-2-rc-5.md](./ADR-0005-dsh-baseline-0-2-2-rc-5.md) — DSH 开发基线 `0.2.2-rc.5`。
- [ADR-0006-zero-injection-session-scoped-tool-authority.md](./ADR-0006-zero-injection-session-scoped-tool-authority.md) — 零注入、会话级工具授权。
- [ADR-0007-event-projection-and-durable-records.md](./ADR-0007-event-projection-and-durable-records.md) — 事件投影与持久化记录。
- [ADR-0008-third-party-dependencies.md](./ADR-0008-third-party-dependencies.md) — 第三方依赖与复用评估。

不要提前创建空的 ADR 文件；仅在做出真实决策时新增。

## 推荐命名

```text
ADR-0001-short-title.md
ADR-0002-short-title.md
```

编号递增，标题使用小写中划线。
