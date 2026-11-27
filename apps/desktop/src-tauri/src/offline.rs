//! Offline pack (docs/release.md "Offline pack", docs/architecture.md 10.2): a folder or zip that
//! an office without internet uses to install or update the app.
//!
//! Layout (scripts/offline-pack.mjs):
//!   offline.json                    format, version, channel, the installer's path
//!   SHA256SUMS.txt                  every file of the pack with its SHA-256
//!   SHA256SUMS.txt.sig              updater (minisign) signature of SHA256SUMS.txt
//!   installer/<setup>.exe (+ .sig)  the NSIS installer and its updater signature (signed version)
//!   addins/…                        Revit add-in and AutoCAD plug-in zips (manual install)
//!   knowledge/…                     wheels, Python and model files for the knowledge worker
//!
//! Checks, all before anything runs: SHA256SUMS.txt is signed with the app's updater key;
//! every listed file has its hash and nothing in the pack is unlisted; the installer's own
//! signature verifies and was made for the pack's version; that version is newer than the app
//! (never a downgrade). Then `knowledge/` is copied to `<data>/offline/` for the Core, and the
//! installer runs per user in passive mode, like an online update.

use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

pub const PACK_FORMAT: &str = "t3lab-offline-pack";
pub const SUMS: &str = "SHA256SUMS.txt";

#[derive(Debug, Deserialize)]
struct PackManifest {
    format: String,
    version: String,
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    created: Option<String>,
    installer: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PackInfo {
    pub version: String,
    pub channel: String,
    pub created: Option<String>,
    pub files: usize,
    pub bytes: u64,
    /// The installer is newer than the running app, so Install will run it.
    pub newer: bool,
    /// Files for the knowledge worker (wheels, Python, model files) the Core can use offline.
    pub knowledge_files: usize,
    pub addins: Vec<String>,
    /// The folder that was checked (the extracted zip, or the folder picked).
    pub dir: String,
}

fn b64_text(s: &str) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(s.trim()).map_err(|e| format!("not base64: {e}"))?;
    String::from_utf8(bytes).map_err(|_| "not UTF-8".to_string())
}

/// Verifies a Tauri updater signature (base64 of a minisign signature) with the updater public
/// key (base64 of a minisign public key). Returns the version in the trusted comment, if any.
pub fn verify_minisign(data: &[u8], signature_b64: &str, pubkey_b64: &str) -> Result<Option<String>, String> {
    let pk = PublicKey::decode(&b64_text(pubkey_b64).map_err(|e| format!("Bad updater public key: {e}"))?).map_err(|e| format!("Bad updater public key: {e}"))?;
    let sig = Signature::decode(&b64_text(signature_b64).map_err(|e| format!("Bad signature: {e}"))?).map_err(|e| format!("Bad signature: {e}"))?;
    pk.verify(data, &sig, true).map_err(|_| "The signature does not match the T3Lab updater key.".to_string())?;
    // The trusted comment is covered by the global signature that verify() checked.
    Ok(sig.trusted_comment().split('\t').find_map(|f| f.strip_prefix("version:")).map(str::to_string))
}

pub fn sha256_hex(data: &[u8]) -> String {
    let d = Sha256::digest(data);
    d.iter().map(|b| format!("{b:02x}")).collect()
}

/// `sha256sum` lines: "<hex>  <path>" (or " *<path>"). Paths use forward slashes and stay inside the pack.
pub fn parse_sums(text: &str) -> Result<BTreeMap<String, String>, String> {
    let mut out = BTreeMap::new();
    for (n, line) in text.lines().enumerate() {
        let line = line.trim_end();
        if line.is_empty() {
            continue;
        }
        let (hash, rest) = line.split_once(' ').ok_or_else(|| format!("{SUMS} line {} is not '<sha256>  <file>'", n + 1))?;
        let path = rest.trim_start_matches([' ', '*']).replace('\\', "/");
        if hash.len() != 64 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(format!("{SUMS} line {} has no SHA-256", n + 1));
        }
        if !safe_rel(&path) {
            return Err(format!("{SUMS} names a path outside the pack: {path}"));
        }
        out.insert(path, hash.to_ascii_lowercase());
    }
    Ok(out)
}

fn safe_rel(p: &str) -> bool {
    !p.is_empty() && Path::new(p).components().all(|c| matches!(c, Component::Normal(_)))
}

