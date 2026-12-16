use std::{
    io::Write,
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use crate::{
    paths::{config_path, control_file_path, engine_path},
    protocol::{BackendAction, CliError},
};

fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = command;
}

fn wait_for_exit(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Err(_) => return false,
            Ok(None) => {}
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(windows)]
fn service_job(child: &Child) -> std::io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    // This handle is not inheritable. Closing it also reaps Syncthing if Go
    // crashes or cannot finish its graceful shutdown within our deadline.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const _,
            std::mem::size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok(job)
    }
}

struct ServiceProcess {
    child: Child,
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
}

impl ServiceProcess {
    fn spawn(mut command: Command) -> Result<Self, String> {
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let child = command
            .spawn()
            .map_err(|e| format!("启动后台服务失败：{e}"))?;
        #[cfg(windows)]
        let mut child = child;
        #[cfg(windows)]
        let job = match service_job(&child) {
            Ok(job) => Some(job),
            Err(error) => {
                let _ = child.kill();
                wait_for_exit(&mut child, Duration::from_secs(2));
                return Err(format!("无法保护后台服务进程树：{error}"));
            }
        };
        Ok(Self {
            child,
            #[cfg(windows)]
            job,
        })
    }
}

impl Drop for ServiceProcess {
    fn drop(&mut self) {
        #[cfg(windows)]
        drop(self.job.take());
        #[cfg(unix)]
        unsafe {
            // The service and all of its children share this private group.
            libc::kill(-(self.child.id() as i32), libc::SIGKILL);
        }
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            let _ = self.child.kill();
            wait_for_exit(&mut self.child, Duration::from_secs(2));
        }
    }
}

pub struct Engine {
    executable: PathBuf,
    pub config: PathBuf,
    /// Serializes mutating operations (scan, pair, directory change, ...).
    operation: Mutex<()>,
    /// Read-only queries bypass the write lock entirely; up to this many may
    /// run concurrently (the Go daemon serializes them safely on its own),
    /// so a status poll or session preview is never rejected with "busy"
    /// while a long scan is running.
    active_reads: AtomicUsize,
    service: Mutex<Option<ServiceProcess>>,
    pub quitting: AtomicBool,
    pub stopped: AtomicBool,
}

const MAX_CONCURRENT_READS: usize = 8;

/// RAII guard for the bounded read channel.
struct ReadGuard<'a>(&'a AtomicUsize);

impl Drop for ReadGuard<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Holds either the read-channel slot or the write lock; releasing on drop.
/// The wrapped guards exist for their Drop behavior alone.
#[allow(dead_code)]
enum OpGuard<'a> {
    Lightweight,
    Read(ReadGuard<'a>),
    Write(std::sync::MutexGuard<'a, ()>),
}

fn control_reachable(control: &Path) -> bool {
    let Ok(raw) = std::fs::read(control) else {
        return false;
    };
    let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&raw) else {
        return false;
    };
    let Some(url) = parsed.get("url").and_then(|v| v.as_str()) else {
        return false;
    };
    let Some(host_port) = url.strip_prefix("http://") else {
        return false;
    };
    let Ok(addr) = host_port.parse::<SocketAddr>() else {
        return false;
    };
    if !addr.ip().is_loopback() {
        return false;
    }
    TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok()
}

impl Engine {
    pub fn start() -> Result<Self, String> {
        let engine = Self {
            executable: engine_path()?,
            config: config_path()?,
            operation: Mutex::new(()),
            active_reads: AtomicUsize::new(0),
            service: Mutex::new(None),
            quitting: AtomicBool::new(false),
            stopped: AtomicBool::new(false),
        };
        // Go creates a new config when absent and owns periodic collection/sync.
        let service = ServiceProcess::spawn(engine.command(BackendAction::Service))?;
        *engine.service.lock().map_err(|e| e.to_string())? = Some(service);
        Ok(engine)
    }

    fn command(&self, action: BackendAction) -> Command {
        let mut command = Command::new(&self.executable);
        command
            .arg("--config")
            .arg(&self.config)
            .arg("--action")
            .arg(action.as_str())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hide_console(&mut command);
        command
    }

