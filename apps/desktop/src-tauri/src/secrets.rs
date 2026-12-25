//! Secrets live in the OS keychain: Windows Credential Manager, the macOS Keychain, or the Secret
//! Service on Linux (GNOME Keyring, KWallet); without a Secret Service on Linux, saving a key fails with a message.
//! The UI can set or delete a secret and ask whether it exists, but never read it back.
//! The Core gets the values as environment variables at start. It can save the few names in
//! CORE_WRITABLE (the APS refresh token, the proxy password of Settings → Network) by printing a `T3_SECRET_SET` line on its stdout, which
//! only the Shell reads (core_process.rs).
//!
//! Keys of custom model servers (docs/architecture.md 4.5) are stored as `T3_SERVER_KEY_<ID>`,
//! the name the Core gives each server (`keyRefFor` in apps/core/src/providers/servers.ts). They
//! are never written to accounts.json; at start the Shell reads the server ids from that file
//! and hands each key that exists to the Core as an environment variable.
//!
//! Keys of remote A2A agents (docs/architecture.md 5.2) work the same way: `T3_A2A_KEY_<ID>`
//! (`a2aKeyRef` in packages/protocol/src/a2a.ts), with the ids read from a2a-agents.json.
//!
//! Keys of Builder tools are stored as `T3_TOOL_KEY_<TOOL>__<NAME>` (`userToolKeyRef` in
//! packages/protocol/src/userTools.ts). They are never written to user-tools.json; at start the
//! Shell reads the tool ids and key names from that file and hands each key that exists to the Core.
//!
//! Microsoft Teams webhook URLs (one per project) are stored as `T3_TEAMS_HOOK_<PROJECT>`
//! (`teamsWebhookKeyRef` in packages/protocol/src/teamsCard.ts), with the project ids read from teams.json.
//!
//! Teams outgoing-webhook keys (questions from a channel, roadmap TM06) are stored as
//! `T3_TEAMS_OUT_<PROJECT>` (`teamsOutgoingKeyRef` in packages/protocol/src/teamsInbound.ts). Only
//! the Core writes them (a `T3_SECRET_SET` line after the user saved one in Connections → Teams);
//! the project ids are read from the `outgoing` list of teams.json.

use std::path::Path;

const SERVICE: &str = "vn.t3lab.harness";

/// Only these names may be stored, so the UI cannot write arbitrary entries.
const ALLOWED: &[&str] = &[
    "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY", "APS_CLIENT_SECRET", "APS_REFRESH_TOKEN", "T3_PROXY_PASSWORD",
    "T3_CHATGPT_REFRESH_TOKEN", "T3_MS_REFRESH_TOKEN",
];
const CLOUD_KEY_PREFIX: &str = "T3_CLOUD_KEY_";
const CLOUD_KEYS: &[&str] = &[
    "T3_BEDROCK_ACCESS_KEY_ID", "T3_BEDROCK_SECRET_ACCESS_KEY",
    "T3_BEDROCK_SESSION_TOKEN", "T3_BEDROCK_SESSION_TOKEN_2", "T3_BEDROCK_SESSION_TOKEN_3", "T3_BEDROCK_SESSION_TOKEN_4",
    "T3_VERTEX_PRIVATE_KEY", "T3_VERTEX_PRIVATE_KEY_2", "T3_VERTEX_PRIVATE_KEY_3", "T3_VERTEX_PRIVATE_KEY_4",
    "T3_AZURE_CLIENT_SECRET",
];

/// Names only the Core writes (tokens it gets from a sign-in). The UI may delete them, never set them.
/// `T3_CHATGPT_REFRESH_TOKEN` is the rotating refresh token of "Sign in with ChatGPT" (T50,
/// apps/core/src/providers/chatgptAuth.ts); the Core sends it only once a client id is configured.
/// `T3_MS_REFRESH_TOKEN` is the Microsoft 365 (Entra work account) refresh token of the assistant's
/// Outlook source and phone pairing (apps/core/src/microsoft/auth.ts, BA12).
const CORE_WRITABLE: &[&str] = &["APS_REFRESH_TOKEN", "T3_PROXY_PASSWORD", "T3_CHATGPT_REFRESH_TOKEN", "T3_MS_REFRESH_TOKEN"];

