//! Read-only access to the OS clipboard so the management shell can offer
//! "add copied repository" without WebView focus/permission prompts.

#[cfg(windows)]
pub fn read_text() -> String {
    use std::ptr;
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    };
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    const CF_UNICODETEXT: u32 = 13;
    const MAX_BYTES: usize = 128 * 1024;

    struct ClipboardGuard;
    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }

    unsafe {
        if OpenClipboard(ptr::null_mut()) == 0 {
            return String::new();
        }
        let _guard = ClipboardGuard;
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return String::new();
        }
        let handle = GetClipboardData(CF_UNICODETEXT);
        if handle.is_null() {
            return String::new();
        }
        let size = GlobalSize(handle).min(MAX_BYTES);
        if size < 2 {
            return String::new();
        }
        let ptr = GlobalLock(handle) as *const u16;
        if ptr.is_null() {
            return String::new();
        }
        let units = size / 2;
        let mut len = 0;
        while len < units && *ptr.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        let text = String::from_utf16_lossy(slice);
        let _ = GlobalUnlock(handle);
        text.trim().to_string()
    }
}

#[cfg(not(windows))]
pub fn read_text() -> String {
    String::new()
}
