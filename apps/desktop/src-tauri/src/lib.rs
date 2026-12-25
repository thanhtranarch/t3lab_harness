//! T3Lab Harness shell: starts the Core sidecar, tells the UI where it is,
//! keeps secrets in the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service) and checks for updates
//! only when the user asks (updates.rs). Logs and the DevTools switch: diagnostics.rs.
//! See docs/architecture.md sections 3.1 and 9.1.
//!
//! The Core owns everything that runs; the window only shows it. Closing the window while runs
//! are going hides it to the tray (setting `keepRunning`, in `ui-shell.json`), and "Quit" in the
//! tray menu stops the Core with its agents and MCP servers. A Core that exits on its own after it
//! was ready is restarted (1 s, 3 s, 10 s; at most 3 times in 5 minutes) with the same UI token.

mod links;
mod mini;
mod core_process;
mod diagnostics;
mod secrets;
mod offline;
mod netcfg;
mod hwprobe;
mod policy;
mod updates;
mod webshell;
mod update_status;
mod setup_check;
pub mod sandbox;

use core_process::{CoreEndpoint, CoreProcess, Reuse};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewWindowBuilder, WindowEvent};

/// Where the Core start-up is. The window opens at once; the Core starts on a background thread,
/// so the main thread (which WebView2 needs to show the page) is never blocked by it.
/// Sent to the UI as the `core-status` event whenever it changes.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum CoreStatus {
    Starting,
    Ready { endpoint: CoreEndpoint },
    /// The Core exited on its own after it was ready; a new one starts after a short wait.
    Restarting { attempt: u32, reason: String },
    Failed { error: String },
}

pub(crate) struct AppState {
    core: Mutex<Option<CoreProcess>>,
    status: Mutex<CoreStatus>,
    changed: Condvar,
    /// Bumped by every start and every stop. The exit of an older Core, or a restart planned for
    /// it, is ignored once the number moved on: only a Core that stopped on its own is restarted.
    generation: Mutex<u64>,
    /// When the Core was restarted after it stopped on its own.
    restarts: Mutex<Vec<Instant>>,
}

/// How long `core_endpoint` waits for a start in progress (the start itself gives up after 60 s).
const ENDPOINT_WAIT: Duration = Duration::from_secs(90);
/// Waits before the 1st, 2nd and 3rd restart of a Core that stopped on its own.
const RESTART_DELAYS: [Duration; 3] = [Duration::from_secs(1), Duration::from_secs(3), Duration::from_secs(10)];
/// Restarts count within this window; past `RESTART_DELAYS.len()` of them the Core stays stopped.
const RESTART_WINDOW: Duration = Duration::from_secs(5 * 60);

fn set_status(handle: &AppHandle, status: CoreStatus) {
    let state = handle.state::<AppState>();
    if let Ok(mut s) = state.status.lock() {
        *s = status.clone();
    }
    state.changed.notify_all();
    let _ = handle.emit("core-status", &status);
}

/// The wait before the next restart and its number (1-based), or None when the Core restarted
/// too often lately. Records the restart in `history` (instants of earlier restarts).
pub fn restart_delay(history: &mut Vec<Instant>, now: Instant) -> Option<(u32, Duration)> {
    history.retain(|t| now.saturating_duration_since(*t) < RESTART_WINDOW);
    let delay = *RESTART_DELAYS.get(history.len())?;
    history.push(now);
    Some((history.len() as u32, delay))
}

/// A new generation: what an older start, stop or exit does from now on is ignored.
fn next_generation(handle: &AppHandle) -> u64 {
    let state = handle.state::<AppState>();
    let mut g = state.generation.lock().unwrap_or_else(|e| e.into_inner());
    *g += 1;
    *g
}

fn generation(handle: &AppHandle) -> u64 {
    *handle.state::<AppState>().generation.lock().unwrap_or_else(|e| e.into_inner())
}

/// Starts the Core on a background thread and records the result in `AppState`.
fn start_core_in_background(handle: AppHandle) {
    set_status(&handle, CoreStatus::Starting);
    launch(handle, Reuse::default(), None);
}

