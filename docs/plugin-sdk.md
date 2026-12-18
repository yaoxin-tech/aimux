# aimux 插件开发指南（Plugin SDK）

aimux 客户端统一管理插件：内置插件在 `<仓库>/plugins/`，第三方插件放在 `$AIMUX_HOME/plugins/`（默认 `~/.aimux/plugins/`）即可被发现、安装、卸载、在面板中展示。后续版本的「自定义 skill / 插件」功能也建立在这套规范之上。

## 快速上手：5 分钟写完第一个插件

目标：写一个插件，把 Claude Code 里每次 Bash 调用记到日志，并在面板里查看。

### 第 1 步：创建骨架

面板入口：「插件市场 → ＋ 新建骨架」打开**表单向导**：填 id（如 `cmd-log`）、描述，模板选 **hook**，再按需要调触发事件 / matcher / 超时——下方**实时预览**将要写入的 `main.js` 与 `plugin.json`（预览与创建走同一生成器，所见即所得），点「创建」即得到完整可安装的插件。

CLI 等价写法：

```bash
aimux create-plugin cmd-log --template hook --desc "记录 Bash 调用"
# 模板四选一：blank 最小骨架 / hook 宿主钩子 / command 自定义命令 / page 面板页
```

生成的目录（`$AIMUX_HOME/plugins/cmd-log/`）：`plugin.json` 清单、`package.json`（`{"type":"module"}`，必需）、`main.js` 全部逻辑。

### 第 2 步：看懂模板（30 秒）

`main.js` 默认导出一个对象，只有三件事要做：

| 部分 | 什么时候跑 | 你要做什么 |
|---|---|---|
| `planInstall()` | 安装/升级时 | 返回 effects 数组，声明要写哪些宿主配置（客户端负责应用与精确卸载） |
| `commands` | 宿主触发 hook，或命令行 `aimux <命令>` | 写真正的逻辑；hook 处理器从 stdin 读 JSON、往 stdout 写回 JSON |
| `api` / `page` | 打开面板页 `/p/<id>` 时 | 可选：给插件做数据页面 |
| `acp` | ACP 桥进程内（插件装到 `acp` 宿主时，桥启动时装配） | 可选：中间件点位 onPrompt / onPermission（返回新 params 即改写；onPermission 返回 `{ respond: result }` 时代答——结果直接回 agent，客户端弹窗不出现，permission-gate 的自动放行/拒绝靠它）与 onSessionNew / onResponse / onUpdate / onExit（只读）；契约见 `src/client/acp/middleware.js` 头部注释 |

### 第 3 步：改配置 / 改逻辑

再打开「插件市场 → 我的 → 编辑」，出现的还是**同一个表单向导**——现有配置已被解析回表单字段，改字段即重新生成 main.js（下方实时预览，保存前自动备份）。要写模板之外的自定义逻辑（比如下面这行记录），切到「源码」标签直接改 main.js；表单检测到手写改动会提示你切过去，避免覆盖。

在 hook 模板的 `hook:run` 处理器里，记录一行示例：

```js
store.append({ type: 'bash', cmd: input.tool_input && input.tool_input.command, ts: new Date().toISOString() });
```

### 第 4 步：安装与验证

```bash
aimux install cmd-log --host claude-code     # 或面板「安装」，对话框里有改动预览
aimux doctor cmd-log                          # 校验安装是否完好
```

然后在 Claude Code 里随便执行一条 Bash，hook 即触发。想看 hook 收到了什么，先 `store.append({ raw: input })` 跑一次再看记录。

### 第 5 步：卸载 / 升级 / 分发

```bash
aimux uninstall cmd-log --host claude-code   # 按安装记录精确回退，settings 不留痕迹
# 改了代码后：
aimux upgrade cmd-log                         # 重放安装计划
# 分享给别人：直接发目录（对方 aimux import <dir>），或打成 zip 面板导入，
# 或发布到公用仓库（见下文「公用仓库分发」）
```

