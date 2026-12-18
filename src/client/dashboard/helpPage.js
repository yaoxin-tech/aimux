/** Help manual page — /help. Static, self-contained. */

export function renderHelpPage() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>帮助手册 · aimux</title>
<style>
:root {
  --page: #f9f9f7; --surface-1: #fcfcfb;
  --text-primary: #0b0b0b; --text-secondary: #52514e; --text-muted: #898781;
  --gridline: #e1e0d9; --border: rgba(11,11,11,0.10); --series-1: #2a78d6;
}
@media (prefers-color-scheme: dark) {
  :root {
    --page: #0d0d0d; --surface-1: #1a1a19;
    --text-primary: #f0efec; --text-secondary: #c3c2b7; --text-muted: #898781;
    --gridline: #2c2c2a; --border: rgba(255,255,255,0.10); --series-1: #3987e5;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--text-primary); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
.root { max-width: 900px; margin: 0 auto; padding: 20px 16px 48px; }
h1 { font-size: 20px; margin: 0 0 4px; font-weight: 650; }
.sub { color: var(--text-secondary); font-size: 13px; }
a { color: var(--series-1); text-decoration: none; }
nav { position: sticky; top: 0; background: var(--page); padding: 12px 0; border-bottom: 1px solid var(--gridline); margin-bottom: 16px; font-size: 13px; }
nav a { margin-right: 14px; }
.card { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 16px 20px; margin-bottom: 14px; }
h2 { font-size: 15px; margin: 0 0 10px; font-weight: 650; }
h3 { font-size: 13.5px; margin: 14px 0 6px; }
p, li { font-size: 13px; color: var(--text-secondary); line-height: 1.7; }
ul { padding-left: 20px; margin: 6px 0; }
code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: var(--page); border: 1px solid var(--gridline); border-radius: 4px; padding: 1px 5px; }
pre { font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: var(--page); border: 1px solid var(--gridline); border-radius: 8px; padding: 10px 14px; overflow-x: auto; line-height: 1.6; color: var(--text-primary); }
table { width: 100%; border-collapse: collapse; font-size: 12.5px; margin: 8px 0; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--gridline); vertical-align: top; }
th { color: var(--text-muted); font-weight: 600; white-space: nowrap; }
td code { white-space: nowrap; }
</style>
</head>
<body>
<div class="root">
  <h1>aimux 帮助手册</h1>
  <div class="sub"><a href="/">← 返回客户端首页</a> · AI 编码 Agent 插件与技能管理客户端 · 模型无关 / 宿主无关</div>

  <nav>
    <a href="#start">启动</a><a href="#commands">命令行</a><a href="#plugins">内置插件</a>
    <a href="#levels">接入级别</a><a href="#acp">ACP 桥</a><a href="#config">配置</a><a href="#safety">安全与回退</a><a href="#faq">FAQ</a>
  </nav>

  <div class="card" id="start">
    <h2>启动方式</h2>
    <h3>安装</h3>
    <pre>npm install -g aimux          # 之后可直接用 aimux 命令