/// Prefix of the sign-in (OAuth client and tokens, one JSON value) of a URL extension that uses
/// OAuth, such as the Revizto MCP server. The Core writes it after a sign-in
/// (apps/core/src/tools/mcpOAuth.ts); the rest is the extension id upper-cased, 1 to 40 of A-Z, 0-9 and `_`.
pub const MCP_OAUTH_PREFIX: &str = "T3_MCP_OAUTH_";

/// A name of the form `T3_MCP_OAUTH_<ID>`.
pub fn is_mcp_oauth(name: &str) -> bool {
    name.strip_prefix(MCP_OAUTH_PREFIX).is_some_and(|rest| {
        (1..=40).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    })
}

/// The keychain name of an extension's sign-in, as the Core computes it: `revizto-eu` → `T3_MCP_OAUTH_REVIZTO_EU`.
pub fn mcp_oauth_ref(id: &str) -> String {
    let mapped: String = id.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect();
    format!("{MCP_OAUTH_PREFIX}{mapped}")
}

/// The sign-in names of the `oauth` extensions in extensions.json (`{"extensions":[{"id":..,"oauth":true}]}`) and of the connected
/// remote catalogue entries in mcp-catalog.json (`{"connected":[{"id":..,"oauth":true}]}`). A broken file gives none.
pub fn mcp_oauth_names(json: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else { return vec![] };
    let Some(list) = v.get("extensions").or_else(|| v.get("connected")).and_then(|s| s.as_array()) else { return vec![] };
    list.iter()
        .filter(|e| e.get("oauth").and_then(|x| x.as_bool()) == Some(true))
        .filter_map(|e| e.get("id")?.as_str())
        .map(mcp_oauth_ref)
        .filter(|n| is_mcp_oauth(n))
        .collect()
}

/// Prefix of a custom server's key. The rest is 1 to 64 of A-Z, 0-9 and `_`.
pub const SERVER_KEY_PREFIX: &str = "T3_SERVER_KEY_";

/// Prefix of a remote A2A agent's key. The rest is 1 to 64 of A-Z, 0-9 and `_`.
pub const A2A_KEY_PREFIX: &str = "T3_A2A_KEY_";

/// A name of the form `T3_A2A_KEY_<ID>`.
pub fn is_a2a_key(name: &str) -> bool {
    name.strip_prefix(A2A_KEY_PREFIX).is_some_and(|rest| {
        (1..=64).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    })
}

/// The keychain name of a remote agent's key, as the Core computes it: `a2a-checker-1a2b` → `T3_A2A_KEY_CHECKER_1A2B`.
pub fn a2a_key_ref(id: &str) -> String {
    let rest = id.strip_prefix("a2a-").unwrap_or(id);
    let mapped: String = rest.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect();
    format!("{A2A_KEY_PREFIX}{mapped}")
}

/// The key names of the remote agents in a2a-agents.json (`{"agents":[{"id":"a2a-..."}]}`). A broken file gives none.
pub fn a2a_key_names(agents_json: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(agents_json) else { return vec![] };
    let Some(list) = v.get("agents").and_then(|s| s.as_array()) else { return vec![] };
    list.iter()
        .filter_map(|s| s.get("id")?.as_str())
        .filter(|id| id.starts_with("a2a-") && id.len() <= 64)
        .map(a2a_key_ref)
        .filter(|n| is_a2a_key(n))
        .collect()
}

/// Prefix of a project's Teams webhook URL. The rest is 1 to 64 of A-Z, 0-9 and `_`.
pub const TEAMS_HOOK_PREFIX: &str = "T3_TEAMS_HOOK_";

/// A name of the form `T3_TEAMS_HOOK_<PROJECT>`.
pub fn is_teams_hook(name: &str) -> bool {
    name.strip_prefix(TEAMS_HOOK_PREFIX).is_some_and(|rest| {
        (1..=64).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    })
}

