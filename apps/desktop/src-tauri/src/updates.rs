//! Update checks and installs (docs/architecture.md 10.2 and docs/release.md).
//!
//! Rules:
//! - The update address (one HTTPS URL to `latest.json`) is set at build time. Without it, or
//!   without the real updater public key, updates are off and the UI says why.
//! - No network call unless the user presses "Check for updates", or has turned on
//!   "Check once a day" (that switch is their consent for that one call). Off by default.
//! - Installing always needs a click. The portable build never installs: the UI shows a link.
//! - The tauri-plugin-updater checks the Ed25519 (minisign) signature and the signed version
//!   before anything is installed. The Core is stopped only after the package is verified.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The committed public key starts with this until the owner puts in the real one.
/// CI refuses to build a release while it is there (scripts/release-check.mjs).
pub const PUBKEY_PLACEHOLDER: &str = "REPLACE_WITH_T3LAB_UPDATER_PUBLIC_KEY";
pub const CHANNEL: &str = "stable";
pub const DAY_MS: u64 = 24 * 60 * 60 * 1000;
const SETTINGS_FILE: &str = "updates.json";

/// What the user chose and what the last check found. Kept in the data folder (portable aware).
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateSettings {
    /// "Check once a day". Off by default; it is the user's consent for that network call.
    pub check_daily: bool,
    pub last_checked_ms: Option<u64>,
    /// "up_to_date", "available" or "error".
    pub last_result: Option<String>,
    pub last_version: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub channel: &'static str,
    /// True when this build can check for updates.
    pub enabled: bool,
    /// Why updates are off, in words for the user.
    pub disabled_reason: Option<String>,
    /// The `latest.json` address this build checks.
    pub endpoint: Option<String>,
    pub portable: bool,
    pub settings: UpdateSettings,
    /// A daily check is on and the last one is a day old or more.
    pub due: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub date: Option<String>,
    /// The download page next to latest.json (portable users open it).
    pub page_url: Option<String>,
    pub portable_url: Option<String>,
    pub portable_sha256: Option<String>,
    pub installer_url: Option<String>,
    pub installer_sha256: Option<String>,
    pub checked_ms: u64,
}

#[derive(Clone, Serialize)]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<Update>>,
    /// The verified package of the pending update, after update_download.
    downloaded: Mutex<Option<Vec<u8>>>,
    settings_lock: Mutex<()>,
}

/// Reads the endpoint and public key of `plugins.updater` in the bundled config.
/// Ok(endpoint) when updates can work, Err(reason) otherwise.
pub fn updater_endpoint(plugin_cfg: Option<&serde_json::Value>) -> Result<String, String> {
    let cfg = plugin_cfg.ok_or("This build has no updater configuration.")?;
    let pubkey = cfg.get("pubkey").and_then(|v| v.as_str()).unwrap_or("").trim();
    if pubkey.is_empty() || pubkey.starts_with(PUBKEY_PLACEHOLDER) {
        return Err("This build has no updater public key, so it cannot verify updates. Release builds from CI have one.".into());
    }
    let endpoint = cfg
        .get("endpoints")
        .and_then(|v| v.as_array())
        .and_then(|a| a.iter().find_map(|e| e.as_str()))
        .map(str::trim)
        .unwrap_or("");
    if endpoint.is_empty() {
        return Err("This build has no update address (T3LAB_UPDATE_URL was not set when it was built). Download new versions from your T3Lab download page.".into());
    }
    if !endpoint.starts_with("https://") {
        return Err(format!("The update address is not HTTPS: {endpoint}"));
    }
    Ok(endpoint.to_string())
}

/// True when the app should check by itself now: only with the daily switch on.
pub fn check_due(settings: &UpdateSettings, enabled: bool, now_ms: u64) -> bool {
    enabled && settings.check_daily && settings.last_checked_ms.is_none_or(|t| now_ms.saturating_sub(t) >= DAY_MS)
}