    fn wait_until_listening(&self) -> Result<(), String> {
        // Verify control.json actually points to a live loopback IPC socket so
        // a stale control.json from a previous crash never passes prematurely.
        let control = control_file_path(&self.config)?;
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            if self.quitting.load(Ordering::SeqCst) {
                return Err("程序正在退出".into());
            }
            if control_reachable(&control) {
                return Ok(());
            }
            let mut service = self.service.lock().map_err(|e| e.to_string())?;
            if let Some(service) = service.as_mut() {
                if let Some(status) = service.child.try_wait().map_err(|e| e.to_string())? {
                    return Err(format!(
                        "后台服务未就绪（{status}），请检查配置及同步组件是否完整"
                    ));
                }
            }
            drop(service);
            if Instant::now() >= deadline {
                return Err("后台服务正在启动，请稍后重试".into());
            }
            thread::sleep(Duration::from_millis(50));
        }
    }

    pub fn shutdown(&self) {
        self.quitting.store(true, Ordering::SeqCst);
        let service = self
            .service
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(mut service) = service {
            // Intentionally do not wait on the command mutex: an in-flight
            // collection may be slow, and exiting must always have a deadline.
            if let Ok(mut shutdown) = self.command(BackendAction::Shutdown).spawn() {
                if !wait_for_exit(&mut shutdown, Duration::from_secs(15)) {
                    let _ = shutdown.kill();
                    wait_for_exit(&mut shutdown, Duration::from_secs(2));
                }
            }
            wait_for_exit(&mut service.child, Duration::from_secs(15));
            // Drop closes the job/process group only AFTER graceful shutdown.
            drop(service);
        }
        self.stopped.store(true, Ordering::SeqCst);
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub async fn run_engine(
    action: BackendAction,
    input: Option<Vec<u8>>,
    engine: Arc<Engine>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Read-only actions share a bounded read channel instead of the write
        // lock, so polling/previews keep working during long scans.
        let _guard = if action.is_lightweight() {
            OpGuard::Lightweight
        } else if action.is_readonly() {
            if engine.active_reads.load(Ordering::SeqCst) >= MAX_CONCURRENT_READS {
                return Err("正在处理，请稍后再试".to_string());
            }
            engine.active_reads.fetch_add(1, Ordering::SeqCst);
            OpGuard::Read(ReadGuard(&engine.active_reads))
        } else {
            OpGuard::Write(
                engine
                    .operation
                    .try_lock()
                    .map_err(|_| "正在处理，请稍后再试".to_string())?,
            )
        };
        engine.wait_until_listening()?;
        let mut command = engine.command(action);
        command.stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        if let Some(data) = input {
            let mut stdin = child.stdin.take().ok_or("无法打开后台输入")?;
            if let Err(e) = stdin.write_all(&data) {
                let _ = child.kill();
                wait_for_exit(&mut child, Duration::from_secs(2));
                return Err(e.to_string());
            }
            // stdin must be closed before waiting: Go decodes JSON until EOF.
        }
        let output = child.wait_with_output().map_err(|e| e.to_string())?;
        if !output.status.success() {
            let raw = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if let Ok(parsed) = serde_json::from_str::<CliError>(&raw) {
                if !parsed.error.is_empty() {
                    return Err(parsed.error);
                }
            }
            return Err(if raw.is_empty() {
                format!("后台操作失败：{}", output.status)
            } else {
                raw
            });
        }
        serde_json::from_slice(&output.stdout).map_err(|e| format!("后台响应不是有效 JSON：{e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::control_reachable;
    use std::net::TcpListener;

    #[test]
    fn control_reachable_verifies_live_loopback_socket() {
        let dir = std::env::temp_dir().join(format!("session-atlas-ctrl-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let control = dir.join("control.json");

        assert!(!control_reachable(&control));

        std::fs::write(&control, r#"{"url":"http://192.0.2.1:8080","token":"test"}"#)
            .expect("write non-loopback control");
        assert!(!control_reachable(&control));

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        std::fs::write(
            &control,
            format!(r#"{{"url":"http://{addr}","token":"test"}}"#),
        )
        .expect("write control");
        assert!(control_reachable(&control));

        drop(listener);
        let mut closed = false;
        for _ in 0..25 {
            if !control_reachable(&control) {
                closed = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(closed, "closed loopback socket must become unreachable");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
