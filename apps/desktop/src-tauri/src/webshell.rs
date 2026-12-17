//! The web shell (roadmap/ws-web-shell.md). The app's UI lives on the web
//! (https://harness.t3lab.space/app, installable in Chrome or Edge as an app); this program keeps
//! the Core running on the PC, holds the keys in the OS keychain and installs updates. In web mode
//! (the default) it starts without a window: opening the app opens the web shell in the browser
//! with a pairing link, and the tray keeps a window for offline use. Window mode is the old way.
//!
//! The pairing link carries the Core's web id and token in the fragment (`#core=…`), which the
//! browser never sends to the web server. Its encoding matches `webPairLink` in
//! packages/protocol/src/webShell.ts.

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::core_process::WebShell;

/// The web shell's address (WEB_SHELL_ORIGIN + WEB_SHELL_PATH in the protocol package).
pub const WEB_SHELL_URL: &str = "https://harness.t3lab.space/app";

/// The argument the login start uses: no window, no browser; the Core waits in the tray.
pub const BACKGROUND_ARG: &str = "--background";

/// The link the web shell reads to pair (`parseWebPairHash` in the protocol package).
pub fn pair_link(port: u16, web: &WebShell) -> String {
    let json = serde_json::json!({ "id": web.id, "token": web.token, "port": port }).to_string();
    let enc = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json.as_bytes());
    format!("{WEB_SHELL_URL}#core={enc}")
}

/// Where the UI opens: the web shell in the browser, or the app's own window.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UiMode {
    #[default]
    Web,
    Window,
}

/// True when the program was started at login (`--background`).
pub fn started_in_background<S: AsRef<str>>(args: &[S]) -> bool {
    args.iter().any(|a| a.as_ref() == BACKGROUND_ARG)
}

/// `t3lab://web`: open the web shell (the "Connect" button of the web shell when it has no pairing).
pub fn is_web_link(link: &str) -> bool {
    let l = link.trim().to_ascii_lowercase();
    l == "t3lab://web" || l == "t3lab://web/" || l.starts_with("t3lab://web?")
}

/// Opens an https link in the default browser. Only links to the web shell.
pub fn open_in_browser(url: &str) -> Result<(), String> {
    if !url.starts_with(WEB_SHELL_URL) {
        return Err("Only the web shell's address can be opened.".into());
    }
    #[cfg(windows)]
    let mut cmd = std::process::Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// The registry command that starts the program at login (per user, no admin), or removes it.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn login_start_command(exe: &str, on: bool) -> Vec<String> {
    const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "T3Lab Harness";
    if on {
        vec!["add".into(), KEY.into(), "/v".into(), NAME.into(), "/t".into(), "REG_SZ".into(), "/d".into(), format!("\"{exe}\" {BACKGROUND_ARG}"), "/f".into()]
    } else {
        vec!["delete".into(), KEY.into(), "/v".into(), NAME.into(), "/f".into()]
    }
}

/// Starts the program at login (Windows; a no-op elsewhere and in a debug or portable build).
pub fn set_login_start(on: bool) {
    if cfg!(debug_assertions) || crate::core_process::is_portable() {
        return;
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let Ok(exe) = std::env::current_exe() else { return };
        let args = login_start_command(&crate::core_process::plain_path(&exe).to_string_lossy(), on);
        match std::process::Command::new("reg").args(&args).creation_flags(CREATE_NO_WINDOW).status() {
            Ok(s) if s.success() || !on => crate::diagnostics::info(&format!("start at login {}", if on { "on" } else { "off" })),
            Ok(s) => crate::diagnostics::warn(&format!("could not set start at login ({s})")),
            Err(e) => crate::diagnostics::warn(&format!("could not set start at login: {e}")),
        }
    }
    #[cfg(not(windows))]
    let _ = on;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pairing_link_carries_id_token_and_port_in_the_fragment() {
        let link = pair_link(47381, &WebShell { id: "w_abcdefgh".into(), token: "t3ws_abc".into() });
        let (base, frag) = link.split_once("#core=").unwrap();
        assert_eq!(base, WEB_SHELL_URL);
        let json = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(frag).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&json).unwrap();
        assert_eq!(v, serde_json::json!({ "id": "w_abcdefgh", "token": "t3ws_abc", "port": 47381 }));
        assert!(!frag.contains('=') && !frag.contains('+') && !frag.contains('/'));
    }

    #[test]
    fn knows_the_background_argument_and_the_web_link() {
        assert!(started_in_background(&["app.exe", "--background"]));
        assert!(!started_in_background(&["app.exe", "t3lab://web"]));
        assert!(is_web_link("t3lab://web"));
        assert!(is_web_link("T3LAB://WEB/"));
        assert!(!is_web_link("t3lab://new?prompt=web"));
    }

    #[test]
    fn only_the_web_shell_opens_in_the_browser() {
        assert!(open_in_browser("https://example.com/").is_err());
        assert!(open_in_browser("file:///c:/x").is_err());
    }

    #[test]
    fn the_login_start_is_a_per_user_run_entry_with_the_background_argument() {
        let add = login_start_command(r"C:\Users\a\AppData\Local\T3Lab Harness\t3lab-harness.exe", true);
        assert!(add.contains(&r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run".to_string()));
        assert_eq!(add[7], "\"C:\\Users\\a\\AppData\\Local\\T3Lab Harness\\t3lab-harness.exe\" --background");
        let del = login_start_command("x", false);
        assert_eq!(del[0], "delete");
    }

    #[test]
    fn web_mode_is_the_default() {
        assert_eq!(UiMode::default(), UiMode::Web);
        assert_eq!(serde_json::from_str::<UiMode>("\"window\"").unwrap(), UiMode::Window);
    }
}
