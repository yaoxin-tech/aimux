# Changelog

本文档记录 aimux 的版本变更。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.1.0] - 2026-12-20

首个公开发布版本。aimux 是一个零运行时依赖（Node ≥ 18）、数据完全留在本机的 AI 编码 Agent 插件与资源管理器：一个客户端，复用 N 个宿主 × N 个插件。

### 新增

- **插件全生命周期管理**：支持代码插件与零代码声明式插件（`plugin.json` 声明 hooks / skills / prompts / instructions），提供安装、启停、升级、差集清理与精确卸载；插件安装后脱离管理端在宿主内独立运行
- **内置七大功能插件（随客户端同包发布，共用客户端版本）**：`token-saver`（工具输出压缩与重复读拦截）、`model-switch`（模型切换状态传递）、`session-log`（跨终端会话记录）、`memory-sync`（项目记忆多端同步）、`prompt-polish`（需求澄清提醒）、`permission-gate`（ACP 权限门禁）、`flow-runner`（可编排的任务级流程引擎与测试门）
- **多宿主原生接入与接入矩阵**：覆盖 Claude Code、Z Code、Cursor、Kimi、Trae、Gemini、AtlasBuddy 等宿主，支持用户级 / 项目级作用域与 L1–L3 接入级别；接入矩阵一屏预览各端效果、批量部署，第三方已有 Hook 可检测、预览接管并无损撤销
- **Skills、MCP 与提示词资源库**：技能支持本地发现、ZIP / Git 导入与在线编辑，逐端分发到各宿主技能目录；MCP Server 库支持 stdio / HTTP 配置与逐端部署回退；提示词库支持 Markdown 预览与批量部署
- **插件市场与自更新**：支持公用仓库（`index.json` / GitHub 直装 / 本地离线目录）、sha256 强校验、beta 渠道与 `engines.aimux` 兼容性校验；客户端支持 npm 一键自更新与更新说明展示
- **Vue 3 本地管理控制台**：包含总览洞察、插件市场、已安装、接入矩阵、宿主接入、ACP 桥、Skills、MCP、提示词、工作日志、运行日志、命名档案、维护、设置与应用内帮助中心
- **Windows 原生桌面客户端（Tauri 2）**：提供 MSI 安装包，支持原生窗口控制、Mica 主题、系统托盘、单实例、全局唤起快捷键与快速启动器，界面偏好跨端口持久化
- **桌面工作台与一键发布升级**：`desktop-studio.cmd` 统一管理本机启动、环境体检、本地打包与 GitHub Releases 发布（根 `package.json` 单一版本源、网络重试、同名标签覆盖，页面内直接查看云端构建步骤进度、打包日志与失败错误摘要）；客户端通过 `desktop-manifest.json` 自动检查更新并校验 SHA256 升级
- **安全与可逆保障**：命名档案一键快照与迁移、配置自动备份与恢复、Safe Mode 快照还原；L3 shim 仅写入会话级环境，绝不自动修改用户全局 PATH；非预期 Hook 异常静默放行并留痕，不阻断宿主会话
