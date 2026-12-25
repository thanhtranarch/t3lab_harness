//! "Check set-up" (roadmap/o-rust-perf.md O.10, O20): the Shell looks at the Core, its port, the web
//! pairing, start at login, the bundled Node and the free disk space, and offers one Fix for each
//! check that failed. It needs no Core, so it also works when the Core does not start.
//! `evaluate` decides from plain facts; `gather` reads them from the PC.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::core_process::{self, WebShell};
use crate::webshell::{self, UiMode};
use crate::{diagnostics, AppState, CoreStatus};

/// The ports the web app looks on (CORE_PORTS in packages/protocol/src/webShell.ts).
const CORE_PORTS: [u16; 10] = [47381, 47391, 47392, 47393, 47394, 47395, 47396, 47397, 47398, 47399];
/// Less free space than this on the data folder's disk fails the check.
const MIN_FREE_BYTES: u64 = 1024 * 1024 * 1024;
/// The file with the Core's web id and token, in the data folder (apps/core/src/webShell/access.ts).
const WEB_SHELL_FILE: &str = "web-shell.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Ok,
    Fail,
    /// Does not apply here, or cannot be known yet.
    Skip,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Fix {
    RestartCore,
    PairAgain,
    LoginStart,
    UnblockNode,
    GetInstaller,
    FreeSpace,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub id: &'static str,
    pub state: State,
    /// Data to show beside the name: a port, free space, an error line.
    pub detail: Option<String>,
    pub fix: Option<Fix>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum CoreFact {
    /// Ready and answering /health. `web_id` and `web_api` come from that answer.
    Up { port: u16, web_id: Option<String>, web_api: bool },
    Starting,
    Down { error: Option<String> },
}

#[derive(Clone, Debug, PartialEq)]
pub enum NodeFact {
    Ok,
    Missing,
    /// The file is there but does not run. `marked`: Windows' "downloaded from the internet" mark is on it.
    Blocked { error: String, marked: bool },
}

#[derive(Clone, Debug)]
pub struct Facts {
    pub core: CoreFact,
    /// One of the usual ports can be taken now.
    pub usual_port_free: bool,
    pub web_mode: bool,
    /// The web id the pairing link would carry.
    pub web_id: Option<String>,
    /// None: start at login does not apply (debug or portable build).
    pub login_start: Option<bool>,
    pub node: NodeFact,
    pub free_bytes: Option<u64>,
}

fn check(id: &'static str, state: State, detail: Option<String>, fix: Option<Fix>) -> Check {
    Check { id, state, detail, fix: if state == State::Fail { fix } else { None } }
}

pub fn evaluate(f: &Facts) -> Vec<Check> {
    use State::{Fail, Ok, Skip};
    let core = match &f.core {
        CoreFact::Up { .. } => check("core", Ok, None, None),
        CoreFact::Starting => check("core", Skip, None, None),
        CoreFact::Down { error } => {
            let line = error.as_deref().and_then(|e| e.lines().next()).map(str::to_string);
            check("core", Fail, line, Some(Fix::RestartCore))
        }
    };
    let port = match &f.core {
        CoreFact::Up { port, .. } => {
            // A restart takes a usual port again; with none free, a new pairing link carries this one.
            let fix = if f.usual_port_free { Fix::RestartCore } else { Fix::PairAgain };
            let state = if CORE_PORTS.contains(port) { Ok } else { Fail };
            check("port", state, Some(port.to_string()), Some(fix))
        }
        _ => check("port", Skip, None, None),
    };
    let pairing = match &f.core {
        CoreFact::Up { web_id, web_api, .. } if f.web_mode => {
            let valid = *web_api && f.web_id.is_some() && *web_id == f.web_id;
            // A Core without a matching web id makes a new one when it starts again.
            check("pairing", if valid { Ok } else { Fail }, None, Some(Fix::RestartCore))
        }
        _ => check("pairing", Skip, None, None),
    };
    let login = match f.login_start {
        Some(on) if f.web_mode => check("login", if on { Ok } else { Fail }, None, Some(Fix::LoginStart)),
        _ => check("login", Skip, None, None),
    };
    let node = match &f.node {
        NodeFact::Ok => check("node", Ok, None, None),
        NodeFact::Missing => check("node", Fail, None, Some(Fix::GetInstaller)),
        NodeFact::Blocked { error, marked } => {
            let fix = if *marked { Fix::UnblockNode } else { Fix::GetInstaller };
            check("node", Fail, Some(error.clone()), Some(fix))
        }
    };
    let disk = match f.free_bytes {
        Some(n) => {
            let gb = format!("{:.1} GB", n as f64 / (1024.0 * 1024.0 * 1024.0));
            check("disk", if n >= MIN_FREE_BYTES { Ok } else { Fail }, Some(gb), Some(Fix::FreeSpace))
        }
        None => check("disk", Skip, None, None),
    };
    vec![core, port, pairing, login, node, disk]
}

/// `webId` and whether `webApi` is there, from the body of /health. None: not the Core's answer.
pub fn health_web(body: &str) -> Option<(Option<String>, bool)> {
    let v = crate::health_json(body)?;
    if v.get("ok")?.as_bool() != Some(true) {
        return None;
    }
    Some((v.get("webId").and_then(|s| s.as_str()).map(str::to_string), v.get("webApi").is_some()))
}

/// The web id and token from the text of web-shell.json.
pub fn web_access_from_text(text: &str) -> Option<WebShell> {
    serde_json::from_str::<WebShell>(text.trim_start_matches('\u{feff}')).ok().filter(|w| !w.id.is_empty() && !w.token.is_empty())
}

/// The saved file first: "Disconnect web app" writes a new token there while the Shell still has the old one.
fn web_access(app: &AppHandle, from_ready: Option<WebShell>) -> Option<WebShell> {
    core_process::data_dir(app)
        .and_then(|d| std::fs::read_to_string(d.join(WEB_SHELL_FILE)).ok())
        .and_then(|t| web_access_from_text(&t))
        .or(from_ready)
}

/// Windows keeps the "from the internet" mark in this stream of the file.
fn mark_path(node: &Path) -> PathBuf {
    let mut s = node.as_os_str().to_os_string();
    s.push(":Zone.Identifier");
    PathBuf::from(s)
}

/// Runs `node --version`. `release`: the bundled file must exist (a debug build uses `node` on PATH).
pub fn probe_node(node: &Path, release: bool, limit: Duration) -> NodeFact {
    if release && !node.is_file() {
        return NodeFact::Missing;
    }
    let blocked = |error: String| NodeFact::Blocked { error, marked: cfg!(windows) && std::fs::metadata(mark_path(node)).is_ok() };
    let mut cmd = Command::new(node);
    cmd.arg("--version").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return NodeFact::Missing,
        Err(e) => return blocked(e.to_string()),
    };
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(s)) if s.success() => return NodeFact::Ok,
            Ok(Some(s)) => return blocked(s.to_string()),
            Ok(None) if start.elapsed() < limit => std::thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return blocked(format!("no answer in {} s", limit.as_secs()));
            }
            Err(e) => return blocked(e.to_string()),
        }
    }
}