### 完整实战示例：命令审计插件

记录每次 Bash 调用、拦截危险命令、面板页展示最近 50 条——hook + store + page 三件套的全部用法：

```js
// $AIMUX_HOME/plugins/cmd-audit/main.js
export default {
  defaults: { maxKeep: 200 },

  async planInstall({ host, scope }) {
    if (host !== 'claude-code') {
      return { effects: [{ type: 'instructions', text: '本示例需要 Claude Code 的 hook 能力。' }] };
    }
    return {
      effects: [{
        type: 'claude-hook',
        event: 'PostToolUse',        // 工具调用结束后触发
        matcher: 'Bash',             // 只关注 Bash
        timeout: 10,                 // 秒
        scope,                       // 跟随安装范围
        pluginCommand: 'hook:audit', // 触发时执行 commands['hook:audit']
      }],
    };
  },

  commands: {
    async 'hook:audit'({ readStdin, stdout, store, config }) {
      try {
        const input = JSON.parse((await readStdin()) || '{}');
        const cmd = (input.tool_input && input.tool_input.command) || '';
        // 危险命令：回写 block + reason，模型会看到原因并停下
        if (/\brm\s+-rf\s+\//.test(cmd)) {
          stdout.write(JSON.stringify({ decision: 'block', reason: '危险命令已拦截：rm -rf /' }));
          return 0;
        }
        store.append({ type: 'bash', cmd, ts: new Date().toISOString() });
        stdout.write('{}'); // 无操作：放行
      } catch { stdout.write('{}'); } // 永远兜底，hook 崩了不能拖垮宿主
      return 0;
    },
  },

> **hook 铁律（分发层已兜底，但仍请自己兜）**：`aimux run <id> hook:*` 的调起层保证——插件缺失、命令不存在、处理器抛异常，一律回写 `{}` 并 exit 0 放行宿主（异常记进面板「日志」页）。所以你就算忘了 try/catch 也不会卡死用户；但**故意阻断**（`decision: 'block'` + exit 2）会照常透传，兜底不会吞掉它。自己兜一层仍值得：你能给出更精确的降级输出，而不是裸 `{}`。

  // GET /api/p/cmd-audit/recent —— 面板页的数据接口
  async api(route, { store }) {
    if (route === 'recent') {
      const rows = store.readAll().filter((r) => r.type === 'bash').slice(-50).reverse();
      return { status: 200, body: JSON.stringify({ ok: true, rows }) };
    }
    return { status: 404, body: '{}' };
  },

  // GET /p/cmd-audit —— 安装后从「已安装」卡片的「数据面板 →」进入
  page: {
    title: '命令审计',
    async html() {
      return '<!doctype html><meta charset="utf-8"><title>命令审计</title>'
        + '<body style="font-family:system-ui;max-width:760px;margin:24px auto;padding:0 16px">'
        + '<h1>最近 Bash 调用</h1><pre id="out">加载中…</pre>'
        + '<script>fetch("/api/p/cmd-audit/recent").then(function(r){return r.json()}).then(function(j){'
        + 'document.getElementById("out").textContent=(j.rows||[]).map(function(x){return x.ts+"  "+x.cmd}).join("\n")||"暂无记录"'
        + '})</' + 'script></body>';
    },
  },
};
```

> 页面内联脚本注意：用字符串拼接，不要用模板字符串插值；`'<' + '/script'` 的拆分写法是为了防止字符串里的 `</script>` 提前闭合标签。

### 常见问题

- **改了 main.js 要重启吗？** 不用。hook 与命令每次都在新进程里加载最新代码；面板接口也是按请求加载。
- **hook 没触发？** 先 `aimux doctor <id>` 看安装记录与实际配置是否一致；再检查 settings.json 是否被其他工具改写（卸载重装可修复）。
- **能调试吗？** 在处理器里 `store.append({ raw: input })` 把入参记下来，或 `stderr.write(...)`（进宿主调试输出）。
- **插件能被禁用吗？** `aimux disable <id>` 保留记录、移除效果；`enable` 恢复。

