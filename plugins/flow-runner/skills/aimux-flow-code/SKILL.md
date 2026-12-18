---
name: aimux-flow-code
description: TDD 编码纪律（flow-runner 编码步）：按详细设计实现——red-green 循环、一次一个 vertical slice、只在确认的 seam 写测试、避开三大测试反模式、重构不进循环归评审步。在标准开发流程的实现阶段使用。
---

# 编码（flow-runner 编码步，Role 4，TDD）

## 流程门禁（先核对，再动手——不可跨步骤）

本技能是流程机某一步的执行细则，不能脱离流程单飞：

1. 先执行 `__AIMUX__ run flow-runner current` 核对当前步骤与建议技能；显示「没有进行中的流程」时，再执行 `__AIMUX__ run flow-runner current --host <你所在的宿主 id>`（如 zcode / claude-code / acp）确认没有宿主全局流程——两者都没有才算未启动。
2. **确认未启动** ⇒ 不得直接做本步：用户已说明需求 ⇒ 执行 `__AIMUX__ run flow-runner start standard-dev <需求>` 从第 1 步启动，按顺序推进到本步（建议技能 = 本技能）时才使用下方细则；需求不清 ⇒ 先问清「做什么 · 验收标准」再启动。
3. **当前步的建议技能不是本技能** ⇒ 轮次未到或已过：按 current 的指引先做当前步的事（当前步的建议技能见指引）；用户明确要返工已完成的步 ⇒ `__AIMUX__ run flow-runner back` 回到该步后再用本技能。绝不跳步执行。
4. **当前步的建议技能正是本技能** ⇒ 进入下方细则。

输入是 `documents/detailed-design/` 的设计文档，输出是可运行的实现 + 与实现同生的测试。**TDD 不是建议，是本步的工作方式。**

1. **先确认 seam**：动笔前写下要测的公共边界（seam），与用户确认——未经确认的 seam 不写测试；测试只过公共 interface，不碰内部。
2. **Red before green**：先写失败测试，再写刚好让它通过的实现。先写实现后补测试 = 没做 TDD。
3. **一次一个 vertical slice**：一个 seam、一个测试、一个最小实现为一循环，每个测试是响应上一循环学到的东西的 tracer bullet；禁止 horizontal slicing（先写全部测试再写全部实现）。
4. **避三大反模式**（见 SPEC）：implementation-coupled / tautological / horizontal slicing；**Mock 只在系统边界**（外部 API/时间/随机），不 mock 自己控制的东西。
5. **按平台规范实现**：动手前读技能目录 `platforms/` 下对应平台的规范全文（速查见 SPEC），按分层与禁令执行（后端分层与 ORM 禁令 / 前端组件与 Pinia 纪律 / Android 三层与 StateFlow / Python 结构与异常体系）；项目另有成文规范时项目优先，冲突摆出请用户裁决。
6. **重构不进循环**：重构属于评审步（code-review），red-green 循环里只做「刚好通过」。
7. 设计文档缺细节 → 停下来问，不发明；设计与规范冲突 → 摆出请用户裁决。

自测全绿后 `__AIMUX__ run flow-runner next` 进入测试用例步。

判据全文见同目录 SPEC.md（本步契约）。
