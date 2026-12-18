# aimux — AI 编码 Agent 插件客户端

> 名字由来：**AI + mux（多路复用器）**——一个客户端，复用 N 个宿主 × N 个插件。

模型无关、宿主无关的插件客户端（思路类似 CC Switch，但管的是功能插件与技能而非供应商配置）：插件市场统一安装/卸载/启停/升级，公用插件仓库接入，CC Switch 风格技能库逐端分发（Claude/Cursor/Kimi/Z Code/AtlasBuddy），MCP server 库与提示词库逐端部署，本机第三方 hook 与插件可检测、可接管、可移除，档案一键导出迁移；数据全部留在本机。零运行时依赖，Node ≥ 18。

内置七个独立插件：

| 插件 | 能力 |
|---|---|
| **token-saver** | 内容感知的工具输出压缩（JSON/日志/测试/diff/文本 + 超长截断；rg/grep 搜索结果原样透传不删减），节省 token；重复读文件自动拦截（哈希校验，变更即放行）；捕获有上限、递归有保护、透传留记录、原文分页可取 |
| **model-switch** | 模型切换状态传递：切换前决策级压缩 → 切换后注入工作状态卡片；Claude Code hooks 全自动，Z Code / Cursor 可选全自动，其余端技能引导，触发即记录（含失败） |
| **session-log** | 会话记录：统一收录本机各终端 AI 会话（Claude Code / AtlasBuddy SessionStart/SessionEnd、Cursor SessionStart），同一项目跨终端开发也能一页总览（开始/结束/时长/来源，resume 自动并段） |
| **memory-sync** | 记忆同步：项目记忆唯一事实源 `<项目>/.aimux/memory.md`，渲染进各端必加载文件（CLAUDE.md / AGENTS.md / .cursor/rules / GEMINI.md / Trae 项目规则），转向指令引导 Agent 只写事实源；面板在线编辑 + 一键同步 + 漂移检测 + 私有记忆回收 |
| **prompt-polish** | 提示词澄清：大白话需求发送前注入「先复述理解、歧义先反问」提醒（原文不改写、零 LLM 调用零延迟；意图明确时模型按要求自动忽略）；空提示/绕过前缀/过短/已结构化自动跳过，原因全记录 |
| **permission-gate** | 权限门禁（仅 ACP 桥）：经桥 agent 的每次权限请求按规则判定——自动放行/拒绝即代答回 agent（客户端弹窗不出现），无命中转人工；Plan 模式一键拒写拒执行，逼 agent 先出计划；判定与理由全量记录 |
| **flow-runner** | 流程机（任务级流程引擎）：「拷问澄清→需求文档→详细设计→TDD 实现→测试用例→验证评审」做成可替换模板（内置可覆盖、可完全自定义，每步可配 skill 与 spec 契约），每条提示词注入当前步骤面包屑，验证步自动跑测试门 fail-closed（--force 人工放行留痕），完成生成报告，流转全量进工作日志 |

```
npm install -g aimux            # 或 npx aimux <command>
aimux list                      # 注册表 + 已安装 + 第三方检测摘要
aimux install --all             # 自动检测宿主，为每个插件选择接入级别（L3 只写惰性 shim 脚本，不碰你的 PATH）
aimux dashboard                 # 本地面板（插件总览 + 各插件页面）
aimux desktop                   # 轻量应用窗口（Edge/Chrome --app 模式，关窗即退出）
```

需要带系统托盘、单实例与安装包的原生桌面端时，双击根目录 **`desktop-studio.cmd`** 即可打开本地 **aimux 桌面工作台**（零依赖、自动打开浏览器）：在**同一个页面**完成环境体检、本机启动（开发调试 / 零编译窗口 / 本地后端）、本地打包 MSI/EXE、一键发布到 GitHub Releases（默认保持当前版本号，按需选择递增档位并同步内置插件），并实时查看日志、一键定位产物目录。也可以继续使用独立脚本：`build-desktop.cmd` 打包、`release-desktop.cmd` 发布（详见 [docs/desktop.md](docs/desktop.md)）。若不想安装 Rust 工具链，直接双击根目录 **`aimux-desktop.vbs`** 即可零编译打开**独立桌面窗口**（Edge/Chrome `--app` 模式：无地址栏、无标签页、带品牌图标，通过页面心跳保活，关闭窗口后本地服务自动退出）。原生壳与桌面窗口共用同一套 Vue 3 界面和本地服务；**关闭或退出管理端不影响已安装插件在宿主内运行**。

未全局安装时，在仓库目录里等价运行：`node bin/aimux.js dashboard`、`node bin/aimux.js desktop`、`node bin/aimux.js <命令>`。

## 客户端：插件管理

