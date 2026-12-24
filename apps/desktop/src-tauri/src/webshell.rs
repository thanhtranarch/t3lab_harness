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

/// `t3lab://check`: open "Check set-up" (the link of the web shell when it cannot connect, setup_check.rs).
pub fn is_check_link(link: &str) -> bool {
    let l = link.trim().to_ascii_lowercase();
    l == "t3lab://check" || l == "t3lab://check/"
}

/// Opens an https link in the default browser. Only links to the web shell.
pub fn open_in_browser(url: &str) -> Result<(), String> {
    if !url.starts_with(WEB_SHELL_URL) {
        return Err("Only the web shell's address can be opened.".into());
    }
    open_url(url)
}

/// Hands a link to the default browser. The caller checks which links are allowed.
#[cfg(windows)]
pub(crate) fn open_url(url: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    // Not `explorer <url>`: it splits its command line at "=" and ",", so a link with "#core=…" or
    // "?x=…" opened the Documents folder instead of the browser, without an error.
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (verb, file) = (wide("open"), wide(url));
    // SAFETY: both strings end in NUL and outlive the call; the other pointers may be null.
    let r = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) } as isize;
    // Above 32 means it worked (Win32 docs).
    if r > 32 { Ok(()) } else { Err(format!("Windows could not open the link (code {r})")) }
}

/// Hands a link to the default browser. The caller checks which links are allowed.
#[cfg(not(windows))]
pub(crate) fn open_url(url: &str) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg_attr(not(windows), allow(dead_code))]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg_attr(not(windows), allow(dead_code))]
const RUN_NAME: &str = "T3Lab Harness";

/// The registry command that starts the program at login (per user, no admin), or removes it.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn login_start_command(exe: &str, on: bool) -> Vec<String> {
    const KEY: &str = RUN_KEY;
    const NAME: &str = RUN_NAME;
    if on {
        vec!["add".into(), KEY.into(), "/v".into(), NAME.into(), "/t".into(), "REG_SZ".into(), "/d".into(), format!("\"{exe}\" {BACKGROUND_ARG}"), "/f".into()]
    } else {
        vec!["delete".into(), KEY.into(), "/v".into(), NAME.into(), "/f".into()]
    }
}

/// macOS: the per-user LaunchAgent that starts the program at login with the background argument.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn launch_agent_plist(exe: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n<dict>\n\
  <key>Label</key><string>{LOGIN_ID}</string>\n\
  <key>ProgramArguments</key><array><string>{}</string><string>{BACKGROUND_ARG}</string></array>\n\
  <key>RunAtLoad</key><true/>\n\
</dict>\n</plist>\n",
        xml_escape(exe)
    )
}

/// Linux: the per-user autostart entry (XDG) with the background argument.
#[cfg_attr(not(all(unix, not(target_os = "macos"))), allow(dead_code))]
pub fn autostart_desktop_entry(exe: &str) -> String {
    let quoted = format!("\"{}\"", exe.replace('\\', "\\\\").replace('"', "\\\"").replace('`', "\\`").replace('$', "\\$"));
    format!("[Desktop Entry]\nType=Application\nName=T3Lab Harness\nExec={quoted} {BACKGROUND_ARG}\nX-GNOME-Autostart-enabled=true\nNoDisplay=true\n")
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const LOGIN_ID: &str = "vn.t3lab.harness";

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// The file that starts the program at login on macOS and Linux, under the user's home folder.
#[cfg(unix)]
fn login_start_file(exe: &str) -> Option<(std::path::PathBuf, String)> {
    let home = std::path::PathBuf::from(std::env::var_os("HOME")?);
    #[cfg(target_os = "macos")]
    return Some((home.join("Library/LaunchAgents").join(format!("{LOGIN_ID}.plist")), launch_agent_plist(exe)));
    #[cfg(not(target_os = "macos"))]
    {
        let config = std::env::var_os("XDG_CONFIG_HOME").map(std::path::PathBuf::from).filter(|p| p.is_absolute()).unwrap_or_else(|| home.join(".config"));
        Some((config.join("autostart/t3lab-harness.desktop"), autostart_desktop_entry(exe)))
    }
}

/// Starts the program at login, per user and without admin: the Run key on Windows, a LaunchAgent on
/// macOS, an XDG autostart entry on Linux. A no-op in a debug or portable build.
pub fn set_login_start(on: bool) {
    if cfg!(debug_assertions) || crate::core_process::is_portable() {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let args = login_start_command(&crate::core_process::plain_path(&exe).to_string_lossy(), on);
        match std::process::Command::new("reg").args(&args).creation_flags(CREATE_NO_WINDOW).status() {
            Ok(s) if s.success() || !on => crate::diagnostics::info(&format!("start at login {}", if on { "on" } else { "off" })),
            Ok(s) => crate::diagnostics::warn(&format!("could not set start at login ({s})")),
            Err(e) => crate::diagnostics::warn(&format!("could not set start at login: {e}")),
        }
    }
    #[cfg(unix)]
    {
        // An AppImage runs from a new mount each time: start the .AppImage file itself.
        let exe = std::env::var_os("APPIMAGE").map(std::path::PathBuf::from).filter(|p| p.is_absolute()).unwrap_or(exe);
        let Some((path, body)) = login_start_file(&exe.to_string_lossy()) else { return };
        let done = if on {
            path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::write(&path, body))
        } else {
            match std::fs::remove_file(&path) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                other => other,
            }
        };
        match done {
            Ok(()) => crate::diagnostics::info(&format!("start at login {}", if on { "on" } else { "off" })),
            Err(e) => crate::diagnostics::warn(&format!("could not set start at login: {e}")),
        }
    }
}

