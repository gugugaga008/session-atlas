#![windows_subsystem = "windows"]

mod system;
mod ui;

use atlas_setup::{files, Payload, MAX_IMAGE, UNINSTALL};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::ExitCode,
};

type Failure = &'static str;

#[derive(Clone)]
struct Setup {
    root: PathBuf,
    remove: bool,
    upgrade: bool,
}

fn image() -> Result<Vec<u8>, Failure> {
    let exe = env::current_exe().map_err(|_| "invalid")?;
    if exe.metadata().map_err(|_| "invalid")?.len() > MAX_IMAGE {
        return Err("invalid");
    }
    fs::read(exe).map_err(|_| "invalid")
}

fn validate(root: &Path) -> Result<(), Failure> {
    let blocked = files::protected().map_err(|_| "protected")?;
    files::validate(root, &blocked).map_err(|_| "protected")
}

impl Setup {
    fn detect(remove: bool) -> io::Result<Self> {
        let root = system::location()?;
        let upgrade = files::check_links(&root).is_ok() && files::installed(&root);
        Ok(Self {
            root,
            remove,
            upgrade,
        })
    }

    fn run(&self, choices: [bool; 2], mut progress: impl FnMut(u8)) -> Result<(), Failure> {
        let _lock = system::lock().map_err(|_| "busy")?;
        progress(3);
        let root = &self.root;
        validate(root)?;
        let current = Self::detect(self.remove).map_err(|_| "protected")?;
        if current.upgrade != self.upgrade
            || (current.upgrade && !files::same(&current.root, root))
            || (!self.upgrade && files::installed(root))
        {
            return Err("changed");
        }
        let bytes;
        let mut payload = if self.remove {
            let exe = env::current_exe().map_err(|_| "changed")?;
            if !self.upgrade || !files::same(&exe, &root.join(UNINSTALL)) {
                return Err("changed");
            }
            None
        } else {
            bytes = image()?;
            Some(Payload::verify(&bytes).map_err(|_| "invalid")?)
        };
        progress(22);
        if self.upgrade {
            system::shutdown(root)
                .and_then(|_| system::released(root))
                .map_err(|_| "locked")?;
        }
        progress(40);
        let stage = if let Some(payload) = payload.as_mut() {
            fs::create_dir_all(root).map_err(|_| "write")?;
            validate(root)?;
            let stage = tempfile::Builder::new()
                .prefix(".atlas-stage-")
                .tempdir_in(root)
                .map_err(|_| "write")?;
            payload
                .extract(stage.path(), &mut progress)
                .map_err(|_| "write")?;
            Some(stage)
        } else {
            None
        };
        let mut failure = "locked";
        files::replace(root, stage.as_ref().map(|dir| dir.path()), || {
            progress(88);
            failure = "integrate";
            system::integrate(root, self.remove, (!self.upgrade).then_some(choices))?;
            if self.remove {
                self_replace::self_delete_outside_path(root)?;
            }
            Ok(())
        })
        .map_err(|_| failure)?;
        if self.remove {
            let _ = fs::remove_dir(root);
        }
        progress(100);
        Ok(())
    }
}

fn main() -> ExitCode {
    let mut remove = env::current_exe().ok().is_some_and(|path| {
        path.file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case(UNINSTALL))
    });
    let mut silent = false;
    let mut check_ui = false;
    let mut shortcuts = true;
    for arg in env::args_os().skip(1) {
        match arg.to_string_lossy().to_ascii_lowercase().as_str() {
            "--verify" => {
                return if image()
                    .and_then(|bytes| Payload::verify(&bytes).map(|_| ()).map_err(|_| "invalid"))
                    .is_ok()
                {
                    ExitCode::SUCCESS
                } else {
                    ExitCode::FAILURE
                }
            }
            "--uninstall" => remove = true,
            "--verify-ui" => check_ui = true,
            "/s" | "/p" => silent = true,
            "/ns" => shortcuts = false,
            "/update" => {}
            _ => return ExitCode::from(2),
        }
    }
    let Ok(setup) = Setup::detect(remove) else {
        if !silent && !check_ui {
            ui::native_error(false);
        }
        return ExitCode::FAILURE;
    };
    if check_ui {
        return if ui::show(setup, true).is_ok() {
            ExitCode::SUCCESS
        } else {
            ExitCode::FAILURE
        };
    }
    if remove && env::set_current_dir(env::temp_dir()).is_err() {
        if !silent {
            ui::native_error(false);
        }
        return ExitCode::FAILURE;
    }
    if silent {
        return if setup.run([shortcuts; 2], |_| {}).is_ok() {
            ExitCode::SUCCESS
        } else {
            ExitCode::FAILURE
        };
    }
    if let Err(runtime) = ui::show(setup, false) {
        ui::native_error(runtime);
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