## 插件目录结构

```
$AIMUX_HOME/plugins/my-plugin/
├── plugin.json      # 清单（必填）
├── main.js          # entry，默认导出插件模块（ESM）；声明式插件可省略
└── package.json     # {"type":"module"} — 手动放置时必需（有 entry 才需要）；
                     # 用 aimux import 导入会自动补写
```

> 入口是 ESM（`export default`），而 `$AIMUX_HOME` 下没有 package.json 声明模块类型——缺少 `{"type":"module"}` 时 Node 会把 .js 入口当 CommonJS 加载而报错。`aimux import` / 面板导入会自动处理；手动复制目录时需自己带上。

## 声明式插件（零代码）

不写 main.js 也能做插件：plugin.json 直接声明要装的内容，客户端内置解释器把它转成 effects——安装 / 升级 / 卸载 / doctor / 仓库分发与代码插件完全同链路。适合"打包分发"型插件（规范技能、团队提示词、现成 hook 脚本）。

```json
{
  "id": "team-rules",
  "name": "团队规范包",
  "version": "1.0.0",
  "tags": ["团队", "规范"],
  "skills": ["skills/commit-message"],
  "skillHosts": ["claude-code", "cursor"],
  "prompts": [{ "name": "code-review", "kind": "rule", "file": "prompts/code-review.md" }],
  "hooks": [{ "host": "claude-code", "event": "UserPromptSubmit", "command": "node \"__PLUGIN_DIR__/scripts/check.mjs\"", "timeout": 10 }],
  "instructions": "装好了，重启宿主后生效"
}
```

| 字段 | 说明 |
|---|---|
| `skills` | 相对插件根的 SKILL.md 目录（随包分发）。安装时复制到对应端（与技能库安装同语义，卸载精确移除） |
| `skillHosts` | 技能装到哪些端：`claude-code` / `cursor` / `kimi` / `atlasbuddy`；不填 = 跟随安装时选的宿主。zcode 走聚合插件，暂不支持 |
| `prompts` | 随包提示词（.md，frontmatter 可省，正文即内容）。安装时写入提示词库并部署到端；卸载只回退部署，库条目保留（库是用户的资产存储） |
| `hooks` | `host` ∈ claude-code / cursor / atlasbuddy；`command` 是任意 shell 命令，`__PLUGIN_DIR__` 在安装时替换为插件目录（分发到别人机器路径才对） |
| `instructions` | 安装后展示的一句话；插件在某宿主无其它点位时作为兜底（不报错、退化为说明） |

某宿主一个点位都不适用且没写 `instructions` 时，安装会被拦截并说明原因（`blocked` 语义与代码插件一致）。JS 仍是进阶逃生舱：需要动态逻辑或自定义 effect 类型时回到 `entry` + `planInstall`；**`entry` 存在时声明式字段不生效**（代码全权决定安装计划）。

> 最快路径：面板「插件市场 → 零代码打包」勾选生成；或 CLI `aimux create-plugin`（无参进入交互向导）/ `aimux create-plugin <id> --bundle --skills a,b --prompts p`。技能库 / 提示词库行上的「打包」按钮会以该条目预填向导。

## plugin.json

```json
{
  "id": "my-plugin",            // kebab-case，唯一
  "name": "My Plugin",
  "version": "0.1.0",
  "description": "做什么用",
  "entry": "./main.js",
  "capabilities": ["compress"],  // 自由标签
  "skills": ["aimux-my-plugin"], // 附带技能名（模板见 hosts/zcode/plugin-template/skills/；面板卡片与安装对话框展示）
  "hosts": { "minLevel": 1, "maxLevel": 3 }
}
```

## main.js 契约

