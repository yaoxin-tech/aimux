# aimux 原生桌面端（Tauri 2）

`src-tauri/` 提供基于 **Tauri 2 + 系统 WebView** 的原生管理端外壳：单实例、系统托盘、无控制台黑窗启动本地服务、关闭窗口最小化到托盘。

**职责边界不变**：桌面壳只是管理界面。插件安装写入的是各宿主自身的 hook / 配置，由宿主直接执行 `aimux run <plugin> <command>`；退出或卸载桌面管理端都不会停用已安装插件。

## 环境要求

- Node.js >= 18（运行 aimux 服务）
- Rust 工具链（`rustup`，Windows 选择 `x86_64-pc-windows-msvc`）与 C++ 构建工具（Visual Studio Build Tools 勾选「使用 C++ 的桌面开发」）
- Windows 10/11 自带 WebView2；安装包已配置 `embedBootstrapper`，缺失时安装器会自动引导安装

> 仓库不会自动安装或修改全局 Rust / PATH 环境，请按需自行安装工具链。

## 开发与打包

### 统一操作页：aimux 桌面工作台（推荐）

双击仓库根目录 **`desktop-studio.cmd`**（或运行 `npm run studio:desktop`），会自动在浏览器打开本地操作页，把分散的启动、打包、发布脚本收拢到一个界面：

- **环境体检**：一屏检查 Node.js（≥18）、Rust MSVC 工具链、Git 工作区与未提交变更、GitHub 远程仓库、本地后端（:4783）与 Vite（:5173）状态。
- **本机启动**：一键启动「开发调试窗口」（后端 + Vite 热更新 + Tauri 原生窗口）、「零编译桌面窗口」（无需 Rust，关窗自动退出服务）或「仅本地后端」。
- **本地打包**：可选跳过测试，一键编译 MSI / EXE；直接展示本地制品目录完整路径（`src-tauri/target/release/bundle`）并列出已有产物及大小，支持在文件管理器中直接定位，或一键打开产物目录（尚未构建时自动创建目录）。
- **一键发布**：
  - **GitHub 远程**：卡片顶部可直接填写/更新（支持 `owner/repo`、HTTPS 或 SSH 地址，自动写入 `git origin` 并同步 `package.json` 的 `repository` 作为客户端默认更新源；目录尚未 `git init` 时会弹确认并一并初始化，不会自动提交或推送）。
  - **发布分支**：下拉列出本地与远程分支，默认当前分支；选择其他分支时，若工作区干净会自动切换（本地没有则基于 `origin/<branch>` 创建跟踪分支），选择非 `main`/`master` 分支时会显示醒目提示。
  - **标签（Tag）**：默认「新建标签」，按版本自动生成 `desktop-vX.Y.Z`（版本默认保持不变，也可选补丁/次版本/主版本 +1，仅递增根 `package.json`，内置插件运行时自动继承客户端版本）；也可选择**已有 `desktop-v*` 标签**——本地出包会检出该标签构建、完成后自动切回原分支，云端发布会推送该本地标签。**本地或远程已存在同名标签时不再中止，而是自动重打本地标签并强制覆盖远程同名标签**（适合同一版本反复迭代验证或重新触发云端构建）。
  - **网络重试与产物定位**：访问 GitHub（`git fetch` / `ls-remote` / `push`）遇到连接超时、DNS 解析失败、TLS 握手中断、连接重置等临时网络错误时，自动按 2s / 4s 退避重试（最多 3 次）；权限不足、仓库不存在或分支落后等确定性错误立即中止并给出指引。任务完成后工作台会直接展示本地制品目录路径，云端制品地址见 Release 页。
  - **云端构建状态跟踪与打包日志回显**：标签推送成功仅表示「已触发云端构建」（约 5–15 分钟），不代表已发布完成。工作台会在推送后自动查询 `desktop-build` 工作流状态（也可点击「刷新状态」手动查询，打开页面时若已配置远程也会自动恢复最近一次构建状态）：
    - 发布卡片内实时显示各步骤进度胶囊（✓ 已完成 / ● 进行中 / ○ 等待中），每 15 秒自动刷新；
    - **云端步骤变化与打包日志直接追加到下方统一的「任务日志」控制台**（本地推送日志 → 云端构建分隔线 → 步骤变化 → 打包输出），采用增量追加不重复刷屏，自动滚动到底部，可直接使用控制台的「复制日志 / 清空显示」；
    - 构建成功默认展示日志尾部（编译、清单生成、上传 Release 等），构建失败自动提取错误摘要与失败步骤，点击卡片上的「完整日志」可切换输出全部内容（重新拉取 / 切换模式会作为新日志块追加到任务日志末尾）。读取日志时仅在内存中使用 `GITHUB_TOKEN` / `GH_TOKEN` 或本机 `git credential fill` 的 GitHub 凭据（凭据绝不打印或下发浏览器）；若无凭据或权限不足，则优雅降级为步骤进度与 Actions 直达链接。
  - 支持「预演检查」（不修改任何文件）、二次确认后「发布到 GitHub」，以及「本地出包并生成更新清单」（自定义 HTTPS 下载前缀，同样默认不改版本号）。
