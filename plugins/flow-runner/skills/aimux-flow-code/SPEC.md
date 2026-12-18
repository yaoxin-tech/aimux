# 本步契约：TDD 实现（Role 4 software-engineer）

## 循环规则（硬）

- **Red before green**：先写失败测试，再写**刚好**让它通过的实现；不预写未来测试、不加投机特性
- **一次一个 slice**：一个 seam → 一个测试 → 一个最小实现 → 重复；每个测试是 tracer bullet
- **重构不在循环里**：归评审步（code-review）；循环内不顺手重构

## 好测试的定义

- 测**行为**过公共 interface，不测实现细节——实现可以整个换掉，测试不动
- 读起来像规格说明书（「有效购物车可以结账」），重构后依然成立

### 好坏对照（写每个测试时过一遍）
- 好：过真实 interface 断言可观察结果；一个测试一个逻辑断言；测试名说 WHAT（能力）不说 HOW（步骤）
- 坏（红旗）：mock 内部协作者、测私有方法、断言调用次数/顺序、绕过 interface 走侧信道验证（直接查库）、重构没改行为测试却红
- 期望值必须来自**独立真相源**（已知字面量/手工演算/规格）：`expect(total).toBe(15)` ✔；用被测代码同法重算期望 ✘（tautological）

## Mock 纪律（硬）

- **只在系统边界 mock**：外部 API、时间/随机、（必要时）数据库与文件系统——数据库优先用测试库/本地替身
- **不 mock**：自己的类/模块、内部协作者、任何你控制的东西
- 边界要可 mock：依赖注入传入（不在内部 new 外部客户端）；SDK 式接口（每个外部操作一个具体函数），不用万能 fetcher 再在 mock 里写条件分支

## Seam 纪律（硬）

- 动笔前写下本步要测的 seam 清单并**与用户确认**；未经确认的 seam 不写测试
- 测试永远落在 seam 上，不伸手进内部

## 三大测试反模式（禁）

1. **Implementation-coupled**——mock 内部协作者、测私有方法、走侧信道验证（绕过 interface 查库）；判据：重构没改行为测试却红了
2. **Tautological**——断言用与被测代码同样的方式重算期望值（`expect(add(a,b)).toBe(a+b)`、手工推导的快照、常量断言自身）；期望值必须来自独立真相源：已知正确字面量、手工演算样例、规格
3. **Horizontal slicing**——先写全部测试再写全部实现（批量测试验证的是想象的形状）；必须 vertical slice

## 实现纪律

- 设计文档缺细节 ⇒ 停下来问，不发明；设计与项目规范冲突 ⇒ 摆出请用户裁决
- 按平台既有规范：结构 / 命名 / 错误处理 / 输入校验 / 安全；测试命名 `方法_场景_期望`，given-when-then 结构，正常与异常用例都要有
- 依赖传入不自建；返回结果不散副作用（呼应设计步的可测性三则）
- 完整可运行，不留半成品；需人工配置项标 TODO 并汇总告知用户

## 平台规范速查（按项目技术栈执行对应节；项目另有成文规范时项目优先）

> 速查是每平台最硬规则的摘要，**不是全文**。各平台规范全文原样存放在技能目录 `platforms/` 下（backend / frontend / android / python 四个子目录，含目录结构、质量、安全、错误处理、日志、数据库等分文件）。**动手前先读对应平台的全文**，速查只用于快速定位；速查与全文冲突时以全文为准。

