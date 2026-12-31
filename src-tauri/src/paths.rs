use std::path::{Path, PathBuf};

use crate::protocol::{
    ConfigSnapshot, APP_CONFIG_DIR_NAME, CONFIG_FILE_NAME, CONTROL_FILE_NAME, ENV_CONFIG_PATH,
    STATE_DIR_NAME,
};

/// Resolves config.json using the exact same precedence as Go's `config.ResolveConfigPath`.
pub fn config_path() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os(ENV_CONFIG_PATH).filter(|p| !p.is_empty()) {
        return Ok(path.into());
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let portable = parent.join(CONFIG_FILE_NAME);
            if portable.is_file() {
                return Ok(portable);
            }
        }
    }

    // Match Go's os.UserConfigDir, including roaming APPDATA on Windows.
    let env_path = |name| {
        std::env::var_os(name)
            .filter(|p| !p.is_empty())
            .map(PathBuf::from)
    };
    #[cfg(windows)]
    let base = env_path("APPDATA").ok_or("无法确定用户配置目录：缺少 APPDATA")?;
    #[cfg(target_os = "macos")]
    let base = env_path("HOME")
        .ok_or("无法确定用户配置目录：缺少 HOME")?
        .join("Library/Application Support");
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = env_path("XDG_CONFIG_HOME")
        .or_else(|| env_path("HOME").map(|home| home.join(".config")))
        .ok_or("无法确定用户配置目录：缺少 XDG_CONFIG_HOME 和 HOME")?;

    Ok(base.join(APP_CONFIG_DIR_NAME).join(CONFIG_FILE_NAME))
}

pub fn control_file_path(config: &Path) -> Result<PathBuf, String> {
    let parent = config.parent().ok_or("配置目录不可用")?;
    Ok(parent.join(STATE_DIR_NAME).join(CONTROL_FILE_NAME))
}

pub fn engine_path() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let parent = exe.parent().ok_or("程序目录不可用")?;
    let name = if cfg!(windows) {
        "session-atlas-backend.exe"
    } else {
        "session-atlas-backend"
    };
    let deployed = parent.join(name);
    if deployed.is_file() {
        return Ok(deployed);
    }

    let target = if cfg!(windows) {
        "x86_64-pc-windows-msvc.exe"
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "aarch64-apple-darwin"
        } else {
            "x86_64-apple-darwin"
        }
    } else if cfg!(target_arch = "aarch64") {
        "aarch64-unknown-linux-gnu"
    } else {
        "x86_64-unknown-linux-gnu"
    };

    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(format!("session-atlas-backend-{target}"));
    if dev.is_file() {
        return Ok(dev);
    }
    Err("找不到 Go 采集程序，请将它与桌面程序放在同一目录。".into())
}

pub fn read_archive_root(config: &Path) -> Result<String, String> {
    let raw = std::fs::read(config).map_err(|e| e.to_string())?;
    let snapshot: ConfigSnapshot = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
    snapshot
        .archive_root
        .filter(|root| !root.is_empty())
        .ok_or_else(|| "缺少归档路径".into())
}

/// Managed roots the shell may reveal or open: the archive root, every
/// configured read-only source directory, and this app's private state dir.
/// Anything outside these whitelisted prefixes is rejected.
pub fn managed_roots(config: &Path) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    let Ok(raw) = std::fs::read(config) else {
        return roots;
    };
    let Ok(snapshot) = serde_json::from_slice::<ConfigSnapshot>(&raw) else {
        return roots;
    };
    if let Some(root) = snapshot.archive_root.filter(|r| !r.is_empty()) {
        roots.push(PathBuf::from(root));
    }
    for source in snapshot.sources.unwrap_or_default() {
        if !source.path.is_empty() {
            roots.push(PathBuf::from(source.path));
        }
    }
    if let Some(parent) = config.parent() {
        roots.push(parent.join(STATE_DIR_NAME));
    }
    roots
        .iter()
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .collect()
}

/// Reads the persisted minimize-to-tray preference; defaults to true when the
/// config is missing or unreadable so closing never kills a live sync.
pub fn read_minimize_to_tray(config: &Path) -> bool {
    let Ok(raw) = std::fs::read(config) else {
        return true;
    };
    match serde_json::from_slice::<ConfigSnapshot>(&raw) {
        Ok(snapshot) => snapshot.preferences.map(|p| p.minimize_to_tray).unwrap_or(true),
        Err(_) => true,
    }
}