- **实时任务日志**：增量滚动输出，支持一键停止当前任务、复制日志、清空显示与打开日志目录；刷新页面不会丢失正在运行任务的状态。

> **工作台安全边界**：仅绑定 `127.0.0.1`（默认端口 4785，被占用时自动回退随机端口）；启动时生成一次性随机令牌，所有 `/api/*` 请求校验 `x-aimux-studio-token` 与 loopback `Host` 头（防跨站请求与 DNS rebinding），页面启用严格 CSP（禁止内联脚本）；单任务互斥避免 Cargo 锁竞争与 Git 并发写；「停止任务」只终止工作台自己启动的子进程树，绝不触碰其他进程，也不修改任何全局环境变量。

### 独立一键脚本（Windows）

习惯终端或脚本化操作时，仓库根目录仍保留三个独立脚本：

- **`dev-desktop.cmd`（一键本地启动）**：自动检查 Node 与 Rust MSVC 工具链、补齐缺失依赖，**先启动本地后端（127.0.0.1:4783）**，再启动 Vite 热更新 + Tauri 调试窗口。首次运行 Cargo 编译依赖需要几分钟，此期间浏览器打开 `http://localhost:5173` 也能正常调用接口；Rust 就绪后窗口直接加载 `localhost:5173` 并保留前端热更新。
- **`build-desktop.cmd`（一键打包）**：自动检查环境、补齐依赖，先运行全量测试（加 `--skip-tests` 可跳过），再构建前端、暂存运行时并编译安装包，结束后打印 `.exe` / `.msi` 的完整路径与大小。
- **`release-desktop.cmd`（一键发布）**：默认保持当前版本号发布；显式指定 `patch` / `minor` / `major` 时才递增版本并同步内置插件，或加 `--local` 本地出包（详见下文「公网发布、下载、安装与自动升级」）。

> **不想等 Rust 编译**：双击根目录 **`aimux-desktop.vbs`**（或在桌面双击 `aimux` 快捷方式）即可零编译打开独立桌面窗口（Edge/Chrome `--app` 模式，无地址栏与控制台黑窗）。页面每 3 秒通过 `POST /api/desktop/heartbeat` 保活，关闭窗口约 10 秒后本地后台服务自动退出。
>
> **Windows 测试提示**：`ui/vitest.config.ts` 将 Vitest `pool` 设为 `threads`（纯内存 `MessageChannel` 传递模块），避免默认 `forks` pool 向磁盘写入无扩展名缓存文件时被部分终端安全软件拦截（`UV_UNKNOWN`）。

若刚装完 Rust 但未重开终端，脚本会自动尝试当前用户的 `%USERPROFILE%\.cargo\bin`（仅对本次会话生效，不修改全局 PATH）。

> **国内网络提示**：如果 `cargo` 长时间停在 `Updating crates.io index`、CPU 几乎为 0 且不生成 `src-tauri/Cargo.lock`，通常是到 `static.crates.io`（Fastly CDN）的连接 stalled。可在仓库根目录新建 `.cargo/config.toml`（已默认加入 `.gitignore`，不影响全局与其他贡献者）配置稀疏镜像，例如 `rsproxy.cn`：
>
> ```toml
> [source.crates-io]
> replace-with = 'rsproxy-sparse'
> [source.rsproxy-sparse]
> registry = "sparse+https://rsproxy.cn/index/"
> ```
>
> 修改前先结束卡住的 `cargo` 进程，避免旧进程占用 `.package-cache` 锁。

### 手动命令

```bash
npm install              # 安装根目录 @tauri-apps/cli（仅开发依赖，不影响运行时零依赖）
npm --prefix ui ci       # 安装前端依赖

npm run dev:desktop      # 生成图标 + 启动 Vite 与 Tauri 调试窗口
npm run build:desktop    # 构建 ui/dist → 暂存 Node 运行时 → 编译并产出安装包
```

