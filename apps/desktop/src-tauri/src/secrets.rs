//! Secrets live in the OS keychain: Windows Credential Manager on Windows.
//! The UI can set or delete a secret and ask whether it exists, but never read it back.
//! The Core gets the values as environment variables at start. It can save the few names in
//! CORE_WRITABLE (the APS refresh token) by printing a `T3_SECRET_SET` line on its stdout, which
//! only the Shell reads (core_process.rs).

const SERVICE: &str = "vn.t3lab.harness";

/// Only these names may be stored, so the UI cannot write arbitrary entries.
const ALLOWED: &[&str] = &["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "APS_CLIENT_SECRET", "APS_REFRESH_TOKEN"];

/// Names only the Core writes (tokens it gets from a sign-in). The UI may delete them, never set them.
const CORE_WRITABLE: &[&str] = &["APS_REFRESH_TOKEN"];

pub fn core_writable(name: &str) -> bool {
    CORE_WRITABLE.contains(&name)
}

/// What the UI may set: an allowed name that is not a token the Core owns.
pub fn set_from_ui(name: &str, value: &str) -> Result<(), String> {
    if core_writable(name) {
        return Err(format!("{name} is saved by the Core after a sign-in"));
    }
    set(name, value)
}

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
    fn the_ui_cannot_set_core_tokens() {
        assert!(core_writable("APS_REFRESH_TOKEN"));
        assert!(!core_writable("ANTHROPIC_API_KEY"));
        assert!(set_from_ui("APS_REFRESH_TOKEN", "x").unwrap_err().contains("saved by the Core"));
    }

    #[test]
    fn rejects_empty_values() {
        assert_eq!(set("ANTHROPIC_API_KEY", "  "), Err("The value is empty".to_string()));
    }
}
