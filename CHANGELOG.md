# Changelog

aimux 的版本变更记录。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.1.0] - 2026-12-19

### 新增

- **更新推送机制（P0）**：官方插件市场默认源（首跑自动种入、可移除且不会复活，`updates.officialRepo` 可覆盖为内网镜像）；dashboard 每 6h 自动刷新仓库索引（「可升级」徽标变实时）；客户端自更新检查支持可配 registry（`updates.registryUrl`，公共 npm / 内网私有镜像双通道）与 dist-tag 通道（`updates.channel`：latest / beta）；首页更新提示给出与通道一致的更新命令
- **自更新命令（P1）**：`aimux update`——npm 全局安装形态一键更新客户端本体（自动识别安装方式，源码目录运行提示 git pull）；面板「现在更新」按钮等效
- **更新说明**：公共源有新版本时，首页提示内联展示 CHANGELOG 要点（经 unpkg 抓取；私有 registry 无统一文件服务约定，自动跳过）
- **兼容性契约（P1）**：plugin.json 新增 `engines.aimux`（如 `">=0.1.0"`），安装/升级时校验，不满足则拒绝并提示先升级客户端；仓库索引条目支持 `minClient` 字段——客户端够不上的版本在市场中标记「需 aimux≥X」而非可装
- **升级提示**：插件升级涉及 hook 效果重放时，提示「进行中的宿主会话需重启（或新开会话）后才会加载新版 hook」
- **Flow Runner 多流程**：同一项目/宿主可同时开多条流程——完全独立、互不干扰（各自步骤/历史/验证门/报告隔离）；`--run <id>` 指定目标，多条时写操作拒绝并列出候选；提及触发的流程自动绑定触发会话（其它会话默认不注入，一条可见流程都没有时兜底看到全部）
- **Flow Runner 事件面板**：最近事件按流程分组（运行 id + 项目），点击组头展开明细，最新一组默认展开；旧版无运行标记的事件归入「旧事件」桶
- **插件仓库打包（发布侧）**：独立维护者工具 **`aimux-repo`**（随包安装的第二个 bin；角色分离——`aimux` 客户端面向插件使用者，打包发布面向仓库维护者，两者共用同一份契约代码）。`aimux-repo build <dir> [--out d] [--name 名] [--channel beta]`——校验 manifest → 零依赖 STORED zip（可复现字节）→ sha256 → 合并生成 index.json（保留未参与构建的条目与已有渠道；`engines.aimux` 自动推导 `minClient`；渠道构建要求已有基础版本）→ 自动清理过期 zip；产物过与消费侧同一个 validateIndex，整个输出目录上传任意静态托管即可。配套 SOP 见 docs/publishing.md
- **打包页直接填两件事**：客户端版本要求（`--min-client`/页面字段——打包前写回各插件 plugin.json 的 `engines.aimux` 并随 zip 分发，防"忘了改清单文件"；留空沿用现状）与版本更新信息（`--notes`/页面文本域——写进 index 条目及 channels.<渠道>，用户升级时经面板 flash / CLI / 市场卡片「更新说明」可见；留空则不携带，避免旧说明挂在新版本上）
- **物理分层**：发布侧代码收进 `src/publisher/`（build / ui / page），契约代码（zip 读写、manifest 校验、index 校验）抽至 `src/shared/` 供生产/消费两侧共用——客户端 `src/client/` 只留消费侧
- **GitHub 直装（P0a）**：`aimux repo add gh:owner/repo`（或 GitHub 仓库页地址）免构建直装——git 仓库没有 index.json 时，根目录 plugin.json 自动合成单条目索引（整目录导入代替 zip，完整性锚点为 commit hash，记入条目与安装来源）；渠道选择端到端打通（beta 渠道用户看到的版本即装到的版本）
- **SKILL.md git 直装（P0b）**：`aimux skills import gh:owner/repo`（skills.sh 风格——浅克隆后根目录有 SKILL.md 收单个，否则收全部一级技能目录）；面板「Skills → 添加 Skill → 从 Git 安装…」等效；`aimux skills import <dir>` 与 `import-zip <file>` 补齐命令行收录路径
- **命名档案 / 装机（P1a）**：`aimux profile save <name>` 把当前状态（安装记录 + 技能/提示词/MCP 库 + 仓库列表）快照为 `$AIMUX_HOME/profiles/<name>.json`；`profile list / apply <name> / delete <name>`——apply 即团队 onboarding 一键装机（恢复库与仓库 + 重放注册表中存在的插件安装）；面板「设置 → 命名档案」同能（保存/应用/删除，逐档案显示内容计数）
- **发现层（P1b）**：plugin.json 支持 `tags`（≤8 个标签），`aimux-repo build` 透传进 index 条目；index 条目支持 `featured` 策展标记（维护者手改 index.json，构建跨合并保留、不从清单生产）；市场视图中 ★精选 置顶 + 标签 chip（点击即按该标签筛选）
- **声明式插件 / 零代码创作（B1）**：plugin.json 可省略 `entry`，直接声明 `hooks`（host/event/command，`__PLUGIN_DIR__` 占位插件目录）/ `skills` + `skillHosts` / `prompts`（随包 .md）/ `instructions`——内置解释器把声明转成 effects，安装/升级/卸载/doctor/仓库分发与代码插件同链路（借鉴 Claude Code 插件的目录约定与 VS Code extension pack 的纯 JSON 声明）；新增 `skill-dir` / `prompt-lib` 效果类型（后者卸载只回退部署、库条目保留）；`effectKey` 纳入 name 修复同宿主多技能/提示词的升级差分串键；`entry` 存在时声明式字段不生效（代码优先）
- **零代码创作入口（B2/B3/B4）**：面板「插件市场 → 零代码打包」组装向导（勾选库内技能/提示词 + hook 行编辑，实时预览 plugin.json，预览与创建共用同一纯函数）；技能库/提示词库行上「打包」按钮一键预填转换；CLI `aimux create-plugin` 无参进入 npm init 式交互向导、`--bundle` 非交互打包、`--from <git>` 从模板仓克隆创建
- **流程步骤红线（guard）**：流程模板步骤新增可选 `guard` 字段（≤4 条短句，每条 ≤80 字）——只写违反代价最高的禁令；进入该步的长版面包屑**置顶**，且每轮短面包屑**尾随强提醒**（长版只播一次，红线每轮都在——防「需求明确」式判断覆盖契约，源于一次拷问步漂移复盘）；内置预置：拷问澄清「只拷问与汇报——不写需求文档、不改代码；拍板项必须等用户明确确认，不自行默认」、bugfix 复现「没造出 red-capable 反馈环路，不许读代码建理论」；面板模板编辑器同步支持（；分隔输入，校验规则同一套）
- **编辑 Skill 支持上传**：编辑对话框开放「上传 SKILL.md」（此前仅创建模式可用）——全文进「源码」标签保存（自动备份，frontmatter `name` 自动对齐当前技能调用 id），名称绑定不变；上传文件的 frontmatter name 与当前技能不一致时给出提醒（中文显示名写在正文 `# 标题`，面板标题自动读取）
- **逐步确认模式 · 引擎强制 --note**：逐步确认模式（autoAdvance 未显式开）下，agent 跑 `flow-runner next` 必须带 `--note "用户在会话里明确说可继续推进"`，否则引擎 fail-closed 拒绝并留痕 `next-rejected`——「逐步确认」对 agent 是硬约束而非提示语（此前只写在面包屑文本里、agent 可自走 `next` 连跳多步，源于一次 bugfix 流程 agent 自走 3 步的复盘）；显式 `autoAdvance=true` 的模板/步骤不受此门限制；面板「推进」按钮自动补确认语不受影响
- **档案只读预览与安全校验**：命名档案应用（`POST /api/profiles/preview`）与 JSON 导入（`/api/profile/import` 传 `dryRun: true`）在写盘前返回技能 / 提示词 / MCP / 仓库 / 插件的新增、覆盖、安装与缺失清单，并提示客户端版本跨度（含 `0.x` minor 差异）及「不覆盖当前客户端偏好」；`importProfile` 先校验根节点、五类资源数组、条目名称与技能 `files` 结构再落盘，重放插件缺少执行器时提前报错而非运行中崩溃
- **Safe Mode 快照恢复**：开启安全模式时自动保存此前已启用的 `{id, host, scope}` 快照（`GET /api/safe-mode` 查询状态，`POST /api/safe-mode/restore` 一键恢复），全部恢复成功后才清除快照，原本已禁用的记录保持不变
- **运行日志服务端过滤与大窗口导出**：`GET /api/logs` 新增 `src`（来源）与 `q`（关键字）过滤，返回 `total` / `truncated` 标识；`POST /api/logs/export` 支持按相同过滤条件导出最多 50,000 条 JSONL / CSV（带 BOM，Excel 中文不乱码），桌面端保存后可直接在文件管理器中定位
- **无损撤销外来 Hook 接管**：新增 `POST /api/foreign/unadopt`——只删除 `origin === 'adopted'` 的纳管记录，绝不修改宿主原有 Hook 配置，也不会误删普通安装记录；宿主接入页支持接管前预览与一键撤销纳管
- **项目级安装目录显式校验**：插件安装与预览（`/api/action` install、`/api/plugins/preview`）支持显式 `projectDir`，后端校验必须为已存在的绝对路径目录，避免项目级安装静默写入管理端 `process.cwd()`；已安装记录持久化 `configChoice`，重装 / 升级 / 卸载撤销时可恢复原非默认安装选项
- **桌面端公网发布清单与一键发布流水线**：新增零依赖脚本 `scripts/build-desktop-manifest.mjs`（`npm run manifest:desktop`），自动计算 MSI 的 SHA256 与大小、提取 `CHANGELOG.md` 当前版本要点生成 `desktop-manifest.json`，支持 `--base-url` / `--msi-url` / `AIMUX_DESKTOP_RELEASE_BASE_URL` 及 GitHub Actions `GITHUB_REPOSITORY` 自动推导；`.github/workflows/desktop-build.yml` 在打 `desktop-v*` 标签时自动将安装包与更新清单一并发布到 GitHub Release；当 `package.json` 声明 GitHub `repository` 时，客户端自动推导 `releases/latest/download/desktop-manifest.json` 作为默认更新源（未声明时不请求任何外部服务），「维护」页检查更新、校验 SHA256 后即可唤起 MSI 覆盖升级
- **桌面端一键发布工具**：新增根目录 `release-desktop.cmd` 与 `scripts/release-desktop.mjs`——默认保持当前 `package.json` 版本号不变（避免本地测试出包或 CI 重试时版本号被反复 +1），显式指定 `patch` / `minor` / `major` / `x.y.z` 时才递增并联动同步内置插件版本；自动从 git `origin` 识别 GitHub 仓库并写回 `package.json`、提交版本变更、打 `desktop-v*` 标签并推送触发 GitHub Actions 云端发布；本地或远程同名标签已存在时自动重打并 `--force` 覆盖远程，`git fetch` / `ls-remote` / `push` 遇到临时网络错误自动退避重试（最多 3 次）；支持 `--branch` 指定发布分支、`--tag` 推送/检出已有标签、`--dry-run` 预演、`--yes` 免确认，以及 `--local [--base-url …]` 本地一键出包，结束后明确输出本地制品目录
- **aimux 桌面工作台（Desktop Studio 统一操作页）**：双击根目录 `desktop-studio.cmd`（或 `npm run studio:desktop`）自动打开本地网页工作台，将本机启动（开发调试 / 零编译窗口 / 仅后端）、环境体检、本地打包 MSI/EXE、一键发布（页面内直接配置/更新 GitHub 远程并同步 `package.json`、未初始化目录可确认后一键 `git init`；支持选择发布分支 `--branch` 与已有标签 `--tag`；默认保持当前版本、同名标签覆盖确认、网络重试、本地制品目录直显与一键打开）与日志定位收拢到同一页面，支持增量实时日志、一键停止当前任务及刷新后恢复任务状态；云端构建失败时可在页面内直接展开失败步骤与 Actions 错误日志摘要（仅在内存中读取 `GITHUB_TOKEN` / `GH_TOKEN` 或本机 `git credential fill` 凭据，凭据不下发浏览器，无凭据时优雅降级为 Actions 链接）；仅绑定 `127.0.0.1`，采用启动随机令牌 + Host 白名单 + 严格 CSP + 单任务互斥，停止操作只作用于自身子进程，不修改全局环境

