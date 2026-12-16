use atlas_setup::{
    files::{self, same},
    APP, OLD_APP, UNINSTALL, VERSION,
};
use std::{
    env, fs, io,
    os::windows::{
        ffi::OsStringExt,
        io::{FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr::{null, null_mut},
};
use windows::{
    core::{Interface, GUID, HSTRING},
    Win32::{System::Com::*, UI::Shell::*},
};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS, FILETIME, INVALID_HANDLE_VALUE},
    System::{Diagnostics::ToolHelp::*, RestartManager::*, Threading::*},
};
use winreg::{enums::*, RegKey};

const ARP: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\SessionAtlas";
const LEGACY: &str = r"Software\sessionatlas\SessionAtlas";
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const LIGHT: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";

fn user() -> RegKey {
    RegKey::predef(HKEY_CURRENT_USER)
}

pub fn dark() -> bool {
    user()
        .open_subkey(LIGHT)
        .and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme"))
        .unwrap_or(1)
        == 0
}

pub fn location() -> io::Result<PathBuf> {
    for (key, value) in [(ARP, "InstallLocation"), (LEGACY, "")] {
        for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
            if let Ok(raw) = user()
                .open_subkey_with_flags(key, KEY_READ | view)
                .and_then(|entry| entry.get_value::<String, _>(value))
            {
                let root = PathBuf::from(raw.trim().trim_matches('"'));
                if root.is_absolute()
                    && files::check_links(&root).is_ok()
                    && files::installed(&root)
                {
                    return Ok(root);
                }
            }
        }
    }
    Ok(
        PathBuf::from(env::var_os("LOCALAPPDATA").ok_or(io::ErrorKind::NotFound)?)
            .join("SessionAtlas"),
    )
}

pub fn lock() -> io::Result<OwnedHandle> {
    unsafe {
        let handle = CreateMutexW(null(), 0, windows_sys::w!("Local\\SessionAtlas.Setup"));
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let owned = OwnedHandle::from_raw_handle(handle);
        if GetLastError() == ERROR_ALREADY_EXISTS {
            return Err(io::ErrorKind::WouldBlock.into());
        }
        Ok(owned)
    }
}

fn matches_app(root: &Path, path: &Path) -> bool {
    [APP, OLD_APP]
        .iter()
        .any(|name| same(&root.join(name), path))
}

fn matches_process(root: &Path, path: &Path) -> bool {
    matches_app(root, path)
        || ["session-atlas-backend.exe", "syncthing.exe"]
            .iter()
            .any(|name| same(&root.join(name), path))
}

fn processes(root: &Path) -> io::Result<Vec<RM_UNIQUE_PROCESS>> {
    let mut result = Vec::new();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let _snapshot = OwnedHandle::from_raw_handle(snapshot);
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snapshot, &mut entry) == 0 {
            return Err(io::Error::last_os_error());
        }
        loop {
            let length = entry
                .szExeFile
                .iter()
                .position(|unit| *unit == 0)
                .unwrap_or(entry.szExeFile.len());
            let name = std::ffi::OsString::from_wide(&entry.szExeFile[..length]);
            if matches_process(root, &root.join(name)) {
                let process =
                    OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, entry.th32ProcessID);
                if !process.is_null() {
                    let _owner = OwnedHandle::from_raw_handle(process);
                    let mut buffer = vec![0u16; 32768];
                    let mut size = buffer.len() as u32;
                    if QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut size) != 0 {
                        let path =
                            PathBuf::from(std::ffi::OsString::from_wide(&buffer[..size as usize]));
                        if matches_process(root, &path) {
                            let mut identity = RM_UNIQUE_PROCESS {
                                dwProcessId: entry.th32ProcessID,
                                ..Default::default()
                            };
                            if GetProcessTimes(
                                process,
                                &mut identity.ProcessStartTime,
                                &mut FILETIME::default(),
                                &mut FILETIME::default(),
                                &mut FILETIME::default(),
                            ) == 0
                            {
                                return Err(io::Error::last_os_error());
                            }
                            result.push(identity);
                        }
                    }
                }
            }
            if Process32NextW(snapshot, &mut entry) == 0 {
                break;
            }
        }
    }
    Ok(result)
}

pub fn shutdown(root: &Path) -> io::Result<()> {
    let root = dunce::canonicalize(root)?;
    let processes = processes(&root)?;
    if processes.is_empty() {
        return Ok(());
    }
    let mut session = 0;
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    unsafe {
        let status = RmStartSession(&mut session, 0, key.as_mut_ptr());
        if status != 0 {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        let mut status = RmRegisterResources(
            session,
            0,
            null(),
            processes.len() as u32,
            processes.as_ptr(),
            0,
            null(),
        );
        if status == 0 {
            status = RmShutdown(session, RmForceShutdown as u32, None);
        }
        RmEndSession(session);
        if status != 0 {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
    }
    Ok(())
}

pub fn released(root: &Path) -> io::Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    for _ in 0..16 {
        if [APP, OLD_APP, "session-atlas-backend.exe", "syncthing.exe"]
            .iter()
            .all(|name| {
                let path = root.join(name);
                !path.exists()
                    || fs::OpenOptions::new()
                        .write(true)
                        .share_mode(0)
                        .open(path)
                        .is_ok()
            })
        {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(125));
    }
    Err(io::ErrorKind::WouldBlock.into())
}

fn known_folder(id: &GUID) -> io::Result<PathBuf> {
    unsafe {
        let raw = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).map_err(io::Error::other)?;
        let path = raw.to_string();
        CoTaskMemFree(Some(raw.0.cast()));
        Ok(PathBuf::from(path.map_err(io::Error::other)?))
    }
}

