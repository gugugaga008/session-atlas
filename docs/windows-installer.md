# Windows 单文件安装器

`src-tauri/installer/` 是独立 Cargo 包，不链接进 Tauri 主程序。外壳从 `../tauri.conf.json` 读取应用版本并写入 Windows 版本资源。Tauri 只构建应用，旧 NSIS 模板已移除。安装器使用 `tao`、`wry` 和系统 WebView2；无内置浏览器。图形界面无法启动 WebView2 时可选择打开微软官方下载页，不自动联网下载安装。

## 构建与校验

从仓库根目录执行 `pwsh -File scripts/build-windows.ps1`。`atlas-pack` 从 `files.txt` 白名单打包，产出以下文件（`<版本>` 不含 `v`）：

- `SessionAtlas-v<版本>-windows-amd64-setup.exe`
- `SessionAtlas-v<版本>-windows-amd64-portable.zip`
- `SessionAtlas-v<版本>-windows-amd64.sha256`

安装包由 PE 外壳、原样便携 ZIP、48 字节尾部组成。尾部依次是 ASCII `SATLAS01`、小端 u64 ZIP 长度、32 字节 ZIP SHA-256。ZIP 条目按白名单排序，统一置于版本化根目录中。解压目标使用本地清单而非输入条目名。禁止链接、额外文件、路径穿越及超过上限的载荷。`-PackageOnly` 不重新编译，也不执行已有安装包，检查命名、版本资源、尾部、ZIP 一致性和文件清单，再生成外部摘要。内置哈希只能检查完整性，不能证明来源；请对照可信发布渠道的 SHA-256 校验整个 EXE。

## 使用与升级

- 仅当前用户安装。默认 `%LOCALAPPDATA%\SessionAtlas`，更改目录时自动使用专属子目录。检测旧 NSIS 的带引号 `InstallLocation`、旧厂商键及 `session-atlas.exe`。升级不运行旧卸载器，保留快捷方式选择并迁移本安装的启动项。
- 校验通过后才使用 Restart Manager，按完整路径与进程启动时间识别本安装的主程序及两个辅助程序。文件先解压到临时目录，再替换清单中的文件；失败时尝试还原旧文件。只读检查已有配置中的归档和来源路径，不清理用户目录。
- 安装目录的 `Uninstall.exe` 是不含 ZIP 的外壳。Windows「设置 → 应用」通过 HKCU 卸载项调用 `Uninstall.exe --uninstall`。仅移除受管程序文件和本安装快捷方式，目录非空则保留。
- `/S` 或 `/P` 无界面运行，默认不启动应用；新安装追加 `/NS` 不创建快捷方式。无人值守卸载使用 `Uninstall.exe --uninstall /S`。`--verify` 只校验当前 EXE 的载荷，不安装。退出码 `0` 表示校验或无人值守操作成功，`1` 表示失败，`2` 表示未知参数。

## 本地检查

`cargo test --locked --manifest-path src-tauri/installer/Cargo.toml` 在 Windows 上运行核心测试。`npm --prefix frontend test` 覆盖嵌入页面交互。`--verify-ui` 在隐藏窗口中检查系统 WebView2、IPC 和页面初始化，不执行安装或卸载。运行 `node scripts/preview-installer.mjs` 并访问 `http://127.0.0.1:1431` 可使用模拟 IPC 预览新安装、升级、卸载和错误重试，预览代码不嵌入正式外壳。页面内的 Lucide 1.93.0 子集沿用 `third-party/icons/Lucide.txt` 许可。