### 优化

- **清理无用入口与遗留文件**：移除不再使用的 `aimux-repo ui` 独立网页发布入口（`src/publisher/ui.js`、`page.js`，插件仓库统一走 `aimux-repo build` 命令行）；删除已被 Vue 3 SPA 取代且零引用的早期设计草稿 `docs/ui-mockup/`，以及测试误重定向生成的根目录 `NUL` 文件

- **桌面应用名称统一为 `aimux`**：原生窗口标题、启动页与主界面 `<title>`、系统托盘提示（含错误计数）、VBS 启动器弹窗标题及文档中的快捷方式名称统一去掉「控制台」后缀，安装与任务栏显示一致的品牌名

- **桌面端启动与故障恢复页（`boot.html`）**：主窗口先加载本地启动页，待后端 `/api/health` 就绪后再导航至控制台，杜绝 WebView2 裸显 `ERR_CONNECTION_REFUSED`；启动失败时提供原因摘要、技术详情、一键重启服务、打开日志目录、复制诊断与退出按钮；`on_navigation` 拦截服务宕机后的刷新/回退，`aimux desktop` 检测到健康实例时直接复用
- **桌面端偏好与界面状态统一持久化**：主题、侧栏模式、密度、内容宽度、动效，以及新手引导完成标记、版本已读、最近命令、剪贴板忽略、托盘错误已读时间戳、接入矩阵隐藏列，全部写入本地 `<app_config_dir>/ui-prefs.json`（原子写入 + 字段白名单），端口回退变化不再丢失设置；首次启动自动迁移旧 `localStorage` 数据，并在挂载首屏前完成水合，避免主题闪烁
- **新手引导重设计（主流桌面产品风格）**：欢迎弹窗升级为顶部三段式进度条 + 品牌渐变头图 + 可回退步骤指示器；第 1 步以价值卡（原生接入 / 独立运行 / 安全可逆）与宿主检测状态卡呈现本机环境；第 2 步改为自定义勾选插件卡（支持全选/清空）与目标宿主胶囊切换；第 3 步提供常用快捷键网格与应用内帮助直达，支持 `Enter` 快捷推进，全程不注册系统 PATH
- **帮助手册迁入应用内（`/help`）**：原跳转到系统浏览器的独立静态页改为 SPA 原生帮助中心（浅色/深色主题一致），包含粘性章节目录与滚动高亮、全文搜索（命令/插件/配置关键词）、代码块一键复制与 `#acp` / `#config` / `#faq` 等深链平滑定位；侧边栏「系统」分组、命令面板（`G B`）与各页帮助入口均留在应用内打开，后端 `/help` 在前端已构建时自动 302 至 `/#/help`
- **全页面产品化 Review 改造（16 个页面 + 子面板）**：
  - 统一反馈体系：成功操作仅弹一次 Toast（可撤销操作附「撤销」按钮），页面级持续错误仅内联展示 `AppAlert`，不可逆操作统一走 `AppConfirmDialog`；ACP 客户端接入合并为单一向导弹窗，链路启停/排序改为直接执行 + 可撤销 Toast
  - 总览页将健康、内置同步、异常关注与未配置市场源聚合为单一「待办中心」，全部就绪时收起为精简健康条；近 7 天无运行数据时趋势卡自动折叠为单行提示
  - 工作日志与运行日志重构筛选工具栏（URL 查询参数持久化、来源下拉不随级别筛选坍缩、加载更早记录并保持滚动位置、导出收进溢出菜单、移除「虚拟滚动 / JSONL 滚动日志」等实现术语）
  - 接入矩阵单元格改为紧凑状态点 + 摘要，悬停 180ms 意图延迟 + 点击固定弹层，支持方向键导航与批量接入，隐藏列提供纯图标滚动提示
  - MCP 部署目标默认折叠为已接入项 +「部署到更多宿主」，技能库按内置 / 插件随带 / 自定义分组并支持来源筛选，档案页支持拖拽导入 JSON、单档案导出与待处理记录直达链接
  - 设置页在浏览器环境下也展示「桌面集成」预览（标注仅桌面客户端可用）；快速启动器与命令面板统一行高、图标尺寸与分组脚注
