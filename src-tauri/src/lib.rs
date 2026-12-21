mod clipboard;
mod deeplink;
mod prefs;
mod shortcuts;
mod sidecar;
mod window_state;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuBuilder, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri::utils::{config::WindowEffectsConfig, WindowEffect};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use deeplink::DeepLinkPayload;
use prefs::{PrefsState, UiPrefs};
use shortcuts::{DEFAULT_SHORTCUT, KeyCombo};
use sidecar::DashboardProcess;
use window_state::WindowStateGuard;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrayAlertItem {
    title: String,
}

#[derive(Default)]
struct TrayState {
    alerts: Mutex<Vec<TrayAlertItem>>,
}

struct ShellFlags {
    start_minimized: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct BootStateView {
    phase: String,
    message: String,
    detail: String,
    url: Option<String>,
    theme: Option<String>,
    logs_dir: String,
    maximized: bool,
    elapsed_ms: u64,
}

/// Tracks the local boot/recovery screen and serializes sidecar launches so
/// rapid restarts never spawn two Node processes racing for port 4783.
struct DashboardUiState {
    phase: Mutex<&'static str>,
    message: Mutex<String>,
    detail: Mutex<String>,
    ready_url: Mutex<Option<Url>>,
    tracked_port: Mutex<u16>,
    boot_url: Mutex<Option<Url>>,
    started_at: Mutex<Instant>,
    launching: AtomicBool,
    restart_queued: AtomicBool,
}

impl Default for DashboardUiState {
    fn default() -> Self {
        Self {
            phase: Mutex::new("starting"),
            message: Mutex::new(String::new()),
            detail: Mutex::new(String::new()),
            ready_url: Mutex::new(None),
            tracked_port: Mutex::new(sidecar::preferred_port()),
            boot_url: Mutex::new(None),
            started_at: Mutex::new(Instant::now()),
            launching: AtomicBool::new(false),
            restart_queued: AtomicBool::new(false),
        }
    }
}

struct LauncherShortcutState {
    combo: Mutex<KeyCombo>,
    shortcut: Mutex<Shortcut>,
    label: Mutex<String>,
    registered: Mutex<bool>,
    conflict: Mutex<Option<String>>,
}

impl Default for LauncherShortcutState {
    fn default() -> Self {
        let combo = shortcuts::parse_shortcut(DEFAULT_SHORTCUT).expect("valid default shortcut");
        Self {
            combo: Mutex::new(combo),
            shortcut: Mutex::new(shortcuts::build_shortcut(combo)),
            label: Mutex::new(shortcuts::format_shortcut(&shortcuts::build_shortcut(combo))),
            registered: Mutex::new(false),
            conflict: Mutex::new(None),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInfo {
    version: String,
    platform: String,
    exe_path: String,
    launcher_shortcut: String,
    launcher_shortcut_registered: bool,
    launcher_shortcut_conflict: Option<String>,
    deeplink_registered: bool,
    autostart_enabled: bool,
    start_minimized: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortcutUpdateResult {
    ok: bool,
    shortcut: String,
    registered: bool,
    conflict: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AutostartResult {
    ok: bool,
    enabled: bool,
    error: Option<String>,
}

fn apply_window_effects(window: &WebviewWindow) {
    let _ = window.set_effects(WindowEffectsConfig {
        effects: vec![WindowEffect::Mica, WindowEffect::Acrylic],
        state: None,
        radius: None,
        color: None,
        interactive: false,
    });
}

/// Keep the native DWM backdrop (Mica/Acrylic) in sync with the SPA theme.
/// Without this, selecting "light" in a dark OS leaves the transparent topbar
/// showing the dark Mica surface behind it.
fn apply_window_theme(window: &WebviewWindow, theme: Option<&str>) {
    let native = match theme {
        Some("light") => Some(tauri::Theme::Light),
        Some("dark") => Some(tauri::Theme::Dark),
        _ => None,
    };
    let _ = window.set_theme(native);
}

fn saved_theme(app: &AppHandle) -> Option<String> {
    prefs::read(app).ok().and_then(|prefs| prefs.theme)
}

fn sync_app_theme(app: &AppHandle, theme: Option<&str>) {
    for label in ["main", "launcher"] {
        if let Some(window) = app.get_webview_window(label) {
            apply_window_theme(&window, theme);
        }
    }
}

fn emit_window_event(window: &WebviewWindow, event: &str, detail: serde_json::Value) {
    if let (Ok(name), Ok(payload)) = (serde_json::to_string(event), serde_json::to_string(&detail)) {
        let _ = window.eval(&format!(
            "window.dispatchEvent(new CustomEvent({name}, {{ detail: {payload} }}))"
        ));
    }
}

fn resolve_boot_url(app: &AppHandle) -> Option<Url> {
    if let Some(state) = app.try_state::<DashboardUiState>() {
        if let Ok(guard) = state.boot_url.lock() {
            if let Some(url) = guard.clone() {
                return Some(url);
            }
        }
    }
    if cfg!(debug_assertions) {
        if let Some(dev) = app.config().build.dev_url.as_ref() {
            if let Ok(joined) = dev.join("boot.html") {
                return Some(joined);
            }
        }
    }
    let raw = if cfg!(windows) {
        "http://tauri.localhost/boot.html"
    } else {
        "tauri://localhost/boot.html"
    };
    Url::parse(raw).ok()
}

fn show_boot_page(app: &AppHandle) {
    if let (Some(window), Some(url)) = (app.get_webview_window("main"), resolve_boot_url(app)) {
        let already_on_boot = window
            .url()
            .map(|cur| cur.as_str() == url.as_str())
            .unwrap_or(false);
        if !already_on_boot {
            let _ = window.navigate(url);
        }
        apply_window_theme(&window, saved_theme(app).as_deref());
        apply_window_effects(&window);
    }
}

fn boot_state_view(app: &AppHandle) -> BootStateView {
    let state = app.state::<DashboardUiState>();
    let phase = state.phase.lock().map(|p| *p).unwrap_or("starting").to_string();
    let message = state.message.lock().map(|m| m.clone()).unwrap_or_default();
    let detail = state.detail.lock().map(|d| d.clone()).unwrap_or_default();
    let url = state
        .ready_url
        .lock()
        .ok()
        .and_then(|u| u.as_ref().map(|url| url.as_str().to_string()));
    let elapsed_ms = state
        .started_at
        .lock()
        .map(|at| at.elapsed().as_millis() as u64)
        .unwrap_or(0);
    let maximized = app
        .get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false);
    BootStateView {
        phase,
        message,
        detail,
        url,
        theme: saved_theme(app),
        logs_dir: aimux_home().join("logs").to_string_lossy().into_owned(),
        maximized,
        elapsed_ms,
    }
}

fn emit_boot_state(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        emit_window_event(&window, "aimux:boot-state", serde_json::to_value(boot_state_view(app)).unwrap_or_default());
    }
}

/// True for the loopback dashboard origin that the main window loads in release.
/// Excludes the Vite dev server and any plugin-owned iframe ports.
fn is_dashboard_origin(app: &AppHandle, url: &Url) -> bool {
    if url.scheme() != "http" || !matches!(url.host_str(), Some("127.0.0.1") | Some("localhost")) {
        return false;
    }
    if cfg!(debug_assertions) {
        if let Some(dev) = app.config().build.dev_url.as_ref() {
            if url.host_str() == dev.host_str() && url.port() == dev.port() {
                return false;
            }
        }
    }
    let state = app.state::<DashboardUiState>();
    let tracked = state.tracked_port.lock().map(|p| *p).unwrap_or_else(|_| sidecar::preferred_port());
    let ready_port = state.ready_url.lock().ok().and_then(|u| u.as_ref().and_then(|url| url.port()));
    url.port() == Some(tracked) || url.port() == ready_port
}

fn ready_dashboard_url(app: &AppHandle) -> Option<Url> {
    let state = app.state::<DashboardUiState>();
    let ready = state.phase.lock().map(|p| *p == "ready").unwrap_or(false);
    if !ready {
        return None;
    }
    state.ready_url.lock().ok().and_then(|u| u.clone())
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // If the backend stopped while the SPA was open, never bring the user
        // back to a dead WebView2 page — show the recovery screen instead.
        if let Ok(current) = window.url() {
            if is_dashboard_origin(app, &current) {
                let alive = sidecar::url_port(&current)
                    .map(sidecar::is_dashboard_ready)
                    .unwrap_or(false);
                if !alive {
                    show_boot_page(app);
                }
            }
        }
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn handle_deep_link(app: &AppHandle, raw: &str) {
    let Some(payload): Option<DeepLinkPayload> = deeplink::parse_deep_link(raw) else {
        return;
    };
    show_main_window(app);
    if ready_dashboard_url(app).is_none() {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        if let Some(hash) = deeplink::route_hash(&payload) {
            if let Ok(encoded) = serde_json::to_string(&hash) {
                let _ = window.eval(&format!("window.location.hash = {encoded}"));
            }
        }
        if let Ok(value) = serde_json::to_value(&payload) {
            emit_window_event(&window, "aimux:deeplink", value);
        }
    }
}

fn toggle_launcher_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("launcher") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else if ready_dashboard_url(app).is_some() {
            let _ = window.center();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = window.emit("aimux:launcher-shown", ());
        } else {
            show_main_window(app);
        }
        return;
    }

    // Only attach the quick launcher to a verified-ready dashboard origin;
    // never build it from boot.html while the backend is still starting/down.
    let Some(mut target) = ready_dashboard_url(app) else {
        show_main_window(app);
        return;
    };
    target.set_fragment(Some("/launcher"));
    target.set_query(None);
    let Ok(external) = Url::parse(target.as_str()) else {
        return;
    };

    let builder = WebviewWindowBuilder::new(app, "launcher", WebviewUrl::External(external))
        .title("aimux 快速唤起")
        .inner_size(580.0, 420.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .focused(true)
        .visible(false);

    if let Ok(window) = builder.build() {
        apply_window_theme(&window, saved_theme(&app).as_deref());
        apply_window_effects(&window);
        let app_handle = app.clone();
        window.on_window_event(move |event| match event {
            WindowEvent::Focused(false) => {
                // Debounce transient focus losses (Alt+Tab / system dialogs) before hiding.
                if let Some(win) = app_handle.get_webview_window("launcher") {
                    thread::spawn(move || {
                        thread::sleep(std::time::Duration::from_millis(280));
                        if !win.is_focused().unwrap_or(true) {
                            let _ = win.hide();
                        }
                    });
                }
            }
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if let Some(win) = app_handle.get_webview_window("launcher") {
                    let _ = win.hide();
                }
            }
            _ => {}
        });
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn mark_dashboard_ready(app: &AppHandle, backend_url: Url) -> Result<(), String> {
    let spa_url = if cfg!(debug_assertions) {
        app.config().build.dev_url.clone().unwrap_or(backend_url)
    } else {
        backend_url
    };
    let state = app.state::<DashboardUiState>();
    if let Ok(mut guard) = state.ready_url.lock() {
        *guard = Some(spa_url);
    }
    if let Ok(mut phase) = state.phase.lock() {
        *phase = "ready";
    }
    emit_boot_state(app);
    Ok(())
}

fn launch_dashboard(app: &AppHandle, force_restart: bool) -> Result<(), String> {
    let preferred = sidecar::preferred_port();
    let stay_hidden = app.state::<ShellFlags>().start_minimized;
    let theme = saved_theme(app);
    {
        let state = app.state::<DashboardUiState>();
        if let Ok(mut phase) = state.phase.lock() {
            *phase = "starting";
        }
        if let Ok(mut msg) = state.message.lock() {
            msg.clear();
        }
        if let Ok(mut detail) = state.detail.lock() {
            detail.clear();
        }
        if let Ok(mut url) = state.ready_url.lock() {
            *url = None;
        }
        if let Ok(mut port) = state.tracked_port.lock() {
            *port = preferred;
        }
        if let Ok(mut at) = state.started_at.lock() {
            *at = Instant::now();
        };
    }
    show_boot_page(app);
    emit_boot_state(app);

    // Explicit restart: stop the old child and wait for the OS to release the
    // port BEFORE spawning a replacement (prevents EADDRINUSE -> random port).
    if force_restart {
        app.state::<DashboardProcess>().kill();
        let _ = sidecar::wait_for_port_free(preferred, Duration::from_secs(3));
    }

    // Reuse an already-healthy aimux dashboard (dev backend started by
    // scripts/desktop.mjs, or an `aimux desktop` / CLI session) instead of
    // spawning a duplicate that silently falls back to an ephemeral port.
    if !force_restart && sidecar::is_dashboard_ready(preferred) {
        let url = Url::parse(&format!("http://127.0.0.1:{preferred}")).map_err(|err| err.to_string())?;
        mark_dashboard_ready(app, url.clone())?;
        if let Some(window) = app.get_webview_window("main") {
            if !cfg!(debug_assertions) {
                window.navigate(url).map_err(|err| err.to_string())?;
            }
            apply_window_theme(&window, theme.as_deref());
            apply_window_effects(&window);
            if !stay_hidden {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        return Ok(());
    }

    let resource_dir = app.path().resource_dir().ok();
    let entry = sidecar::resolve_entry(resource_dir.as_deref())?;
    let (child, rx) = sidecar::spawn_dashboard(&entry, preferred)?;
    app.state::<DashboardProcess>().set(child);

    let url = match rx.recv_timeout(sidecar::startup_timeout()) {
        Ok(Ok(url)) => url,
        Ok(Err(err)) => return Err(err),
        Err(_) => {
            app.state::<DashboardProcess>().kill();
            return Err("等待本地管理服务输出监听地址超时（20s）。请确认已安装 Node.js 18+，或设置 AIMUX_NODE 指向 node.exe。".to_string());
        }
    };
    let port = sidecar::url_port(&url).ok_or_else(|| "dashboard 返回了非法监听地址".to_string())?;
    if let Ok(mut tracked) = app.state::<DashboardUiState>().tracked_port.lock() {
        *tracked = port;
    }

    // Critical: stdout announcement only means `listen()` fired in Node. Verify
    // the loopback HTTP endpoint actually answers before navigating WebView2,
    // otherwise a slow/crashing child flashes ERR_CONNECTION_REFUSED.
    let process = app.state::<DashboardProcess>();
    if !sidecar::wait_until_ready(port, sidecar::startup_timeout(), || !process.has_exited()) {
        let exited = process.has_exited();
        if !exited {
            process.kill();
        }
        return Err(if exited {
            "本地管理服务在就绪前意外退出，请展开下方技术详情或打开日志目录排查。".to_string()
        } else {
            "本地管理服务 20 秒内未通过健康检查，已终止异常进程，可点击「重新启动服务」重试。".to_string()
        });
    }

    mark_dashboard_ready(app, url.clone())?;
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    if !cfg!(debug_assertions) {
        window.navigate(url).map_err(|err| err.to_string())?;
    }
    apply_window_theme(&window, theme.as_deref());
    apply_window_effects(&window);
    if !stay_hidden {
        let _ = window.show();
        let _ = window.set_focus();
    }
    Ok(())
}

fn start_dashboard_async(app: &AppHandle, force_restart: bool) {
    {
        let state = app.state::<DashboardUiState>();
        if state.launching.swap(true, Ordering::SeqCst) {
            if force_restart {
                state.restart_queued.store(true, Ordering::SeqCst);
            }
            return;
        }
    }
    let handle = app.clone();
    thread::spawn(move || {
        let mut force = force_restart;
        loop {
            if let Err(err) = launch_dashboard(&handle, force) {
                {
                    let state = handle.state::<DashboardUiState>();
                    if let Ok(mut phase) = state.phase.lock() {
                        *phase = "failed";
                    }
                    if let Ok(mut msg) = state.message.lock() {
                        *msg = err;
                    }
                    if let Ok(mut detail) = state.detail.lock() {
                        detail.clear();
                    }
                    if let Ok(mut url) = state.ready_url.lock() {
                        *url = None;
                    };
                }
                show_boot_page(&handle);
                emit_boot_state(&handle);
                if let Some(window) = handle.get_webview_window("main") {
                    apply_window_theme(&window, saved_theme(&handle).as_deref());
                    apply_window_effects(&window);
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            let state = handle.state::<DashboardUiState>();
            state.launching.store(false, Ordering::SeqCst);
            if !state.restart_queued.swap(false, Ordering::SeqCst) {
                break;
            }
            if state.launching.swap(true, Ordering::SeqCst) {
                break;
            }
            force = true;
        }
    });
}

#[tauri::command]
fn get_boot_state(app: AppHandle) -> BootStateView {
    boot_state_view(&app)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn get_ui_prefs(app: AppHandle) -> Result<UiPrefs, String> {
    prefs::read(&app)
}

#[tauri::command]
fn set_ui_prefs(app: AppHandle, prefs: UiPrefs) -> Result<UiPrefs, String> {
    let saved = prefs::merge_write(&app, prefs)?;
    if saved.theme.is_some() {
        sync_app_theme(&app, saved.theme.as_deref());
    }
    Ok(saved)
}

#[tauri::command]
fn restart_dashboard(app: AppHandle) -> Result<(), String> {
    show_boot_page(&app);
    start_dashboard_async(&app, true);
    Ok(())
}

#[tauri::command]
fn window_control(app: AppHandle, action: String) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or_else(|| "主窗口不存在".to_string())?;
    let result = match action.as_str() {
        "minimize" => window.minimize().map_err(|err| err.to_string()),
        "toggle-maximize" => {
            if window.is_maximized().map_err(|err| err.to_string())? {
                window.unmaximize().map_err(|err| err.to_string())
            } else {
                window.maximize().map_err(|err| err.to_string())
            }
        }
        "close" => {
            window_state::capture_and_save(&window, true);
            window.hide().map_err(|err| err.to_string())
        }
        _ => Err("不支持的窗口操作".to_string()),
    };
    if result.is_ok() {
        emit_window_event(
            &window,
            "aimux:window-state",
            serde_json::json!({ "maximized": window.is_maximized().unwrap_or(false) }),
        );
    }
    result
}

#[tauri::command]
fn is_window_maximized(app: AppHandle) -> Result<bool, String> {
    let window = app.get_webview_window("main").ok_or_else(|| "主窗口不存在".to_string())?;
    window.is_maximized().map_err(|err| err.to_string())
}

#[tauri::command]
fn toggle_launcher(app: AppHandle) -> Result<(), String> {
    toggle_launcher_window(&app);
    Ok(())
}

#[tauri::command]
fn hide_launcher(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("launcher") {
        let _ = window.hide();
    }
    Ok(())
}

#[tauri::command]
fn open_main_route(app: AppHandle, route: String) -> Result<(), String> {
    if !route.starts_with('/') || route.contains("..") || route.len() > 512 {
        return Err("非法路由".to_string());
    }
    let hash_value = format!("#{}", route);
    let js_hash = serde_json::to_string(&hash_value).map_err(|err| err.to_string())?;
    show_main_window(&app);
    if ready_dashboard_url(&app).is_none() {
        if let Some(launcher) = app.get_webview_window("launcher") {
            let _ = launcher.hide();
        }
        return Ok(());
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(&format!("window.location.hash = {js_hash};"));
        let _ = window.eval("window.dispatchEvent(new CustomEvent('aimux:refresh'))");
    }
    if let Some(launcher) = app.get_webview_window("launcher") {
        let _ = launcher.hide();
    }
    Ok(())
}

#[tauri::command]
fn read_clipboard_text() -> String {
    clipboard::read_text()
}

fn current_shortcut_label(app: &AppHandle) -> String {
    let state = app.state::<LauncherShortcutState>();
    state
        .label
        .lock()
        .map(|label| label.clone())
        .unwrap_or_else(|_| DEFAULT_SHORTCUT.to_string())
}

#[tauri::command]
fn get_desktop_info(app: AppHandle) -> DesktopInfo {
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let state = app.state::<LauncherShortcutState>();
    let launcher_shortcut = current_shortcut_label(&app);
    let launcher_shortcut_registered = state.registered.lock().map(|v| *v).unwrap_or(false);
    let launcher_shortcut_conflict = state.conflict.lock().ok().and_then(|v| v.clone());
    DesktopInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
        exe_path: exe,
        launcher_shortcut,
        launcher_shortcut_registered,
        launcher_shortcut_conflict,
        deeplink_registered: deeplink::is_registered(),
        autostart_enabled: app.autolaunch().is_enabled().unwrap_or(false),
        start_minimized: app.state::<ShellFlags>().start_minimized,
    }
}

/// Explicit user action from Settings only — never called automatically at startup.
#[tauri::command]
fn set_deeplink_enabled(enabled: bool) -> Result<bool, String> {
    let exe = std::env::current_exe()
        .map_err(|err| err.to_string())?
        .to_string_lossy()
        .into_owned();
    deeplink::set_registered(enabled, &exe)?;
    Ok(deeplink::is_registered())
}

/// Explicit user action from Settings only — never called automatically at startup.
#[tauri::command]
fn set_autostart_enabled(app: AppHandle, enabled: bool) -> AutostartResult {
    let manager = app.autolaunch();
    let outcome = if enabled {
        manager.enable()
    } else {
        manager.disable()
    };
    match outcome {
        Ok(()) => {
            let actual = manager.is_enabled().unwrap_or(false);
            AutostartResult {
                ok: actual == enabled,
                enabled: actual,
                error: if actual == enabled {
                    None
                } else {
                    Some("系统未确认开机自启状态变更".to_string())
                },
            }
        }
        Err(err) => AutostartResult {
            ok: false,
            enabled: manager.is_enabled().unwrap_or(false),
            error: Some(err.to_string()),
        },
    }
}

/// Rebind the global launcher shortcut. On registration failure (e.g. owned by
/// PowerToys Run), rolls back to the previous shortcut and reports the conflict.
#[tauri::command]
fn set_launcher_shortcut(app: AppHandle, shortcut: String) -> ShortcutUpdateResult {
    let combo = match shortcuts::parse_shortcut(&shortcut) {
        Ok(combo) => combo,
        Err(err) => {
            let active = current_shortcut_label(&app);
            return ShortcutUpdateResult {
                ok: false,
                shortcut: active,
                registered: app.state::<LauncherShortcutState>().registered.lock().map(|v| *v).unwrap_or(false),
                conflict: None,
                error: Some(err),
            };
        }
    };
    let next = shortcuts::build_shortcut(combo);
    let label = shortcuts::format_shortcut(&next);
    let state = app.state::<LauncherShortcutState>();
    let Ok(mut current_combo) = state.combo.lock() else {
        let active = current_shortcut_label(&app);
        return ShortcutUpdateResult {
            ok: false,
            shortcut: active,
            registered: false,
            conflict: None,
            error: Some("快捷键状态锁已损坏".to_string()),
        };
    };
    let previous_combo = *current_combo;
    let previous = shortcuts::build_shortcut(previous_combo);

    if previous == next {
        let registered = app.global_shortcut().is_registered(next);
        if registered {
            if let Ok(mut flag) = state.registered.lock() {
                *flag = true;
            }
            if let Ok(mut conflict) = state.conflict.lock() {
                *conflict = None;
            }
            return ShortcutUpdateResult {
                ok: true,
                shortcut: label,
                registered: true,
                conflict: None,
                error: None,
            };
        }
    }

    let _ = app.global_shortcut().unregister(previous);
    match app.global_shortcut().register(next) {
        Ok(()) => {
            *current_combo = combo;
            if let Ok(mut sc) = state.shortcut.lock() {
                *sc = next;
            }
            if let Ok(mut lbl) = state.label.lock() {
                *lbl = label.clone();
            }
            if let Ok(mut flag) = state.registered.lock() {
                *flag = true;
            }
            if let Ok(mut conflict) = state.conflict.lock() {
                *conflict = None;
            }
            let patch = UiPrefs {
                launcher_shortcut: Some(label.clone()),
                ..UiPrefs::default()
            };
            let _ = prefs::merge_write(&app, patch);
            if let Ok(alerts) = app.state::<TrayState>().alerts.lock() {
                if let Ok(menu) = build_tray_menu(&app, &alerts) {
                    if let Some(tray) = app.tray_by_id("main") {
                        let _ = tray.set_menu(Some(menu));
                    }
                }
            }
            ShortcutUpdateResult {
                ok: true,
                shortcut: label,
                registered: true,
                conflict: None,
                error: None,
            }
        }
        Err(err) => {
            let rolled_back = app.global_shortcut().register(previous).is_ok();
            if let Ok(mut flag) = state.registered.lock() {
                *flag = rolled_back;
            }
            let detail = format!("{}{}", shortcuts::conflict_hint(&label), if rolled_back { "，已恢复原快捷键" } else { "" });
            if let Ok(mut conflict) = state.conflict.lock() {
                *conflict = Some(detail.clone());
            }
            ShortcutUpdateResult {
                ok: false,
                shortcut: current_shortcut_label(&app),
                registered: rolled_back,
                conflict: Some(detail),
                error: Some(format!("无法注册 {label}：{err}")),
            }
        }
    }
}

fn aimux_home() -> PathBuf {
    if let Ok(custom) = std::env::var("AIMUX_HOME") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_default()
        .join(".aimux")
}

/// Validate that a downloaded update installer is an `aimux_*.msi` or
/// `aimux_*-setup.exe` directly inside `$AIMUX_HOME/updates`. Returns the
/// canonical path and whether it is an MSI (vs. an NSIS executable).
fn validate_update_installer_in(raw: &str, home: &Path) -> Result<(PathBuf, bool), String> {
    let candidate = PathBuf::from(raw.trim());
    let updates_dir = home.join("updates");
    let canonical_dir = updates_dir
        .canonicalize()
        .map_err(|_| "尚未下载更新安装包".to_string())?;
    let canonical_file = candidate
        .canonicalize()
        .map_err(|err| format!("安装包不存在：{err}"))?;
    if canonical_file.parent() != Some(canonical_dir.as_path()) {
        return Err("安装包路径不在受信任的更新目录内".to_string());
    }
    let file_name = canonical_file
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let lower = file_name.to_ascii_lowercase();
    if !lower.starts_with("aimux_") {
        return Err("非法的安装包文件名".to_string());
    }
    let is_msi = lower.ends_with(".msi");
    let is_nsis = lower.ends_with("-setup.exe");
    if !is_msi && !is_nsis {
        return Err("仅允许打开 aimux 的 .msi 或 -setup.exe 安装包".to_string());
    }
    Ok((canonical_file, is_msi))
}

fn validate_update_installer(raw: &str) -> Result<(PathBuf, bool), String> {
    validate_update_installer_in(raw, &aimux_home())
}

/// Launch a previously SHA256-verified NSIS (.exe) or MSI installer downloaded
/// by the dashboard server, then exit so the installer can replace the running
/// binary cleanly.
#[tauri::command]
fn open_desktop_installer(app: AppHandle, path: String) -> Result<(), String> {
    let (canonical_file, is_msi) = validate_update_installer(&path)?;
    if let Some(window) = app.get_webview_window("main") {
        window_state::capture_and_save(&window, true);
    }
    if is_msi {
        Command::new("msiexec.exe")
            .arg("/i")
            .arg(&canonical_file)
            .spawn()
            .map_err(|err| format!("无法启动 Windows 安装程序：{err}"))?;
    } else {
        Command::new(&canonical_file)
            .spawn()
            .map_err(|err| format!("无法启动 NSIS 安装程序：{err}"))?;
    }
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(std::time::Duration::from_millis(400));
        handle.exit(0);
    });
    Ok(())
}

/// Directories open directly in Explorer. Files are only allowed inside
/// `$AIMUX_HOME` and are revealed with `/select,` (never executed), so the
/// web UI can point the user at an exported file without shell injection.
fn resolve_explorer_target(raw: &str, home: &Path) -> Result<(PathBuf, bool), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("路径为空".to_string());
    }
    let target = Path::new(trimmed);
    if target.is_dir() {
        return Ok((target.to_path_buf(), false));
    }
    if !target.is_file() {
        return Err("路径不存在".to_string());
    }
    let canonical_file = target.canonicalize().map_err(|err| format!("无法解析文件路径：{err}"))?;
    let canonical_home = home.canonicalize().map_err(|err| format!("无法解析 AIMUX_HOME：{err}"))?;
    if !canonical_file.starts_with(&canonical_home) {
        return Err("仅允许定位 AIMUX_HOME 内的文件".to_string());
    }
    Ok((canonical_file, true))
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let lower = url.trim().to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("仅允许打开 http/https 链接".to_string());
    }
    #[cfg(windows)]
    {
        Command::new("rundll32.exe")
            .arg("url.dll,FileProtocolHandler")
            .arg(url.trim())
            .spawn()
            .map_err(|err| format!("无法打开系统浏览器：{err}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url.trim())
            .spawn()
            .map_err(|err| format!("无法打开系统浏览器：{err}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(url.trim())
            .spawn()
            .map_err(|err| format!("无法打开系统浏览器：{err}"))?;
    }
    Ok(())
}

#[tauri::command]
fn open_local_path(path: String) -> Result<(), String> {
    let (target, is_file) = resolve_explorer_target(&path, &aimux_home())?;
    #[cfg(windows)]
    {
        let arg = if is_file {
            format!("/select,{}", target.display())
        } else {
            target.display().to_string()
        };
        Command::new("explorer.exe")
            .arg(arg)
            .spawn()
            .map_err(|err| format!("无法打开资源管理器：{err}"))?;
    }
    #[cfg(not(windows))]
    {
        let _ = (target, is_file);
    }
    Ok(())
}

fn build_tray_menu(app: &AppHandle, alerts: &[TrayAlertItem]) -> tauri::Result<Menu<tauri::Wry>> {
    let shortcut_label = current_shortcut_label(app);
    let show = MenuItem::with_id(app, "show", "显示控制台", true, None::<&str>)?;
    let launcher = MenuItem::with_id(
        app,
        "launcher",
        format!("快速唤起（{shortcut_label}）"),
        true,
        None::<&str>,
    )?;
    let reload = MenuItem::with_id(app, "reload", "刷新页面", true, None::<&str>)?;
    let restart = MenuItem::with_id(app, "restart", "重新启动服务", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出管理端", true, None::<&str>)?;
    let mut builder = MenuBuilder::new(app).items(&[&show, &launcher]);

    if !alerts.is_empty() {
        let sep = PredefinedMenuItem::separator(app)?;
        let header = MenuItem::with_id(
            app,
            "err-header",
            format!("最近错误（{}）", alerts.len()),
            false,
            None::<&str>,
        )?;
        builder = builder.items(&[&sep, &header]);
        for (index, alert) in alerts.iter().take(3).enumerate() {
            let label: String = alert.title.chars().take(56).collect();
            let item = MenuItem::with_id(app, format!("err-{index}"), label, true, None::<&str>)?;
            builder = builder.item(&item);
        }
    }

    let sep2 = PredefinedMenuItem::separator(app)?;
    builder
        .items(&[&sep2, &reload, &restart, &quit])
        .build()
}

#[tauri::command]
fn set_tray_alert(app: AppHandle, count: u32, items: Vec<TrayAlertItem>) -> Result<(), String> {
    let state = app.state::<TrayState>();
    let mut guard = state.alerts.lock().map_err(|_| "托盘状态锁已损坏".to_string())?;
    *guard = items.into_iter().take(3).collect();
    let menu = build_tray_menu(&app, &guard).map_err(|err| err.to_string())?;
    if let Some(tray) = app.tray_by_id("main") {
        let tooltip = if count > 0 {
            format!("aimux · {count} 条新错误")
        } else {
            "aimux".to_string()
        };
        tray.set_menu(Some(menu)).map_err(|err| err.to_string())?;
        tray.set_tooltip(Some(tooltip)).map_err(|err| err.to_string())?;
    }
    Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_tray_menu(app, &[])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("aimux")
        .on_menu_event(|app, event| {
            let id = event.id.as_ref();
            match id {
                "show" => show_main_window(app),
                "launcher" => toggle_launcher_window(app),
                "reload" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let on_spa = window
                            .url()
                            .map(|u| is_dashboard_origin(app, &u))
                            .unwrap_or(false);
                        if on_spa && ready_dashboard_url(app).is_some() {
                            let _ = window.eval("window.location.reload()");
                        } else {
                            start_dashboard_async(app, false);
                        }
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
                "restart" => start_dashboard_async(app, true),
                "quit" => app.exit(0),
                _ if id.starts_with("err-") && id != "err-header" => {
                    show_main_window(app);
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.eval("window.location.hash = '#/logs?level=error'");
                    }
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Returns the loopback backend port that failed health-check while the UI was
/// marked ready. `ready_url` points at the SPA origin (Vite `localhost:5173` in
/// dev, loopback in release), so the backend port MUST come from `tracked_port`.
fn unhealthy_backend_port(state: &DashboardUiState, child_exited: bool) -> Option<u16> {
    let ready = state.phase.lock().map(|p| *p == "ready").unwrap_or(false);
    if !ready {
        return None;
    }
    let port = state
        .tracked_port
        .lock()
        .map(|p| *p)
        .unwrap_or_else(|_| sidecar::preferred_port());
    let backend_alive = sidecar::is_dashboard_ready(port);
    if child_exited && !backend_alive {
        Some(port)
    } else {
        None
    }
}

fn start_dashboard_watchdog(app: &AppHandle) {
    let handle = app.clone();
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_millis(1500));
            let child_exited = handle.state::<DashboardProcess>().has_exited();
            let failed = {
                let state = handle.state::<DashboardUiState>();
                unhealthy_backend_port(&state, child_exited)
            };
            if let Some(_port) = failed {
                {
                    let state = handle.state::<DashboardUiState>();
                    if let Ok(mut phase) = state.phase.lock() {
                        *phase = "failed";
                    }
                    if let Ok(mut msg) = state.message.lock() {
                        *msg = "本地管理服务进程已意外退出，可点击下方按钮重新启动。".to_string();
                    }
                    if let Ok(mut url) = state.ready_url.lock() {
                        *url = None;
                    };
                }
                show_boot_page(&handle);
                emit_boot_state(&handle);
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start_minimized = std::env::args().any(|arg| arg == "--minimized");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let from_background_start = args.iter().any(|arg| arg == "--minimized");
            if !from_background_start {
                show_main_window(app);
            }
            for arg in args {
                if arg.to_ascii_lowercase().starts_with("aimux://") {
                    handle_deep_link(app, &arg);
                }
            }
        }))
        .plugin(tauri_plugin_autostart::Builder::new().args(["--minimized"]).build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    let active = {
                        let state = app.state::<LauncherShortcutState>();
                        state.shortcut.lock().map(|sc| *sc).ok()
                    };
                    if active.as_ref() == Some(shortcut) {
                        toggle_launcher_window(app);
                    }
                })
                .build(),
        )
        .manage(DashboardProcess::default())
        .manage(DashboardUiState::default())
        .manage(PrefsState::default())
        .manage(TrayState::default())
        .manage(WindowStateGuard::default())
        .manage(LauncherShortcutState::default())
        .manage(ShellFlags { start_minimized })
        .invoke_handler(tauri::generate_handler![
            get_boot_state,
            quit_app,
            get_ui_prefs,
            set_ui_prefs,
            restart_dashboard,
            set_tray_alert,
            window_control,
            is_window_maximized,
            toggle_launcher,
            hide_launcher,
            open_main_route,
            read_clipboard_text,
            get_desktop_info,
            set_deeplink_enabled,
            set_autostart_enabled,
            set_launcher_shortcut,
            open_desktop_installer,
            open_external_url,
            open_local_path
        ])
        .setup(move |app| {
            // Build `main` in Rust so `on_navigation` can veto any navigation to
            // a down loopback dashboard (e.g. F5 / Ctrl+R after a crash) before
            // WebView2 can ever display its raw ERR_CONNECTION_REFUSED page.
            let nav_handle = app.handle().clone();
            let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("boot.html".into()))
                .title("aimux")
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 640.0)
                .resizable(true)
                .fullscreen(false)
                .visible(false)
                .center()
                .decorations(false)
                .transparent(true)
                .drag_and_drop(true)
                .on_navigation(move |url| {
                    let handle = &nav_handle;
                    if !is_dashboard_origin(handle, &url) {
                        return true;
                    }
                    if let Some(ready) = ready_dashboard_url(handle) {
                        if ready.port() == url.port() {
                            if let Some(port) = sidecar::url_port(&url) {
                                if sidecar::is_dashboard_ready(port) {
                                    return true;
                                }
                            } else if cfg!(debug_assertions) {
                                return true;
                            }
                        }
                    }
                    let redirect = handle.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(30));
                        show_boot_page(&redirect);
                    });
                    false
                })
                .build()?;
            if let Ok(current) = main.url() {
                // Before first navigation commits, WebView2 may still report
                // about:blank — only cache an actual boot.html URL.
                if current.path().ends_with("boot.html") {
                    if let Ok(mut boot) = app.state::<DashboardUiState>().boot_url.lock() {
                        *boot = Some(current);
                    }
                }
            }
            window_state::restore(&main);
            build_tray(app.handle())?;

            let configured = prefs::read(app.handle())
                .ok()
                .and_then(|prefs| prefs.launcher_shortcut)
                .unwrap_or_else(|| DEFAULT_SHORTCUT.to_string());
            let parsed = shortcuts::parse_shortcut(&configured)
                .or_else(|_| shortcuts::parse_shortcut(DEFAULT_SHORTCUT))
                .expect("valid fallback shortcut");
            let shortcut = shortcuts::build_shortcut(parsed);
            let label = shortcuts::format_shortcut(&shortcut);
            {
                let state = app.state::<LauncherShortcutState>();
                if let Ok(mut combo) = state.combo.lock() {
                    *combo = parsed;
                }
                if let Ok(mut sc) = state.shortcut.lock() {
                    *sc = shortcut;
                }
                if let Ok(mut lbl) = state.label.lock() {
                    *lbl = label.clone();
                };
            }
            // Another app may already own the shortcut (e.g. PowerToys Run).
            // Never block shell startup; surface the conflict in Settings.
            match app.global_shortcut().register(shortcut) {
                Ok(()) => {
                    let state = app.state::<LauncherShortcutState>();
                    if let Ok(mut flag) = state.registered.lock() {
                        *flag = true;
                    }
                    if let Ok(menu) = build_tray_menu(app.handle(), &[]) {
                        if let Some(tray) = app.tray_by_id("main") {
                            let _ = tray.set_menu(Some(menu));
                        }
                    }
                }
                Err(err) => {
                    let state = app.state::<LauncherShortcutState>();
                    let detail = shortcuts::conflict_hint(&label);
                    eprintln!("aimux: unable to register {label} shortcut: {err}");
                    if let Ok(mut conflict) = state.conflict.lock() {
                        *conflict = Some(format!("{detail}，当前唤起快捷键未生效"));
                    };
                }
            }
            for arg in std::env::args() {
                if arg.to_ascii_lowercase().starts_with("aimux://") {
                    handle_deep_link(app.handle(), &arg);
                }
            }
            start_dashboard_async(app.handle(), false);
            start_dashboard_watchdog(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                // Closing the management window only hides it to the tray.
                // Installed plugins run independently of this shell either way.
                api.prevent_close();
                if let Some(win) = window.app_handle().get_webview_window("main") {
                    window_state::capture_and_save(&win, true);
                }
                let _ = window.hide();
            }
            WindowEvent::Resized(_) => {
                if let Some(win) = window.app_handle().get_webview_window("main") {
                    emit_window_event(
                        &win,
                        "aimux:window-state",
                        serde_json::json!({ "maximized": win.is_maximized().unwrap_or(false) }),
                    );
                    window_state::capture_and_save(&win, false);
                }
            }
            WindowEvent::Moved(_) => {
                if let Some(win) = window.app_handle().get_webview_window("main") {
                    window_state::capture_and_save(&win, false);
                }
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("failed to build aimux desktop shell")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                if let Some(win) = app.get_webview_window("main") {
                    window_state::capture_and_save(&win, true);
                }
                app.state::<DashboardProcess>().kill();
            }
        });
}

#[cfg(test)]
mod acl_tests {
    use std::collections::BTreeMap;
    use tauri::utils::acl::{
        capability::Capability, manifest::Manifest, resolved::Resolved, ExecutionContext,
    };
    use tauri::utils::platform::Target;
    use tauri::utils::url::UrlPattern;
    use tauri::Url;

