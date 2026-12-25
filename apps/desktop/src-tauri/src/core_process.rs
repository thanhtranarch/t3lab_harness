//! Starts the Node Core as a child process and reads the one READY line it prints. The Core and
//! everything it starts run in one Job Object that ends them all when it closes (sandbox.rs).

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::ffi::OsString;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct CoreEndpoint {
    pub port: u16,
    pub token: String,
    /// The web shell's id and token (roadmap/ws-web-shell.md), for the pairing link the Shell opens.
    /// Never sent to the window's UI.
    #[serde(default, skip_serializing)]
    pub web: Option<WebShell>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct WebShell {
    pub id: String,
    pub token: String,
}

pub struct CoreProcess {
    child: Child,
    /// Kept open: the Core exits when its stdin closes, so it never outlives the Shell.
    _stdin: Option<ChildStdin>,
    /// The Core and its children (agents, MCP servers, workers). Closing it ends what is left.
    job: Option<crate::sandbox::KillOnCloseJob>,
    pub endpoint: CoreEndpoint,
}

/// What a start takes over from the Core before it, after that one stopped on its own: the UI
/// token (so the UI's socket reconnects with the token it has) and, when it is still free, the port.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reuse {
    pub token: Option<String>,
    pub port: Option<u16>,
}

const READY: &str = "T3_CORE_READY ";

/// Parses `T3_CORE_READY {"port":1234,"token":"..."}`.
pub fn parse_ready_line(line: &str) -> Option<CoreEndpoint> {
    serde_json::from_str(line.trim().strip_prefix(READY)?).ok()
}

const SECRET_SET: &str = "T3_SECRET_SET ";

#[derive(Debug, Deserialize, PartialEq)]
pub struct SecretLine {
    pub name: String,
    /// None deletes the entry.
    pub value: Option<String>,
}

/// Parses `T3_SECRET_SET {"name":"APS_REFRESH_TOKEN","value":"..."}` from the Core's stdout.
/// Only names the Core may write, or the names the UI may save (`is_allowed`): the web shell has no
/// bridge to the Shell, so its keys come through the Core (roadmap/ws-web-shell.md). Never any other entry.
pub fn parse_secret_line(line: &str) -> Option<SecretLine> {
    let s: SecretLine = serde_json::from_str(line.trim().strip_prefix(SECRET_SET)?).ok()?;
    (crate::secrets::core_writable(&s.name) || crate::secrets::is_allowed(&s.name)).then_some(s)
}

const SHELL_CMD: &str = "T3_SHELL_CMD ";

#[derive(Debug, Deserialize, PartialEq)]
pub struct ShellCmd {
    pub cmd: String,
    /// `pairCode`: the 6-digit code to show on this PC (the Core's webShell/codePair.ts).
    #[serde(default)]
    pub code: Option<String>,
}

/// Parses `T3_SHELL_CMD {"cmd":"update"}` or `{"cmd":"pairCode","code":"123456"}`: a click in the
/// web shell passed on by the Core. Only known commands, and a pairing code only as 6 digits.
pub fn parse_shell_cmd(line: &str) -> Option<ShellCmd> {
    let c: ShellCmd = serde_json::from_str(line.trim().strip_prefix(SHELL_CMD)?).ok()?;
    match c.cmd.as_str() {
        "update" => Some(ShellCmd { cmd: c.cmd, code: None }),
        "pairCode" => c.code.as_deref().is_some_and(|k| k.len() == 6 && k.bytes().all(|b| b.is_ascii_digit())).then_some(c),
        _ => None,
    }
}

/// The text of the dialog that shows a web pairing code: the code in two groups of three.
pub fn pair_code_text(code: &str) -> String {
    let (a, b) = code.split_at(code.len().min(3));
    format!(
        "Code to connect the T3Lab web app on this PC:\n\n{a} {b}\n\nType it in the T3Lab page that asked for it. It works for 2 minutes. \
If you did not ask for a code, close this and type it nowhere."
    )
}

fn show_pair_code(app: &AppHandle, code: &str) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    crate::diagnostics::info("showing a web pairing code");
    app.dialog().message(pair_code_text(code)).title("T3Lab Harness: connect the web app").kind(MessageDialogKind::Info).show(|_| {});
}

fn store_secret(s: &SecretLine) {
    let r = match &s.value {
        Some(v) => crate::secrets::set(&s.name, v),
        None => crate::secrets::delete(&s.name),
    };
    if let Err(e) = r {
        crate::diagnostics::warn(&format!("could not save {} in the keychain: {e}", s.name));
    }
}

