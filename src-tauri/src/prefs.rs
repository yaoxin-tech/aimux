use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Default, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiPrefs {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar_collapsed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub density: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_width: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launcher_shortcut: Option<String>,
    /// UI flags below live here too so they survive loopback port changes
    /// (WebView2 localStorage is scoped to `http://127.0.0.1:<port>`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub onboarded: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_seen_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub palette_recent: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clipboard_ignored: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tray_seen_error_ts: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matrix_hidden_hosts: Option<Vec<String>>,
}

fn clean_string(value: Option<String>, max_len: usize) -> Option<String> {
    let trimmed = value?.trim().to_string();
    if trimmed.is_empty() || trimmed.chars().count() > max_len {
        return None;
    }
    Some(trimmed)
}

fn clean_list(value: Option<Vec<String>>, max_items: usize, max_len: usize) -> Option<Vec<String>> {
    let items = value?;
    let mut out: Vec<String> = Vec::new();
    for item in items {
        if let Some(clean) = clean_string(Some(item), max_len) {
            if !out.contains(&clean) {
                out.push(clean);
            }
        }
        if out.len() >= max_items {
            break;
        }
    }
    Some(out)
}

impl UiPrefs {
    /// Only accept known keys/values so the WebView cannot write arbitrary data.
    pub fn sanitized(self) -> Self {
        let theme = match self.theme.as_deref() {
            Some(value @ ("light" | "dark" | "auto")) => Some(value.to_string()),
            _ => None,
        };
        let sidebar_mode = match self.sidebar_mode.as_deref() {
            Some(value @ ("expanded" | "collapsed" | "rail")) => Some(value.to_string()),
            _ => None,
        };
        let density = match self.density.as_deref() {
            Some(value @ ("comfortable" | "compact")) => Some(value.to_string()),
            _ => None,
        };
        let content_width = match self.content_width.as_deref() {
            Some(value @ ("1200" | "1440" | "fluid")) => Some(value.to_string()),
            _ => None,
        };
        let motion = match self.motion.as_deref() {
            Some(value @ ("full" | "reduced")) => Some(value.to_string()),
            _ => None,
        };
        let launcher_shortcut = self
            .launcher_shortcut
            .as_deref()
            .and_then(|value| crate::shortcuts::normalize_shortcut(value).ok());
        Self {
            theme,
            sidebar_collapsed: self.sidebar_collapsed,
            sidebar_mode,
            density,
            content_width,
            motion,
            launcher_shortcut,
            onboarded: self.onboarded,
            last_seen_version: clean_string(self.last_seen_version, 32),
            palette_recent: clean_list(self.palette_recent, 5, 128),
            clipboard_ignored: clean_list(self.clipboard_ignored, 50, 512),
            tray_seen_error_ts: clean_string(self.tray_seen_error_ts, 64),
            matrix_hidden_hosts: clean_list(self.matrix_hidden_hosts, 32, 64),
        }
    }
}

#[derive(Default)]
pub struct PrefsState {
    lock: Mutex<()>,
}

fn prefs_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    Ok(dir.join("ui-prefs.json"))
}

fn read_from(path: &Path) -> Result<UiPrefs, String> {
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str::<UiPrefs>(&raw)
            .map(UiPrefs::sanitized)
            .map_err(|err| format!("ui-prefs.json 解析失败: {err}")),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(UiPrefs::default()),
        Err(err) => Err(err.to_string()),
    }
}

pub fn read(app: &AppHandle) -> Result<UiPrefs, String> {
    read_from(&prefs_path(app)?)
}

fn merge_into(current: &mut UiPrefs, patch: UiPrefs) {
    let patch = patch.sanitized();
    if patch.theme.is_some() {
        current.theme = patch.theme;
    }
    if patch.sidebar_collapsed.is_some() {
        current.sidebar_collapsed = patch.sidebar_collapsed;
    }
    if patch.sidebar_mode.is_some() {
        current.sidebar_mode = patch.sidebar_mode;
    }
    if patch.density.is_some() {
        current.density = patch.density;
    }
    if patch.content_width.is_some() {
        current.content_width = patch.content_width;
    }
    if patch.motion.is_some() {
        current.motion = patch.motion;
    }
    if patch.launcher_shortcut.is_some() {
        current.launcher_shortcut = patch.launcher_shortcut;
    }
    if patch.onboarded.is_some() {
        current.onboarded = patch.onboarded;
    }
    if patch.last_seen_version.is_some() {
        current.last_seen_version = patch.last_seen_version;
    }
    if patch.palette_recent.is_some() {
        current.palette_recent = patch.palette_recent;
    }
    if patch.clipboard_ignored.is_some() {
        current.clipboard_ignored = patch.clipboard_ignored;
    }
    if patch.tray_seen_error_ts.is_some() {
        current.tray_seen_error_ts = patch.tray_seen_error_ts;
    }
    if patch.matrix_hidden_hosts.is_some() {
        current.matrix_hidden_hosts = patch.matrix_hidden_hosts;
    }
}