    const COMMANDS: &[&str] = &[
        "get_boot_state", "quit_app", "get_ui_prefs", "set_ui_prefs",
        "restart_dashboard", "set_tray_alert", "window_control", "is_window_maximized",
        "toggle_launcher", "hide_launcher", "open_main_route", "read_clipboard_text",
        "get_desktop_info", "set_deeplink_enabled", "set_autostart_enabled",
        "set_launcher_shortcut", "open_desktop_installer", "open_external_url", "open_local_path",
    ];

    #[test]
    fn loopback_dashboard_origin_resolves_custom_commands_but_external_origins_do_not() {
        let cap: Capability = serde_json::from_str(include_str!("../capabilities/default.json"))
            .expect("valid default capability");
        let acl: BTreeMap<String, Manifest> =
            serde_json::from_str(include_str!("../gen/schemas/acl-manifests.json"))
                .expect("valid generated acl manifests");
        let capabilities = BTreeMap::from([(cap.identifier.clone(), cap)]);
        let resolved = Resolved::resolve(&acl, capabilities, Target::current())
            .expect("ACL resolves cleanly");

        let loopback = ExecutionContext::Remote {
            url: "http://127.0.0.1:*".parse::<UrlPattern>().unwrap(),
        };
        let localhost = ExecutionContext::Remote {
            url: "http://localhost:*".parse::<UrlPattern>().unwrap(),
        };
        let request_url = Url::parse("http://127.0.0.1:4783/").unwrap();
        let evil_url = Url::parse("https://evil.example.com/").unwrap();

        for command in COMMANDS {
            let entries = resolved
                .allowed_commands
                .get(*command)
                .unwrap_or_else(|| panic!("{command} must be granted by an app permission"));

            for window in ["main", "launcher"] {
                let matches_loopback = entries.iter().any(|entry| {
                    entry.windows.iter().any(|w| w.matches(window))
                        && match &entry.context {
                            ExecutionContext::Local => true,
                            ExecutionContext::Remote { url } => {
                                let ctx = ExecutionContext::Remote { url: url.clone() };
                                (ctx == loopback || ctx == localhost) && url.test(&request_url)
                            }
                        }
                });
                assert!(matches_loopback, "{command} must be reachable on {window} from loopback dashboard");
            }

            let matches_evil = entries.iter().any(|entry| match &entry.context {
                ExecutionContext::Remote { url } => url.test(&evil_url),
                ExecutionContext::Local => false,
            });
            assert!(!matches_evil, "{command} must not be reachable from external origins");
        }
    }
}

#[cfg(test)]
mod update_installer_tests {
    use super::validate_update_installer_in;
    use std::fs;