```js
export default {
  // 插件配置默认值；用户配置在 $AIMUX_HOME/config.json 的 plugins.<id> 节，深合并覆盖
  defaults: { enabled: true },

  // 安装计划：返回声明式 effects，客户端负责应用、记录、精确卸载
  async planInstall({ host, level, scope, config, ctx }) {
    // host: 'claude-code' | 'cursor' | 'zcode' | ... ; level: 1|2|3 ; scope: 'user'|'project'
    return {
      effects: [
        // Claude Code hook（command 由客户端生成：`aimux run <id> <pluginCommand>`）
        { type: 'claude-hook', event: 'PostToolUse', matcher: 'Bash', timeout: 15, scope, pluginCommand: 'hook:post-tool' },
        // Cursor hook（hook 层兼容 Claude Code，写入 ~/.cursor/hooks.json）
        { type: 'cursor-hook', event: 'PreToolUse', matcher: 'Shell', timeout: 15, scope, pluginCommand: 'hook:pre-tool' },
        // AtlasBuddy hook（每插件一文件 ~/.atlas/hooks/aimux-<id>.json；payload 是
        // camelCase——toolName/toolInput/sessionId，输出形状与 Claude Code 相同；
        // 提示词 hook 只能拦截不能注入，注入类需求用 skill-steer）
        { type: 'atlas-hook', event: 'PreToolUse', matcher: 'Bash', timeout: 15, scope, pluginCommand: 'hook:pre-tool' },
        // PATH shim（level 3）
        { type: 'shim', commands: ['npm'], wrapCommand: 'wrap' },
        // Z Code 原生插件 / 技能引导
        { type: 'zcode-plugin' }, { type: 'skill-steer', skill: 'my-skill', host: 'kimi' },
        // 仅打印给用户的指引（不记录、不可回退）
        { type: 'instructions', text: '...' },
      ],
      // 可选：该宿主没有任何可生效点位时给出原因——install/upgrade/preview 与
      // 接入矩阵统一拦截（装上只是空转记录，直接禁止；原因展示给用户）。
      // blocked: '本插件只有 ACP 桥中间件点位——请装到 acp 宿主',
    };
  },

  // 运行时命令：`aimux run <id> <command>` 或快捷方式 `aimux <command>`
  commands: {
    async 'hook:post-tool'({ argv, flags, readStdin, store, config, clientConfig, stdout, stderr, env }) {
      const raw = await readStdin();          // 宿主 hook 的 stdin JSON
      // ...处理...
      stdout.write(JSON.stringify({ hookSpecificOutput: { /* ... */ } }));
      return 0;                               // exit code
    },
  },

  // 可选：面板 API —— /api/p/<id>/<route>（GET 参数在 query；POST 的 JSON 体在 body）
  // 注意：body 已被服务器的 readBody 解析成对象（解析失败给 {}），GET 为 undefined——
  // 直接读字段（body.foo），不要再 JSON.parse(body)（对对象 parse 会抛「[object Object]」）。
  // 区分 GET/POST：body === undefined ⇒ GET。
  async api(route, { query, body, store, config, clientConfig }) {
    return { status: 200, body: JSON.stringify({}) };
  },

  // 可选：面板页面 —— GET /p/<id>
  page: {
    title: '我的插件页面',
    async html({ store, config, clientConfig }) { return '<!doctype html>...'; },
  },
};
```

## effects 注册表（src/client/effects.js）

安装器不硬编码 effect 类型——每种类型注册 `{ apply, remove, present, describe }` 四个函数：

```js
import { registerEffectType } from '../../src/client/effects.js';

registerEffectType('my-effect', {
  apply: (effect, ctx) => ({ ok: true, note: '...' }),   // 幂等；ctx: { home, projectDir, db, registry }
  remove: (effect, ctx) => ({ ok: true, removed: 1 }),   // 精确回退 apply
  present: (effect, ctx) => true,                        // doctor 用：当前是否生效
  describe: (effect, ctx) => '一句话说明将改动什么',      // 安装预览用
});
```