打包产物位于：

- NSIS 安装器：`src-tauri/target/release/bundle/nsis/aimux_<version>_x64-setup.exe`
- MSI 安装包：`src-tauri/target/release/bundle/msi/aimux_<version>_x64_en-US.msi`

安装器默认采用 **currentUser** 模式（安装到当前用户目录，无需管理员提权），并通过 `bundle.windows.nsis.installerIcon` / `uninstallerIcon` 显式使用 `icons/icon.ico` 作为安装包与卸载程序图标（未配置时 Tauri 会回退到默认图标）。在 GitHub 仓库中也可通过 `.github/workflows/desktop-build.yml` 手动触发或打 `desktop-v*` 标签构建 Windows 安装包。

## 公网发布、下载、安装与自动升级

桌面端名称为 **`aimux`**，提供两种 Windows 安装包（产物均在 `src-tauri/target/release/bundle/`）：

- **NSIS 安装器**：`nsis/aimux_<version>_x64-setup.exe`（默认推荐，currentUser 安装，支持自动升级）
- **MSI 安装包**：`msi/aimux_<version>_x64_en-US.msi`（适合企业分发，同样支持自动升级）

无论选择哪种托管方式，自动升级都依赖一份 **`desktop-manifest.json`** 更新清单。仓库已提供零依赖生成脚本 `scripts/build-desktop-manifest.mjs`，会同时收集本地已构建的 NSIS / MSI 安装包，分别计算 SHA256 并提取 `CHANGELOG.md` 当前版本要点：

```json
{
  "version": "0.1.0",
  "notes": ["新增 · …", "修复 · …"],
  "nsis": {
    "url": "https://…/aimux_0.1.0_x64-setup.exe",
    "sha256": "<64 位小写十六进制>",
    "size": 12817408
  },
  "msi": {
    "url": "https://…/aimux_0.1.0_x64_en-US.msi",
    "sha256": "<64 位小写十六进制>",
    "size": 12100000
  }
}
```

### 方案 A：GitHub Releases（推荐，零服务器成本）

仓库内置 `.github/workflows/desktop-build.yml`，打标签即可自动完成「全量测试 → 构建 MSI/EXE → 生成 `desktop-manifest.json` → 发布 Release」。

#### 一键发布（默认保持当前版本，按需递增）

首次使用前，确保已关联 GitHub 远程仓库（在 Desktop Studio「一键发布」卡片顶部的「GitHub 远程」输入框中直接填写 `owner/repo` 即可一键完成，无需敲命令；或手动执行 `git remote add origin …`）。若 `package.json` 未填 `repository`，脚本会自动从 `origin` 识别并写回：

```bash
git remote add origin git@github.com:<owner>/<repo>.git
```

之后双击根目录 **`release-desktop.cmd`**，或在终端运行：

```bash
# 保持当前 package.json 版本不变，交互确认后打标签并推送
release-desktop.cmd

# 显式选择递增档位：补丁 +1（如 0.1.0 → 0.1.1）/ 次版本 +1 / 主版本 +1
release-desktop.cmd patch
release-desktop.cmd minor

# 预演检查（不修改任何文件）
release-desktop.cmd patch --dry-run

# 跳过确认直接发布（适合自动化）
release-desktop.cmd patch --yes
```

脚本会自动完成：体检（工作区是否干净、是否落后远程）→ **仅当显式指定 `patch` / `minor` / `major` 时才递增根 `package.json` 版本**（内置插件运行时自动继承客户端版本，`plugin.json` 无需维护 `version`）→ 提交变更 → 打 `desktop-vX.Y.Z` 标签 → 推送分支与标签。若本地或远程已存在同名标签，脚本会提示并将本地旧标签重打到当前提交、使用 `--force` 覆盖远程同名标签（版本号保持不变，不会隐式 +1），同时 GitHub 临时网络故障会自动退避重试（最多 3 次）。推送后 GitHub Actions 自动构建并发布（同名 Release 的附件会同步更新），终端末尾会打印 Actions 进度、云端 Release 地址与本地制品目录（`src-tauri/target/release/bundle`）。

> 也可以手动打标签：`git tag desktop-v0.6.1 && git push origin desktop-v0.6.1`，或在 GitHub **Actions → desktop-build → Run workflow** 手动触发（产物在该次运行的 Artifacts 中）。

