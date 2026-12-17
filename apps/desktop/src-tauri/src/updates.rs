//! Update checks and installs (docs/architecture.md 10.2 and docs/release.md).
//!
//! Rules:
//! - The update address (one HTTPS URL to `latest.json`) is set at build time. Without it, or
//!   without the real updater public key, updates are off and the UI says why.
//! - "Update automatically" (on by default, QV3): the app checks 30 s after it starts and then once
//!   a day, and downloads and verifies a newer version in the background (src/update_status.rs).
//!   With the switch off, nothing is called until the user presses "Check for updates". The IT policy
//!   `updates: "off"` refuses every check, manual ones too (`require_updates`).
//! - Installing always needs a click (Restart to update), and never while an agent run is in
//!   progress (the UI asks to wait or stop it). The portable build never installs: the UI shows a link.
//! - The tauri-plugin-updater checks the Ed25519 (minisign) signature and the signed version
//!   before anything is installed. The Core is stopped only after the package is verified.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use crate::update_status::{self as flow, Event, Phase, UpdateStatus};
use tauri::{AppHandle, Emitter, Manager, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The committed public key starts with this until the owner puts in the real one.
/// CI refuses to build a release while it is there (scripts/release-check.mjs).
pub const PUBKEY_PLACEHOLDER: &str = "REPLACE_WITH_T3LAB_UPDATER_PUBLIC_KEY";
/// Update channels: stable is `<base>/latest.json`, beta is `<base>/beta/latest.json` (docs/release.md).
pub const CHANNELS: [&str; 2] = ["stable", "beta"];
pub const DAY_MS: u64 = 24 * 60 * 60 * 1000;
const SETTINGS_FILE: &str = "updates.json";

/// What the user chose and what the last check found. Kept in the data folder (portable aware).
/// A file from before "Update automatically" (it had `checkDaily`, which is now ignored) loads
/// with the new switch on: the owner asked for automatic updates for everyone (QV3).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateSettings {
    /// "Update automatically": check at start and once a day, download in the background. On by default.
    pub auto_update: bool,
    /// "stable" (default) or "beta". Switching back to stable never downgrades: the app waits
    /// for the next stable version that is newer than the one installed.
    pub channel: Option<String>,
    pub last_checked_ms: Option<u64>,
    /// "up_to_date", "available" or "error".
    pub last_result: Option<String>,
    pub last_version: Option<String>,
    pub last_error: Option<String>,
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self { auto_update: true, channel: None, last_checked_ms: None, last_result: None, last_version: None, last_error: None }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub channel: String,
    /// The installed version is a pre-release on the stable channel: it stays until a newer stable comes.
    pub waiting_for_stable: bool,
    /// True when this build can check for updates.
    pub enabled: bool,
    /// Why updates are off, in words for the user.
    pub disabled_reason: Option<String>,
    /// The `latest.json` address this build checks.
    pub endpoint: Option<String>,
    pub portable: bool,
    pub settings: UpdateSettings,
    /// "Update automatically" is on and the last check is a day old or more.
    pub due: bool,
    /// The IT policy decides: updates are off, or `channel` is the only one allowed.
    pub managed: bool,
    /// The IT policy allows only this channel; the switch is locked.
    pub channel_locked: bool,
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

#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<Update>>,
    /// The verified package of the pending update, after the download.
    downloaded: Mutex<Option<Vec<u8>>>,
    settings_lock: Mutex<()>,
    /// Where the flow is; sent to the UI as `update-state` on every change.
    status: Mutex<UpdateStatus>,
}

/// The UI's event for every change of the update state (src/core/updates.ts listens).
pub const STATE_EVENT: &str = "update-state";
const POISONED: &str = "Update state is poisoned";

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

/// The channel in the settings, "stable" for anything unknown.
pub fn channel_of(settings: &UpdateSettings) -> &'static str {
    match settings.channel.as_deref() {
        Some("beta") => "beta",
        _ => "stable",
    }
}

/// The moving pre-release whose `latest.json` asset is the beta channel on GitHub Releases
/// (.github/workflows/release.yml, scripts/release-lib.mjs GITHUB_BETA_TAG).
pub const GITHUB_BETA_TAG: &str = "channel-beta";

/// The hosts GitHub redirects a release asset download to. Their paths carry the repository's numeric
/// id, not its name, so only the release-asset path prefix is checked there.
const GITHUB_ASSET_HOSTS: [&str; 2] = ["objects.githubusercontent.com", "release-assets.githubusercontent.com"];

