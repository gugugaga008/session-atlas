use std::sync::{atomic::Ordering, Arc};

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager,
};

use crate::engine::Engine;

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn request_exit(app: &AppHandle) {
    let engine = app.state::<Arc<Engine>>().inner().clone();
    if engine.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    // Tear down the standalone preview window together with the app so no
    // orphan webview survives the exit.
    if let Some(preview) = app.get_webview_window("session-preview") {
        // `destroy()` bypasses page-level close handlers; `close()` can be
        // delayed by a busy webview and make the app appear hung on exit.
        let _ = preview.destroy();
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine.shutdown();
        app.exit(0);
    });
}

pub fn build_tray(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "打开", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;

    // macOS menu bar wants a monochrome template image that follows the
    // system light/dark appearance. Other platforms keep the full app icon.
    #[cfg(target_os = "macos")]
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-macos-template.png"))?;
    #[cfg(not(target_os = "macos"))]
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| std::io::Error::other("缺少应用托盘图标"))?;

    let builder = TrayIconBuilder::with_id("session-atlas")
        .icon(icon)
        .tooltip("SessionAtlas · 后台同步")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => request_exit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            ) {
                show_main(tray.app_handle());
            }
        });
    #[cfg(target_os = "macos")]
    let builder = builder.icon_as_template(true);
    builder.build(app)?;
    Ok(())
}
