---
name: aimux-session-log
description: 把 AI 编码会话记录到 aimux 统一会话时间线（跨终端汇总到本机面板）。在 Claude Code / Z Code / Cursor 上会话由 hook 自动记录，不要使用本技能；在没有会话 hook 的宿主（如 Kimi）上，于会话开始与结束时各执行一条命令完成记录。
---

# aimux session-log

本宿主没有可用的会话 hook，会话记录按以下手动流程执行（命令立即返回，不阻塞会话）。

会话**开始**时（进入项目、开始干活时，执行一次）：

```sh
__AIMUX__ run session-log start
```

会话**结束**时（用户表示收工、或即将退出会话前，执行一次）：

```sh
__AIMUX__ run session-log end
```

行为说明：

- 两条命令以当前工作目录归属项目，默认会话 id 为「项目名-日期」：同项目同一天的开始/结束自动配对计算时长，恢复会话自动并段。
- 同一天有多个并行会话需要区分时，两条命令加上同一个 `--session <自定义id>` 即可。
- 全部数据仅保存本机（AIMUX_HOME），在 aimux 面板「会话记录」页查看跨终端统一时间线。
- 在 Claude Code / Z Code / Cursor 上会话由 hook 自动记录，这些宿主上不要执行本技能的命令，以免重复记录。
