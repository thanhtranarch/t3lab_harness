//! Diagnostics for the installed app: log files, the DevTools switch and the commands behind the
//! UI's error screen. The Shell runs as a Windows GUI program, so it has no console: anything not
//! written here is lost.
//!
//! Folders (docs/architecture.md 3.4):
//!   %LOCALAPPDATA%\T3Lab\Harness\logs\shell.log   Shell start-up, page loads, UI errors, panics
//!   %LOCALAPPDATA%\T3Lab\Harness\logs\core.log    the Core's stderr
//! macOS: ~/Library/Application Support/T3Lab Harness/logs; Linux: $XDG_DATA_HOME (~/.local/share)/t3lab-harness/logs.
//! Portable mode keeps `logs\` next to the exe. Each file is cut to `<name>.1` at 2 MB.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
pub const SHELL_LOG: &str = "shell.log";
pub const CORE_LOG: &str = "core.log";
const SETTINGS_FILE: &str = "shell.json";

static LOG_DIR: OnceLock<PathBuf> = OnceLock::new();
static WRITE: Mutex<()> = Mutex::new(());

/// The app's own folder: `%LOCALAPPDATA%\T3Lab\Harness` on Windows, the same names the Core and the
/// CLI use (`dataDirFor` in packages/protocol/src/cli.ts). `base` is the platform's local data folder.
pub fn root_under(base: &Path) -> PathBuf {
    if cfg!(windows) {
        base.join("T3Lab").join("Harness")
    } else if cfg!(target_os = "macos") {
        base.join("T3Lab Harness")
    } else {
        base.join("t3lab-harness")
    }
}

/// The app folder: next to the exe in portable mode, else under the platform's local data folder.
pub fn harness_root(app: &AppHandle) -> Option<PathBuf> {
    if let Some(dir) = crate::core_process::exe_dir().filter(|d| crate::core_process::portable_data_dir(d).is_some()) {
        return Some(dir);
    }
    let base = if cfg!(windows) { app.path().local_data_dir() } else { app.path().data_dir() };
    base.ok().map(|b| root_under(&b))
}

/// Sets the log folder once, early in start-up. Later calls are ignored.
pub fn init(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let _ = LOG_DIR.set(dir);
}

pub fn log_dir() -> Option<&'static PathBuf> {
    LOG_DIR.get()
}

/// `2026-11-28T09:15:02Z` from seconds since 1970 (UTC; no time-zone crate needed).
pub fn utc_stamp(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn now() -> String {
    utc_stamp(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
}

/// Appends one line to a log file in `dir`; moves the file to `<name>.1` once it passes `max` bytes.
pub fn append_line(dir: &Path, file: &str, line: &str, max: u64) -> std::io::Result<()> {
    let path = dir.join(file);
    if std::fs::metadata(&path).map(|m| m.len() > max).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join(format!("{file}.1")));
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path)?;
    f.write_all(line.as_bytes())?;
    f.write_all(b"\n")
}

/// Writes `<time> [level] message` to a log file, and to stderr for `tauri dev`.
pub fn write(file: &str, level: &str, msg: &str) {
    let line = format!("{} [{level}] {}", now(), msg.trim_end());
    eprintln!("[{file}] {line}");
    let Some(dir) = LOG_DIR.get() else { return };
    let _g = WRITE.lock();
    let _ = append_line(dir, file, &line, MAX_LOG_BYTES);
}

pub fn info(msg: &str) {
    write(SHELL_LOG, "info", msg);
}
pub fn warn(msg: &str) {
    write(SHELL_LOG, "warn", msg);
}
pub fn error(msg: &str) {
    write(SHELL_LOG, "error", msg);
}

/// Panics end up in shell.log instead of nowhere (a GUI program has no console).
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        error(&format!("panic: {p}"));
        previous(p);
    }));
}

/// Shell settings kept in `<data>\shell.json`.
#[derive(Default, Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ShellSettings {
    /// Allow DevTools in the installed app (F12, right click → Inspect, the Open DevTools button).
    pub devtools: bool,
}

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    crate::core_process::data_dir(app).map(|d| d.join(SETTINGS_FILE))
}

pub fn load_settings(app: &AppHandle) -> ShellSettings {
    settings_path(app).and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// `T3_DEVTOOLS=1` (or `true`) for this start only.
pub fn devtools_env(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("1") | Some("true") | Some("yes"))
}

