use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const MIN_WIDTH: u32 = 640;
const MIN_HEIGHT: u32 = 480;
const DEFAULT_WIDTH: u32 = 1280;
const DEFAULT_HEIGHT: u32 = 800;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Default)]
pub struct WindowStateGuard {
    pub lock: Mutex<()>,
    pub last_saved_ms: Mutex<u64>,
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    Ok(dir.join("window-state.json"))
}

fn is_valid_normal_size(width: u32, height: u32) -> bool {
    (MIN_WIDTH..=16_384).contains(&width) && (MIN_HEIGHT..=16_384).contains(&height)
}

pub fn read(app: &AppHandle) -> Option<WindowState> {
    let path = state_path(app).ok()?;
    let raw = fs::read_to_string(path).ok()?;
    let state: WindowState = serde_json::from_str(&raw).ok()?;
    if !is_valid_normal_size(state.width, state.height) {
        return None;
    }
    Some(state)
}

fn write_atomic(app: &AppHandle, state: &WindowState) -> Result<(), String> {
    let path = state_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(state).map_err(|err| err.to_string())?;
    fs::write(&tmp, body).map_err(|err| err.to_string())?;
    if let Err(first_err) = fs::rename(&tmp, &path) {
        if path.exists() {
            fs::remove_file(&path).map_err(|err| err.to_string())?;
            fs::rename(&tmp, &path).map_err(|err| err.to_string())?;
        } else {
            return Err(first_err.to_string());
        }
    }
    Ok(())
}

/// Centered default window occupying at most 85% of the monitor's work area.
fn default_bounds(area_pos: PhysicalPosition<i32>, area_size: PhysicalSize<u32>) -> WindowState {
    let max_w = ((area_size.width as u64) * 85 / 100) as u32;
    let max_h = ((area_size.height as u64) * 85 / 100) as u32;
    let width = DEFAULT_WIDTH.min(max_w).clamp(MIN_WIDTH.min(area_size.width), area_size.width.max(1));
    let height = DEFAULT_HEIGHT.min(max_h).clamp(MIN_HEIGHT.min(area_size.height), area_size.height.max(1));
    let x = area_pos.x.saturating_add(((area_size.width.saturating_sub(width)) / 2) as i32);
    let y = area_pos.y.saturating_add(((area_size.height.saturating_sub(height)) / 2) as i32);
    WindowState { x, y, width, height, maximized: false }
}

/// Older builds captured `outer_size()` even while maximized, persisting the
/// full work-area rect as the "normal" bounds. Detect that polluted shape and
/// fall back to a centered default window instead of opening full-screen.
fn looks_like_maximized_rect(state: &WindowState, area_pos: PhysicalPosition<i32>, area_size: PhysicalSize<u32>) -> bool {
    let near_left = (state.x as i64 - area_pos.x as i64).abs() <= 16;
    let near_top = (state.y as i64 - area_pos.y as i64).abs() <= 16;
    let covers_width = state.width as i64 >= area_size.width as i64 - 24;
    let covers_height = state.height as i64 >= area_size.height as i64 - 24;
    near_left && near_top && covers_width && covers_height
}

fn clamp_to_work_area(
    state: &WindowState,
    area_pos: PhysicalPosition<i32>,
    area_size: PhysicalSize<u32>,
) -> WindowState {
    if area_size.width == 0 || area_size.height == 0 {
        return state.clone();
    }
    if looks_like_maximized_rect(state, area_pos, area_size) {
        return default_bounds(area_pos, area_size);
    }
    let width = state.width.clamp(MIN_WIDTH.min(area_size.width), area_size.width);
    let height = state.height.clamp(MIN_HEIGHT.min(area_size.height), area_size.height);
    let max_x = (area_pos.x as i64 + area_size.width as i64 - width as i64) as i32;
    let max_y = (area_pos.y as i64 + area_size.height as i64 - height as i64) as i32;
    let x = state.x.clamp(area_pos.x.min(max_x), area_pos.x.max(max_x));
    let y = state.y.clamp(area_pos.y.min(max_y), area_pos.y.max(max_y));
    WindowState { x, y, width, height, maximized: state.maximized }
}

/// Merge a live window probe into the persisted state. Maximized or minimized
/// probes must NEVER overwrite the normal (restore) bounds — on Windows,
/// `outer_size()` while maximized returns the full work area.
fn merge_capture(
    prev: Option<WindowState>,
    normal_bounds: Option<(i32, i32, u32, u32)>,
    maximized: bool,
    minimized: bool,
) -> Option<WindowState> {
    if !maximized && !minimized {
        if let Some((x, y, width, height)) = normal_bounds {
            if is_valid_normal_size(width, height) {
                return Some(WindowState { x, y, width, height, maximized: false });
            }
        }
    }
    prev.map(|mut state| {
        state.maximized = maximized;
        state
    })
}