fn node_path(app: &AppHandle) -> Option<PathBuf> {
    let resources = core_process::plain_path(&app.path().resource_dir().ok()?);
    Some(core_process::core_paths(&resources, !cfg!(debug_assertions)).0)
}

fn core_status_now(app: &AppHandle) -> CoreStatus {
    app.state::<AppState>().status.lock().map(|s| s.clone()).unwrap_or(CoreStatus::Failed { error: "Core state is poisoned".into() })
}

/// Reads the facts. Blocks for a few seconds at most: call it off the main thread.
fn gather(app: &AppHandle) -> Facts {
    let (core, ready_web) = match core_status_now(app) {
        CoreStatus::Ready { endpoint } => {
            let health = crate::local_get(endpoint.port, "/health", Duration::from_secs(3)).map_err(|e| e.to_string());
            let core = match health.as_deref().ok().and_then(health_web) {
                Some((web_id, web_api)) => CoreFact::Up { port: endpoint.port, web_id, web_api },
                None => CoreFact::Down { error: Some(health.err().unwrap_or_else(|| format!("no answer on port {}", endpoint.port))) },
            };
            (core, endpoint.web)
        }
        CoreStatus::Failed { error } => (CoreFact::Down { error: Some(error) }, None),
        CoreStatus::Starting | CoreStatus::Restarting { .. } => (CoreFact::Starting, None),
    };
    Facts {
        core,
        usual_port_free: CORE_PORTS.iter().any(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok()),
        web_mode: crate::ui_mode(app) == UiMode::Web,
        web_id: web_access(app, ready_web).map(|w| w.id),
        login_start: webshell::login_start_on(),
        node: node_path(app).map_or(NodeFact::Missing, |n| probe_node(&n, !cfg!(debug_assertions), Duration::from_secs(15))),
        free_bytes: core_process::data_dir(app).and_then(|d| crate::hwprobe::free_disk_for(d.ancestors().find(|a| a.exists())?)),
    }
}