```bash
aimux install token-saver [--host claude-code] [--level 1|2|3] [--scope user|project]
                             # 同一插件可装到多个客户端（逐条记录）；重装同端 = 幂等重放 +
                             # 差集清理（新效果集之外的旧效果自动移除）；L3 只写惰性 shim
                             # 脚本——绝不自动改你的 PATH
aimux shims env                   # 想在某终端启用输出压缩：贴出「仅当前会话生效」的 PATH 命令
aimux shims off                   # 清理历史版本写入的全局 PATH 注册（装/卸/升级从不碰 PATH）
aimux uninstall token-saver [--host zcode]   # 按安装记录精确反向移除
aimux disable token-saver       # 保留记录、移除效果；enable 恢复
aimux upgrade token-saver       # 插件出新版后就地升级（按当前代码重放安装效果，面板「有新版」徽标同理）
aimux import <dir|file.zip>     # 从本地目录或 ZIP 包导入插件（复制到 ~/.aimux/plugins/；同 id 覆盖
                                # 即升级；dir 无 plugin.json 时批量导入其直接子目录中的所有插件）
aimux remove-plugin <id>        # 删除已导入的插件（内置不可删；需先卸载各端）
aimux repo add <url>            # 添加公用插件仓库（http(s) index.json / git 仓库 / 本地目录；
                                # 本地目录可直接当局域网/离线仓库）
aimux repo list / refresh       # 仓库与可下载插件；刷新索引
aimux repo install <id>         # 下载（sha256 强校验，不符即拒）→ 入库 → 按正常流程安装
aimux repo update <id>          # 从来源仓库就地更新已安装插件
aimux skills                    # 技能库概览；面板「Skills」页（CC Switch 风格）支持发现收录、
                                # ZIP/Git 导入、导入本机已有 skill、在线编辑 SKILL.md，并逐端安装到
                                # Claude/Cursor/Kimi/Z Code
aimux skills import <dir|gh:o/r|git-url>   # 收录技能到库（SKILL.md 直装；多技能仓收全部一级目录）
aimux skills import-zip <file.zip>         # 从 zip 收录技能
aimux mcp list                  # MCP server 库 + 各端部署/未管理项
aimux mcp add <name> --cmd "npx -y x"   # 添加 stdio server（--url http://… 添加 http）
aimux mcp deploy <name> --host claude-code|cursor [--scope user|project]
                                # 部署到宿主 MCP 配置（~/.claude.json、.mcp.json、~/.cursor/mcp.json…）；
                                # 同名不同内容拒绝覆盖；undeploy 精确回退（内容被手改过则拒绝）
aimux mcp adopt <name> --host h # 把宿主里已有的 server 收进库统一管理（不改写配置）
aimux mcp probe <name>          # 连通性探测（stdio initialize 握手 / http POST）
aimux prompts                   # 提示词库：rule（常驻规则，标记块写入 CLAUDE.md / AGENTS.md，
                                # 或 Cursor 的 .cursor/rules/<name>.mdc）与 command（.claude/commands/
                                # <name>.md 斜杠命令），面板「提示词」页逐端部署/编辑
aimux create-plugin [id]        # 生成插件（无 id 进入交互向导；--bundle 零代码打包库内技能/提示词；
                                # --from gh:o/r 从模板仓创建；--template blank|hook|command|page）
aimux create-skill / create-prompt <name>  # 技能 / 提示词骨架
aimux export [--file out.json]  # 导出档案：安装记录 + 技能/提示词/MCP 库 + 仓库列表
aimux import-profile <file> [--apply]   # 换机恢复：库与仓库总是恢复；--apply 重放注册表中
                                # 存在的插件安装（接管项属原机器，不迁移）
aimux profile save <name>       # 保存当前状态为命名档案（存 ~/.aimux/profiles/，可拷给团队）
aimux profile apply <name>      # 一键装机：恢复库与仓库 + 重放插件安装（面板设置页同能）
aimux doctor                    # 校验各插件的安装是否完好
aimux logs [--tail n] [--level error]  # 运行日志（hook 每次触发的心跳 + 包装器/引擎/安装器错误与告警，面板「日志」页同览）
aimux acp-bridge -- <agent命令…>       # ACP 桥：由 ACP 客户端启动的 stdio 中间人（见下节）
aimux acp-setup --client zed --agent "gemini --acp" [--name n] [--remove]
                                # 把桥注册进 Zed agent_servers（写前备份）
```

**检测、接管、移除本机其他插件**（非本客户端管理的）：

```bash
aimux detect                    # 扫描 Claude settings hooks、孤立 shim、Claude 插件目录、各端 skill
aimux adopt fh_1a2b3c4d5e       # 接管第三方 Claude hook：记录现状为 effects（不写文件），
                                # 此后可用 enable/disable/uninstall 精确管理；升级会明确拒绝（无来源）
aimux remove fh_1a2b3c4d5e      # 移除可安全移除项（写备份后再动；不可安全移除的只报告）
```

原理：插件安装时只提交**声明式 effects**（hook 条目 / shim / 指引文本），客户端应用并记入 `$AIMUX_HOME/client/installed.json`；卸载即按记录精确回退。凡 settings 里出现但不在记录中的 hook 命令，即为第三方项。

## 宿主接入：三级降级（模型无关 / 宿主无关）

| 级别 | 宿主能力 | 接入方式 |
|---|---|---|
| 1 | 生命周期 hook（Claude Code） | 写入 `settings.json`：`PostToolUse`（token-saver——Bash 输出压缩 + Read 重复读拦截）、`UserPromptSubmit`/`SessionStart(compact)`（model-switch——Claude Code 没有切换事件，hook 从 transcript 识别模型变更，卡片随下一条输入注入）、`UserPromptSubmit`（prompt-polish——提示词发送前注入澄清提醒）、`SessionStart`/`SessionEnd`（session-log）、`Stop`/`SessionStart`（memory-sync——会话结束自动回收私有记忆，会话开始提醒漂移）。写入前自动备份 |
| 2 | 仅输出端 hook/过滤 | `aimux run token-saver hook:generic-post`：stdin 原始输出 → stdout 压缩输出 |
| 3 | 无 hook | PATH shim（`$AIMUX_HOME/shims/`，**安装时自动写入用户 PATH**，重启终端/客户端即生效，卸载自动还原）、单命令包装 `aimux wrap -- <cmd>`、或 HTTP 代理 `aimux proxy --upstream <url>`（压缩 Anthropic `tool_result` / OpenAI `tool` 消息，SSE 透传） |

