# SessionAtlas

SessionAtlas 是一款面向 macOS、Windows 和 Linux 的桌面工具。你可以在本机搜索、预览和导出多种 Agent 的会话，也可以让局域网中的设备互相备份。应用使用 Tauri 2、Rust、Go 和 TypeScript，传输由 Syncthing 提供。

[项目主页](https://github.com/gugugaga008/session-atlas) · [下载发行版](https://github.com/gugugaga008/session-atlas/releases) · [反馈问题](https://github.com/gugugaga008/session-atlas/issues)

## 快速开始

1. 在「来源」确认已发现的目录，等待索引完成后前往「会话」搜索记录。原始会话目录只读。
2. 如需互备，在两台设备上分别安装 SessionAtlas，选择各自的归档目录，再通过配对链接连接。原文会传给配对设备，请只配对可信设备。
3. 可在设置中匿名检查公开 Release。应用只获取版本信息，安装包由你自行下载。

## 互备架构

每台设备保留自己的原始记录，只接收其他设备的备份副本。

![局域网互备架构：本机只读索引，备份目录只存对方](docs/images/architecture.svg)


## 数据模型

**本机只读直连和建索引，不复制本机正文；备份目录只接收其他设备。**

设备 A：本机 Agent 原目录 + `latest/B/<来源>/`。
设备 B：本机 Agent 原目录 + `latest/A/<来源>/`。

Go 对配置来源做元数据扫描，每15秒重建路径索引；Syncthing 直接从各 Agent 原目录增量发送。每个来源独立为一个同步文件夹，拥有者 sendonly，其他设备 receiveonly，不接收远端对本机源文件的修改。接收目录设置 ignoreDelete，源端删除不传播为接收端删除。

原目录以现有目录自身作为 marker（markerName="."），关闭 autoNormalize、权限及扩展属性同步，不创建默认 .stfolder，不在原目录创建或更新内容。缺失的原目录不注册，不由程序创建。实际接收目录的 .stfolder 等元数据只位于备份目录内。

## 本机索引

本机 `.sync/sessions-index.db`（SQLite + FTS5，绝不参与 Syncthing 同步）由每台设备基于「本机只读原目录 + `latest/` 远端副本」独立构建与增量维护，支撑全文关键词检索、片段高亮与长对话分页加载（同时保留 `.sync/file-index.json` 兼容）。

- 本机条目指向 Agent 的原目录（绝对只读）。
- 远端条目指向 `latest/<设备>/<来源>/`。
- `.sync/agentsview-sources.toml` 是可供接入 AgentsView 的来源配置模板，不自动修改现有 AgentsView 配置。

## 用户流程

已有设备生成配对链接；新设备粘贴链接、选择本机备份目录、加入。链接10分钟有效，包含自动生成的局域网地址与一次性密钥，不应公开发布。配对HTTPS证书指纹固定在邀请链接中，实际文件同步使用Syncthing双向设备证书认证。

配对完成后同一局域网自动增量同步与重连。关闭主窗口默认最小化到托盘（可在设置中改为直接退出），托盘“退出”停止服务。可在设置中开启开机自启（Windows 写入 `HKCU\...\Run` 注册表，macOS 使用 LaunchAgent，Linux 使用 autostart desktop 文件）。不使用公网发现、公共中继、NAT映射、自动升级、使用统计或崩溃上传；检查更新仅获取 GitHub Release 元数据对比版本号，不自动下载。

Windows 首次提示防火墙时允许专用网络。访客 Wi-Fi 的设备隔离可能阻止互联。

## 存储与迁移

默认归档目录为用户主目录下的 `SessionAtlasArchive`。配置文件位于系统用户配置目录的 `SessionAtlas/config.json`。可通过 `SESSION_ATLAS_CONFIG` 指定独立配置文件，程序也能识别可执行文件旁的 `config.json`。

- `latest/`：只保存其他设备收到的文件（原样增量互备，绝不脱敏）。
- `recovered/`：迁移时发现原位置已不存在或内容不能确认重复的唯一旧记录。保留它们是为了避免丢失用户数据，不是继续复制本机记录；这些记录也会只读索引和发送给其他设备。
- `ai-meta/`：按条目拆分的细粒度 AI 派生产物（`titles/`、`summaries/`、`cards/`、`templates/`），通过 Syncthing 独立文件夹 `session-atlas-ai-meta-v1` 在配对设备间增量同步；具体同步项通过 `ai-meta/.stignore` 在设置中独立开关，**绝不包含任何模型 API Key**。
- `.sync/`：隐藏的证书、内部控制、引擎索引、SQLite 全文索引库（`sessions-index.db`）和本机 AI 模型配置（`ai-config.json`，`0600` 权限）。绝不同步，也不得复制给另一台设备当作新身份。
- 原始 Agent 目录：本机正文的实际位置，工具绝对只读。

更换归档目录时，应用复制已接收的副本与恢复记录，保留原目录。请为每台设备生成独立身份。

## 本地构建

安装 Go 1.26+、Rust stable、Node.js 22.12+、npm 和对应系统的 [Tauri 构建依赖](https://v2.tauri.app/start/prerequisites/)。在仓库根目录执行对应命令。

| 系统 | 命令 | 产物 |
| --- | --- | --- |
| macOS 12+ | `bash scripts/build-macos.sh` | DMG 和应用 ZIP，支持 Apple Silicon 和 Intel，采用临时签名 |
| Windows | `pwsh -File scripts/build-windows.ps1 -Target x86_64-pc-windows-msvc` | NSIS 安装程序和便携 ZIP |
| Linux amd64 | `bash scripts/build-linux.sh` | DEB、AppImage 和便携 tar.gz |

脚本准备 Syncthing v2.1.7、Go 后端和前端，再构建桌面应用。产物和校验清单位于 `release/`，例如 `SessionAtlas-v0.5.5-Windows-amd64-setup.exe`。

## 贡献与验证

提交前请阅读 [工程规范](AGENTS.md)。用临时配置、临时归档目录和合成会话复现问题。PR 请说明改动、影响平台与测试结果。

```sh
(cd backend && gofmt -l . && go test ./... && CGO_ENABLED=0 go build .)
(cd frontend && npm ci && npm run build && npm test)
```

按 [CI](.github/workflows/ci.yml) 准备目标架构的两个临时 sidecar 后执行 `cargo test --manifest-path src-tauri/Cargo.toml`。运行桌面应用时请使用平台脚本生成的真实二进制。安装 PowerShell 后可运行 `pwsh -File .github/scripts/version-artifacts.ps1 -ValidateOnly` 核对版本。

向 `main` 推送提交或提交以 `main` 为目标分支的拉取请求时，CI 会自动运行。推送匹配 `v*` 的标签会自动触发 [Release](.github/workflows/release.yml) 发布。

两个工作流都支持通过 `workflow_dispatch` 手动触发。手动运行 Release 时默认只上传构建产物，如需发布，请勾选 `publish_release` 并填写与版本匹配的 `release_tag`。

## 开源协议

SessionAtlas 采用 [MIT](LICENSE) 协议。随包分发的 [Syncthing v2.1.7](https://github.com/syncthing/syncthing/tree/v2.1.7) 采用 MPL-2.0，原始许可证和作者声明见 [third-party/syncthing](third-party/syncthing/)。
