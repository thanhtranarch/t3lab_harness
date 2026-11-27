//! T3Lab Harness shell: starts the Core sidecar, tells the UI where it is,
//! keeps secrets in the OS keychain (Windows Credential Manager) and checks for updates
//! only when the user asks (updates.rs).
//! See docs/architecture.md sections 3.1 and 9.1.

mod core_process;
mod secrets;
mod offline;
mod updates;

use core_process::{CoreEndpoint, CoreProcess};
use std::sync::Mutex;
use tauri::{Manager, RunEvent, State};

pub(crate) struct AppState {
    core: Mutex<Option<CoreProcess>>,
}

/// Where the UI connects. The token is new on every start.
#[tauri::command]
fn core_endpoint(state: State<'_, AppState>) -> Result<CoreEndpoint, String> {
    state
        .core
        .lock()
        .map_err(|_| "Core state is poisoned".to_string())?
        .as_ref()
        .map(|c| c.endpoint.clone())
        .ok_or_else(|| "The Core is not running".to_string())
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
    let app = tauri::Builder::default()
        .manage(AppState { core: Mutex::new(None) })
        .manage(updates::UpdateState::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let core = CoreProcess::start(app.handle())?;
            log::info(&format!("Core listening on 127.0.0.1:{}", core.endpoint.port));
            *app.state::<AppState>().core.lock().unwrap() = Some(core);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            core_endpoint,
            secret_set,
            secret_exists,
            secret_delete,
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
        .build(tauri::generate_context!())
        .expect("error while building T3Lab Harness");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            stop_core(handle);
        }
    });
}

mod log {
    pub fn info(msg: &str) {
        eprintln!("[shell] {msg}");
    }
}