Z Code 例外：其 CLI 派生自 Claude Code、支持本地插件——装到 Z Code 时会注册原生插件 `aimux@inline`（`~/.zcode/cli/config.json` 的 `plugins.dirs`），插件面板可见。Z Code 的 PostToolUse hook 不能改写工具输出，因此 token-saver 默认由插件技能引导 Agent 使用 `aimux wrap`；**token-saver 的「Z Code 全自动」默认关**（PreToolUse hook 会在命令到达 shell 前改道，属行为改写，需显式开启：`aimux install token-saver --host zcode --set zcodeAuto=true`）。**记录/提醒类插件（session-log / model-switch / memory-sync / prompt-polish）的「Z Code 全自动」默认开**——它们是这些端上唯一可靠的功能路径（SessionStart 记录/注入卡片/漂移提醒/UserPromptSubmit 澄清提醒），关闭需显式 `--set zcodeAuto=false`。

Cursor 类似：其 hook 层兼容 Claude Code（已在二进制中核实）。「**Cursor 全自动**」按侵入性分默认：model-switch 的 cursorAuto **默认开**（SessionStart 注入状态卡片 + 模型变更提醒，是它在 Cursor 上唯一可靠路径）；prompt-polish 的 cursorAuto **默认开**（其 UserPromptSubmit 只支持拦截、不能注入上下文——已在二进制核实——故由 SessionStart 注入一次会话级澄清约定）；token-saver 的 cursorAuto **默认关**（PreToolUse hook 改写 Shell 命令，需显式 `--set cursorAuto=true`，不开则维持 shim + 技能引导基线）。hook 写入 `~/.cursor/hooks.json`（项目级为 `<项目>/.cursor/hooks.json`，需工作区信任）。

AtlasBuddy 同为 L1：hook 层兼容 Claude Code（已在官方文档核实）——PreToolUse 可放行/拒绝/改写输入、PostToolUse 可改写输出、SessionStart/SessionEnd/Stop 全事件可挂。aimux 按**每插件一文件**写入 `~/.atlas/hooks/aimux-<插件>.json`（项目级 `<项目>/.atlas/hooks/`，需端内信任项目），卸载整文件移除。两个限制：UserPromptSubmit 只能拦截不能注入（放行时 stdout 被丢弃）、SessionStart stdout 被忽略——prompt-polish / flow-runner / model-switch 走技能引导（`~/.atlas/skills/`，默认扫描）；token-saver 的 atlasAuto **默认关**（`--set atlasAuto=true` 后 PreToolUse 自动改道重命令，matcher 写 `Bash` 自动映射到其终端工具）；session-log 注册 SessionStart+SessionEnd 全自动；memory-sync 注册 Stop hook 每轮结束自动回收。

宿主能力自动检测（`src/client/hosts/detect.js`），新增宿主只需在能力表登记。**生效时机按端各异**（Claude Code 审核后即时/旧版需新会话、Z Code 需完全重启一次、Cursor 新对话即可、AtlasBuddy 新会话、Kimi 重启 CLI、shim 新开终端）——安装对话框与安装结果面板都会直接显示所选端的生效条件；此后插件的一切行为更新全端即时生效（每次触发都重新执行 aimux）。

## ACP 桥：协议层接入（覆盖所有会讲 ACP 的 agent）

ACP（Agent Client Protocol，Zed/JetBrains 牵头的开放标准）是编辑器 ⇄ agent 的 stdio JSON-RPC 协议。aimux 把桥做成一个**虚拟宿主 `acp`**：`aimux acp-bridge -- <agent命令>` 作为 stdio 中间人代理 client ⇄ agent 流量，默认全透传，只把装到 acp 宿主的插件中间件串成链（桥启动时读取安装记录——装/卸/启停插件后桥下次启动即生效，不落任何宿主文件）。中间件点位：onPrompt（可改写提示词）、onPermission（可拦权限）、onSessionNew / onResponse / onUpdate（只读事件流）、onExit（桥退出收尾）。

- **覆盖面**：agent 预设目录逐条核实（命令照官方文档/README/npm，页面标注来源）——Gemini CLI（`gemini --acp`）、Kimi CLI（`kimi acp`）、OpenCode（`opencode acp`）原生讲 ACP，Claude Code 经 `claude-agent-acp` 适配器、Codex 经社区 `codex-acp`；Qwen Code 的 ACP 是 HTTP+SSE（`qwen serve`）非 stdio，桥包不住暂不列入。过去「无 hook 只能技能引导」的弱端由此获得逐条注入能力；
- **接入**：面板「ACP 桥」页**一键接入**——选客户端 + agent 预设 + 勾选插件一次提交：登记（写入客户端 agent_servers，写前备份）与装中间件（只登记安装记录）合并完成；也可逐步来：逐客户端登记/更新/移除（Zed 已核实；JetBrains `~/.jetbrains/acp.json`，kimi-cli README 示例格式、未经实机核实；条目新鲜度自动检测），插件照常 `aimux install prompt-polish --host acp`。CLI 等价：`aimux acp-setup --client zed|jetbrains --agent "gemini --acp"`，`--remove` 精确移除；
- **诚实边界**：客户端登记仍是每端一次（acp-setup 就是干这个的）；agent 终端内直开的会话不经过桥；模型实际消费的上下文在 agent 进程内部，**token-saver 的输出压缩仍走原有 hook/shim/proxy 路径**，ACP 不替代。