### 后端（Java）
- 分层调用：Controller（只收参 + @Valid + 调 Service，**禁写业务逻辑**）→ Service → Manager（可选）→ Mapper；禁 Controller 直调 DAO、禁循环依赖
- 类后缀强制（XxxController/Service/Impl/Mapper/Request/Response/VO/Enum）；方法前缀强制（get/list/page/create/update/delete/count/is）
- 统一返回 `Result<T>{code,message,data,timestamp}`，分页 `PageResult`；错误码用枚举按模块分段；全局异常兜底（业务异常 WARN、未知异常 ERROR 带堆栈）
- ORM：禁 `SELECT *`、禁循环内查询（N+1）、批量操作分批（≤500/批）；SQL 一律 `#{}` 参数化；逻辑删除 + `@Version` 乐观锁；事务标 `rollbackFor`、纯查询 `readOnly`、事务内禁 RPC
- 日志：`@Slf4j` + `{}` 占位；结构化含 traceId；禁 System.out / printStackTrace / 循环内日志 / 记敏感信息（密码/完整手机号）
- 测试：JUnit5 + Mockito，命名 `方法_场景_预期`，核心业务覆盖率 > 80%

### 前端（Vue3 + TS）
- API 一律走 `api/` 目录经封装的 request 调用，**禁组件直接发请求**；页面 `views/<模块>/`，页面私有组件放页面 `components/` 子目录
- 组件 `<script setup lang="ts">`；Props 类型化 + `withDefaults` 默认值；**禁改 props**（单向数据流）；Emits 类型化、事件名动词开头
- Pinia：状态修改只能经 Action；解构 state/getter 用 `storeToRefs`；禁 store 循环依赖
- 数据获取统一三态 `data/loading/error`（finally 复位 loading）；401 拦截统一处理
- 测试：Vitest + Vue Test Utils + MSW，核心组件覆盖率 > 80%，测行为不测实现
- 安全：禁 `v-html`（必须时先 sanitize）、禁 `innerHTML`/`eval`；动态 URL 协议白名单；localStorage 禁存密码等敏感信息
- 性能：路由懒加载；大列表 `shallowRef` + 虚拟滚动

### Android（Kotlin MVVM）
- 三层 `ui → domain ← data`：domain 不依赖任何层，跨层只能经 DI；feature 模块不互相依赖
- UI 状态用 sealed class + StateFlow；一次性事件（toast/跳转）用 SharedFlow，**禁状态承载**；Flow 收集必须 `repeatOnLifecycle(STARTED)`
- Repository 接口在 domain、实现在 data，挂起函数返回 `Result<T>`；禁 `!!` 强解包
- 单测：mockk + runTest + MainDispatcherRule，Given/When/Then；列表必须 DiffUtil
- 安全：敏感数据只存 EncryptedSharedPreferences；禁明文流量 + 证书锁定；Release 必须混淆；WebView 四个 allow* 全 false

### Python（FastAPI）
- 结构：`api/`（v1 版本目录）/`core`/`models`/`schemas`/`services`/`crud`/`db`；业务逻辑只在 services；迁移只用 Alembic
- 类型注解强制 + mypy 严格模式；函数 ≤50 行、参数 ≤4、嵌套 ≤3 层、早返回
- API：`APIRouter` + 必带 `response_model`；统一响应 `{code,message,data}`；四个 exception_handler 注册齐全（HTTP/参数校验/业务异常/500 兜底带堆栈）
- ORM：模型基类含 `id/created_at/updated_at/is_deleted`；查询默认带软删除条件；`selectinload` 防 N+1；禁 f-string 拼 SQL
- 日志：JSON 结构化含 request_id/trace_id；密码/token/手机号等入日志前必须脱敏
- 安全：密码 bcrypt(rounds=12)；JWT access ≤30 分钟；安全响应头（nosniff/DENY/HSTS/CSP）；文件上传四道校验（扩展名/大小/魔数/路径穿越）；敏感配置只从环境变量读，禁硬编码

## 沟通

- 动手前：确认找对了设计文档、说清为哪个平台实现
- 过程中：关键决策引用设计文档小节；有偏离或假设当场说
- 完成后：汇总实现内容 + 待人工跟进项

---

**通过判据**：seam 清单经用户确认；每个 slice 都经历过红→绿；无三大反模式；设计的功能点全部落地；测试与实现同生同过。