/// Starts a Core. `restart`: the restart number when this replaces a Core that stopped on its own.
fn launch(handle: AppHandle, reuse: Reuse, restart: Option<u32>) {
    let gen = next_generation(&handle);
    std::thread::spawn(move || {
        let on_exit = {
            let handle = handle.clone();
            Box::new(move || core_exited(handle, gen))
        };
        match CoreProcess::start(&handle, &reuse, on_exit) {
            Ok(mut core) => {
                let state = handle.state::<AppState>();
                let g = state.generation.lock().unwrap_or_else(|e| e.into_inner());
                if *g != gen {
                    // Stopped (Quit, Try again) while it was starting.
                    drop(g);
                    core.stop();
                    return;
                }
                diagnostics::info(&format!("Core listening on 127.0.0.1:{}", core.endpoint.port));
                let endpoint = core.endpoint.clone();
                if let Ok(mut c) = state.core.lock() {
                    *c = Some(core);
                }
                drop(g);
                set_status(&handle, CoreStatus::Ready { endpoint });
            }
            Err(error) => {
                if generation(&handle) != gen {
                    return;
                }
                diagnostics::error(&format!("Core start failed: {error}"));
                match restart {
                    // The port may be taken now: the next try takes any free port.
                    Some(_) => schedule_restart(handle, Reuse { port: None, ..reuse }, error),
                    None => set_status(&handle, CoreStatus::Failed { error }),
                }
            }
        }
    });
}

/// The Core exited after READY. Unless that was asked for (`stop_core`, a newer Core), the
/// processes it left are ended and a new Core starts with the same token and port.
fn core_exited(handle: AppHandle, gen: u64) {
    let state = handle.state::<AppState>();
    {
        let mut g = state.generation.lock().unwrap_or_else(|e| e.into_inner());
        if *g != gen {
            return;
        }
        *g += 1;
    }
    let dead = state.core.lock().ok().and_then(|mut c| c.take());
    // None: it exited right after READY, before `launch` recorded it (`launch` then stops it).
    let (code, reuse) = match dead {
        Some(mut dead) => (dead.reap(), Reuse { token: Some(dead.endpoint.token.clone()), port: Some(dead.endpoint.port) }),
        None => ("right after it started".to_string(), Reuse::default()),
    };
    diagnostics::error(&format!("the Core stopped on its own ({code})"));
    schedule_restart(handle, reuse, format!("The Core stopped ({code})."));
}

fn schedule_restart(handle: AppHandle, reuse: Reuse, reason: String) {
    let planned = {
        let state = handle.state::<AppState>();
        let mut history = state.restarts.lock().unwrap_or_else(|e| e.into_inner());
        restart_delay(&mut history, Instant::now())
    };
    let Some((attempt, delay)) = planned else {
        let error = format!("{reason} It stopped {} times in {} minutes, so it is not started again. Use Try again, or restart the app.", RESTART_DELAYS.len(), RESTART_WINDOW.as_secs() / 60);
        diagnostics::error(&error);
        set_status(&handle, CoreStatus::Failed { error });
        return;
    };
    diagnostics::info(&format!("restarting the Core in {} s (restart {attempt})", delay.as_secs()));
    set_status(&handle, CoreStatus::Restarting { attempt, reason });
    let gen = generation(&handle);
    std::thread::spawn(move || {
        std::thread::sleep(delay);
        // Quit or Try again in the meantime.
        if generation(&handle) == gen {
            launch(handle, reuse, Some(attempt));
        }
    });
}

/// Waits while the Core is starting or restarting, up to `limit`.
fn wait_for_core(handle: &AppHandle, limit: Duration) -> CoreStatus {
    let state = handle.state::<AppState>();
    let Ok(guard) = state.status.lock() else { return CoreStatus::Failed { error: "Core state is poisoned".into() } };
    let busy = |s: &mut CoreStatus| matches!(s, CoreStatus::Starting | CoreStatus::Restarting { .. });
    let status = match state.changed.wait_timeout_while(guard, limit, busy) {
        Ok((s, _)) => s.clone(),
        Err(_) => CoreStatus::Failed { error: "Core state is poisoned".into() },
    };
    status
}

/// Where the UI connects. The token is new on every start. Waits while the Core is starting
/// (async, so it never holds the main thread).
#[tauri::command]
async fn core_endpoint(app: AppHandle) -> Result<CoreEndpoint, String> {
    let status = tauri::async_runtime::spawn_blocking(move || wait_for_core(&app, ENDPOINT_WAIT)).await.map_err(|e| e.to_string())?;
    match status {
        CoreStatus::Ready { endpoint } => Ok(endpoint),
        CoreStatus::Failed { error } => Err(error),
        CoreStatus::Starting | CoreStatus::Restarting { .. } => Err(format!("The Core is still starting after {} seconds.", ENDPOINT_WAIT.as_secs())),
    }
}

