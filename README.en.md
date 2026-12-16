<div align="center">

<img src="src-tauri/icons/icon.png" width="88" alt="SessionAtlas">

# SessionAtlas

**A local-first, read-only workspace for your AI coding sessions. Search full transcripts, distill lessons with AI, and back up across devices with encrypted LAN P2P transfer.**

[![CI](https://github.com/gugugaga008/session-atlas/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/gugugaga008/session-atlas/actions/workflows/ci.yml)
[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-0969da?logo=github)](https://github.com/gugugaga008/session-atlas/releases)
[![MIT](https://img.shields.io/badge/License-MIT-087f72)](LICENSE)
![macOS / Windows / Linux](https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-334155)

[简体中文](README.md) | English · [Download releases](https://github.com/gugugaga008/session-atlas/releases) · [Report an issue](https://github.com/gugugaga008/session-atlas/issues)

</div>

![Cache search results from five agents with the selected conversation open in the preview drawer](docs/images/sessions-preview.png)

Remember discussing a pagination bug, but forgot which agent or computer you used? Search for the cache key and click a highlighted match to revisit the question, code, and test results. Local search works without a model or a second device.

## Features

### Search five coding agents in one place

Review the directories SessionAtlas discovers under **Agent Sources** and choose which ones to include. SessionAtlas reads the original files in place.

| Agent | What you can access |
| --- | --- |
| Claude Code | Browse conversations by project and optionally include file history. |
| Codex | Search current and archived sessions together. Attachments are a separate source. |
| Antigravity | Filter conversations by Google account to separate work and personal projects. |
| Pi | Find local sessions by project, date, or keyword. |
| DSH (DeepSeek Harness) | Browse sessions and choose whether to include the attachments directory. |

### Jump from a match to the code

- **Find the exact turn.** SQLite FTS5 indexes Chinese and English text and code identifiers. Narrow results by device, agent, project, or date, then click a snippet to jump to the matching turn.
- **Read long conversations.** Check context in the right-hand drawer or open a separate window. The HTML chat view includes a prompt outline, grouped tool calls, syntax highlighting, and red/green diffs.
- **Start with a file.** Search by path to find sessions that touched a file and recover the reasoning behind a change.

### Turn past work into reusable guidance

Connect an OpenAI-compatible endpoint, Anthropic, Gemini, or a local Ollama model. Choose a model for each task and configure automatic redaction before sending requests.

- Generate short titles, summarize a debugging session, or combine several sessions into one report.
- Ask questions in a temporary chat across selected sessions. Follow citations back to the source or generate a handoff with progress and next steps for another device.
- Extract preferences and lessons as draft cards. Review them before adding them to your library, or generate daily and weekly digests.

### Back up directly between trusted devices

Pair computers on the same LAN or a reachable Tailscale network. Syncthing authenticates both devices with certificates and encrypts incremental transfers. No cloud server is required. Each computer keeps its originals and can search received copies offline.

![Two devices read their own sources and keep backup copies of each other's sessions](docs/images/architecture.svg)

### Use your history in other tools

Query sessions from an MCP client through the local read-only server. To read on another screen, enable the optional LAN web viewer and connect with a PIN or QR code. The viewer is off by default. Export to a separate directory as JSONL, Markdown, or HTML, or create a CSV inventory. Review exports before sharing because they can contain original text.

## Gallery

All four screenshots show the production frontend with synthetic conversations, devices, paths, and statistics.

**Standalone reader** · Navigate by prompt, expand a group of tool calls, and inspect highlighted code.

![A Codex discussion about product caching with a prompt outline and TypeScript example](docs/images/transcript-detail.png)

**Preferences and experience cards** · Filter drafts by category, check their sources, and edit them before approval.

![Draft cards with category filters, source links, and approval controls](docs/images/ai-cards.png)

**Sources and backups** · Check five read-only sources, two connected peers, and the space used by remote copies.

![Overview of local files, remote backups, and LAN connectivity](docs/images/devices-sync.png)

## Quick start

1. **Install the app.** Choose a package for your OS and processor on [Releases](https://github.com/gugugaga008/session-atlas/releases). Verify it against the matching `.sha256` manifest. Choose a DMG or app ZIP on macOS, the installer or portable ZIP on Windows, or a DEB, AppImage, or portable tar.gz on Linux. If a package is unavailable, [build from source](#build-from-source).
2. **Find your first session.** Check the detected directories under **Agent Sources**. Once indexed, open the session browser, search for a function you recently used, and click a match.
3. **Optionally pair another computer.** Generate a pairing link in the devices and backup view. Paste it on the other computer and select an archive directory. The link contains a one-time secret and expires in ten minutes. Pair only with trusted devices.

macOS builds use ad-hoc signing. If macOS blocks the first launch, verify the download source and checksum, then choose **Open Anyway** in **System Settings → Privacy & Security**.

## Privacy and security

- **Zero writes to agent directories.** SessionAtlas never creates missing source directories or writes markers, locks, indexes, or configuration into them.
- **No cloud backup relay or telemetry.** Optional update checks fetch GitHub release metadata only. Remote AI features send selected content to the model provider you configure.
- **AI redaction applies to outgoing model requests only.** It is enabled by default. Adjust the rules or exempt local providers in settings. Archives and peer backups retain the original content.
- **Model API keys stay on the device.** The configuration file uses `0600` permissions and keys never sync.

<details>
<summary><strong>Architecture and storage layout</strong></summary>

Tauri 2 and Rust host the desktop windows. TypeScript renders the interface. Go discovers and parses sessions, updates the index incrementally, and manages Syncthing. Each device builds its own SQLite FTS5 index.

Each source has its own Syncthing folder. The owner uses `sendonly` and `markerName="."` so the existing directory serves as the marker. Automatic normalization, permission sync, and extended attribute sync are disabled. Peers use `receiveonly` and `ignoreDelete` to keep received copies when the owner deletes a file.

The default archive is `SessionAtlasArchive` under your home directory.

| Path | Contents and sync behavior |
| --- | --- |
| `latest/<device>/<source>/` | Original copies received from peers. Local transcripts stay in their agent directories. |
| `recovered/` | Older records that could not be verified as duplicates during migration. Included in read-only indexing and peer backups. |
| `ai-meta/` | Generated titles, summaries, cards, and templates. Choose which categories to sync. |
| `.sync/` | Local certificates, engine state, `sessions-index.db`, and `ai-config.json`. Excluded from sync entirely. |

Each device has its own identity. The main configuration lives at `SessionAtlas/config.json` under the OS user configuration directory. Set `SESSION_ATLAS_CONFIG` to override its location.

</details>

## Build from source

Install Go 1.26+, stable Rust, Node.js 22.12+, npm, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Run the command for your host platform from the repository root.

| Platform | Command |
| --- | --- |
| macOS 12+, Apple Silicon or Intel | `bash scripts/build-macos.sh` |
| Windows x64, PowerShell 7 | `pwsh -File scripts/build-windows.ps1 -Target x86_64-pc-windows-msvc` |
| Linux x64 | `bash scripts/build-linux.sh` |

The scripts prepare Syncthing, the Go backend, and the frontend, then write versioned packages and checksum manifests to `release/`. On Windows, add `-PackageOnly` to verify an existing portable ZIP and installer for the current version and regenerate their SHA-256 manifest.

Windows uses a standalone Rust/WebView2 installer instead of NSIS. Run `SessionAtlas-v<version>-windows-amd64-setup.exe` to install or update in place. Use `/S` or `/P` to skip the UI, or `--verify` to check the payload without installing. Uninstall via Windows Settings → Apps. Settings, indexes and archives are kept. See [installer details](docs/windows-installer.md).

## Contributing and verification

Read the [engineering guidelines](AGENTS.md). Reproduce issues with a temporary configuration, a separate archive, and synthetic sessions. Include affected platforms and verification results in your pull request.

```sh
(cd backend && gofmt -l . && go test -count=1 ./... && CGO_ENABLED=0 go build .)
(cd frontend && npm ci && npm run build && npm test)
```

Check that `gofmt` prints nothing and that the frontend has no direct assignments to `innerHTML`. Prepare the two placeholder sidecars as shown in [CI](.github/workflows/ci.yml), then run `cargo test --manifest-path src-tauri/Cargo.toml`. Verify version consistency with `pwsh -File .github/scripts/version-artifacts.ps1 -ValidateOnly`.

## License

SessionAtlas is distributed under the [MIT License](LICENSE). Bundled [Syncthing v2.1.7](https://github.com/syncthing/syncthing/tree/v2.1.7) uses MPL-2.0. See the [third-party license and authors](third-party/syncthing/).
