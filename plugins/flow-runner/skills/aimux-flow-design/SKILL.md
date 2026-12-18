---
name: aimux-flow-design
description: 详细设计纪律（flow-runner 设计步）：从需求文档产出详细设计——架构文档可选引用不阻断、每个设计元素回指需求、用 module/interface/seam/adapter/depth 术语设计深模块、为可测性设计，落 documents/detailed-design/。
---

# 详细设计（flow-runner 设计步，Role 3）

## 流程门禁（先核对，再动手——不可跨步骤）

本技能是流程机某一步的执行细则，不能脱离流程单飞：

1. 先执行 `__AIMUX__ run flow-runner current` 核对当前步骤与建议技能；显示「没有进行中的流程」时，再执行 `__AIMUX__ run flow-runner current --host <你所在的宿主 id>`（如 zcode / claude-code / acp）确认没有宿主全局流程——两者都没有才算未启动。
2. **确认未启动** ⇒ 不得直接做本步：用户已说明需求 ⇒ 执行 `__AIMUX__ run flow-runner start standard-dev <需求>` 从第 1 步启动，按顺序推进到本步（建议技能 = 本技能）时才使用下方细则；需求不清 ⇒ 先问清「做什么 · 验收标准」再启动。
3. **当前步的建议技能不是本技能** ⇒ 轮次未到或已过：按 current 的指引先做当前步的事（当前步的建议技能见指引）；用户明确要返工已完成的步 ⇒ `__AIMUX__ run flow-runner back` 回到该步后再用本技能。绝不跳步执行。
4. **当前步的建议技能正是本技能** ⇒ 进入下方细则。

输入是 `documents/requirements-analyst/` 的需求文档，输出是 `documents/detailed-design/` 的详细设计。这一步不写实现代码。

1. **定位并通读需求文档**（按需求编号或文档名）；找不到就列出现有文档请用户指明，不猜。
2. **架构文档是可选引用不是前提**：用户给了路径或 `documents/architecture-design/` 有文件 → 读并**参照，不得矛盾**；没有 → 直接从需求出发，把架构级假设记进设计，**不阻断、不要求补架构**。
3. **先读项目设计规范再动笔**（API/数据库/缓存等既有规范；规范冲突时记录并请用户裁决）。
4. **用深模块词汇设计**（见 SPEC）：每个模块一个小 interface 藏住深 implementation；interface 就是测试面；seam 位置是独立的设计决策。
5. **为可测性设计**：依赖传入不自建、返回结果不散副作用、小接口面。
6. **涉及用户界面时写 UX 小节**（见 SPEC）：交互反馈五类、加载四态、组件状态、视觉数值引用项目既有设计体系、适配与无障碍。
7. **追溯**：每个设计元素回指具体需求；需求没覆盖到的设计 = 范围蔓延，删掉或报用户。
8. **接口定稿前过协作确认**（见 SPEC）：字段命名/时间格式/枚举/空值/错误码/联调环境六条逐项对齐，不留「到时候再说」。
9. 成稿落 `documents/detailed-design/FR-XXX-[功能名]-detailed-design-[YYYYMMDD].md`（FR 编号与需求一致），用户确认后 `__AIMUX__ run flow-runner next`。

判据全文见同目录 SPEC.md（本步契约）。
