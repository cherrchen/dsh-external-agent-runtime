<div align="center">

# 项目文档

中文 | [English](./README.en.md)

</div>

该目录保存项目的长期文档与工程知识。

## 文档地图

| 目录                                              | 用途                                                         |
| ------------------------------------------------- | ------------------------------------------------------------ |
| [`roadmap/`](./roadmap/README.md)                 | 跨版本路线图、里程碑状态、版本编号口径与进度总账（唯一真源） |
| [`requirements/`](./requirements/README.md)       | 产品、功能和非功能需求                                       |
| [`architecture/`](./architecture/README.md)       | 当前架构、目标架构和系统设计                                 |
| [`decisions/`](./decisions/README.md)             | Architecture Decision Records                                |
| [`plans/`](./plans/README.md)                     | 当前与已完成的单次任务实施计划                               |
| [`development/`](./development/README.md)         | 开发流程与工程实践                                           |
| [`guide/`](./guide/README.md)                     | 用户指南：README 省略的操作细节与语义说明                    |
| [`reference/`](./reference/README.md)             | 稳定技术参考                                                 |
| [`troubleshooting/`](./troubleshooting/README.md) | 已知问题、诊断方法和解决方案                                 |

## 当前文档

当前项目是 DSH External Agent Runtime（`dsh-ear`），硬约束为**不修改上游仓库（deepseek-harness）任何包**——全部产物是外部插件/bundle，经 `dsh plugin add` 或 profile patch 组合安装。核心文档如下：

| 文档                                | 位置                                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 路线图与进度总账（Roadmap）         | [`roadmap/README.md`](./roadmap/README.md)                                                                 |
| 产品定义                            | [`requirements/product-definition.md`](./requirements/product-definition.md)                               |
| 脚手架初始化实施计划（已归档 Plan） | [`plans/completed/2026-10-20-dsh-plugin-scaffold.md`](./plans/completed/2026-10-20-dsh-plugin-scaffold.md) |
| DSH 插件 bundle 参考（Reference）   | [`reference/dsh-plugin-bundle.md`](./reference/dsh-plugin-bundle.md)                                       |
| 兼容性代码契约（ADR-0001）          | [`decisions/ADR-0001-dsh-compat-contract.md`](./decisions/ADR-0001-dsh-compat-contract.md)                 |
| 上游耦合策略（ADR-0002）            | [`decisions/ADR-0002-upstream-coupling-policy.md`](./decisions/ADR-0002-upstream-coupling-policy.md)       |

## 基本原则

### Single Source of Truth

同一个项目事实不要在多个文档中独立维护。

优先通过链接引用唯一真源。

### 当前事实与未来设计分离

当前已经实现的系统状态，必须与 Proposal、Target Design 或未来规划明确区分。

### 文档与代码共同演进

实现变化导致文档事实失效时，应在同一变更中更新文档。

### 保存重要决策

重要架构和工程决策应逐步记录在 `decisions/` 中。

### 保存开发计划

大型开发任务后续应使用 `plans/active/`。

任务完成后迁移至 `plans/completed/`，而不是直接删除。

## 语言

项目以中文文档为主。

所有 README 同时维护：

- `README.md`
- `README.en.md`

其中 `README.md` 为中文主版本。修改任意一个语言版本时，应检查另一个版本是否需要同步；如发生冲突，以中文版为准。
