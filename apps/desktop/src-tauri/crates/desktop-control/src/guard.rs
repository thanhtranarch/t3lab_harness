//! Windows and shortcuts the agent's input never reaches, whatever the model asks: T3Lab itself (it
//! could press its own Allow buttons), terminals and script hosts (they would get round the approval
//! of commands), system and policy tools, and password prompts and managers. Pure, tested on any OS.
//!
//! This narrows what a misled model can do; it does not make every other program safe.

use crate::lines::Line;

/// The top-level window input would go to. `image` is None when its program cannot be read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Window {
    pub image: Option<String>,
    pub class: String,
    pub title: String,
}

const TERMINALS: &[&str] = &[
    "cmd.exe", "powershell.exe", "powershell_ise.exe", "pwsh.exe", "windowsterminal.exe", "openconsole.exe",
    "conhost.exe", "wsl.exe", "wslhost.exe", "bash.exe", "mintty.exe", "wscript.exe", "cscript.exe", "mshta.exe",
    "alacritty.exe", "wezterm-gui.exe", "conemu.exe", "conemu64.exe", "putty.exe",
];
const TERMINAL_CLASSES: &[&str] = &["consolewindowclass", "cascadia_hosting_window_class", "pseudoconsolewindow"];
const SYSTEM: &[&str] = &[
    "regedit.exe", "mmc.exe", "taskmgr.exe", "gpedit.exe", "msconfig.exe", "secpol.exe", "systemsettings.exe",
    "control.exe", "useraccountcontrolsettings.exe", "securityhealthhost.exe", "sechealthui.exe",
];
const SECRETS: &[&str] = &[
    "consent.exe", "credentialuibroker.exe", "logonui.exe", "lockapp.exe", "keepass.exe", "keepassxc.exe",
    "1password.exe", "bitwarden.exe", "dashlane.exe", "lastpass.exe", "enpass.exe",
];

fn file_name(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase()
}

/// Why the agent may not click or type in this window, or None.
pub fn refuse(w: &Window, own_exe: &str) -> Option<String> {
    let Some(image) = w.image.as_deref().filter(|i| !i.is_empty()) else {
        return Some("blocked_window: T3Lab cannot tell which program this window belongs to".into());
    };
    let name = file_name(image);
    // The installed app, and the web app at /app in a browser.
    if name == file_name(own_exe) || w.title.contains("T3Lab Harness") {
        return Some("blocked_window: the agent may not click or type in T3Lab itself".into());
    }
    let what = if TERMINALS.contains(&name.as_str()) || TERMINAL_CLASSES.contains(&w.class.to_lowercase().as_str()) {
        "a terminal or script host"
    } else if SYSTEM.contains(&name.as_str()) {
        "a Windows system tool"
    } else if SECRETS.contains(&name.as_str()) {
        "a password or sign-in window"
    } else {
        return None;
    };
    Some(format!("blocked_window: {name} is {what}; ask the user to do this step"))
}

/// Shortcuts that open the Run dialog or the admin menu, or lock the PC.
pub fn refuse_line(l: &Line) -> Option<String> {
    let win = |k: &str| matches!(k, "win" | "cmd" | "rightcmd");
    match l {
        Line::Press { keys } if keys.iter().any(|k| win(k)) && keys.iter().any(|k| matches!(k.as_str(), "r" | "x" | "l")) => {
            Some(format!("blocked_shortcut: {} is not allowed", keys.join("+")))
        }
        // A held Windows key would turn the next plain key into one of those.
        Line::Hold { key } if win(key) => Some("blocked_shortcut: holding the Windows key is not allowed".into()),
        Line::PressElement { .. } | Line::TypeElement { .. } | Line::FocusElement { .. } => {
            Some("not_supported: use screenshot pixels, not #N".into())
        }
        Line::Open { .. } => Some("not_supported: open the app from the Start menu or the taskbar".into()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lines::parse;

    const OWN: &str = r"C:\Users\a\AppData\Local\T3Lab Harness\t3lab-harness.exe";

    fn win(image: &str, class: &str, title: &str) -> Window {
        Window {
            image: Some(image.into()),
            class: class.into(),
            title: title.into(),
        }
    }

    #[test]
    fn ordinary_apps_are_allowed() {
        for i in [r"C:\Program Files\Autodesk\Revit 2025\Revit.exe", r"C:\Windows\explorer.exe", r"C:\x\chrome.exe"] {
            assert_eq!(refuse(&win(i, "Any", "Project1"), OWN), None, "{i}");
        }
    }

    #[test]
    fn itself_terminals_system_tools_and_passwords_are_refused() {
        assert!(refuse(&win(OWN, "Tauri Window", ""), OWN).unwrap().contains("T3Lab itself"));
        assert!(refuse(&win(r"D:\copy\T3LAB-HARNESS.EXE", "", ""), OWN).is_some());
        assert!(refuse(&win(r"C:\x\msedge.exe", "Chrome_WidgetWin_1", "T3Lab Harness"), OWN).is_some());
        assert!(refuse(&win(r"C:\Windows\System32\cmd.exe", "", ""), OWN).unwrap().contains("terminal"));
        assert!(refuse(&win(r"C:\x\python.exe", "ConsoleWindowClass", ""), OWN).unwrap().contains("terminal"));
        assert!(refuse(&win(r"C:\Windows\regedit.exe", "", ""), OWN).unwrap().contains("system tool"));
        assert!(refuse(&win(r"C:\Windows\System32\consent.exe", "", ""), OWN).unwrap().contains("password"));
        assert!(refuse(&Window::default(), OWN).is_some(), "an unknown window fails closed");
    }

    #[test]
    fn run_dialog_and_lock_shortcuts_are_refused() {
        for l in ["press win+r", "press cmd+x", "press win+l", "press shift+win+r", "hold win", "press #3", "open \"cmd\""] {
            assert!(refuse_line(&parse(l).unwrap()).is_some(), "{l}");
        }
        for l in ["press ctrl+s", "press win", "press win+d", "type \"win+r\"", "click 1 2", "hold shift"] {
            assert_eq!(refuse_line(&parse(l).unwrap()), None, "{l}");
        }
    }
}
