//! Starts the Node Core as a child process and reads the one READY line it prints.

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct CoreEndpoint {
    pub port: u16,
    pub token: String,
}

pub struct CoreProcess {
    child: Child,
    /// Kept open: the Core exits when its stdin closes, so it never outlives the Shell.
    _stdin: Option<ChildStdin>,
    pub endpoint: CoreEndpoint,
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
/// Only names the Core may write are accepted, so a confused Core cannot replace a provider key.
pub fn parse_secret_line(line: &str) -> Option<SecretLine> {
    let s: SecretLine = serde_json::from_str(line.trim().strip_prefix(SECRET_SET)?).ok()?;
    crate::secrets::core_writable(&s.name).then_some(s)
}

fn store_secret(s: &SecretLine) {
    let r = match &s.value {
        Some(v) => crate::secrets::set(&s.name, v),
        None => crate::secrets::delete(&s.name),
    };
    if let Err(e) = r {
        eprintln!("[shell] could not save {} in the keychain: {e}", s.name);
    }
}

/// Node binary name inside `resources/node/`.
const NODE_EXE: &str = if cfg!(windows) { "node.exe" } else { "node" };

/// Where the Node runtime and the Core come from.
/// Dev: `node` on PATH and `<repo>/apps/core/dist/main.js`.
/// Release: the pinned Node and the bundled Core shipped as resources (scripts/package-resources.mjs).
/// T3_NODE and T3_CORE_ENTRY override both, for testing a build.
pub fn core_paths(resource_dir: &Path, release: bool) -> (PathBuf, PathBuf) {
    let node = std::env::var_os("T3_NODE").map(PathBuf::from).unwrap_or_else(|| {
        if release { resource_dir.join("node").join(NODE_EXE) } else { PathBuf::from("node") }
    });
    let entry = std::env::var_os("T3_CORE_ENTRY").map(PathBuf::from).unwrap_or_else(|| {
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

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf))
}

/// True when this copy runs from the portable zip (a `portable.flag` next to the exe).
pub fn is_portable() -> bool {
    exe_dir().as_deref().and_then(portable_data_dir).is_some()
}

/// The data folder the Core uses: next to the exe in portable mode, else under %LOCALAPPDATA%.
pub fn data_dir(app: &AppHandle) -> Option<PathBuf> {
    exe_dir().as_deref().and_then(portable_data_dir).or_else(|| app.path().app_local_data_dir().ok().map(|d| d.join("data")))
}

fn core_command(app: &AppHandle) -> Result<Command, String> {
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    let (node, entry) = core_paths(&resources, !cfg!(debug_assertions));
    if !cfg!(debug_assertions) && !node.is_file() {
        return Err(format!("The bundled Node runtime is missing: {}", node.display()));
    }
    let mut cmd = Command::new(node);
    cmd.arg(entry);
    Ok(cmd)
}

impl CoreProcess {
    pub fn start(app: &AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let mut cmd = core_command(app)?;
        // Keys from the keychain reach the Core as environment variables of its own process only.
        for name in crate::secrets::allowed() {
            if let Some(v) = crate::secrets::get(name) {
                cmd.env(name, v);
            }
        }
        // The Core may save its own sign-in tokens through us (see parse_secret_line).
        cmd.env("T3_SHELL_SECRETS", "1");
        if let Some(dir) = data_dir(app) {
            // Keys of custom servers: the ids come from accounts.json, the keys from the keychain.
            if let Ok(json) = std::fs::read_to_string(dir.join("accounts.json")) {
                for name in crate::secrets::server_key_names(&json) {
                    if let Some(v) = crate::secrets::get(&name) {
                        cmd.env(&name, v);
                    }
                }
            }
            cmd.env("T3_DATA_DIR", dir);
        }
        cmd.env("T3_CORE_PORT", "0").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| format!("Could not start the Core: {e}"))?;
        let stdout = child.stdout.take().ok_or("Core has no stdout")?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            // Keep reading after READY: the Core sends secret lines later, and a closed pipe would fail its writes.
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(ep) = parse_ready_line(&line) {
                    let _ = tx.send(ep);
                } else if let Some(secret) = parse_secret_line(&line) {
                    store_secret(&secret);
                }
            }
        });
        let endpoint = match rx.recv_timeout(Duration::from_secs(20)) {
            Ok(ep) => ep,
            Err(_) => {
                let _ = child.kill();
                return Err("The Core did not start within 20 seconds".into());
            }
        };
        let stdin = child.stdin.take();
        Ok(Self { child, _stdin: stdin, endpoint })
    }

    pub fn stop(&mut self) {
        self._stdin.take(); // closing stdin asks the Core to shut down
        for _ in 0..20 {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = self.child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_ready_line() {
        assert_eq!(
            parse_ready_line("T3_CORE_READY {\"port\":47321,\"token\":\"abc\"}\n"),
            Some(CoreEndpoint { port: 47321, token: "abc".into() })
        );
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
        assert_eq!(parse_secret_line("T3_SECRET_SET {\"name\":\"ANTHROPIC_API_KEY\",\"value\":\"x\"}"), None);
        assert_eq!(parse_secret_line("T3_SECRET_SET nope"), None);
        assert_eq!(parse_secret_line("T3_CORE_READY {\"port\":1,\"token\":\"a\"}"), None);
    }

    #[test]
    fn ignores_other_lines() {
        assert_eq!(parse_ready_line("[core] listening"), None);
        assert_eq!(parse_ready_line("T3_CORE_READY not-json"), None);
    }
}
