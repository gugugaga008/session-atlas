use crate::{APP, MANIFEST, OLD_APP, UNINSTALL};
use std::{
    env, fs, io,
    os::windows::fs::MetadataExt,
    path::{Component, Path, PathBuf, Prefix},
};

fn denied() -> io::Error {
    io::ErrorKind::PermissionDenied.into()
}

pub fn check_links(path: &Path) -> io::Result<()> {
    let mut current = PathBuf::new();
    for part in path.components() {
        current.push(part);
        if !matches!(part, Component::Normal(_)) {
            continue;
        }
        match fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_attributes() & 0x400 != 0 => return Err(denied()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => break,
            Err(err) => return Err(err),
            _ => {}
        }
    }
    Ok(())
}

fn reserved_name(value: &str) -> bool {
    // Windows also reserves device names with extensions, even under missing parents.
    let stem = value
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return true;
    }
    matches!(
        stem.strip_prefix("COM")
            .or_else(|| stem.strip_prefix("LPT")),
        Some("1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
    )
}

fn normalized(path: &Path) -> io::Result<PathBuf> {
    if !path.is_absolute()
        || !matches!(path.components().next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_)))
    {
        return Err(denied());
    }
    for part in path.components() {
        if part == Component::ParentDir {
            return Err(denied());
        }
        if let Component::Normal(value) = part {
            let value = value.to_str().ok_or_else(denied)?;
            if value.ends_with([' ', '.'])
                || value.contains([':', '"', '*', '?', '<', '>', '|'])
                || value.chars().any(|c| c < ' ')
                || reserved_name(value)
            {
                return Err(denied());
            }
        }
    }
    check_links(path)?;
    let mut existing = path;
    while !existing.try_exists()? {
        existing = existing.parent().ok_or_else(denied)?;
    }
    Ok(dunce::canonicalize(existing)?.join(path.strip_prefix(existing).map_err(|_| denied())?))
}

fn key(path: &Path) -> PathBuf {
    PathBuf::from(path.to_string_lossy().to_lowercase())
}

pub fn same(left: &Path, right: &Path) -> bool {
    key(left) == key(right)
}

pub fn protected() -> io::Result<Vec<PathBuf>> {
    let variable = |name| env::var_os(name).map(PathBuf::from).ok_or_else(denied);
    let home = variable("USERPROFILE")?;
    let roaming = variable("APPDATA")?.join("SessionAtlas");
    let mut paths = vec![roaming.clone(), home.join("SessionAtlasArchive")];
    for (name, fallback) in [
        ("CODEX_HOME", ".codex"),
        ("CLAUDE_CONFIG_DIR", ".claude"),
        ("DSH_HOME", ".dsh"),
        ("PI_CODING_AGENT_DIR", ".pi/agent"),
        ("ANTIGRAVITY_HOME", ".gemini/antigravity"),
    ] {
        paths.push(home.join(fallback));
        if let Some(value) = env::var_os(name).filter(|value| !value.is_empty()) {
            paths.push(value.into());
        }
    }
    paths.push(home.join(".gemini/antigravity-cli"));
    let mut configs = vec![roaming.join("config.json")];
    if let Some(extra) = env::var_os("SESSION_ATLAS_CONFIG").filter(|value| !value.is_empty()) {
        configs.push(extra.into());
    }
    for config in configs {
        check_links(&config)?;
        if !config.try_exists()? {
            continue;
        }
        let data: serde_json::Value = serde_json::from_reader(fs::File::open(&config)?)?;
        paths.push(config.parent().ok_or_else(denied)?.to_owned());
        let archive = PathBuf::from(data["archive_root"].as_str().ok_or_else(denied)?);
        if !archive.is_absolute() {
            return Err(denied());
        }
        paths.push(archive);
        if let Some(sources) = data["sources"].as_array() {
            for source in sources {
                paths.push(source["path"].as_str().ok_or_else(denied)?.into());
            }
        }
    }
    Ok(paths)
}

pub fn installed(root: &Path) -> bool {
    (root.join(APP).is_file() || root.join(OLD_APP).is_file())
        && root.join("session-atlas-backend.exe").is_file()
}

pub fn outside_data(root: &Path, protected: &[PathBuf]) -> io::Result<()> {
    let resolved = normalized(root)?;
    if resolved.file_name().is_none() {
        return Err(denied());
    }
    let target = key(&resolved);
    for path in protected {
        let blocked = key(path);
        if target.starts_with(&blocked) || blocked.starts_with(&target) {
            return Err(denied());
        }
        if let Ok(alias) = normalized(path) {
            let alias = key(&alias);
            if target.starts_with(&alias) || alias.starts_with(&target) {
                return Err(denied());
            }
        }
    }
    Ok(())
}

pub fn validate(root: &Path, protected: &[PathBuf]) -> io::Result<()> {
    outside_data(root, protected)?;
    if root.as_os_str().len() > 200 {
        return Err(denied());
    }
    for ancestor in root.ancestors() {
        for marker in ["config.json", ".sync"] {
            let path = ancestor.join(marker);
            check_links(&path)?;
            if path.try_exists()? {
                return Err(denied());
            }
        }
    }
    for name in MANIFEST.lines().chain([OLD_APP, UNINSTALL]) {
        let path = root.join(name);
        check_links(&path)?;
        if path.try_exists()? && !path.is_file() {
            return Err(denied());
        }
    }
    if root.try_exists()? && !installed(root) && fs::read_dir(root)?.next().is_some() {
        return Err(denied());
    }
    Ok(())
}

pub fn replace(
    root: &Path,
    stage: Option<&Path>,
    finish: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let backup = tempfile::Builder::new()
        .prefix(".atlas-backup-")
        .tempdir_in(root)?;
    let mut changes = Vec::new();
    let mut new_dirs = Vec::new();
    let operation = (|| {
        let names = MANIFEST
            .lines()
            .chain([OLD_APP])
            .chain(stage.map(|_| UNINSTALL));
        for (index, name) in names.enumerate() {
            let target = root.join(name);
            check_links(&target)?;
            let previous = backup.path().join(index.to_string());
            if target.try_exists()? {
                if !target.is_file() {
                    return Err(denied());
                }
                fs::rename(&target, &previous)?;
            }
            changes.push((target.clone(), previous, false));
            if let Some(source) = stage.filter(|_| name != OLD_APP) {
                let parent = target.parent().unwrap();
                for dir in parent
                    .ancestors()
                    .take_while(|dir| *dir != root)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                {
                    if !dir.try_exists()? {
                        fs::create_dir(dir)?;
                        new_dirs.push(dir.to_owned());
                    }
                }
                fs::rename(source.join(name), &target)?;
                changes.last_mut().unwrap().2 = true;
            }
        }
        finish()
    })();
    if let Err(error) = operation {
        let mut restored = true;
        for (target, previous, written) in changes.into_iter().rev() {
            if previous.exists() {
                restored &= fs::rename(previous, target).is_ok();
            } else if written {
                restored &= fs::remove_file(target).is_ok();
            }
        }
        for dir in new_dirs.into_iter().rev() {
            let _ = fs::remove_dir(dir);
        }
        if !restored {
            let _ = backup.keep();
        }
        return Err(error);
    }
    drop(backup);
    if stage.is_none() {
        for dir in ["licenses/icons", "licenses/syncthing", "licenses"] {
            let _ = fs::remove_dir(root.join(dir));
        }
    }
    Ok(())
}
