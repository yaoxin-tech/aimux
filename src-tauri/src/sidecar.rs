use std::collections::VecDeque;
use std::env;
use std::io::{BufRead, BufReader};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Default, Clone)]
pub struct DashboardProcess {
    inner: Arc<Mutex<Option<Child>>>,
}

impl DashboardProcess {
    pub fn set(&self, child: Child) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut old) = guard.take() {
                let _ = old.kill();
                let _ = old.wait();
            }
            *guard = Some(child);
        }
    }

    pub fn kill(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    /// True when a tracked sidecar has already exited (or none is running).
    pub fn has_exited(&self) -> bool {
        if let Ok(mut guard) = self.inner.lock() {
            return match guard.as_mut() {
                Some(child) => child.try_wait().map(|s| s.is_some()).unwrap_or(true),
                None => true,
            };
        }
        true
    }
}

pub fn startup_timeout() -> Duration {
    STARTUP_TIMEOUT
}

pub fn preferred_port() -> u16 {
    env::var("AIMUX_DASHBOARD_PORT")
        .ok()
        .and_then(|raw| raw.parse::<u16>().ok())
        .unwrap_or(4783)
}

fn node_binary() -> String {
    env::var("AIMUX_NODE").unwrap_or_else(|_| {
        if cfg!(windows) {
            "node.exe".to_string()
        } else {
            "node".to_string()
        }
    })
}

fn entry_candidates(resource_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(custom) = env::var("AIMUX_CLI_ENTRY") {
        if !custom.trim().is_empty() {
            candidates.push(PathBuf::from(custom));
        }
    }
    if let Some(dir) = resource_dir {
        // Windows: Tauri's resource_dir() resolves to the executable directory,
        // while bundled `resources/aimux/` is staged under `<exe_dir>/resources/aimux/`.
        candidates.push(
            dir.join("resources")
                .join("aimux")
                .join("bin")
                .join("aimux.js"),
        );
        // macOS (.app/Contents/Resources) and Linux resource layouts.
        candidates.push(dir.join("aimux").join("bin").join("aimux.js"));
        candidates.push(dir.join("bin").join("aimux.js"));
    }
    // Development layout: <repo>/src-tauri -> <repo>/bin/aimux.js
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("bin")
            .join("aimux.js"),
    );
    candidates
}

pub fn resolve_entry(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    let candidates = entry_candidates(resource_dir);
    if let Some(found) = candidates.iter().find(|path| path.is_file()) {
        return Ok(found.canonicalize().unwrap_or_else(|_| found.clone()));
    }
    Err(missing_entry_error(&candidates))
}

fn missing_entry_error(candidates: &[PathBuf]) -> String {
    let checked = candidates
        .iter()
        .map(|p| p.display().to_string())
        .collect::<Vec<_>>()
        .join("；");
    format!(
        "未找到 aimux CLI 入口（bin/aimux.js）。已检查：{checked}。请确认安装包资源完整，或设置 AIMUX_CLI_ENTRY。"
    )
}

/// Extract the loopback URL from `aimux dashboard: http://127.0.0.1:<port>`.
pub fn parse_dashboard_url(line: &str) -> Option<tauri::Url> {
    let start = line.find("http://127.0.0.1:")?;
    let raw: String = line[start..]
        .chars()
        .take_while(|ch| ch.is_ascii_alphanumeric() || matches!(ch, ':' | '.' | '/'))
        .collect();
    let url = tauri::Url::parse(raw.trim_end_matches('/')).ok()?;
    if url.host_str() == Some("127.0.0.1") && url.port().is_some() {
        Some(url)
    } else {
        None
    }
}

pub type ReadyReceiver = mpsc::Receiver<Result<tauri::Url, String>>;

#[derive(Debug, PartialEq, Eq)]
enum ProbeResult {
    Ready,
    NotFound,
    Unavailable,
}

