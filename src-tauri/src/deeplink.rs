use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkPayload {
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
}

const ALLOWED_PAGES: &[&str] = &[
    "overview", "journal", "plugins", "installed", "matrix", "acp",
    "skills", "mcp", "prompts", "hosts", "logs", "maintenance", "profiles", "settings",
];

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(byte) = u8::from_str_radix(hex, 16) {
                    out.push(byte);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let mut parts = pair.splitn(2, '=');
        let k = parts.next().unwrap_or("");
        if k == key {
            let v = percent_decode(parts.next().unwrap_or("").trim());
            if !v.is_empty() && v.len() <= 2048 {
                return Some(v);
            }
        }
    }
    None
}

fn clean_id(value: Option<String>) -> Option<String> {
    value.filter(|v| {
        v.len() <= 128
            && v.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    })
}

fn clean_host(value: Option<String>) -> Option<String> {
    clean_id(value)
}

pub fn parse_deep_link(raw: &str) -> Option<DeepLinkPayload> {
    let trimmed = raw.trim().trim_matches('"');
    let rest = trimmed
        .strip_prefix("aimux://")
        .or_else(|| trimmed.strip_prefix("AIMUX://"))?;
    let (target, query) = rest.split_once('?').unwrap_or((rest, ""));
    let target = target.trim_matches('/');
    let head = target.split('/').next().unwrap_or("").to_ascii_lowercase();

    match head.as_str() {
        "install" => Some(DeepLinkPayload {
            action: "install".to_string(),
            page: None,
            repo: query_param(query, "repo").or_else(|| query_param(query, "url")),
            plugin: clean_id(query_param(query, "plugin").or_else(|| query_param(query, "id"))),
            host: clean_host(query_param(query, "host")),
        }),
        "open" | "page" => {
            let page = query_param(query, "page").unwrap_or_else(|| {
                target.split('/').nth(1).unwrap_or("").to_ascii_lowercase()
            });
            let page = if page == "overview" || page.is_empty() { "overview".to_string() } else { page };
            if !ALLOWED_PAGES.contains(&page.as_str()) {
                return None;
            }
            Some(DeepLinkPayload {
                action: "page".to_string(),
                page: Some(page),
                repo: None,
                plugin: None,
                host: None,
            })
        }
        page if ALLOWED_PAGES.contains(&page) => Some(DeepLinkPayload {
            action: "page".to_string(),
            page: Some(page.to_string()),
            repo: None,
            plugin: None,
            host: None,
        }),
        _ => None,
    }
}

