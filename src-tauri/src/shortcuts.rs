use std::fmt;
use std::str::FromStr;
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};

pub const DEFAULT_SHORTCUT: &str = "Alt+Space";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeyCombo {
    pub mods: Modifiers,
    pub code: Code,
}

fn parse_modifiers(token: &str) -> Option<Modifiers> {
    match token.trim().to_ascii_lowercase().as_str() {
        "alt" | "option" => Some(Modifiers::ALT),
        "ctrl" | "control" => Some(Modifiers::CONTROL),
        "shift" => Some(Modifiers::SHIFT),
        "super" | "win" | "windows" | "meta" | "cmd" | "command" => Some(Modifiers::SUPER),
        _ => None,
    }
}

fn parse_code(token: &str) -> Option<Code> {
    let trimmed = token.trim();
    let lower = trimmed.to_ascii_lowercase();
    let single = trimmed.chars().next().filter(|_| trimmed.chars().count() == 1);
    if let Some(ch) = single {
        if ch.is_ascii_alphabetic() {
            return Code::from_str(&format!("Key{}", ch.to_ascii_uppercase())).ok();
        }
        if ch.is_ascii_digit() {
            return Code::from_str(&format!("Digit{ch}")).ok();
        }
    }
    match lower.as_str() {
        "space" | "spacebar" => Some(Code::Space),
        "backquote" | "`" | "~" => Some(Code::Backquote),
        "minus" | "-" | "_" => Some(Code::Minus),
        "equal" | "equals" | "=" | "+" => Some(Code::Equal),
        "bracketleft" | "[" | "{" => Some(Code::BracketLeft),
        "bracketright" | "]" | "}" => Some(Code::BracketRight),
        "backslash" | "\\" | "|" => Some(Code::Backslash),
        "semicolon" | ";" | ":" => Some(Code::Semicolon),
        "quote" | "'" | "\"" => Some(Code::Quote),
        "comma" | "," | "<" => Some(Code::Comma),
        "period" | "." | ">" => Some(Code::Period),
        "slash" | "/" | "?" => Some(Code::Slash),
        "enter" | "return" => Some(Code::Enter),
        "tab" => Some(Code::Tab),
        "home" => Some(Code::Home),
        "end" => Some(Code::End),
        "pageup" | "prior" => Some(Code::PageUp),
        "pagedown" | "next" => Some(Code::PageDown),
        "insert" | "ins" => Some(Code::Insert),
        "delete" | "del" => Some(Code::Delete),
        "arrowup" | "up" => Some(Code::ArrowUp),
        "arrowdown" | "down" => Some(Code::ArrowDown),
        "arrowleft" | "left" => Some(Code::ArrowLeft),
        "arrowright" | "right" => Some(Code::ArrowRight),
        "backspace" => Some(Code::Backspace),
        _ if lower.starts_with('f') => {
            let num = lower[1..].parse::<u8>().ok()?;
            if (1..=12).contains(&num) {
                Code::from_str(&format!("F{num}")).ok()
            } else {
                None
            }
        }
        _ => Code::from_str(trimmed).ok(),
    }
}

/// Parse a friendly accelerator like `Alt+Space` or `Ctrl+Shift+K`.
/// Requires at least one modifier so a global hook never swallows plain typing.
pub fn parse_shortcut(raw: &str) -> Result<KeyCombo, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("快捷键不能为空".to_string());
    }
    if trimmed.len() > 64 {
        return Err("快捷键格式过长".to_string());
    }
    let mut mods = Modifiers::empty();
    let mut code: Option<Code> = None;
    for part in trimmed.split('+') {
        let token = part.trim();
        if token.is_empty() {
            return Err(format!("无法识别的快捷键：{trimmed}"));
        }
        if let Some(m) = parse_modifiers(token) {
            mods |= m;
            continue;
        }
        if code.is_some() {
            return Err("全局快捷键只能包含一个普通按键".to_string());
        }
        code = Some(parse_code(token).ok_or_else(|| format!("不支持的按键：{token}"))?);
    }
    let Some(code) = code else {
        return Err("请同时按下一个普通按键（如 Space、K、F8）".to_string());
    };
    if mods.is_empty() {
        return Err("全局快捷键至少需要包含 Alt、Ctrl、Shift 或 Win 之一".to_string());
    }
    if code == Code::Tab && mods == Modifiers::ALT {
        return Err("Alt+Tab 是系统窗口切换键，不能占用".to_string());
    }
    if code == Code::F4 && mods == Modifiers::ALT {
        return Err("Alt+F4 是系统关闭窗口键，不能占用".to_string());
    }
    if code == Code::Space && mods.contains(Modifiers::SUPER) {
        return Err("Win+Space 是系统输入法切换键，不能占用".to_string());
    }
    if mods.contains(Modifiers::CONTROL) && mods.contains(Modifiers::ALT) {
        if matches!(code, Code::Delete | Code::Backspace | Code::Escape) {
            return Err("该组合键由系统安全/任务管理功能保留，不能占用".to_string());
        }
    }
    if mods.contains(Modifiers::SUPER) && mods.contains(Modifiers::SHIFT) && code == Code::Escape {
        return Err("Ctrl+Shift+Esc 由任务管理器保留，不能占用".to_string());
    }
    Ok(KeyCombo { mods, code })
}

