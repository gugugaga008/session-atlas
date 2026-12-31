use std::{ffi::c_void, mem::size_of, ptr};
use windows_sys::Win32::Foundation::{HWND, RECT};

const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
const DWMWA_USE_IMMERSIVE_DARK_MODE_LEGACY: u32 = 19;
const RDW_INVALIDATE: u32 = 0x0001;
const RDW_NOCHILDREN: u32 = 0x0040;
const RDW_UPDATENOW: u32 = 0x0100;
const RDW_FRAME: u32 = 0x0400;

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: HWND, attr: u32, value: *const c_void, size: u32) -> i32;
}

#[link(name = "user32")]
extern "system" {
    fn RedrawWindow(hwnd: HWND, rect: *const RECT, region: *mut c_void, flags: u32) -> i32;
}

/// Refresh the caption and its text together, leaving the WebView2 child alone.
/// Resolve the HWND on its owning thread in case the window closed while queued.
pub fn sync(window: &tauri::Window, theme: tauri::Theme) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(hwnd) = target.hwnd() else { return };
        let dark = i32::from(theme == tauri::Theme::Dark);
        // SAFETY: the window owns this HWND and DWM copies the four-byte BOOL
        // during the call. Null update bounds request the whole window frame.
        unsafe {
            for attr in [
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                DWMWA_USE_IMMERSIVE_DARK_MODE_LEGACY,
            ] {
                if DwmSetWindowAttribute(
                    hwnd.0,
                    attr,
                    ptr::from_ref(&dark).cast(),
                    size_of::<i32>() as u32,
                ) >= 0
                {
                    break;
                }
            }
            RedrawWindow(
                hwnd.0,
                ptr::null(),
                ptr::null_mut(),
                RDW_INVALIDATE | RDW_FRAME | RDW_NOCHILDREN | RDW_UPDATENOW,
            );
        }
    });
}
