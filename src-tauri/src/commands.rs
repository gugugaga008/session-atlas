use std::{process::Command, sync::Arc};

use serde::Serialize;
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::{
    engine::{run_engine, Engine},
    paths::{managed_roots, read_archive_root},
    protocol::{
        AllowedExportDirs, BackendAction, ExportSessionsRequest, JoinRequest, ListSessionsRequest,
        OpenPreviewWindowRequest, PreviewSessionRequest, PreviewWindowState, ReadLogsRequest,
        RemovePeerRequest, RenameDeviceRequest, SetDirectoryRequest, SetSourceEnabledRequest,
        SetUpdateTokenRequest, UpdateSettingsRequest,
    },
};

fn short_text(value: &str, max: usize, label: &str) -> Result<(), String> {
    if value.len() > max {
        return Err(format!("{label}过长"));
    }
    Ok(())
}

#[tauri::command]
pub async fn backend(
    action: String,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    let action = BackendAction::from_frontend(&action)?;
    run_engine(action, None, state.inner().clone()).await
}

#[tauri::command]
pub async fn ai_command(
    action: String,
    payload: Option<serde_json::Value>,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    let action = BackendAction::from_ai_action(&action)?;
    let input = match payload {
        Some(value) => {
            let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
            if bytes.len() > 2 * 1024 * 1024 {
                return Err("AI 请求载荷过大".into());
            }
            Some(bytes)
        }
        None => None,
    };
    run_engine(action, input, state.inner().clone()).await
}

#[tauri::command]
pub async fn join_backup(
    link: String,
    directory: String,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    if link.len() > 60_000 || directory.len() > 32_000 {
        return Err("配对链接或目录过长".into());
    }
    let input = serde_json::to_vec(&JoinRequest {
        link: &link,
        directory: &directory,
    })
    .map_err(|e| e.to_string())?;
    if input.len() > 60_000 {
        return Err("配对输入过长".into());
    }
    run_engine(BackendAction::Join, Some(input), state.inner().clone()).await
}

