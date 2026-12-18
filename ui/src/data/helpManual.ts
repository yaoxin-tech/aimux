export type HelpBlock =
  | { type: 'p'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'code'; code: string }
  | { type: 'table'; headers?: string[]; rows: string[][] }
  | { type: 'callout'; tone?: 'info' | 'warning' | 'success'; title?: string; text: string };

export interface HelpGroup {
  heading?: string;
  blocks: HelpBlock[];
}

export interface HelpSection {
  id: string;
  title: string;
  summary: string;
  icon: string;
  keywords: string[];
  groups: HelpGroup[];
}

/**
 * In-app help manual. Inline markup in text/rows supports `code` and **bold**
 * and is rendered as plain Vue nodes (never v-html).
 */
export const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'start',
    title: '启动方式',
    summary: '桌面客户端、Web 面板与命令行共用同一份本地数据',
    icon: 'rocket',
    keywords: ['启动', '安装', 'npm', 'desktop', 'dashboard', '端口', 'qidong'],
    groups: [
      {
        heading: '安装',
        blocks: [
          { type: 'code', code: 'npm install -g aimux          # 之后可直接用 aimux 命令\n# 或者在仓库目录里直接用 node bin/aimux.js ...' },
        ],
      },
      {
        heading: '三种界面',
        blocks: [
          {
            type: 'table',
            headers: ['形态', '命令（全局安装后）', '源码目录直接运行', '说明'],
            rows: [
              ['桌面客户端', '`aimux desktop`', '`node bin/aimux.js desktop`', '应用窗口（Edge/Chrome app 模式，独立任务栏图标），关窗即退出'],
              ['Web 面板', '`aimux dashboard [--port 4783] [--no-open]`', '`node bin/aimux.js dashboard`', '浏览器访问 127.0.0.1，常驻后台，Ctrl+C 停止；端口占用时自动换端口'],
              ['命令行', '`aimux <命令>`', '`node bin/aimux.js <命令>`', '全部管理能力都能在终端完成'],
            ],
          },
          { type: 'p', text: '所有界面操作同一份数据（`~/.aimux`，可用 `AIMUX_HOME` 改变位置），数据不出本机。' },
        ],
      },
    ],
  },
  {
    id: 'levels',
    title: '接入级别与宿主能力',
    summary: 'L1 / L2 / L3 按宿主能力自动降级，界面动词统一口径',
    icon: 'layers',
    keywords: ['接入级别', '动词', 'L1', 'L2', 'L3', 'hook', 'shim', 'PATH', 'Z Code', 'Cursor', 'Kimi', 'AtlasBuddy', 'jieru'],
    groups: [
      {
        heading: '动词约定（界面统一口径）',
        blocks: [
          {
            type: 'table',
            headers: ['动词', '对象', '含义'],
            rows: [
              ['安装 / 卸载', '插件 → 宿主', '把插件的效果（hook、shim、技能、MCP…）写入/移出宿主配置；重装幂等，新版效果集之外的旧效果自动差集清理'],
              ['部署 / 移除', '技能 · MCP · 提示词 · 记忆', '把 aimux 渲染的内容写入/移出项目内各端文件（标记块精确回退，写前自动备份）'],
              ['接管', '第三方项', '宿主里已有的第三方 hook / MCP 登记进安装记录（「已接管」徽标），纳入统一启停/卸载，内容不改动'],
              ['收录', '本机技能', '把宿主目录里检测到的本地技能复制进 aimux 库管理'],
              ['回收', '记忆', '把宿主私有记忆库 / 端文件 aimux 块之外的手写内容并回 `.aimux/memory.md` 事实源（不改动私有库本身）'],
            ],
          },
          { type: 'p', text: '首页环境检测表的「能力核实」列标注了各宿主 hook 能力的核实状态（实测可用 / 已在二进制核实 / 未核实）；未核实的路径一律以技能引导兜底。' },
        ],
      },
      {
        heading: '接入级别（按宿主能力自动降级）',
        blocks: [
          {
            type: 'table',
            headers: ['级别', '宿主能力', '接入方式', '例子'],
            rows: [
              ['L1', '生命周期 hooks', '写入宿主 settings / hook 文件（自动备份、可精确卸载）', 'Claude Code、AtlasBuddy'],
              ['L2', '仅输出端 hook / 过滤', '`hook:generic-post` 文本过滤器', '—'],
              ['L3', '无 hook', 'PATH shim（`aimux shims env` 会话级启用）/ `wrap` 包装 / HTTP 代理', 'Cursor、Trae、Qoder、Z Code、Kimi 等'],
            ],
          },
          { type: 'p', text: 'IDE 类客户端（Trae、Qoder…）没有 hook 机制，装到这些宿主时 aimux 会写入**惰性 shim 脚本**（`~/.aimux/shims`）——**绝不自动改你的 PATH**。想启用输出压缩：在那个终端里执行 `aimux shims env` 给出的命令（仅当前会话生效）；历史版本若写入过全局注册，用 `aimux shims off` 清理。生效后其中运行的 npm/git/pytest 等命令输出即自动压缩并计入统计。' },
          { type: 'p', text: '内置对话框的聊天流量不经 PATH：客户端若支持自定义 API 地址，运行 `aimux proxy --upstream <官方API地址>` 并把客户端 API 地址指向代理端口即可接入。DeepSeek 没有官方编程客户端，一般经 claude-code-router 等桥接使用，走代理模式即可。' },
        ],
      },
      {
        heading: 'Z Code（原生本地插件）',
        blocks: [
          { type: 'p', text: 'Z Code 的 CLI 派生自 Claude Code，支持本地插件。装到 Z Code 时 aimux 会注册一个**原生本地插件**（`aimux@inline`，写入 `~/.zcode/cli/config.json` 的 `plugins.dirs`），重启后可在 Z Code 插件面板看到。' },
          { type: 'p', text: 'Z Code 的 PostToolUse hook 只能追加上下文、不能改写工具输出，所以默认由插件技能引导 Agent 对冗长命令走 `aimux wrap` 压缩；**安装时勾选「Z Code 全自动」**则注册 PreToolUse hook，把 npm/git/mvn 等重命令在到达 shell 前自动改道压缩，Agent 无需配合（model-switch 勾选后由 SessionStart hook 自动注入工作状态卡片、模型变更自动提醒）。' },
        ],
      },
      {
        heading: 'Cursor / Kimi',
        blocks: [
          { type: 'p', text: 'Kimi 的 hook 只有拦截（deny）能力，只能走技能引导（注册 `config.toml` 的 `extra_skill_dirs`）。Cursor 的 PostToolUse 同样不能改写输出，但其 PreToolUse 兼容 Claude Code、可改写命令本身（已在二进制中核实）——安装 token-saver 到 Cursor 时勾选**「Cursor 全自动」**即往 `~/.cursor/hooks.json` 注册 hook，把 npm/git/mvn 等重命令自动改道压缩（model-switch 勾选后由 SessionStart hook 自动注入工作状态卡片、模型变更自动提醒）；不勾选则装入用户级技能 `~/.cursor/skills/aimux-token-saver` 走技能引导。' },
          { type: 'p', text: 'Cursor 的 UserPromptSubmit（beforeSubmitPrompt）只支持拦截（`continue:false`）、不支持注入上下文（已在二进制核实），所以 prompt-polish 在 Cursor 上改走 SessionStart 会话级约定。' },
        ],
      },
      {
        heading: 'AtlasBuddy',
        blocks: [
          { type: 'p', text: 'hook 层兼容 Claude Code（已在官方文档核实）——PreToolUse 可放行/拒绝/改写输入，PostToolUse 可改写工具输出，SessionStart/SessionEnd/Stop 全事件可挂。aimux 按**每插件一文件**写入 `~/.atlas/hooks/aimux-<插件>.json`（项目级则 `<项目>/.atlas/hooks/`，需在该端内信任项目），卸载即整文件移除，不碰同目录其他 hook。' },
          { type: 'p', text: '两个限制：UserPromptSubmit 只能拦截不能注入（放行时 stdout 被丢弃）、SessionStart stdout 被忽略——所以 prompt-polish / flow-runner / model-switch 在这端走技能引导（`~/.atlas/skills/`，该端默认扫描），token-saver 勾选**「AtlasBuddy 全自动」**后经 PreToolUse 自动改道重命令，session-log 注册 SessionStart+SessionEnd 全自动记录，memory-sync 注册 Stop hook 每轮结束自动回收。' },
        ],
      },
    ],
  },
  {
    id: 'plugins',
    title: '内置插件',
    summary: '7 个内置插件与客户端 Lockstep 同版本，安装后独立运行',
    icon: 'plugins',
    keywords: ['内置插件', 'token-saver', 'model-switch', 'session-log', 'memory-sync', 'prompt-polish', 'permission-gate', 'flow-runner'],
    groups: [
      {
        heading: 'token-saver（输出压缩）',
        blocks: [
          {
            type: 'list',
            items: [
              '按内容类型路由：JSON 去 null+minify、日志重复行折叠、测试只留失败、diff 留变更块、文本去 ANSI',
              'rg/grep 等搜索结果（path:line:content 形态）识别为 search 类型，**原样透传不删减**——搜索命中本身就是高密度信息',
              '超过阈值（默认 6000 字符）头尾保留 + 错误行提取；完整原文存本地缓存并附取回句柄：`aimux run token-saver read <缓存文件> --offset 0 --limit 4000` 分页取回，面板明细里也可回看',
              '重复读拦截（Claude Code）：同一会话重复读取同一文件且内容哈希未变 → 替换为一句「未变化，见上文」；文件被修改后哈希不同自动放行。`plugins.token-saver.readDedup=false` 可关',
              '交互式命令 / 管道 / 重定向 / heredoc 一律透传不改写；`SKIP_COMPRESS=1` 显式跳过',
            ],
          },
        ],
      },
      {
        heading: 'model-switch（切换状态传递）',
        blocks: [
          {
            type: 'list',
            items: [
              '切换前：决策级压缩（当前任务、最新结论、未完成待办；旧长输出折叠为一行）',
              '切换后：注入数行工作状态卡片，新模型低成本对齐，无需重新探索',
              'Z Code 自动补建：SessionStart 检测到模型变更且没有卡片时，自动从上一会话的 rollout 日志补建并注入',
              '宿主绕过切换时：检查上下文大小，超阈值插入提醒',
            ],
          },
        ],
      },
      {
        heading: 'session-log（会话记录）',
        blocks: [
          {
            type: 'list',
            items: [
              '统一收录本机各终端 AI 会话：Claude Code 与 AtlasBuddy 注册 SessionStart + SessionEnd 全自动；Z Code 注册本地插件 aimux@inline（勾选「Z Code 全自动」后 SessionStart 自动记录）；Cursor 注册 SessionStart（Z Code / Cursor 暂无可靠结束事件，会话显示「进行中」）',
              '面板默认展示「今日」，可切本周/本月/全部；同一项目跨终端开发一页总览：开始/结束/时长/触发方式；resume 恢复自动并为同一会话的多个段（时长只累计成对段）',
              '项目按工作目录区分：重名目录自动带父目录消歧，筛选与统计不会把同名项目混在一起',
              'Token 消耗面板（同页）：扫描 Claude Code transcript 的逐条 usage，按输入/缓存创建/缓存读取/输出拆分，给出缓存命中率、按天走势与消耗最高的会话（仅 Claude Code 的本地记录带 usage）',
              '点击会话行展开详情：起止/时长/触发/结束原因 + 段时间线（每段起止与时长，resume 一段一行，进行中的段绿点标记），会话 ID 与目录一键复制；有 transcript 路径时可就地加载最近若干条对话（气泡视图）——正文留在宿主自己的 transcript 文件里，session-log 只记元数据',
              '无 hook 的宿主：Kimi 由技能引导（aimux-session-log，会话开始/结束各一条命令）；其余可手动 `aimux run session-log start|end`（同项目同一天自动配对计时长）',
              'ACP 桥：装到 acp 宿主后，经桥驱动的 ACP 会话自动记录开始（session/new 响应关联 cwd）与结束（桥退出即收尾，reason=bridge-exit）——协议事件流天然完整，无需 hook',
            ],
          },
        ],
      },
      {
        heading: 'memory-sync（记忆同步）',
        blocks: [
          {
            type: 'list',
            items: [
              '项目记忆唯一事实源 `<项目>/.aimux/memory.md`，面板「记忆同步」页在线编辑（源码 / 按主题分节两种模式，保存自动备份）',
              '「保存并同步」渲染进各端必加载文件：CLAUDE.md（Claude Code）、AGENTS.md（Z Code / Kimi / Codex / OpenCode / AtlasBuddy 等——Z Code 项目级指令文件是 AGENTS.md，不读 CLAUDE.md）、GEMINI.md、Trae 的 .trae/rules/project_rules.md 标记块、Cursor 的 .cursor/rules/aimux-memory.mdc——各端上下文里的记忆字节级一致；超过约 4000 字符自动切**索引模式**：各端只带主题目录（标题+摘要+字符数）与取文指引，Agent 按需读取单个主题',
              '部署块末尾的转向指令引导 Agent 只写事实源；某端内容与最新渲染不一致即标「待部署」，可逐端同步或移除（写前自动备份）',
              '「回收私有记忆」把宿主私有记忆库（Claude / Z Code 的自动记忆目录）的条目并回事实源：新主题自动追加，同主题不同内容保留双方放进「待整理（冲突）」；回收只读私有库，从不改写',
              '「回收端内既有内容」：端文件（CLAUDE.md / AGENTS.md…）里 aimux 块之外的手写内容标「含既有内容」，一键按端并成独立主题进事实源，随后该文件重写为纯渲染（写前自动备份）——既有项目的记忆由此迁入 aimux',
              'Claude Code 全自动：Stop hook 会话结束自动回收并补齐已部署端（不扩张到未部署端），SessionStart hook 把漂移/待回收注入上下文提醒；AtlasBuddy 注册 Stop hook 每轮结束自动回收（其 SessionStart 不能注入，提醒在面板看）；Z Code 可选「Z Code 全自动」合并 SessionStart 提醒',
              'CLI：`aimux run memory-sync deploy|read|status|undeploy|harvest|adopt [--project <dir>] [--host <h>]`',
            ],
          },
        ],
      },
      {
        heading: 'prompt-polish（提示词澄清）',
        blocks: [
          {
            type: 'list',
            items: [
              '澄清式润色：大白话需求发送前注入「先复述理解（目标/约束/验收标准）、歧义先反问（≤3 个）」提醒；**不改写原文**（UserPromptSubmit 只支持追加上下文/拦截）、零 LLM 调用零延迟；意图明确时模型被要求直接执行并忽略提醒',
              'Claude Code：UserPromptSubmit hook 逐条评估注入；Z Code：勾选「Z Code 全自动」（默认开）合并同一 hook；Cursor 的提示词 hook 只能拦截不能注入（已在二进制核实）→ SessionStart 注入一次会话级澄清约定（「Cursor 全自动」默认开）+ 技能强化；Kimi / AtlasBuddy 技能引导（两者的提示词 hook 均只能拦截不能注入）',
              '自动跳过：空提示、绕过前缀（`*` `/` `#` `!`）、过短（<16 字符）、已结构化（代码块/分点/目标约束验收成套）——跳过原因全部记录，面板「跳过原因」表可查',
              '试判任意提示词：`aimux run prompt-polish check <提示词…>`；面板页首展示当前生效的提醒文案，最近评估的注入行显示实际注入的原文；配置：`plugins.prompt-polish.minChars / maxQuestions / bypassPrefixes / enabled`',
              'ACP 桥：装到 acp 宿主后，经桥驱动的任意 ACP agent 的提示词在转发前按同一套评估逻辑追加澄清提醒块（原文不动；host 记作 `acp:<agent名>`，跳过原因同样全记录）',
            ],
          },
        ],
      },
      {
        heading: 'permission-gate（权限门禁，仅 ACP 桥）',
        blocks: [
          {
            type: 'list',
            items: [
              '协议层统一权限判定：agent 经 ACP 桥的每次 `session/request_permission` 先经本插件——命中规则即**代答**回 agent（客户端弹窗不出现），无命中转人工（客户端照常弹窗）。跨所有经桥 agent 统一生效；装到其它宿主只得说明（各端权限体系由端自管）',
              '规则：按工具 kind（read/edit/delete/execute…）与命令/标题/路径的小写子串匹配，判定顺序即优先级：denyPatterns → autoDenyKinds → Plan 模式 → allowPatterns → autoAllowKinds → 转人工；命中规则但 agent 没给对应选项时降级转人工（宁可问人，不可错答）；ACP v1/v2 两种形态归一处理，代答响应按各自 schema 塑形',
              '**默认零打扰**：出厂零规则、全部转人工，行为与裸桥一致；规则经 `plugins.permission-gate.*` 配置逐条加，`aimux run permission-gate check` 先试判再定规则',
              '**Plan 模式**：一键拒掉所有 edit/delete/move/execute（只读与思考不受影响）——逼 agent 先出计划再动手；模式写 state 文件、桥每请求热读，面板按钮或 `aimux run permission-gate mode plan` 切换即生效，不用重启桥',
              '每次判定（含转人工与理由）全量记录；面板 `/p/permission-gate`：放行/拒绝/转人工构成、按 kind/agent/理由分布、模式切换、生效规则速览、最近 100 条判定明细（请求内容只保留前缀，仅存本机）',
            ],
          },
        ],
      },
      {
        heading: 'flow-runner（流程机）',
        blocks: [
          {
            type: 'list',
            items: [
              '任务级流程引擎（引擎是机制、模板是数据）：`aimux run flow-runner start [模板] <需求>` 启动后，该项目每条提示词自动注入当前步骤面包屑（首轮完整指引+契约，后续一行短版）；`next` 推进、`back` 回退、`abort` 中止、`current` 看本步、`status` 速览、`report` 出报告、`list` 列模板',
              '模板：内置 `standard-dev`（拷问澄清→需求文档→详细设计→TDD 实现→测试用例→验证评审）、`standard-dev-arch`（同链多一步架构设计，可选支线的现成模板）与 `bugfix`（复现→定位→修复→验证，定位按诊断六阶段）；面板「流程模板」卡可视化新建/编辑/删除（编辑内置 = 同名覆盖，删覆盖即恢复），或手写 `$AIMUX_HOME/flows/<id>.json`；每步 = 指引 + 建议技能 + 契约 spec + 验证门：**skill 触发对应 spec**（选了技能自动注入其 SPEC.md，inline 正文/上传文件可覆盖），插件随带 aimux-flow-grill/require/architecture/design/code/qa/verify/diagnosing/embedded/ops/data 十一技能；验证门下拉选（无门/auto/npm test/vitest/pytest/自定义），`auto` 自动探测项目测试命令；契约文件编辑器里直接上传',
              '验证门 fail-closed：带门步骤推进时自动跑测试，exit≠0 停在该步修复后再推进；`--force --note "理由"` 人工放行留痕；完成时报告写入文档根目录 `.aimux/flow/`',
              '会话触发与节奏：Z Code / Claude Code 里提及 `$aimux-flow-runner <需求>` 即自动启动（首个裸词可指定模板 id，如 `$aimux-flow-runner bugfix 修复…`；$aimux-flow-diagnosing→bugfix、$aimux-flow-architecture→standard-dev-arch）；默认逐步确认——每步完成先汇报等确认再 next；推进节奏按模板/按步骤可配（面板「流程模板」编辑器：模板级勾选 + 步骤级下拉覆盖），全局兜底 `plugins.flow-runner.autoAdvance`；产出文档写到启动时宿主打开的目录（文档根目录），不散进单个工程仓库',
              '点位：Claude Code UserPromptSubmit hook、Z Code 共享插件 hook 与 ACP 桥 onPrompt 共用同一套面包屑/触发逻辑（Cursor/Kimi/AtlasBuddy 走 aimux-flow-runner 技能引导）；无进行中流程零打扰，流转事件自动进「工作日志」；面板 `/p/flow-runner` 可视化推进',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'commands',
    title: '命令行参考',
    summary: '插件、仓库、MCP、提示词、档案与插件运行时的完整命令',
    icon: 'prompts',
    keywords: ['命令行', 'CLI', 'install', 'uninstall', 'upgrade', 'import', 'mcp', 'repo', 'profile', 'mingling'],
    groups: [
      {
        heading: '插件管理',
        blocks: [
          {
            type: 'table',
            headers: ['命令', '作用'],
            rows: [
              ['`aimux list`', '注册表、已安装插件、第三方项摘要'],
              ['`aimux install <id> [--host h] [--level 1|2|3] [--scope user|project]`', '安装插件（同一插件可装到多个客户端，逐条记录）；`--all` 装全部内置插件；host/level 默认自动检测；L3 只写**惰性 shim 脚本**——**绝不自动改你的 PATH**，想在某终端启用输出压缩执行 `aimux shims env`（仅当前会话生效）'],
              ['`aimux uninstall <id> [--host h] [--scope user|project]`', '按安装记录精确回退宿主改动（多客户端逐条卸载）'],
              ['`aimux enable / disable <id> [--host h] [--scope user|project]`', '启停插件（保留安装记录）'],
              ['`aimux upgrade <id> [--host h] [--scope s]`', '升级：用当前插件代码重放安装效果（幂等覆盖，清掉新版本不再有的效果）。本地导入的插件先 `aimux import` 覆盖为新版本；内置插件随 aimux 仓库更新。安装记录与注册表版本不一致时，面板「已安装」页会出现「有新版」徽标和升级按钮'],
              ['`aimux import <dir|file.zip>`', '从本地目录或 ZIP 包导入插件：校验 plugin.json 后复制到 `~/.aimux/plugins/` 统一管理；同 id 再次导入即升级；dir 本身无 plugin.json 时**批量导入其直接子目录中的所有插件**。面板「插件市场」页「选择插件目录 / 选择 ZIP 包」同样支持'],
              ['`aimux remove-plugin <id> [--yes]`', '删除已导入的插件（内置插件不可删；仍安装到宿主时拒绝，需先卸载）'],
              ['`aimux doctor [id]`', '校验插件安装是否完好'],
              ['`aimux logs [--tail n] [--level error]`', '运行日志（安装/卸载/启停/升级等管理操作、插件命令执行记录、错误与告警，AIMUX_HOME/logs 按天保存 7 天）；面板「日志」页签可筛选查看。高频路径（hook 触发、wrap 包装）不写入以免刷屏，它们的业务数据在各插件自己的页面'],
              ['`aimux skills`', '技能库概览。面板「Skills」页（CC Switch 风格）：发现（插件/内置自带技能）收录、ZIP/Git 导入、导入本机已有 skill、编辑 SKILL.md；库内技能逐端安装到 Claude / Cursor / Kimi / Z Code / AtlasBuddy'],
              ['`aimux skills import <dir|gh:o/r|git-url>`', '收录技能到库（SKILL.md 直装，skills.sh 风格：浅克隆后根目录有 SKILL.md 收单个，否则收全部一级技能目录）；`import-zip <file>` 从 zip 收录'],
            ],
          },
        ],
      },
      {
        heading: '公用仓库',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux repo add <url>`', '添加公用插件仓库：http(s) index.json / git 仓库 / 本地目录（本地目录可直接当局域网或离线仓库）'],
              ['`aimux repo list / refresh [url]`', '查看仓库与可下载插件 / 刷新索引'],
              ['`aimux repo install <id>`', '从仓库下载插件（sha256 强校验，不符即拒）→ 入库 → 按正常流程安装'],
              ['`aimux repo update <id>`', '从来源仓库就地更新已安装插件（面板「插件市场」页有「更新」徽标）'],
            ],
          },
        ],
      },
      {
        heading: 'MCP server 库',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux mcp list`', '统一库（AIMUX_HOME/mcp）+ 各端部署状态 + 宿主里未管理项'],
              ['`aimux mcp add <name> --cmd "npx -y x"`', '添加 stdio server；`--url http://…` 添加 http server'],
              ['`aimux mcp deploy <name> --host claude-code|cursor [--scope user|project]`', '部署到宿主 MCP 配置（~/.claude.json、项目 .mcp.json、~/.cursor/mcp.json 等）；同名不同内容拒绝覆盖；`undeploy` 精确回退（内容被手改过则拒绝，防止误删他人改动）'],
              ['`aimux mcp adopt <name> --host h`', '把宿主里已有的 server 收进库统一管理（不改写配置，只登记）'],
              ['`aimux mcp probe <name>`', '连通性探测：stdio 发 initialize 握手 / http POST'],
            ],
          },
          { type: 'p', text: '只有 Claude Code 与 Cursor 的 MCP 配置格式经过核实，aimux 只写这两端；Z Code / Kimi / Trae 的 MCP 面板仅做清单展示（只读不写）。面板表单旁的「填入示例」下拉是三个官方 server 的一键填表：context7（拉取库文档，stdio/需 Node）、fetch（网页抓取，stdio/需 uvx）、deepwiki（GitHub 仓库问答，http 远程）。' },
        ],
      },
      {
        heading: '提示词库',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux prompts`', '提示词库概览（AIMUX_HOME/prompts）'],
              ['`aimux prompts add <name> --kind rule --file x.md`', '添加提示词；`--kind command` 生成斜杠命令'],
              ['`aimux prompts deploy <name> --host h [--scope s]`', 'rule：以标记块写入 CLAUDE.md（Claude 用户/项目）/ AGENTS.md（Kimi/通用项目），Cursor 项目生成 .cursor/rules/<name>.mdc；command：生成 .claude/commands/<name>.md。`undeploy` 精确回退'],
            ],
          },
        ],
      },
      {
        heading: '新建与迁移',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux create-plugin [id]`', '无 id 进入 npm init 式交互向导；`--bundle --skills a,b --prompts p` 零代码打包（声明式插件，纯 plugin.json：skills/prompts/hooks/instructions 直写清单，运行时内置解释器执行）；`--from gh:o/r` 从 git 模板仓创建；`--template blank|hook|command|page` 代码骨架（模板内含逐段中文注释）。面板「插件市场」有表单向导与「零代码打包」组装对话框；技能库/提示词库行上「打包」按钮一键转换。契约见 `docs/plugin-sdk.md`'],
              ['`aimux create-skill / create-prompt <name>`', '技能 / 提示词骨架；面板的「新建 Skill」同为表单向导：何时使用 / 步骤 / 注意事项 / 示例一页填完，实时预览 SKILL.md'],
              ['`aimux export [--file out.json]`', '导出档案：插件安装记录 + 技能/提示词/MCP 库 + 仓库列表（换机/备份）'],
              ['`aimux import-profile <file> [--apply]`', '恢复档案：库与仓库总是恢复；`--apply` 额外重放注册表中存在的插件安装。接管项属于原机器，不迁移'],
              ['`aimux profile save|list|apply|delete`', '命名档案（装机）：save 把当前状态快照到 AIMUX_HOME/profiles/<name>.json；apply 一键装机（恢复库与仓库 + 重放插件安装）。面板「档案迁移」页同能'],
            ],
          },
        ],
      },
      {
        heading: '第三方插件',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux detect`', '扫描本机非本客户端管理的 hook / shim / 插件目录 / 各宿主 skill（Claude、Cursor、Kimi、Z Code、AtlasBuddy）'],
              ['`aimux adopt <foreignId>`', '接管第三方 Claude hook：把现状记录为 effects（不写文件），此后 enable/disable/uninstall 精确管理；升级会明确拒绝（没有来源）。面板「环境检测」页有「接管」按钮'],
              ['`aimux remove <foreignId> [--yes]`', '移除可安全移除的第三方项（先自动备份）'],
            ],
          },
        ],
      },
      {
        heading: '插件运行时（快捷方式，等价于 `aimux run <插件> <命令>`）',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux compress [--cmd "<命令>"]`', 'token-saver：stdin → 压缩 → stdout，引擎独立使用'],
              ['`aimux wrap -- <cmd...>`', 'token-saver：包装执行命令并压缩其输出'],
              ['`aimux proxy --upstream <url> [--port n]`', 'token-saver：HTTP 代理模式（压缩请求体中的工具结果）'],
              ['`aimux stats [--period today|week|month|all] [--json]`', 'token-saver：终端查看节省统计'],
              ['`aimux switch pre [--transcript 文件]`', 'model-switch：切换前决策级压缩并存档'],
              ['`aimux switch post`', 'model-switch：打印当前项目的工作状态卡片'],
              ['`aimux run prompt-polish check <提示词…>`', 'prompt-polish：试判一条提示词（注入提醒还是跳过、原因）'],
              ['`aimux run permission-gate check [--kind <k>] <命令…>`', 'permission-gate：试判一次权限请求（自动放行/拒绝还是转人工、命中哪条规则）'],
              ['`aimux run permission-gate mode [off|plan]`', 'permission-gate：查看/切换运行模式（写 state 文件，桥内下一请求即生效）'],
              ['`aimux run permission-gate status`', 'permission-gate：模式 + 生效规则 + 累计判定速览'],
              ['`aimux run flow-runner start [模板] <需求…>`', 'flow-runner：启动流程（默认 standard-dev 六步；启动后该项目每条提示词自动携带当前步骤面包屑）'],
              ['`aimux run flow-runner next [--force --note 理由]`', 'flow-runner：推进一步（带门步骤自动跑测试，失败停步；--force 人工放行留痕）'],
              ['`aimux run flow-runner current / status / back / abort / report / list`', 'flow-runner：看本步指引 / 状态速览 / 回退 / 中止 / 出报告 / 列模板'],
            ],
          },
        ],
      },
      {
        heading: '其它',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux config`', '打印当前生效配置'],
              ['`aimux run <pluginId> <command>`', '插件命令的标准入口（hook/shim 调用的就是这种形式）'],
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'acp',
    title: 'ACP 桥（协议层接入）',
    summary: '在编辑器与 agent 之间串接插件中间件，桥进程独立运行',
    icon: 'acp',
    keywords: ['ACP', 'Zed', 'JetBrains', 'Gemini', 'OpenCode', '中间件', 'onPrompt', 'onPermission', '桥'],
    groups: [
      {
        blocks: [
          { type: 'p', text: 'ACP（Agent Client Protocol，Zed/JetBrains 牵头的开放标准）让编辑器 ⇄ agent 在 stdio 上讲 ndjson JSON-RPC。`aimux acp-bridge -- <agent命令…>` 是这条链上的中间人：默认全透传，只把装到虚拟宿主 `acp` 的插件中间件串成链（桥启动时读取安装记录——装/卸/启停插件后桥下次启动即生效，不落任何宿主文件）。' },
          { type: 'p', text: 'agent 支持口径（逐条核实，面板「ACP 桥」页有预设一键登记）：Gemini CLI（`gemini --acp`）、Kimi CLI（`kimi acp`）、OpenCode（`opencode acp`）原生讲 ACP；Claude Code 经 `claude-agent-acp` 适配器、Codex 经社区 `codex-acp`；Qwen Code 的 ACP 是 HTTP+SSE（`qwen serve`）非 stdio，桥包不住暂不支持；Z Code 未见 ACP 支持（走 aimux 原生插件，更深）。过去「无 hook 只能技能引导」的弱端由此获得逐条注入能力。' },
        ],
      },
      {
        heading: '中间件点位',
        blocks: [
          {
            type: 'table',
            headers: ['中间件点位', '能力', '谁在用'],
            rows: [
              ['onPrompt（可改写）', 'session/prompt 转发给 agent 前改写提示词', 'prompt-polish 追加澄清提醒块（原文不动）'],
              ['onPermission（可改写 / 代答）', 'session/request_permission 转发给客户端前判定；返回 {respond} 时直接代答回 agent，客户端弹窗不出现', 'permission-gate 按规则自动放行/拒绝，无命中转人工；Plan 模式拒写拒执行'],
              ['onSessionNew / onResponse / onUpdate / onExit（只读）', '会话事件流全量经过', 'session-log 自动记录开始/结束（桥退出收尾）'],
            ],
          },
        ],
      },
      {
        heading: '常用命令与面板能力',
        blocks: [
          {
            type: 'table',
            rows: [
              ['`aimux install prompt-polish --host acp`', '把插件中间件装进桥（装到 acp 宿主 = 只登记安装记录，不动任何文件）'],
              ['`aimux acp-setup --client zed|jetbrains --agent "gemini --acp"`', '把桥注册进客户端的 agent_servers（Zed 已核实；JetBrains 为 `~/.jetbrains/acp.json`，格式同 Zed、未经实机核实；写前备份，`--remove` 精确移除）'],
              ['`aimux acp-bridge -- <agent命令…>`', '桥本体，一般由 ACP 客户端按登记自动启动，无需手动跑'],
              ['面板「ACP 桥」页', '图形化管理：**一键接入**（选客户端 + agent 预设 + 勾选插件一次提交，登记与装中间件合并完成）；中间件链的接入/启停/移出；逐客户端登记的安装/更新/移除（自动检测条目新鲜度——aimux 或 node 路径变更后标「可更新」，一键按当前路径重写）'],
            ],
          },
          { type: 'callout', tone: 'info', title: '边界', text: '客户端登记仍是每端一次（acp-setup 干的正是这一次）；agent 终端内直开的会话不经过桥；模型实际消费的上下文在 agent 进程内部——token-saver 的输出压缩仍走 hook / shim / proxy，ACP 管「会话与提示词」，不管「模型上下文压缩」。' },
        ],
      },
    ],
  },
  {
    id: 'config',
    title: '配置与环境变量',
    summary: '加载顺序、用户配置文件与自动更新源配置',
    icon: 'settings',
    keywords: ['配置', '环境变量', 'AIMUX_HOME', 'SKIP_COMPRESS', 'config.json', '更新源', 'peizhi'],
    groups: [
      {
        blocks: [
          { type: 'p', text: '加载顺序（后者覆盖前者）：内置默认 → `~/.aimux/config.json` → 项目 `.aimux/config.json` → 环境变量 → CLI 参数。插件配置放在 `plugins.<插件id>` 节。' },
          {
            type: 'table',
            headers: ['环境变量', '作用'],
            rows: [
              ['`AIMUX_HOME`', '数据目录（默认 `~/.aimux`）'],
              ['`SKIP_COMPRESS=1`', 'token-saver 全局透传'],
              ['`AIMUX_NO_DASHBOARD=1`', '禁用面板'],
              ['`AIMUX_MAX_CHARS`', '覆盖截断阈值'],
            ],
          },
          { type: 'callout', tone: 'info', title: '桌面端自动更新源', text: '桌面客户端的 MSI 自动更新默认关闭，需在 `~/.aimux/config.json` 的 `updates` 段显式配置可信更新源（如 `updates.desktopFeedUrl` 指向内网或自有静态托管的 `latest.json` 与安装包目录）后才会检查。未配置时「更新与维护」页仅展示当前版本，不会访问外部服务。' },
        ],
      },
    ],
  },
  {
    id: 'safety',
    title: '安全与回退',
    summary: '仅监听本机回环、写前自动备份、卸载精确回退',
    icon: 'shield',
    keywords: ['安全', '回退', '备份', '127.0.0.1', 'anquan'],
    groups: [
      {
        blocks: [
          {
            type: 'list',
            items: [
              '面板只监听 127.0.0.1，不加载任何外部资源，数据不出本机',
              '写入宿主 settings 前自动备份（`*.aimux-bak-*`）；卸载按安装记录精确回退',
              '压缩失败一律回退原始输出；拿不准的命令一律透传',
              '统计口径区分「实测」（宿主 usage）与「估算」（字符推算），界面均标注',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'faq',
    title: '常见问题（FAQ）',
    summary: '生效时机、故障排查、shim 与彻底卸载',
    icon: 'help',
    keywords: ['FAQ', '常见问题', '没效果', '重启', 'doctor', '卸载', 'faq'],
    groups: [
      {
        blocks: [
          { type: 'p', text: '**装了但没效果？** 先 `aimux doctor`；L1 宿主确认 settings 里有对应 hook 条目（新会话生效）；L3 安装后**重启客户端/终端**让新 PATH 生效。面板首页每条安装记录下都有「接入说明」可展开查看。' },
          { type: 'p', text: '**怀疑出错了？** 看面板「日志」页签或 `aimux logs`：每次 hook 触发都有心跳记录，未改道/未注入/未记录时也会写明原因（「触发」页签——「宿主到底调没调 aimux、调了为什么没数据」看这里）；包装器拒绝递归、spawn 失败、捕获超限、引擎异常、安装/升级效果失败等错误与告警也会记录（按天滚动保存 7 天）。' },
          { type: 'p', text: '**装完要重启吗？（生效时机）** 只有「宿主认识 aimux」这一步受宿主限制：Z Code 需完全重启一次（启动时读插件注册）；Claude Code 较新版会提示审核后即时生效，旧版需新会话；Cursor 新对话即可；AtlasBuddy 新会话（或客户端内 /hooks 重载）；Kimi 重启 CLI；shim 只需新开一次终端。**此后插件的一切行为更新（代码、规则、启停）全端即时生效**——每次触发都重新执行 aimux，无需再重启任何客户端。安装对话框选择宿主时会直接显示该端的生效条件。' },
          { type: 'p', text: '**shim 命令报 "real ... not found on PATH"？** shim 目录在 PATH 最前，wrapper 会跳过 shim 目录去解析真实二进制；找不到时**拒绝运行以免无限自递归**（旧版本会直接 fork 爆炸）。把真实程序（如 maven 的 bin 目录）加入 PATH 即可；不需要的 shim 可直接删 `~/.aimux/shims/` 里的同名文件。' },
          { type: 'p', text: '**面板没有数据？** 只有流量真正经过压缩引擎才会产生记录：L1 在 Claude Code 里跑几条命令即可；L3 重启终端后跑一次构建/测试。内置聊天流量需走 proxy 才会被统计。' },
          { type: 'p', text: '**面板端口被占用？** 自动换空闲端口，看启动日志里的实际地址；或 `--port` 指定。' },
          { type: 'p', text: '**如何彻底卸载？** 面板或 CLI 卸载各插件 → 退出面板 → 删除 `~/.aimux` 与全局 npm 包即可，无其它残留。' },
          { type: 'p', text: '**自定义插件？** 三步：①「插件市场 → ＋ 新建骨架」打开表单向导——选模板（hook 可调事件/matcher/超时/Cursor 同步注册，command 可定命令名与默认配置），名称与配置一页填完，下方实时预览将要写入的 main.js / plugin.json（CLI 等价：`aimux create-plugin <id> --template hook`）；② 之后点「我的 → 编辑」还是同一个表单——现有配置会被解析回表单字段，改字段即重新生成（检测到手写改动会提示切「源码」标签直接改 main.js，两种保存都先自动备份）；③ 点「安装」——对话框里有「改动预览」，写入哪些文件一目了然；宿主可一次勾选多个（逐台顺序安装、逐条报告结果）。完整教程见仓库 `docs/plugin-sdk.md`；也可以 `aimux import <dir>` 导入现成插件。' },
        ],
      },
    ],
  },
];