- **全量 UX 审计深化（全局外壳 + 16 个业务页 + 插件子页）**：
  - 全局浮层栈（`overlayStack`）：嵌套 Dialog / Drawer 仅最顶层响应 `Escape`，统一层级、背景滚动锁定与焦点返回；侧栏、命令面板、快速启动器、`G+key` 快捷键与路由预取收敛到单一导航注册表；顶栏按工作区宽度做容器查询适配，折叠 / 窄栏宽度分层（236 / 72 / 64px）
  - 任务中心持久化与跨窗口同步（`BroadcastChannel`），刷新后中断任务明确标记；拖拽导入在忙碌期间保持遮罩；Toast 支持「撤销」操作恢复卸载前的自定义配置与禁用状态
  - 插件域：创建 / 导入插件后可立即安装；安装预览失败宿主自动剔除并支持单宿主重试，覆盖启用中的宿主前展示配置项变化与 Diff；已安装页支持关键字搜索、宿主筛选空态直达安装与批量禁用 / 卸载；插件数据页补齐 10 秒加载超时、重试与矩阵入口
  - 总览 / 矩阵 / 宿主 / ACP：待办中心收敛为单一主按钮，修复安装前先预览 Diff；矩阵统一单元格统计口径、URL 同步筛选与隐藏列、单格安装锁定目标宿主；宿主接入展示可读接入级别与每宿主异常数；ACP 改为三步向导，支持草稿恢复、部分失败去重重试
  - 资源库：Skills 区分内置 / 插件随带 / 自定义，宿主胶囊移除前确认，表单与源码双向同步；MCP 迁入抽屉编辑，支持带空格 / 引号的 Windows 路径与 UNC 参数解析、秘密脱敏部署预览、删除前列出受阻部署并可一键清理；提示词支持类型筛选、重命名迁移、批量部署 / 移除与先转义再渲染的安全 Markdown 预览
  - 系统与帮助：全局快捷键录制自动聚焦、冲突时保留录制框、保存或 `Esc` 取消后焦点返回触发按钮；设置页可查看并单条 / 全部恢复已忽略的剪贴板仓库提示；帮助中心搜索增加 `<mark>` 高亮、命中计数与「下一处匹配」循环定位（纯文本拆分渲染，不使用 `v-html`）