# 或者在仓库目录里直接用 node bin/aimux.js ...</pre>
    <h3>三种界面</h3>
    <table>
      <tr><th>形态</th><th>命令（全局安装后）</th><th>源码目录直接运行</th><th>说明</th></tr>
      <tr><td>桌面客户端</td><td><code>aimux desktop</code></td><td><code>node bin/aimux.js desktop</code></td><td>应用窗口（Edge/Chrome app 模式，独立任务栏图标），关窗即退出</td></tr>
      <tr><td>Web 面板</td><td><code>aimux dashboard [--port 4783] [--no-open]</code></td><td><code>node bin/aimux.js dashboard</code></td><td>浏览器访问 127.0.0.1，常驻后台，Ctrl+C 停止；端口占用时自动换端口</td></tr>
      <tr><td>命令行</td><td><code>aimux &lt;命令&gt;</code></td><td><code>node bin/aimux.js &lt;命令&gt;</code></td><td>全部管理能力都能在终端完成（见下）</td></tr>
    </table>
    <p>所有界面操作同一份数据（<code>~/.aimux</code>，可用 <code>AIMUX_HOME</code> 改变位置），数据不出本机。</p>
  </div>

  <div class="card" id="commands">
    <h2>命令行参考</h2>
    <h3>插件管理</h3>
    <table>
      <tr><th>命令</th><th>作用</th></tr>
      <tr><td><code>aimux list</code></td><td>注册表、已安装插件、第三方项摘要</td></tr>
      <tr><td><code>aimux install &lt;id&gt; [--host h] [--level 1|2|3] [--scope user|project]</code></td><td>安装插件（同一插件可装到多个客户端，逐条记录）；<code>--all</code> 装全部内置插件；host/level 默认自动检测；L3 只写<b>惰性 shim 脚本</b>——<b>绝不自动改你的 PATH</b>，想在某终端启用输出压缩执行 <code>aimux shims env</code>（仅当前会话生效）</td></tr>
      <tr><td><code>aimux uninstall &lt;id&gt; [--host h] [--scope user|project]</code></td><td>按安装记录精确回退宿主改动（多客户端逐条卸载）</td></tr>
      <tr><td><code>aimux enable / disable &lt;id&gt; [--host h] [--scope user|project]</code></td><td>启停插件（保留安装记录）</td></tr>
      <tr><td><code>aimux upgrade &lt;id&gt; [--host h] [--scope s]</code></td><td>升级：用当前插件代码重放安装效果（幂等覆盖，清掉新版本不再有的效果）。本地导入的插件先 <code>aimux import</code> 覆盖为新版本；内置插件随 aimux 仓库更新。安装记录与注册表版本不一致时，面板「已安装」页会出现「有新版」徽标和升级按钮</td></tr>
      <tr><td><code>aimux import &lt;dir|file.zip&gt;</code></td><td>从本地目录或 ZIP 包导入插件：校验 plugin.json 后复制到 <code>~/.aimux/plugins/</code> 统一管理；同 id 再次导入即升级；dir 本身无 plugin.json 时<b>批量导入其直接子目录中的所有插件</b>。面板「插件市场」页「选择插件目录 / 选择 ZIP 包」同样支持</td></tr>
      <tr><td><code>aimux remove-plugin &lt;id&gt; [--yes]</code></td><td>删除已导入的插件（内置插件不可删；仍安装到宿主时拒绝，需先卸载）</td></tr>
      <tr><td><code>aimux doctor [id]</code></td><td>校验插件安装是否完好</td></tr>
      <tr><td><code>aimux logs [--tail n] [--level error]</code></td><td>运行日志（安装/卸载/启停/升级等管理操作、插件命令执行记录、错误与告警，AIMUX_HOME/logs 按天保存 7 天）；面板「日志」页签可筛选查看。高频路径（hook 触发、wrap 包装）不写入以免刷屏，它们的业务数据在各插件自己的页面</td></tr>
      <tr><td><code>aimux skills</code></td><td>技能库概览。面板「Skills」页（CC Switch 风格）：发现（插件/内置自带技能）收录、ZIP/Git 导入、导入本机已有 skill、编辑 SKILL.md；库内技能逐端安装到 Claude / Cursor / Kimi / Z Code / AtlasBuddy</td></tr>
      <tr><td><code>aimux skills import &lt;dir|gh:o/r|git-url&gt;</code></td><td>收录技能到库（SKILL.md 直装，skills.sh 风格：浅克隆后根目录有 SKILL.md 收单个，否则收全部一级技能目录）；<code>import-zip &lt;file&gt;</code> 从 zip 收录</td></tr>
    </table>
    <h3>公用仓库</h3>
    <table>
      <tr><td><code>aimux repo add &lt;url&gt;</code></td><td>添加公用插件仓库：http(s) index.json / git 仓库 / 本地目录（本地目录可直接当局域网或离线仓库）</td></tr>
      <tr><td><code>aimux repo list / refresh [url]</code></td><td>查看仓库与可下载插件 / 刷新索引</td></tr>
      <tr><td><code>aimux repo install &lt;id&gt;</code></td><td>从仓库下载插件（sha256 强校验，不符即拒）→ 入库 → 按正常流程安装</td></tr>
      <tr><td><code>aimux repo update &lt;id&gt;</code></td><td>从来源仓库就地更新已安装插件（面板「插件市场」页有「更新」徽标）</td></tr>
    </table>
    <h3>MCP server 库</h3>
    <table>
      <tr><td><code>aimux mcp list</code></td><td>统一库（AIMUX_HOME/mcp）+ 各端部署状态 + 宿主里未管理项</td></tr>
      <tr><td><code>aimux mcp add &lt;name&gt; --cmd "npx -y x"</code></td><td>添加 stdio server；<code>--url http://…</code> 添加 http server</td></tr>
      <tr><td><code>aimux mcp deploy &lt;name&gt; --host claude-code|cursor [--scope user|project]</code></td><td>部署到宿主 MCP 配置（~/.claude.json、项目 .mcp.json、~/.cursor/mcp.json 等）；同名不同内容拒绝覆盖；<code>undeploy</code> 精确回退（内容被手改过则拒绝，防止误删他人改动）</td></tr>
      <tr><td><code>aimux mcp adopt &lt;name&gt; --host h</code></td><td>把宿主里已有的 server 收进库统一管理（不改写配置，只登记）</td></tr>
      <tr><td><code>aimux mcp probe &lt;name&gt;</code></td><td>连通性探测：stdio 发 initialize 握手 / http POST</td></tr>
    </table>
    <p>只有 Claude Code 与 Cursor 的 MCP 配置格式经过核实，aimux 只写这两端；Z Code / Kimi / Trae 的 MCP 面板仅做清单展示（只读不写）。面板表单旁的「填入示例」下拉是三个官方 server 的一键填表：context7（拉取库文档，stdio/需 Node）、fetch（网页抓取，stdio/需 uvx）、deepwiki（GitHub 仓库问答，http 远程）。</p>
    <h3>提示词库</h3>
    <table>
      <tr><td><code>aimux prompts</code></td><td>提示词库概览（AIMUX_HOME/prompts）</td></tr>
      <tr><td><code>aimux prompts add &lt;name&gt; --kind rule --file x.md</code></td><td>添加提示词；<code>--kind command</code> 生成斜杠命令</td></tr>
      <tr><td><code>aimux prompts deploy &lt;name&gt; --host h [--scope s]</code></td><td>rule：以标记块写入 CLAUDE.md（Claude 用户/项目）/ AGENTS.md（Kimi/通用项目），Cursor 项目生成 .cursor/rules/&lt;name&gt;.mdc；command：生成 .claude/commands/&lt;name&gt;.md。<code>undeploy</code> 精确回退</td></tr>
    </table>
    <h3>新建与迁移</h3>
    <table>
      <tr><td><code>aimux create-plugin [id]</code></td><td>无 id 进入 npm init 式交互向导；<code>--bundle --skills a,b --prompts p</code> 零代码打包（声明式插件，纯 plugin.json：skills/prompts/hooks/instructions 直写清单，运行时内置解释器执行）；<code>--from gh:o/r</code> 从 git 模板仓创建；<code>--template blank|hook|command|page</code> 代码骨架（模板内含逐段中文注释）。面板「插件市场」有表单向导（实时预览将要写入的文件）与「零代码打包」组装对话框；技能库/提示词库行上「打包」按钮一键转换。契约见 <code>docs/plugin-sdk.md</code>（含「声明式插件」节）</td></tr>
      <tr><td><code>aimux create-skill / create-prompt &lt;name&gt;</code></td><td>技能 / 提示词骨架；面板的「新建 Skill」同为表单向导：何时使用 / 步骤 / 注意事项 / 示例一页填完，实时预览 SKILL.md</td></tr>
      <tr><td><code>aimux export [--file out.json]</code></td><td>导出档案：插件安装记录 + 技能/提示词/MCP 库 + 仓库列表（换机/备份）</td></tr>
      <tr><td><code>aimux import-profile &lt;file&gt; [--apply]</code></td><td>恢复档案：库与仓库总是恢复；<code>--apply</code> 额外重放注册表中存在的插件安装。接管项属于原机器，不迁移</td></tr>
      <tr><td><code>aimux profile save|list|apply|delete</code></td><td>命名档案（装机）：save 把当前状态快照到 AIMUX_HOME/profiles/&lt;name&gt;.json；apply 一键装机（恢复库与仓库 + 重放插件安装）。面板「设置 → 命名档案」同能</td></tr>
    </table>
    <h3>第三方插件</h3>
    <table>
      <tr><td><code>aimux detect</code></td><td>扫描本机非本客户端管理的 hook / shim / 插件目录 / 各宿主 skill（Claude、Cursor、Kimi、Z Code、AtlasBuddy）</td></tr>
      <tr><td><code>aimux adopt &lt;foreignId&gt;</code></td><td>接管第三方 Claude hook：把现状记录为 effects（不写文件），此后 enable/disable/uninstall 精确管理；升级会明确拒绝（没有来源）。面板「环境检测」页有「接管」按钮</td></tr>
      <tr><td><code>aimux remove &lt;foreignId&gt; [--yes]</code></td><td>移除可安全移除的第三方项（先自动备份）</td></tr>
    </table>
    <h3>插件运行时（快捷方式，等价于 <code>aimux run &lt;插件&gt; &lt;命令&gt;</code>）</h3>
    <table>
      <tr><td><code>aimux compress [--cmd "&lt;命令&gt;"]</code></td><td>token-saver：stdin → 压缩 → stdout，引擎独立使用</td></tr>
      <tr><td><code>aimux wrap -- &lt;cmd...&gt;</code></td><td>token-saver：包装执行命令并压缩其输出</td></tr>
      <tr><td><code>aimux proxy --upstream &lt;url&gt; [--port n]</code></td><td>token-saver：HTTP 代理模式（压缩请求体中的工具结果）</td></tr>
      <tr><td><code>aimux stats [--period today|week|month|all] [--json]</code></td><td>token-saver：终端查看节省统计</td></tr>
      <tr><td><code>aimux switch pre [--transcript 文件]</code></td><td>model-switch：切换前决策级压缩并存档</td></tr>
      <tr><td><code>aimux switch post</code></td><td>model-switch：打印当前项目的工作状态卡片</td></tr>
      <tr><td><code>aimux run prompt-polish check &lt;提示词…&gt;</code></td><td>prompt-polish：试判一条提示词（注入提醒还是跳过、原因）</td></tr>
      <tr><td><code>aimux run permission-gate check [--kind &lt;k&gt;] &lt;命令…&gt;</code></td><td>permission-gate：试判一次权限请求（自动放行/拒绝还是转人工、命中哪条规则）</td></tr>
      <tr><td><code>aimux run permission-gate mode [off|plan]</code></td><td>permission-gate：查看/切换运行模式（写 state 文件，桥内下一请求即生效）</td></tr>
      <tr><td><code>aimux run permission-gate status</code></td><td>permission-gate：模式 + 生效规则 + 累计判定速览</td></tr>
      <tr><td><code>aimux run flow-runner start [模板] &lt;需求…&gt;</code></td><td>flow-runner：启动流程（默认 standard-dev 六步；启动后该项目每条提示词自动携带当前步骤面包屑）</td></tr>
      <tr><td><code>aimux run flow-runner next [--force --note 理由]</code></td><td>flow-runner：推进一步（带门步骤自动跑测试，失败停步；--force 人工放行留痕）</td></tr>
      <tr><td><code>aimux run flow-runner current / status / back / abort / report / list</code></td><td>flow-runner：看本步指引 / 状态速览 / 回退 / 中止 / 出报告 / 列模板</td></tr>
    </table>
    <h3>其它</h3>
    <table>
      <tr><td><code>aimux config</code></td><td>打印当前生效配置</td></tr>
      <tr><td><code>aimux run &lt;pluginId&gt; &lt;command&gt;</code></td><td>插件命令的标准入口（hook/shim 调用的就是这种形式）</td></tr>
    </table>
  </div>

  <div class="card" id="plugins">
    <h2>内置插件</h2>
    <h3>token-saver（输出压缩）</h3>
    <ul>
      <li>按内容类型路由：JSON 去 null+minify、日志重复行折叠、测试只留失败、diff 留变更块、文本去 ANSI</li>
      <li>rg/grep 等搜索结果（path:line:content 形态）识别为 search 类型，<b>原样透传不删减</b>——搜索命中本身就是高密度信息</li>
      <li>超过阈值（默认 6000 字符）头尾保留 + 错误行提取；完整原文存本地缓存并附取回句柄：<code>aimux run token-saver read &lt;缓存文件&gt; --offset 0 --limit 4000</code> 分页取回，面板明细里也可回看</li>
      <li>重复读拦截（Claude Code）：同一会话重复读取同一文件且内容哈希未变 → 替换为一句「未变化，见上文」；文件被修改后哈希不同自动放行。<code>plugins.token-saver.readDedup=false</code> 可关</li>
      <li>交互式命令 / 管道 / 重定向 / heredoc 一律透传不改写；<code>SKIP_COMPRESS=1</code> 显式跳过</li>
    </ul>
    <h3>model-switch（切换状态传递）</h3>
    <ul>
      <li>切换前：决策级压缩（当前任务、最新结论、未完成待办；旧长输出折叠为一行）</li>
      <li>切换后：注入数行工作状态卡片，新模型低成本对齐，无需重新探索</li>
      <li>Z Code 自动补建：SessionStart 检测到模型变更且没有卡片时，自动从上一会话的 rollout 日志补建并注入</li>
      <li>宿主绕过切换时：检查上下文大小，超阈值插入提醒</li>
    </ul>
    <h3>session-log（会话记录）</h3>
    <ul>
      <li>统一收录本机各终端 AI 会话：Claude Code 与 AtlasBuddy 注册 SessionStart + SessionEnd 全自动；Z Code 注册本地插件 aimux@inline（勾选「Z Code 全自动」后 SessionStart 自动记录）；Cursor 注册 SessionStart（Z Code / Cursor 暂无可靠结束事件，会话显示「进行中」）</li>
      <li>面板默认展示「今日」，可切本周/本月/全部；同一项目跨终端开发一页总览：开始/结束/时长/触发方式；resume 恢复自动并为同一会话的多个段（时长只累计成对段）</li>
      <li>项目按工作目录区分：重名目录自动带父目录消歧，筛选与统计不会把同名项目混在一起</li>
      <li>Token 消耗面板（同页）：扫描 Claude Code transcript 的逐条 usage，按输入/缓存创建/缓存读取/输出拆分，给出缓存命中率、按天走势与消耗最高的会话（仅 Claude Code 的本地记录带 usage）</li>
      <li>点击会话行展开详情：起止/时长/触发/结束原因 + 段时间线（每段起止与时长，resume 一段一行，进行中的段绿点标记），会话 ID 与目录一键复制；有 transcript 路径时可就地加载最近若干条对话（气泡视图）——正文留在宿主自己的 transcript 文件里，session-log 只记元数据</li>
      <li>无 hook 的宿主：Kimi 由技能引导（aimux-session-log，会话开始/结束各一条命令）；其余可手动 <code>aimux run session-log start|end</code>（同项目同一天自动配对计时长）</li>
      <li>ACP 桥：装到 acp 宿主后，经桥驱动的 ACP 会话自动记录开始（session/new 响应关联 cwd）与结束（桥退出即收尾，reason=bridge-exit）——协议事件流天然完整，无需 hook</li>
    </ul>
    <h3>memory-sync（记忆同步）</h3>
    <ul>
      <li>项目记忆唯一事实源 <code>&lt;项目&gt;/.aimux/memory.md</code>，面板「记忆同步」页在线编辑（源码 / 按主题分节两种模式，保存自动备份）</li>
      <li>「保存并同步」渲染进各端必加载文件：CLAUDE.md（Claude Code）、AGENTS.md（Z Code / Kimi / Codex / OpenCode / AtlasBuddy 等——Z Code 项目级指令文件是 AGENTS.md，不读 CLAUDE.md）、GEMINI.md、Trae 的 .trae/rules/project_rules.md 标记块、Cursor 的 .cursor/rules/aimux-memory.mdc——各端上下文里的记忆字节级一致；超过约 4000 字符自动切<b>索引模式</b>：各端只带主题目录（标题+摘要+字符数）与取文指引，Agent 按需读取单个主题</li>
      <li>部署块末尾的转向指令引导 Agent 只写事实源；某端内容与最新渲染不一致即标「待部署」，可逐端同步或移除（写前自动备份）</li>
      <li>「回收私有记忆」把宿主私有记忆库（Claude / Z Code 的自动记忆目录）的条目并回事实源：新主题自动追加，同主题不同内容保留双方放进「待整理（冲突）」；回收只读私有库，从不改写</li>
      <li>「回收端内既有内容」：端文件（CLAUDE.md / AGENTS.md…）里 aimux 块之外的手写内容标「含既有内容」，一键按端并成独立主题进事实源，随后该文件重写为纯渲染（写前自动备份）——既有项目的记忆由此迁入 aimux</li>
      <li>Claude Code 全自动：Stop hook 会话结束自动回收并补齐已部署端（不扩张到未部署端），SessionStart hook 把漂移/待回收注入上下文提醒；AtlasBuddy 注册 Stop hook 每轮结束自动回收（其 SessionStart 不能注入，提醒在面板看）；Z Code 可选「Z Code 全自动」合并 SessionStart 提醒</li>
      <li>CLI：<code>aimux run memory-sync deploy|read|status|undeploy|harvest|adopt [--project &lt;dir&gt;] [--host &lt;h&gt;]</code></li>
    </ul>
    <h3>prompt-polish（提示词澄清）</h3>
    <ul>
      <li>澄清式润色：大白话需求发送前注入「先复述理解（目标/约束/验收标准）、歧义先反问（≤3 个）」提醒；<b>不改写原文</b>（UserPromptSubmit 只支持追加上下文/拦截）、零 LLM 调用零延迟；意图明确时模型被要求直接执行并忽略提醒</li>
      <li>Claude Code：UserPromptSubmit hook 逐条评估注入；Z Code：勾选「Z Code 全自动」（默认开）合并同一 hook；Cursor 的提示词 hook 只能拦截不能注入（已在二进制核实）→ SessionStart 注入一次会话级澄清约定（「Cursor 全自动」默认开）+ 技能强化；Kimi / AtlasBuddy 技能引导（两者的提示词 hook 均只能拦截不能注入）</li>
      <li>自动跳过：空提示、绕过前缀（<code>*</code> <code>/</code> <code>#</code> <code>!</code>）、过短（&lt;16 字符）、已结构化（代码块/分点/目标约束验收成套）——跳过原因全部记录，面板「跳过原因」表可查</li>
      <li>试判任意提示词：<code>aimux run prompt-polish check &lt;提示词…&gt;</code>；面板页首展示当前生效的提醒文案，最近评估的注入行显示实际注入的原文；配置：<code>plugins.prompt-polish.minChars / maxQuestions / bypassPrefixes / enabled</code></li>
      <li>ACP 桥：装到 acp 宿主后，经桥驱动的任意 ACP agent 的提示词在转发前按同一套评估逻辑追加澄清提醒块（原文不动；host 记作 <code>acp:&lt;agent名&gt;</code>，跳过原因同样全记录）</li>
    </ul>
    <h3>permission-gate（权限门禁，仅 ACP 桥）</h3>
    <ul>
      <li>协议层统一权限判定：agent 经 ACP 桥的每次 <code>session/request_permission</code> 先经本插件——命中规则即<b>代答</b>回 agent（客户端弹窗不出现），无命中转人工（客户端照常弹窗）。跨所有经桥 agent 统一生效；装到其它宿主只得说明（各端权限体系由端自管）</li>
      <li>规则：按工具 kind（read/edit/delete/execute…）与命令/标题/路径的小写子串匹配，判定顺序即优先级：denyPatterns → autoDenyKinds → Plan 模式 → allowPatterns → autoAllowKinds → 转人工；命中规则但 agent 没给对应选项时降级转人工（宁可问人，不可错答）；ACP v1/v2 两种形态归一处理，代答响应按各自 schema 塑形</li>
      <li><b>默认零打扰</b>：出厂零规则、全部转人工，行为与裸桥一致；规则经 <code>plugins.permission-gate.*</code> 配置逐条加，<code>aimux run permission-gate check</code> 先试判再定规则</li>
      <li><b>Plan 模式</b>：一键拒掉所有 edit/delete/move/execute（只读与思考不受影响）——逼 agent 先出计划再动手；模式写 state 文件、桥每请求热读，面板按钮或 <code>aimux run permission-gate mode plan</code> 切换即生效，不用重启桥</li>
      <li>每次判定（含转人工与理由）全量记录；面板 <code>/p/permission-gate</code>：放行/拒绝/转人工构成、按 kind/agent/理由分布、模式切换、生效规则速览、最近 100 条判定明细（请求内容只保留前缀，仅存本机）</li>
    </ul>
    <h3>flow-runner（流程机）</h3>
    <ul>
      <li>任务级流程引擎（引擎是机制、模板是数据）：<code>aimux run flow-runner start [模板] &lt;需求&gt;</code> 启动后，该项目每条提示词自动注入当前步骤面包屑（首轮完整指引+契约，后续一行短版）；<code>next</code> 推进、<code>back</code> 回退、<code>abort</code> 中止、<code>current</code> 看本步、<code>status</code> 速览、<code>report</code> 出报告、<code>list</code> 列模板</li>
      <li>模板：内置 <code>standard-dev</code>（拷问澄清→需求文档→详细设计→TDD 实现→测试用例→验证评审）、<code>standard-dev-arch</code>（同链多一步架构设计，可选支线的现成模板）与 <code>bugfix</code>（复现→定位→修复→验证，定位按诊断六阶段）；面板「流程模板」卡可视化新建/编辑/删除（编辑内置 = 同名覆盖，删覆盖即恢复），或手写 <code>$AIMUX_HOME/flows/&lt;id&gt;.json</code>；每步 = 指引 + 建议技能 + 契约 spec + 验证门：<b>skill 触发对应 spec</b>（选了技能自动注入其 SPEC.md，inline 正文/上传文件可覆盖），插件随带 aimux-flow-grill/require/architecture/design/code/qa/verify/diagnosing/embedded/ops/data 十一技能（随带契约覆盖：grill 拷问与 CONTEXT/ADR 格式、用户故事/用例/P0-P3/评审清单/系统分级与运维清单、架构设计（可选支线）、详细设计 12 节与深模块词汇/协作确认/API·数据模型·缓存判据/UX 规范、TDD red-green 与 seam 纪律/Mock 边界/四平台编码速查（规范全文原样存在 code 技能 platforms/ 目录）、五类用例与追溯矩阵/联调上线检查、双轴评审、诊断六阶段与分层定位、嵌入式/运维/数仓支线契约）；验证门下拉选（无门/auto/npm test/vitest/pytest/自定义），<code>auto</code> 自动探测项目测试命令；契约文件编辑器里直接上传</li>
      <li>验证门 fail-closed：带门步骤推进时自动跑测试，exit≠0 停在该步修复后再推进；<code>--force --note "理由"</code> 人工放行留痕；完成时报告写入文档根目录 <code>.aimux/flow/</code></li>
      <li>会话触发与节奏：Z Code / Claude Code 里提及 <code>$aimux-flow-runner &lt;需求&gt;</code> 即自动启动（首个裸词可指定模板 id，如 <code>$aimux-flow-runner bugfix 修复…</code>；$aimux-flow-diagnosing→bugfix、$aimux-flow-architecture→standard-dev-arch）；默认逐步确认——每步完成先汇报等确认再 next；推进节奏按模板/按步骤可配（面板「流程模板」编辑器：模板级勾选 + 步骤级下拉覆盖），全局兜底 <code>plugins.flow-runner.autoAdvance</code>；产出文档写到启动时宿主打开的目录（文档根目录），不散进单个工程仓库</li>
      <li>点位：Claude Code UserPromptSubmit hook、Z Code 共享插件 hook 与 ACP 桥 onPrompt 共用同一套面包屑/触发逻辑（Cursor/Kimi/AtlasBuddy 走 aimux-flow-runner 技能引导）；无进行中流程零打扰，流转事件自动进「工作日志」；面板 <code>/p/flow-runner</code> 可视化推进</li>
    </ul>
  </div>

  <div class="card" id="verbs">
    <h2>动词约定（界面统一口径）</h2>
    <table>
      <tr><th>动词</th><th>对象</th><th>含义</th></tr>
      <tr><td>安装 / 卸载</td><td>插件 → 宿主</td><td>把插件的效果（hook、shim、技能、MCP…）写入/移出宿主配置；重装幂等，新版效果集之外的旧效果自动差集清理</td></tr>
      <tr><td>部署 / 移除</td><td>技能 · MCP · 提示词 · 记忆</td><td>把 aimux 渲染的内容写入/移出项目内各端文件（标记块精确回退，写前自动备份）</td></tr>
      <tr><td>接管</td><td>第三方项</td><td>宿主里已有的第三方 hook / MCP 登记进安装记录（「已接管」徽标），纳入统一启停/卸载，内容不改动</td></tr>
      <tr><td>收录</td><td>本机技能</td><td>把宿主目录里检测到的本地技能复制进 aimux 库管理</td></tr>
      <tr><td>回收</td><td>记忆</td><td>把宿主私有记忆库 / 端文件 aimux 块之外的手写内容并回 <code>.aimux/memory.md</code> 事实源（不改动私有库本身）</td></tr>
    </table>
    <p class="hint">首页环境检测表的「能力核实」列标注了各宿主 hook 能力的核实状态（实测可用 / 已在二进制核实 / 未核实）；未核实的路径一律以技能引导兜底。</p>
  </div>

  <div class="card" id="levels">
    <h2>接入级别（按宿主能力自动降级）</h2>
    <table>
      <tr><th>级别</th><th>宿主能力</th><th>接入方式</th><th>例子</th></tr>
      <tr><td>L1</td><td>生命周期 hooks</td><td>写入宿主 settings / hook 文件（自动备份、可精确卸载）</td><td>Claude Code、AtlasBuddy</td></tr>
      <tr><td>L2</td><td>仅输出端 hook / 过滤</td><td><code>hook:generic-post</code> 文本过滤器</td><td>—</td></tr>
      <tr><td>L3</td><td>无 hook</td><td>PATH shim（<code>aimux shims env</code> 会话级启用）/ <code>wrap</code> 包装 / HTTP 代理</td><td>Cursor、Trae、Qoder、Z Code、Kimi 等</td></tr>
    </table>
    <p>IDE 类客户端（Trae、Qoder…）没有 hook 机制，装到这些宿主时 aimux 会写入<b>惰性 shim 脚本</b>（<code>~/.aimux/shims</code>）——<b>绝不自动改你的 PATH</b>。想启用输出压缩：在那个终端里执行 <code>aimux shims env</code> 给出的命令（仅当前会话生效）；历史版本若写入过全局注册，用 <code>aimux shims off</code> 清理。生效后其中运行的 npm/git/pytest 等命令输出即自动压缩并计入统计。内置对话框的聊天流量不经 PATH：客户端若支持自定义 API 地址，运行 <code>aimux proxy --upstream &lt;官方API地址&gt;</code> 并把客户端 API 地址指向代理端口即可接入。DeepSeek 没有官方编程客户端，一般经 claude-code-router 等桥接使用，走代理模式即可。</p>
    <p><b>Z Code 是特例</b>：它的 CLI 派生自 Claude Code，支持本地插件。装到 Z Code 时 aimux 会注册一个<b>原生本地插件</b>（<code>aimux@inline</code>，写入 <code>~/.zcode/cli/config.json</code> 的 <code>plugins.dirs</code>），重启后可在 Z Code 插件面板看到。Z Code 的 PostToolUse hook 只能追加上下文、不能改写工具输出，所以默认由插件技能引导 Agent 对冗长命令走 <code>aimux wrap</code> 压缩；<b>安装时勾选「Z Code 全自动」</b>则注册 PreToolUse hook，把 npm/git/mvn 等重命令在到达 shell 前自动改道压缩，Agent 无需配合（model-switch 勾选后由 SessionStart hook 自动注入工作状态卡片、模型变更自动提醒）。</p>
    <p><b>Cursor / Kimi</b>：Kimi 的 hook 只有拦截（deny）能力，只能走技能引导（注册 <code>config.toml</code> 的 <code>extra_skill_dirs</code>）。Cursor 的 PostToolUse 同样不能改写输出，但其 PreToolUse 兼容 Claude Code、可改写命令本身（已在二进制中核实）——安装 token-saver 到 Cursor 时勾选<b>「Cursor 全自动」</b>即往 <code>~/.cursor/hooks.json</code> 注册 hook，把 npm/git/mvn 等重命令自动改道压缩（model-switch 勾选后由 SessionStart hook 自动注入工作状态卡片、模型变更自动提醒）；不勾选则装入用户级技能 <code>~/.cursor/skills/aimux-token-saver</code> 走技能引导。Cursor 的 UserPromptSubmit（beforeSubmitPrompt）只支持拦截（<code>continue:false</code>）、不支持注入上下文（已在二进制核实），所以 prompt-polish 在 Cursor 上改走 SessionStart 会话级约定。</p>
    <p><b>AtlasBuddy</b>：hook 层兼容 Claude Code（已在官方文档核实）——PreToolUse 可放行/拒绝/改写输入，PostToolUse 可改写工具输出，SessionStart/SessionEnd/Stop 全事件可挂。aimux 按<b>每插件一文件</b>写入 <code>~/.atlas/hooks/aimux-&lt;插件&gt;.json</code>（项目级则 <code>&lt;项目&gt;/.atlas/hooks/</code>，需在该端内信任项目），卸载即整文件移除，不碰同目录其他 hook。两个限制：UserPromptSubmit 只能拦截不能注入（放行时 stdout 被丢弃）、SessionStart stdout 被忽略——所以 prompt-polish / flow-runner / model-switch 在这端走技能引导（<code>~/.atlas/skills/</code>，该端默认扫描），token-saver 勾选<b>「AtlasBuddy 全自动」</b>后经 PreToolUse 自动改道重命令，session-log 注册 SessionStart+SessionEnd 全自动记录，memory-sync 注册 Stop hook 每轮结束自动回收。</p>
  </div>

  <div class="card" id="acp">
    <h2>ACP 桥（协议层接入）</h2>
    <p>ACP（Agent Client Protocol，Zed/JetBrains 牵头的开放标准）让编辑器 ⇄ agent 在 stdio 上讲 ndjson JSON-RPC。<code>aimux acp-bridge -- &lt;agent命令…&gt;</code> 是这条链上的中间人：默认全透传，只把装到虚拟宿主 <code>acp</code> 的插件中间件串成链（桥启动时读取安装记录——装/卸/启停插件后桥下次启动即生效，不落任何宿主文件）。agent 支持口径（逐条核实，面板「ACP 桥」页有预设一键登记）：Gemini CLI（<code>gemini --acp</code>）、Kimi CLI（<code>kimi acp</code>）、OpenCode（<code>opencode acp</code>）原生讲 ACP；Claude Code 经 <code>claude-agent-acp</code> 适配器、Codex 经社区 <code>codex-acp</code>；Qwen Code 的 ACP 是 HTTP+SSE（<code>qwen serve</code>）非 stdio，桥包不住暂不支持；Z Code 未见 ACP 支持（走 aimux 原生插件，更深）。过去「无 hook 只能技能引导」的弱端由此获得逐条注入能力。</p>
    <table>
      <tr><th>中间件点位</th><th>能力</th><th>谁在用</th></tr>
      <tr><td>onPrompt（可改写）</td><td>session/prompt 转发给 agent 前改写提示词</td><td>prompt-polish 追加澄清提醒块（原文不动）</td></tr>
      <tr><td>onPermission（可改写 / 代答）</td><td>session/request_permission 转发给客户端前判定；返回 {respond} 时直接代答回 agent，客户端弹窗不出现</td><td>permission-gate 按规则自动放行/拒绝，无命中转人工；Plan 模式拒写拒执行</td></tr>
      <tr><td>onSessionNew / onResponse / onUpdate / onExit（只读）</td><td>会话事件流全量经过</td><td>session-log 自动记录开始/结束（桥退出收尾）</td></tr>
    </table>
    <table>
      <tr><td><code>aimux install prompt-polish --host acp</code></td><td>把插件中间件装进桥（装到 acp 宿主 = 只登记安装记录，不动任何文件）</td></tr>
      <tr><td><code>aimux acp-setup --client zed|jetbrains --agent "gemini --acp"</code></td><td>把桥注册进客户端的 agent_servers（Zed 已核实；JetBrains 为 <code>~/.jetbrains/acp.json</code>，格式同 Zed、未经实机核实；写前备份，<code>--remove</code> 精确移除）</td></tr>
      <tr><td><code>aimux acp-bridge -- &lt;agent命令…&gt;</code></td><td>桥本体，一般由 ACP 客户端按登记自动启动，无需手动跑</td></tr>
      <tr><td>面板「ACP 桥」页</td><td>图形化管理：<b>一键接入</b>（选客户端 + agent 预设 + 勾选插件一次提交，登记与装中间件合并完成）；中间件链的接入/启停/移出；逐客户端登记的安装/更新/移除（自动检测条目新鲜度——aimux 或 node 路径变更后标「可更新」，一键按当前路径重写）</td></tr>
    </table>
    <p class="hint">边界：客户端登记仍是每端一次（acp-setup 干的正是这一次）；agent 终端内直开的会话不经过桥；模型实际消费的上下文在 agent 进程内部——token-saver 的输出压缩仍走 hook / shim / proxy，ACP 管「会话与提示词」，不管「模型上下文压缩」。</p>
  </div>

  <div class="card" id="config">
    <h2>配置与环境变量</h2>
    <p>加载顺序（后者覆盖前者）：内置默认 → <code>~/.aimux/config.json</code> → 项目 <code>.aimux/config.json</code> → 环境变量 → CLI 参数。插件配置放在 <code>plugins.&lt;插件id&gt;</code> 节。</p>
    <table>
      <tr><th>环境变量</th><th>作用</th></tr>
      <tr><td><code>AIMUX_HOME</code></td><td>数据目录（默认 <code>~/.aimux</code>）</td></tr>
      <tr><td><code>SKIP_COMPRESS=1</code></td><td>token-saver 全局透传</td></tr>
      <tr><td><code>AIMUX_NO_DASHBOARD=1</code></td><td>禁用面板</td></tr>
      <tr><td><code>AIMUX_MAX_CHARS</code></td><td>覆盖截断阈值</td></tr>
    </table>
  </div>

  <div class="card" id="safety">
    <h2>安全与回退</h2>
    <ul>
      <li>面板只监听 127.0.0.1，不加载任何外部资源，数据不出本机</li>
      <li>写入宿主 settings 前自动备份（<code>*.aimux-bak-*</code>）；卸载按安装记录精确回退</li>
      <li>压缩失败一律回退原始输出；拿不准的命令一律透传</li>
      <li>统计口径区分「实测」（宿主 usage）与「估算」（字符推算），界面均标注</li>
    </ul>
  </div>

  <div class="card" id="faq">
    <h2>FAQ</h2>
    <p><b>装了但没效果？</b>先 <code>aimux doctor</code>；L1 宿主确认 settings 里有对应 hook 条目（新会话生效）；L3 安装后<b>重启客户端/终端</b>让新 PATH 生效。面板首页每条安装记录下都有「接入说明」可展开查看。</p>
    <p><b>怀疑出错了？</b>看面板「日志」页签或 <code>aimux logs</code>：每次 hook 触发都有心跳记录，未改道/未注入/未记录时也会写明原因（「触发」页签——「宿主到底调没调 aimux、调了为什么没数据」看这里）；包装器拒绝递归、spawn 失败、捕获超限、引擎异常、安装/升级效果失败等错误与告警也会记录（按天滚动保存 7 天）。</p>
    <p><b>装完要重启吗？（生效时机）</b>只有「宿主认识 aimux」这一步受宿主限制：Z Code 需完全重启一次（启动时读插件注册）；Claude Code 较新版会提示审核后即时生效，旧版需新会话；Cursor 新对话即可；AtlasBuddy 新会话（或客户端内 /hooks 重载）；Kimi 重启 CLI；shim 只需新开一次终端。<b>此后插件的一切行为更新（代码、规则、启停）全端即时生效</b>——每次触发都重新执行 aimux，无需再重启任何客户端。安装对话框选择宿主时会直接显示该端的生效条件。</p>
    <p><b>shim 命令报 "real ... not found on PATH"？</b>shim 目录在 PATH 最前，wrapper 会跳过 shim 目录去解析真实二进制；找不到时<b>拒绝运行以免无限自递归</b>（旧版本会直接 fork 爆炸）。把真实程序（如 maven 的 bin 目录）加入 PATH 即可；不需要的 shim 可直接删 <code>~/.aimux/shims/</code> 里的同名文件。</p>
    <p><b>面板没有数据？</b>只有流量真正经过压缩引擎才会产生记录：L1 在 Claude Code 里跑几条命令即可；L3 重启终端后跑一次构建/测试。内置聊天流量需走 proxy 才会被统计。</p>
    <p><b>面板端口被占用？</b>自动换空闲端口，看启动日志里的实际地址；或 <code>--port</code> 指定。</p>
    <p><b>如何彻底卸载？</b>面板或 CLI 卸载各插件 → 退出面板 → 删除 <code>~/.aimux</code> 与全局 npm 包即可，无其它残留。</p>
    <p><b>自定义插件？</b>三步：①「插件市场 → ＋ 新建骨架」打开表单向导——选模板（hook 可调事件/matcher/超时/Cursor 同步注册，command 可定命令名与默认配置），名称与配置一页填完，下方实时预览将要写入的 main.js / plugin.json（CLI 等价：<code>aimux create-plugin &lt;id&gt; --template hook</code>）；② 之后点「我的 → 编辑」还是同一个表单——现有配置会被解析回表单字段，改字段即重新生成（检测到手写改动会提示切「源码」标签直接改 main.js，两种保存都先自动备份）；③ 点「安装」——对话框里有「改动预览」，写入哪些文件一目了然；宿主可一次勾选多个（逐台顺序安装、逐条报告结果）。完整教程（5 分钟上手 + 命令审计实战示例 + 全部 API）见仓库 <code>docs/plugin-sdk.md</code>；也可以 <code>aimux import &lt;dir&gt;</code> 导入现成插件。</p>
  </div>
</div>
</body>
</html>`;
}
