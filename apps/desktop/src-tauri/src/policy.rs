//! The IT policy file, as far as the Shell needs it: the `updates` field (docs/it-deployment.md).
//!
//! The Core reads the whole file with the zod schema in packages/protocol/src/itPolicy.ts. The Shell
//! checks the same rules here, so a file the Core counts as broken (everything off) also turns
//! updates off in the Shell. Both sides are tested against packages/protocol/fixtures/it-policy-cases.json.

use serde_json::Value;
use std::path::{Path, PathBuf};

/// Every field the policy may have. The same list as IT_POLICY_FIELDS in packages/protocol.
#[allow(dead_code)] // Read by the tests, which compare it with the protocol.
pub const FIELDS: [&str; 40] = [
    "version",
    "contact",
    "maxMode",
    "autoApprove",
    "remoteClients",
    "lanListener",
    "externalAgents",
    "cliAccess",
    "extensions",
    "userTools",
    "codeMode",
    "mcpCatalog",
    "cloudProviders",
    "cloudFallback",
    "updates",
    "a2aPublish",
    "webConnector",
    "schedules",
    "proxy",
    "teamSync",
    "teamFolder",
    "teamsPosts",
    "teamsAutoPost",
    "teamsInbound",
    "agentTeams",
    "agentTeamMaxParallel",
    "packUpdates",
    "packFeed",
    "assistant",
    "assistantSources",
    "assistantCloud",
    "assistantPush",
    "localModel",
    "modelPacks",
    "modelPackSource",
    "desktopControl",
    "microsoftClientId",
    "microsoftTenant",
    "apsClientId",
    "features",
];

/// The keys `features` may have. The same list as POLICY_FEATURE_IDS in packages/protocol.
pub const FEATURE_KEYS: [&str; 22] = [
    "assistant.brief", "assistant.calendar", "assistant.team", "assistant.week", "assistant.quickAdd", "assistant.helpers", "assistant.ask", "assistant.updates",
    "assistant.closeAtSource", "assistant.chatTasks", "assistant.replyDraft",
    "assistant.inboxCards", "assistant.phoneToday", "learning", "batch", "knowledgePacks", "artifacts", "artifactScripts", "a2a", "groupChat", "router", "vectorMap",
];

/// The text the Core and the UI use for anything the policy turned off.
pub const POLICY_OFF: &str = "Turned off by your organization's policy.";

/// What the policy says about in-app updates.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Updates {
    /// No policy, or no limit: the user chooses.
    Any,
    /// No checks, downloads or installs (also a broken policy file).
    Off,
    /// Only this channel ("stable" or "beta").
    Only(&'static str),
}

fn on_off(v: &Value) -> bool {
    matches!(v.as_str(), Some("on" | "off"))
}

fn allow_list(v: &Value) -> bool {
    match v {
        Value::String(s) => s == "on" || s == "off",
        Value::Array(a) => {
            a.len() <= 500
                && a.iter().all(|x| x.as_str().map(str::trim).is_some_and(|s| !s.is_empty() && s.chars().count() <= 200))
        }
        _ => false,
    }
}

/// A GUID, 8-4-4-4-12 hex digits (MsClientIdSchema).
fn guid(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    parts.iter().map(|p| p.len()).eq([8, 4, 4, 4, 12]) && parts.iter().all(|p| p.bytes().all(|c| c.is_ascii_hexdigit()))
}

