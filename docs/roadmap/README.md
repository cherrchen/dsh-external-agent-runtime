<div align="center">

# 路线图与进度总账

中文 | [English](./README.en.md)

</div>

本目录是本仓库跨版本路线图、里程碑状态、版本编号口径与发布状态的**唯一真源（Single Source of Truth）**。

- 单次具体任务的实施设计（`active/` 进行中 → 完成后迁入 `completed/`）存放于 [`docs/plans/`](../plans/README.md)，严禁在该目录维护跨版本路线图或进度总账。
- 每个已发布版本对使用者可见的变更内容存放于 [`CHANGELOG.md`](../../CHANGELOG.md)（英文版 [`CHANGELOG.en.md`](../../CHANGELOG.en.md)）。
- 需求见[产品定义](../requirements/product-definition.md)，机制见[DSH 插件 bundle 参考](../reference/dsh-plugin-bundle.md)，兼容性契约见 [ADR-0001](../decisions/ADR-0001-dsh-compat-contract.md)。

## 进度总账

| 阶段    | 内容                                                                                                                                                                                                              | 状态                                                            | 发布               | 实施计划                                                                                                     |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------ |
| 初始化  | bundle 骨架（compat/service/client-anchor 三行）、兼容性契约、host/client 构建、tests、组合冒烟、打包门禁、lefthook、CI/release/upgrade/diag 工作流、docs 体系、双语 README/CHANGELOG、派生项目重命名清单         | 完成（2026-10-20）                                              | 未发版（`v0.0.0`） | [2026-10-20-dsh-plugin-scaffold.md](../plans/completed/2026-10-20-dsh-plugin-scaffold.md)                    |
| 派生    | 由使用者在派生项目中替换占位行为（`src/service.ts`、`src/client/index.ts`）并按 README 重命名                                                                                                                     | 不属于本仓库里程碑                                              | —                  | —                                                                                                            |
| Runtime | DSH External Agent Runtime（`dsh-ear`）：Monorepo 重构、公共合同与 Port、Runtime Core（会话生命周期/输入调度/工具授权）、Test Adapter、Generic ACP Adapter、DSH Integration Adapter、合同与安全测试；里程碑 M0–M6 | 进行中（M0 完成，M1/M2 已验收，M3–M6 实现与真实验证完成待验收） | 未发版（`v0.0.0`） | [2026-12-11-external-agent-runtime-initial.md](../plans/active/2026-12-11-external-agent-runtime-initial.md) |

首个发布目标为 **v0.0.1**（未发布）。详见[审查报告与发布计划](../plans/active/2026-12-12-release-review.md)。

## 版本编号口径与里程碑纪律

- **脚手架仓库状态**：本仓库已从脚手架转为 DSH External Agent Runtime Framework 的产品仓库（`v0.0.0`，未发布），里程碑 M0–M6 见[实施计划](../plans/active/2026-12-11-external-agent-runtime-initial.md)；进度状态以本表为准。
- **派生项目重置**：从本脚手架派生真实插件时，应重置本总账与编号口径，并按实际产品路线规划里程碑；单次任务的实施计划建立在 `docs/plans/active/YYYY-MM-DD-*.md`，完成后迁入 `docs/plans/completed/`。
- **发版同步**：发版由 tag 触发（`pnpm release <kind> --tag`）；打 tag 前必须先把本表中的发布状态从“未发版”同步为“随 `vX.Y.Z` 发版”，并同步更新 `CHANGELOG.md` / `CHANGELOG.en.md`（见[发版流程](../development/release-workflow.md)）。