pub fn build_shortcut(combo: KeyCombo) -> Shortcut {
    Shortcut::new(Some(combo.mods), combo.code)
}

fn modifier_label(mods: Modifiers) -> String {
    let mut parts = Vec::new();
    if mods.contains(Modifiers::CONTROL) {
        parts.push("Ctrl");
    }
    if mods.contains(Modifiers::ALT) {
        parts.push("Alt");
    }
    if mods.contains(Modifiers::SHIFT) {
        parts.push("Shift");
    }
    if mods.contains(Modifiers::SUPER) {
        parts.push(if cfg!(windows) { "Win" } else { "Super" });
    }
    parts.join("+")
}

pub fn code_label(code: Code) -> String {
    match code {
        Code::Space => "Space".to_string(),
        Code::ArrowUp => "↑".to_string(),
        Code::ArrowDown => "↓".to_string(),
        Code::ArrowLeft => "←".to_string(),
        Code::ArrowRight => "→".to_string(),
        other => {
            let raw = other.to_string();
            if let Some(letter) = raw.strip_prefix("Key") {
                return letter.to_string();
            }
            if let Some(digit) = raw.strip_prefix("Digit") {
                return digit.to_string();
            }
            raw
        }
    }
}

pub fn format_shortcut(shortcut: &Shortcut) -> String {
    let mods = modifier_label(shortcut.mods);
    let key = code_label(shortcut.key);
    if mods.is_empty() {
        key
    } else {
        format!("{mods}+{key}")
    }
}

pub fn normalize_shortcut(raw: &str) -> Result<String, String> {
    let combo = parse_shortcut(raw)?;
    Ok(format_shortcut(&build_shortcut(combo)))
}

/// Short explanation for common Windows conflicts when registration fails.
pub fn conflict_hint(shortcut_label: &str) -> String {
    match shortcut_label {
        "Alt+Space" => "Alt+Space 常被 PowerToys Run、输入法或其他启动器占用".to_string(),
        "Win+R" | "Win+E" | "Win+D" | "Win+I" | "Win+X" | "Win+L" => {
            format!("{shortcut_label} 是 Windows 系统快捷键，无法被全局注册")
        }
        _ => format!("{shortcut_label} 可能已被 PowerToys、输入法或其他常驻软件注册"),
    }
}

impl fmt::Display for KeyCombo {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&format_shortcut(&build_shortcut(*self)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_formats_common_shortcuts() {
        assert_eq!(normalize_shortcut("alt+space").as_deref(), Ok("Alt+Space"));
        assert_eq!(normalize_shortcut("Control + Shift + k").as_deref(), Ok("Ctrl+Shift+K"));
        assert_eq!(normalize_shortcut("win + f8").as_deref(), Ok("Win+F8"));
        assert_eq!(normalize_shortcut("alt+1").as_deref(), Ok("Alt+1"));
    }

    #[test]
    fn rejects_bare_keys_and_os_reserved_combos() {
        assert!(parse_shortcut("Space").is_err());
        assert!(parse_shortcut("K").is_err());
        assert!(parse_shortcut("Ctrl").is_err());
        assert!(parse_shortcut("Alt+F4").is_err());
        assert!(parse_shortcut("Alt+Tab").is_err());
        assert!(parse_shortcut("Win+Space").is_err());
        assert!(parse_shortcut("Ctrl+Shift+Esc").is_err());
        assert!(parse_shortcut("Ctrl+Alt+Delete").is_err());
    }

    #[test]
    fn provides_specific_hint_for_alt_space() {
        assert!(conflict_hint("Alt+Space").contains("PowerToys"));
    }
}