/// `(owner, repo)` of an HTTPS address under `https://github.com/<owner>/<repo>/releases`, else None.
fn github_releases_repo(u: &Url) -> Option<(String, String)> {
    if u.scheme() != "https" || u.host_str()? != "github.com" || u.port().is_some() {
        return None;
    }
    let mut seg = u.path_segments()?;
    let (owner, repo) = (seg.next()?, seg.next()?);
    if owner.is_empty() || repo.is_empty() || seg.next()? != "releases" {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

/// The latest.json of a channel: the build's address for stable. Beta on GitHub Releases: the asset of
/// the `channel-beta` pre-release of the same repository (stable is `releases/latest/download/latest.json`,
/// which never serves a pre-release). Beta on any other host: `beta/latest.json` next to the stable one.
pub fn channel_endpoint(stable: &str, channel: &str) -> Result<String, String> {
    if channel != "beta" {
        return Ok(stable.to_string());
    }
    let mut u = Url::parse(stable).map_err(|e| e.to_string())?;
    if let Some((owner, repo)) = github_releases_repo(&u) {
        let file = u.path_segments().and_then(|mut s| s.next_back()).filter(|f| !f.is_empty()).unwrap_or("latest.json").to_string();
        u.set_path(&format!("/{owner}/{repo}/releases/download/{GITHUB_BETA_TAG}/{file}"));
        u.set_query(None);
        u.set_fragment(None);
        return Ok(u.to_string());
    }
    let path = u.path().to_string();
    let dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    u.set_path(&format!("{dir}/beta/latest.json"));
    Ok(u.to_string())
}

/// An update is offered only when it is newer than the installed version (semver). Never a downgrade,
/// also not after switching from beta back to stable.
pub fn offer(current: &str, remote: &str) -> bool {
    crate::offline::is_newer(current, remote)
}

/// True when a day has passed since the last check and the app may check by itself ("Update automatically").
pub fn check_due(settings: &UpdateSettings, enabled: bool, now_ms: u64) -> bool {
    enabled && settings.auto_update && settings.last_checked_ms.is_none_or(|t| now_ms.saturating_sub(t) >= DAY_MS)
}

/// A link the UI may open: HTTPS on the same host as the update address. When the address is on GitHub
/// Releases: only the releases of that same repository (downloads and release pages), and the hosts
/// GitHub redirects a release asset to, on their release-asset paths only.
pub fn allowed_link(endpoint: &str, link: &str) -> bool {
    let (Ok(e), Ok(l)) = (Url::parse(endpoint), Url::parse(link)) else {
        return false;
    };
    if l.scheme() != "https" {
        return false;
    }
    if let Some((owner, repo)) = github_releases_repo(&e) {
        return match l.host_str() {
            Some("github.com") => github_releases_repo(&l).is_some_and(|(o, r)| o.eq_ignore_ascii_case(&owner) && r.eq_ignore_ascii_case(&repo)),
            Some(h) if GITHUB_ASSET_HOSTS.contains(&h) => l.port().is_none() && l.path().starts_with("/github-production-release-asset"),
            _ => false,
        };
    }
    e.host_str().is_some() && e.host_str() == l.host_str() && e.port() == l.port()
}

/// Extra fields our latest.json carries next to the ones the updater reads (scripts/release-lib.mjs).
fn str_at<'a>(v: &'a serde_json::Value, path: &[&str]) -> Option<String> {
    let mut cur: &'a serde_json::Value = v;
    for p in path {
        cur = cur.get(p)?;
    }
    cur.as_str().map(str::to_string)
}

/// The SHA-256 of the file this platform downloads. Windows: `installer.sha256`. Linux and macOS: the
/// `downloads` entry with the same URL (scripts/release-lib.mjs), never the Windows installer's sum.
pub fn download_sha256(raw: &serde_json::Value, download_url: &str, windows: bool) -> Option<String> {
    if windows {
        return str_at(raw, &["installer", "sha256"]);
    }
    raw.get("downloads")?.as_array()?.iter().find(|d| d.get("url").and_then(|u| u.as_str()) == Some(download_url)).and_then(|d| str_at(d, &["sha256"]))
}

/// The portable zip is the Windows build's; other platforms get no portable link.
pub fn portable_field(raw: &serde_json::Value, key: &str, windows: bool) -> Option<String> {
    if windows { str_at(raw, &["portable", key]) } else { None }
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

/// The IT policy's `updates` field: the machine file, else policy.json in the data folder.
fn org_updates(app: &AppHandle) -> crate::policy::Updates {
    let user = crate::core_process::data_dir(app).map(|d| d.join("policy.json"));
    crate::policy::updates(&crate::policy::machine_path(), user.as_deref())
}

/// Settings → Network (or the IT policy's `proxy`) for the update check and download: a manual
/// proxy, its no-proxy list and an extra root certificate. With none set, the updater keeps the
/// system proxy and the OS certificate store.
fn with_network(app: &AppHandle, builder: tauri_plugin_updater::UpdaterBuilder, url: &str) -> Result<tauri_plugin_updater::UpdaterBuilder, String> {
    let data = crate::core_process::data_dir(app);
    let user_policy = data.as_ref().map(|d| d.join("policy.json"));
    let (settings, managed) = crate::netcfg::settings(
        crate::policy::proxy(&crate::policy::machine_path(), user_policy.as_deref()),
        crate::netcfg::read_network_json(data.as_deref()).as_deref(),
    );
    let password = if managed { None } else { crate::secrets::get(crate::netcfg::PROXY_PASSWORD) };
    let net = crate::netcfg::for_updater(&settings, managed, password.as_deref(), url);
    let mut builder = builder;
    if net.direct {
        builder = builder.no_proxy();
    } else if let Some(p) = &net.proxy {
        builder = builder.proxy(Url::parse(p).map_err(|_| "The proxy address in Settings → Network is not valid.".to_string())?);
    }
    if let Some(file) = &net.ca_file {
        let pem = std::fs::read(file).map_err(|e| format!("The root certificate file {file} cannot be read: {e}"))?;
        let certs = reqwest::Certificate::from_pem_bundle(&pem).map_err(|e| format!("The root certificate file {file} has no valid certificate: {e}"))?;
        if certs.is_empty() {
            return Err(format!("The root certificate file {file} has no certificate."));
        }
        builder = builder.configure_client(move |c| certs.iter().cloned().fold(c, |c, cert| c.add_root_certificate(cert)));
    }
    Ok(builder)
}

/// Err when the IT policy turned updates off.
fn require_updates(app: &AppHandle) -> Result<(), String> {
    if org_updates(app) == crate::policy::Updates::Off {
        return Err(crate::policy::POLICY_OFF.into());
    }
    Ok(())
}

/// The channel to use: the policy's only channel, else the user's.
pub fn effective_channel(settings: &UpdateSettings, org: crate::policy::Updates) -> &'static str {
    match org {
        crate::policy::Updates::Only(c) => c,
        _ => channel_of(settings),
    }
}

fn info(app: &AppHandle) -> Result<UpdateInfo, String> {
    let settings = load_settings(&settings_file(app)?);
    let org = org_updates(app);
    let channel = effective_channel(&settings, org);
    let ep = if org == crate::policy::Updates::Off { Err(crate::policy::POLICY_OFF.to_string()) } else { endpoint(app).and_then(|e| channel_endpoint(&e, channel)) };
    let enabled = ep.is_ok();
    let version = app.package_info().version.to_string();
    Ok(UpdateInfo {
        waiting_for_stable: channel == "stable" && version.contains('-'),
        version,
        channel: channel.to_string(),
        enabled,
        disabled_reason: ep.as_ref().err().cloned(),
        endpoint: ep.ok(),
        portable: crate::core_process::is_portable(),
        due: check_due(&settings, enabled, now_ms()),
        settings,
        managed: org != crate::policy::Updates::Any,
        channel_locked: matches!(org, crate::policy::Updates::Only(_)),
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

/// Moves the flow on by `e` and tells the UI. Err when `e` does not fit the state (src/update_status.rs).
fn step(app: &AppHandle, state: &UpdateState, e: Event) -> Result<UpdateStatus, String> {
    let next = {
        let mut cur = state.status.lock().map_err(|_| POISONED.to_string())?;
        let what = format!("{e:?}");
        let next = flow::apply(&cur, e).ok_or_else(|| match cur.phase {
            Phase::Checking => "A check for updates is already running.".to_string(),
            Phase::Downloading => "The update is downloading.".to_string(),
            Phase::Installing => "The update is installing.".to_string(),
            Phase::Ready => "The update is downloaded: Restart to update installs it.".to_string(),
            _ => format!("Not now ({what} while {:?}).", cur.phase),
        })?;
        *cur = next.clone();
        next
    };
    let _ = app.emit(STATE_EVENT, &next);
    Ok(next)
}

fn status_of(state: &UpdateState) -> UpdateStatus {
    state.status.lock().map(|s| s.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn update_info(app: AppHandle) -> Result<UpdateInfo, String> {
    info(&app)
}

/// Where the flow is now: the UI reads it once, then follows `update-state`.
#[tauri::command]
pub fn update_status(state: State<'_, UpdateState>) -> UpdateStatus {
    status_of(&state)
}

/// "Update automatically". Turning it on checks soon when a day has passed since the last check.
#[tauri::command]
pub fn update_set_auto(app: AppHandle, state: State<'_, UpdateState>, on: bool) -> Result<UpdateInfo, String> {
    if on {
        require_updates(&app)?;
    }
    record(&app, &state, |s| s.auto_update = on)?;
    let i = info(&app)?;
    if on && flow::scheduled_check(&i.settings, i.enabled, now_ms(), false, &status_of(&state)) {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = run_check(&handle, true).await;
        });
    }
    Ok(i)
}

/// Stable or beta. No network call: the next check uses the channel's latest.json.
#[tauri::command]
pub fn update_set_channel(app: AppHandle, state: State<'_, UpdateState>, channel: String) -> Result<UpdateInfo, String> {
    if !CHANNELS.contains(&channel.as_str()) {
        return Err(format!("Unknown channel {channel}"));
    }
    match org_updates(&app) {
        crate::policy::Updates::Off => return Err(crate::policy::POLICY_OFF.into()),
        crate::policy::Updates::Only(c) if c != channel => return Err(crate::policy::POLICY_OFF.into()),
        _ => {}
    }
    // Not while a check or download for the current channel runs.
    step(&app, &state, Event::Reset)?;
    record(&app, &state, |s| {
        s.channel = Some(channel.clone());
        // What the last check found was for the other channel.
        s.last_result = None;
        s.last_version = None;
    })?;
    *state.pending.lock().map_err(|_| POISONED.to_string())? = None;
    *state.downloaded.lock().map_err(|_| POISONED.to_string())? = None;
    info(&app)
}

/// One request to the update address, after a click (Check for updates), or from the schedule with
/// "Update automatically" on. With that switch on, a newer version is then downloaded and verified
/// in the background (not in the portable build); the command does not wait for the download.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<CheckResult, String> {
    run_check(&app, false).await
}

async fn run_check(app: &AppHandle, automatic: bool) -> Result<CheckResult, String> {
    require_updates(app)?;
    let state = app.state::<UpdateState>();
    let settings = load_settings(&settings_file(app)?);
    let url = channel_endpoint(&endpoint(app)?, effective_channel(&settings, org_updates(app)))?;
    // A package that waits for Restart to update is kept: the check is skipped.
    let cur = status_of(&state);
    if let (Phase::Ready, Some(r)) = (cur.phase, cur.result) {
        return Ok(r);
    }
    step(app, &state, Event::CheckStarted { automatic })?;
    let found = check_once(app, &url).await;
    let checked_ms = now_ms();
    let current_version = app.package_info().version.to_string();
    match found {
        Ok(found) => {
            let result = match &found {
                Some(u) => CheckResult {
                    available: true,
                    current_version,
                    version: Some(u.version.clone()),
                    notes: u.body.clone(),
                    date: u.date.map(|d| d.to_string()),
                    page_url: str_at(&u.raw_json, &["page"]),
                    portable_url: portable_field(&u.raw_json, "url", cfg!(windows)),
                    portable_sha256: portable_field(&u.raw_json, "sha256", cfg!(windows)),
                    installer_url: Some(u.download_url.to_string()),
                    installer_sha256: download_sha256(&u.raw_json, u.download_url.as_str(), cfg!(windows)),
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
            let saved = record(app, &state, |s| {
                s.last_checked_ms = Some(checked_ms);
                s.last_result = Some(if result.available { "available" } else { "up_to_date" }.into());
                s.last_version = version;
                s.last_error = None;
            });
            *state.pending.lock().map_err(|_| POISONED.to_string())? = found;
            *state.downloaded.lock().map_err(|_| POISONED.to_string())? = None;
            step(app, &state, if result.available { Event::Found(Box::new(result.clone())) } else { Event::UpToDate })?;
            let settings = saved?;
            if result.available && flow::auto_download(&settings, crate::core_process::is_portable()) {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = run_download(&handle).await {
                        crate::diagnostics::warn(&format!("update download failed: {e}"));
                    }
                });
            }
            Ok(result)
        }
        Err(msg) => {
            let _ = record(app, &state, |s| {
                s.last_checked_ms = Some(checked_ms);
                s.last_result = Some("error".into());
                s.last_error = Some(msg.clone());
            });
            let _ = step(app, &state, Event::CheckFailed(msg.clone()));
            Err(msg)
        }
    }
}

/// The request itself: Ok(Some(update)) when a newer version is offered.
async fn check_once(app: &AppHandle, url: &str) -> Result<Option<Update>, String> {
    let handle = app.clone();
    let builder = app
        .updater_builder()
        .endpoints(vec![Url::parse(url).map_err(|e| e.to_string())?])
        .map_err(|e| e.to_string())?
        // Never a downgrade: only a newer version is offered, on either channel.
        .version_comparator(|current, remote| offer(&current.to_string(), &remote.version.to_string()))
        // Runs on Windows after the package is verified, right before the installer starts and the app exits.
        .on_before_exit(move || crate::stop_core(&handle));
    let updater = with_network(app, builder, url)?.build().map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

/// Downloads the update found by the last check and verifies its signature, telling the UI the
/// progress through `update-state`. Nothing is installed: Restart to update does that, after the
/// UI made sure that no agent run is in progress. Used by the button "Download and install"
/// (automatic updates off) and in the background after a check.
#[tauri::command]
pub async fn update_download(app: AppHandle) -> Result<(), String> {
    run_download(&app).await
}

async fn run_download(app: &AppHandle) -> Result<(), String> {
    require_updates(app)?;
    if crate::core_process::is_portable() {
        return Err("This is the portable build. Download the new portable zip instead; it does not update itself.".into());
    }
    let state = app.state::<UpdateState>();
    let update = state.pending.lock().map_err(|_| POISONED.to_string())?.clone().ok_or("Check for updates first.")?;
    step(app, &state, Event::DownloadStarted)?;
    let mut downloaded: u64 = 0;
    let progress = app.clone();
    // download() verifies the signature (and the signed version) before it returns the bytes.
    let bytes = update
        .download(
            move |chunk, total| {
                let before = downloaded;
                downloaded += chunk as u64;
                if flow::progress_worth_telling(before, downloaded, total) {
                    let _ = step(&progress, &progress.state::<UpdateState>(), Event::Progress { downloaded, total });
                }
            },
            || {},
        )
        .await;
    match bytes {
        Ok(bytes) => {
            // The channel cannot change meanwhile: Reset is refused while downloading.
            *state.downloaded.lock().map_err(|_| POISONED.to_string())? = Some(bytes);
            step(app, &state, Event::Downloaded)?;
            Ok(())
        }
        Err(e) => {
            let msg = e.to_string();
            let _ = step(app, &state, Event::DownloadFailed(msg.clone()));
            Err(msg)
        }
    }
}

/// Restart to update: installs the downloaded update, stops the Core (agents and MCP servers with
/// it), runs the per-user installer in passive mode and relaunches. Only after a click, and the UI
/// made sure no agent run is in progress (it asks to wait or stop them).
/// "Update now" from the web shell (roadmap/ws-web-shell.md): the Core passes the user's click on as
/// a `T3_SHELL_CMD {"cmd":"update"}` line. Checks, downloads and installs (the installer restarts the app).
pub async fn update_now(app: AppHandle) -> Result<(), String> {
    let r = run_check(&app, false).await?;
    if !r.available {
        crate::diagnostics::info("update now: this is the newest version");
        return Ok(());
    }
    run_download(&app).await?;
    let state = app.state::<UpdateState>();
    update_install(app.clone(), state)
}

#[tauri::command]
pub fn update_install(app: AppHandle, state: State<'_, UpdateState>) -> Result<(), String> {
    require_updates(&app)?;
    if crate::core_process::is_portable() {
        return Err("This is the portable build. It does not update itself.".into());
    }
    let update = state.pending.lock().map_err(|_| POISONED.to_string())?.clone().ok_or("Check for updates first.")?;
    if state.downloaded.lock().map_err(|_| POISONED.to_string())?.is_none() {
        return Err("Download the update first.".into());
    }
    step(&app, &state, Event::Installing)?;
    let bytes = state.downloaded.lock().map_err(|_| POISONED.to_string())?.take().ok_or("Download the update first.")?;
    // On Windows: verifies again, calls on_before_exit (stops the Core), starts the installer and exits.
    if let Err(e) = update.install(&bytes) {
        // Keep the package: the user can try again.
        *state.downloaded.lock().map_err(|_| POISONED.to_string())? = Some(bytes);
        let msg = e.to_string();
        let _ = step(&app, &state, Event::InstallFailed(msg.clone()));
        return Err(msg);
    }
    crate::stop_core(&app);
    app.restart();
}

/// The automatic check (QV3): `START_DELAY` after start, then each `TICK` when a day has passed.
/// Runs on its own thread; it does nothing with "Update automatically" off, in a build without an
/// update address or key, under an IT policy that turned updates off, or while a package is ready.
pub fn start_schedule(app: AppHandle) {
    let spawned = std::thread::Builder::new().name("update-schedule".into()).spawn(move || {
        std::thread::sleep(flow::START_DELAY);
        let mut at_start = true;
        loop {
            if let Ok(i) = info(&app) {
                let state = app.state::<UpdateState>();
                if flow::scheduled_check(&i.settings, i.enabled, now_ms(), at_start, &status_of(&state)) {
                    if let Err(e) = tauri::async_runtime::block_on(run_check(&app, true)) {
                        crate::diagnostics::warn(&format!("automatic update check failed: {e}"));
                    }
                }
            }
            at_start = false;
            std::thread::sleep(flow::TICK);
        }
    });
    if let Err(e) = spawned {
        crate::diagnostics::warn(&format!("could not start the update schedule: {e}"));
    }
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

/// Checks an offline pack (a folder or a .zip) without installing anything.
#[tauri::command]
pub fn update_offline_inspect(app: AppHandle, path: String) -> Result<crate::offline::PackInfo, String> {
    let (dir, _tmp) = offline_dir(&app, &path)?;
    crate::offline::verify_pack(&dir, &pubkey(&app)?, &app.package_info().version.to_string())
}

/// Installs from an offline pack: verifies it again, copies the knowledge worker files for the
/// Core, then (when the pack is newer) stops the Core and runs the per-user installer in passive
/// mode, like an online update. Only after a click, with no run in progress (the UI checks).
#[tauri::command]
pub fn update_offline_install(app: AppHandle, path: String) -> Result<crate::offline::PackInfo, String> {
    let (dir, _tmp) = offline_dir(&app, &path)?;
    let info = crate::offline::verify_pack(&dir, &pubkey(&app)?, &app.package_info().version.to_string())?;
    let data = crate::core_process::data_dir(&app).ok_or("No data folder")?;
    crate::offline::copy_knowledge(&dir, &data)?;
    if !info.newer {
        return Ok(info);
    }
    // The knowledge files are copied either way; the installer only when the IT policy allows updates.
    require_updates(&app)?;
    if crate::core_process::is_portable() {
        return Err("This is the portable build. Use the portable zip of the new version instead; the knowledge files were copied.".into());
    }
    #[cfg(windows)]
    {
        let manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("offline.json")).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let installer = dir.join(manifest["installer"].as_str().unwrap_or_default());
        // Copy out of the pack first, so a pack on a USB stick can be removed while it runs.
        let run = std::env::temp_dir().join(installer.file_name().ok_or("No installer")?);
        std::fs::copy(&installer, &run).map_err(|e| e.to_string())?;
        crate::stop_core(&app);
        std::process::Command::new(&run).args(["/P", "/UPDATE", "/R"]).spawn().map_err(|e| e.to_string())?;
        app.exit(0);
        Ok(info)
    }
    #[cfg(not(windows))]
    {
        Err("The offline installer runs on Windows.".into())
    }
}

fn pubkey(app: &AppHandle) -> Result<String, String> {
    let cfg = app.config().plugins.0.get("updater").ok_or("This build has no updater configuration.")?;
    let key = cfg.get("pubkey").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if key.is_empty() || key.starts_with(PUBKEY_PLACEHOLDER) {
        return Err("This build has no updater public key, so it cannot verify an offline pack.".into());
    }
    Ok(key)
}

/// The pack folder, and the temporary folder a zip was extracted to (removed when dropped).
fn offline_dir(app: &AppHandle, path: &str) -> Result<(PathBuf, Option<TempDir>), String> {
    let p = Path::new(path);
    if p.is_dir() {
        return Ok((p.to_path_buf(), None));
    }
    let base = crate::core_process::data_dir(app).ok_or("No data folder")?.join("offline-pack-tmp");
    let dir = crate::offline::pack_dir(p, &base)?;
    Ok((dir, Some(TempDir(base))))
}

struct TempDir(PathBuf);
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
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
    fn automatic_updates_are_on_by_default() {
        // QV3: check at start and once a day unless the user (or the IT policy) turns it off.
        let on = UpdateSettings::default();
        assert!(on.auto_update, "the switch is on by default");
        assert!(check_due(&on, true, 10 * DAY_MS));
        assert!(!check_due(&on, false, 10 * DAY_MS), "never when the build has updates off");
        let off = UpdateSettings { auto_update: false, ..Default::default() };
        assert!(!check_due(&off, true, 10 * DAY_MS));
    }

    #[test]
    fn an_older_settings_file_gets_automatic_updates_on() {
        // Written before "Update automatically": `checkDaily` (off or on) is ignored and the new switch is on.
        let old: UpdateSettings = serde_json::from_str(r#"{ "checkDaily": false, "channel": "beta", "lastCheckedMs": 7, "lastResult": "up_to_date" }"#).unwrap();
        assert!(old.auto_update);
        assert_eq!(old.channel.as_deref(), Some("beta"));
        assert_eq!(old.last_checked_ms, Some(7));
        let daily: UpdateSettings = serde_json::from_str(r#"{ "checkDaily": true }"#).unwrap();
        assert!(daily.auto_update);
        // A user who turned it off keeps it off.
        let off: UpdateSettings = serde_json::from_str(r#"{ "autoUpdate": false }"#).unwrap();
        assert!(!off.auto_update);
        assert!(serde_json::from_str::<UpdateSettings>("{}").unwrap().auto_update);
    }

    #[test]
    fn daily_means_once_a_day() {
        let s = UpdateSettings { last_checked_ms: Some(DAY_MS), ..Default::default() };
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
        let s = UpdateSettings { auto_update: false, last_checked_ms: Some(5), last_result: Some("up_to_date".into()), ..Default::default() };
        save_settings(&file, &s).unwrap();
        assert_eq!(load_settings(&file), s);
        assert!(std::fs::read_to_string(&file).unwrap().contains("\"autoUpdate\": false"));
        std::fs::write(&file, "{ broken").unwrap();
        assert_eq!(load_settings(&file), UpdateSettings::default());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn beta_has_its_own_latest_json_next_to_stable() {
        let stable = "https://dl.example.test/harness/latest.json";
        assert_eq!(channel_endpoint(stable, "stable").unwrap(), stable);
        assert_eq!(channel_endpoint(stable, "beta").unwrap(), "https://dl.example.test/harness/beta/latest.json");
        assert_eq!(channel_endpoint("https://dl.example.test/latest.json", "beta").unwrap(), "https://dl.example.test/beta/latest.json");
        assert_eq!(channel_of(&UpdateSettings::default()), "stable");
        let beta = UpdateSettings { channel: Some("beta".into()), ..Default::default() };
        assert_eq!(effective_channel(&beta, crate::policy::Updates::Any), "beta");
        assert_eq!(effective_channel(&beta, crate::policy::Updates::Only("stable")), "stable");
        assert_eq!(channel_of(&UpdateSettings { channel: Some("beta".into()), ..Default::default() }), "beta");
        assert_eq!(channel_of(&UpdateSettings { channel: Some("nightly".into()), ..Default::default() }), "stable");
    }

    const GH_STABLE: &str = "https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/latest.json";

    #[test]
    fn beta_on_github_is_the_channel_beta_pre_release() {
        assert_eq!(channel_endpoint(GH_STABLE, "stable").unwrap(), GH_STABLE);
        assert_eq!(channel_endpoint(GH_STABLE, "beta").unwrap(), "https://github.com/thanhtranarch/t3lab_harness/releases/download/channel-beta/latest.json");
        // A fork or a renamed repository keeps its own owner and name.
        assert_eq!(channel_endpoint("https://github.com/acme/harness-fork/releases/latest/download/latest.json", "beta").unwrap(), "https://github.com/acme/harness-fork/releases/download/channel-beta/latest.json");
        // Other hosts keep beta/latest.json next to the stable file, also a GitHub-like path elsewhere.
        assert_eq!(channel_endpoint("https://dl.example.test/o/r/releases/latest/download/latest.json", "beta").unwrap(), "https://dl.example.test/o/r/releases/latest/download/beta/latest.json");
        assert_eq!(channel_endpoint("https://github.com/o/r/raw/main/latest.json", "beta").unwrap(), "https://github.com/o/r/raw/main/beta/latest.json");
    }

    #[test]
    fn github_links_must_be_releases_of_the_same_repository() {
        let ep = GH_STABLE;
        assert!(allowed_link(ep, "https://github.com/thanhtranarch/t3lab_harness/releases/download/v0.2.1/T3Lab-Harness-0.2.1-portable-win-x64.zip"));
        assert!(allowed_link(ep, "https://github.com/thanhtranarch/t3lab_harness/releases/tag/v0.2.1"));
        assert!(allowed_link(ep, "https://github.com/thanhtranarch/t3lab_harness/releases"));
        assert!(allowed_link(ep, "https://github.com/ThanhTranArch/T3Lab_Harness/releases/latest"), "GitHub names are not case-sensitive");
        // Another repository, another part of this repository, or a path that climbs out of releases/.
        assert!(!allowed_link(ep, "https://github.com/evil/t3lab_harness/releases/download/v0.2.1/x.zip"));
        assert!(!allowed_link(ep, "https://github.com/thanhtranarch/other/releases/download/v0.2.1/x.zip"));
        assert!(!allowed_link(ep, "https://github.com/thanhtranarch/t3lab_harness/archive/refs/heads/main.zip"));
        assert!(!allowed_link(ep, "https://github.com/thanhtranarch/t3lab_harness/releases/../../evil/releases/x.zip"));
        assert!(!allowed_link(ep, "https://github.com/thanhtranarch/t3lab_harness"));
        assert!(!allowed_link(ep, "http://github.com/thanhtranarch/t3lab_harness/releases/tag/v0.2.1"));
        assert!(!allowed_link(ep, "https://github.com:8443/thanhtranarch/t3lab_harness/releases/tag/v0.2.1"));
        assert!(!allowed_link(ep, "https://gist.github.com/thanhtranarch/t3lab_harness/releases/x"));
        // The asset redirects, on their release-asset paths only.
        assert!(allowed_link(ep, "https://objects.githubusercontent.com/github-production-release-asset-2e65be/123/abc?X-Amz-Signature=1"));
        assert!(allowed_link(ep, "https://release-assets.githubusercontent.com/github-production-release-asset/123/abc?sp=r"));
        assert!(!allowed_link(ep, "https://objects.githubusercontent.com/something-else/x"));
        assert!(!allowed_link(ep, "http://release-assets.githubusercontent.com/github-production-release-asset/123/abc"));
        assert!(!allowed_link(ep, "https://raw.githubusercontent.com/thanhtranarch/t3lab_harness/main/x"));
        // The redirect hosts are only trusted for a GitHub Releases update address.
        assert!(!allowed_link("https://dl.example.test/harness/latest.json", "https://objects.githubusercontent.com/github-production-release-asset-2e65be/123/abc"));
        assert!(!allowed_link("https://dl.example.test/harness/latest.json", "https://github.com/thanhtranarch/t3lab_harness/releases/tag/v0.2.1"));
    }

    #[test]
    fn switching_back_to_stable_never_downgrades() {
        // On 0.3.0-beta.2: stable 0.2.5 is older, so nothing is offered until stable 0.3.0.
        assert!(!offer("0.3.0-beta.2", "0.2.5"));
        assert!(!offer("0.3.0-beta.2", "0.3.0-beta.1"));
        assert!(offer("0.3.0-beta.2", "0.3.0"));
        assert!(offer("0.2.0", "0.3.0-beta.1"));
        assert!(!offer("0.2.0", "0.2.0"));
    }

    #[test]
    fn reads_the_extra_fields_of_latest_json() {
        let raw = json!({ "page": "https://dl.example.test/index.html", "portable": { "url": "https://dl.example.test/0.2.0/p.zip", "sha256": "ab" } });
        assert_eq!(str_at(&raw, &["portable", "url"]).as_deref(), Some("https://dl.example.test/0.2.0/p.zip"));
        assert_eq!(str_at(&raw, &["page"]).as_deref(), Some("https://dl.example.test/index.html"));
        assert_eq!(str_at(&raw, &["installer", "sha256"]), None);
    }

    #[test]
    fn each_platform_shows_the_sha256_of_its_own_file() {
        let raw = json!({
            "installer": { "url": "https://dl.example.test/0.2.0/s.exe", "sha256": "win" },
            "portable": { "url": "https://dl.example.test/0.2.0/p.zip", "sha256": "zip" },
            "downloads": [
                { "kind": "appimage", "url": "https://dl.example.test/0.2.0/a.AppImage", "sha256": "appimage" },
                { "kind": "macos-update", "url": "https://dl.example.test/0.2.0/m.app.tar.gz", "sha256": "mac" }
            ]
        });
        assert_eq!(download_sha256(&raw, "https://dl.example.test/0.2.0/s.exe", true).as_deref(), Some("win"));
        assert_eq!(download_sha256(&raw, "https://dl.example.test/0.2.0/a.AppImage", false).as_deref(), Some("appimage"));
        assert_eq!(download_sha256(&raw, "https://dl.example.test/0.2.0/m.app.tar.gz", false).as_deref(), Some("mac"));
        // Never the Windows installer's sum on another platform, also not for an older latest.json.
        assert_eq!(download_sha256(&raw, "https://dl.example.test/0.2.0/other", false), None);
        assert_eq!(download_sha256(&json!({ "installer": { "sha256": "win" } }), "x", false), None);
        assert_eq!(portable_field(&raw, "url", true).as_deref(), Some("https://dl.example.test/0.2.0/p.zip"));
        assert_eq!(portable_field(&raw, "url", false), None);
    }
}