## 插件一：token-saver（输出压缩）

按**内容类型**而非命令名路由：JSON 去 null+minify、日志连续重复行折叠、测试输出只留失败与汇总、diff 留变更块并折叠 lockfile、通用文本去 ANSI/压空白；超过 `maxChars`（默认 6000）做头尾保留 + 错误行提取。

- **安全透传**：改写/包装命令的模式（shim、PreToolUse 自动改道）下，交互式命令、管道/重定向/串联符/heredoc/命令替换一律不动；Claude Code 的 PostToolUse 只压缩**已执行完**的命令输出文本，管道命令的输出照常压缩（rg/grep 搜索结果按内容识别仍原样透传）；`SKIP_COMPRESS=1` 显式跳过。
- **重复读拦截**（Claude Code）：PostToolUse 同时挂 Read——同一会话内对同一文件同一窗口的重复读取，经内容哈希比对未变则替换为一句「未变化，见上文」；文件一旦被修改，哈希不同自动放行，绝不拦截真实的新读取。可用 `plugins.token-saver.readDedup=false` 关闭。
- **失败回退**：无法识别或压缩异常 → 返回原始输出；完整原文存 `$AIMUX_HOME/cache/token-saver/`（面板可检索）。
- **规则可扩展**：`plugins.token-saver.customRules`（keepLinesMatching / dropLinesMatching / replace），见 `examples/custom-rules.json`。
- **内存有界**：L3 wrapper 捕获上限 `maxCaptureMB`（默认 32，每流），超出只保留尾部参与压缩并在记录中标记 `inputCapped` —— 构建类大输出不会撑爆 wrapper 进程。

```bash
aimux compress --cmd "npm test" < out.log      # 引擎独立使用：stdin → stdout
aimux wrap -- npm test                          # 包装执行
aimux stats [--period today|week|month|all] [--json]
aimux run token-saver read <缓存文件> [--offset N --limit N]   # 截断输出的分页取回（限缓存目录）
```

## 插件二：model-switch（切换状态传递）

- **切换前**（`aimux switch pre`；Claude Code 由 UserPromptSubmit hook 识别到变更后自动补做）：决策级压缩 transcript——保留最近若干轮、当前任务（首个 user turn）、最新结论、未完成待办；旧的超长工具输出折叠为一行摘要。比完整对话摘要更轻。
- **切换后**（`aimux switch post`；Claude Code 自动注入）：注入工作状态卡片（任务/已完成/待处理/注意事项），数行、几十 token，新模型低成本对齐。
- **Z Code 自动补建**：Z Code 没有切换前 hook——SessionStart 检测到模型变更且还没有卡片时，自动从上一会话的 rollout 日志（`~/.zcode/cli/rollout/model-io-<会话>.jsonl`，其最后一条请求携带完整对话）补建状态卡片并注入；找不到则只注入变更提醒并记日志。
- **宿主绕过切换**：切换后首次请求前检查上下文大小，超阈值插入提醒，引导优先引用已有结论。
- 不绑定任何 tokenizer / 提示格式，纯通用文本处理。

## 插件三：session-log（会话记录）

一个项目可能在多个终端软件上开发（Claude Code、Cursor…），各端各记各的。session-log 把各宿主的会话事件统一收录到本机一条时间线：

- **Claude Code**：注册 SessionStart + SessionEnd 两个 hook，开始/结束全自动（含 resume/clear/compact 来源与 clear/logout/exit 原因）；
- **AtlasBuddy**：同样注册 SessionStart + SessionEnd（`~/.atlas/hooks/aimux-session-log.json`，payload 为 camelCase，处理器已兼容），开始/结束全自动；
- **Z Code**：注册本地插件 aimux@inline（插件面板可见）；勾选「Z Code 全自动」后 SessionStart hook 自动记录新会话（无结束事件，显示「进行中」）；
- **Cursor**：注册 SessionStart hook（Cursor 暂无可靠的会话结束事件，其会话显示为「进行中」）；
- **其余宿主**：Kimi 由技能引导（aimux-session-log，会话开始/结束各执行一条命令）；其他宿主手动执行同一对命令（默认按 项目+日期 自动配对，可用 `--session` 区分并行会话）；
- **ACP 桥**：装到 acp 宿主后，经桥驱动的 ACP 会话自动记录开始（session/new 响应关联 cwd）与结束（桥退出即收尾，reason=bridge-exit）——协议事件流天然完整，无需 hook；
- **归并口径**：按 宿主+sessionId 归组，同一 id 的多次 start/end 配成时段（resume 恢复 = 同一会话多一个段），时长只计已配对段；项目以工作目录为身份，重名目录自动带父目录消歧；
- 数据仅存本机，面板 `/p/session-log` 默认展示当天（可切本周/本月/全部），支持宿主/项目过滤、每日会话数图表与按天分组的明细列表；点击会话行展开详情（起止/触发/结束原因 + 段时间线，ID 与目录一键复制），可就地加载最近若干条对话（气泡视图）——Claude Code 读宿主自己的 transcript 文件；Z Code 的 hook 快照会随临时目录清理消失，自动改从 rollout 日志（`~/.zcode/cli/rollout/`）重建，插件只读不写。
- **Token 消耗面板**（同页）：扫描 Claude Code transcript 里的逐条 usage，按输入/缓存创建/缓存读取/输出拆分，给出缓存命中率、按天走势与消耗最高的会话——优化优先级先看数据（cache_read 价格约为标准 input 的 1/10，命中率越高越省）。仅 Claude Code 的本地记录带 usage，其他宿主不在此统计。