/// Node binary name inside `resources/node/`.
const NODE_EXE: &str = if cfg!(windows) { "node.exe" } else { "node" };

/// Where the Node runtime and the Core come from.
/// Dev: `node` on PATH and `<repo>/apps/core/dist/main.js`.
/// Release: the pinned Node and the bundled Core shipped as resources (scripts/package-resources.mjs).
/// T3_NODE and T3_CORE_ENTRY override both in a debug build, for testing a build. A release build
/// ignores them: the signed app never runs another program with the keychain's keys.
pub fn core_paths(resource_dir: &Path, release: bool) -> (PathBuf, PathBuf) {
    core_paths_from(resource_dir, release, std::env::var_os("T3_NODE"), std::env::var_os("T3_CORE_ENTRY"))
}

/// `core_paths` with the overrides given, for tests.
pub fn core_paths_from(resource_dir: &Path, release: bool, node_override: Option<OsString>, entry_override: Option<OsString>) -> (PathBuf, PathBuf) {
    let usable = |o: Option<OsString>| o.filter(|v| !release && !v.is_empty()).map(PathBuf::from);
    let node = usable(node_override).unwrap_or_else(|| {
        if release { resource_dir.join("node").join(NODE_EXE) } else { PathBuf::from("node") }
    });
    let entry = usable(entry_override).unwrap_or_else(|| {
        if release {
            resource_dir.join("core").join("main.mjs")
        } else {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../core/dist/main.js")
        }
    });
    (node, entry)
}

/// Portable mode (docs/architecture.md 3.4): a `portable.flag` file next to the exe keeps all
/// data next to the exe, so the app runs from a folder or USB stick and leaves nothing behind.
pub fn portable_data_dir(exe_dir: &Path) -> Option<PathBuf> {
    exe_dir.join("portable.flag").is_file().then(|| exe_dir.join("data"))
}

pub(crate) fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf))
}

/// True when this copy runs from the portable zip (a `portable.flag` next to the exe).
pub fn is_portable() -> bool {
    exe_dir().as_deref().and_then(portable_data_dir).is_some()
}

/// The data folder the Core uses: next to the exe in portable mode, else
/// `%LOCALAPPDATA%\T3Lab\Harness\data`, the folder the Core and the `t3lab` CLI look in by default
/// (docs/architecture.md 3.4). Builds before this used `%LOCALAPPDATA%\vn.t3lab.harness\data`, so
/// the CLI could not find the app's Core; `migrate_old_data_dir` moves that folder once.
pub fn data_dir(app: &AppHandle) -> Option<PathBuf> {
    exe_dir().as_deref().and_then(portable_data_dir).or_else(|| crate::diagnostics::harness_root(app).map(|r| r.join("data")))
}

/// Moves the data folder of older builds (`<app local data>\data`) to the new place, once:
/// only when the new folder does not exist yet. Returns what happened, for the log.
pub fn migrate_data_dir(old: &Path, new: &Path) -> Option<String> {
    if old == new || !old.is_dir() || new.exists() {
        return None;
    }
    if let Some(parent) = new.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            return Some(format!("could not create {}: {e}", parent.display()));
        }
    }
    Some(match std::fs::rename(old, new) {
        Ok(()) => format!("moved the data folder from {} to {}", old.display(), new.display()),
        Err(e) => format!("could not move the data folder from {} to {}: {e}", old.display(), new.display()),
    })
}

pub fn migrate_old_data_dir(app: &AppHandle) {
    if is_portable() {
        return;
    }
    let (Ok(old), Some(new)) = (app.path().app_local_data_dir().map(|d| d.join("data")), data_dir(app)) else { return };
    if let Some(msg) = migrate_data_dir(&old, &new) {
        crate::diagnostics::info(&msg);
    }
}

/// The path without Windows' verbatim prefix: `\\?\C:\x` -> `C:\x`, `\\?\UNC\srv\share` -> `\\srv\share`.
/// Tauri's resource_dir is verbatim on Windows, and Node cannot start a script from such a path
/// (it fails with "EISDIR: illegal operation on a directory, lstat 'C:'"), nor can the other apps
/// that later run the CLI from the same folder.
pub fn plain_path(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        let b = rest.as_bytes();
        if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
            return PathBuf::from(rest);
        }
    }
    p.to_path_buf()
}