fn shortcut(root: &Path, link: &Path, wanted: Option<bool>) -> io::Result<()> {
    files::check_links(link)?;
    let exists = link.try_exists()?;
    if !exists && wanted != Some(true) {
        return Ok(());
    }
    unsafe {
        let shell: IShellLinkW =
            CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(io::Error::other)?;
        let file: IPersistFile = shell.cast().map_err(io::Error::other)?;
        let name = HSTRING::from(link.as_os_str());
        if exists {
            file.Load(&name, STGM_READ).map_err(io::Error::other)?;
            let mut buffer = [0u16; 1024];
            shell
                .GetPath(&mut buffer, null_mut(), 0)
                .map_err(io::Error::other)?;
            let size = buffer
                .iter()
                .position(|unit| *unit == 0)
                .unwrap_or(buffer.len());
            let previous = PathBuf::from(std::ffi::OsString::from_wide(&buffer[..size]));
            if !matches_app(root, &previous) {
                return Ok(());
            }
            if wanted == Some(false) {
                return fs::remove_file(link);
            }
        }
        let target = HSTRING::from(root.join(APP).as_os_str());
        shell.SetPath(&target).map_err(io::Error::other)?;
        shell
            .SetWorkingDirectory(&HSTRING::from(root.as_os_str()))
            .map_err(io::Error::other)?;
        shell
            .SetIconLocation(&target, 0)
            .map_err(io::Error::other)?;
        file.Save(&name, true).map_err(io::Error::other)?;
    }
    Ok(())
}

pub fn integrate(root: &Path, remove: bool, options: Option<[bool; 2]>) -> io::Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(io::Error::other)?;
    }
    let result = (|| {
        let options = if remove { Some([false; 2]) } else { options };
        let protected = files::protected()?;
        for (index, id) in [FOLDERID_Desktop, FOLDERID_Programs].iter().enumerate() {
            let link = known_folder(id)?.join("SessionAtlas.lnk");
            files::outside_data(&link, &protected)?;
            shortcut(root, &link, options.map(|flags| flags[index]))?;
        }
        let app = root.join(APP);
        if let Ok(run) = user().open_subkey_with_flags(RUN, KEY_READ | KEY_SET_VALUE) {
            if let Ok(value) = run.get_value::<String, _>("SessionAtlas") {
                if matches_app(root, Path::new(value.trim_matches('"'))) {
                    if remove {
                        run.delete_value("SessionAtlas")?;
                    } else {
                        run.set_value("SessionAtlas", &format!("\"{}\"", app.display()))?;
                    }
                }
            }
        }
        if remove {
            if let Ok(key) = user().open_subkey_with_flags(LEGACY, KEY_READ | KEY_SET_VALUE) {
                if key
                    .get_value::<String, _>("")
                    .is_ok_and(|value| same(root, Path::new(value.trim_matches('"'))))
                {
                    key.delete_value("")?;
                }
            }
            if let Ok(key) = user().open_subkey(ARP) {
                let value: String = key.get_value("InstallLocation")?;
                if !same(root, Path::new(value.trim_matches('"'))) {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
                user().delete_subkey(ARP)?;
            }
        } else {
            let uninstall = format!("\"{}\" --uninstall", root.join(UNINSTALL).display());
            let (key, _) = user().create_subkey(ARP)?;
            for (field, value) in [
                ("DisplayName", "SessionAtlas"),
                ("DisplayVersion", VERSION),
                ("Publisher", "SessionAtlas"),
                ("MainBinaryName", APP),
                (
                    "InstallLocation",
                    root.to_str().ok_or(io::ErrorKind::InvalidInput)?,
                ),
                ("DisplayIcon", &format!("\"{}\",0", app.display())),
                ("UninstallString", &uninstall),
                ("QuietUninstallString", &format!("{uninstall} /S")),
            ] {
                key.set_value(field, &value)?;
            }
            key.set_value("NoModify", &1u32)?;
            key.set_value("NoRepair", &1u32)?;
            let size: u64 = atlas_setup::MANIFEST
                .lines()
                .chain([UNINSTALL])
                .map(|name| {
                    root.join(name)
                        .metadata()
                        .map(|meta| meta.len())
                        .unwrap_or_default()
                })
                .sum();
            key.set_value("EstimatedSize", &((size / 1024) as u32))?;
        }
        Ok(())
    })();
    unsafe {
        CoUninitialize();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn target_only_matches_exact_installation() {
        let root = Path::new(r"C:\Programs\SessionAtlas");
        for name in [APP, OLD_APP, "syncthing.exe", "session-atlas-backend.exe"] {
            assert!(matches_process(root, &root.join(name)));
            assert!(!matches_process(root, &Path::new(r"C:\Other").join(name)));
        }
        assert!(!matches_process(root, &root.join(UNINSTALL)));
    }
}
