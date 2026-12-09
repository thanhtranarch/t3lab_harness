// Tests for the release scripts: node --test scripts/test/
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildLatestJson,
  checkUpdateUrl,
  compareVersions,
  downloadPage,
  isPlaceholderPubkey,
  notesFromChangelog,
  readVersions,
  releaseConfig,
  sha256,
  sha256Sums,
  VERSION_FIELDS,
  versionFromTag,
  versionProblems,
  writeVersions,
} from "../release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = () => mkdtempSync(join(tmpdir(), "t3-release-"));
const BASE = "https://dl.example.test/harness";
const SIG = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==";

describe("versions", () => {
  it("reads a tag", () => {
    assert.equal(versionFromTag("v0.2.0"), "0.2.0");
    assert.equal(versionFromTag("refs/tags/v1.10.3"), "1.10.3");
    assert.equal(versionFromTag("0.3.0-beta.1"), "0.3.0-beta.1");
    for (const bad of ["", "v1.2", "1.2.3.4", "v01.2.3", "latest", undefined]) assert.throws(() => versionFromTag(bad), /not a release tag/);
  });

  it("compares versions like semver", () => {
    assert.equal(compareVersions("0.1.0", "0.2.0"), -1);
    assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
    assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
    assert.equal(compareVersions("1.0.0-beta.2", "1.0.0"), -1);
    assert.equal(compareVersions("1.0.0-beta.10", "1.0.0-beta.2"), 1);
    assert.equal(compareVersions("1.0.0-alpha", "1.0.0-beta"), -1);
  });

  it("finds one version in every field of the repo, and they agree", () => {
    const v = readVersions(root);
    assert.equal(Object.keys(v).length, VERSION_FIELDS.length);
    for (const [file, value] of Object.entries(v)) assert.ok(value, `${file} has no version`);
    assert.equal(new Set(Object.values(v)).size, 1, `versions differ: ${JSON.stringify(v, null, 1)}`);
  });

  it("bump-version writes every field and nothing else", () => {
    const dir = tmp();
    for (const f of VERSION_FIELDS) {
      mkdirSync(dirname(join(dir, f.file)), { recursive: true });
      cpSync(join(root, f.file), join(dir, f.file));
    }
    const changed = writeVersions(dir, "1.2.3-rc.1");
    assert.equal(changed.length, VERSION_FIELDS.length);
    assert.deepEqual(new Set(Object.values(readVersions(dir))), new Set(["1.2.3-rc.1"]));
    // Other content is kept: JSON equal apart from the version, other crates in Cargo.lock untouched.
    const conf = (p) => JSON.parse(readFileSync(p, "utf8"));
    assert.deepEqual({ ...conf(join(dir, VERSION_FIELDS[0].file)), version: "x" }, { ...conf(join(root, VERSION_FIELDS[0].file)), version: "x" });
    const lockBefore = readFileSync(join(root, "apps/desktop/src-tauri/Cargo.lock"), "utf8").split("\n");
    const lockAfter = readFileSync(join(dir, "apps/desktop/src-tauri/Cargo.lock"), "utf8").split("\n");
    assert.equal(lockAfter.length, lockBefore.length);
    assert.equal(lockAfter.filter((l, i) => l !== lockBefore[i]).length, 1);
    const cargo = readFileSync(join(dir, "apps/desktop/src-tauri/Cargo.toml"), "utf8");
    assert.match(cargo, /\r?\nversion = "1\.2\.3-rc\.1"\r?\n/);
    assert.match(cargo, /tauri = \{ version = "2"/, "dependency versions are not touched");
    assert.equal(writeVersions(dir, "1.2.3-rc.1").length, 0);
    assert.throws(() => writeVersions(dir, "v2"), /not a version/);
    rmSync(dir, { recursive: true, force: true });
  });

  it("lists every field that does not match the tag", () => {
    assert.deepEqual(versionProblems({ a: "0.2.0", b: "0.1.0", c: null }, "0.2.0"), ["b has version 0.1.0, the release is 0.2.0", "c has version (none), the release is 0.2.0"]);
    assert.deepEqual(versionProblems({ a: "0.2.0" }, "0.2.0"), []);
  });
});

describe("updater config", () => {
  it("the committed public key is a real minisign key (the private key is only in CI secrets)", () => {
    const conf = JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"));
    assert.equal(isPlaceholderPubkey(conf.plugins.updater.pubkey), false);
    assert.match(Buffer.from(conf.plugins.updater.pubkey, "base64").toString("utf8"), /^untrusted comment: minisign public key/);
    assert.deepEqual(conf.plugins.updater.endpoints, [], "no update address is committed");
    assert.equal(conf.bundle.createUpdaterArtifacts, undefined, "updater artifacts only in release builds (they need the private key)");
    assert.equal(isPlaceholderPubkey("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk="), false);
    assert.equal(isPlaceholderPubkey(""), true);
  });

  it("checks the update URL", () => {
    assert.equal(checkUpdateUrl(""), "");
    assert.equal(checkUpdateUrl(undefined), "");
    assert.equal(checkUpdateUrl(" https://dl.example.test/harness/latest.json "), "https://dl.example.test/harness/latest.json");
    assert.throws(() => checkUpdateUrl("http://dl.example.test/latest.json"), /https/);
    assert.throws(() => checkUpdateUrl("https://dl.example.test/harness/"), /latest\.json/);
    assert.throws(() => checkUpdateUrl("not a url"), /not a URL/);
  });

  it("the release overlay turns on updater artifacts and sets the address", () => {
    assert.deepEqual(releaseConfig("https://x.test/latest.json"), { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { endpoints: ["https://x.test/latest.json"] } } });
    assert.deepEqual(releaseConfig("").plugins.updater.endpoints, []);
  });

  it("the release overlay carries the updater public key from TAURI_UPDATER_PUBKEY, never the placeholder", () => {
    assert.deepEqual(releaseConfig("https://x.test/latest.json", ` ${SIG}\n`).plugins.updater, { pubkey: SIG, endpoints: ["https://x.test/latest.json"] });
    assert.equal(releaseConfig("https://x.test/latest.json", "").plugins.updater.pubkey, undefined);
    assert.throws(() => releaseConfig("https://x.test/latest.json", "REPLACE_WITH_T3LAB_UPDATER_PUBLIC_KEY"), /placeholder/);
  });
});

