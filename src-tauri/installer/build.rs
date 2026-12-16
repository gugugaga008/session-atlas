use tauri_winres::{VersionInfo, WindowsResource};

fn main() {
    for path in ["../tauri.conf.json", "../icons/icon.ico", "app.manifest"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let version = config["version"].as_str().unwrap();
    println!("cargo:rustc-env=ATLAS_VERSION={version}");
    let mut numeric = 0u64;
    for part in version.split(['-', '+']).next().unwrap().split('.') {
        numeric = (numeric << 16) | u64::from(part.parse::<u16>().unwrap());
    }
    WindowsResource::new()
        .set_icon("../icons/icon.ico")
        .set_manifest_file("app.manifest")
        .set("ProductName", "SessionAtlas")
        .set("FileDescription", "SessionAtlas Setup")
        .set("ProductVersion", version)
        .set("FileVersion", version)
        .set_version_info(VersionInfo::PRODUCTVERSION, numeric << 16)
        .set_version_info(VersionInfo::FILEVERSION, numeric << 16)
        .compile_for(&["atlas-setup"])
        .unwrap();
}
