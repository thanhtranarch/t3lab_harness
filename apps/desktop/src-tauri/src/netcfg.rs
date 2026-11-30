//! Proxy and TLS settings for the updater (docs/it-deployment.md section 7).
//!
//! The Core keeps the user's settings in `<data>/network.json` (Settings → Network) and the proxy
//! password in the keychain as `T3_PROXY_PASSWORD`; the IT policy's `proxy` field wins over both.
//! The updater (tauri-plugin-updater, reqwest with rustls) already uses the system proxy
//! (HTTPS_PROXY / HTTP_PROXY, and the Windows and macOS proxy settings) and the OS certificate
//! store (rustls-platform-verifier). This adds what the user or IT set in the app: a manual proxy,
//! its no-proxy list and an extra root certificate file.

use serde_json::Value;
use std::path::Path;

/// The keychain name of the manual proxy's password (secrets.rs, CORE_WRITABLE).
pub const PROXY_PASSWORD: &str = "T3_PROXY_PASSWORD";

/// What the updater should do.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct UpdaterNet {
    /// The manual proxy (with the password put back), or None for the system proxy.
    pub proxy: Option<String>,
    /// True when the update host is on the no-proxy list of a manual proxy: connect directly.
    pub direct: bool,
    /// An extra root certificate file (PEM).
    pub ca_file: Option<String>,
}

/// Always reached directly: this PC (LOOPBACK_NO_PROXY in packages/protocol/src/network.ts).
const LOOPBACK: [&str; 4] = ["localhost", "127.0.0.1", "::1", "[::1]"];

fn entry(e: &str) -> (String, u16) {
    if let Some(rest) = e.strip_prefix('[') {
        if let Some((name, tail)) = rest.split_once(']') {
            let port = tail.strip_prefix(':').and_then(|p| p.parse().ok()).unwrap_or(0);
            return (name.to_string(), port);
        }
        return (e.to_string(), 0);
    }
    if e.matches(':').count() > 1 {
        return (e.to_string(), 0);
    }
    match e.rsplit_once(':') {
        Some((name, port)) if port.chars().all(|c| c.is_ascii_digit()) && !port.is_empty() => (name.to_string(), port.parse().unwrap_or(0)),
        _ => (e.to_string(), 0),
    }
}

/// The same rules as bypassesProxy in packages/protocol/src/network.ts (curl-like NO_PROXY).
pub fn bypasses(host: &str, port: u16, no_proxy: &[String]) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']').trim_end_matches('.').to_ascii_lowercase();
    LOOPBACK.iter().map(|s| s.to_string()).chain(no_proxy.iter().cloned()).any(|raw| {
        let e = raw.trim().to_ascii_lowercase();
        if e.is_empty() {
            return false;
        }
        if e == "*" {
            return true;
        }
        let (name, p) = entry(&e);
        if p != 0 && p != port {
            return false;
        }
        let domain = name.strip_prefix('*').unwrap_or(&name);
        let domain = domain.strip_prefix('.').unwrap_or(domain);
        !domain.is_empty() && (h == domain || h.ends_with(&format!(".{domain}")))
    })
}

/// Puts the keychain password back into `http://user@host:port`.
fn with_password(url: &str, password: Option<&str>) -> String {
    let (Some(pw), Ok(mut u)) = (password.filter(|p| !p.is_empty()), tauri::Url::parse(url)) else { return url.to_string() };
    if u.username().is_empty() || u.set_password(Some(pw)).is_err() {
        return url.to_string();
    }
    u.to_string()
}

/// The settings in force: the policy's `proxy`, else network.json (missing or broken: the system proxy).
pub fn settings(policy_proxy: Option<Value>, network_json: Option<&str>) -> (Value, bool) {
    if let Some(p) = policy_proxy {
        return (p, true);
    }
    let user = network_json
        .and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).ok())
        .filter(crate::policy::valid_proxy)
        .unwrap_or_else(|| serde_json::json!({ "mode": "system" }));
    (user, false)
}