/// The start-up state without waiting, for the error screen.
#[tauri::command]
fn core_status(app: AppHandle) -> CoreStatus {
    app.state::<AppState>().status.lock().map(|s| s.clone()).unwrap_or(CoreStatus::Failed { error: "Core state is poisoned".into() })
}

/// "Try again" on the error screen: stops a Core that may still run, then starts a new one.
#[tauri::command]
fn core_restart(app: AppHandle) {
    diagnostics::info("Core restart requested by the UI");
    stop_core(&app);
    if let Ok(mut r) = app.state::<AppState>().restarts.lock() {
        r.clear();
    }
    start_core_in_background(app);
}

#[tauri::command]
fn secret_set(name: String, value: String) -> Result<(), String> {
    secrets::set_from_ui(&name, &value)
}

#[tauri::command]
fn secret_exists(name: String) -> Result<bool, String> {
    secrets::exists(&name)
}

#[tauri::command]
fn secret_delete(name: String) -> Result<(), String> {
    secrets::delete(&name)
}

/// Stops the Core cleanly (its agents and MCP servers with it). Used on exit and before an update installs.
/// Not restarted: the generation moves on, so its exit is not taken for a crash.
pub(crate) fn stop_core(handle: &tauri::AppHandle) {
    next_generation(handle);
    let core = handle.state::<AppState>().core.lock().ok().and_then(|mut c| c.take());
    if let Some(mut core) = core {
        core.stop();
    }
}

/// What closing the main window does (`keepRunning` in `<data>/ui-shell.json`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KeepRunning {
    /// Hide to the tray while something runs; quit when nothing does.
    #[default]
    WhileBusy,
    /// Always hide to the tray; "Quit" in the tray menu quits.
    Always,
    /// Closing the window quits, runs and all.
    Never,
}

#[derive(Default, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct UiShellSettings {
    keep_running: KeepRunning,
    /// Where the UI opens (roadmap/ws-web-shell.md): the web shell (default) or this app's window.
    ui: webshell::UiMode,
}

const UI_SHELL_FILE: &str = "ui-shell.json";

fn ui_shell_path(app: &AppHandle) -> Option<PathBuf> {
    core_process::data_dir(app).map(|d| d.join(UI_SHELL_FILE))
}

/// The setting from the file's text; a missing or broken file is the default.
pub fn keep_running_from_text(text: Option<&str>) -> KeepRunning {
    ui_shell_from_text(text).keep_running
}

fn ui_shell_from_text(text: Option<&str>) -> UiShellSettings {
    text.and_then(|t| serde_json::from_str::<UiShellSettings>(t.trim_start_matches('\u{feff}')).ok()).unwrap_or_default()
}

fn load_ui_shell(app: &AppHandle) -> UiShellSettings {
    ui_shell_from_text(ui_shell_path(app).and_then(|p| std::fs::read_to_string(p).ok()).as_deref())
}

fn load_keep_running(app: &AppHandle) -> KeepRunning {
    load_ui_shell(app).keep_running
}

/// Where the UI opens: the web shell or the window (`ui` in ui-shell.json).
pub(crate) fn ui_mode(app: &AppHandle) -> webshell::UiMode {
    load_ui_shell(app).ui
}