fn core_command(app: &AppHandle) -> Result<Command, String> {
    let resources = plain_path(&app.path().resource_dir().map_err(|e| e.to_string())?);
    let (node, entry) = core_paths(&resources, !cfg!(debug_assertions));
    if !cfg!(debug_assertions) && !node.is_file() {
        return Err(format!("The bundled Node runtime is missing: {}", node.display()));
    }
    if !cfg!(debug_assertions) && !entry.is_file() {
        return Err(format!("The bundled Core is missing: {}", entry.display()));
    }
    let mut cmd = Command::new(node);
    cmd.arg(entry);
    Ok(cmd)
}

/// How long the Core may take to print its READY line. The first start after an install can be slow
/// while antivirus software scans node.exe and the bundled Core.
const START_TIMEOUT: Duration = Duration::from_secs(60);
/// Lines of the Core's stderr kept for the error screen.
const TAIL_LINES: usize = 30;

type Tail = Arc<Mutex<VecDeque<String>>>;

fn tail_text(tail: &Tail) -> String {
    tail.lock().map(|t| t.iter().cloned().collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

/// The error text for a Core that did not start: the reason, then its last stderr lines.
pub fn start_error(reason: &str, tail: &str) -> String {
    if tail.trim().is_empty() {
        reason.to_string()
    } else {
        format!("{reason}\n\nLast lines from the Core:\n{tail}")
    }
}

/// How long `stop` waits for the Core to shut down on its own before it is ended.
const STOP_WAIT: Duration = Duration::from_secs(5);

impl CoreProcess {
    /// Starts the Core and waits for its READY line. Blocks: call it off the main thread.
    /// `on_exit` runs once if the Core exits after READY, whatever the reason; the caller tells a
    /// crash from a stop it asked for.
    pub fn start(app: &AppHandle, reuse: &Reuse, on_exit: Box<dyn FnOnce() + Send>) -> Result<Self, String> {
        let mut cmd = core_command(app)?;
        // A release Core ignores T3_POLICY_FILE (apps/core/src/policy/policy.ts machinePolicyPath).
        if !cfg!(debug_assertions) {
            cmd.env("T3_PACKAGED", "1");
        }
        // After a crash: the same UI token, so the UI's socket reconnects by itself.
        if let Some(token) = &reuse.token {
            cmd.env("T3_CORE_TOKEN", token);
        }
        // Keys from the keychain reach the Core as environment variables of its own process only.
        for name in crate::secrets::startup_names() {
            if let Some(v) = crate::secrets::get(&name) {
                cmd.env(name, v);
            }
        }
        // The Core may save its own sign-in tokens through us (see parse_secret_line).
        cmd.env("T3_SHELL_SECRETS", "1");
        if let Some(dir) = data_dir(app) {
            // Read the published settings and their secret set together. If a save
            // switches the reference during startup, retry with the latest snapshot.
            cmd.env("T3_CLOUD_SETTINGS", "[]");
            let mut cloud = crate::secrets::cloud_settings(&dir);
            for _ in 0..3 {
                let keys: Vec<_> = crate::secrets::cloud_key_names(&cloud).into_iter()
                    .filter_map(|name| crate::secrets::get(&name).map(|value| (name, value)))
                    .collect();
                let latest = crate::secrets::cloud_settings(&dir);
                if cloud == latest {
                    cmd.env("T3_CLOUD_SETTINGS", serde_json::to_string(&cloud).map_err(|e| e.to_string())?);
                    cmd.envs(keys);
                    break;
                }
                cloud = latest;
            }
            // Keys of custom servers: the ids come from accounts.json, the keys from the keychain.
            if let Ok(json) = std::fs::read_to_string(dir.join("accounts.json")) {
                for name in crate::secrets::server_key_names(&json) {
                    if let Some(v) = crate::secrets::get(&name) {
                        cmd.env(&name, v);
                    }
                }
            }
            // Keys of remote A2A agents: the ids come from a2a-agents.json, the keys from the keychain.
            if let Ok(json) = std::fs::read_to_string(dir.join("a2a-agents.json")) {
                for name in crate::secrets::a2a_key_names(&json) {
                    if let Some(v) = crate::secrets::get(&name) {
                        cmd.env(&name, v);
                    }
                }
            }
            // Keys of Builder tools: the tool ids and key names come from user-tools.json, the keys from the keychain.
            if let Ok(json) = std::fs::read_to_string(dir.join("user-tools.json")) {
                for name in crate::secrets::tool_key_names(&json) {
                    if let Some(v) = crate::secrets::get(&name) {
                        cmd.env(&name, v);
                    }
                }
            }
            // Sign-ins of URL extensions and remote catalogue entries (OAuth): the ids come from extensions.json and
            // mcp-catalog.json, the values from the keychain.
            for file in ["extensions.json", "mcp-catalog.json"] {
                let Ok(json) = std::fs::read_to_string(dir.join(file)) else { continue };
                for name in crate::secrets::mcp_oauth_names(&json) {
                    if let Some(v) = crate::secrets::get(&name) {
                        cmd.env(&name, v);
                    }
                }
            }
            // Teams webhook URLs and outgoing-webhook keys: the project ids come from teams.json, the values from the keychain.
            if let Ok(json) = std::fs::read_to_string(dir.join("teams.json")) {
                for name in crate::secrets::teams_hook_names(&json).into_iter().chain(crate::secrets::teams_out_names(&json)) {
                    if let Some(v) = crate::secrets::get(&name) {
                        cmd.env(&name, v);
                    }
                }
            }
            cmd.env("T3_DATA_DIR", dir);
        }
        // Builder script tools run through this exe in a Job Object (sandbox.rs, docs/architecture.md 9.4).
        #[cfg(windows)]
        if let Ok(exe) = std::env::current_exe() {
            cmd.env("T3_SANDBOX_HELPER", exe);
        }
        // stderr is piped into core.log: a GUI program has no console to inherit.
        let port = reuse.port.map(|p| p.to_string()).unwrap_or_else(|| "0".into());
        cmd.env("T3_CORE_PORT", port).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        crate::diagnostics::info(&format!("starting the Core: {:?}", cmd.get_program()));
        let job = match crate::sandbox::KillOnCloseJob::new() {
            Ok(job) => Some(job),
            Err(e) => {
                crate::diagnostics::warn(&format!("no Job Object for the Core: {e}"));
                None
            }
        };
        let mut child = cmd.spawn().map_err(|e| format!("Could not start the Core ({:?}): {e}", cmd.get_program()))?;
        // At once, before the Core can start anything: its children are in the job from the start.
        let job = job.and_then(|job| match job.assign(&child) {
            Ok(()) => Some(job),
            Err(e) => {
                crate::diagnostics::warn(&format!("the Core is not in its Job Object: {e}"));
                None
            }
        });
        let tail: Tail = Arc::new(Mutex::new(VecDeque::new()));
        if let Some(stderr) = child.stderr.take() {
            let tail = tail.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    crate::diagnostics::write(crate::diagnostics::CORE_LOG, "core", &line);
                    if let Ok(mut t) = tail.lock() {
                        if t.len() == TAIL_LINES {
                            t.pop_front();
                        }
                        t.push_back(line);
                    }
                }
            });
        }
        let stdout = child.stdout.take().ok_or("Core has no stdout")?;
        let (tx, rx) = mpsc::channel();
        let cmd_app = app.clone();
        std::thread::spawn(move || {
            let mut ready = false;
            // Keep reading after READY: the Core sends secret lines later, and a closed pipe would fail its writes.
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(ep) = parse_ready_line(&line) {
                    ready = true;
                    let _ = tx.send(ep);
                } else if let Some(secret) = parse_secret_line(&line) {
                    store_secret(&secret);
                } else if let Some(c) = parse_shell_cmd(&line) {
                    if let (true, Some(code)) = (c.cmd == "pairCode", c.code.as_deref()) {
                        show_pair_code(&cmd_app, code);
                    } else if c.cmd == "update" {
                        let app = cmd_app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Err(e) = crate::updates::update_now(app).await {
                                crate::diagnostics::warn(&format!("update now failed: {e}"));
                            }
                        });
                    }
                }
            }
            crate::diagnostics::info("the Core closed its output (it has exited)");
            // Before READY, `start` reports the failure itself.
            if ready {
                on_exit();
            }
        });
        let endpoint = match rx.recv_timeout(START_TIMEOUT) {
            Ok(ep) => ep,
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                // Its stdout closed before READY: the Core exited. Give stderr a moment to arrive.
                std::thread::sleep(Duration::from_millis(300));
                let code = child.wait().ok().map(|s| s.to_string()).unwrap_or_else(|| "unknown exit".into());
                return Err(start_error(&format!("The Core stopped before it was ready ({code})."), &tail_text(&tail)));
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let _ = child.kill();
                return Err(start_error(&format!("The Core did not start within {} seconds.", START_TIMEOUT.as_secs()), &tail_text(&tail)));
            }
        };
        let stdin = child.stdin.take();
        Ok(Self { child, _stdin: stdin, job, endpoint })
    }

    /// Stops the Core and everything it started: closing stdin asks it to shut down (it stops its
    /// agents and MCP servers), after `STOP_WAIT` it is ended, and closing the job ends whatever is left.
    pub fn stop(&mut self) {
        self._stdin.take();
        let start = std::time::Instant::now();
        while start.elapsed() < STOP_WAIT {
            if let Ok(Some(_)) = self.child.try_wait() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            crate::diagnostics::warn("the Core did not stop within 5 seconds; ending it");
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
        self.job.take();
    }

    /// After the Core exited on its own: collects its exit status and ends what it left running
    /// (agents and MCP servers of a crashed Core would otherwise go on without it).
    pub fn reap(&mut self) -> String {
        self._stdin.take();
        let code = self.child.wait().map(|s| s.to_string()).unwrap_or_else(|e| e.to_string());
        self.job.take();
        code
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_path_drops_the_verbatim_prefix_that_node_cannot_start_from() {
        assert_eq!(plain_path(Path::new(r"\\?\C:\Users\u\AppData\Local\T3Lab Harness")), PathBuf::from(r"C:\Users\u\AppData\Local\T3Lab Harness"));
        assert_eq!(plain_path(Path::new(r"\\?\UNC\srv\share\T3Lab")), PathBuf::from(r"\\srv\share\T3Lab"));
        assert_eq!(plain_path(Path::new(r"C:\Program Files\T3Lab Harness")), PathBuf::from(r"C:\Program Files\T3Lab Harness"));
        assert_eq!(plain_path(Path::new(r"\\?\Volume{1234}\x")), PathBuf::from(r"\\?\Volume{1234}\x"));
        assert_eq!(plain_path(Path::new("/opt/t3lab/resources")), PathBuf::from("/opt/t3lab/resources"));
    }

    #[test]
    fn parses_the_ready_line() {
        assert_eq!(
            parse_ready_line("T3_CORE_READY {\"port\":47321,\"token\":\"abc\"}\n"),
            Some(CoreEndpoint { port: 47321, token: "abc".into(), web: None })
        );
        let ep = parse_ready_line("T3_CORE_READY {\"port\":47381,\"token\":\"abc\",\"web\":{\"id\":\"w_abcdefgh\",\"token\":\"t3ws_x\"}}").unwrap();
        assert_eq!(ep.web, Some(WebShell { id: "w_abcdefgh".into(), token: "t3ws_x".into() }));
        // The window's UI never gets the web token.
        assert!(!serde_json::to_string(&ep).unwrap().contains("t3ws_x"));
    }

    #[test]
    fn parses_known_shell_commands_only() {
        assert_eq!(parse_shell_cmd("T3_SHELL_CMD {\"cmd\":\"update\"}\n"), Some(ShellCmd { cmd: "update".into(), code: None }));
        assert_eq!(parse_shell_cmd("T3_SHELL_CMD {\"cmd\":\"pairCode\",\"code\":\"012345\"}"), Some(ShellCmd { cmd: "pairCode".into(), code: Some("012345".into()) }));
        assert_eq!(parse_shell_cmd("T3_SHELL_CMD {\"cmd\":\"pairCode\",\"code\":\"12a456\"}"), None);
        assert_eq!(parse_shell_cmd("T3_SHELL_CMD {\"cmd\":\"pairCode\",\"code\":\"1234567\"}"), None);
        assert_eq!(parse_shell_cmd("T3_SHELL_CMD {\"cmd\":\"pairCode\"}"), None);
        assert!(pair_code_text("012345").contains("012 345"));
        assert_eq!(parse_shell_cmd("T3_SHELL_CMD {\"cmd\":\"run\"}"), None);
        assert_eq!(parse_shell_cmd("T3_SECRET_SET {\"cmd\":\"update\"}"), None);
    }

    #[test]
    fn release_uses_the_bundled_runtime() {
        let res = Path::new("C:/T3Lab/app");
        if std::env::var_os("T3_NODE").is_none() && std::env::var_os("T3_CORE_ENTRY").is_none() {
            let (node, entry) = core_paths(res, true);
            assert_eq!(node, res.join("node").join(NODE_EXE));
            assert_eq!(entry, res.join("core").join("main.mjs"));
        }
    }

    #[test]
    fn release_ignores_t3_node_and_t3_core_entry() {
        let res = Path::new("C:/T3Lab/app");
        let other = || (Some(OsString::from("C:/evil/node.exe")), Some(OsString::from("C:/evil/main.js")));
        let (n, e) = other();
        let (node, entry) = core_paths_from(res, true, n, e);
        assert_eq!(node, res.join("node").join(NODE_EXE));
        assert_eq!(entry, res.join("core").join("main.mjs"));
        // A debug build still takes them, for testing a build.
        let (n, e) = other();
        let (node, entry) = core_paths_from(res, false, n, e);
        assert_eq!(node, PathBuf::from("C:/evil/node.exe"));
        assert_eq!(entry, PathBuf::from("C:/evil/main.js"));
    }

    #[test]
    fn portable_flag_keeps_data_next_to_the_exe() {
        let dir = std::env::temp_dir().join(format!("t3-portable-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(portable_data_dir(&dir), None);
        std::fs::write(dir.join("portable.flag"), "").unwrap();
        assert_eq!(portable_data_dir(&dir), Some(dir.join("data")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn parses_secret_lines_for_core_tokens_only() {
        assert_eq!(
            parse_secret_line("T3_SECRET_SET {\"name\":\"APS_REFRESH_TOKEN\",\"value\":\"abc\"}\n"),
            Some(SecretLine { name: "APS_REFRESH_TOKEN".into(), value: Some("abc".into()) })
        );
        assert_eq!(
            parse_secret_line("T3_SECRET_SET {\"name\":\"APS_REFRESH_TOKEN\",\"value\":null}"),
            Some(SecretLine { name: "APS_REFRESH_TOKEN".into(), value: None })
        );
        assert_eq!(
            parse_secret_line("T3_SECRET_SET {\"name\":\"T3_CHATGPT_REFRESH_TOKEN\",\"value\":\"r\"}"),
            Some(SecretLine { name: "T3_CHATGPT_REFRESH_TOKEN".into(), value: Some("r".into()) })
        );
        assert_eq!(
            parse_secret_line("T3_SECRET_SET {\"name\":\"T3_MCP_OAUTH_REVIZTO\",\"value\":\"{}\"}"),
            Some(SecretLine { name: "T3_MCP_OAUTH_REVIZTO".into(), value: Some("{}".into()) })
        );
        // A provider key from the web shell, through the Core (roadmap/ws-web-shell.md).
        assert_eq!(
            parse_secret_line("T3_SECRET_SET {\"name\":\"ANTHROPIC_API_KEY\",\"value\":\"x\"}"),
            Some(SecretLine { name: "ANTHROPIC_API_KEY".into(), value: Some("x".into()) })
        );
        // A Teams outgoing-webhook key the user saved in Connections → Teams (TM06).
        assert_eq!(
            parse_secret_line("T3_SECRET_SET {\"name\":\"T3_TEAMS_OUT_01JABC\",\"value\":\"a2V5\"}"),
            Some(SecretLine { name: "T3_TEAMS_OUT_01JABC".into(), value: Some("a2V5".into()) })
        );
        assert_eq!(parse_secret_line("T3_SECRET_SET {\"name\":\"PATH\",\"value\":\"x\"}"), None);
        assert_eq!(parse_secret_line("T3_SECRET_SET nope"), None);
        assert_eq!(parse_secret_line("T3_CORE_READY {\"port\":1,\"token\":\"a\"}"), None);
    }

    #[test]
    fn start_errors_include_the_last_core_lines() {
        assert_eq!(start_error("The Core stopped.", " "), "The Core stopped.");
        assert_eq!(start_error("The Core stopped.", "Error: boom"), "The Core stopped.\n\nLast lines from the Core:\nError: boom");
    }

    #[test]
    fn moves_the_old_data_folder_once() {
        let dir = std::env::temp_dir().join(format!("t3-migrate-{}", std::process::id()));
        let old = dir.join("vn.t3lab.harness").join("data");
        let new = dir.join("T3Lab").join("Harness").join("data");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("harness.db"), "x").unwrap();
        assert!(migrate_data_dir(&old, &new).unwrap().starts_with("moved"));
        assert!(new.join("harness.db").is_file());
        assert!(!old.exists());
        // Never over an existing folder.
        std::fs::create_dir_all(&old).unwrap();
        assert_eq!(migrate_data_dir(&old, &new), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn ignores_other_lines() {
        assert_eq!(parse_ready_line("[core] listening"), None);
        assert_eq!(parse_ready_line("T3_CORE_READY not-json"), None);
    }
}