## 插件四：memory-sync（记忆同步）

同一项目在多个终端开发时，各端的记忆（CLAUDE.md / Cursor rules / AGENTS.md / 宿主私有记忆库）会逐渐分叉。memory-sync 用「单一事实源 + 逐端渲染」解决：

- **事实源**：`<项目>/.aimux/memory.md`（随项目走、可进 git），面板 `/p/memory-sync` 可直接编辑（源码 / 按主题分节两种模式，保存前自动备份）；
- **deploy**：渲染进各端每会话必加载的文件——CLAUDE.md（Claude Code）、AGENTS.md（Z Code / Kimi / Codex / OpenCode / AtlasBuddy 等认该标准的端；已在 Z Code 运行时核实其项目级指令文件就是 AGENTS.md，不读 CLAUDE.md）、GEMINI.md（Gemini CLI）、Trae 的 `.trae/rules/project_rules.md`、Cursor 的 `.cursor/rules/aimux-memory.mdc`；内容内联进上下文，各端读到的记忆字节级一致。**索引模式**：记忆超过约 4000 字符时，各端自动改为部署主题目录（标题 + 一行摘要 + 字符数）加指向 `.aimux/memory.md` 的取文指引，Agent 按需读取单个主题，不再每会话背全文（渐进披露；无 `##` 主题分节的记忆不索引、原样部署）；
- **写转向**：部署块末尾的指令告诉 Agent「只改 .aimux/memory.md」，不往宿主私有记忆位置写；
- **回收（harvest）**：宿主私有记忆库（Claude 自动记忆目录、Z Code 的 `~/.zcode/cli/memories/projects/<项目>-<哈希>/memory`）作为暂存区，一键并回事实源——新主题自动追加，同主题不同内容保留双方放进「待整理（冲突）」；回收只读私有库，从不改写；**回收端内既有内容（adopt）**：项目在各端文件里已有的手写内容（aimux 块之外）标「含既有内容」，一键按端并成独立主题进事实源，随后该文件重写为纯渲染（写前自动备份）——既有项目的记忆由此迁入；
- **Claude Code 全自动**：注册 Stop + SessionStart hooks——会话结束自动回收私有记忆并补齐已部署端（不会自动扩张到未部署端），会话开始把漂移/待回收注入上下文提醒；AtlasBuddy 注册 Stop hook 每轮结束自动回收（其 SessionStart 不能注入上下文，漂移提醒在面板看）；Z Code 可选「Z Code 全自动」合并 SessionStart 提醒；
- **漂移检测**：某端内容与最新渲染不一致即标「待部署」，逐端或一键同步；写入前自动备份，CLI：`aimux run memory-sync deploy|read|status|undeploy|harvest|adopt`；
- 其余宿主无需 hook（说明文字），deploy/harvest 走面板或 CLI。

## 插件五：prompt-polish（提示词澄清）

跟 AI 对话用大白话是常态——「把页面搞好看点」「优化一下这个」。澄清式润色不改写原文（UserPromptSubmit 在 Claude Code 与 Z Code 都只支持追加上下文/拦截，不支持替换提示词），而是注入一条简短提醒让模型自澄清：先复述理解（目标/约束/验收标准），有歧义先反问（≤3 个）再动手；**意图明确时模型被明确要求直接执行并忽略提醒**（条件式自取消，不会每条都机械复述）。零 LLM 调用、零延迟、零额外成本。

- **Claude Code**：UserPromptSubmit hook 逐条评估注入；
- **Z Code**：勾选「Z Code 全自动」（默认开）后共享插件合并 UserPromptSubmit hook，逐条评估注入；不勾选则插件技能引导；
- **Cursor**：其 UserPromptSubmit（beforeSubmitPrompt）只消费 `continue:false`——能拦截不能注入（已在二进制核实），故由 SessionStart hook 注入一次**会话级澄清约定**（cursorAuto 默认开）+ 用户级技能强化；
- **Kimi / AtlasBuddy**：两者的提示词 hook 均只能拦截不能注入（AtlasBuddy 的 SessionStart stdout 也被忽略，官方文档明确），走技能引导（aimux-prompt-polish，纯行为约定）；其余宿主给出说明（可借 memory-sync 把澄清约定写进 AGENTS.md）；
- **ACP 桥**：装到 acp 宿主后，任何经桥驱动的 ACP agent 的提示词在转发前按同一套评估逻辑追加澄清提醒块（原文不动，跳过原因同样全记录，host 记作 `acp:<agent名>`）；
- **跳过即记录**：空提示、绕过前缀（`*`/`/`/`#`/`!`）、过短（<16 字符）、已结构化（代码块/标题/分点/目标约束验收成套）自动跳过，原因全记录——面板的「跳过原因」表直接回答「这条为什么没有提醒」；`aimux run prompt-polish check <提示词>` 可试判任意一条；
- 面板 `/p/prompt-polish`：评估总量/注入/跳过/注入率、跳过原因构成、按宿主对比、最近 100 条评估明细（提示词只保留前 60 字符，仅存本机）。

## 插件六：permission-gate（权限门禁）