发布完成后，GitHub 会自动提供**永久指向最新正式版的固定下载地址**（将 `<owner>/<repo>` 换成你的仓库）：

- 安装包：`https://github.com/<owner>/<repo>/releases/latest`
- 更新清单：`https://github.com/<owner>/<repo>/releases/latest/download/desktop-manifest.json`

#### 本地一键出包（不推送 Git）

如果希望在本机直接产出安装包与更新清单（例如配合自有服务器分发或本地测试），运行：

```bash
# 保持当前版本号不变，跑全量测试、构建 MSI/EXE 并生成指向公网地址的更新清单
release-desktop.cmd --local --base-url https://downloads.example.com/aimux

# 需要同时升版本再本地出包时，显式加上 patch / minor / major
release-desktop.cmd --local patch --base-url https://downloads.example.com/aimux
```

### 方案 B：自有 HTTPS 服务器 / 对象存储（OSS / COS / S3 + CDN）

适合国内公网加速或私有化分发：

1. 执行 `release-desktop.cmd --local --base-url https://你的域名/aimux`（或先 `build-desktop.cmd` 再 `npm run manifest:desktop -- --base-url https://你的域名/aimux`）。
2. 将 `src-tauri/target/release/bundle/nsis/*.exe`、`src-tauri/target/release/bundle/msi/*.msi`（至少其一）与生成的 `src-tauri/target/release/bundle/desktop-manifest.json` 上传到同一 HTTPS 目录即可。

### 客户端如何发现并安装升级

**零配置（GitHub Releases）**：只要在 `package.json` 中声明了 GitHub 仓库地址（支持 `"github:owner/repo"`、`"owner/repo"` 简写需带 `github:` 前缀，或完整的 `https://github.com/owner/repo(.git)`），打包出的客户端会**自动推导**默认更新清单地址 `https://github.com/<owner>/<repo>/releases/latest/download/desktop-manifest.json`，无需每个用户手动配置：

```bash
npm pkg set repository="github:<owner>/<repo>"
```

**自定义更新源（自有服务器 / 内网镜像）**：也可通过以下任一方式覆盖默认地址：

- 用户配置文件 `%USERPROFILE%\.aimux\config.json`：
  ```json
  {
    "updates": {
      "desktopManifestUrl": "https://downloads.example.com/aimux/desktop-manifest.json"
    }
  }
  ```
- 或进程环境变量：`AIMUX_DESKTOP_MANIFEST_URL`。

若以上均未配置（仓库未声明 GitHub `repository` 且未填配置），维护页会中性提示「未配置桌面更新清单」，不会请求任何外部服务器。

升级流程的安全边界：

1. 仅允许 **HTTPS** 清单与安装包地址（本机回环调试除外）；
2. 桌面安装版（无论通过 Tauri 窗口还是浏览器访问本地服务）在「更新与维护」中只展示 Windows 桌面安装包更新，不显示 npm `latest` 通道或 `git pull` 提示；
3. 客户端通过 sidecar 注入的 `AIMUX_DESKTOP_EXE` 同目录 `uninstall.exe` 及注册表卸载项识别当前安装方式（NSIS / MSI），优先下发同类型安装包，避免 NSIS 与 MSI 混装出两份客户端；
4. 发现新版本后，由用户点击「下载并安装」并二次确认；下载过程边下边算 **SHA256**，与清单不一致立即删除 `.part` 文件并中止；
5. 校验通过后唤起 NSIS 安装器（`aimux_*-setup.exe`）或 Windows `msiexec`（`aimux_*.msi`）并退出管理端完成覆盖安装；`AIMUX_HOME`（插件、宿主配置、日志与偏好）完整保留，已安装插件由宿主独立运行，不受升级影响。

### Windows SmartScreen 提示

未购买 OV/EV 代码签名证书时，他人首次运行 MSI/EXE 可能看到「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可正常安装（currentUser 模式无需管理员权限）。若后续拥有代码签名证书，可在 `tauri.conf.json` 的 `bundle.windows` 中配置 `certificateThumbprint` 进行签名。

## 运行原理