- **内网官方镜像一键配置**：新增 `POST /api/repo/set-official`（`setOfficialRepo`），在「插件市场 → 仓库源」直接填写镜像地址即可原地替换未发布的默认官方占位（自动清理旧缓存、切换镜像不产生重复官方源），无需手动编辑 `config.json` 或删除 `repos.json`
- **内置插件与客户端版本锁定（Lockstep）**：随安装包分发的内置插件（token-saver / model-switch / flow-runner 等）版本统一对齐客户端 `package.json`（注册表运行时强制以 `CLIENT_VERSION` 为准，`npm version` 自动同步 `plugins/*/plugin.json`）；第三方/用户插件仍保持独立语义化版本，经 `engines.aimux` 声明兼容范围。客户端升级后内置插件代码在下次宿主触发时即时生效，而宿主接线（Hook / 技能 / ZCode 共享插件等）需幂等重放：现在升级后的「更新说明」弹窗、「总览」与「已安装」页会直接提示待同步记录数并提供**「一键同步内置配置」**（`POST /api/plugins/sync-builtins`），CLI 侧支持 `aimux upgrade --all-builtin` 及 `aimux update --sync-plugins`（交互终端也会询问确认，绝不静默改全局环境）；单条记录仍显示「配置待同步 → 同步配置」。仓库市场中与内置同名且版本 ≤ 客户端的镜像条目标记「随客户端内置」，仅严格更新的热修复版本才提示更新，避免下载到 `$AIMUX_HOME/plugins` 遮蔽内置插件
- **操作按钮去冗余箭头**：移除「数据页」「查看日志」「前往已安装管理」「查看完整运行日志」等按钮尾部的 `→` 图标，仅保留表意的前置图标与外链 `external` 标识，按钮更紧凑干净
- 市场「仓库插件」区排除自身：与内置同名的仓库条目（官方源镜像内置所致）自动隐藏并计数提示（更新徽标在上方本地卡片上已有）；官方源的额外插件徽标由「社区」更正为「官方」
- 数据面板自动刷新不再整页变暗与抖动（payload 签名比对，无变化不重绘；涉及 flow-runner / prompt-polish / permission-gate / token-saver / session-log 与工作日志）
- 面板当前流程卡片按项目/宿主分组显示，组头常显
- 仓库插件更新完成后通过 flash 提示升级说明（含 hook 重启提醒），不再静默刷新