fn save_ui_shell(app: &AppHandle, settings: &UiShellSettings) -> Result<(), String> {
    let path = ui_shell_path(app).ok_or("no data folder")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn shell_get_keep_running(app: AppHandle) -> KeepRunning {
    load_keep_running(&app)
}

#[tauri::command]
fn shell_set_keep_running(app: AppHandle, value: KeepRunning) -> Result<(), String> {
    // Keeps the other settings (`ui`) as they are.
    save_ui_shell(&app, &UiShellSettings { keep_running: value, ..load_ui_shell(&app) })?;
    diagnostics::info(&format!("keepRunning set to {value:?}"));
    Ok(())
}

/// Where the UI opens, for Settings → Diagnostics in the window.
#[tauri::command]
fn shell_get_ui_mode(app: AppHandle) -> webshell::UiMode {
    ui_mode(&app)
}

/// Web: the app opens the web shell and starts at login without a window. Window: the old way.
#[tauri::command]
fn shell_set_ui_mode(app: AppHandle, value: webshell::UiMode) -> Result<(), String> {
    save_ui_shell(&app, &UiShellSettings { ui: value, ..load_ui_shell(&app) })?;
    webshell::set_login_start(value == webshell::UiMode::Web);
    diagnostics::info(&format!("ui mode set to {value:?}"));
    Ok(())
}

/// Opens the web shell in the browser with the pairing link, once the Core is ready. Without a
/// ready Core (or one too old to pair) the window opens instead, so the user always gets an app.
pub(crate) fn open_web_shell(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let status = wait_for_core(&app, ENDPOINT_WAIT);
        let link = match &status {
            CoreStatus::Ready { endpoint } => endpoint.web.as_ref().map(|w| webshell::pair_link(endpoint.port, w)),
            _ => None,
        };
        match link {
            Some(link) => match webshell::open_in_browser(&link) {
                Ok(()) => diagnostics::info("opened the web shell"),
                Err(e) => {
                    diagnostics::warn(&format!("could not open the web shell: {e}"));
                    show_main_window(&app);
                }
            },
            None => {
                diagnostics::warn("no Core to pair the web shell with: opening the window");
                show_main_window(&app);
            }
        }
    });
}

/// "Open T3Lab Harness": the web shell or the window, as set.
pub(crate) fn open_app(app: &AppHandle) {
    match ui_mode(app) {
        webshell::UiMode::Web => open_web_shell(app),
        webshell::UiMode::Window => show_main_window(app),
    }
}

/// Whether closing the window leaves the app running in the tray. `busy`: whether runs are going;
/// None when the Core does not say (before `activeRuns` is in /health), which counts as busy.
pub fn keep_running_on_close(setting: KeepRunning, busy: Option<bool>) -> bool {
    match setting {
        KeepRunning::Always => true,
        KeepRunning::Never => false,
        KeepRunning::WhileBusy => busy.unwrap_or(true),
    }
}

/// Runs going in the Core, from the body of `/health?runs=1`: `activeRuns` as a count or a list.
/// None when the field is not there.
pub fn active_runs_from_health(body: &str) -> Option<usize> {
    count_field(&health_json(body)?, "activeRuns")
}

/// Enabled schedules, from `schedules` in the body of `/health?runs=1` (roadmap/j-scheduled-checks.md
/// J.3.8). 0 when the field is not there (a Core before schedules, or one without them).
pub fn enabled_schedules_from_health(body: &str) -> usize {
    health_json(body).and_then(|v| count_field(&v, "schedules")).unwrap_or(0)
}

/// Busy for "keep running while busy": a run is going, or a schedule is enabled (its timer lives in
/// the Core, so closing the window hides to the tray). None when the Core does not report its runs.
pub fn busy_from_health(body: &str) -> Option<bool> {
    let runs = active_runs_from_health(body)?;
    Some(runs > 0 || enabled_schedules_from_health(body) > 0)
}

/// The JSON object in a /health body (a chunked body has size lines around it).
fn health_json(body: &str) -> Option<serde_json::Value> {
    let json = match (body.find('{'), body.rfind('}')) {
        (Some(a), Some(b)) if b > a => &body[a..=b],
        _ => return None,
    };
    serde_json::from_str(json).ok()
}

/// A field given as a count or a list.
fn count_field(v: &serde_json::Value, key: &str) -> Option<usize> {
    match v.get(key)? {
        serde_json::Value::Number(n) => n.as_u64().map(|n| n as usize),
        serde_json::Value::Array(a) => Some(a.len()),
        _ => None,
    }
}

/// GET on the Core's loopback port; the response body.
fn local_get(port: u16, path: &str, timeout: Duration) -> std::io::Result<String> {
    let mut s = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), timeout)?;
    s.set_read_timeout(Some(timeout))?;
    s.set_write_timeout(Some(timeout))?;
    write!(s, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")?;
    let mut text = String::new();
    s.read_to_string(&mut text)?;
    Ok(text.split_once("\r\n\r\n").map(|(_, body)| body.to_string()).unwrap_or_default())
}