/// A link the UI may open: HTTPS on the same host as the update address.
pub fn allowed_link(endpoint: &str, link: &str) -> bool {
    match (Url::parse(endpoint), Url::parse(link)) {
        (Ok(e), Ok(l)) => l.scheme() == "https" && e.host_str().is_some() && e.host_str() == l.host_str() && e.port() == l.port(),
        _ => false,
    }
}

/// Extra fields our latest.json carries next to the ones the updater reads (scripts/release-lib.mjs).
fn str_at<'a>(v: &'a serde_json::Value, path: &[&str]) -> Option<String> {
    let mut cur: &'a serde_json::Value = v;
    for p in path {
        cur = cur.get(p)?;
    }
    cur.as_str().map(str::to_string)
}

pub fn load_settings(file: &Path) -> UpdateSettings {
    std::fs::read_to_string(file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

pub fn save_settings(file: &Path, s: &UpdateSettings) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    crate::core_process::data_dir(app).map(|d| d.join(SETTINGS_FILE)).ok_or_else(|| "No data folder".to_string())
}

fn endpoint(app: &AppHandle) -> Result<String, String> {
    updater_endpoint(app.config().plugins.0.get("updater"))
}

fn info(app: &AppHandle) -> Result<UpdateInfo, String> {
    let settings = load_settings(&settings_file(app)?);
    let ep = endpoint(app);
    let enabled = ep.is_ok();
    Ok(UpdateInfo {
        version: app.package_info().version.to_string(),
        channel: CHANNEL,
        enabled,
        disabled_reason: ep.as_ref().err().cloned(),
        endpoint: ep.ok(),
        portable: crate::core_process::is_portable(),
        due: check_due(&settings, enabled, now_ms()),
        settings,
    })
}

fn record(app: &AppHandle, state: &UpdateState, f: impl FnOnce(&mut UpdateSettings)) -> Result<UpdateSettings, String> {
    let _g = state.settings_lock.lock().map_err(|_| "Update state is poisoned".to_string())?;
    let file = settings_file(app)?;
    let mut s = load_settings(&file);
    f(&mut s);
    save_settings(&file, &s)?;
    Ok(s)
}

#[tauri::command]
pub fn update_info(app: AppHandle) -> Result<UpdateInfo, String> {
    info(&app)
}

#[tauri::command]
pub fn update_set_daily(app: AppHandle, state: State<'_, UpdateState>, on: bool) -> Result<UpdateInfo, String> {
    record(&app, &state, |s| s.check_daily = on)?;
    info(&app)
}

/// One request to the update address. Only called after a user action or with the daily switch on.
#[tauri::command]
pub async fn update_check(app: AppHandle, state: State<'_, UpdateState>) -> Result<CheckResult, String> {
    endpoint(&app)?;
    let handle = app.clone();
    let updater = app
        .updater_builder()
        // Runs on Windows after the package is verified, right before the installer starts and the app exits.
        .on_before_exit(move || crate::stop_core(&handle))
        .build()
        .map_err(|e| e.to_string())?;
    let checked_ms = now_ms();
    let current_version = app.package_info().version.to_string();
    match updater.check().await {
        Ok(found) => {
            let result = match &found {
                Some(u) => CheckResult {
                    available: true,
                    current_version,
                    version: Some(u.version.clone()),
                    notes: u.body.clone(),
                    date: u.date.map(|d| d.to_string()),
                    page_url: str_at(&u.raw_json, &["page"]),
                    portable_url: str_at(&u.raw_json, &["portable", "url"]),
                    portable_sha256: str_at(&u.raw_json, &["portable", "sha256"]),
                    installer_url: Some(u.download_url.to_string()),
                    installer_sha256: str_at(&u.raw_json, &["installer", "sha256"]),
                    checked_ms,
                },
                None => CheckResult {
                    available: false,
                    current_version,
                    version: None,
                    notes: None,
                    date: None,
                    page_url: None,
                    portable_url: None,
                    portable_sha256: None,
                    installer_url: None,
                    installer_sha256: None,
                    checked_ms,
                },
            };
            let version = result.version.clone();
            record(&app, &state, |s| {
                s.last_checked_ms = Some(checked_ms);
                s.last_result = Some(if result.available { "available" } else { "up_to_date" }.into());
                s.last_version = version;
                s.last_error = None;
            })?;
            *state.pending.lock().map_err(|_| "Update state is poisoned".to_string())? = found;
            *state.downloaded.lock().map_err(|_| "Update state is poisoned".to_string())? = None;
            Ok(result)
        }
        Err(e) => {
            let msg = e.to_string();
            record(&app, &state, |s| {
                s.last_checked_ms = Some(checked_ms);
                s.last_result = Some("error".into());
                s.last_error = Some(msg.clone());
            })?;
            Err(msg)
        }
    }
}

/// Downloads the update found by the last check and verifies its signature. Emits
/// `update-progress`. Nothing is installed yet: the UI checks again that no run is in progress.
#[tauri::command]
pub async fn update_download(app: AppHandle, state: State<'_, UpdateState>) -> Result<(), String> {
    if crate::core_process::is_portable() {
        return Err("This is the portable build. Download the new portable zip instead; it does not update itself.".into());
    }
    let update = state
        .pending
        .lock()
        .map_err(|_| "Update state is poisoned".to_string())?
        .clone()
        .ok_or("Check for updates first.")?;
    let mut downloaded: u64 = 0;
    let progress = app.clone();
    // download() verifies the signature (and the signed version) before it returns the bytes.
    let bytes = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = progress.emit("update-progress", Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    *state.downloaded.lock().map_err(|_| "Update state is poisoned".to_string())? = Some(bytes);
    Ok(())
}

/// Installs the downloaded update: stops the Core (agents and MCP servers with it), runs the
/// per-user installer in passive mode and exits; the installer starts the app again.
/// Only after a click, and the UI made sure no agent run is in progress.
#[tauri::command]
pub fn update_install(app: AppHandle, state: State<'_, UpdateState>) -> Result<(), String> {
    if crate::core_process::is_portable() {
        return Err("This is the portable build. It does not update itself.".into());
    }
    let update = state.pending.lock().map_err(|_| "Update state is poisoned".to_string())?.clone().ok_or("Check for updates first.")?;
    let bytes = state.downloaded.lock().map_err(|_| "Update state is poisoned".to_string())?.take().ok_or("Download the update first.")?;
    // On Windows: verifies again, calls on_before_exit (stops the Core), starts the installer and exits.
    update.install(bytes).map_err(|e| e.to_string())?;
    crate::stop_core(&app);
    app.restart();
}

/// Opens a download link from latest.json in the default browser (portable build).
#[tauri::command]
pub fn update_open_link(app: AppHandle, url: String) -> Result<(), String> {
    let ep = endpoint(&app)?;
    if !allowed_link(&ep, &url) {
        return Err("Only HTTPS links on the update host can be opened.".into());
    }
    #[cfg(windows)]
    let mut cmd = std::process::Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(&url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDEyMzQK";

    #[test]
    fn no_address_means_updates_are_off() {
        let r = updater_endpoint(Some(&json!({ "pubkey": KEY, "endpoints": [] })));
        assert!(r.unwrap_err().contains("T3LAB_UPDATE_URL"));
        assert!(updater_endpoint(None).is_err());
    }

    #[test]
    fn the_placeholder_key_means_updates_are_off() {
        let r = updater_endpoint(Some(&json!({ "pubkey": format!("{PUBKEY_PLACEHOLDER} see docs/release.md"), "endpoints": ["https://dl.example.test/latest.json"] })));
        assert!(r.unwrap_err().contains("public key"));
    }

    #[test]
    fn https_address_and_key_turn_updates_on() {
        let r = updater_endpoint(Some(&json!({ "pubkey": KEY, "endpoints": ["https://dl.example.test/harness/latest.json"] })));
        assert_eq!(r, Ok("https://dl.example.test/harness/latest.json".to_string()));
        let r = updater_endpoint(Some(&json!({ "pubkey": KEY, "endpoints": ["http://dl.example.test/latest.json"] })));
        assert!(r.unwrap_err().contains("HTTPS"));
    }

    #[test]
    fn the_shipped_config_has_the_updater_off() {
        // tauri.conf.json is committed with the placeholder key and no address: no build checks for updates by accident.
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let cfg = conf.pointer("/plugins/updater");
        assert!(cfg.is_some(), "plugins.updater must exist, or the plugin fails at start");
        assert!(updater_endpoint(cfg).is_err());
        assert_eq!(conf.pointer("/plugins/updater/requireSignedVersion"), Some(&json!(true)));
    }

    #[test]
    fn no_check_without_the_daily_switch() {
        // The network rule: nothing at start-up unless the user turned "Check once a day" on.
        let off = UpdateSettings::default();
        assert!(!off.check_daily, "the switch is off by default");
        assert!(!check_due(&off, true, 10 * DAY_MS));
        let never = UpdateSettings { check_daily: true, ..Default::default() };
        assert!(!check_due(&never, false, 10 * DAY_MS), "never when the build has updates off");
        assert!(check_due(&never, true, 10 * DAY_MS));
    }

    #[test]
    fn daily_means_once_a_day() {
        let s = UpdateSettings { check_daily: true, last_checked_ms: Some(DAY_MS), ..Default::default() };
        assert!(!check_due(&s, true, DAY_MS + 1000));
        assert!(!check_due(&s, true, 2 * DAY_MS - 1));
        assert!(check_due(&s, true, 2 * DAY_MS));
        // A clock that went back does not cause a check loop.
        assert!(!check_due(&s, true, 0));
    }

    #[test]
    fn links_must_be_https_on_the_update_host() {
        let ep = "https://dl.example.test/harness/latest.json";
        assert!(allowed_link(ep, "https://dl.example.test/harness/0.2.0/T3Lab-Harness-portable-win-x64.zip"));
        assert!(allowed_link(ep, "https://dl.example.test/harness/index.html"));
        assert!(!allowed_link(ep, "http://dl.example.test/harness/index.html"));
        assert!(!allowed_link(ep, "https://evil.example.test/x.zip"));
        assert!(!allowed_link(ep, "file:///C:/Windows/System32/cmd.exe"));
        assert!(!allowed_link(ep, "not a url"));
    }

    #[test]
    fn settings_round_trip_and_missing_file_is_default() {
        let dir = std::env::temp_dir().join(format!("t3-updates-{}", std::process::id()));
        let file = dir.join("updates.json");
        assert_eq!(load_settings(&file), UpdateSettings::default());
        let s = UpdateSettings { check_daily: true, last_checked_ms: Some(5), last_result: Some("up_to_date".into()), ..Default::default() };
        save_settings(&file, &s).unwrap();
        assert_eq!(load_settings(&file), s);
        assert!(std::fs::read_to_string(&file).unwrap().contains("\"checkDaily\": true"));
        std::fs::write(&file, "{ broken").unwrap();
        assert_eq!(load_settings(&file), UpdateSettings::default());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_the_extra_fields_of_latest_json() {
        let raw = json!({ "page": "https://dl.example.test/index.html", "portable": { "url": "https://dl.example.test/0.2.0/p.zip", "sha256": "ab" } });
        assert_eq!(str_at(&raw, &["portable", "url"]).as_deref(), Some("https://dl.example.test/0.2.0/p.zip"));
        assert_eq!(str_at(&raw, &["page"]).as_deref(), Some("https://dl.example.test/index.html"));
        assert_eq!(str_at(&raw, &["installer", "sha256"]), None);
    }
}
