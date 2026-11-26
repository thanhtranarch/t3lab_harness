//! Starts the Node Core as a child process and reads the one READY line it prints.

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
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

/// Dev: `node <repo>/apps/core/dist/main.js` (or T3_CORE_ENTRY).
/// Release: a bundled Node runtime and Core next to the exe (packaging comes in a later step).
fn core_command(app: &AppHandle) -> Result<Command, String> {
    let entry = match std::env::var("T3_CORE_ENTRY") {
        Ok(p) => PathBuf::from(p),
        Err(_) if cfg!(debug_assertions) => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../core/dist/main.js"),
        Err(_) => app
            .path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("core")
            .join("main.js"),
    };
    let node = std::env::var("T3_NODE").unwrap_or_else(|_| "node".to_string());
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
        if let Ok(dir) = app.path().app_local_data_dir() {
            cmd.env("T3_DATA_DIR", dir.join("data"));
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
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(ep) = parse_ready_line(&line) {
                    let _ = tx.send(ep);
                    break;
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
    fn ignores_other_lines() {
        assert_eq!(parse_ready_line("[core] listening"), None);
        assert_eq!(parse_ready_line("T3_CORE_READY not-json"), None);
    }
}