/// Whether runs are going or a schedule is enabled: Some(false) when no Core is ready (nothing can
/// run), None when the Core does not say.
fn core_busy(app: &AppHandle) -> Option<bool> {
    let status = app.state::<AppState>().status.lock().map(|s| s.clone()).ok()?;
    let CoreStatus::Ready { endpoint } = status else { return Some(false) };
    match local_get(endpoint.port, "/health?runs=1", Duration::from_secs(2)) {
        Ok(body) => busy_from_health(&body),
        Err(_) => Some(false),
    }
}

/// The main window, built on first use: in web mode the app starts without one (roadmap/ws-web-shell.md).
fn main_window(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(w) = app.get_webview_window("main") {
        return Ok(w);
    }
    let devtools = app.try_state::<diagnostics::DevtoolsState>().map(|d| d.0).unwrap_or(false);
    let config = app.config().app.windows.iter().find(|w| w.label == "main").cloned().ok_or(tauri::Error::WindowNotFound)?;
    // Windows: no system title bar. The app's own 44 px title bar (DESIGN.md "Layout") is the
    // drag area and has the minimise / maximise / close buttons, so the logo and name show once
    // and the bar has the app's colours. Resizing and the window shadow stay (Tauri keeps both
    // for an undecorated window on Windows). macOS and Linux keep their system title bar.
    let window = WebviewWindowBuilder::from_config(app, &config)?
        .devtools(devtools)
        .decorations(!cfg!(target_os = "windows"))
        .build()?;
    diagnostics::info(&format!("window created; DevTools {}", if devtools { "allowed" } else { "off" }));
    Ok(window)
}