- `apply` 必须幂等（升级 = 重放计划）；`remove` 只撤销自己写入的内容。
- 内置类型：`claude-hook`、`cursor-hook`、`atlas-hook`、`shim`、`zcode-plugin`、`skill-steer`、`instructions`。
- effect 里写 `pluginCommand` 而非完整命令——客户端统一生成 `node <bin> run <id> <command>`，保证路径转义与升级一致。
- `describe` 的文案会出现在安装对话框的「改动预览」中，让用户在安装前看到将写入哪些文件。

## installOptions（安装选项）

清单里声明的布尔选项会在安装对话框显示为复选框（可按 `hosts` 过滤），用户选择持久化在安装记录的 `configChoice` 中，升级时自动沿用：

```json
"installOptions": [
  { "key": "cursorAuto", "label": "Cursor 全自动（注册 PreToolUse hook）", "hosts": ["cursor"], "default": false, "description": "……" }
]
```

`planInstall` 从 `config` 中读取生效值（如 `config.cursorAuto`）；CLI 等价写法 `aimux install <id> --set cursorAuto=true`。

## 来源（origin）

安装记录带 `origin`：`builtin`（内置）、`imported`（本地/ZIP 导入）、`repo`（公用仓库安装，附 `originDetail.repo/sha256`）、`adopted`（接管的第三方项）。仓库来源的插件可用 `aimux repo update` 就地更新；接管项没有来源，升级会被明确拒绝。

## 公用仓库分发

仓库是一个 `index.json`（http(s) URL、git 仓库或本地目录均可）：

```json
{
  "name": "my-repo",
  "plugins": [{ "id": "my-plugin", "name": "My Plugin", "version": "0.1.0",
               "description": "…", "url": "https://…/my-plugin-0.1.0.zip",
               "sha256": "<zip 的 sha256，十六进制>", "author": "…", "homepage": "…" }]
}
```

用户 `aimux repo add <url>` 后即可浏览/安装：下载经 sha256 强校验（不符即拒）→ 导入本地库 → 正常安装流程。索引限 2MB、包限 64MB，全程记日志。

## 客户端提供的能力（SDK）

插件只需要面向以下窄接口编程（当前通过相对路径 import，拆分独立 npm 包后即为 `aimux-sdk`）：

- `store`（`src/client/store.js`）：`append(record)` 异步记录；`readAll()`；`cacheOriginal(pluginId, text, hint)` 全文缓存；`saveState/loadState(pluginId, projectKey, state)` 按项目状态。
- `config`：插件自身配置（已合并用户/项目覆盖）。`clientConfig`：客户端全局配置。
- `estimateTokens / tokenStats`（`src/client/lib/tokens.js`）：模型无关的 token 估算（标注 estimated/measured）。
- `pageShell`（`src/client/lib/pageStyle.js`，**仅内置插件可用**，用户插件不在仓库内无法引用）：与控制台完全一致的设计 token 与基础组件（卡片/瓷贴/徽章/表格/分段控件），自动跟随面板的三态主题（含切换时的实时联动）。内置插件页面一律用它保持视觉一致。

## 规则

1. **不直接写宿主配置文件**——通过 `planInstall` 返回 effects，由客户端应用并记录，卸载才能精确回退。
2. **hook 命令永远 exit 0**（除非要阻断），失败静默回退，不破坏宿主行为。
3. **数据不出本机**；页面只从同源 `/api/p/<id>/*` 取数，不加载 CDN。
4. 未识别的情况一律透传原始内容，保守优先。

## 参考实现

- `plugins/token-saver/` —— 压缩引擎 + hooks/wrapper/proxy 三级接入 + 面板页。
- `plugins/model-switch/` —— 切换生命周期 hook + 状态卡片 + 面板页。
