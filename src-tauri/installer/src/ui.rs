use super::{system, validate, Failure, Setup};
use atlas_setup::{files, APP, VERSION};
use serde_json::{json, Value};
use std::{process::Command, ptr::null_mut};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::{run_return::EventLoopExtRunReturn, windows::IconExtWindows},
    window::{Icon, WindowBuilder},
};
use windows_sys::Win32::{
    Globalization::GetUserDefaultUILanguage,
    UI::{Shell::ShellExecuteW, WindowsAndMessaging::*},
};
use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows};

enum Message {
    Command(String),
    Progress(u8),
    Finished(Result<(), Failure>),
}

fn chinese() -> bool {
    unsafe { GetUserDefaultUILanguage() & 0x3ff == 4 }
}

pub fn native_error(runtime: bool) {
    let message = match (runtime, chinese()) {
        (true, true) => "无法启动 Microsoft Edge WebView2。请安装或修复运行时后重试。\n\n打开微软官方下载页面？也可以使用 /S 或 /P 无界面运行。",
        (true, false) => "Microsoft Edge WebView2 could not start. Install or repair the runtime and try again.\n\nOpen the official Microsoft download page? /S and /P also work without a UI.",
        (false, true) => "无法打开安装窗口。请检查用户目录和临时目录是否可用，然后重试。",
        (false, false) => "Setup could not start. Check your user profile and temporary folder, then try again.",
    };
    let wide: Vec<u16> = message.encode_utf16().chain([0]).collect();
    unsafe {
        let choice = MessageBoxW(
            null_mut(),
            wide.as_ptr(),
            windows_sys::w!("SessionAtlas"),
            MB_ICONWARNING | if runtime { MB_YESNO } else { MB_OK },
        );
        if runtime && choice == IDYES {
            ShellExecuteW(
                null_mut(),
                windows_sys::w!("open"),
                windows_sys::w!(
                    "https://developer.microsoft.com/microsoft-edge/webview2/#download-section"
                ),
                null_mut(),
                null_mut(),
                SW_SHOWNORMAL,
            );
        }
    }
}

pub fn show(mut setup: Setup, check_ui: bool) -> Result<(), bool> {
    if wry::webview_version().map_or(true, |version| version.is_empty()) {
        return Err(true);
    }
    let mut events = EventLoopBuilder::<Message>::with_user_event().build();
    let proxy = events.create_proxy();
    let ipc = proxy.clone();
    let window = WindowBuilder::new()
        .with_title("SessionAtlas")
        .with_window_icon(Icon::from_resource(32512, None).ok())
        .with_inner_size(LogicalSize::new(600., 460.))
        .with_decorations(false)
        .with_resizable(false)
        .with_maximizable(false)
        .with_visible(false)
        .build(&events)
        .map_err(|_| false)?;
    let cache = tempfile::Builder::new()
        .prefix("SessionAtlas-Setup-")
        .tempdir()
        .map_err(|_| false)?;
    let mut context = WebContext::new(Some(cache.path().to_owned()));
    let html = include_str!("../ui/index.html")
        .replace(
            "{{brand}}",
            include_str!("../../../frontend/src/assets/brand-logo.svg"),
        )
        .replace("{{style}}", include_str!("../ui/setup.css"))
        .replace("{{script}}", include_str!("../ui/setup.js"));
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_devtools(false)
        .with_hotkeys_zoom(false)
        .with_default_context_menus(false)
        .with_browser_accelerator_keys(false)
        .with_incognito(true)
        .with_navigation_handler(|url| url == "http://atlas.localhost/")
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_ipc_handler(move |request| {
            if request.uri().host() == Some("atlas.localhost") {
                let _ = ipc.send_event(Message::Command(request.body().clone()));
            }
        })
        .with_custom_protocol("atlas".into(), move |_, request| {
            let valid = request.uri().path() == "/";
            wry::http::Response::builder()
                .status(if valid { 200 } else { 404 })
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Cache-Control", "no-store")
                .body(
                    if valid {
                        html.as_bytes().to_vec()
                    } else {
                        Vec::new()
                    }
                    .into(),
                )
                .unwrap()
        })
        .with_url("atlas://localhost/")
        .build(&window)
        .map_err(|_| true)?;
    let mut running = false;
    let mut complete = false;
    let mut loaded = false;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    let send = |value: Value| view.evaluate_script(&format!("window.atlas({value})"));
    events.run_return(|event, _, flow| {
        if !loaded && std::time::Instant::now() >= deadline {
            *flow = ControlFlow::Exit;
            return;
        }
        *flow = if loaded { ControlFlow::Wait } else { ControlFlow::WaitUntil(deadline) };
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } if !running => *flow = ControlFlow::Exit,
            Event::UserEvent(Message::Progress(percent)) => { let _ = send(json!({"progress":percent})); }
            Event::UserEvent(Message::Finished(result)) => {
                running = false;
                complete = result.is_ok();
                let _ = send(json!({"done":complete, "error":result.err()}));
            }
            Event::UserEvent(Message::Command(action)) => match action.as_str() {
                "ready" if !loaded => {
                    let _ = send(json!({"version":VERSION,"dark":system::dark(),"zh":chinese(),"path":setup.root,"remove":setup.remove,"upgrade":setup.upgrade}));
                }
                "rendered" if !loaded => {
                    loaded = true;
                    if check_ui {
                        *flow = ControlFlow::Exit;
                    } else {
                        window.set_visible(true);
                        window.set_focus();
                    }
                }
                _ if check_ui || !loaded => {},
                "drag" => { let _ = window.drag_window(); }
                "minimize" => window.set_minimized(true),
                "close" if !running => *flow = ControlFlow::Exit,
                "launch" if complete && !setup.remove => {
                    if Command::new(setup.root.join(APP)).current_dir(&setup.root).spawn().is_ok() {
                        *flow = ControlFlow::Exit;
                    } else { let _ = send(json!({"error":"launch"})); }
                }
                "pick" if !running && !complete && !setup.upgrade && !setup.remove => {
                    let mut error = None;
                    if let Some(mut path) = rfd::FileDialog::new().set_parent(&window).set_directory(&setup.root).pick_folder() {
                        if path.file_name().is_none_or(|name| !name.eq_ignore_ascii_case("SessionAtlas")) { path.push("SessionAtlas"); }
                        if let Err(reason) = validate(&path) { error = Some(reason); }
                        else if files::installed(&path) { error = Some("changed"); }
                        else { setup.root = path; }
                    }
                    let _ = send(json!({"path":setup.root,"pickError":error}));
                }
                action if !running && !complete => {
                    let Ok(flags) = serde_json::from_str::<[bool; 2]>(action) else { return; };
                    running = true;
                    let worker = setup.clone();
                    let sender = proxy.clone();
                    std::thread::spawn(move || {
                        let result = worker.run(flags, |percent| { let _ = sender.send_event(Message::Progress(percent)); });
                        let _ = sender.send_event(Message::Finished(result));
                    });
                }
                _ => {}
            },
            _ => {}
        }
    });
    if loaded {
        Ok(())
    } else {
        Err(true)
    }
}