#[tauri::command]
pub async fn set_directory(
    directory: String,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    let input = serde_json::to_vec(&SetDirectoryRequest {
        directory: &directory,
    })
    .map_err(|e| e.to_string())?;
    if input.len() > 60_000 {
        return Err("目录过长".into());
    }
    run_engine(
        BackendAction::SetDirectory,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub async fn set_source_enabled(
    id: Option<String>,
    agent: Option<String>,
    enabled: bool,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    if id.is_none() && agent.is_none() {
        return Err("缺少来源 ID 或 Agent 名称".into());
    }
    if let Some(id) = &id {
        short_text(id, 256, "来源 ID")?;
    }
    if let Some(agent) = &agent {
        short_text(agent, 256, "Agent 名称")?;
    }
    let input = serde_json::to_vec(&SetSourceEnabledRequest {
        id: id.filter(|v| !v.is_empty()),
        agent: agent.filter(|v| !v.is_empty()),
        enabled,
    })
    .map_err(|e| e.to_string())?;
    run_engine(
        BackendAction::SetSourceEnabled,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub async fn list_sessions(
    filters: ListSessionsRequest,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    if let Some(device_id) = filters.device_id.as_deref() {
        short_text(device_id, 256, "设备 ID")?;
    }
    if let Some(scope) = filters.device_scope.as_deref() {
        if !matches!(scope, "" | "all" | "local" | "remote" | "recovered") {
            return Err("未知的设备范围".into());
        }
    }
    if let Some(agent) = filters.agent.as_deref() {
        short_text(agent, 256, "Agent 名称")?;
    }
    if filters.agents.len() > 16 {
        return Err("Agent 筛选数量超出上限".into());
    }
    for agent in &filters.agents {
        short_text(agent, 64, "Agent 名称")?;
    }
    if let Some(project) = filters.project.as_deref() {
        short_text(project, 256, "项目名称")?;
    }
    if let Some(query) = filters.q.as_deref() {
        short_text(query, 512, "搜索关键字")?;
    }
    if let Some(sort) = filters.sort.as_deref() {
        short_text(sort, 32, "排序方式")?;
    }
    if filters.formats.len() > 8 {
        return Err("文件格式筛选数量超出上限".into());
    }
    for format in &filters.formats {
        short_text(format, 32, "文件格式")?;
    }
    if let Some(days) = filters.since_days {
        if days > 3650 {
            return Err("时间范围超出上限".into());
        }
    }
    if let Some(limit) = filters.limit {
        if limit > 500 {
            return Err("单页数量超出上限".into());
        }
    }
    if let Some(field) = filters.time_field.as_deref() {
        if !matches!(
            field,
            "" | "activity" | "last_activity" | "last_message" | "created" | "mtime"
        ) {
            return Err("未知的时间依据".into());
        }
    }
    if let Some(direction) = filters.sort_dir.as_deref() {
        if !matches!(direction, "" | "asc" | "desc") {
            return Err("未知的排序方向".into());
        }
    }
    if let Some(logic) = filters.cond_logic.as_deref() {
        if !matches!(logic, "" | "and" | "or") {
            return Err("未知的条件逻辑".into());
        }
    }
    if filters.conditions.len() > 32 {
        return Err("高级筛选条件数量超出上限".into());
    }
    for condition in &filters.conditions {
        short_text(&condition.field, 32, "条件字段")?;
        short_text(&condition.op, 32, "条件操作符")?;
        if let Some(value) = condition.value.as_deref() {
            short_text(value, 512, "条件值")?;
        }
    }
    let input = serde_json::to_vec(&filters).map_err(|e| e.to_string())?;
    run_engine(
        BackendAction::ListSessions,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub async fn preview_session(
    device_id: String,
    source_id: String,
    relative_path: String,
    offset_turn: Option<i32>,
    limit: Option<i32>,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    short_text(&device_id, 256, "设备 ID")?;
    short_text(&source_id, 256, "来源 ID")?;
    short_text(&relative_path, 4096, "相对路径")?;
    if device_id.is_empty() || source_id.is_empty() || relative_path.is_empty() {
        return Err("缺少会话定位信息".into());
    }
    let input = serde_json::to_vec(&PreviewSessionRequest {
        device_id,
        source_id,
        relative_path,
        offset_turn,
        limit,
    })
    .map_err(|e| e.to_string())?;
    run_engine(
        BackendAction::PreviewSession,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub async fn rename_device(
    label: String,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    short_text(&label, 512, "设备名称")?;
    let input = serde_json::to_vec(&RenameDeviceRequest { label }).map_err(|e| e.to_string())?;
    run_engine(
        BackendAction::RenameDevice,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub async fn remove_peer(
    device_id: String,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    short_text(&device_id, 256, "设备 ID")?;
    if device_id.is_empty() {
        return Err("缺少设备 ID".into());
    }
    let input = serde_json::to_vec(&RemovePeerRequest { device_id }).map_err(|e| e.to_string())?;
    run_engine(
        BackendAction::RemovePeer,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub async fn update_settings(
    settings: UpdateSettingsRequest,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    if let Some(theme) = &settings.theme {
        short_text(theme, 32, "主题")?;
    }
    if let Some(density) = &settings.density {
        short_text(density, 32, "密度")?;
    }
    if let Some(language) = &settings.language {
        short_text(language, 32, "语言")?;
    }
    let input = serde_json::to_vec(&settings).map_err(|e| e.to_string())?;
    run_engine(
        BackendAction::UpdateSettings,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub async fn read_logs(
    level: String,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    short_text(&level, 16, "日志级别")?;
    let input = serde_json::to_vec(&ReadLogsRequest {
        level: if level.is_empty() {
            "all".into()
        } else {
            level
        },
    })
    .map_err(|e| e.to_string())?;
    run_engine(BackendAction::ReadLogs, Some(input), state.inner().clone()).await
}

#[tauri::command]
pub async fn get_templates(
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    run_engine(BackendAction::GetTemplates, None, state.inner().clone()).await
}

#[tauri::command]
pub async fn check_update(
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    run_engine(BackendAction::CheckUpdate, None, state.inner().clone()).await
}

#[tauri::command]
pub async fn set_update_token(
    token: String,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    if token.len() > 4096 {
        return Err("GitHub Token 过长".into());
    }
    let input = serde_json::to_vec(&SetUpdateTokenRequest { token }).map_err(|e| e.to_string())?;
    // Saving the token immediately re-runs the update check so the user gets
    // instant feedback that the credential works.
    run_engine(
        BackendAction::SetUpdateToken,
        Some(input),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    // Strictly allow only this project's GitHub pages; the previewed content
    // can never make the shell open arbitrary URLs.
    const REPO: &str = "https://github.com/gugugaga008/session-atlas";
    if url != REPO && !url.starts_with(&format!("{REPO}/")) {
        return Err("仅允许打开本项目 GitHub 页面".into());
    }
    let mut command = if cfg!(windows) {
        let mut cmd = Command::new("explorer.exe");
        cmd.arg(&url);
        cmd
    } else if cfg!(target_os = "macos") {
        let mut cmd = Command::new("open");
        cmd.arg(&url);
        cmd
    } else {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(&url);
        cmd
    };
    hide_command_window(&mut command);
    command.spawn().map_err(|e| e.to_string())?;
    Ok(())
}

fn hide_command_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = command;
}

#[tauri::command]
pub async fn export_diagnostics(
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    run_engine(
        BackendAction::ExportDiagnostics,
        None,
        state.inner().clone(),
    )
    .await
}

/* ------------------------------------------------------------------ */
/* Single standalone preview window (reused, never duplicated)           */
/* ------------------------------------------------------------------ */

fn preview_appearance(resolved_theme: &str) -> (tauri::Theme, tauri::window::Color) {
    if resolved_theme.eq_ignore_ascii_case("light") {
        (
            tauri::Theme::Light,
            tauri::window::Color(245, 246, 248, 255),
        )
    } else {
        // Older clients omitted resolved_theme and received a dark backdrop.
        (tauri::Theme::Dark, tauri::window::Color(41, 41, 47, 255))
    }
}

/// Opens or reuses the one-and-only `session-preview` window. When it already
/// exists the new session is pushed through `preview:load` and the window is
/// restored/focused instead of creating a duplicate. Closing this window must
/// never hide the main window or quit the app.
#[tauri::command]
pub async fn open_preview_window(
    app: tauri::AppHandle,
    payload: OpenPreviewWindowRequest,
    state: tauri::State<'_, PreviewWindowState>,
) -> Result<(), String> {
    short_text(&payload.device_id, 256, "设备 ID")?;
    short_text(&payload.source_id, 256, "来源 ID")?;
    short_text(&payload.relative_path, 4096, "相对路径")?;
    short_text(&payload.title, 512, "会话标题")?;
    if payload.device_id.is_empty()
        || payload.source_id.is_empty()
        || payload.relative_path.is_empty()
    {
        return Err("缺少会话定位信息".into());
    }
    if payload.keys.len() > 5000 {
        return Err("预览上下文条目超出上限".into());
    }
    for key in &payload.keys {
        short_text(&key.device_id, 256, "设备 ID")?;
        short_text(&key.source_id, 256, "来源 ID")?;
        short_text(&key.relative_path, 4096, "相对路径")?;
    }

    // Cache first: a freshly created webview has not registered its listener
    // yet, so the initial load must be pulled via get_pending_preview.
    {
        let mut pending = state.0.lock().map_err(|e| e.to_string())?;
        *pending = Some(payload.clone());
    }

    let title = if payload.title.trim().is_empty() {
        "会话预览 · SessionAtlas".to_string()
    } else {
        format!("{} · SessionAtlas", payload.title.trim())
    };

    let (theme, background) = preview_appearance(&payload.resolved_theme);
    if let Some(window) = app.get_webview_window("session-preview") {
        let _ = window.set_theme(Some(theme));
        let _ = window.set_background_color(Some(background));
        // tao skips ThemeChanged when a reused window already has this theme.
        #[cfg(target_os = "windows")]
        crate::titlebar::sync(&window.as_ref().window(), theme);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.set_title(&title);
        let _ = window.emit("preview:load", &payload);
        return Ok(());
    }

    // A dark/light backdrop matching the persisted UI theme removes the
    // white WebView2 flash between native window creation and first paint.
    let width = payload.width.unwrap_or(1080.0).clamp(760.0, 5000.0);
    let height = payload.height.unwrap_or(820.0).clamp(560.0, 5000.0);
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "session-preview",
        tauri::WebviewUrl::App("index.html?window=preview".into()),
    )
    .title(title)
    .inner_size(width, height)
    .min_inner_size(760.0, 560.0)
    .theme(Some(theme))
    .background_color(background)
    .center()
    .build()
    .map_err(|e| format!("无法打开会话预览窗口：{e}"))?;
    #[cfg(target_os = "windows")]
    crate::titlebar::sync(&window.as_ref().window(), theme);
    let _ = window.set_focus();
    Ok(())
}

/// First payload for a freshly created preview window (avoids the emit race).
#[tauri::command]
pub fn get_pending_preview(
    state: tauri::State<'_, PreviewWindowState>,
) -> Option<OpenPreviewWindowRequest> {
    state.0.lock().ok().and_then(|pending| pending.clone())
}

/* ------------------------------------------------------------------ */
/* Batch export shell commands                                        */
/* ------------------------------------------------------------------ */

/// Native folder picker for exports. Deliberately independent of
/// `choose_directory`: it never appends an `SessionAtlasArchive` subdirectory.
#[tauri::command]
pub async fn choose_export_directory(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    initial_dir: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_title("选择会话导出目录");
        if let Some(dir) = initial_dir.filter(|value| !value.trim().is_empty()) {
            dialog = dialog.set_directory(dir);
        }
        // Tauri injects whichever window invoked this command, so the picker
        // is attached to the active window (main window or the standalone
        // session preview) instead of a possibly hidden main window.
        dialog = dialog.set_parent(&window);
        dialog
            .blocking_pick_folder()
            .map(|folder| {
                folder
                    .into_path()
                    .map(|path| path.to_string_lossy().to_string())
                    .map_err(|e| e.to_string())
            })
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn default_export_dir(
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<serde_json::Value, String> {
    run_engine(BackendAction::DefaultExportDir, None, state.inner().clone()).await
}

/// Forwards a batch/single export to Go and remembers the target directory so
/// only export folders this run actually produced can be revealed later.
#[tauri::command]
pub async fn export_sessions(
    request: ExportSessionsRequest,
    state: tauri::State<'_, Arc<Engine>>,
    dirs: tauri::State<'_, AllowedExportDirs>,
) -> Result<serde_json::Value, String> {
    let format = request.format.trim().to_ascii_lowercase();
    if !matches!(format.as_str(), "jsonl" | "md" | "html" | "csv") {
        return Err("未知的导出格式".into());
    }
    if let Some(granularity) = request.granularity.as_deref() {
        if !matches!(granularity, "" | "full" | "compact") {
            return Err("未知的导出粒度".into());
        }
    }
    short_text(&request.out_dir, 8192, "导出目录")?;
    if request.out_dir.trim().is_empty() {
        return Err("请先选择导出目录".into());
    }
    if request.keys.len() > 5000 || request.excluded_keys.len() > 5000 {
        return Err("导出会话数量超出上限".into());
    }
    if request
        .filter
        .as_ref()
        .map(|filter| filter.conditions.len())
        .unwrap_or(0)
        > 32
    {
        return Err("高级筛选条件数量超出上限".into());
    }
    let input = serde_json::to_vec(&request).map_err(|e| e.to_string())?;
    if input.len() > 2 * 1024 * 1024 {
        return Err("导出请求过大".into());
    }
    let value = run_engine(
        BackendAction::ExportSessions,
        Some(input),
        state.inner().clone(),
    )
    .await?;
    if let Some(out_dir) = value
        .pointer("/export_result/out_dir")
        .and_then(|value| value.as_str())
    {
        if let Ok(canonical) = std::fs::canonicalize(out_dir) {
            if let Ok(mut allowed) = dirs.0.lock() {
                if !allowed.iter().any(|dir| dir == &canonical) {
                    allowed.push(canonical);
                    if allowed.len() > 20 {
                        allowed.remove(0);
                    }
                }
            }
        }
    }
    Ok(value)
}

/// Reveals an export directory, but only one this run successfully wrote to.
#[tauri::command]
pub fn open_export_dir(
    path: String,
    dirs: tauri::State<'_, AllowedExportDirs>,
) -> Result<(), String> {
    short_text(&path, 8192, "路径")?;
    if path.trim().is_empty() {
        return Err("路径为空".into());
    }
    let canonical = std::fs::canonicalize(&path).map_err(|e| e.to_string())?;
    let allowed = dirs.0.lock().map_err(|e| e.to_string())?;
    if !allowed.iter().any(|dir| dir == &canonical) {
        return Err("仅允许打开本次运行中已导出成功的目录".into());
    }
    drop(allowed);
    open_path_in_explorer(&canonical, false)
}

/// Mirrors Go's NormalizeArchiveDirectory: generic picks get a dedicated
/// SessionAtlasArchive subdirectory so peer backups never scatter; a folder
/// already named SessionAtlasArchive or containing latest/ / recovered/ is
/// used as-is.
fn normalize_archive_directory(path: &std::path::Path) -> (std::path::PathBuf, bool) {
    let base = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if base.eq_ignore_ascii_case("SessionAtlasArchive") {
        return (path.to_path_buf(), false);
    }
    for name in ["latest", "recovered"] {
        if path.join(name).is_dir() {
            return (path.to_path_buf(), false);
        }
    }
    (path.join("SessionAtlasArchive"), true)
}

#[derive(Serialize)]
pub struct ChosenDirectory {
    pub path: String,
    pub normalized: bool,
}

#[tauri::command]
pub async fn choose_directory(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<ChosenDirectory>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_title("选择归档存储目录");
        // Bind the sheet to the invoking window, mirroring
        // choose_export_directory so both pickers behave identically on macOS.
        dialog = dialog.set_parent(&window);
        dialog
            .blocking_pick_folder()
            .map(|folder| {
                let raw = folder.into_path().map_err(|e| e.to_string())?;
                let (normalized, was_nested) = normalize_archive_directory(&raw);
                let path = normalized
                    .into_os_string()
                    .into_string()
                    .map_err(|_| "目录路径无法表示为 Unicode".to_string())?;
                Ok(ChosenDirectory {
                    path,
                    normalized: was_nested,
                })
            })
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_archive(state: tauri::State<'_, Arc<Engine>>) -> Result<(), String> {
    let root = read_archive_root(&state.config)?;
    open_path_in_explorer(std::path::Path::new(&root), false)
}

/// Opens or reveals a path, but only when it is inside one of the managed
/// roots (archive root, configured sources, app state dir). The frontend can
/// never use this to open arbitrary system paths.
#[tauri::command]
pub fn open_path(
    path: String,
    reveal: bool,
    state: tauri::State<'_, Arc<Engine>>,
) -> Result<(), String> {
    short_text(&path, 8192, "路径")?;
    if path.is_empty() {
        return Err("路径为空".into());
    }
    let requested = std::path::PathBuf::from(&path);
    let canonical = std::fs::canonicalize(&requested).map_err(|e| e.to_string())?;
    let allowed = managed_roots(&state.config);
    let is_dir = canonical.is_dir();
    let target = if is_dir {
        canonical.clone()
    } else {
        canonical
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| canonical.clone())
    };
    let mut permitted = false;
    for root in &allowed {
        if canonical == *root || target == *root {
            permitted = true;
            break;
        }
        if canonical.starts_with(root) || target.starts_with(root) {
            permitted = true;
            break;
        }
    }
    if !permitted {
        return Err("仅允许打开受管目录内的路径".into());
    }
    open_path_in_explorer(&canonical, reveal)
}

fn display_path_for_shell(canonical: &std::path::Path) -> Result<String, String> {
    let raw = canonical.to_str().ok_or("路径无法表示为 Unicode")?;
    #[cfg(windows)]
    {
        if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
            return Ok(format!(r"\\{unc}"));
        }
        if let Some(local) = raw.strip_prefix(r"\\?\") {
            return Ok(local.to_string());
        }
    }
    Ok(raw.to_string())
}

fn open_path_in_explorer(canonical: &std::path::Path, reveal: bool) -> Result<(), String> {
    let path_str = display_path_for_shell(canonical)?;
    let mut command = if cfg!(windows) {
        let mut cmd = Command::new("explorer.exe");
        if reveal && canonical.is_file() {
            cmd.arg(format!("/select,{path_str}"));
        } else {
            cmd.arg(&path_str);
        }
        cmd
    } else if cfg!(target_os = "macos") {
        let mut cmd = Command::new("open");
        if reveal && canonical.is_file() {
            cmd.arg("-R").arg(&path_str);
        } else {
            cmd.arg(&path_str);
        }
        cmd
    } else {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(&path_str);
        cmd
    };
    command.spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(windows)]
mod autostart {
    use windows_sys::Win32::System::Registry::{
        RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ,
    };

    const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const VALUE_NAME: &str = "SessionAtlas";

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = exe.to_string_lossy().to_string();
        let quoted = format!("\"{exe}\"");
        unsafe {
            let subkey = wide(RUN_KEY);
            let value = wide(VALUE_NAME);
            if enabled {
                let data = wide(&quoted);
                let status = RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    subkey.as_ptr(),
                    value.as_ptr(),
                    REG_SZ,
                    data.as_ptr().cast(),
                    (data.len() * 2) as u32,
                );
                if status != 0 {
                    return Err(format!("写入开机自启注册表失败：{status}"));
                }
            } else {
                RegDeleteKeyValueW(HKEY_CURRENT_USER, subkey.as_ptr(), value.as_ptr());
            }
        }
        Ok(())
    }

    pub fn get() -> Result<bool, String> {
        let subkey = wide(RUN_KEY);
        let value = wide(VALUE_NAME);
        let mut buffer = [0u16; 1024];
        let mut size = (buffer.len() * 2) as u32;
        unsafe {
            let status = RegGetValueW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                value.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                buffer.as_mut_ptr().cast(),
                &mut size,
            );
            if status != 0 {
                return Ok(false);
            }
        }
        let len = (size as usize) / 2;
        let text: String = String::from_utf16_lossy(&buffer[..len]);
        Ok(text.trim_matches('\0').trim().len() > 0)
    }
}

#[cfg(target_os = "macos")]
mod autostart {
    use std::path::PathBuf;

    const LABEL: &str = "local.sessionatlas.desktop";

    fn plist_path() -> Result<PathBuf, String> {
        let home = std::env::var_os("HOME").ok_or("缺少 HOME 环境变量")?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{LABEL}.plist")))
    }

    /// Resolve the real executable path inside the .app bundle so a plist is
    /// never written with a stale download-folder location or a `..` segment.
    fn canonical_exe() -> Result<String, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = std::fs::canonicalize(&exe).unwrap_or(exe);
        Ok(exe.to_string_lossy().to_string())
    }

    fn xml_escape(value: &str) -> String {
        let mut escaped = String::with_capacity(value.len());
        for ch in value.chars() {
            match ch {
                '&' => escaped.push_str("&amp;"),
                '<' => escaped.push_str("&lt;"),
                '>' => escaped.push_str("&gt;"),
                '"' => escaped.push_str("&quot;"),
                '\'' => escaped.push_str("&apos;"),
                _ => escaped.push(ch),
            }
        }
        escaped
    }

    fn plist_content(exe: &str) -> String {
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>{LABEL}</string><key>ProgramArguments</key><array><string>{}</string></array><key>RunAtLoad</key><true/></dict></plist>\n",
            xml_escape(exe)
        )
    }

    fn write_plist(path: &std::path::Path, enabled: bool, exe: &str) -> Result<(), String> {
        if !enabled {
            match std::fs::remove_file(path) {
                Ok(()) => return Ok(()),
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(err) => return Err(err.to_string()),
            }
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(path, plist_content(exe)).map_err(|e| e.to_string())
    }

    fn plist_matches(path: &std::path::Path, exe: &str) -> Result<bool, String> {
        let content = match std::fs::read_to_string(path) {
            Ok(content) => content,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(err) => return Err(err.to_string()),
        };
        if content.trim().is_empty() {
            return Ok(false);
        }
        let needle = format!("<string>{}</string>", xml_escape(exe));
        Ok(content.contains(&needle))
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let path = plist_path()?;
        if !enabled {
            return write_plist(&path, false, "");
        }
        let exe = canonical_exe()?;
        write_plist(&path, true, &exe)
    }

    pub fn get() -> Result<bool, String> {
        let path = plist_path()?;
        // A stale plist from a moved .app must report disabled so the next
        // toggle rewrites it with the current bundle path.
        let exe = canonical_exe()?;
        plist_matches(&path, &exe)
    }

    #[cfg(test)]
    mod tests {
        use super::{plist_content, plist_matches, write_plist, xml_escape};

        #[test]
        fn escapes_all_xml_specials() {
            assert_eq!(
                xml_escape("a&b<c>d\"e'f"),
                "a&amp;b&lt;c&gt;d&quot;e&apos;f"
            );
        }

        #[test]
        fn plist_contains_escaped_executable() {
            let content =
                plist_content("/Applications/A&B <Test>'s.app/Contents/MacOS/session-atlas");
            assert!(content.contains(
                "<string>/Applications/A&amp;B &lt;Test&gt;&apos;s.app/Contents/MacOS/session-atlas</string>"
            ));
            assert!(content.contains("<key>RunAtLoad</key><true/>"));
        }

        #[test]
        fn generated_plist_passes_plutil_lint() {
            let dir = std::env::temp_dir().join(format!(
                "session-atlas-plist-{}-{}",
                std::process::id(),
                std::thread::current().name().unwrap_or("test")
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).expect("create temp dir");
            let path = dir.join("local.sessionatlas.desktop.plist");
            let exe = "/Applications/A&B <Test>'s.app/Contents/MacOS/session-atlas";
            write_plist(&path, true, exe).expect("write plist");
            assert!(plist_matches(&path, exe).expect("read plist"));
            let output = std::process::Command::new("/usr/bin/plutil")
                .arg("-lint")
                .arg(&path)
                .output()
                .expect("run plutil");
            assert!(
                output.status.success(),
                "plutil -lint failed: {}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            write_plist(&path, false, exe).expect("remove plist");
            assert!(!path.exists());
            assert!(!plist_matches(&path, exe).expect("read removed plist"));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod autostart {
    fn desktop_path() -> Result<std::path::PathBuf, String> {
        let home = std::env::var_os("HOME").ok_or("缺少 HOME 环境变量")?;
        Ok(std::path::PathBuf::from(home)
            .join(".config")
            .join("autostart")
            .join("session-atlas.desktop"))
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let path = desktop_path()?;
        if !enabled {
            let _ = std::fs::remove_file(&path);
            return Ok(());
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = exe.to_string_lossy();
        let content = format!(
            "[Desktop Entry]\nType=Application\nName=SessionAtlas\nExec={exe}\nX-GNOME-Autostart-enabled=true\n"
        );
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, content).map_err(|e| e.to_string())
    }

    pub fn get() -> Result<bool, String> {
        Ok(desktop_path()?.is_file())
    }
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<(), String> {
    autostart::set(enabled)
}

#[tauri::command]
pub fn get_autostart() -> Result<bool, String> {
    autostart::get()
}

#[cfg(test)]
mod tests {
    use super::{display_path_for_shell, preview_appearance};

    #[test]
    fn preview_theme_and_backdrop_match() {
        use tauri::{window::Color, Theme};

        assert_eq!(
            preview_appearance("light"),
            (Theme::Light, Color(245, 246, 248, 255))
        );
        assert_eq!(
            preview_appearance("dark"),
            (Theme::Dark, Color(41, 41, 47, 255))
        );
        assert_eq!(preview_appearance(""), preview_appearance("dark"));
    }

    #[test]
    fn strips_windows_verbatim_prefix_when_present() {
        #[cfg(windows)]
        {
            let local = std::path::Path::new(r"\\?\E:\tmp\SessionAtlasArchive");
            assert_eq!(
                display_path_for_shell(local).expect("local path"),
                r"E:\tmp\SessionAtlasArchive"
            );
            let unc = std::path::Path::new(r"\\?\UNC\server\share\logs");
            assert_eq!(
                display_path_for_shell(unc).expect("unc path"),
                r"\\server\share\logs"
            );
        }
        #[cfg(not(windows))]
        {
            let unix = std::path::Path::new("/tmp/SessionAtlasArchive");
            assert_eq!(
                display_path_for_shell(unix).expect("unix path"),
                "/tmp/SessionAtlasArchive"
            );
        }
    }
}