/// Restore saved geometry, clamped onto a currently connected monitor's work area.
/// Falls back to Tauri's default `.center()` when no monitor overlaps the saved rect.
pub fn restore(window: &WebviewWindow) {
    let app = window.app_handle();
    let Some(state) = read(&app) else {
        return;
    };
    let monitors = window.available_monitors().unwrap_or_default();
    let mut best: Option<(i64, WindowState)> = None;

    for monitor in &monitors {
        let area = monitor.work_area();
        let left = area.position.x.max(state.x);
        let top = area.position.y.max(state.y);
        let right = (area.position.x + area.size.width as i32)
            .min(state.x.saturating_add(state.width as i32));
        let bottom = (area.position.y + area.size.height as i32)
            .min(state.y.saturating_add(state.height as i32));
        if right <= left || bottom <= top {
            continue;
        }
        let overlap = (right - left) as i64 * (bottom - top) as i64;
        let candidate = clamp_to_work_area(&state, area.position, area.size);
        if best.as_ref().map_or(true, |(prev, _)| overlap > *prev) {
            best = Some((overlap, candidate));
        }
    }

    if let Some((_, target)) = best {
        // Always apply normal bounds BEFORE maximizing so Windows records a valid
        // restore rectangle; otherwise `unmaximize()` snaps back to full-screen.
        let _ = window.unmaximize();
        let _ = window.set_size(PhysicalSize::new(target.width, target.height));
        let _ = window.set_position(PhysicalPosition::new(target.x, target.y));
        if target.maximized {
            let _ = window.maximize();
        }
    }
}

/// Capture the normal (unmaximized) bounds and persist them, throttled to at most
/// one write per second unless `force` is set (e.g. when hiding to tray).
pub fn capture_and_save(window: &WebviewWindow, force: bool) {
    if window.label() != "main" || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    let app = window.app_handle();
    let guard = app.state::<WindowStateGuard>();

    let normal_bounds = if !maximized && !minimized {
        match (window.outer_position(), window.outer_size()) {
            (Ok(pos), Ok(size)) => Some((pos.x, pos.y, size.width, size.height)),
            _ => None,
        }
    } else {
        None
    };
    let Some(state) = merge_capture(read(&app), normal_bounds, maximized, minimized) else {
        return;
    };

    let Ok(_guard) = guard.lock.lock() else {
        return;
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if let Ok(mut last) = guard.last_saved_ms.lock() {
        if !force && now.saturating_sub(*last) < 1000 {
            return;
        }
        *last = now;
    }
    let _ = write_atomic(&app, &state);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work_area() -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
        (PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1040))
    }

    #[test]
    fn deserializes_window_state_with_defaults() {
        let parsed: WindowState = serde_json::from_str(
            r#"{"x":-1200,"y":40,"width":1280,"height":800,"maximized":true}"#,
        )
        .unwrap();
        assert_eq!(parsed.x, -1200);
        assert!(parsed.maximized);
        let legacy: WindowState =
            serde_json::from_str(r#"{"x":0,"y":0,"width":1024,"height":720}"#).unwrap();
        assert!(!legacy.maximized);
    }

    #[test]
    fn maximized_capture_preserves_normal_restore_bounds() {
        let normal = WindowState {
            x: 120,
            y: 80,
            width: 1280,
            height: 800,
            maximized: false,
        };
        // Simulated Windows maximized probe: full work-area size at (0, 0).
        let merged = merge_capture(
            Some(normal.clone()),
            Some((0, 0, 1938, 1030)),
            true,
            false,
        )
        .unwrap();
        assert_eq!(merged.x, 120);
        assert_eq!(merged.y, 80);
        assert_eq!(merged.width, 1280);
        assert_eq!(merged.height, 800);
        assert!(merged.maximized);

        // First-run maximize with no prior state must not persist full-screen bounds.
        assert!(merge_capture(None, Some((0, 0, 1938, 1030)), true, false).is_none());
        assert_eq!(
            merge_capture(Some(normal.clone()), None, false, true).unwrap(),
            WindowState { maximized: false, ..normal }
        );
    }

    #[test]
    fn normal_capture_updates_bounds_and_clears_maximized() {
        let prev = WindowState { x: 0, y: 0, width: 1280, height: 800, maximized: true };
        let merged = merge_capture(Some(prev), Some((200, 100, 1440, 900)), false, false).unwrap();
        assert_eq!(merged, WindowState { x: 200, y: 100, width: 1440, height: 900, maximized: false });
    }

    #[test]
    fn polluted_fullscreen_bounds_fall_back_to_centered_default() {
        let (pos, size) = work_area();
        let polluted = WindowState { x: 0, y: 0, width: 1938, height: 1030, maximized: false };
        let fixed = clamp_to_work_area(&polluted, pos, size);
        assert!(!fixed.maximized);
        assert!(fixed.width < size.width && fixed.height < size.height);
        assert_eq!(fixed.x, (size.width - fixed.width) as i32 / 2);
        assert_eq!(fixed.y, (size.height - fixed.height) as i32 / 2);
    }

    #[test]
    fn normal_bounds_are_preserved_and_offscreen_positions_clamped() {
        let (pos, size) = work_area();
        let normal = WindowState { x: 150, y: 90, width: 1280, height: 800, maximized: true };
        assert_eq!(clamp_to_work_area(&normal, pos, size), normal);

        let offscreen = WindowState { x: 1800, y: 950, width: 1280, height: 800, maximized: false };
        let clamped = clamp_to_work_area(&offscreen, pos, size);
        assert_eq!(clamped.x, 640);
        assert_eq!(clamped.y, 240);
        assert_eq!((clamped.width, clamped.height), (1280, 800));
    }
}