/// The keychain name of a project's webhook URL, as the Core computes it: `proj_01jabc` → `T3_TEAMS_HOOK_01JABC`.
pub fn teams_hook_ref(project_id: &str) -> String {
    let rest = project_id.strip_prefix("proj_").unwrap_or(project_id);
    let mapped: String = rest.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).take(64).collect();
    format!("{TEAMS_HOOK_PREFIX}{mapped}")
}

/// Prefix of a project's Teams outgoing-webhook key. The rest is 1 to 64 of A-Z, 0-9 and `_`.
pub const TEAMS_OUT_PREFIX: &str = "T3_TEAMS_OUT_";

/// A name of the form `T3_TEAMS_OUT_<PROJECT>`.
pub fn is_teams_out(name: &str) -> bool {
    name.strip_prefix(TEAMS_OUT_PREFIX).is_some_and(|rest| {
        (1..=64).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    })
}

/// The keychain name of a project's outgoing-webhook key, as the Core computes it: `proj_01jabc` → `T3_TEAMS_OUT_01JABC`.
pub fn teams_out_ref(project_id: &str) -> String {
    let rest = project_id.strip_prefix("proj_").unwrap_or(project_id);
    let mapped: String = rest.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).take(64).collect();
    format!("{TEAMS_OUT_PREFIX}{mapped}")
}

/// The outgoing-webhook key names of the projects in teams.json (`{"outgoing":[{"projectId":"proj_..."}]}`). A broken file gives none.
pub fn teams_out_names(teams_json: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(teams_json) else { return vec![] };
    let Some(list) = v.get("outgoing").and_then(|s| s.as_array()) else { return vec![] };
    list.iter()
        .filter_map(|s| s.get("projectId")?.as_str())
        .filter(|id| id.len() <= 100)
        .map(teams_out_ref)
        .filter(|n| is_teams_out(n))
        .collect()
}

/// The webhook names of the projects in teams.json (`{"webhooks":[{"projectId":"proj_..."}]}`). A broken file gives none.
pub fn teams_hook_names(teams_json: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(teams_json) else { return vec![] };
    let Some(list) = v.get("webhooks").and_then(|s| s.as_array()) else { return vec![] };
    list.iter()
        .filter_map(|s| s.get("projectId")?.as_str())
        .filter(|id| id.len() <= 100)
        .map(teams_hook_ref)
        .filter(|n| is_teams_hook(n))
        .collect()
}

/// A name of the form `T3_SERVER_KEY_<ID>`.
pub fn is_server_key(name: &str) -> bool {
    name.strip_prefix(SERVER_KEY_PREFIX).is_some_and(|rest| {
        (1..=64).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    })
}

/// Prefix of a Builder tool's key: `T3_TOOL_KEY_<TOOL>__<NAME>`.
pub const TOOL_KEY_PREFIX: &str = "T3_TOOL_KEY_";

fn is_tool_part(s: &str, max: usize) -> bool {
    (1..=max).contains(&s.len())
        && s.bytes().next().is_some_and(|b| b.is_ascii_uppercase())
        && s.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
}

/// A name of the form `T3_TOOL_KEY_<TOOL>__<NAME>` (tool id upper-cased, both at most 40).
pub fn is_tool_key(name: &str) -> bool {
    name.strip_prefix(TOOL_KEY_PREFIX)
        .and_then(|rest| rest.split_once("__"))
        .is_some_and(|(tool, key)| is_tool_part(tool, 40) && is_tool_part(key, 40))
}

/// The key names of the tools in user-tools.json (`{"tools":[{"def":{"id":..,"secrets":[..]}}]}`). A broken file gives none.
pub fn tool_key_names(user_tools_json: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(user_tools_json) else { return vec![] };
    let Some(list) = v.get("tools").and_then(|s| s.as_array()) else { return vec![] };
    let mut out = vec![];
    for t in list {
        let Some(def) = t.get("def") else { continue };
        let Some(id) = def.get("id").and_then(|x| x.as_str()) else { continue };
        let Some(secrets) = def.get("secrets").and_then(|x| x.as_array()) else { continue };
        for name in secrets.iter().filter_map(|x| x.as_str()) {
            let full = format!("{TOOL_KEY_PREFIX}{}__{name}", id.to_ascii_uppercase());
            if is_tool_key(&full) {
                out.push(full);
            }
        }
    }
    out
}

