<div align="center">

<img src="src-tauri/icons/icon.png" width="88" alt="SessionAtlas">

# SessionAtlas

**本地优先，只读汇聚多个 AI 编程助手的会话，用全文检索找回原话，用 AI 提炼经验，在局域网内 P2P 加密互备。**

[![CI](https://github.com/gugugaga008/session-atlas/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/gugugaga008/session-atlas/actions/workflows/ci.yml)
[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-0969da?logo=github)](https://github.com/gugugaga008/session-atlas/releases)
[![MIT](https://img.shields.io/badge/License-MIT-087f72)](LICENSE)
![macOS / Windows / Linux](https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-334155)

简体中文 | [English](README.en.md) · [下载发行版](https://github.com/gugugaga008/session-atlas/releases) · [反馈问题](https://github.com/gugugaga008/session-atlas/issues)

</div>

![搜索「缓存」，从不同 Agent 的命中片段打开右侧会话抽屉](docs/images/sessions-preview.png)

还记得讨论过「分页缓存」，却忘了在哪台电脑、哪个 Agent 里？输入关键词，点一下高亮片段，就能回到当时的提问、代码和验证结果。单机检索无需配对设备或配置模型。

## 核心功能

### 在一个地方查找五种 Agent 的记录

在「Agent 来源」检查自动发现的目录，按需启用各个子目录。SessionAtlas 直接只读访问原文件。

| Agent | 可用来源与查找方式 |
| --- | --- |
| Claude Code | 按项目浏览对话，可选接入文件历史。 |
| Codex | 同时检索当前与已归档会话，可选接入附件目录。 |
| Antigravity | 读取对话记录，按 Google 账号筛选，区分工作与个人项目。 |
| Pi | 索引本机会话，按项目、时间或关键词回看。 |
| DSH（DeepSeek Harness） | 浏览会话记录，单独控制附件目录是否接入。 |

### 从命中片段回到代码现场

- **查原话**。SQLite FTS5 支持中文、英文和代码标识符。按设备、Agent、项目或时间缩小范围，点击命中片段直达对应轮次。
- **读长对话**。在右侧抽屉快速核对上下文，或弹出独立预览窗。HTML 对话视图支持提问大纲、紧凑工具调用分组、代码高亮和红绿 Diff。
- **按文件反查**。只记得文件名时，按路径查找涉及它的历史会话，回看当时为什么改动。

### 把一次排查变成可复用的经验

在设置里接入 OpenAI Compatible、Anthropic、Gemini 或本地 Ollama。可按任务选择模型，并在发送前按规则自动脱敏。

- 为会话生成 AI 短标题，单独总结一次排查，或批量汇总多条会话。
- 选中相关会话发起临时聊天，沿引用回到原文。换电脑时生成接力上下文，带上已完成的工作和下一步。
- 从多次交流中提取偏好与经验卡片，审核后再采纳。按天或按周生成日报、周报。

### 在可信设备之间加密互备

在同一局域网或可互通的 Tailscale 网络中配对设备。Syncthing 通过设备证书验证双方身份，直接加密传输增量数据，无需部署云端服务器。每台电脑保留自己的原始会话，也能离线检索已收到的副本。

![两台设备从只读来源互相发送，分别存储对方的副本](docs/images/architecture.svg)

### 把历史记录带到其他工具

通过本地只读 MCP 服务让兼容客户端查询历史。需要在另一块屏幕上阅读时，可开启默认关闭的局域网只读 Web 视图，使用 PIN 或二维码访问。也可向独立目录导出 JSONL、Markdown、HTML，或用 CSV 整理会话清单。导出文件可能包含原文，分享前请检查内容。

## 界面预览

四张截图均来自实际构建的前端。会话、设备、路径和统计数据均为合成示例。

**独立阅读窗** · 从左侧提问大纲跳到关键轮次，展开工具调用，核对高亮代码。

![Codex 对话中的商品缓存示例、提问大纲与 TypeScript 代码](docs/images/transcript-detail.png)

**偏好与经验卡片** · 按类别筛选草稿，查看来源，编辑后采纳到正式卡片库。

![经验卡片审核、分类和来源](docs/images/ai-cards.png)

**来源与互备** · 查看五种 Agent 的只读来源、两台在线设备和远端副本占用空间。

![本机索引、远端备份与局域网连接概览](docs/images/devices-sync.png)

## 安装与快速开始

1. **安装应用**。在 [Releases](https://github.com/gugugaga008/session-atlas/releases) 选择与系统和处理器匹配的包，用同版 `.sha256` 清单核对下载。macOS 选 DMG 或应用 ZIP，Windows 选安装程序或便携 ZIP，Linux 选 DEB、AppImage 或便携 tar.gz。暂无对应发行包时可[从源码构建](#从源码构建)。
2. **找到第一条会话**。打开「Agent 来源」确认目录。索引建立后进入「会话索引浏览」，搜索最近用过的函数名，点击片段查看原文。
3. **按需连接第二台设备**。在「设备与互备」生成配对链接，在另一台设备上粘贴并选择归档目录。链接含一次性密钥，10 分钟内有效。只与可信设备配对。

macOS 构建使用 ad-hoc 临时签名。首次打开若被系统拦截，确认下载来源和校验值后，在「系统设置 → 隐私与安全性」选择「仍要打开」。

## 隐私与安全

- **原目录零写入**。不创建缺失的 Agent 目录，也不向来源写入标记、锁、索引或配置。
- **互备无需云端中转，应用不收集遥测**。可选更新检查只读取 GitHub 发行信息。使用远程 AI 时，所选内容会发送给你配置的模型服务。
- **AI 自动脱敏只作用于发送前的请求**。默认开启，可调整规则或为本地模型跳过。归档和设备互备保留原文。
- **模型 API Key 仅保存在本机**。配置文件使用 `0600` 权限，密钥不参与同步。

<details>
<summary><strong>底层架构与存储布局</strong></summary>

Tauri 2 / Rust 承载桌面窗口，TypeScript 渲染界面，Go 负责发现、解析、增量索引和管理 Syncthing。每台设备独立建立 SQLite FTS5 索引。

每个来源对应独立的 Syncthing 文件夹。源端使用 `sendonly` 和 `markerName="."`，以已有目录自身为标记，关闭自动规范化、权限和扩展属性同步。接收端使用 `receiveonly` 和 `ignoreDelete`，源端删除文件时保留已收到的副本。

默认归档目录位于用户主目录下的 `SessionAtlasArchive`。

| 路径 | 内容与同步范围 |
| --- | --- |
| `latest/<设备>/<来源>/` | 其他设备发来的原始副本。本机正文仍在 Agent 目录。 |
| `recovered/` | 迁移时无法确认重复的旧记录，参与只读索引和互备。 |
| `ai-meta/` | AI 标题、摘要、卡片和模板等派生文件，可按类别选择同步。 |
| `.sync/` | 本机证书、引擎状态、`sessions-index.db` 和 `ai-config.json`，整个目录排除在同步之外。 |

每台设备使用独立身份。主配置位于系统用户配置目录的 `SessionAtlas/config.json`，也可通过 `SESSION_ATLAS_CONFIG` 指定。

</details>

## 从源码构建

准备 Go 1.26+、Rust stable、Node.js 22.12+、npm 和 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。在目标系统的仓库根目录运行对应命令。

| 平台 | 命令 |
| --- | --- |
| macOS 12+，Apple Silicon / Intel | `bash scripts/build-macos.sh` |
| Windows x64，PowerShell 7 | `pwsh -File scripts/build-windows.ps1 -Target x86_64-pc-windows-msvc` |
| Linux x64 | `bash scripts/build-linux.sh` |

脚本准备 Syncthing、Go 后端和前端，将带版本号的安装包与校验清单写入 `release/`。Windows 已有同版本便携 ZIP 和安装程序时，追加 `-PackageOnly` 可校验文件并重新生成 SHA-256 清单。

Windows 使用[独立单文件安装器](docs/windows-installer.md)，不再打包 NSIS。运行 `SessionAtlas-v<版本>-windows-amd64-setup.exe` 可安装或原位升级；图形界面需要系统 WebView2。卸载请使用 Windows「设置 → 应用」，程序保留配置、索引和会话归档。

## 贡献与验证

请先阅读 [工程规范](AGENTS.md)。用临时配置、独立归档目录和合成会话复现问题，在 PR 中说明影响平台和验证结果。

```sh
(cd backend && gofmt -l . && go test -count=1 ./... && CGO_ENABLED=0 go build .)
(cd frontend && npm ci && npm run build && npm test)
```

确认 `gofmt` 无输出，前端没有直接向 `innerHTML` 赋值。按 [CI 工作流](.github/workflows/ci.yml) 准备两个临时 sidecar 后运行 `cargo test --manifest-path src-tauri/Cargo.toml`。用 `pwsh -File .github/scripts/version-artifacts.ps1 -ValidateOnly` 检查版本一致性。

## 开源协议

SessionAtlas 使用 [MIT 许可](LICENSE)。随包分发的 [Syncthing v2.1.7](https://github.com/syncthing/syncthing/tree/v2.1.7) 使用 MPL-2.0，详见[第三方许可证与作者声明](third-party/syncthing/)。
