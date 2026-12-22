//! What a window is: its top-level window's class and title, and the program that owns it.
//! From Freefall's `win/probe.rs` (LICENSE-freefall), cut to what the guard needs.

use windows::Win32::Foundation::{CloseHandle, HWND};
use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GA_ROOT, GetAncestor, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId,
};
use windows::core::PWSTR;

use crate::guard::Window;

fn image_path(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    // SAFETY: query access only; the handle is closed below, once.
    let p = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = vec![0u16; 1024];
    let mut len = buf.len() as u32;
    // SAFETY: buf holds len u16s; len is updated to the written length.
    let r = unsafe { QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len) };
    // SAFETY: the handle came from OpenProcess.
    let _ = unsafe { CloseHandle(p) };
    r.ok()?;
    Some(String::from_utf16_lossy(&buf[..len as usize]))
}

pub fn window(h: HWND) -> Window {
    if h.0.is_null() {
        return Window::default();
    }
    let mut class = [0u16; 256];
    let mut title = [0u16; 512];
    let mut pid = 0u32;
    // SAFETY: plain queries with valid out buffers; a stale handle yields empty values.
    unsafe {
        let root = GetAncestor(h, GA_ROOT);
        let root = if root.0.is_null() { h } else { root };
        GetWindowThreadProcessId(root, Some(&mut pid));
        let c = GetClassNameW(root, &mut class).max(0) as usize;
        let t = GetWindowTextW(root, &mut title).max(0) as usize;
        Window {
            image: image_path(pid),
            class: String::from_utf16_lossy(&class[..c]),
            title: String::from_utf16_lossy(&title[..t]),
        }
    }
}

pub fn own_exe() -> String {
    std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}