把「哪些操作要逐次问人」做成协议层统一规则（做在 ACP 中间件层而非某端 UI）：agent 经 ACP 桥发起的每一次 `session/request_permission`，先经本插件判定——命中规则即**代答**回 agent（客户端弹窗根本不出现），无命中转人工（客户端照常弹窗）。跨所有经桥 agent（Gemini / Kimi / Claude Code 适配器 / Codex / OpenCode）统一生效；仅 acp 宿主有点位，装到其它宿主只得说明（各端权限体系由端自管，如 Claude Code 的 permissions 配置）。

- **规则**：按工具 kind（read/edit/delete/execute…）与命令/标题/路径的小写子串模式匹配；判定顺序即优先级：denyPatterns → autoDenyKinds → Plan 模式 → allowPatterns → autoAllowKinds → 转人工；命中规则但 agent 没给对应选项时降级转人工（宁可问人，不可错答）；ACP v1/v2 两种请求形态归一处理，代答响应按各自 schema 塑形（v1 带判别字段、v2 不带，均已核实）；
- **默认零打扰**：出厂零规则、全部转人工，行为与裸桥一致；规则逐条加（`plugins.permission-gate.*`），`aimux run permission-gate check [--kind execute] <命令>` 可试判任意一条会怎么落；
- **Plan 模式**：一键拒掉所有 edit/delete/move/execute（只读与思考不受影响）——逼 agent 先出计划再动手；模式写 state 文件、桥每请求热读，面板或 `aimux run permission-gate mode plan` 切换即生效，不用重启桥；
- 每次判定（含转人工与理由）写 records.jsonl，面板 `/p/permission-gate`：放行/拒绝/转人工构成、按 kind/agent/理由分布、运行模式一键切换、生效规则速览、最近 100 条判定明细（请求内容只保留前缀，仅存本机）。

## 插件七：flow-runner（流程机）

把「先做什么、再做什么」做成项目级状态机，做在 aimux 引擎层：**引擎是机制（内核），流程模板是数据**。`aimux run flow-runner start [模板] <需求一句话>` 启动后，该项目每条提示词自动注入当前步骤面包屑——第一轮给完整指引（含建议技能与本步契约 spec），后续轮次一行短版（`[workflow-state:*]` 同款「每轮提醒身处哪步」）；完成一步执行 `aimux run flow-runner next` 推进，带验证门的步骤自动运行项目测试命令，exit≠0 即 fail-closed 停在该步（修复后再推进；`--force --note "理由"` 人工放行留痕）；越过末步生成报告写入 `<项目>/.aimux/flow/`。

- **模板即数据**：内置 `standard-dev`（拷问澄清→需求文档→详细设计→TDD 实现→测试用例→验证与评审）、`standard-dev-arch`（standard-dev 同链、需求文档后多一步架构设计——架构是可选支线，要走这条现成模板）与 `bugfix`（复现→定位→修复→验证，定位按诊断六阶段）；面板 `/p/flow-runner`「流程模板」卡**可视化新建/编辑/删除**模板（编辑内置保存为同名覆盖，删除覆盖即恢复内置），也可直接写 `$AIMUX_HOME/flows/<id>.json`——每步 `{id, title, guide, skill?, spec?, specFile?, gate?}`：**skill 触发对应 spec**——步骤选了技能，进入该步时自动把技能目录里的 `SPEC.md` 作为契约完整注入（inline spec > specFile 文件 > 技能 SPEC.md 三级来源；插件随带 `aimux-flow-grill/require/architecture/design/code/qa/verify/diagnosing/embedded/ops/data` 十一个技能即此用法——随带契约覆盖：grill 拷问纪律与 CONTEXT.md/ADR 格式模板、用户故事/用例/P0-P3/评审清单/Gap 协议/系统分级（A/A+/S/SS）与运维能力清单、架构设计（技术选型/服务划分/部署拓扑/容量分级，可选支线）、详细设计 12 节与深模块词汇/依赖分类/设计两遍/前后端协作确认/API·数据模型·缓存专项判据/UX 规范、TDD red-green slice 与 seam 纪律/三大反模式/Mock 边界/四平台编码速查（速查是摘要，四平台规范**全文原样随技能存放**在 code 技能 `platforms/` 子目录，动手前读全文）、五类用例与追溯矩阵/联调与上线检查、Standards+Spec 双轴评审、诊断六阶段与分层定位链、嵌入式/运维/数仓三类支线角色契约（不进内置链，自定义模板可挂）；产物路径约定 `documents/requirements-analyst|detailed-design|test-cases/`、`CONTEXT.md`、`docs/adr/`），技能库同名技能可覆盖随带版；`gate.command` 下拉选（无门/auto 自动探测/npm test/vitest/pytest/自定义），`auto` 探测 package.json scripts.test，探测不到按跳过处理（门拦的是真实失败不是困住没测试的项目）；契约文件可在编辑器里直接**上传**（存 `$AIMUX_HOME/flows/specs/`）；
- **面包屑双点位**：Claude Code UserPromptSubmit hook 与 ACP 桥 onPrompt 共用同一套构造逻辑（Z Code 经共享插件合并 hook；Cursor/Kimi/AtlasBuddy 无注入点位，走 aimux-flow-runner 技能引导：主动 `current` 看步骤、完成 `next` 推进、不跳门）；无进行中流程零打扰零记录，斜杠命令不打扰；
- **同一项目同时一条流程**：重复 start 拒绝；`back` 回退、`abort` 中止、`status` 速览、`current` 看本步完整指引、`report` 重出报告、`list` 列模板；
- 每个流转事件（启动/推进/回退/门拦截/强制放行/完成/中止）写 records.jsonl——自动出现在「工作日志」时间线（「流程」类型可过滤）；面板 `/p/flow-runner`：各项目当前流程（进度段 + 推进/强制/回退/中止按钮，强制放行面板端强制填理由）、启动新流程、模板清单、历史流程与最近事件。