/// Whether the login start is registered for this copy of the program. None: it does not apply
/// (a debug or portable build).
pub fn login_start_on() -> Option<bool> {
    if cfg!(debug_assertions) || crate::core_process::is_portable() {
        return None;
    }
    let exe = std::env::current_exe().ok()?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let exe = crate::core_process::plain_path(&exe);
        let out = std::process::Command::new("reg").args(["query", RUN_KEY, "/v", RUN_NAME]).creation_flags(CREATE_NO_WINDOW).output().ok()?;
        Some(out.status.success() && run_entry_matches(&String::from_utf8_lossy(&out.stdout), &exe.to_string_lossy()))
    }
    #[cfg(unix)]
    {
        let exe = std::env::var_os("APPIMAGE").map(std::path::PathBuf::from).filter(|p| p.is_absolute()).unwrap_or(exe);
        let (path, body) = login_start_file(&exe.to_string_lossy())?;
        Some(std::fs::read_to_string(path).is_ok_and(|t| t == body))
    }
}

/// Whether `reg query` shows the Run value starting this exe in the background. A path with letters
/// outside the console's code page may not compare: only the file name and the argument are needed then.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn run_entry_matches(output: &str, exe: &str) -> bool {
    let out = output.to_lowercase();
    let exe = exe.to_lowercase();
    let name = exe.rsplit(['\\', '/']).next().unwrap_or(&exe);
    let wanted = if exe.is_ascii() { exe.as_str() } else { name };
    out.contains(wanted) && out.contains(BACKGROUND_ARG)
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
        assert!(is_check_link("t3lab://check"));
        assert!(is_check_link("T3LAB://Check/"));
        assert!(!is_check_link("t3lab://check?fix=restartCore"));
        assert!(!is_check_link("t3lab://new?prompt=check"));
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
    fn the_run_entry_must_start_this_exe_in_the_background() {
        let out = "    T3Lab Harness    REG_SZ    \"C:\\Apps\\T3Lab Harness\\t3lab-harness.exe\" --background\r\n";
        assert!(run_entry_matches(out, r"c:\apps\t3lab harness\t3lab-harness.exe"));
        assert!(!run_entry_matches(out, r"D:\other\t3lab-harness.exe"));
        assert!(!run_entry_matches("", r"C:\Apps\T3Lab Harness\t3lab-harness.exe"));
    }

    #[test]
    fn the_mac_launch_agent_runs_the_app_in_the_background_at_login() {
        let plist = launch_agent_plist("/Applications/T3Lab Harness.app/Contents/MacOS/t3lab-harness");
        assert!(plist.contains("<key>Label</key><string>vn.t3lab.harness</string>"));
        assert!(plist.contains("<string>/Applications/T3Lab Harness.app/Contents/MacOS/t3lab-harness</string><string>--background</string>"));
        assert!(plist.contains("<key>RunAtLoad</key><true/>"));
        assert!(launch_agent_plist("/a&b<c>").contains("<string>/a&amp;b&lt;c&gt;</string>"));
    }

    #[test]
    fn the_linux_autostart_entry_quotes_the_path() {
        let entry = autostart_desktop_entry("/opt/T3Lab Harness/t3lab-harness");
        assert!(entry.contains("Exec=\"/opt/T3Lab Harness/t3lab-harness\" --background\n"));
        assert!(autostart_desktop_entry("/a$b").contains("Exec=\"/a\\$b\""));
    }

    #[test]
    fn web_mode_is_the_default() {
        assert_eq!(UiMode::default(), UiMode::Web);
        assert_eq!(serde_json::from_str::<UiMode>("\"window\"").unwrap(), UiMode::Window);
    }
}