    #[test]
    fn accepts_verified_nsis_and_msi_inside_updates_dir_only() {
        let base = std::env::temp_dir().join(format!("aimux-installer-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let home = base.join("home");
        let updates = home.join("updates");
        fs::create_dir_all(&updates).unwrap();

        let nsis = updates.join("aimux_0.2.0_x64-setup.exe");
        let msi = updates.join("aimux_0.2.0_x64.msi");
        let evil_exe = updates.join("aimux_evil.exe");
        let outside = base.join("aimux_0.2.0_x64-setup.exe");
        fs::write(&nsis, b"MZ").unwrap();
        fs::write(&msi, b"MZ").unwrap();
        fs::write(&evil_exe, b"MZ").unwrap();
        fs::write(&outside, b"MZ").unwrap();

        let (p1, is_msi1) = validate_update_installer_in(nsis.to_str().unwrap(), &home).unwrap();
        assert!(p1.ends_with("aimux_0.2.0_x64-setup.exe"));
        assert!(!is_msi1);

        let (p2, is_msi2) = validate_update_installer_in(msi.to_str().unwrap(), &home).unwrap();
        assert!(p2.ends_with("aimux_0.2.0_x64.msi"));
        assert!(is_msi2);

        assert!(validate_update_installer_in(evil_exe.to_str().unwrap(), &home).is_err());
        assert!(validate_update_installer_in(outside.to_str().unwrap(), &home).is_err());

        let _ = fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod explorer_tests {
    use super::resolve_explorer_target;
    use std::fs;

    #[test]
    fn opens_directories_and_reveals_files_inside_home_only() {
        let base = std::env::temp_dir().join(format!("aimux-explorer-test-{}", std::process::id()));
        let home = base.join("home");
        let exports = home.join("exports");
        let outside = base.join("outside.txt");
        fs::create_dir_all(&exports).unwrap();
        fs::write(exports.join("aimux-logs-test.csv"), "a,b\n").unwrap();
        fs::write(&outside, "secret\n").unwrap();

        let (dir, is_file) = resolve_explorer_target(exports.to_str().unwrap(), &home).unwrap();
        assert_eq!(dir, exports);
        assert!(!is_file);

        let (file, is_file) = resolve_explorer_target(exports.join("aimux-logs-test.csv").to_str().unwrap(), &home).unwrap();
        assert!(file.ends_with("aimux-logs-test.csv"));
        assert!(is_file);

        assert!(resolve_explorer_target(outside.to_str().unwrap(), &home).is_err());
        assert!(resolve_explorer_target("", &home).is_err());
        assert!(resolve_explorer_target(base.join("missing").to_str().unwrap(), &home).is_err());

        let _ = fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod watchdog_tests {
    use super::{unhealthy_backend_port, DashboardUiState};
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, TcpListener};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::thread;
    use tauri::Url;

    #[test]
    fn dev_spa_ready_url_never_causes_false_backend_failure() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::clone(&stop);
        let handle = thread::spawn(move || {
            while !stop_flag.load(Ordering::SeqCst) {
                let Ok((mut stream, _)) = listener.accept() else { break };
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"ok\":true}");
            }
        });

        let state = DashboardUiState::default();
        // Dev mode (`dev-desktop.cmd`): SPA lives on Vite, backend is reused on `port`.
        *state.ready_url.lock().unwrap() = Some(Url::parse("http://localhost:5173/").unwrap());
        *state.tracked_port.lock().unwrap() = port;
        *state.phase.lock().unwrap() = "ready";

        // Even without an owned sidecar child, a healthy tracked port must NOT fail.
        assert_eq!(unhealthy_backend_port(&state, true), None);

        // Starting phase never triggers watchdog failure.
        *state.phase.lock().unwrap() = "starting";
        assert_eq!(unhealthy_backend_port(&state, true), None);

        stop.store(true, Ordering::SeqCst);
        let _ = std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port));
        let _ = handle.join();

        // Once the backend on `tracked_port` is gone, dev SPA URL must not mask the outage.
        *state.phase.lock().unwrap() = "ready";
        assert_eq!(unhealthy_backend_port(&state, true), Some(port));
        assert_eq!(unhealthy_backend_port(&state, false), None);
    }
}

