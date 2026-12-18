# 发布与更新 SOP（双轨）

aimux 的更新分两条轨，节奏互相独立：

| 轨道 | 产物 | 发布渠道 | 用户侧命令 |
|---|---|---|---|
| **客户端** | npm 包 `aimux` | npm registry（公开或内网镜像） | `aimux update` / 面板「现在更新」 |
| **插件** | 静态目录（`index.json` + `plugins/*.zip`） | 任意静态托管（GitHub Pages / 内网 nginx / 对象存储） | `aimux repo refresh && aimux repo update <id>` |

设计原则：**零运维**——插件仓库只是一个静态目录，不需要任何服务端进程；客户端按约定拉取、校验、安装。

角色分离：`aimux` 客户端（CLI + 面板）面向插件**使用者**；打包发布是仓库**维护者**的事，单独走维护者工具 **`aimux-repo`**（随同一 npm 包安装的第二个命令；从源码运行则是 `node bin/aimux-repo.js`）。两者共用同一份校验与 zip 契约代码，保证产出的仓库与消费端读取规则永不漂移。

---

## 一、客户端发布（npm）

### 发布前检查单

1. **替换官方插件仓库占位地址**：`src/client/repos.js` 顶部 `OFFICIAL_REPO_URL` 指向你托管的 index.json（见下文「二」）。这是新用户开箱即用的官方源。
2. **写 CHANGELOG.md**：`## [未发布]` 下的内容整理成新版本段落（格式 [keep a changelog](https://keepachangelog.com/zh-CN/1.1.0/)）。面板会拉取并展示该文件作为更新说明（仅公开 registry 时；内网镜像无 unpkg 可配内部等价物）。
3. **版本号**：`npm version patch|minor|major`（自动改 package.json 并打 tag）。
4. **名字占用**（首次）：`npm view aimux` 确认未被占用；被占用就改名并同步改 bin/文档。
5. `npm publish --dry-run` 检查 files 白名单（应含 bin/、src/、plugins/、skills/、CHANGELOG.md、README.md）。

### 发布

```bash
# 正式版（latest 通道，所有用户可见）
npm publish

# 灰度版（beta 通道——tag 为 prerelease 的版本不会被 latest 用户看到）
npm version 0.7.0-beta.1 --no-git-tag-version
npm publish --tag beta
```

用户侧对应关系：

| 用户配置 | 看到的版本 |
|---|---|
| `updates.channel = "latest"`（默认） | `npm publish` 的 latest |
| `updates.channel = "beta"` | beta dist-tag |

### 内网镜像

公司内部发布到内网 registry（如 Verdaccio / Nexus）后，用户在 `updates.registryUrl` 配置内网地址即可（面板「设置 → 更新」或手改 `~/.aimux/config.json`）。`aimux update` 会自动带 `--registry`。

### 事故处理

- 发错版本：`npm deprecate aimux@<坏版本> "此版本有问题，请升级到 <修复版本>"`（不 unpublish，避免 72h 规则反噬依赖方）。
- 坏版本已装到用户机器：客户端升级有 hook 重启提示；若坏在插件接口，发修复版并在 CHANGELOG 里写明。

---

## 二、插件仓库发布（静态目录）

### 打包

```bash
# 单插件目录（或父目录含多个插件子目录）
aimux-repo build ./my-plugin

# 指定输出与仓库名（默认输出到 <dir>/repo-dist）
aimux-repo build ./plugins --out ./repo-dist --name "官方仓库"

# 打包时顺手完成两件易忘的事：
aimux-repo build ./my-plugin --min-client 0.7.0 --notes "修复灰度合并问题；新增 xx 支持"
#   --min-client：打包前写回每个插件的 plugin.json（engines.aimux = ">=0.7.0"），
#                 随 zip 分发并推导进 index——不用手改清单文件
#   --notes：版本更新信息（；分隔），写进 index 条目，用户升级时可见
```

- **地址不用设**：index.json 里包地址是相对路径（`plugins/…`），跟随上传后的托管地址。
- **留空 `--notes` 则不携带更新说明**，避免旧说明挂在新版本上。

产物：

```
repo-dist/
├── index.json                      # 插件清单（含 sha256、minClient）
└── plugins/
    ├── my-plugin-1.2.0.zip         # STORED zip，可复现字节
    └── other-0.3.1.zip
```

构建做了什么：校验每个 `plugin.json`（id/名称/版本/入口存在）→ 零依赖打 STORED zip → 计算 sha256 → **合并**进 index.json（不覆盖没参与本次构建的条目）→ 从 `engines.aimux` 自动推导 `minClient` → 清理过期 zip。index.json 过的是与消费侧**同一个** `validateIndex`，过不了校验不会写盘。

**发现层字段**（可选）：

- `tags`：写在 plugin.json 里（≤8 个、每个 1-24 字符），构建自动透传进 index 条目——用户在市场点标签 chip 即按标签筛选。
- `featured`：**维护者策展标记，只存在于 index.json**（手改条目加 `"featured": true`），不从 plugin.json 生产——避免作者自封；构建跨合并保留既有值，不会丢。市场中 ★精选 置顶。

### 托管

整个 `repo-dist/` 目录原样上传任意静态托管，拿到 `index.json` 的 URL 即可：

| 方式 | 做法 |
|---|---|
| GitHub Pages | 仓库开 Pages，`index.json` 地址形如 `https://<org>.github.io/<repo>/index.json` |
| 内网 nginx | `scp -r repo-dist/ srv:/var/www/aimux-repo/`，地址 `http://repo.internal/aimux-repo/index.json` |
| 对象存储 | 上传后开静态网站/公开读 |
| 临时验证 | `aimux repo add /path/to/repo-dist` 直接吃本地目录（Windows 下 `D:\path\to\repo-dist` 同样），无需起服务 |

zip 与 index.json **必须同域同目录**（index 里的 `url` 是相对路径 `plugins/<file>`）。

### 用户安装

```bash
aimux repo add https://example.com/aimux-repo/index.json
aimux repo list                 # 浏览
aimux repo install <id>         # 安装（自动校验 sha256 与 minClient）
```

`minClient` 不满足时用户会看到「需 aimux≥X——先 aimux update 升级客户端」，而不是装上跑坏。

### 更新插件

1. 改插件代码，`plugin.json` 里 `version` 加一。
2. 再跑一次 `aimux-repo build`（同输出目录）——index.json 合并更新，旧 zip 自动清理。
3. 上传覆盖整个目录。用户在 6h 自动刷新或 `aimux repo refresh` 后看到更新。

### 灰度（beta 渠道）

```bash
# 前提：该插件已构建过基础版本
aimux-repo build ./my-plugin --out ./repo-dist --channel beta   # plugin.json 里是 1.3.0-beta.1
```

渠道版本写进 index 条目的 `channels.beta`，**不动**基础版本——latest 用户无感知，`updates.channel = "beta"` 的用户看到灰度版。验证完把版本转正，正常构建一次基础版即可。

### 事故处理

- 某个插件版本有严重问题：重新构建并上传一个回退版本（把 `version` 改成修复版、内容用旧代码），或直接从 index.json 删掉该条目（已安装用户不受影响，只是看不到新版本）。
- 用户侧自救：`aimux rollback <pluginId>`（每次覆盖安装前客户端自动归档旧版，保留 3 代）。
- 不要原地改已发布的 zip 却不改版本号——sha256 不匹配会让所有新安装失败（这是特性不是缺陷：防止供应链投毒）。

---

## 三、官方默认源（产品侧）

- 首次启动自动种子官方仓库（`OFFICIAL_REPO_URL`），用户可删，删了不会复活。
- 内网分发时可在 `updates.officialRepo` 配置覆盖为内网镜像地址。
- 官方源与客户端同生命周期：发客户端前确认官方源可用，否则新用户首启日志会有一条刷新失败（不影响使用，下次自动重试）。