pub fn route_hash(payload: &DeepLinkPayload) -> Option<String> {
    match payload.action.as_str() {
        "install" => {
            let mut params = vec!["tab=market".to_string()];
            if let Some(repo) = &payload.repo {
                params.push(format!("repo={}", urlencoding_lite(repo)));
            }
            if let Some(plugin) = &payload.plugin {
                params.push(format!("install={}", urlencoding_lite(plugin)));
            }
            if let Some(host) = &payload.host {
                params.push(format!("host={}", urlencoding_lite(host)));
            }
            Some(format!("#/plugins?{}", params.join("&")))
        }
        "page" => {
            let page = payload.page.as_deref().unwrap_or("overview");
            if page == "overview" {
                Some("#/".to_string())
            } else if ALLOWED_PAGES.contains(&page) {
                Some(format!("#/{page}"))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn urlencoding_lite(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[cfg(windows)]
mod platform {
    use std::ptr;
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegOpenKeyExW, RegQueryValueExW,
        RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_WRITE, REG_OPTION_NON_VOLATILE,
        REG_SZ,
    };

    const PROTOCOL_KEY: &str = "Software\\Classes\\aimux";
    const COMMAND_KEY: &str = "Software\\Classes\\aimux\\shell\\open\\command";

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct KeyHandle(HKEY);

    impl Drop for KeyHandle {
        fn drop(&mut self) {
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn open_key(path: &str, access: u32) -> Option<KeyHandle> {
        let mut handle: HKEY = ptr::null_mut();
        let ok = unsafe {
            RegOpenKeyExW(HKEY_CURRENT_USER, wide(path).as_ptr(), 0, access, &mut handle)
        };
        if ok == ERROR_SUCCESS {
            Some(KeyHandle(handle))
        } else {
            None
        }
    }

    fn set_string(hkey: HKEY, name: Option<&str>, value: &str) -> Result<(), String> {
        let name_wide = name.map(wide);
        let name_ptr = name_wide.as_ref().map_or(ptr::null(), |v| v.as_ptr());
        let data = wide(value);
        let ok = unsafe {
            RegSetValueExW(
                hkey,
                name_ptr,
                0,
                REG_SZ,
                data.as_ptr() as *const u8,
                (data.len() * std::mem::size_of::<u16>()) as u32,
            )
        };
        if ok == ERROR_SUCCESS {
            Ok(())
        } else {
            Err(format!("写入注册表失败（错误码 {ok}）"))
        }
    }

    fn create_key(path: &str) -> Result<KeyHandle, String> {
        let mut handle: HKEY = ptr::null_mut();
        let ok = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                wide(path).as_ptr(),
                0,
                ptr::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                ptr::null(),
                &mut handle,
                ptr::null_mut(),
            )
        };
        if ok == ERROR_SUCCESS {
            Ok(KeyHandle(handle))
        } else {
            Err(format!("创建注册表项失败（错误码 {ok}）"))
        }
    }

    pub fn is_registered() -> bool {
        let Some(key) = open_key(COMMAND_KEY, KEY_QUERY_VALUE) else {
            return false;
        };
        let mut size: u32 = 0;
        let status = unsafe {
            RegQueryValueExW(key.0, ptr::null(), ptr::null(), ptr::null_mut(), ptr::null_mut(), &mut size)
        };
        status == ERROR_SUCCESS && size > 2
    }

    pub fn set_registered(enabled: bool, exe: &str) -> Result<(), String> {
        if !enabled {
            let ok = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, wide(PROTOCOL_KEY).as_ptr()) };
            if ok == ERROR_SUCCESS || ok == ERROR_FILE_NOT_FOUND {
                return Ok(());
            }
            return Err(format!("移除注册表项失败（错误码 {ok}）"));
        }

        let root = create_key(PROTOCOL_KEY)?;
        set_string(root.0, None, "URL:aimux Protocol")?;
        set_string(root.0, Some("URL Protocol"), "")?;

        let icon = create_key("Software\\Classes\\aimux\\DefaultIcon")?;
        set_string(icon.0, None, &format!("\"{exe}\",0"))?;

        let cmd = create_key(COMMAND_KEY)?;
        set_string(cmd.0, None, &format!("\"{exe}\" \"%1\""))?;
        Ok(())
    }
}

#[cfg(windows)]
pub use platform::{is_registered, set_registered};

#[cfg(not(windows))]
pub fn is_registered() -> bool {
    false
}

#[cfg(not(windows))]
pub fn set_registered(_enabled: bool, _exe: &str) -> Result<(), String> {
    Err("当前平台暂不支持注册 aimux:// 协议".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_install_deep_link_with_percent_encoded_repo() {
        let link = parse_deep_link("aimux://install?repo=gh%3Aowner%2Frepo&plugin=my-guard&host=claude-code").unwrap();
        assert_eq!(link.action, "install");
        assert_eq!(link.repo.as_deref(), Some("gh:owner/repo"));
        assert_eq!(link.plugin.as_deref(), Some("my-guard"));
        assert_eq!(link.host.as_deref(), Some("claude-code"));
        assert_eq!(
            route_hash(&link).as_deref(),
            Some("#/plugins?tab=market&repo=gh%3Aowner%2Frepo&install=my-guard&host=claude-code")
        );
    }

    #[test]
    fn parses_page_links_and_rejects_unknown_pages_or_bad_ids() {
        assert_eq!(route_hash(&parse_deep_link("aimux://logs").unwrap()).as_deref(), Some("#/logs"));
        assert_eq!(route_hash(&parse_deep_link("aimux://open?page=matrix").unwrap()).as_deref(), Some("#/matrix"));
        assert_eq!(route_hash(&parse_deep_link("aimux://maintenance").unwrap()).as_deref(), Some("#/maintenance"));
        assert_eq!(route_hash(&parse_deep_link("aimux://profiles").unwrap()).as_deref(), Some("#/profiles"));
        assert!(parse_deep_link("aimux://open?page=../../etc").is_none());
        assert!(parse_deep_link("https://example.com").is_none());
        let bad = parse_deep_link("aimux://install?plugin=..%2Fevil").unwrap();
        assert_eq!(bad.plugin, None);
    }
}
