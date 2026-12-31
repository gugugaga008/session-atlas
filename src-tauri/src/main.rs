#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod engine;
mod paths;
mod protocol;
#[cfg(target_os = "windows")]
mod titlebar;
mod tray;

use std::sync::{atomic::Ordering, Arc};
use tauri::Manager;

use crate::{
    commands::{
        ai_command, backend, check_update, choose_directory, choose_export_directory,
        default_export_dir, export_diagnostics, export_sessions, get_autostart,
        get_pending_preview, get_templates, join_backup, list_sessions, open_archive,
        open_export_dir, open_path, open_preview_window, open_url, preview_session, read_logs,
        remove_peer, rename_device, set_autostart, set_directory, set_source_enabled,
        set_update_token, update_settings,
    },
    engine::Engine,
    protocol::{AllowedExportDirs, PreviewWindowState},
    tray::{build_tray, request_exit, show_main},
};

/// Install the standard macOS app / edit / window menus. WKWebView relies on
/// the native Edit menu for Cmd+C/V/X/A/Z; the app menu's Quit item takes the
/// same ExitRequested path as Cmd+Q and Dock -> Quit.
#[cfg(target_os = "macos")]
fn install_macos_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, PredefinedMenuItem, Submenu};

    let about = PredefinedMenuItem::about(app, Some("关于 SessionAtlas"), None)?;
    let app_sep1 = PredefinedMenuItem::separator(app)?;
    let services = PredefinedMenuItem::services(app, Some("服务"))?;
    let app_sep2 = PredefinedMenuItem::separator(app)?;
    let hide = PredefinedMenuItem::hide(app, Some("隐藏 SessionAtlas"))?;
    let hide_others = PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?;
    let show_all = PredefinedMenuItem::show_all(app, Some("显示全部"))?;
    let app_sep3 = PredefinedMenuItem::separator(app)?;
    let quit = PredefinedMenuItem::quit(app, Some("退出 SessionAtlas"))?;
    let app_menu = Submenu::with_items(
        app,
        "SessionAtlas",
        true,
        &[
            &about,
            &app_sep1,
            &services,
            &app_sep2,
            &hide,
            &hide_others,
            &show_all,
            &app_sep3,
            &quit,
        ],
    )?;

    let undo = PredefinedMenuItem::undo(app, Some("撤销"))?;
    let redo = PredefinedMenuItem::redo(app, Some("重做"))?;
    let edit_sep1 = PredefinedMenuItem::separator(app)?;
    let cut = PredefinedMenuItem::cut(app, Some("剪切"))?;
    let copy = PredefinedMenuItem::copy(app, Some("复制"))?;
    let paste = PredefinedMenuItem::paste(app, Some("粘贴"))?;
    let select_all = PredefinedMenuItem::select_all(app, Some("全选"))?;
    let edit_menu = Submenu::with_items(
        app,
        "编辑",
        true,
        &[&undo, &redo, &edit_sep1, &cut, &copy, &paste, &select_all],
    )?;

    let minimize = PredefinedMenuItem::minimize(app, Some("最小化"))?;
    let close_window = PredefinedMenuItem::close_window(app, Some("关闭窗口"))?;
    let window_sep = PredefinedMenuItem::separator(app)?;
    let bring_all = PredefinedMenuItem::bring_all_to_front(app, Some("前置全部窗口"))?;
    let window_menu = Submenu::with_items(
        app,
        "窗口",
        true,
        &[&minimize, &close_window, &window_sep, &bring_all],
    )?;

    let menu = Menu::with_items(app, &[&app_menu, &edit_menu, &window_menu])?;
    app.handle().set_menu(menu)?;
    Ok(())
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            install_macos_menu(app)?;
            build_tray(app)?;
            app.manage(Arc::new(Engine::start().map_err(std::io::Error::other)?));
            app.manage(PreviewWindowState::default());
            app.manage(AllowedExportDirs::default());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Both webviews use Tauri's setTheme, including system theme changes.
            #[cfg(target_os = "windows")]
            if let tauri::WindowEvent::ThemeChanged(theme) = event {
                titlebar::sync(window, *theme);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Only the main window owns minimize-to-tray / app exit. The
                // standalone `session-preview` window closes normally and must
                // never hide the main window or terminate background syncing.
                if window.label() != "main" {
                    return;
                }
                // Honor the persisted minimize_to_tray preference: hiding keeps
                // the LAN backup alive; false means the user asked for a real exit.
                let minimize = window
                    .app_handle()
                    .state::<Arc<Engine>>()
                    .config
                    .to_path_buf();
                let minimize = paths::read_minimize_to_tray(&minimize);
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    request_exit(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            backend,
            ai_command,
            join_backup,
            set_directory,
            choose_directory,
            open_archive,
            open_path,
            open_url,
            set_source_enabled,
            list_sessions,
            preview_session,
            rename_device,
            remove_peer,
            update_settings,
            read_logs,
            get_templates,
            check_update,
            set_update_token,
            export_diagnostics,
            set_autostart,
            get_autostart,
            open_preview_window,
            get_pending_preview,
            choose_export_directory,
            default_export_dir,
            export_sessions,
            open_export_dir
        ])
        .build(tauri::generate_context!())
        .expect("启动 SessionAtlas失败");

    app.run(|app, event| match event {
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            let engine = app.state::<Arc<Engine>>();
            if !engine.stopped.load(Ordering::SeqCst) {
                // Keep the process alive until Go and Syncthing have shut down.
                api.prevent_exit();
                // Cmd+Q / Dock -> Quit / app-menu Quit arrive without an exit
                // code. Start the same graceful shutdown used by the tray.
                if code.is_none() && !engine.quitting.load(Ordering::SeqCst) {
                    request_exit(app);
                }
            }
        }
        tauri::RunEvent::Exit => app.state::<Arc<Engine>>().shutdown(),
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => show_main(app),
        _ => {}
    });
}