pub(crate) fn show_main_window(app: &AppHandle) {
    match main_window(app) {
        Ok(w) => {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
        Err(e) => diagnostics::error(&format!("could not open the window: {e}")),
    }
}

/// "Quit" in the tray: the app exits, and on exit the Core stops with its agents and MCP servers.
fn quit_app(app: &AppHandle) {
    diagnostics::info("quit from the tray");
    app.exit(0);
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open T3Lab Harness", true, None::<&str>)?;
    // The app's own window: for offline work, or when the browser is not an option.
    let window = MenuItem::with_id(app, "window", "Open in a window (offline)", true, None::<&str>)?;
    let check = MenuItem::with_id(app, "check", "Check set-up", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit T3Lab Harness", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &window, &check, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("T3Lab Harness")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => open_app(app),
            "window" => show_main_window(app),
            "check" => setup_check::ask(app),
            "quit" => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                open_app(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Closing the main window: quit, or hide to the tray while runs go on in the Core.
fn on_main_close(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let app = window.app_handle().clone();
    // Web mode: the window is the offline extra; closing it never quits (the tray has Quit).
    if ui_mode(&app) == webshell::UiMode::Web {
        api.prevent_close();
        let _ = window.hide();
        return;
    }
    let setting = load_keep_running(&app);
    if setting == KeepRunning::Never {
        // Quit: mini chat windows (mini.rs) would otherwise keep the app open without its main window.
        if mini::any_open(&app) {
            api.prevent_close();
            app.exit(0);
        }
        return;
    }
    api.prevent_close();
    let _ = window.hide();
    if setting == KeepRunning::Always {
        diagnostics::info("window closed: still running in the tray");
        return;
    }
    // Asking the Core takes a moment: not on the main thread.
    std::thread::spawn(move || {
        if keep_running_on_close(setting, core_busy(&app)) {
            diagnostics::info("window closed while runs are going: still running in the tray");
        } else {
            diagnostics::info("window closed with nothing running: quitting");
            app.exit(0);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    diagnostics::install_panic_hook();
    let app = tauri::Builder::default()
        // First: a second start (a click on a t3lab:// link) hands its arguments to this app and exits.
        // The link only fills a draft (links.rs); the window comes to the front.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            diagnostics::info("a second start was forwarded to the running app");
            match links::link_from_args(&args) {
                Some(link) if webshell::is_web_link(&link) => open_web_shell(app),
                Some(link) if webshell::is_check_link(&link) => setup_check::ask(app),
                Some(link) => links::deliver(app, link),
                None if webshell::started_in_background(&args) => {}
                None => open_app(app),
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .manage(AppState { core: Mutex::new(None), status: Mutex::new(CoreStatus::Starting), changed: Condvar::new(), generation: Mutex::new(0), restarts: Mutex::new(Vec::new()) })
        .manage(updates::UpdateState::default())
        .manage(links::PendingLink::default())
        .manage(setup_check::Asked::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Folder and file pickers for "Browse…"; the capability allows only `open` (no save, message or ask).
        .plugin(tauri_plugin_dialog::init())
        .on_page_load(|webview, payload| {
            let what = match payload.event() {
                PageLoadEvent::Started => "started",
                PageLoadEvent::Finished => "finished",
            };
            diagnostics::info(&format!("page load {what} in '{}': {}", webview.label(), payload.url()));
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    on_main_close(window, api);
                } else if mini::is_mini(window.label()) {
                    mini::on_close_requested(window, api);
                }
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            if let Some(root) = diagnostics::harness_root(&handle) {
                diagnostics::init(root.join("logs"));
            }
            diagnostics::info(&format!(
                "T3Lab Harness {} starting ({}, {})",
                handle.package_info().version,
                if cfg!(debug_assertions) { "debug" } else { "release" },
                std::env::consts::OS
            ));
            core_process::migrate_old_data_dir(&handle);

            // Prompt links (F04). Started by a link: Windows and Linux pass it as an argument, macOS
            // as an open-URL event. A development build registers the scheme itself; installers do
            // it from tauri.conf.json (plugins.deep-link).
            let args = std::env::args().collect::<Vec<_>>();
            let start_link = links::link_from_args(&args);
            // `t3lab://check` is not a prompt: the window opens with "Check set-up".
            let start_check = start_link.as_ref().is_some_and(|l| webshell::is_check_link(l));
            if start_check {
                setup_check::mark_asked(&handle);
            }
            if let Some(link) = start_link.clone().filter(|l| !webshell::is_web_link(l) && !start_check) {
                if let Ok(mut slot) = app.state::<links::PendingLink>().0.lock() {
                    *slot = Some(link);
                }
            }
            #[cfg(target_os = "macos")]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let h = handle.clone();
                app.deep_link().on_open_url(move |event| {
                    match event.urls().iter().find_map(|u| links::accept(u.as_str())) {
                        Some(link) if webshell::is_check_link(&link) => setup_check::ask(&h),
                        Some(link) => links::deliver(&h, link),
                        None => {}
                    }
                });
            }
            #[cfg(all(debug_assertions, any(target_os = "linux", windows)))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(e) = app.deep_link().register_all() {
                    diagnostics::warn(&format!("could not register the t3lab:// scheme: {e}"));
                }
            }

            // The window is built here, not from the config, so DevTools can follow the setting.
            let env = diagnostics::devtools_env(std::env::var("T3_DEVTOOLS").ok().as_deref());
            let devtools = diagnostics::devtools_allowed(env, &diagnostics::load_settings(&handle));
            app.manage(diagnostics::DevtoolsState(devtools));
            // Web mode (roadmap/ws-web-shell.md): no window; the web shell opens in the browser (not at a
            // login start), and the app starts at login. Window mode, or a prompt link: the window.
            let mode = ui_mode(&handle);
            let background = webshell::started_in_background(&args);
            let wants_window = mode == webshell::UiMode::Window || start_link.as_ref().is_some_and(|l| !webshell::is_web_link(l));
            if mode == webshell::UiMode::Web {
                webshell::set_login_start(true);
                // On a Mac the Core host lives in the menu bar only, with no Dock icon (the web app has its own).
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            if wants_window && !background {
                let window = main_window(&handle)?;
                if env {
                    window.open_devtools();
                }
            } else if !background {
                open_web_shell(&handle);
            }

            // The tray keeps the app (and the Core's runs) going after the window closes.
            if let Err(e) = build_tray(app) {
                diagnostics::warn(&format!("no tray icon: {e}"));
            }

            // Update automatically (QV3): 30 s after start, then once a day; it never installs by itself.
            updates::start_schedule(handle.clone());
            // Never on the main thread: WebView2 cannot show the page while it is blocked.
            start_core_in_background(handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            core_endpoint,
            core_status,
            core_restart,
            links::link_take_pending,
            mini::mini_open,
            mini::mini_expand,
            secret_set,
            secret_exists,
            secret_delete,
            shell_get_keep_running,
            shell_set_keep_running,
            shell_get_ui_mode,
            shell_set_ui_mode,
            diagnostics::diag_info,
            diagnostics::diag_set_devtools,
            diagnostics::diag_open_devtools,
            diagnostics::diag_open_logs,
            diagnostics::shell_open_folder,
            diagnostics::ui_log,
            updates::update_info,
            updates::update_status,
            updates::update_set_auto,
            updates::update_set_channel,
            updates::update_offline_inspect,
            updates::update_offline_install,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            updates::update_open_link,
            hwprobe::hw_probe,
            hwprobe::hw_watch_start,
            hwprobe::hw_watch_stop,
            setup_check::setup_check,
            setup_check::setup_fix,
            setup_check::setup_take_asked
        ])
        .build(tauri::generate_context!());

    let app = match app {
        Ok(app) => app,
        Err(e) => {
            diagnostics::error(&format!("the app could not start: {e}"));
            std::process::exit(1);
        }
    };

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            diagnostics::info("exit");
            stop_core(handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
    }

    #[test]
    fn the_main_window_is_built_in_code() {
        let c = config();
        let w = &c["app"]["windows"][0];
        assert_eq!(w["label"], "main");
        assert_eq!(w["create"], false, "setup() builds the window so DevTools follow the setting");
    }

    /// The UI page (http://tauri.localhost) talks to the Core on ws://127.0.0.1. Chromium's Local
    /// Network Access checks block that (net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS) and
    /// WebView2 has no permission the Shell could grant, so the check is turned off for this webview.
    #[test]
    fn webview2_allows_the_loopback_core() {
        let c = config();
        let args = c["app"]["windows"][0]["additionalBrowserArgs"].as_str().unwrap();
        let disabled = args.split_whitespace().find_map(|a| a.strip_prefix("--disable-features=")).unwrap();
        for f in ["LocalNetworkAccessChecks", "msWebOOUI", "msPdfOOUI", "msSmartScreenProtection"] {
            assert!(disabled.split(',').any(|x| x == f), "{f} missing from {args}");
        }
    }

    #[test]
    fn csp_lets_the_ui_reach_the_core_and_run_wasm() {
        let c = config();
        let csp = c["app"]["security"]["csp"].as_str().unwrap();
        let directive = |name: &str| csp.split(';').map(str::trim).find(|d| d.split_whitespace().next() == Some(name)).unwrap_or_else(|| panic!("no {name} in {csp}")).to_string();
        let connect = directive("connect-src");
        for s in ["ipc:", "http://ipc.localhost", "ws://127.0.0.1:*", "http://127.0.0.1:*"] {
            assert!(connect.split_whitespace().any(|x| x == s), "{s} missing from {connect}");
        }
        // web-ifc (the IFC viewer) compiles WebAssembly.
        assert!(directive("script-src").contains("'wasm-unsafe-eval'"));
    }

    /// "Browse…" opens the native folder picker: the dialog plugin, with only its open command allowed.
    #[test]
    fn the_ui_may_open_the_folder_picker_and_nothing_else_of_the_dialog_plugin() {
        let caps: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let perms: Vec<&str> = caps["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        assert!(perms.contains(&"dialog:allow-open"), "{perms:?}");
        assert!(!perms.iter().any(|p| *p == "dialog:default" || *p == "dialog:allow-save"), "{perms:?}");
    }

    /// Prompt links (F04): the installers register `t3lab://`, and the UI may not call the deep-link
    /// plugin (the shell hands links over through its own command and event).
    #[test]
    fn the_installers_register_the_t3lab_scheme_and_the_ui_gets_no_deep_link_permission() {
        assert_eq!(config()["plugins"]["deep-link"]["desktop"]["schemes"], serde_json::json!(["t3lab"]));
        let caps: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let perms: Vec<&str> = caps["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        assert!(!perms.iter().any(|p| p.starts_with("deep-link")), "{perms:?}");
    }

    #[test]
    fn the_ui_is_embedded_from_the_vite_build() {
        assert_eq!(config()["build"]["frontendDist"], "../dist");
    }

    #[test]
    fn a_core_that_stops_on_its_own_restarts_after_1_3_and_10_seconds_then_stays_stopped() {
        let t0 = Instant::now();
        let mut h = Vec::new();
        assert_eq!(restart_delay(&mut h, t0), Some((1, Duration::from_secs(1))));
        assert_eq!(restart_delay(&mut h, t0 + Duration::from_secs(20)), Some((2, Duration::from_secs(3))));
        assert_eq!(restart_delay(&mut h, t0 + Duration::from_secs(60)), Some((3, Duration::from_secs(10))));
        assert_eq!(restart_delay(&mut h, t0 + Duration::from_secs(120)), None);
        // Restarts older than 5 minutes no longer count: at 5:30 only the one at 1:00 does.
        assert_eq!(restart_delay(&mut h, t0 + Duration::from_secs(5 * 60 + 30)), Some((2, Duration::from_secs(3))));
        let mut h = Vec::new();
        restart_delay(&mut h, t0);
        assert_eq!(restart_delay(&mut h, t0 + Duration::from_secs(11 * 60)), Some((1, Duration::from_secs(1))));
    }

    #[test]
    fn closing_the_window_keeps_the_app_while_runs_go_by_default() {
        assert_eq!(keep_running_from_text(None), KeepRunning::WhileBusy);
        assert_eq!(keep_running_from_text(Some("not json")), KeepRunning::WhileBusy);
        assert_eq!(keep_running_from_text(Some(r#"{"keepRunning":"always"}"#)), KeepRunning::Always);
        assert_eq!(keep_running_from_text(Some("\u{feff}{\"keepRunning\":\"never\"}")), KeepRunning::Never);
        assert_eq!(keep_running_from_text(Some(r#"{"keepRunning":"sometimes"}"#)), KeepRunning::WhileBusy);
        assert_eq!(serde_json::to_string(&KeepRunning::WhileBusy).unwrap(), "\"whileBusy\"");

        assert!(keep_running_on_close(KeepRunning::WhileBusy, Some(true)));
        assert!(!keep_running_on_close(KeepRunning::WhileBusy, Some(false)));
        // A Core that does not report its runs yet: as if something runs.
        assert!(keep_running_on_close(KeepRunning::WhileBusy, None));
        assert!(keep_running_on_close(KeepRunning::Always, Some(false)));
        assert!(!keep_running_on_close(KeepRunning::Never, Some(true)));
    }

    #[test]
    fn reads_the_active_runs_from_health() {
        assert_eq!(active_runs_from_health(r#"{"ok":true,"version":"0.2.0"}"#), None);
        assert_eq!(active_runs_from_health(r#"{"ok":true,"activeRuns":2}"#), Some(2));
        assert_eq!(active_runs_from_health(r#"{"ok":true,"activeRuns":[{"runId":"a"}]}"#), Some(1));
        assert_eq!(active_runs_from_health("2b\r\n{\"ok\":true,\"activeRuns\":0}\r\n0\r\n\r\n"), Some(0));
        assert_eq!(active_runs_from_health(""), None);
    }

    #[test]
    fn an_enabled_schedule_keeps_the_app_in_the_tray() {
        assert_eq!(enabled_schedules_from_health(r#"{"ok":true,"activeRuns":0}"#), 0);
        assert_eq!(enabled_schedules_from_health(r#"{"ok":true,"activeRuns":0,"schedules":2}"#), 2);
        assert_eq!(busy_from_health(r#"{"ok":true,"activeRuns":0,"schedules":1}"#), Some(true));
        assert_eq!(busy_from_health(r#"{"ok":true,"activeRuns":0,"schedules":0}"#), Some(false));
        assert_eq!(busy_from_health(r#"{"ok":true,"activeRuns":1,"schedules":0}"#), Some(true));
        // An older Core without the field: runs alone decide.
        assert_eq!(busy_from_health(r#"{"ok":true,"activeRuns":0}"#), Some(false));
        // No activeRuns: the Core does not say, which counts as busy (keep_running_on_close).
        assert_eq!(busy_from_health(r#"{"ok":true,"schedules":3}"#), None);
        assert_eq!(busy_from_health("2b\r\n{\"ok\":true,\"activeRuns\":0,\"schedules\":1}\r\n0\r\n\r\n"), Some(true));
    }

    #[test]
    fn the_core_status_names_the_restart_for_the_ui() {
        let s = serde_json::to_value(CoreStatus::Restarting { attempt: 2, reason: "The Core stopped.".into() }).unwrap();
        assert_eq!(s, serde_json::json!({ "state": "restarting", "attempt": 2, "reason": "The Core stopped." }));
    }
}
