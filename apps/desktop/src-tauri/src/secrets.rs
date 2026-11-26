//! Secrets live in the OS keychain: Windows Credential Manager on Windows.
//! The UI can set or delete a secret and ask whether it exists, but never read it back.
//! The Core will ask for values over a private pipe (not built yet).

const SERVICE: &str = "vn.t3lab.harness";

/// Only these names may be stored, so the UI cannot write arbitrary entries.
const ALLOWED: &[&str] = &["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "APS_CLIENT_SECRET"];

fn entry(name: &str) -> Result<keyring::Entry, String> {
    if !ALLOWED.contains(&name) {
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

pub fn allowed() -> &'static [&'static str] {
    ALLOWED
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unknown_names() {
        assert!(entry("PATH").is_err());
        assert!(set("SOMETHING_ELSE", "x").is_err());
    }

    #[test]
    fn rejects_empty_values() {
        assert_eq!(set("ANTHROPIC_API_KEY", "  "), Err("The value is empty".to_string()));
    }
}
