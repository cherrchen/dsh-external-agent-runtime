<div align="center">

# 架构文档（Architecture）

中文 | [English](./README.en.md)

</div>

## 这里存放什么

- Current Architecture（当前架构）；
- Target Architecture（目标架构）；
- 子系统设计（subsystem design）；
- 组件边界（component boundaries）；
- 数据流（data flow）；
- 接口（interfaces）。

## 不应该存放什么

- 需求（放入 `../requirements/`）；
- 决策记录（放入 `../decisions/`）；
- 实施计划（放入 `../plans/`）。

## 重要要求

不得将 Proposal 或 Target Architecture 描述成当前已经实现的系统事实。

描述未来设计的文档必须明确标注其状态。

## 当前状态

- [架构总览](./overview.md)：定位、六边形结构、关键运行时流程与实现状态；
- [Port 与 Adapter 合同](./port-contracts.md)：各 Port 职责与通用约束；
- [会话生命周期与 Runtime Binding](./session-lifecycle.md)：创建、输入、恢复、分离与关闭；
- [工具贡献与授权模型](./tool-authority.md)：贡献、注入、授权与撤销；
- [事件投影](./event-projection.md)：RuntimeEvent 到宿主事件的投影边界；
- [ACP Adapter](./acp-adapter.md)：Generic ACP Adapter 的映射、协商与投影事实。
- [DSH Integration](./dsh-integration.md)：adapter-dsh 的创建/恢复事务、回合驱动、插件记录、fail-closed veto 与真实 Host 验证。

## 推荐命名

使用小写中划线命名，例如：

```text
<subsystem-or-topic>.md
```