fn apply(app: &AppHandle, fix: Fix) -> Result<(), String> {
    diagnostics::info(&format!("check set-up: fix {fix:?}"));
    let restart = |app: &AppHandle| {
        crate::core_restart(app.clone());
        crate::wait_for_core(app, crate::ENDPOINT_WAIT);
    };
    match fix {
        Fix::RestartCore => restart(app),
        Fix::PairAgain => {
            let CoreStatus::Ready { endpoint } = core_status_now(app) else { return Err("The Core is not running.".into()) };
            let web = web_access(app, endpoint.web).ok_or("The Core has no web pairing.")?;
            webshell::open_in_browser(&webshell::pair_link(endpoint.port, &web))?;
        }
        Fix::LoginStart => webshell::set_login_start(true),
        Fix::UnblockNode => {
            let node = node_path(app).ok_or("No resource folder.")?;
            std::fs::remove_file(mark_path(&node)).map_err(|e| format!("Could not unblock {}: {e}", node.display()))?;
            restart(app);
        }
        // The web page offers the installer when no Core answers.
        Fix::GetInstaller => webshell::open_url(webshell::WEB_SHELL_URL)?,
        Fix::FreeSpace => {
            if cfg!(windows) {
                webshell::open_url("ms-settings:storagesense")?;
            } else {
                let dir = core_process::data_dir(app).ok_or("No data folder.")?;
                webshell::open_url(&dir.to_string_lossy())?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn setup_check(app: AppHandle) -> Result<Vec<Check>, String> {
    tauri::async_runtime::spawn_blocking(move || evaluate(&gather(&app))).await.map_err(|e| e.to_string())
}

/// Runs one Fix, then checks again.
#[tauri::command]
pub async fn setup_fix(app: AppHandle, fix: Fix) -> Result<Vec<Check>, String> {
    tauri::async_runtime::spawn_blocking(move || apply(&app, fix).map(|()| evaluate(&gather(&app))))
        .await
        .map_err(|e| e.to_string())?
}

/// Set by the tray item; the UI takes it, also when its window was only just built.
#[derive(Default)]
pub struct Asked(AtomicBool);

#[tauri::command]
pub fn setup_take_asked(asked: tauri::State<'_, Asked>) -> bool {
    asked.0.swap(false, Ordering::SeqCst)
}

/// The app was started by `t3lab://check`: the window that start-up builds opens with the list.
pub(crate) fn mark_asked(app: &AppHandle) {
    app.state::<Asked>().0.store(true, Ordering::SeqCst);
}

/// The tray's "Check set-up", or `t3lab://check` from the web app: the window opens with the list.
pub(crate) fn ask(app: &AppHandle) {
    mark_asked(app);
    crate::show_main_window(app);
    let _ = app.emit("setup-check", ());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn good() -> Facts {
        Facts {
            core: CoreFact::Up { port: 47381, web_id: Some("w_abc".into()), web_api: true },
            usual_port_free: true,
            web_mode: true,
            web_id: Some("w_abc".into()),
            login_start: Some(true),
            node: NodeFact::Ok,
            free_bytes: Some(20 * MIN_FREE_BYTES),
        }
    }

    fn one(f: &Facts, id: &str) -> (State, Option<Fix>) {
        let c = evaluate(f).into_iter().find(|c| c.id == id).unwrap();
        (c.state, c.fix)
    }

    #[test]
    fn a_healthy_pc_passes_every_check_and_offers_no_fix() {
        let checks = evaluate(&good());
        assert_eq!(checks.iter().map(|c| c.id).collect::<Vec<_>>(), ["core", "port", "pairing", "login", "node", "disk"]);
        assert!(checks.iter().all(|c| c.state == State::Ok && c.fix.is_none()), "{checks:?}");
    }

    #[test]
    fn a_killed_core_offers_a_restart() {
        let f = Facts { core: CoreFact::Down { error: Some("The Core stopped.\n\nmore".into()) }, ..good() };
        assert_eq!(one(&f, "core"), (State::Fail, Some(Fix::RestartCore)));
        assert_eq!(evaluate(&f)[0].detail.as_deref(), Some("The Core stopped."));
        assert_eq!(one(&f, "port"), (State::Skip, None));
        assert_eq!(one(&f, "pairing"), (State::Skip, None));
        let f = Facts { core: CoreFact::Starting, ..good() };
        assert_eq!(one(&f, "core"), (State::Skip, None));
    }

    #[test]
    fn a_port_the_web_app_does_not_look_on_fails() {
        let up = |port| CoreFact::Up { port, web_id: Some("w_abc".into()), web_api: true };
        assert_eq!(one(&Facts { core: up(47399), ..good() }, "port"), (State::Ok, None));
        assert_eq!(one(&Facts { core: up(50123), ..good() }, "port"), (State::Fail, Some(Fix::RestartCore)));
        assert_eq!(one(&Facts { core: up(50123), usual_port_free: false, ..good() }, "port"), (State::Fail, Some(Fix::PairAgain)));
    }

    #[test]
    fn the_ports_are_the_protocols() {
        let ts = include_str!("../../../../packages/protocol/src/webShell.ts");
        assert!(ts.contains(&format!("CORE_PORT_FIRST = {};", CORE_PORTS[0])));
        assert!(ts.contains(&format!("CORE_PORT_COUNT = {};", CORE_PORTS.len())));
        assert!(ts.contains(&format!("{} + i", CORE_PORTS[1])));
    }

    #[test]
    fn the_pairing_needs_the_cores_web_id() {
        let f = Facts { web_id: Some("w_other".into()), ..good() };
        assert_eq!(one(&f, "pairing"), (State::Fail, Some(Fix::RestartCore)));
        let f = Facts { web_id: None, ..good() };
        assert_eq!(one(&f, "pairing").0, State::Fail);
        assert_eq!(one(&Facts { web_mode: false, ..f }, "pairing"), (State::Skip, None));
    }

    #[test]
    fn a_missing_start_up_entry_is_registered_again() {
        let f = Facts { login_start: Some(false), ..good() };
        assert_eq!(one(&f, "login"), (State::Fail, Some(Fix::LoginStart)));
        assert_eq!(one(&Facts { web_mode: false, ..f }, "login"), (State::Skip, None));
        assert_eq!(one(&Facts { login_start: None, ..good() }, "login"), (State::Skip, None));
    }

    #[test]
    fn a_missing_or_blocked_node_has_one_fix() {
        let f = |node| Facts { node, ..good() };
        assert_eq!(one(&f(NodeFact::Missing), "node"), (State::Fail, Some(Fix::GetInstaller)));
        assert_eq!(one(&f(NodeFact::Blocked { error: "x".into(), marked: true }), "node"), (State::Fail, Some(Fix::UnblockNode)));
        assert_eq!(one(&f(NodeFact::Blocked { error: "x".into(), marked: false }), "node"), (State::Fail, Some(Fix::GetInstaller)));
    }

    #[test]
    fn little_free_disk_fails() {
        assert_eq!(one(&Facts { free_bytes: Some(MIN_FREE_BYTES - 1), ..good() }, "disk"), (State::Fail, Some(Fix::FreeSpace)));
        assert_eq!(one(&Facts { free_bytes: Some(MIN_FREE_BYTES), ..good() }, "disk"), (State::Ok, None));
        assert_eq!(one(&Facts { free_bytes: None, ..good() }, "disk"), (State::Skip, None));
    }

    #[test]
    fn reads_health_and_the_web_file() {
        assert_eq!(health_web(r#"{"ok":true,"webId":"w_a","webApi":2}"#), Some((Some("w_a".into()), true)));
        assert_eq!(health_web(r#"{"ok":true}"#), Some((None, false)));
        assert_eq!(health_web("<html>another program</html>"), None);
        assert_eq!(web_access_from_text("\u{feff}{\"id\":\"w_a\",\"token\":\"t\"}").map(|w| w.id), Some("w_a".into()));
        assert_eq!(web_access_from_text("{}"), None);
    }

    #[cfg(unix)]
    #[test]
    fn node_is_run_to_see_that_it_is_not_blocked() {
        let dir = std::env::temp_dir().join(format!("t3-setup-node-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let limit = Duration::from_secs(5);
        assert_eq!(probe_node(&dir.join("node"), true, limit), NodeFact::Missing);
        // There, but it may not be run.
        std::fs::write(dir.join("node"), "x").unwrap();
        assert!(matches!(probe_node(&dir.join("node"), true, limit), NodeFact::Blocked { marked: false, .. }));
        assert_eq!(probe_node(Path::new("true"), false, limit), NodeFact::Ok);
        assert!(matches!(probe_node(Path::new("false"), false, limit), NodeFact::Blocked { .. }));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