fn probe_http(addr: SocketAddr, path: &str) -> ProbeResult {
    use std::io::{Read, Write};

    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(400)) else {
        return ProbeResult::Unavailable;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(900)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return ProbeResult::Unavailable;
    }
    let mut buf = Vec::with_capacity(512);
    let mut chunk = [0u8; 512];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() >= 4096 {
                    break;
                }
            }
            Err(_) => return ProbeResult::Unavailable,
        }
    }
    let head = String::from_utf8_lossy(&buf);
    if head.starts_with("HTTP/1.1 404") || head.starts_with("HTTP/1.0 404") {
        return ProbeResult::NotFound;
    }
    if (head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")) && head.contains("\"ok\":true") {
        ProbeResult::Ready
    } else {
        ProbeResult::Unavailable
    }
}

/// Probe whether an aimux dashboard is already serving on `port`.
/// Uses the lightweight `/api/health` endpoint first (no host/plugin scans),
/// falling back to `/api/dashboard/overview` for older running instances.
pub fn is_dashboard_ready(port: u16) -> bool {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    match probe_http(addr, "/api/health") {
        ProbeResult::Ready => true,
        ProbeResult::NotFound => matches!(probe_http(addr, "/api/dashboard/overview"), ProbeResult::Ready),
        ProbeResult::Unavailable => false,
    }
}

pub fn url_port(url: &tauri::Url) -> Option<u16> {
    if url.host_str() == Some("127.0.0.1") {
        url.port()
    } else {
        None
    }
}

/// Poll until the loopback HTTP endpoint actually serves `{"ok":true}`, or the
/// sidecar exits / deadline elapses. Never navigate the WebView before this.
pub fn wait_until_ready(port: u16, timeout: Duration, mut should_continue: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if !should_continue() {
            return false;
        }
        if is_dashboard_ready(port) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(120));
    }
}

/// After killing a previous sidecar, wait until the OS releases the listen port
/// so the replacement process does not hit EADDRINUSE and jump to a random port.
pub fn wait_for_port_free(port: u16, timeout: Duration) -> bool {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let deadline = Instant::now() + timeout;
    loop {
        match TcpStream::connect_timeout(&addr, Duration::from_millis(200)) {
            Err(_) => return true,
            Ok(stream) => {
                drop(stream);
                if Instant::now() >= deadline {
                    return false;
                }
                thread::sleep(Duration::from_millis(100));
            }
        }
    }
}

fn push_tail(tail: &Arc<Mutex<VecDeque<String>>>, line: String) {
    if let Ok(mut guard) = tail.lock() {
        if guard.len() >= 12 {
            guard.pop_front();
        }
        guard.push_back(line);
    }
}

