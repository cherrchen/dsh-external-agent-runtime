<div align="center">

# Agent Note：文档系统边界与唯一真源

中文 | [English](./doc-system-boundaries.en.md)

</div>

本仓库将版本进度、单次任务计划、架构决策与对外发布变更严格拆分为四类正交文档。后续 Agent 在更新或新增文档前，应先按本边界定位唯一真源（Single Source of Truth），避免在多个文档中重复维护同一事实。

## 四类文档的唯一真源分工

| 文档          | 位置                                           | 唯一所有权                                                                                     | 生命周期 / 更新时机                                                     | 禁止承载                                   |
| ------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------ |
| **Roadmap**   | `docs/roadmap/README.md`（及 `.en.md`）        | 跨版本路线图、里程碑阶段状态、版本编号口径、当前发布状态（未发版 / 随 `vX.Y.Z` 发版）          | 长期演化；里程碑状态变化或发版打 tag 前同步更新                         | 单次任务的详细实施步骤；对外发布变更清单   |
| **Plan**      | `docs/plans/active/` → `docs/plans/completed/` | 单次具体任务（feature / refactor / migration / architecture change）的实施设计、范围与验证证据 | 任务开始前建档于 `active/`；完成并验证合入后迁入 `completed/`           | 跨版本路线图、版本编号口径或 `## 进度总账` |
| **ADR**       | `docs/decisions/ADR-NNNN-*.md`                 | 有长期架构影响的工程取舍、备选方案与后果                                                       | 决策达成时创建；Accepted 后不改写历史，变更需标记 Superseded 并新建 ADR | 日常任务计划、未定案的草案                 |
| **CHANGELOG** | `CHANGELOG.md`（及 `.en.md`）                  | 每个**已发布**版本对使用者可见的变更内容（Added / Changed / Fixed），随 npm tarball 发布       | 每次发版打 tag 前与 `docs/roadmap/README.md` 同步更新                   | 内部实现细节、未落地的计划或开发日志       |

## 判定速查

- **要改发布状态或跨版本排期**：改 `docs/roadmap/README.md`（同步 `.en.md`）。
- **要写某次重构或新特性的施工方案**：在 `docs/plans/active/YYYY-MM-DD-<short-title>.md` 新建 Plan，完成后移入 `docs/plans/completed/`。
- **要记录“为什么选 A 不选 B”的架构取舍**：在 `docs/decisions/` 新增 ADR。
- **要记录给用户看的发版变更条目**：更新 `CHANGELOG.md` 与 `CHANGELOG.en.md`。
- **要引用另一个文档的事实**：使用相对链接指向其唯一真源，不要复制段落。