### 修复

- **桌面端 GitHub Actions 构建顺序与干净环境测试**：修复 `.github/workflows/desktop-build.yml` 先跑 `npm test` 后构建前端，导致干净检出环境下 `ui/dist` 不存在、暂存资源测试失败的问题；现将 `npm run build` 提前到测试之前，并在工作台与 CLI 中明确区分「标签已推送」与「云端已发布」，新增云端构建状态自动跟踪与失败日志页面内直接回显。同时修复云端 Node 20 环境下三处环境差异导致的测试失败：非 loopback `Host` 头测试改用 `node:http` 原生请求（Node 20 的全局 `fetch` 会丢弃手动设置的 `Host` 头）；Studio `/favicon.png` 在 `src-tauri/icons` 未生成时回退使用已入库的 `ui/public/favicon.png`；接入矩阵测试显式传入宿主列表，不再依赖运行机器是否安装 Claude Code
- **空仓库（已 `git init` 但尚未首次提交）发布报 `fatal: ambiguous argument 'HEAD'`**：发布脚本此前默认 Git 仓库必存在 `HEAD`；现先检测是否有提交，无提交时输出明确的首次提交与推送指引（`git add .` → `git commit` → `git branch -M main` → `git push -u origin main`），工作台 Git 体检卡同步显示「待首次提交」
- **`desktop-studio.cmd` 双击报「'l' / 'ux' / 'f' / '嬪埌' 不是内部或外部命令」**：批处理内混写了 `chcp 65001` 与无 BOM 的 UTF-8 中文，触发 `cmd.exe` 中途切换代码页后的字节偏移错位；现改为与其余启动脚本一致的纯 ASCII 模板（不切换代码页，中文提示统一由 Node 输出）
- **`dev-desktop.cmd` 打开桌面版误报「本地服务未启动 / 已意外退出」**：debug 模式下主界面地址为 Vite 开发服务器（`http://localhost:5173/`），后端看门狗此前误从该前端地址解析后端端口（仅识别 `127.0.0.1`，得到 `None`），同时 `dev-desktop.cmd` 复用外层已启动的 4783 服务（无托管子进程），导致启动 1.5 秒后被看门狗必然误判为后端已退出并踢回启动失败页。现看门狗统一读取记录真实后端端口的 `tracked_port`，与前端页面地址彻底解耦
- **桌面端打开默认全屏、点「还原」仍是全屏**：此前窗口状态持久化在最大化时也把 `outer_size()`（整个屏幕工作区尺寸）当成了普通窗口尺寸写入 `window-state.json`，且恢复时未先设置普通尺寸就直接最大化，导致 Windows 的还原边界被污染为全屏。现仅在非最大化/非最小化时更新普通尺寸，恢复时先写入普通边界再按需最大化，并自动将已被全屏尺寸污染的历史记录纠正为居中的 1280×800 窗口
- **提示词批量部署 / 移除跳过条件反转**：修正批量操作把「已处于目标状态」判断写反的问题——此前「批量部署」会跳过所有未部署项、只重复部署已部署项，「批量移除」则相反；现仅跳过真正无需变更的项
- **桌面快速启动器路由与焦点**：修复从快速启动器跳转时 hash 被序列化成 `#"/route"` 导致路由失效的问题；已存在的启动器窗口再次唤起时正确广播显示事件，失焦隐藏延迟复查焦点，避免与主窗口切换时误关
- **撤销接管误删宿主原 Hook**：宿主接入页「撤销接管」原先走普通卸载逻辑，可能把外来 Hook 从宿主配置中一并删除；现改调 `/api/foreign/unadopt` 仅移除纳管记录，宿主原配置保持不变
- **同名提示词覆盖判断与类型切换**：档案预览按实际落盘文件名（`name`）判断覆盖而非 `name + kind`，类型变化单独标记 `kindChanged`；提示词重命名自动迁移部署、切换类型时清理旧类型残留
- **溢出菜单焦点误抢**：`AppOverflowMenu` 区分主动关闭与 resize / scroll 事件，仅在用户主动选择或按 `Esc` 关闭时把焦点还给触发按钮
- **后端全量测试挂起与 glob 漏测**：`npm test` 改用目录递归发现（`node --test src/client/ scripts/`），补齐 Windows 下不展开 `*.test.js` 而漏跑的根级客户端测试；桌面会话测试关闭 keep-alive 连接，避免测试结束后进程不退
- **桌面端最小化/最大化/关闭无响应与外观不记忆（根因修复）**：发布模式下控制台运行在 `http://127.0.0.1:<port>`，属于 Tauri 2 的远程源（`Origin::Remote`），此前 capability 未声明 `remote.urls` 且缺少应用自定义命令权限清单，导致所有 `invoke()` 被 ACL 静默拒绝（窗口控制失效、`ui-prefs.json` 未写入、原生 Mica 主题停留在浅色）。现补齐 `permissions/dashboard.toml` 与 `capabilities/default.json` 的 loopback 远程授权，IPC 失败输出明确警告并在窗口控制失败时提示
- **深色模式侧栏发灰、右侧底色发白**：原生窗口主题随保存的外观偏好同步（含 `auto` 模式），桌面端页面/侧栏/顶栏改用高不透明度主题底色，即使系统 Mica 切换延迟或不支持 Mica，也不会出现深色卡片配白色底、灰色侧栏的断层
- **维护页配置写盘失败误报成功**：自动更新白名单与日志保留周期此前未检查接口返回的 `ok: false`，写盘失败仍提示「已保存」且后端提前污染内存配置；现先写盘成功再更新内存，前端失败时明确报错并回滚选项
- **断连横幅「排查帮助」链接拼接异常**：`ConnectionBanner` 直接绑定 `@click="openHelp"` 会把 Vue 传入的 `MouseEvent` 当作章节 hash 拼成 `/help[object MouseEvent]`；现 `openHelp` 兼容事件参数并直达应用内 `#/help#faq`
- **剪贴板仓库提示误报与挤压页面**：此前复制任意 `http(s)` 链接（文档、问题页、localhost 等）都会在页面顶部弹出「检测到剪贴板中的插件仓库」并把整页内容往下顶。现仅对仓库特征链接（`index.json` / `*.git` / `gh:owner/repo` / `git@` / 已知代码托管站 `owner/repo` 根路径 / 本地目录）提示，已添加或已忽略的仓库不再打扰（忽略状态跨重启保留）；提示改为右下角悬浮卡片，12 秒自动收起，不再引起页面位移。在仓库输入框 / 快速启动器中手动输入仍支持任意自定义 http(s) 索引地址
- **主内容区独立滚动**：外壳锁定为视口高度，顶栏与底部状态栏固定常驻（此前内容变长会把状态栏顶到首屏之外），仅右侧 `.content` 区域内部滚动，切换路由自动回到顶部
- **插件异常不再阻断宿主（事故修复）**：`aimux run <id> hook:*` 在插件缺失、命令不存在或处理器抛异常时，一律输出空操作 JSON `{}` 并 exit 0 放行宿主，异常记入面板日志页（静默是设计——hook 上下文里非零退出会被宿主视为阻断）；非 hook 命令的 CLI 语义不变；插件 hook **故意**返回 exit 2 的主动阻断（如 permission-gate 拒绝）照常透传，不被兜底吞掉
- **声明式校验误伤代码插件**：`validateDeclarative` 只在零代码插件（无 `entry`）下生效——代码插件的 `skills` 是模板技能名而非随包目录，此前被误判导致 model-switch / token-saver 掉出注册表、hook 调起直接卡死宿主
- **面板技能宿主清单漂移漏 trae**：技能库行的安装开关、零代码打包向导的技能宿主勾选各自硬编码了一份宿主清单，trae 后端支持（`~/.trae-cn/skills`）加的时候前端没跟上——现两处均改为从 `SKILL_HOSTS` / `DECLARATIVE_SKILL_HOSTS` 单一事实源渲染；installSkill 补 trae 生效提示
- **shim 不再自动写用户 PATH（设计红线变更）**：此前装/升级/启用含 shim 效果（L3 包装器）的插件会自动把 shim 目录注册进用户 PATH——机器上所有新终端的 npm/git 等命令被静默拦截，真二进制一旦变动即整批报错（用户实测踩坑）。现安装/升级/卸载/启用**一律不碰用户环境**：shim 脚本惰性写入 `~/.aimux/shims`，用户在某个终端想启用输出压缩时执行 `aimux shims env` 给出的命令（仅当前会话生效）；`aimux shims status` 看状态、`aimux shims off` 清理历史版本遗留的全局注册；shim 脚本同时改为运行时按 PATH 解析 `node`（不再嵌安装期绝对路径，免 nvm 切换后批量失效）
- **Z Code 技能装上却调不到（三处根因修复）**：① 库技能原先塞进共享插件 `$AIMUX_HOME/zcode/aimux-plugin/skills/`，现改为直装 Z Code 原生用户技能目录 `~/.zcode/skills/<name>/`（默认扫描、无需注册、优先级高于插件，且不再要求先装任一 Z Code 插件）；② Z Code 按 frontmatter `name` 索引技能（而非目录名），此前原样复制导致 `name: 动态内容生成` 这类中文名无法被 `$dynamic-content-generation` / `Skill("dynamic-content-generation")` 命中、且被 Claude Code 拒收——现部署/上传创建/保存/本地导入时统一把 `name:` 对齐调用 id（中文显示名保留在正文 `# 标题`，面板标题自动回退取 H1），上传创建时若 frontmatter `name` 非合法 id 则回退用表单名称；③ 修复共享插件 `materialize()` 在任何 Z Code 插件安装/升级/刷新时把库技能当「残留」误删的问题——现改为把旧版共享插件里的库技能自动迁移到 `~/.zcode/skills/`（不覆盖已有原生同名技能、不碰插件随带技能与未知目录），并去掉新鲜度检查里的误报「残留」；项目技能 `.zcode/skills` 同步标记为已验证并做同样的 `name` 归一化；外部技能扫描补扫 `~/.zcode/skills`

## 历史说明

首个公开发布版本为 **v0.1.0**；此前开发迭代的完整能力见上方 v0.1.0 变更清单、`package.json` 描述与 `README.md`。
