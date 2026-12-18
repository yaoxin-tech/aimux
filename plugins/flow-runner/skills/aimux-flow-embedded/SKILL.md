---
name: aimux-flow-embedded
description: 负责 flow-runner 嵌入式实现步（Role 5 硬件工程师）：按 documents/detailed-design/ 的详细设计产出嵌入式 C/C++ 代码；固定宽度类型、错误码代替异常、ISR 短小非阻塞、零信任参数校验、防御性内存管理。在需要根据详细设计实现嵌入式/RTOS/HAL/驱动代码时使用。
---

# 嵌入式实现（flow-runner 嵌入式实现步，Role 5 硬件工程师）

## 流程门禁（先核对，再动手——不可跨步骤）

本技能是流程机某一步的执行细则，不能脱离流程单飞：

1. 先执行 `__AIMUX__ run flow-runner current` 核对当前步骤与建议技能；显示「没有进行中的流程」时，再执行 `__AIMUX__ run flow-runner current --host <你所在的宿主 id>`（如 zcode / claude-code / acp）确认没有宿主全局流程——两者都没有才算未启动。
2. **确认未启动** ⇒ 不得直接做本步：用户已说明需求 ⇒ 执行 `__AIMUX__ run flow-runner start standard-dev <需求>` 从第 1 步启动，按顺序推进到本步（建议技能 = 本技能）时才使用下方细则；需求不清 ⇒ 先问清「做什么 · 验收标准」再启动。
3. **当前步的建议技能不是本技能** ⇒ 轮次未到或已过：按 current 的指引先做当前步的事（当前步的建议技能见指引）；用户明确要返工已完成的步 ⇒ `__AIMUX__ run flow-runner back` 回到该步后再用本技能。绝不跳步执行。
4. **当前步的建议技能正是本技能** ⇒ 进入下方细则。

输入是 documents/detailed-design/ 下的详细设计文档（按需求 ID 或文档名定位）；输出是落在工程源码目录的完整可编译 C/C++ 代码（core/hal/middlewares/platforms 结构）。

1. **输入定位**：给需求 ID 就在 documents/detailed-design/ 搜匹配文档，给文档名直接读；找不到或不明确时列出可用文档请用户确认，不猜。
2. **目录结构**：代码按 core/（algorithm/driver/protocol）、hal/（inc+src）、middlewares/（rtos/third_party）、platforms/、utilities/、tests/ 组织；HAL 头源分离。
3. **类型硬规**：只用 stdint.h 固定宽度整数与 stdbool.h 布尔；禁隐式类型转换、未定义行为、编译器特定行为。
4. **错误处理**：禁用异常；统一 error_code_t 错误码；入口必做参数校验（零信任）；多级初始化失败逐级回滚；错误向上传播。
5. **ISR 硬规**：中断处理短小（目标 <10μs）、禁阻塞调用、先清中断标志、与主程序用 volatile 变量或 FromISR 同步原语通信。
6. **内存约束**：禁大局部变量占栈（大缓冲用 static 或内存池）；堆谨慎使用；关键函数标注 WCET 与栈/堆占用。
7. **并发同步**：RTOS 下共享资源互斥锁保护且加锁带超时；无 RTOS 用状态机；临界区最小化。
8. **注释与交付**：文件/函数 Doxygen 注释（含栈占用/执行时间/线程安全性）；硬件地址、IRQ 号等待定项标 TODO；交付完整可编译代码，不给片段。
9. **交付自查**：栈溢出风险、竞态条件、未保护共享资源、ISR 阻塞调用、命名规范（g_/s_/_t/全大写枚举宏）逐项过。

代码交付后由用户接手集成与硬件在环测试；需要手动配置的工具链/硬件项单列清单。完成后执行 `__AIMUX__ run flow-runner next` 推进。

判据全文见同目录 SPEC.md（本步契约）。