/// DevTools are always on in debug builds; in release with T3_DEVTOOLS=1 or the setting.
pub fn devtools_allowed(env: bool, settings: &ShellSettings) -> bool {
    cfg!(debug_assertions) || env || settings.devtools
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagInfo {
    pub log_dir: Option<String>,
    /// DevTools can be opened in this window now.
    pub devtools_allowed: bool,
    /// The saved setting (takes effect at the next start).
    pub devtools_setting: bool,
    /// T3_DEVTOOLS=1 was set for this start.
    pub devtools_env: bool,
    pub version: String,
}

pub struct DevtoolsState(pub bool);

#[tauri::command]
pub fn diag_info(app: AppHandle) -> DiagInfo {
    DiagInfo {
        log_dir: log_dir().map(|d| d.display().to_string()),
        devtools_allowed: app.state::<DevtoolsState>().0,
        devtools_setting: load_settings(&app).devtools,
        devtools_env: devtools_env(std::env::var("T3_DEVTOOLS").ok().as_deref()),
        version: app.package_info().version.to_string(),
    }
}

/// Saves the DevTools setting; it applies from the next start of the app.
#[tauri::command]
pub fn diag_set_devtools(app: AppHandle, on: bool) -> Result<DiagInfo, String> {
    let path = settings_path(&app).ok_or("No data folder")?;
    let mut s = load_settings(&app);
    s.devtools = on;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(&s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    info(&format!("DevTools setting set to {on} (applies at the next start)"));
    Ok(diag_info(app))
}

#[tauri::command]
pub fn diag_open_devtools(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    if !app.state::<DevtoolsState>().0 {
        return Err("DevTools are off. Turn on Settings → Diagnostics → Allow DevTools and restart, or start the app with T3_DEVTOOLS=1.".into());
    }
    webview.open_devtools();
    Ok(())
}

/// Opens the log folder in Explorer (Finder, or the file manager on Linux).
#[tauri::command]
pub fn diag_open_logs() -> Result<(), String> {
    let dir = log_dir().ok_or("No log folder")?;
    let opener = if cfg!(windows) { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(dir).spawn().map(|_| ()).map_err(|e| format!("Could not open {}: {e}", dir.display()))
}

/// The folder to show for a path: the folder itself, or the folder that holds a file. None when the
/// path does not exist, so the UI cannot start Explorer on an arbitrary string.
fn folder_to_open(path: &Path) -> Option<PathBuf> {
    if path.is_dir() {
        Some(path.to_path_buf())
    } else if path.is_file() {
        path.parent().map(Path::to_path_buf)
    } else {
        None
    }
}

/// Opens the folder of a file the Core wrote (an audit or report export) in Explorer (Finder, or the
/// file manager on Linux).
#[tauri::command]
pub fn shell_open_folder(path: String) -> Result<(), String> {
    let dir = folder_to_open(Path::new(&path)).ok_or_else(|| format!("{path} was not found"))?;
    let opener = if cfg!(windows) { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(&dir).spawn().map(|_| ()).map_err(|e| format!("Could not open {}: {e}", dir.display()))
}

/// Errors and start-up steps reported by the UI (public/boot.js, the error boundary).
#[tauri::command]
pub fn ui_log(level: String, message: String) {
    let level = match level.as_str() {
        "error" | "warn" | "info" => level,
        _ => "info".into(),
    };
    // A page cannot flood the disk: one line, at most 4000 characters.
    let msg: String = message.replace(['\r', '\n'], " ⏎ ").chars().take(4000).collect();
    write(SHELL_LOG, &level, &format!("ui: {msg}"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utc_stamps() {
        assert_eq!(utc_stamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(utc_stamp(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(utc_stamp(1_795_857_302), "2026-11-28T09:15:02Z");
    }

    #[test]
    fn rotates_at_the_limit() {
        let dir = std::env::temp_dir().join(format!("t3-logs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        append_line(&dir, "x.log", "0123456789", 15).unwrap();
        append_line(&dir, "x.log", "second", 15).unwrap();
        assert!(!dir.join("x.log.1").exists());
        append_line(&dir, "x.log", "third", 15).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("x.log.1")).unwrap(), "0123456789\nsecond\n");
        assert_eq!(std::fs::read_to_string(dir.join("x.log")).unwrap(), "third\n");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn devtools_switch() {
        assert!(devtools_env(Some("1")));
        assert!(devtools_env(Some("true")));
        assert!(!devtools_env(Some("0")));
        assert!(!devtools_env(None));
        assert!(devtools_allowed(true, &ShellSettings::default()));
        assert!(devtools_allowed(false, &ShellSettings { devtools: true }));
        assert_eq!(devtools_allowed(false, &ShellSettings::default()), cfg!(debug_assertions));
    }

    #[test]
    fn folder_of_a_file_or_a_folder() {
        let dir = std::env::temp_dir().join(format!("t3-open-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("audit.csv");
        std::fs::write(&file, "x").unwrap();
        assert_eq!(folder_to_open(&file), Some(dir.clone()));
        assert_eq!(folder_to_open(&dir), Some(dir.clone()));
        assert_eq!(folder_to_open(&dir.join("missing.csv")), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn app_folder_matches_the_core_and_cli() {
        let base = Path::new("C:/Users/u/AppData/Local");
        let root = root_under(base);
        if cfg!(windows) {
            assert_eq!(root, base.join("T3Lab").join("Harness"));
        } else if cfg!(target_os = "macos") {
            assert_eq!(root, base.join("T3Lab Harness"));
        } else {
            assert_eq!(root, base.join("t3lab-harness"));
        }
    }
}