## 数据面板

`aimux dashboard` 在 **127.0.0.1** 启动单页管理端（`/` 直接托管随包发布的 Vue 3 构建产物 `ui/dist`，无外部 CDN 资源），数据不出本机。**已安装插件与 hook 完全独立于管理端运行**——关闭面板或桌面窗口后，宿主内插件照常工作；面板只负责安装、配置与查看数据：

- 「总览」：各类资产数量磁贴（插件/技能/MCP/提示词/接管项/仓库）+ 需要关注事项（可更新、禁用中、未管理项、24 小时日志错误/告警、安装体检缺失效果一键修复、npm 新版提示）；
- 「工作日志」：跨插件项目时间线——session-log 的会话、model-switch 的切换存档/状态卡片、prompt-polish 的澄清注入、permission-gate 的权限判定、flow-runner 的流程流转（启动/推进/门拦截/放行/完成/中止）按项目+天汇聚成一页「这个项目今天发生了什么」（项目是唯一组织身份；全部由 hook/协议自动落账，无需手写）；按周期/项目/事件类型过滤，磁贴汇总会话时长、节省 token、澄清注入与权限判定；
- 「插件市场」：本地插件卡片（安装对话框含**改动预览**、**用户级/项目级作用域**、按宿主过滤的**插件安装选项**；宿主可多选，逐宿主干跑预览、逐台报告结果；默认不注册 PATH）、仓库市场（添加/刷新/获取/更新）、导入与创建（本地路径 / ZIP / 文件夹导入、代码插件实时预览向导、零代码声明式打包向导）、表单/源码双模式编辑、归档回滚与用户插件删除；
- 「已安装」：安装记录与启停/升级/精确卸载；带数据页的插件可从卡片或插件库一键进入 `/plugin/<id>` 统一外壳（内嵌 `/p/<id>`，亦可新窗口打开）；
- 「接入矩阵」：插件 × 宿主总览——每个插件在每个端上怎么生效（自动 hook / 原生插件 / shim / 技能引导 / 仅说明）+ 安装状态，未装端按默认选项干跑预览，点单元格直接装到该端；
- 「ACP 桥」：协议中间件接入面的独立页面——一键接入（登记客户端 + 装中间件合并提交）、中间件链（带 acp 中间件的插件逐条列出，可在此接入/启停/移出桥）、Zed / JetBrains 登记检测与一键复制的 acp-setup 命令、诚实边界说明；
- 「Skills / MCP / 提示词」：各库逐端部署矩阵，支持用户级与项目级作用域；Skills 支持新建骨架（实时预览）、Git / 本地目录 / ZIP 导入、表单/源码双模式编辑，以及项目技能（`<proj>/.aimux/skills` 真身 ⇄ 各端项目目录）；MCP 支持连通性探测；
- 「宿主接入」：宿主检测结果与第三方项（接管/收录/移除）；「运行日志」：按级别过滤的运行日志；「设置与档案」：主题、客户端自更新、插件自动更新白名单、档案导出/导入与命名档案（默认均不改 PATH）；
- `/p/token-saver`：累计节省概览（今日/本周/本月/全部）、按来源/宿主/项目构成（项目显示消歧短标签，悬停看全路径）、每日趋势、最近 50 条明细（含完整输出缓存链接）；
- `/p/model-switch`：切换事件与各项目最新状态卡片（项目消歧短标签，悬停看全路径）；
- `/p/session-log`：跨终端会话时间线（默认今日，可切周期；宿主/项目过滤，项目按工作目录消歧；每日会话数、明细表点击行展开详情含最近对话；进行中会话实时可见）；
- `/p/memory-sync`：项目记忆在线编辑（源码/分节）与各端同步状态（已同步/待部署/未部署，逐端同步或移除），一键回收宿主私有记忆库；
- `/p/prompt-polish`：提示词澄清统计（评估/注入/跳过/注入率、跳过原因构成、按宿主对比）与最近评估明细（注入行显示实际注入的提醒原文，页首展示当前生效的提醒文案）；
- `/p/permission-gate`：权限门禁——放行/拒绝/转人工构成、按 kind/agent/理由分布、运行模式（常规/Plan）一键切换、生效规则速览与最近 100 条判定明细；
- `/p/flow-runner`：流程机——各项目当前流程（进度段 + 推进/强制/回退/中止，强制放行强制填理由留痕）、启动新流程（项目 + 模板 + 一句话需求）、模板清单（内置/自定义来源）、历史流程与最近流转事件。

统计口径区分**实测**（宿主 usage 字段）与**估算**（字符推算），界面与 CLI 均标注。`--no-dashboard` 关闭，首次 `aimux install` 会询问是否启用。

**威胁模型**：面板只绑定 127.0.0.1、不加载任何外部资源，数据不出本机。所有 `POST /api/*` 写操作要求自定义请求头 `x-aimux-request`——跨站页面无法在不触发 CORS 预检的情况下发出这种请求，浏览器跨站伪造（CSRF）因此被挡下；但**本机进程不受限制**——任何本地进程都能访问 loopback 端口，这与本地开发工具（dev server、Docker daemon 等）的通行惯例一致。请勿用端口转发/反向代理把面板暴露到局域网或公网。

