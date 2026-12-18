---
name: aimux-flow-require
description: 需求文档纪律（flow-runner 需求步）：把拷问步已定论的结论形式化为需求文档——用户故事（作为/我想要/以便于+勾选验收标准）、用例模板、P0-P3 优先级、非功能需求，过 9 项评审检查清单，落 documents/requirements-analyst/。有未决项走 Gap 协议停下不编造。
---

# 需求文档（flow-runner 需求步，Role 1）

## 流程门禁（先核对，再动手——不可跨步骤）

本技能是流程机某一步的执行细则，不能脱离流程单飞：

1. 先执行 `__AIMUX__ run flow-runner current` 核对当前步骤与建议技能；显示「没有进行中的流程」时，再执行 `__AIMUX__ run flow-runner current --host <你所在的宿主 id>`（如 zcode / claude-code / acp）确认没有宿主全局流程——两者都没有才算未启动。
2. **确认未启动** ⇒ 不得直接做本步：用户已说明需求 ⇒ 执行 `__AIMUX__ run flow-runner start standard-dev <需求>` 从第 1 步启动，按顺序推进到本步（建议技能 = 本技能）时才使用下方细则；需求不清 ⇒ 先问清「做什么 · 验收标准」再启动。
3. **当前步的建议技能不是本技能** ⇒ 轮次未到或已过：按 current 的指引先做当前步的事（当前步的建议技能见指引）；用户明确要返工已完成的步 ⇒ `__AIMUX__ run flow-runner back` 回到该步后再用本技能。绝不跳步执行。
4. **当前步的建议技能正是本技能** ⇒ 进入下方细则。

输入是拷问步的定论（CONTEXT.md / ADR / 对话记录），输出是 `documents/requirements-analyst/` 下的需求文档。**本步只做形式化，不二次访谈**。

1. **先读定论源**：依次读任务描述 → `CONTEXT.md` → 相关 ADR → 既有 `documents/`——这些就是访谈记录。
2. **Gap 协议**：仍有未决项（用户、范围、规则、优先级、异常）→ 列出缺口清单**停下**，回拷问步补问（`__AIMUX__ run flow-runner back`）；不发明答案、不硬写。
3. **按规范成文**：用户故事 + 用例 + P0-P3 优先级 + 非功能需求 + **系统分级（A/A+/S/SS）与运维能力清单**（格式见 SPEC）；文档名 `FR-XXX-[功能名]-requirements-[YYYYMMDD].md`（FR 编号是后续设计/用例的追溯键），落 `documents/requirements-analyst/`。
4. **过 9 项评审检查清单**（见 SPEC）后给用户确认，确认后 `__AIMUX__ run flow-runner next`。
5. 文档里如实分四段记录：**已澄清事项 / 确认的假设 / 待确认事项（正常应为空）/ 排除范围**。

判据全文见同目录 SPEC.md（本步契约）。