1. `npm run prepare:desktop` 将 `bin/`、`src/`、`plugins/`、`examples/` 与 `ui/dist/` 暂存到 `src-tauri/resources/aimux/`，并写入独立的 `"type": "module"` 的 `package.json`（保留 `repository` 以推导默认 GitHub Releases 更新清单地址），确保脱离仓库目录后仍作为 ESM 运行并能零配置检查更新。
2. 桌面壳启动时先显示本地 `boot.html` 启动页，同时拉起 `node <resources>/aimux/bin/aimux.js dashboard --port 4783 --no-open`（Windows 使用 `CREATE_NO_WINDOW`，不弹黑窗，并注入 `AIMUX_DESKTOP_SHELL=1` 与 `AIMUX_DESKTOP_EXE` 标识桌面安装形态）。注意 Windows 上 Tauri 的 `resource_dir()` 返回 exe 所在目录，因此入口解析会依次检查 `<exe_dir>/resources/aimux/bin/aimux.js`（Windows 安装布局）、`<resource_dir>/aimux/bin/aimux.js`（macOS/Linux）及开发目录 `bin/aimux.js`。
3. Rust 后台线程持续读取 stdout/stderr（防止管道缓冲写满阻塞服务），解析 `aimux dashboard: http://127.0.0.1:<port>` 并通过 `GET /api/health` 确认 HTTP 就绪后再导航主窗口；若 4783 已有健康的 aimux 服务则直接复用，被其他程序占用时自动回退到空闲端口。启动失败或服务进程意外退出时停留在 `boot.html` 恢复页，可一键重启、查看日志或退出，不会露出浏览器默认的 `ERR_CONNECTION_REFUSED` 页面。
4. 界面偏好（主题、侧栏模式、密度、内容宽度、动效）与常用 UI 状态（新手引导标记、版本已读、最近命令、剪贴板忽略、托盘错误已读时间戳、接入矩阵隐藏列）通过 `get_ui_prefs` / `set_ui_prefs` 原子写入 `%APPDATA%\com.aimux.desktop\ui-prefs.json`（带字段白名单校验），避免端口变化导致 WebView `localStorage` 丢失；普通浏览器访问时自动回退到 `localStorage`。原生 DWM Mica 主题随保存的外观偏好同步切换。
5. 全局唤起快捷键与快速启动器：在「设置 → 桌面集成 → 全局唤起快捷键」点击「更改」后录制框自动聚焦，直接按下新组合键即可保存；若组合键被系统或其他工具（如 PowerToys Run）占用，录制框会保留并显示冲突原因，按 `Esc` 或保存成功后焦点返回「更改」按钮。从快速启动器选择页面会通过 hash 路由（`#/<route>`）唤起主窗口；启动器窗口失焦后延迟复查焦点再自动隐藏，避免主窗口切换时误关。

### 可选环境变量（仅作用于桌面壳进程）

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `AIMUX_NODE` | Node 可执行文件路径（目标机器无全局 Node 时指向便携版 `node.exe`） | `node` / `node.exe` |
| `AIMUX_CLI_ENTRY` | 自定义 `aimux.js` 入口路径 | 安装包资源目录或仓库 `bin/aimux.js` |
| `AIMUX_DASHBOARD_PORT` | 首选 loopback 端口 | `4783` |

## 安全边界

- WebView 不开启 `withGlobalTauri`，未授予任何 shell / fs / http 插件权限；前端仅能通过 `capabilities/default.json` + `permissions/dashboard.toml` 调用 19 个白名单自定义命令（窗口控制、界面偏好读写、服务重启、快速唤起、剪贴板读取、显式触发协议/自启/快捷键设置等）。
- 发布模式下控制台加载自 `http://127.0.0.1:<port>`（Tauri 2 归类为远程源），因此 capability 显式声明 `remote.urls: ["http://127.0.0.1:*", "http://localhost:*"]`；外部网页源无法调用任何桌面命令（有 Rust 单测覆盖）。
- CSP 禁止 `unsafe-eval`、外部脚本与 `object-src`，仅允许连接本机 loopback 端口（插件数据页 iframe 仅允许 `http://127.0.0.1:*`）。
- 所有写操作仍走原有 `POST /api/*` + `x-aimux-request` 校验，桌面壳不绕过任何安装确认、备份与回滚机制。

## 图标

`npm run icons:desktop` 使用纯 Node（`zlib` + 4x 超采样 SDF 渲染）生成多分辨率 PNG 与 Windows `.ico` 品牌图标（深空靛紫渐变底托 + 立体白色 Mux 回环 + 青色能量核心，与应用内侧栏及启动页 Logo 一致），并同步输出 `ui/public/favicon.png`，无需额外图像处理依赖。