### 管理端前端开发（`ui/`）

管理端使用 Vue 3 + TypeScript + Vite 构建，运行时零第三方依赖（`vue` / `vue-router` / `pinia` 全部打包进 `ui/dist`）：

```bash
npm --prefix ui ci     # 首次安装前端开发依赖
npm run build          # 类型检查（vue-tsc）并构建到 ui/dist（npm pack 前会自动执行）
npm run dev:server     # 单独调试前端时，先在终端 A 启动本地后端（127.0.0.1:4783）
npm run dev:ui         # 再在终端 B 启动 Vite 开发服务器（:5173，/api 与 /p 代理到 4783）
npm test               # 后端 node:test + 前端 Vitest 单元测试
```

> `npm run dev:ui` 只启动前端；若终端出现 `ECONNREFUSED 127.0.0.1:4783`，说明后端未启动，运行 `npm run dev:server` 即可（页面会收到 503 中文提示而非白屏）。使用 `dev-desktop.cmd` 则会自动先起后端再编译 Rust。

从源码运行 `aimux dashboard` 前请先执行 `npm run build`；npm 安装包已包含构建好的 `ui/dist`，无需 Node 前端工具链。

页面统一复用 `ui/src/components/` 下的基础组件：`AppDialog`（写操作期间传 `:busy="true"` 阻止 Esc / 遮罩误关，内置焦点圈定与滚动锁定）、`AppToastHost` + `useToast()`（全局成功/失败提示，悬停暂停自动消失）、`PageHeader`、`AppTable`、`AppAlert`、`AppEmptyState`。窄屏下侧栏导航折叠为横向滚动条，弹窗与通知自动切换为底部抽屉样式。

## 配置

加载顺序：内置默认 → `$AIMUX_HOME/config.json` → `<项目>/.aimux/config.json` → 环境变量 → CLI 参数。插件配置放在 `plugins.<插件id>` 节（见 `examples/default-config.json`）。

```bash
aimux config    # 查看生效配置
```

环境变量：`AIMUX_HOME`、`SKIP_COMPRESS=1`、`AIMUX_NO_DASHBOARD=1`。

## 扩展：自定义插件 / skill

插件规范已就绪（见 `docs/plugin-sdk.md`）：**零代码路径**——plugin.json 直接声明 skills / prompts / hooks / instructions（声明式插件，面板「零代码打包」向导或 `aimux create-plugin --bundle` 产出，技能库/提示词库行上一键「打包」）；**代码路径**——一个 `plugin.json` + 一个 ESM 入口模块，安装时只提交声明式 effects（hook 条目 / shim / 指引文本），由 effects 注册表统一应用与回退；第三方插件也可注册自定义 effect 类型。起步方式：`aimux create-plugin`（交互向导）、面板「新建骨架 / 零代码打包」、`aimux import <dir>` 导入现成目录；导入后即出现在插件市场，可被安装/卸载/启停，并可向面板贡献页面与 API。skill 与提示词同理（`aimux create-skill / create-prompt`，面板内可直接编辑内容）。

## 目录结构

```
bin/aimux.js                  CLI 入口
src/client/                  客户端核心
  cli.js                     命令分发（管理命令 + 插件命令快捷方式）
  registry.js                插件注册表（内置 + $AIMUX_HOME/plugins 发现、校验）
  installer.js               effects 应用/回退、installed.json、启停、doctor
  effects.js                 effect 类型注册表（apply/remove/present/describe，可扩展）
  repos.js                   公用插件仓库（index.json / git / 本地目录，sha256 校验）
  mcp.js                     MCP server 统一库与逐端部署（claude-code / cursor）
  prompts.js                 提示词库（rule 标记块 / command 文件）与逐端部署
  scaffold.js                插件/技能/提示词骨架生成 + 技能在线编辑存取
  profile.js                 档案导出/导入（迁移与备份）
  foreign.js                 第三方插件/hook 检测、接管与移除
  hosts/                     宿主能力检测、Claude Code settings 适配、Cursor hooks、shim
  acp/                       ACP 桥（bridge 中间人 / middleware 装配链 / setup 客户端登记）
  store.js  config.js        记录层（JSONL+轮转+缓存+状态）、配置管线
  dashboard/                 本地面板服务器（托管 ui/dist 静态资源 + JSON 读模型 + 插件页面/API）
  lib/tokens.js              模型无关 token 估算
ui/                          Vue 3 + TypeScript + Vite 管理端前端（dist 随包发布，/ 直接托管）
src-tauri/                   Tauri 2 原生桌面壳（托盘、单实例、Node sidecar 生命周期与偏好存储）
scripts/                     桌面端资源暂存与零依赖品牌图标生成脚本
plugins/
  token-saver/               插件一（压缩引擎、三级接入、节省面板页）
  model-switch/              插件二（切换生命周期、状态卡片、记录页）
  session-log/               插件三（跨终端会话收录、会话面板页）
  memory-sync/               插件四（项目记忆统一体、逐端渲染、面板编辑）
  prompt-polish/             插件五（提示词澄清评估、分端接入、统计面板页）
  permission-gate/           插件六（协议层权限门禁：规则判定/Plan 模式/代答，判定面板页）
  flow-runner/               插件七（任务级流程引擎：模板即数据/面包屑注入/验证门 fail-closed/报告，流程面板页）
docs/plugin-sdk.md           插件开发规范
docs/desktop.md              原生桌面端（Tauri 2）开发与打包指南
examples/                    配置模板与自定义规则示例
```
