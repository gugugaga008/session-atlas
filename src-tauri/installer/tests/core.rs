use atlas_setup::{append, files, package, Payload, APP, MANIFEST, OLD_APP, UNINSTALL};
use std::fs;
use tempfile::tempdir;

fn fixture() -> Vec<u8> {
    let source = tempdir().unwrap();
    for name in MANIFEST
        .lines()
        .chain(["config.json", ".sync/secret", "private.jsonl"])
    {
        let path = source.path().join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, name).unwrap();
    }
    append(b"MZshell", &package(source.path()).unwrap())
}

#[test]
fn footer_roundtrip_and_tampering() {
    let image = fixture();
    let payload = Payload::verify(&image).unwrap();
    assert_eq!(payload.shell, b"MZshell");
    for offset in [0, 20, image.len() - 48, image.len() - 40, image.len() - 1] {
        let mut changed = image.clone();
        changed[offset] ^= 1;
        assert!(Payload::verify(&changed).is_err());
    }
    assert!(Payload::verify(&image[..47]).is_err());
    let mut overflow = image;
    let index = overflow.len() - 40;
    overflow[index..index + 8].fill(255);
    assert!(Payload::verify(&overflow).is_err());
}

#[test]
fn rehashed_unexpected_zip_names_are_not_extracted() {
    let image = fixture();
    let mut payload = image[7..image.len() - 48].to_vec();
    while let Some(offset) = payload.windows(9).position(|part| part == b"README.md") {
        payload[offset..offset + 9].copy_from_slice(b"../a.json");
    }
    assert!(Payload::verify(&append(b"MZshell", &payload)).is_err());
}

#[test]
fn refuses_config_archive_sources_and_existing_state() {
    let home = tempdir().unwrap();
    let root = home.path();
    let blocked = [
        root.join("AppData/Roaming/SessionAtlas"),
        root.join("Archive"),
        root.join(".codex"),
    ];
    for path in &blocked {
        assert!(files::validate(path, &blocked).is_err());
        assert!(files::validate(&path.join("SessionAtlas"), &blocked).is_err());
        assert!(!path.exists());
    }
    assert!(files::validate(&root.join("archive/child"), &blocked).is_err());
    assert!(files::validate(&root.join("other/../Archive"), &blocked).is_err());
    let target = root.join("Apps/SessionAtlas");
    files::validate(&target, &blocked).unwrap();
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join(APP), "installed").unwrap();
    fs::write(target.join("session-atlas-backend.exe"), "backend").unwrap();
    fs::write(target.join("config.json"), "keep").unwrap();
    assert!(files::validate(&target, &blocked).is_err());
    fs::remove_file(target.join("config.json")).unwrap();
    fs::create_dir(target.join(".sync")).unwrap();
    assert!(files::validate(&target, &blocked).is_err());
}

#[test]
fn manual_destination_requires_an_absolute_local_windows_folder() {
    for input in [
        "",
        " ",
        "Apps",
        r"C:Apps",
        r"\Apps",
        r"C:\",
        r"\\server\share\Apps",
        r"\\?\C:\Apps",
    ] {
        assert!(
            files::validate(std::path::Path::new(input), &[]).is_err(),
            "{input:?}"
        );
    }
    let home = tempdir().unwrap();
    let parent = home.path().join("New folder");
    for name in [
        "bad?name",
        "bad:name",
        "trailing ",
        "bad.",
        "bad\tname",
        "NUL",
        "com1.txt",
        "LPT²",
    ] {
        assert!(
            files::validate(&parent.join(name), &[]).is_err(),
            "{name:?}"
        );
    }
    files::validate(&parent.join("应用 & Tools"), &[]).unwrap();
    assert!(!parent.exists());
}

#[test]
fn fresh_install_can_retry_after_failure() {
    let home = tempdir().unwrap();
    let root = home.path().join("SessionAtlas");
    fs::create_dir(&root).unwrap();
    let image = fixture();
    let mut payload = Payload::verify(&image).unwrap();
    for fail in [true, false] {
        files::validate(&root, &[]).unwrap();
        let stage = tempdir().unwrap();
        payload.extract(stage.path(), |_| {}).unwrap();
        let result = files::replace(&root, Some(stage.path()), || {
            if fail {
                Err(std::io::ErrorKind::PermissionDenied.into())
            } else {
                Ok(())
            }
        });
        assert_eq!(result.is_err(), fail);
        assert_eq!(files::installed(&root), !fail);
    }
    assert_eq!(fs::read(root.join(APP)).unwrap(), APP.as_bytes());
}

#[test]
fn overlay_rollback_and_uninstall_preserve_unmanaged_data() {
    let home = tempdir().unwrap();
    let root = home.path().join("SessionAtlas");
    let archive = home.path().join("backup");
    fs::create_dir(&archive).unwrap();
    fs::write(archive.join("keep"), "backup").unwrap();
    fs::create_dir(&root).unwrap();
    fs::write(root.join("notes.txt"), "personal").unwrap();
    fs::write(root.join(OLD_APP), "old").unwrap();
    fs::write(root.join("session-atlas-backend.exe"), "backend").unwrap();
    files::validate(&root, std::slice::from_ref(&archive)).unwrap();
    let image = fixture();
    let mut payload = Payload::verify(&image).unwrap();
    for fail in [true, false] {
        let stage = tempdir().unwrap();
        payload.extract(stage.path(), |_| {}).unwrap();
        assert!(!stage.path().join("config.json").exists());
        assert!(!stage.path().join(".sync").exists());
        let result = files::replace(&root, Some(stage.path()), || {
            if fail {
                Err(std::io::ErrorKind::PermissionDenied.into())
            } else {
                Ok(())
            }
        });
        assert_eq!(result.is_err(), fail);
        assert_eq!(root.join(OLD_APP).exists(), fail);
        assert_eq!(root.join(APP).exists(), !fail);
    }
    assert_eq!(fs::read(root.join(UNINSTALL)).unwrap(), b"MZshell");
    files::replace(&root, None, || fs::remove_file(root.join(UNINSTALL))).unwrap();
    assert!(MANIFEST.lines().all(|name| !root.join(name).exists()));
    assert_eq!(fs::read(root.join("notes.txt")).unwrap(), b"personal");
    assert_eq!(fs::read(archive.join("keep")).unwrap(), b"backup");
}