fn write_atomic(path: &Path, prefs: &UiPrefs) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(prefs).map_err(|err| err.to_string())?;
    fs::write(&tmp, body).map_err(|err| err.to_string())?;
    // std::fs::rename does not replace existing files on Windows.
    if let Err(first_err) = fs::rename(&tmp, path) {
        if path.exists() {
            fs::remove_file(path).map_err(|err| err.to_string())?;
            fs::rename(&tmp, path).map_err(|err| err.to_string())?;
        } else {
            return Err(first_err.to_string());
        }
    }
    Ok(())
}

pub fn merge_write(app: &AppHandle, patch: UiPrefs) -> Result<UiPrefs, String> {
    let state = app.state::<PrefsState>();
    let _guard = state.lock.lock().map_err(|_| "偏好存储锁已损坏".to_string())?;
    let mut current = read(app).unwrap_or_default();
    merge_into(&mut current, patch);
    let path = prefs_path(app)?;
    write_atomic(&path, &current)?;
    Ok(current)
}

#[cfg(test)]
mod tests {
    use super::{merge_into, read_from, write_atomic, UiPrefs};

    #[test]
    fn sanitizes_appearance_and_bounded_ui_state() {
        let prefs = UiPrefs {
            theme: Some("neon".into()),
            sidebar_mode: Some("rail".into()),
            density: Some("compact".into()),
            content_width: Some("9999".into()),
            motion: Some("full".into()),
            onboarded: Some(true),
            last_seen_version: Some(" 0.6.0 ".into()),
            palette_recent: Some(vec!["page:/logs".into(), "".into(), "page:/logs".into(), "page:/skills".into()]),
            clipboard_ignored: Some(vec!["https://example.com/repo".into()]),
            tray_seen_error_ts: Some("2026-12-18T10:00:00Z".into()),
            matrix_hidden_hosts: Some(vec!["generic".into()]),
            ..UiPrefs::default()
        }
        .sanitized();

        assert_eq!(prefs.theme, None);
        assert_eq!(prefs.sidebar_mode.as_deref(), Some("rail"));
        assert_eq!(prefs.density.as_deref(), Some("compact"));
        assert_eq!(prefs.content_width, None);
        assert_eq!(prefs.onboarded, Some(true));
        assert_eq!(prefs.last_seen_version.as_deref(), Some("0.6.0"));
        assert_eq!(
            prefs.palette_recent,
            Some(vec!["page:/logs".to_string(), "page:/skills".to_string()])
        );
        assert_eq!(prefs.matrix_hidden_hosts, Some(vec!["generic".to_string()]));
    }

    #[test]
    fn merges_partial_patches_and_persists_atomically_across_reads() {
        let dir = std::env::temp_dir().join(format!("aimux-prefs-test-{}", std::process::id()));
        let path = dir.join("nested").join("ui-prefs.json");
        let mut current = UiPrefs {
            theme: Some("dark".into()),
            onboarded: Some(true),
            ..UiPrefs::default()
        };
        merge_into(
            &mut current,
            UiPrefs {
                density: Some("compact".into()),
                matrix_hidden_hosts: Some(vec!["generic".into()]),
                ..UiPrefs::default()
            },
        );
        write_atomic(&path, &current).unwrap();

        // A later shortcut-only patch must not wipe appearance or UI flags.
        let mut reloaded = read_from(&path).unwrap();
        merge_into(
            &mut reloaded,
            UiPrefs {
                launcher_shortcut: Some("Ctrl+Alt+Space".into()),
                ..UiPrefs::default()
            },
        );
        write_atomic(&path, &reloaded).unwrap();

        let final_prefs = read_from(&path).unwrap();
        assert_eq!(final_prefs.theme.as_deref(), Some("dark"));
        assert_eq!(final_prefs.density.as_deref(), Some("compact"));
        assert_eq!(final_prefs.onboarded, Some(true));
        assert_eq!(final_prefs.matrix_hidden_hosts, Some(vec!["generic".to_string()]));
        assert_eq!(final_prefs.launcher_shortcut.as_deref(), Some("Ctrl+Alt+Space"));
        assert!(!path.with_extension("json.tmp").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