fn walk(dir: &Path, base: &Path, out: &mut Vec<String>) -> std::io::Result<()> {
    for e in std::fs::read_dir(dir)? {
        let e = e?;
        let p = e.path();
        if e.file_type()?.is_dir() {
            walk(&p, base, out)?;
        } else {
            out.push(p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/"));
        }
    }
    Ok(())
}

/// Semver "newer than": pre-releases sort before their release (0.2.0-beta.1 < 0.2.0).
pub fn is_newer(current: &str, candidate: &str) -> bool {
    match (semver::Version::parse(current.trim_start_matches('v')), semver::Version::parse(candidate.trim_start_matches('v'))) {
        (Ok(c), Ok(n)) => n > c,
        _ => false,
    }
}

/// Checks a pack folder. `pubkey_b64` is the updater key of this build.
pub fn verify_pack(dir: &Path, pubkey_b64: &str, current_version: &str) -> Result<PackInfo, String> {
    let read = |rel: &str| std::fs::read(dir.join(rel)).map_err(|e| format!("{rel}: {e}"));
    let manifest: PackManifest = serde_json::from_slice(&read("offline.json")?).map_err(|e| format!("offline.json is not valid: {e}"))?;
    if manifest.format != PACK_FORMAT {
        return Err("This is not a T3Lab offline pack (offline.json has another format).".into());
    }
    let sums_bytes = read(SUMS)?;
    let sums_sig = String::from_utf8(read(&format!("{SUMS}.sig"))?).map_err(|_| format!("{SUMS}.sig is not text"))?;
    verify_minisign(&sums_bytes, &sums_sig, pubkey_b64).map_err(|e| format!("{SUMS}: {e}"))?;
    let sums = parse_sums(&String::from_utf8(sums_bytes).map_err(|_| format!("{SUMS} is not text"))?)?;
    let mut present = Vec::new();
    walk(dir, dir, &mut present).map_err(|e| e.to_string())?;
    for p in &present {
        if p != SUMS && p != &format!("{SUMS}.sig") && !sums.contains_key(p) {
            return Err(format!("{p} is in the pack but not in {SUMS}. The pack was changed after it was made."));
        }
    }
    let mut bytes = 0u64;
    for (rel, hash) in &sums {
        let data = read(rel)?;
        if &sha256_hex(&data) != hash {
            return Err(format!("{rel} does not match its SHA-256 in {SUMS}. The file is damaged or was changed."));
        }
        bytes += data.len() as u64;
    }
    if !sums.contains_key("offline.json") {
        return Err(format!("offline.json is not listed in {SUMS}."));
    }
    let installer = manifest.installer.replace('\\', "/");
    if !sums.contains_key(&installer) || !sums.contains_key(&format!("{installer}.sig")) {
        return Err("The installer or its signature is missing from the pack.".into());
    }
    let sig = String::from_utf8(read(&format!("{installer}.sig"))?).map_err(|_| "The installer signature is not text".to_string())?;
    let signed = verify_minisign(&read(&installer)?, &sig, pubkey_b64).map_err(|e| format!("Installer: {e}"))?;
    match signed {
        Some(v) if semver::Version::parse(v.trim_start_matches('v')).ok() == semver::Version::parse(&manifest.version).ok() => {}
        Some(v) => return Err(format!("The installer was signed for version {v}, but the pack says {}.", manifest.version)),
        None => return Err("The installer signature does not name its version (requireSignedVersion).".into()),
    }
    Ok(PackInfo {
        newer: is_newer(current_version, &manifest.version),
        channel: manifest.channel.unwrap_or_else(|| if manifest.version.contains('-') { "beta".into() } else { "stable".into() }),
        version: manifest.version,
        created: manifest.created,
        files: sums.len(),
        bytes,
        knowledge_files: sums.keys().filter(|k| k.starts_with("knowledge/")).count(),
        addins: sums.keys().filter(|k| k.starts_with("addins/")).cloned().collect(),
        dir: dir.to_string_lossy().into_owned(),
    })
}

/// A zip is extracted with the system tar (bsdtar on Windows 10 and newer) into `dest`; a folder is used as is.
pub fn pack_dir(path: &Path, dest: &Path) -> Result<PathBuf, String> {
    if path.is_dir() {
        return Ok(path.to_path_buf());
    }
    if !path.is_file() || !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        return Err("Pick the offline pack folder or its .zip file.".into());
    }
    let _ = std::fs::remove_dir_all(dest);
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let st = std::process::Command::new("tar").arg("-xf").arg(path).arg("-C").arg(dest).status().map_err(|e| format!("Could not run tar to open the zip: {e}"))?;
    if !st.success() {
        return Err("The zip could not be opened.".into());
    }
    // The zip may hold one top folder.
    let entries: Vec<_> = std::fs::read_dir(dest).map_err(|e| e.to_string())?.flatten().collect();
    if entries.len() == 1 && entries[0].path().is_dir() && !dest.join("offline.json").exists() {
        return Ok(entries[0].path());
    }
    Ok(dest.to_path_buf())
}