/// A name the keychain may hold: a fixed one, a custom server's key, a Builder tool's key, a remote A2A agent's key or a Teams webhook URL.
pub fn is_allowed(name: &str) -> bool {
    ALLOWED.contains(&name) || CLOUD_KEYS.contains(&name)
        || name.strip_suffix("_ALT").is_some_and(|base| CLOUD_KEYS.contains(&base))
        || is_cloud_key(name) || is_server_key(name) || is_tool_key(name) || is_a2a_key(name) || is_teams_hook(name)
        || is_mcp_oauth(name) || is_teams_out(name)
}

fn valid_cloud_ref(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|c| c.is_ascii_digit() || (b'A'..=b'F').contains(&c))
}

fn is_cloud_key(name: &str) -> bool {
    name.strip_prefix(CLOUD_KEY_PREFIX)
        .and_then(|key| key.split_once('_'))
        .is_some_and(|(reference, base)| valid_cloud_ref(reference) && CLOUD_KEYS.contains(&base))
}

/// Each provider now publishes its own atomic settings file. Older installations
/// may still have settings in the shared file until the connection is edited.
pub fn cloud_settings(dir: &Path) -> Vec<serde_json::Value> {
    const KINDS: &[&str] = &["bedrock", "vertex", "azure"];
    let read = |filename: &str| -> Option<serde_json::Value> {
        match std::fs::read_to_string(dir.join(filename)) {
            Ok(contents) => Some(serde_json::from_str(&contents).unwrap_or_default()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(_) => Some(serde_json::Value::Null),
        }
    };
    let legacy = read("cloud-providers.json");
    KINDS.iter().filter_map(|kind| {
        let entry = read(&format!("cloud-providers.{kind}.json")).or_else(|| {
            legacy.as_ref()?.as_array()?.iter()
                .rev().find(|entry| entry.get("kind").and_then(|value| value.as_str()) == Some(*kind))
                .cloned()
        })?;
        (entry.get("kind").and_then(|value| value.as_str()) == Some(*kind)).then_some(entry)
    }).collect()
}

pub fn cloud_key_names(settings: &[serde_json::Value]) -> Vec<String> {
    settings.iter().flat_map(|entry| {
        let Some(kind) = entry.get("kind").and_then(|value| value.as_str()) else { return vec![] };
        let Some(reference) = entry.get("credentialRef").and_then(|value| value.as_str()).filter(|r| valid_cloud_ref(r)) else {
            return vec![];
        };
        let prefix = format!("T3_{}_", kind.to_ascii_uppercase());
        CLOUD_KEYS.iter().filter(|base| base.starts_with(&prefix))
            .map(|base| format!("{CLOUD_KEY_PREFIX}{reference}_{base}")).collect()
    }).collect()
}

/// The keychain name of a server's key, as the Core computes it: `srv-office-gpu-1a2b` → `T3_SERVER_KEY_OFFICE_GPU_1A2B`.
pub fn server_key_ref(id: &str) -> String {
    let rest = id.strip_prefix("srv-").unwrap_or(id);
    let mapped: String = rest.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect();
    format!("{SERVER_KEY_PREFIX}{mapped}")
}

/// The key names of the servers in accounts.json (`{"servers":[{"id":"srv-..."}]}`). A broken file gives none.
pub fn server_key_names(accounts_json: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(accounts_json) else { return vec![] };
    let Some(list) = v.get("servers").and_then(|s| s.as_array()) else { return vec![] };
    list.iter()
        .filter_map(|s| s.get("id")?.as_str())
        .filter(|id| id.starts_with("srv-") && id.len() <= 64)
        .map(server_key_ref)
        .filter(|n| is_server_key(n))
        .collect()
}

pub fn core_writable(name: &str) -> bool {
    CORE_WRITABLE.contains(&name) || is_mcp_oauth(name) || is_teams_out(name)
}

/// What the UI may set: an allowed name that is not a token the Core owns.
pub fn set_from_ui(name: &str, value: &str) -> Result<(), String> {
    if core_writable(name) {
        return Err(format!("{name} is saved by the Core after a sign-in"));
    }
    set(name, value)
}

fn entry(name: &str) -> Result<keyring::Entry, String> {
    if !is_allowed(name) {
        return Err(format!("Unknown secret name: {name}"));
    }
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

pub fn set(name: &str, value: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err("The value is empty".into());
    }
    entry(name)?.set_password(value).map_err(|e| e.to_string())
}

pub fn exists(name: &str) -> Result<bool, String> {
    match entry(name)?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

/// Used by the Shell itself to hand keys to the Core at start-up.
pub fn get(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok()
}

pub fn delete(name: &str) -> Result<(), String> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn startup_names() -> impl Iterator<Item = String> {
    ALLOWED.iter().chain(CLOUD_KEYS).map(|name| name.to_string())
        .chain(CLOUD_KEYS.iter().map(|name| format!("{name}_ALT")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_cloud_provider_credentials_from_the_ui() {
        for name in ["T3_BEDROCK_ACCESS_KEY_ID", "T3_BEDROCK_SECRET_ACCESS_KEY", "T3_BEDROCK_SESSION_TOKEN_4",
            "T3_VERTEX_PRIVATE_KEY", "T3_VERTEX_PRIVATE_KEY_4", "T3_AZURE_CLIENT_SECRET"] {
            assert!(is_allowed(name));
            assert!(!core_writable(name));
            let alternate = format!("{name}_ALT");
            assert!(is_allowed(&alternate));
            assert!(startup_names().any(|key| key == alternate));
        }
        assert!(!is_allowed("T3_VERTEX_PRIVATE_KEY_5"));
        assert!(!is_allowed("T3_AZURE_TENANT"));
        assert!(!is_allowed("APS_REFRESH_TOKEN_ALT"));
    }

    #[test]
    fn cloud_key_names_follow_the_committed_reference() {
        let reference = "A".repeat(32);
        let settings = [serde_json::json!({ "kind": "azure", "credentialRef": reference })];
        let expected = format!("T3_CLOUD_KEY_{reference}_T3_AZURE_CLIENT_SECRET");
        assert_eq!(cloud_key_names(&settings), vec![expected.clone()]);
        assert!(is_allowed(&expected));
        assert!(!is_allowed(&format!("T3_CLOUD_KEY_{reference}_APS_REFRESH_TOKEN")));
        assert!(!is_allowed("T3_CLOUD_KEY_BAD_T3_AZURE_CLIENT_SECRET"));
    }

    #[test]
    fn mcp_oauth_names_come_from_oauth_extensions_only() {
        let json = r#"{"extensions":[{"id":"revizto-eu","oauth":true},{"id":"local","url":"http://x"},{"id":"bad id!","oauth":true}]}"#;
        assert_eq!(mcp_oauth_names(json), vec!["T3_MCP_OAUTH_REVIZTO_EU".to_string(), "T3_MCP_OAUTH_BAD_ID_".to_string()]);
        assert!(is_allowed("T3_MCP_OAUTH_REVIZTO_EU"));
        assert!(core_writable("T3_MCP_OAUTH_REVIZTO_EU"));
        assert!(set_from_ui("T3_MCP_OAUTH_REVIZTO_EU", "x").is_err());
        assert!(!is_mcp_oauth("T3_MCP_OAUTH_"));
        assert!(!is_mcp_oauth("T3_MCP_OAUTH_lower"));
        assert!(mcp_oauth_names("not json").is_empty());
        let catalog = r#"{"connected":[{"id":"remote-demo","oauth":true},{"id":"git"}]}"#;
        assert_eq!(mcp_oauth_names(catalog), vec!["T3_MCP_OAUTH_REMOTE_DEMO".to_string()]);
    }

    #[test]
    fn rejects_unknown_names() {
        assert!(entry("PATH").is_err());
        assert!(set("SOMETHING_ELSE", "x").is_err());
    }

    #[test]
    fn the_ui_cannot_set_core_tokens() {
        assert!(core_writable("APS_REFRESH_TOKEN"));
        assert!(!core_writable("ANTHROPIC_API_KEY"));
        assert!(set_from_ui("APS_REFRESH_TOKEN", "x").unwrap_err().contains("saved by the Core"));
    }

    #[test]
    fn the_microsoft_refresh_token_is_core_writable_and_handed_back_at_start() {
        assert!(is_allowed("T3_MS_REFRESH_TOKEN"));
        assert!(core_writable("T3_MS_REFRESH_TOKEN"));
        assert!(set_from_ui("T3_MS_REFRESH_TOKEN", "x").unwrap_err().contains("saved by the Core"));
        assert!(startup_names().any(|n| n == "T3_MS_REFRESH_TOKEN"));
    }

    #[test]
    fn the_chatgpt_refresh_token_is_core_writable_and_handed_back_at_start() {
        assert!(is_allowed("T3_CHATGPT_REFRESH_TOKEN"));
        assert!(core_writable("T3_CHATGPT_REFRESH_TOKEN"));
        assert!(set_from_ui("T3_CHATGPT_REFRESH_TOKEN", "x").unwrap_err().contains("saved by the Core"));
        assert!(startup_names().any(|n| n == "T3_CHATGPT_REFRESH_TOKEN"));
    }

    #[test]
    fn allows_server_keys_by_pattern_only() {
        assert!(is_allowed("T3_SERVER_KEY_OFFICE_GPU_1A2B"));
        assert!(is_server_key("T3_SERVER_KEY_X"));
        assert!(!is_allowed("T3_SERVER_KEY_"));
        assert!(!is_allowed("T3_SERVER_KEY_lower"));
        assert!(!is_allowed("T3_SERVER_KEY_A-B"));
        assert!(!is_allowed(&format!("T3_SERVER_KEY_{}", "A".repeat(65))));
        assert!(!is_allowed("SERVER_KEY_X"));
        assert!(!is_allowed("PATH"));
        // The UI may set them (they are typed by the user), the Core may not.
        assert!(!core_writable("T3_SERVER_KEY_X"));
    }

    #[test]
    fn computes_server_key_names_like_the_core() {
        assert_eq!(server_key_ref("srv-office-gpu-1a2b"), "T3_SERVER_KEY_OFFICE_GPU_1A2B");
        let json = r#"{"version":1,"servers":[{"id":"srv-office-gpu-1a2b","label":"GPU"},{"id":"evil"},{"label":"no id"},{"id":"srv-lm-studio-00ff"}]}"#;
        assert_eq!(server_key_names(json), vec!["T3_SERVER_KEY_OFFICE_GPU_1A2B", "T3_SERVER_KEY_LM_STUDIO_00FF"]);
        assert!(server_key_names("not json").is_empty());
        assert!(server_key_names("{\"servers\":3}").is_empty());
    }

    #[test]
    fn allows_a2a_keys_by_pattern_and_reads_ids_like_the_core() {
        assert!(is_allowed("T3_A2A_KEY_CHECKER_1A2B"));
        assert!(!is_allowed("T3_A2A_KEY_"));
        assert!(!is_allowed("T3_A2A_KEY_lower"));
        assert!(!is_allowed(&format!("T3_A2A_KEY_{}", "A".repeat(65))));
        assert!(!core_writable("T3_A2A_KEY_X"));
        assert_eq!(a2a_key_ref("a2a-checker-1a2b"), "T3_A2A_KEY_CHECKER_1A2B");
        let json = r#"{"version":1,"agents":[{"id":"a2a-checker-1a2b"},{"id":"srv-x"},{"name":"no id"},{"id":"a2a-office-ffff"}],"contexts":{}}"#;
        assert_eq!(a2a_key_names(json), vec!["T3_A2A_KEY_CHECKER_1A2B", "T3_A2A_KEY_OFFICE_FFFF"]);
        assert!(a2a_key_names("not json").is_empty());
        assert!(a2a_key_names("{\"agents\":3}").is_empty());
    }

    #[test]
    fn teams_outgoing_keys_are_core_writable_and_read_from_the_outgoing_list() {
        assert!(is_allowed("T3_TEAMS_OUT_01JABC"));
        assert!(core_writable("T3_TEAMS_OUT_01JABC"));
        assert!(set_from_ui("T3_TEAMS_OUT_01JABC", "x").is_err());
        assert!(!is_teams_out("T3_TEAMS_OUT_"));
        assert!(!is_teams_out("T3_TEAMS_OUT_lower"));
        assert_eq!(teams_out_ref("proj_01jabc-x"), "T3_TEAMS_OUT_01JABC_X");
        let json = r#"{"version":1,"webhooks":[{"projectId":"proj_aa"}],"outgoing":[{"projectId":"proj_01jabc"},{"nope":1}]}"#;
        assert_eq!(teams_out_names(json), vec!["T3_TEAMS_OUT_01JABC".to_string()]);
        assert_eq!(teams_hook_names(json), vec!["T3_TEAMS_HOOK_AA".to_string()]);
        assert!(teams_out_names("not json").is_empty());
        assert!(teams_out_names(r#"{"webhooks":[]}"#).is_empty());
    }

    #[test]
    fn allows_teams_hooks_by_pattern_and_reads_project_ids_like_the_core() {
        assert!(is_allowed("T3_TEAMS_HOOK_01JABC"));
        assert!(!is_allowed("T3_TEAMS_HOOK_"));
        assert!(!is_allowed("T3_TEAMS_HOOK_lower"));
        assert!(!core_writable("T3_TEAMS_HOOK_01JABC"));
        assert_eq!(teams_hook_ref("proj_01jabc"), "T3_TEAMS_HOOK_01JABC");
        let json = r#"{"version":1,"webhooks":[{"projectId":"proj_01jabc","host":"x.logic.azure.com"},{"host":"no id"},{"projectId":"proj_01jdef"}]}"#;
        assert_eq!(teams_hook_names(json), vec!["T3_TEAMS_HOOK_01JABC", "T3_TEAMS_HOOK_01JDEF"]);
        assert!(teams_hook_names("not json").is_empty());
    }

    #[test]
    fn allows_tool_keys_by_pattern_only() {
        assert!(is_allowed("T3_TOOL_KEY_WEATHER__API_KEY"));
        assert!(is_allowed("T3_TOOL_KEY_MY_TOOL_2__TOKEN"));
        assert!(!is_allowed("T3_TOOL_KEY_WEATHER"));
        assert!(!is_allowed("T3_TOOL_KEY___API_KEY"));
        assert!(!is_allowed("T3_TOOL_KEY_weather__API_KEY"));
        assert!(!is_allowed("T3_TOOL_KEY_WEATHER__api"));
        assert!(!is_allowed(&format!("T3_TOOL_KEY_{}__KEY", "A".repeat(41))));
    }

    #[test]
    fn computes_tool_key_names_like_the_core() {
        let json = r#"{"tools":[{"def":{"id":"weather","secrets":["API_KEY","TOKEN"]}},{"def":{"id":"calc","secrets":[]}},{"def":{"id":"bad id","secrets":["X"]}},{"nope":1}]}"#;
        assert_eq!(tool_key_names(json), vec!["T3_TOOL_KEY_WEATHER__API_KEY", "T3_TOOL_KEY_WEATHER__TOKEN"]);
        assert!(tool_key_names("not json").is_empty());
    }

    #[test]
    fn rejects_empty_values() {
        assert_eq!(set("ANTHROPIC_API_KEY", "  "), Err("The value is empty".to_string()));
    }
}