/// A domain name with at least two labels, the last one starting with a letter (MsPolicyTenantSchema).
fn domain(s: &str) -> bool {
    let labels: Vec<&str> = s.split('.').collect();
    s.len() <= 100
        && labels.len() >= 2
        && labels.iter().all(|l| {
            (1..=63).contains(&l.len()) && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
        && labels.last().is_some_and(|l| l.starts_with(|c: char| c.is_ascii_alphabetic()))
}

/// True when the text is a valid policy: the same rules as ItPolicySchema (strict object).
pub fn valid(v: &Value) -> bool {
    let Some(obj) = v.as_object() else { return false };
    obj.iter().all(|(k, v)| match k.as_str() {
        "version" => v.as_u64() == Some(1) && v.is_u64(),
        "contact" => v.as_str().is_some_and(|s| s.trim().chars().count() <= 500),
        "maxMode" => matches!(v.as_str(), Some("auto" | "accept-edits" | "ask" | "read-only" | "auto-approve" | "auto-writes")),
        "autoApprove" | "remoteClients" | "lanListener" | "cliAccess" | "extensions" | "userTools" | "codeMode" | "cloudFallback" | "a2aPublish" | "webConnector" | "schedules" | "teamsPosts" | "teamsAutoPost" | "teamsInbound" | "agentTeams" | "assistant" | "assistantCloud" | "assistantPush" | "localModel" | "desktopControl" => on_off(v),
        "agentTeamMaxParallel" => v.is_u64() && v.as_u64().is_some_and(|n| (1..=6).contains(&n)),
        "externalAgents" | "mcpCatalog" | "cloudProviders" | "assistantSources" | "modelPacks" => allow_list(v),
        "modelPackSource" => matches!(v.as_str(), Some("internet" | "share")),
        "updates" => matches!(v.as_str(), Some("on" | "off" | "stable" | "beta")),
        "proxy" => valid_proxy(v),
        "features" => v.as_object().is_some_and(|o| o.iter().all(|(k, v)| FEATURE_KEYS.contains(&k.as_str()) && on_off(v))),
        "teamSync" => matches!(v.as_str(), Some("on" | "off" | "follow")),
        "packUpdates" => matches!(v.as_str(), Some("on" | "off" | "auto")),
        "packFeed" | "teamFolder" => v.as_str().map(str::trim).is_some_and(|s| !s.is_empty() && s.chars().count() <= 1000),
        "microsoftClientId" => v.as_str().map(str::trim).is_some_and(guid),
        "microsoftTenant" => v.as_str().map(str::trim).is_some_and(|s| s == "organizations" || guid(s) || domain(s)),
        "apsClientId" => v.as_str().map(str::trim).is_some_and(|s| (8..=200).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')),
        _ => false,
    })
}

/// True for an http:// or https:// proxy address with a host and no path, query or fragment
/// (isProxyUrl in packages/protocol/src/network.ts).
pub fn is_proxy_url(s: &str) -> bool {
    let Ok(u) = tauri::Url::parse(s) else { return false };
    matches!(u.scheme(), "http" | "https")
        && u.host_str().is_some_and(|h| !h.is_empty())
        && (u.path().is_empty() || u.path() == "/")
        && u.query().is_none()
        && u.fragment().is_none()
}

/// The same rules as ProxySettingsSchema (strict object; a manual proxy needs an address).
pub fn valid_proxy(v: &Value) -> bool {
    let Some(obj) = v.as_object() else { return false };
    let entry_ok = |x: &Value| {
        x.as_str().map(str::trim).is_some_and(|s| {
            (1..=253).contains(&s.chars().count()) && !s.chars().any(|c| c.is_whitespace() || c == ',' || c == ';')
        })
    };
    let fields_ok = obj.iter().all(|(k, v)| match k.as_str() {
        "mode" => matches!(v.as_str(), Some("system" | "manual")),
        "url" => v.as_str().map(str::trim).is_some_and(|s| s.chars().count() <= 2000 && is_proxy_url(s)),
        "noProxy" => v.as_array().is_some_and(|a| a.len() <= 200 && a.iter().all(entry_ok)),
        "caFile" => v.as_str().map(str::trim).is_some_and(|s| (1..=1000).contains(&s.chars().count())),
        "systemCa" => v.is_boolean(),
        _ => false,
    });
    let mode = obj.get("mode").and_then(Value::as_str);
    fields_ok && mode.is_some() && (mode != Some("manual") || obj.contains_key("url"))
}

/// The policy's `proxy` object, when the file sets a valid one. A broken file keeps a valid proxy
/// (parseItPolicy does the same), so the PC still reaches what IT allows.
pub fn proxy_from_text(text: &str) -> Option<Value> {
    let v = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')).ok()?;
    let p = v.get("proxy")?;
    valid_proxy(p).then(|| p.clone())
}

/// The `proxy` of the policy in force: the machine file when it exists, else the per-user file.
pub fn proxy(machine: &Path, user: Option<&Path>) -> Option<Value> {
    for file in std::iter::once(machine).chain(user) {
        if file.exists() {
            return std::fs::read(file).ok().and_then(|b| proxy_from_text(&String::from_utf8_lossy(&b)));
        }
    }
    None
}

/// The updates rule of a policy file's text. A broken file turns updates off.
pub fn updates_from_text(text: &str) -> Updates {
    let Ok(v) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) else { return Updates::Off };
    if !valid(&v) {
        return Updates::Off;
    }
    match v.get("updates").and_then(Value::as_str) {
        Some("off") => Updates::Off,
        Some("stable") => Updates::Only("stable"),
        Some("beta") => Updates::Only("beta"),
        _ => Updates::Any,
    }
}

/// The machine-wide file: %ProgramData%\T3Lab\policy.json (Windows),
/// /Library/Application Support/T3Lab/policy.json (macOS) or /etc/t3lab/policy.json.
/// T3_POLICY_FILE replaces it in debug builds only: in a release build a user cannot turn the IT
/// policy off with an environment variable. The same rule as machinePolicyPath in
/// apps/core/src/policy/policy.ts (the Shell starts a release Core with T3_PACKAGED=1).
pub fn machine_path() -> PathBuf {
    machine_path_for(!cfg!(debug_assertions), std::env::var_os("T3_POLICY_FILE"))
}

/// `machine_path` with the build kind and the override given, for tests.
pub fn machine_path_for(release: bool, override_file: Option<std::ffi::OsString>) -> PathBuf {
    if let Some(p) = override_file.filter(|p| !p.is_empty() && !release) {
        return PathBuf::from(p);
    }
    if cfg!(windows) {
        let base = ["ProgramData", "PROGRAMDATA", "ALLUSERSPROFILE"]
            .iter()
            .find_map(|n| std::env::var_os(n).filter(|v| !v.is_empty()))
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
        return base.join("T3Lab").join("policy.json");
    }
    if cfg!(target_os = "macos") {
        return PathBuf::from("/Library/Application Support/T3Lab/policy.json");
    }
    PathBuf::from("/etc/t3lab/policy.json")
}

/// The machine file when it exists (it wins), else the per-user `policy.json` in the data folder.
pub fn updates(machine: &Path, user: Option<&Path>) -> Updates {
    for file in std::iter::once(machine).chain(user) {
        if file.exists() {
            return match std::fs::read(file) {
                Ok(bytes) => updates_from_text(&String::from_utf8_lossy(&bytes)),
                Err(_) => Updates::Off,
            };
        }
    }
    Updates::Any
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("../../../../packages/protocol/fixtures/it-policy-cases.json");

    #[test]
    fn the_same_cases_as_the_zod_schema() {
        let cases: Vec<Value> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() > 10);
        for c in cases {
            let name = c["name"].as_str().unwrap();
            let want = match c["updates"].as_str().unwrap() {
                "off" => Updates::Off,
                "stable" => Updates::Only("stable"),
                "beta" => Updates::Only("beta"),
                _ => Updates::Any,
            };
            assert_eq!(updates_from_text(c["text"].as_str().unwrap()), want, "case {name}");
            let parsed = serde_json::from_str::<Value>(c["text"].as_str().unwrap().trim_start_matches('\u{feff}')).ok();
            assert_eq!(!parsed.as_ref().is_some_and(valid), c["locked"].as_bool().unwrap(), "case {name} locked");
        }
    }

    #[test]
    fn the_field_list_matches_the_protocol() {
        let src = include_str!("../../../../packages/protocol/src/itPolicy.ts");
        for f in FIELDS {
            assert!(src.contains(&format!("\n    {f}: ")), "{f} is not in ItPolicySchema");
        }
        let in_schema = src.lines().filter(|l| l.starts_with("    ") && !l.starts_with("     ") && l.contains(": ") && l.trim_end().ends_with(".optional(),")).count();
        assert_eq!(in_schema, FIELDS.len());
    }

    #[test]
    fn the_feature_keys_match_the_protocol() {
        let src = include_str!("../../../../packages/protocol/src/itPolicy.ts");
        let list = src.split("POLICY_FEATURE_IDS = [").nth(1).and_then(|s| s.split(']').next()).unwrap();
        let ids: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
        assert_eq!(ids, FEATURE_KEYS);
    }

    #[test]
    fn agent_teams_on_or_off_and_a_whole_parallel_cap_from_1_to_6() {
        assert_eq!(FIELDS.len(), 40);
        assert!(FIELDS.ends_with(&["assistantCloud", "assistantPush", "localModel", "modelPacks", "modelPackSource", "desktopControl", "microsoftClientId", "microsoftTenant", "apsClientId", "features"]));
        let ok = |t: &str| valid(&serde_json::from_str::<Value>(t).unwrap());
        assert!(ok(r#"{"assistant":"off","assistantSources":["outlook","folder"],"assistantPush":"off","assistantCloud":"off"}"#) && !ok(r#"{"assistant":"follow"}"#));
        assert!(ok(r#"{"teamsAutoPost":"off"}"#) && !ok(r#"{"teamsAutoPost":"follow"}"#));
        assert!(ok(r#"{"teamsInbound":"off"}"#) && !ok(r#"{"teamsInbound":"follow"}"#));
        assert!(ok(r#"{"agentTeams":"off"}"#) && ok(r#"{"agentTeams":"on"}"#));
        assert!(!ok(r#"{"agentTeams":"follow"}"#));
        for n in 1..=6 {
            assert!(ok(&format!(r#"{{"agentTeamMaxParallel":{n}}}"#)), "{n}");
        }
        for bad in ["0", "7", "2.5", "-1", "\"3\"", "null"] {
            assert!(!ok(&format!(r#"{{"agentTeamMaxParallel":{bad}}}"#)), "{bad}");
        }
    }

    #[test]
    fn a_release_build_ignores_t3_policy_file() {
        let custom = std::ffi::OsString::from("C:/Users/u/no-policy.json");
        assert_eq!(machine_path_for(false, Some(custom.clone())), PathBuf::from("C:/Users/u/no-policy.json"));
        let machine = machine_path_for(true, Some(custom));
        assert_ne!(machine, PathBuf::from("C:/Users/u/no-policy.json"));
        assert_eq!(machine, machine_path_for(true, None));
        assert!(machine.ends_with("policy.json"));
        // An empty override counts as none in either build.
        assert_eq!(machine_path_for(false, Some(std::ffi::OsString::new())), machine);
    }

    #[test]
    fn machine_file_wins_and_missing_files_mean_no_limit() {
        let dir = std::env::temp_dir().join(format!("t3-policy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let machine = dir.join("machine.json");
        let user = dir.join("user.json");
        assert_eq!(updates(&machine, Some(&user)), Updates::Any);
        std::fs::write(&user, r#"{"updates":"beta"}"#).unwrap();
        assert_eq!(updates(&machine, Some(&user)), Updates::Only("beta"));
        std::fs::write(&machine, r#"{"updates":"off"}"#).unwrap();
        assert_eq!(updates(&machine, Some(&user)), Updates::Off);
        std::fs::write(&machine, "not json").unwrap();
        assert_eq!(updates(&machine, None), Updates::Off);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