/// Copies `knowledge/` of a verified pack to `<data>/offline/knowledge/` for the Core.
pub fn copy_knowledge(pack: &Path, data_dir: &Path) -> Result<usize, String> {
    let src = pack.join("knowledge");
    if !src.is_dir() {
        return Ok(0);
    }
    let dest = data_dir.join("offline").join("knowledge");
    let mut files = Vec::new();
    walk(&src, &src, &mut files).map_err(|e| e.to_string())?;
    for f in &files {
        let to = dest.join(f);
        if let Some(d) = to.parent() {
            std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        std::fs::copy(src.join(f), &to).map_err(|e| format!("{f}: {e}"))?;
    }
    Ok(files.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = include_str!("../testdata/offline-pack.pub");

    fn fixture() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("testdata").join("offline-pack")
    }

    fn copy_tree(src: &Path, dest: &Path) {
        let mut files = Vec::new();
        walk(src, src, &mut files).unwrap();
        for f in files {
            let to = dest.join(&f);
            std::fs::create_dir_all(to.parent().unwrap()).unwrap();
            std::fs::copy(src.join(&f), to).unwrap();
        }
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("t3-offline-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_signed_pack_verifies_and_is_newer() {
        let info = verify_pack(&fixture(), KEY, "0.1.0").unwrap();
        assert_eq!(info.version, "0.2.0");
        assert_eq!(info.channel, "stable");
        assert!(info.newer);
        assert_eq!(info.files, 4);
        assert_eq!(info.knowledge_files, 1);
    }

    #[test]
    fn never_a_downgrade() {
        assert!(!verify_pack(&fixture(), KEY, "0.2.0").unwrap().newer);
        assert!(!verify_pack(&fixture(), KEY, "0.3.0-beta.1").unwrap().newer);
        assert!(is_newer("0.2.0-beta.2", "0.2.0"));
        assert!(!is_newer("0.2.0", "0.2.0-beta.3"));
        assert!(is_newer("0.2.0-beta.1", "0.2.0-beta.2"));
        assert!(!is_newer("garbage", "0.2.0"));
    }

    #[test]
    fn a_changed_file_or_an_extra_file_is_refused() {
        let d = temp("tamper");
        copy_tree(&fixture(), &d);
        std::fs::write(d.join("knowledge/models/e5.onnx"), b"evil").unwrap();
        assert!(verify_pack(&d, KEY, "0.1.0").unwrap_err().contains("does not match its SHA-256"));
        copy_tree(&fixture(), &d);
        std::fs::write(d.join("knowledge/models/extra.whl"), b"x").unwrap();
        assert!(verify_pack(&d, KEY, "0.1.0").unwrap_err().contains("not in SHA256SUMS.txt"));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn rewritten_sums_without_our_key_are_refused() {
        let d = temp("sums");
        copy_tree(&fixture(), &d);
        let sums = std::fs::read_to_string(d.join(SUMS)).unwrap();
        std::fs::write(d.join(SUMS), format!("{sums}\n")).unwrap();
        assert!(verify_pack(&d, KEY, "0.1.0").unwrap_err().contains("does not match the T3Lab updater key"));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn another_key_is_refused() {
        // A valid minisign public key that did not sign the pack.
        let other = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDEyMzQ1Njc4OUFCQ0RFRjAKUldUd0FBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUEK";
        assert!(verify_pack(&fixture(), other, "0.1.0").is_err());
    }

    #[test]
    fn sums_paths_stay_inside_the_pack() {
        let h = "a".repeat(64);
        assert!(parse_sums(&format!("{h}  ../evil.exe\n")).is_err());
        assert!(parse_sums(&format!("{h}  /etc/passwd\n")).is_err());
        assert!(parse_sums("nothash  file\n").is_err());
        assert_eq!(parse_sums(&format!("{h} *dir\\file.txt\n")).unwrap().keys().next().unwrap(), "dir/file.txt");
    }

    #[test]
    fn knowledge_files_are_copied_for_the_core() {
        let d = temp("data");
        assert_eq!(copy_knowledge(&fixture(), &d).unwrap(), 1);
        assert_eq!(std::fs::read(d.join("offline/knowledge/models/e5.onnx")).unwrap(), b"model bytes\n");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_non_zip_file_is_refused() {
        assert!(pack_dir(Path::new("/nonexistent/pack.txt"), &temp("x")).is_err());
        assert_eq!(pack_dir(&fixture(), &temp("y")).unwrap(), fixture());
    }
}
