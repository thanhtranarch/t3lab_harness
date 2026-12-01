//! T3Lab Harness shell: starts the Core sidecar, tells the UI where it is,
//! keeps secrets in the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service) and checks for updates
//! only when the user asks (updates.rs). Logs and the DevTools switch: diagnostics.rs.
//! See docs/architecture.md sections 3.1 and 9.1.

mod core_process;
mod diagnostics;
mod secrets;
mod offline;
mod netcfg;
mod policy;
mod updates;
pub mod sandbox;

use core_process::{CoreEndpoint, CoreProcess};
use serde::Serialize;
use std::sync::{Condvar, Mutex};
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, WebviewWindowBuilder};

/// Where the Core start-up is. The window opens at once; the Core starts on a background thread,
/// so the main thread (which WebView2 needs to show the page) is never blocked by it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum CoreStatus {
    Starting,
    Ready { endpoint: CoreEndpoint },
    Failed { error: String },
}

pub(crate) struct AppState {
    core: Mutex<Option<CoreProcess>>,
    status: Mutex<CoreStatus>,
    changed: Condvar,
}

/// How long `core_endpoint` waits for a start in progress (the start itself gives up after 60 s).
const ENDPOINT_WAIT: Duration = Duration::from_secs(90);

fn set_status(handle: &AppHandle, status: CoreStatus) {
    let state = handle.state::<AppState>();
    if let Ok(mut s) = state.status.lock() {
        *s = status;
    }
    state.changed.notify_all();
}

/// Starts the Core on a background thread and records the result in `AppState`.
fn start_core_in_background(handle: AppHandle) {
    set_status(&handle, CoreStatus::Starting);
    std::thread::spawn(move || match CoreProcess::start(&handle) {
        Ok(core) => {
            diagnostics::info(&format!("Core listening on 127.0.0.1:{}", core.endpoint.port));
            let endpoint = core.endpoint.clone();
            if let Ok(mut c) = handle.state::<AppState>().core.lock() {
                *c = Some(core);
            }
            set_status(&handle, CoreStatus::Ready { endpoint });
        }
        Err(error) => {
            diagnostics::error(&format!("Core start failed: {error}"));
            set_status(&handle, CoreStatus::Failed { error });
        }
    });
}

/// Waits while the Core is starting, up to `limit`.
fn wait_for_core(handle: &AppHandle, limit: Duration) -> CoreStatus {
    let state = handle.state::<AppState>();
    let Ok(guard) = state.status.lock() else { return CoreStatus::Failed { error: "Core state is poisoned".into() } };
    let status = match state.changed.wait_timeout_while(guard, limit, |s| *s == CoreStatus::Starting) {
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
        CoreStatus::Starting => Err(format!("The Core is still starting after {} seconds.", ENDPOINT_WAIT.as_secs())),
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
pub(crate) fn stop_core(handle: &tauri::AppHandle) {
    let core = handle.state::<AppState>().core.lock().ok().and_then(|mut c| c.take());
    if let Some(mut core) = core {
        core.stop();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    diagnostics::install_panic_hook();
    let app = tauri::Builder::default()
        .manage(AppState { core: Mutex::new(None), status: Mutex::new(CoreStatus::Starting), changed: Condvar::new() })
        .manage(updates::UpdateState::default())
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

            // The window is built here, not from the config, so DevTools can follow the setting.
            let env = diagnostics::devtools_env(std::env::var("T3_DEVTOOLS").ok().as_deref());
            let devtools = diagnostics::devtools_allowed(env, &diagnostics::load_settings(&handle));
            app.manage(diagnostics::DevtoolsState(devtools));
            let config = app.config().app.windows.iter().find(|w| w.label == "main").cloned().ok_or("tauri.conf.json has no \"main\" window")?;
            // Windows: no system title bar. The app's own 44 px title bar (DESIGN.md "Layout") is the
            // drag area and has the minimise / maximise / close buttons, so the logo and name show once
            // and the bar has the app's colours. Resizing and the window shadow stay (Tauri keeps both
            // for an undecorated window on Windows). macOS and Linux keep their system title bar.
            let window = WebviewWindowBuilder::from_config(&handle, &config)?
                .devtools(devtools)
                .decorations(!cfg!(target_os = "windows"))
                .build()?;
            diagnostics::info(&format!("window created; DevTools {}", if devtools { "allowed" } else { "off" }));
            if env {
                window.open_devtools();
            }

            // Never on the main thread: WebView2 cannot show the page while it is blocked.
            start_core_in_background(handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            core_endpoint,
            core_status,
            core_restart,
            secret_set,
            secret_exists,
            secret_delete,
            diagnostics::diag_info,
            diagnostics::diag_set_devtools,
            diagnostics::diag_open_devtools,
            diagnostics::diag_open_logs,
            diagnostics::ui_log,
            updates::update_info,
            updates::update_set_daily,
            updates::update_set_channel,
            updates::update_offline_inspect,
            updates::update_offline_install,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            updates::update_open_link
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

    #[test]
    fn the_ui_is_embedded_from_the_vite_build() {
        assert_eq!(config()["build"]["frontendDist"], "../dist");
    }
}