fn format_tail(tail: &Arc<Mutex<VecDeque<String>>>) -> String {
    tail.lock()
        .map(|lines| lines.iter().cloned().collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
}

pub fn spawn_dashboard(entry: &Path, port: u16) -> Result<(Child, ReadyReceiver), String> {
    let mut cmd = Command::new(node_binary());
    cmd.arg(entry)
        .arg("dashboard")
        .arg("--port")
        .arg(port.to_string())
        .arg("--no-open")
        .env("AIMUX_DESKTOP_SHELL", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Ok(exe) = env::current_exe() {
        cmd.env("AIMUX_DESKTOP_EXE", exe);
    }

    // Never flash a console window when the desktop shell starts Node on Windows.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("无法启动 Node.js（{}）：{err}", node_binary()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取 dashboard stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "无法读取 dashboard stderr".to_string())?;

    let (tx, rx) = mpsc::channel();
    let err_lines = Arc::new(Mutex::new(VecDeque::<String>::new()));
    let out_lines = Arc::new(Mutex::new(VecDeque::<String>::new()));

    // Keep draining both pipes for the lifetime of the child so a verbose plugin
    // can never fill the OS pipe buffer and deadlock the loopback server.
    let stderr_tail = Arc::clone(&err_lines);
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            push_tail(&stderr_tail, line);
        }
    });

    let errors_for_stdout = Arc::clone(&err_lines);
    let stdout_tail = Arc::clone(&out_lines);
    thread::spawn(move || {
        let mut announced = false;
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if !announced {
                if let Some(url) = parse_dashboard_url(&line) {
                    announced = true;
                    let _ = tx.send(Ok(url));
                    continue;
                }
            }
            if !line.trim().is_empty() {
                push_tail(&stdout_tail, line);
            }
        }
        if !announced {
            let err_detail = format_tail(&errors_for_stdout);
            let out_detail = format_tail(&stdout_tail);
            let detail = [out_detail.trim(), err_detail.trim()]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            let message = if detail.is_empty() {
                "dashboard 进程在输出监听地址前退出（请确认 Node.js >= 18 可用，且 $AIMUX_HOME/config.json 未禁用 dashboard）".to_string()
            } else {
                format!("dashboard 启动失败：\n{detail}")
            };
            let _ = tx.send(Err(message));
        }
    });

    Ok((child, rx))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn parses_only_loopback_dashboard_urls() {
        let url = parse_dashboard_url("aimux dashboard: http://127.0.0.1:4783\n(Ctrl+C to stop)").unwrap();
        assert_eq!(url_port(&url), Some(4783));
        assert!(parse_dashboard_url("aimux dashboard: http://127.0.0.1:51999/").is_some());
        assert!(parse_dashboard_url("listening on http://0.0.0.0:4783").is_none());
        assert!(parse_dashboard_url("aimux desktop: http://localhost:4783").is_none());
    }

    #[test]
    fn readiness_probe_checks_health_endpoint_and_handles_split_writes() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::clone(&stop);
        let handle = thread::spawn(move || {
            while !stop_flag.load(Ordering::SeqCst) {
                let Ok((mut stream, _)) = listener.accept() else { break };
                let mut buf = [0u8; 512];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                if req.starts_with("GET /api/health ") {
                    // Deliberately split headers and body across writes.
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n");
                    thread::sleep(Duration::from_millis(20));
                    let _ = stream.write_all(b"{\"ok\":true,\"version\":\"0.6.0\"}");
                } else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n{}");
                }
            }
        });

        assert!(wait_until_ready(port, Duration::from_secs(2), || true));
        assert!(is_dashboard_ready(port));
        stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, port));
        let _ = handle.join();
        assert!(wait_for_port_free(port, Duration::from_secs(1)));
        assert!(!is_dashboard_ready(port));
    }

    #[test]
    fn wait_until_ready_aborts_when_sidecar_dies() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let started = Instant::now();
        assert!(!wait_until_ready(port, Duration::from_secs(5), || false));
        assert!(started.elapsed() < Duration::from_millis(500));
    }

    #[test]
    fn resolves_staged_resources_from_executable_resource_dir() {
        let base = std::env::temp_dir().join(format!("aimux-sidecar-entry-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let win_entry = base.join("resources").join("aimux").join("bin").join("aimux.js");
        std::fs::create_dir_all(win_entry.parent().unwrap()).unwrap();
        std::fs::write(&win_entry, "// entry\n").unwrap();

        let resolved = resolve_entry(Some(&base)).expect("Windows resources/aimux layout must resolve");
        assert_eq!(resolved, win_entry.canonicalize().unwrap());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn reports_checked_paths_when_entry_is_missing() {
        let missing = std::env::temp_dir().join(format!("aimux-sidecar-missing-test-{}", std::process::id()));
        let candidates = entry_candidates(Some(&missing));
        assert!(candidates.contains(&missing.join("resources").join("aimux").join("bin").join("aimux.js")));
        let err = missing_entry_error(&candidates);
        assert!(err.contains("未找到 aimux CLI 入口"));
        assert!(err.contains("resources"));
    }
}