/// What the updater does for `update_url`. `password` is the keychain's T3_PROXY_PASSWORD (only
/// used for the user's own settings: a policy proxy carries its own credentials).
pub fn for_updater(s: &Value, from_policy: bool, password: Option<&str>, update_url: &str) -> UpdaterNet {
    let ca_file = s.get("caFile").and_then(Value::as_str).map(str::trim).filter(|f| !f.is_empty()).map(String::from);
    if s.get("mode").and_then(Value::as_str) != Some("manual") {
        return UpdaterNet { proxy: None, direct: false, ca_file };
    }
    let Some(url) = s.get("url").and_then(Value::as_str).map(str::trim) else { return UpdaterNet { proxy: None, direct: false, ca_file } };
    let no_proxy: Vec<String> = s.get("noProxy").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let target = tauri::Url::parse(update_url).ok();
    let direct = target.as_ref().is_some_and(|t| bypasses(t.host_str().unwrap_or(""), t.port_or_known_default().unwrap_or(0), &no_proxy));
    let proxy = if direct { None } else { Some(with_password(url, if from_policy { None } else { password })) };
    UpdaterNet { proxy, direct, ca_file }
}

/// network.json in the data folder, when it can be read.
pub fn read_network_json(data_dir: Option<&Path>) -> Option<String> {
    data_dir.and_then(|d| std::fs::read_to_string(d.join("network.json")).ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn no_proxy_rules_match_the_protocol() {
        let list: Vec<String> = ["corp.example", "*.office.lan", ".intra", "build.example:8443", "10.1.2.3", "[fd00::1]:80"].iter().map(|s| s.to_string()).collect();
        assert!(bypasses("corp.example", 443, &list));
        assert!(bypasses("git.corp.example", 443, &list));
        assert!(!bypasses("notcorp.example", 443, &list));
        assert!(bypasses("srv.office.lan", 80, &list));
        assert!(bypasses("wiki.intra", 80, &list));
        assert!(bypasses("build.example", 8443, &list));
        assert!(!bypasses("build.example", 443, &list));
        assert!(bypasses("10.1.2.3", 80, &list));
        assert!(bypasses("[fd00::1]", 80, &list));
        assert!(!bypasses("fd00::1", 81, &list));
        assert!(!bypasses("api.anthropic.com", 443, &list));
        assert!(bypasses("localhost", 11434, &[]));
        assert!(bypasses("127.0.0.1", 1, &[]));
        assert!(bypasses("anything.example", 1, &["*".into()]));
    }

    #[test]
    fn the_policy_wins_and_the_user_password_is_put_back() {
        let user = r#"{"mode":"manual","url":"http://alice@proxy.example.com:8080","noProxy":["dl.example.test"],"caFile":"/etc/corp.pem"}"#;
        let (s, managed) = settings(None, Some(user));
        assert!(!managed);
        let n = for_updater(&s, managed, Some("s3cret"), "https://downloads.example.org/latest.json");
        assert_eq!(n.proxy.as_deref(), Some("http://alice:s3cret@proxy.example.com:8080/"));
        assert_eq!(n.ca_file.as_deref(), Some("/etc/corp.pem"));
        // The update host is on the no-proxy list: direct.
        let n = for_updater(&s, managed, Some("s3cret"), "https://dl.example.test/latest.json");
        assert!(n.direct && n.proxy.is_none());

        let (s, managed) = settings(Some(json!({ "mode": "manual", "url": "http://it:pw@proxy.corp:3128" })), Some(user));
        assert!(managed);
        let n = for_updater(&s, managed, Some("s3cret"), "https://downloads.example.org/latest.json");
        assert_eq!(n.proxy.as_deref(), Some("http://it:pw@proxy.corp:3128"));
        assert_eq!(n.ca_file, None);
    }

    #[test]
    fn system_mode_and_broken_files_leave_the_system_proxy() {
        let (s, _) = settings(None, None);
        assert_eq!(for_updater(&s, false, None, "https://x.example/latest.json"), UpdaterNet::default());
        let (s, _) = settings(None, Some("{ broken"));
        assert_eq!(for_updater(&s, false, None, "https://x.example/latest.json"), UpdaterNet::default());
        let (s, _) = settings(None, Some(r#"{"mode":"manual"}"#));
        assert_eq!(for_updater(&s, false, None, "https://x.example/latest.json"), UpdaterNet::default());
        let (s, _) = settings(None, Some(r#"{"mode":"system","caFile":"C:\\corp.pem","systemCa":true}"#));
        assert_eq!(for_updater(&s, false, None, "https://x.example/latest.json").ca_file.as_deref(), Some("C:\\corp.pem"));
    }
}
