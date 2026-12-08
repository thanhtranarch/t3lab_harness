// Tests for the winget manifest script (roadmap D08): node --test scripts/test/winget-manifest.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { appIdentity, inputFromLatestJson, inputWarnings, MANIFEST_VERSION, releaseInput, wingetManifests } from "../winget-manifest.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtures = join(root, "scripts/test/fixtures/winget");
const script = join(root, "scripts/winget-manifest.mjs");
const tmp = () => mkdtempSync(join(tmpdir(), "t3-winget-"));
const HASH = "3f0a8c2b9d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8";
const URL_020 = "https://dl.example.test/harness/0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe";
const APP = { name: "T3Lab Harness", publisher: "t3lab", shortDescription: "Local AI harness for AEC work" };

/** Top-level `Key: value` pairs of a manifest (enough for these flat files). */
function keys(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = /^([A-Za-z0-9]+):\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

function run(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

describe("winget manifest", () => {
  it("writes the three files with the required keys", () => {
    const files = wingetManifests(releaseInput({ version: "0.2.0", url: URL_020, sha256: HASH }), APP);
    assert.deepEqual(Object.keys(files).sort(), ["T3Lab.Harness.installer.yaml", "T3Lab.Harness.locale.en-US.yaml", "T3Lab.Harness.yaml"]);
    const version = keys(files["T3Lab.Harness.yaml"]);
    for (const k of ["PackageIdentifier", "PackageVersion", "DefaultLocale", "ManifestType", "ManifestVersion"]) assert.ok(version[k], `version file: ${k}`);
    assert.equal(version.ManifestType, "version");
    const installer = files["T3Lab.Harness.installer.yaml"];
    const ik = keys(installer);
    for (const k of ["PackageIdentifier", "PackageVersion", "InstallerType", "Scope", "Installers", "ManifestType", "ManifestVersion"]) assert.ok(k in ik, `installer file: ${k}`);
    assert.equal(ik.InstallerType, "nullsoft");
    assert.equal(ik.Scope, "user");
    assert.equal(ik.ManifestType, "installer");
    assert.match(installer, /^- Architecture: x64$/m);
    assert.match(installer, new RegExp(`^  InstallerUrl: ${URL_020.replace(/[.]/g, "\\.")}$`, "m"));
    const locale = keys(files["T3Lab.Harness.locale.en-US.yaml"]);
    for (const k of ["PackageIdentifier", "PackageVersion", "PackageLocale", "Publisher", "PackageName", "License", "ShortDescription", "ManifestType", "ManifestVersion"]) assert.ok(locale[k], `locale file: ${k}`);
    assert.equal(locale.ManifestType, "defaultLocale");
    assert.equal(locale.PackageName, "T3Lab Harness");
    for (const text of Object.values(files)) {
      assert.equal(keys(text).ManifestVersion, MANIFEST_VERSION);
      assert.equal(keys(text).PackageVersion, "0.2.0");
      assert.match(text, /^# yaml-language-server: \$schema=https:\/\/aka\.ms\/winget-manifest\.(version|installer|defaultLocale)\.\d+\.\d+\.\d+\.schema\.json\n/);
    }
  });

  it("writes the hash as upper-case hex of 64 characters", () => {
    const files = wingetManifests(releaseInput({ version: "0.2.0", url: URL_020, sha256: HASH }), APP);
    const m = /^  InstallerSha256: (.+)$/m.exec(files["T3Lab.Harness.installer.yaml"]);
    assert.ok(m);
    assert.match(m[1], /^[0-9A-F]{64}$/);
    assert.equal(m[1], HASH.toUpperCase());
  });

  it("refuses a beta version, a bad hash and a bad address", () => {
    assert.throws(() => releaseInput({ version: "0.3.0-beta.1", url: URL_020.replaceAll("0.2.0", "0.3.0-beta.1"), sha256: HASH }), /pre-release/);
    assert.throws(() => releaseInput({ version: "0.2.0-local.20261207", url: URL_020, sha256: HASH }), /pre-release/);
    assert.throws(() => releaseInput({ version: "0.2.0", url: URL_020, sha256: HASH.slice(1) }), /64 hex/);
    assert.throws(() => releaseInput({ version: "0.2.0", url: URL_020, sha256: `${HASH.slice(1)}g` }), /64 hex/);
    assert.throws(() => releaseInput({ version: "0.2.0", url: URL_020.replace("https:", "http:"), sha256: HASH }), /HTTPS/);
    assert.throws(() => releaseInput({ version: "0.2.0", url: "https://dl.example.test/harness/latest/T3Lab-Harness-setup-win-x64.exe", sha256: HASH }), /contain the version/);
    assert.throws(() => releaseInput({ version: "0.2.0", url: "https://dl.example.test/harness/0.2.0/T3Lab-Harness-0.2.0-portable-win-x64.zip", sha256: HASH }), /setup \.exe/);
    assert.throws(() => releaseInput({ version: "two", url: URL_020, sha256: HASH }), /not a release tag/);
  });

  it("accepts a v-prefixed tag and Tauri's own installer name", () => {
    const input = releaseInput({ version: "v0.2.0", url: "https://dl.example.test/0.2.0/T3Lab%20Harness_0.2.0_x64-setup.exe", sha256: HASH, releaseDate: "2026-12-07T10:00:00Z" });
    assert.equal(input.version, "0.2.0");
    assert.equal(input.releaseDate, "2026-12-07");
    const installer = wingetManifests(input, APP)["T3Lab.Harness.installer.yaml"];
    // A URL with % is quoted, so YAML reads it back unchanged.
    assert.match(installer, /InstallerUrl: "https:\/\/dl\.example\.test\/0\.2\.0\/T3Lab%20Harness_0\.2\.0_x64-setup\.exe"/);
  });

  it("takes the publisher and name from tauri.conf.json as the NSIS installer writes them", () => {
    const conf = JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"));
    const app = appIdentity(conf);
    assert.equal(app.name, conf.productName);
    assert.equal(app.publisher, conf.bundle?.publisher ?? conf.identifier.split(".")[1]);
    assert.equal(appIdentity({ productName: "X Y", identifier: "a.b.c", bundle: { publisher: "B Corp" } }).publisher, "B Corp");
    assert.throws(() => appIdentity({ identifier: "a.b.c" }), /productName/);
  });

  it("quotes values YAML would read as something else", () => {
    const files = wingetManifests(releaseInput({ version: "1.0.0", url: URL_020.replaceAll("0.2.0", "1.0.0"), sha256: HASH }), { name: "Name: with colon", publisher: "yes", shortDescription: "Short #1" });
    const locale = files["T3Lab.Harness.locale.en-US.yaml"];
    assert.match(locale, /^PackageName: "Name: with colon"$/m);
    assert.match(locale, /^Publisher: "yes"$/m);
    assert.match(locale, /^ShortDescription: "Short #1"$/m);
    assert.match(locale, /^PackageVersion: "1\.0\.0"$/m);
  });

  it("warns when the installer is on GitHub (a private repository cannot be downloaded)", () => {
    assert.equal(inputWarnings({ url: URL_020 }).length, 0);
    assert.match(inputWarnings({ url: "https://github.com/o/r/releases/download/v0.2.0/T3Lab-Harness-0.2.0-setup-win-x64.exe" })[0], /private/);
  });

  it("matches the fixture output for the fixture latest.json (CLI)", () => {
    const out = join(tmp(), "winget");
    const r = run(["--latest", join(fixtures, "latest.json"), "--out", out]);
    assert.equal(r.status, 0, r.stderr);
    const expected = join(fixtures, "expected");
    assert.deepEqual(readdirSync(out).sort(), readdirSync(expected).sort());
    for (const f of readdirSync(expected)) assert.equal(readFileSync(join(out, f), "utf8"), readFileSync(join(expected, f), "utf8"), f);
    assert.deepEqual(inputFromLatestJson(JSON.parse(readFileSync(join(fixtures, "latest.json"), "utf8"))).version, "0.2.0");
  });

  it("CLI: --version/--url/--sha256 works, and a beta exits 1", () => {
    const out = join(tmp(), "w");
    const ok = run(["--version", "0.2.0", "--url", URL_020, "--sha256", HASH, "--out", out]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readdirSync(out).length, 3);
    const beta = run(["--version", "0.3.0-beta.1", "--url", URL_020, "--sha256", HASH, "--out", join(tmp(), "b")]);
    assert.equal(beta.status, 1);
    assert.match(beta.stderr, /pre-release/);
    const none = run(["--out", join(tmp(), "n")]);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /--latest/);
  });
});