describe("release notes", () => {
  it("takes the section of the version from CHANGELOG.md", () => {
    const md = "# Changelog\n\n## [0.2.0] - 2026-12-01\n\n- Two\n\n## [0.1.0] - 2026-11-27\n\n- One\n";
    assert.equal(notesFromChangelog(md, "0.2.0"), "- Two");
    assert.equal(notesFromChangelog(md, "0.1.0"), "- One");
    assert.equal(notesFromChangelog(md, "0.3.0"), "");
    assert.equal(notesFromChangelog("## 1.0.0\nText", "1.0.0"), "Text");
    assert.equal(notesFromChangelog("## [0.1.0]\nA\n## [0.1.0-beta.1]\nB", "0.1.0"), "A", "0.1.0 does not match 0.1.0-beta.1");
  });

  it("the repo's CHANGELOG.md has the 0.1.0 entry", () => {
    const notes = notesFromChangelog(readFileSync(join(root, "CHANGELOG.md"), "utf8"), "0.1.0");
    assert.match(notes, /Revit/);
  });
});

describe("latest.json", () => {
  const input = {
    version: "0.2.0",
    notes: "- Faster",
    pubDate: "2026-12-01T10:00:00.123Z",
    baseUrl: `${BASE}/`,
    installer: { file: "T3Lab-Harness-0.2.0-setup-win-x64.exe", sha256: "aa", signature: `${SIG}\n` },
    portable: { file: "T3Lab-Harness-0.2.0-portable-win-x64.zip", sha256: "bb" },
  };

  it("has the shape tauri-plugin-updater reads, plus our download fields", () => {
    const j = buildLatestJson(input);
    assert.deepEqual(j, {
      version: "0.2.0",
      notes: "- Faster",
      pub_date: "2026-12-01T10:00:00Z",
      platforms: { "windows-x86_64": { signature: SIG, url: `${BASE}/0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe` } },
      page: `${BASE}/index.html`,
      installer: { url: `${BASE}/0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe`, sha256: "aa" },
      portable: { url: `${BASE}/0.2.0/T3Lab-Harness-0.2.0-portable-win-x64.zip`, sha256: "bb" },
    });
  });

  it("encodes file names and refuses a release it cannot sign or serve", () => {
    const j = buildLatestJson({ ...input, installer: { ...input.installer, file: "T3Lab Harness_0.2.0_x64-setup.exe" } });
    assert.equal(j.platforms["windows-x86_64"].url, `${BASE}/0.2.0/T3Lab%20Harness_0.2.0_x64-setup.exe`);
    assert.throws(() => buildLatestJson({ ...input, installer: { ...input.installer, signature: " " } }), /signature/);
    assert.throws(() => buildLatestJson({ ...input, baseUrl: "http://dl.example.test" }), /https/);
    assert.throws(() => buildLatestJson({ ...input, version: "2" }), /not a version/);
    assert.throws(() => buildLatestJson({ ...input, pubDate: "yesterday" }), /pub_date/);
  });

  it("writes sha256sum lines", () => {
    assert.equal(sha256(Buffer.from("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    assert.equal(sha256Sums([{ file: "a.exe", sha256: "11" }, { file: "b.zip", sha256: "22" }]), "11  a.exe\n22  b.zip\n");
  });
});

describe("download page", () => {
  it("lists the files with SHA-256, inlines the tokens and loads nothing from outside", () => {
    const html = downloadPage({
      version: "0.2.0",
      pubDate: "2026-12-01T10:00:00Z",
      notes: "- <b>bold</b> & more",
      tokensCss: ":root { --t3-canvas: #0E0E10; }",
      files: [{ label: "Installer", file: "x.exe", url: `${BASE}/0.2.0/x.exe`, sha256: "f".repeat(64), bytes: 98_000_000 }],
    });
    assert.match(html, /--t3-canvas: #0E0E10/);
    assert.match(html, /f{64}/);
    assert.match(html, /93\.5 MB/);
    assert.match(html, /&lt;b&gt;bold&lt;\/b&gt; &amp; more/);
    assert.doesNotMatch(html, /<script|<link|@import|fonts\.googleapis/);
    assert.match(html, /not code-signed yet/);
    assert.match(html, /come from their own repositories/);
    assert.doesNotMatch(html, /add-in zips/);
  });

  it("explains the SmartScreen steps, the checksum and which channels are live", () => {
    const html = downloadPage({ version: "0.2.0", pubDate: "2026-12-01T10:00:00Z", notes: "", tokensCss: "", files: [] });
    assert.match(html, /Windows protected your PC/);
    assert.match(html, /More info<\/b>, then <b>Run anyway/);
    assert.match(html, /Get-FileHash -Algorithm SHA256/);
    assert.match(html, /GitHub Releases<\/b> \(available now\)/);
    assert.match(html, /winget<\/b> \(planned, not available yet\)/);
    assert.match(html, /Microsoft Store<\/b> \(planned, not available yet\)/);
  });

  it("says signed only for a signed build", () => {
    const args = { version: "0.2.0", pubDate: "2026-12-01T10:00:00Z", notes: "", tokensCss: "", files: [] };
    assert.doesNotMatch(downloadPage({ ...args, signed: true }), /not code-signed/);
    assert.match(downloadPage({ ...args, signed: true }), /code-signed by T3Lab/);
    assert.match(downloadPage(args), /not code-signed yet/);
  });
});

describe("scripts", () => {
  it("release-manifest lays out latest.json, the page and the versioned files", () => {
    const dir = tmp();
    const inDir = join(dir, "in");
    mkdirSync(join(inDir, "t3lab-harness-windows"), { recursive: true });
    mkdirSync(join(inDir, "addins"), { recursive: true });
    writeFileSync(join(inDir, "t3lab-harness-windows/T3Lab Harness_0.1.0_x64-setup.exe"), "installer");
    writeFileSync(join(inDir, "t3lab-harness-windows/T3Lab Harness_0.1.0_x64-setup.exe.sig"), SIG);
    writeFileSync(join(inDir, "t3lab-harness-windows/T3Lab-Harness-portable-win-x64.zip"), "portable");
    writeFileSync(join(inDir, "addins/t3lab-revit-addin-2026.zip"), "addin");
    const out = join(dir, "site");
    execFileSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.1.0", "--base-url", BASE, "--in", inDir, "--out", out, "--pub-date", "2026-11-27T10:00:00Z"], { stdio: "pipe" });
    const latest = JSON.parse(readFileSync(join(out, "latest.json"), "utf8"));
    assert.equal(latest.version, "0.1.0");
    assert.equal(latest.platforms["windows-x86_64"].signature, SIG);
    assert.equal(latest.platforms["windows-x86_64"].url, `${BASE}/0.1.0/T3Lab-Harness-0.1.0-setup-win-x64.exe`);
    assert.match(latest.notes, /Revit/, "notes come from CHANGELOG.md");
    assert.deepEqual(readFileSync(join(out, "0.1.0/latest.json"), "utf8"), readFileSync(join(out, "latest.json"), "utf8"));
    assert.equal(readFileSync(join(out, "0.1.0/T3Lab-Harness-0.1.0-setup-win-x64.exe"), "utf8"), "installer");
    // An add-in zip in the artifacts is not published: the add-ins come from their own repositories.
    assert.ok(!existsSync(join(out, "0.1.0/T3Lab-Revit-Addin-0.1.0-Revit2026.zip")));
    const sums = readFileSync(join(out, "0.1.0/SHA256SUMS.txt"), "utf8");
    assert.ok(sums.includes(`${sha256(Buffer.from("installer"))}  T3Lab-Harness-0.1.0-setup-win-x64.exe`));
    const page = readFileSync(join(out, "index.html"), "utf8");
    assert.ok(page.includes(sha256(Buffer.from("portable"))));
    assert.ok(!page.includes("Revit 2026 add-in"));
    rmSync(dir, { recursive: true, force: true });
  });

  it("release-manifest refuses an installer without its signature", () => {
    const dir = tmp();
    writeFileSync(join(dir, "a-setup.exe"), "x");
    writeFileSync(join(dir, "T3Lab-Harness-portable-win-x64.zip"), "y");
    const r = spawnSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.1.0", "--base-url", BASE, "--in", dir, "--out", join(dir, "o")], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /TAURI_SIGNING_PRIVATE_KEY/);
    rmSync(dir, { recursive: true, force: true });
  });

  it("release-check passes the committed key and fails fast on a version mismatch", () => {
    const env = { ...process.env, GITHUB_ACTIONS: "" };
    const ok = spawnSync(process.execPath, [join(root, "scripts/release-check.mjs"), "--tag", `v${readVersions(root)["apps/desktop/package.json"]}`], { encoding: "utf8", env });
    assert.equal(ok.status, 0, ok.stderr);
    assert.doesNotMatch(ok.stderr, /placeholder|bump-version/);
    const bad = spawnSync(process.execPath, [join(root, "scripts/release-check.mjs"), "--tag", "v9.9.9"], { encoding: "utf8", env });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /tauri\.conf\.json has version .* the release is 9\.9\.9/);
    assert.match(bad.stderr, /bump-version\.mjs 9\.9\.9/);
    const url = spawnSync(process.execPath, [join(root, "scripts/release-check.mjs"), "--tag", "v9.9.9", "--update-url", "http://x.test/latest.json"], { encoding: "utf8", env });
    assert.match(url.stderr, /must use https/);
  });

  it("release-check refuses a release without the updater key or public key, and writes the key into the overlay", () => {
    const tag = `v${readVersions(root)["apps/desktop/package.json"]}`;
    const check = (args, extraEnv = {}) => spawnSync(process.execPath, [join(root, "scripts/release-check.mjs"), "--tag", tag, ...args], { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", TAURI_SIGNING_PRIVATE_KEY: "", ...extraEnv } });
    const noKey = check(["--require-signing-key", "--pubkey", SIG]);
    assert.equal(noKey.status, 1);
    assert.match(noKey.stderr, /TAURI_SIGNING_PRIVATE_KEY is not set/);
    const noPub = check(["--require-signing-key", "--pubkey", ""], { TAURI_SIGNING_PRIVATE_KEY: "k3y-v4lue-x9" });
    assert.equal(noPub.status, 1);
    assert.match(noPub.stderr, /TAURI_UPDATER_PUBKEY\) is empty or the placeholder/);
    assert.doesNotMatch(noPub.stdout + noPub.stderr, /k3y-v4lue-x9/, "the key is never printed");
    const dir = tmp();
    const file = join(dir, "tauri.release.conf.json");
    const gh = "https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/latest.json";
    const ok = check(["--require-signing-key", "--pubkey", SIG, "--update-url", gh, "--write-config", file], { TAURI_SIGNING_PRIVATE_KEY: "k3y-v4lue-x9" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: SIG, endpoints: [gh] } } });
    rmSync(dir, { recursive: true, force: true });
  });
});
