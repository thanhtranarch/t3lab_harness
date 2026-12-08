//! Prompt links (`t3lab://new?prompt=…`, roadmap F04).
//!
//! The shell only finds the link and hands the text to the UI. It never reads, sends or runs the
//! prompt: the UI parses it (apps/desktop/src/core/promptLink.ts), fills a draft and waits for the
//! user to press Send. A link comes from the command line (Windows and Linux start the app, or the
//! running app through the single-instance plugin, with the link as an argument) or from the
//! system's open-URL event (macOS).

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// Longer links are dropped here; the UI applies the tighter limit on the prompt itself.
pub const MAX_LINK_BYTES: usize = 16 * 1024;
const SCHEME: &str = "t3lab://";

/// The link waiting for the UI, when the window is not up yet or the app was started by it.
#[derive(Default)]
pub struct PendingLink(pub Mutex<Option<String>>);

/// The first `t3lab://` argument: not too long, no control characters. Other arguments are ignored.
pub fn link_from_args<S: AsRef<str>>(args: &[S]) -> Option<String> {
    args.iter().map(|a| a.as_ref().trim()).find_map(accept)
}

/// The link when it is one we take: our scheme (any case), within the size limit, no control characters.
pub fn accept(candidate: &str) -> Option<String> {
    let head = candidate.get(..SCHEME.len())?;
    if !head.eq_ignore_ascii_case(SCHEME) {
        return None;
    }
    if candidate.len() > MAX_LINK_BYTES || candidate.chars().any(char::is_control) {
        return None;
    }
    Some(candidate.to_string())
}

/// Keeps the link and tells the UI to ask for it. The window is shown so the user sees the draft.
pub fn deliver(app: &AppHandle, link: String) {
    if let Ok(mut slot) = app.state::<PendingLink>().0.lock() {
        *slot = Some(link);
    }
    crate::show_main_window(app);
    let _ = app.emit("prompt-link", ());
}

/// The UI asks once when it starts and again on each `prompt-link` event; the link is given once.
#[tauri::command]
pub fn link_take_pending(app: AppHandle) -> Option<String> {
    app.state::<PendingLink>().0.lock().ok().and_then(|mut slot| slot.take())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_first_t3lab_argument() {
        let args = ["C:\\Program Files\\T3Lab\\t3lab-harness.exe", "--flag", "t3lab://new?prompt=Run%20the%20door%20check", "t3lab://new?prompt=other"];
        assert_eq!(link_from_args(&args).as_deref(), Some("t3lab://new?prompt=Run%20the%20door%20check"));
    }

    #[test]
    fn the_scheme_matches_in_any_case_and_other_schemes_are_ignored() {
        assert!(accept("T3LAB://new?prompt=x").is_some());
        assert!(accept("https://example.com/?prompt=x").is_none());
        assert!(accept("file:///c:/x").is_none());
        assert!(accept("t3lab:/new").is_none());
        assert!(accept("").is_none());
        assert!(accept("t3l").is_none());
        assert_eq!(link_from_args::<&str>(&[]), None);
        assert_eq!(link_from_args(&["a.exe", "--hidden"]), None);
    }

    #[test]
    fn long_links_and_control_characters_are_dropped() {
        let long = format!("t3lab://new?prompt={}", "a".repeat(MAX_LINK_BYTES));
        assert!(accept(&long).is_none());
        let ok = format!("t3lab://new?prompt={}", "a".repeat(MAX_LINK_BYTES - "t3lab://new?prompt=".len()));
        assert_eq!(ok.len(), MAX_LINK_BYTES);
        assert!(accept(&ok).is_some());
        assert!(accept("t3lab://new?prompt=a\nb").is_none());
        assert!(accept("t3lab://new?prompt=a\u{0}b").is_none());
        // Not a char boundary at the scheme length: no panic.
        assert!(accept("t3lab:/é/new").is_none());
    }

    #[test]
    fn surrounding_spaces_are_trimmed_but_the_link_keeps_its_text() {
        assert_eq!(link_from_args(&["  t3lab://new?prompt=a%20b  "]).as_deref(), Some("t3lab://new?prompt=a%20b"));
    }
}
