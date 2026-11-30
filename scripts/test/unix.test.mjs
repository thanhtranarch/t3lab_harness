// Linux and macOS release files in latest.json and on the download page: node --test scripts/test/
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildLatestJson, downloadPage, releaseFileNames, sha256, UNIX_KINDS } from "../release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const BASE = "https://dl.example.test/harness";
const SIG = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==";
const WIN = {
  version: "0.2.0",
  notes: "",
  pubDate: "2026-12-01T10:00:00Z",
  baseUrl: BASE,
  installer: { file: "T3Lab-Harness-0.2.0-setup-win-x64.exe", sha256: "aa", signature: SIG },
  portable: { file: "T3Lab-Harness-0.2.0-portable-win-x64.zip", sha256: "bb" },
};
const n = releaseFileNames("0.2.0");
const UNIX = [
  { kind: "appimage", file: n.appimage, sha256: "11", signature: "sig-appimage" },
  { kind: "deb", file: n.deb, sha256: "22", signature: "sig-deb" },
  { kind: "dmg", file: n.dmg, sha256: "33" },
  { kind: "macos-update", file: n.macUpdate, sha256: "44", signature: "sig-mac" },
];

describe("Linux and macOS in latest.json", () => {
  it("adds an updater entry per installer type and keeps the Windows entry as it was", () => {
    const j = buildLatestJson({ ...WIN, unix: UNIX });
    const winOnly = buildLatestJson(WIN);
    assert.deepEqual(j.platforms["windows-x86_64"], winOnly.platforms["windows-x86_64"]);
    assert.deepEqual(j.installer, winOnly.installer);
    assert.deepEqual(j.portable, winOnly.portable);
    assert.equal(winOnly.downloads, undefined, "a Windows-only release has no downloads field");
    const url = (f) => `${BASE}/0.2.0/${f}`;
    assert.deepEqual(j.platforms["linux-x86_64"], { signature: "sig-appimage", url: url(n.appimage) });
    assert.deepEqual(j.platforms["linux-x86_64-appimage"], { signature: "sig-appimage", url: url(n.appimage) });
    assert.deepEqual(j.platforms["linux-x86_64-deb"], { signature: "sig-deb", url: url(n.deb) });
    assert.deepEqual(j.platforms["darwin-aarch64"], { signature: "sig-mac", url: url(n.macUpdate) });
    assert.deepEqual(j.platforms["darwin-aarch64-app"], { signature: "sig-mac", url: url(n.macUpdate) });
    assert.equal(Object.keys(j.platforms).length, 6, "the .dmg is not an updater package");
    assert.deepEqual(j.downloads.map((d) => [d.kind, d.sha256]), [["appimage", "11"], ["deb", "22"], ["dmg", "33"], ["macos-update", "44"]]);
    assert.equal(j.downloads[2].url, url(n.dmg));
  });

  it("refuses an updater package without its signature and an unknown kind", () => {
    assert.throws(() => buildLatestJson({ ...WIN, unix: [{ kind: "appimage", file: n.appimage, sha256: "11" }] }), /signature/);
    assert.throws(() => buildLatestJson({ ...WIN, unix: [{ kind: "rpm", file: "x.rpm", sha256: "11" }] }), /Unknown/);
    // The .dmg needs no signature: the updater never installs it.
    assert.doesNotThrow(() => buildLatestJson({ ...WIN, unix: [{ kind: "dmg", file: n.dmg, sha256: "33" }] }));
  });

  it("names the files without spaces, with version, OS and architecture", () => {
    assert.equal(n.appimage, "T3Lab-Harness-0.2.0-linux-x86_64.AppImage");
    assert.equal(n.deb, "T3Lab-Harness-0.2.0-linux-amd64.deb");
    assert.equal(n.dmg, "T3Lab-Harness-0.2.0-macos-arm64.dmg");
    assert.equal(n.macUpdate, "T3Lab-Harness-0.2.0-macos-arm64.app.tar.gz");
    for (const k of UNIX_KINDS) assert.ok(n[k.name], k.kind);
  });

  it("the updater keys match what tauri-plugin-updater 2.14 looks up", () => {
    // `<os>-<arch>-<installer>` then `<os>-<arch>`; os is linux/darwin/windows, installer appimage/deb/app.
    for (const k of UNIX_KINDS) for (const p of k.platforms) assert.match(p, /^(linux-x86_64|darwin-aarch64)(-(appimage|deb|app))?$/);
  });
});

describe("download page with Linux and macOS", () => {
  const args = { version: "0.2.0", pubDate: "2026-12-01T10:00:00Z", notes: "", tokensCss: "", files: [] };
  it("names the operating systems and explains the first start", () => {
    assert.match(downloadPage(args), /T3Lab Harness · Windows · stable/);
    const html = downloadPage({ ...args, unixKinds: ["appimage", "deb", "dmg", "macos-update"] });
    assert.match(html, /Windows · macOS · Linux · stable/);
    assert.match(html, /xattr -dr com\.apple\.quarantine/);
    assert.match(html, /chmod \+x/);
    assert.match(downloadPage({ ...args, unixKinds: ["dmg"], macSigned: true }), /signed and notarized by T3Lab/);
    assert.doesNotMatch(downloadPage({ ...args, unixKinds: ["dmg"] }), /Linux \(x86_64\)/);
  });
});

describe("release-manifest with Linux and macOS files", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "t3-unix-"));
  const windows = (inDir) => {
    mkdirSync(join(inDir, "release-windows"), { recursive: true });
    writeFileSync(join(inDir, "release-windows/T3Lab Harness_0.1.0_x64-setup.exe"), "installer");
    writeFileSync(join(inDir, "release-windows/T3Lab Harness_0.1.0_x64-setup.exe.sig"), SIG);
    writeFileSync(join(inDir, "release-windows/T3Lab-Harness-portable-win-x64.zip"), "portable");
  };
  const run = (inDir, out) => spawnSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.1.0", "--base-url", BASE, "--in", inDir, "--out", out, "--pub-date", "2026-11-27T10:00:00Z"], { encoding: "utf8" });

  it("puts them next to the Windows files, in latest.json, SHA256SUMS.txt and the page", () => {
    const dir = tmp();
    const inDir = join(dir, "in");
    windows(inDir);
    const v = releaseFileNames("0.1.0");
    mkdirSync(join(inDir, "release-linux"), { recursive: true });
    mkdirSync(join(inDir, "release-macos"), { recursive: true });
    writeFileSync(join(inDir, "release-linux", v.appimage), "appimage");
    writeFileSync(join(inDir, "release-linux", `${v.appimage}.sig`), "sig-a\n");
    writeFileSync(join(inDir, "release-linux", v.deb), "deb");
    writeFileSync(join(inDir, "release-linux", `${v.deb}.sig`), "sig-d");
    writeFileSync(join(inDir, "release-macos", v.dmg), "dmg");
    writeFileSync(join(inDir, "release-macos", v.macUpdate), "tgz");
    writeFileSync(join(inDir, "release-macos", `${v.macUpdate}.sig`), "sig-m");
    const out = join(dir, "site");
    execFileSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.1.0", "--base-url", BASE, "--in", inDir, "--out", out, "--pub-date", "2026-11-27T10:00:00Z"], { stdio: "pipe" });
    const latest = JSON.parse(readFileSync(join(out, "latest.json"), "utf8"));
    assert.equal(latest.platforms["windows-x86_64"].url, `${BASE}/0.1.0/T3Lab-Harness-0.1.0-setup-win-x64.exe`);
    assert.equal(latest.platforms["linux-x86_64"].signature, "sig-a");
    assert.equal(latest.platforms["linux-x86_64-deb"].url, `${BASE}/0.1.0/${v.deb}`);
    assert.equal(latest.platforms["darwin-aarch64"].signature, "sig-m");
    assert.equal(latest.downloads.length, 4);
    const sums = readFileSync(join(out, "0.1.0/SHA256SUMS.txt"), "utf8");
    for (const [f, body] of [[v.appimage, "appimage"], [v.deb, "deb"], [v.dmg, "dmg"], [v.macUpdate, "tgz"]]) {
      assert.ok(sums.includes(`${sha256(Buffer.from(body))}  ${f}`), f);
      assert.equal(readFileSync(join(out, "0.1.0", f), "utf8"), body);
    }
    const page = readFileSync(join(out, "index.html"), "utf8");
    assert.ok(page.includes("macOS (Apple silicon)"));
    assert.ok(page.includes("Linux AppImage (x86_64)"));
    rmSync(dir, { recursive: true, force: true });
  });

  it("refuses an AppImage without its updater signature", () => {
    const dir = tmp();
    const inDir = join(dir, "in");
    windows(inDir);
    writeFileSync(join(inDir, releaseFileNames("0.1.0").appimage), "appimage");
    const r = run(inDir, join(dir, "o"));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /No updater signature next to T3Lab-Harness-0\.1\.0-linux-x86_64\.AppImage/);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("release workflows", () => {
  const wf = (f) => readFileSync(join(root, ".github/workflows", f), "utf8");
  it("builds Linux and macOS only in release runs, never for pull requests", () => {
    const unix = wf("release-unix.yml");
    const on = /\non:\n([\s\S]*?)\n\S/.exec(unix)[1];
    assert.deepEqual([...on.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]), ["workflow_call", "workflow_dispatch"]);
    assert.doesNotMatch(wf("ci.yml"), /release-unix|macos-|ubuntu-22\.04/);
    const rel = wf("release.yml");
    assert.match(rel, /uses: \.\/\.github\/workflows\/release-unix\.yml/);
    assert.match(rel, /needs: \[check, windows, unix\]/);
  });

  it("uses no action that the Windows build does not already use", () => {
    const uses = (t) => new Set([...t.matchAll(/uses:\s*([^\s#@]+)/g)].map((m) => m[1]));
    const known = new Set([...uses(wf("release.yml")), ...uses(readFileSync(join(root, ".github/actions/windows-build/action.yml"), "utf8"))]);
    for (const a of uses(wf("release-unix.yml"))) assert.ok(known.has(a), a);
  });

  it("uploads the files under the names release-manifest looks for", () => {
    const unix = wf("release-unix.yml");
    const n = releaseFileNames("$VERSION");
    for (const f of [n.appimage, `${n.appimage}.sig`, n.deb, `${n.deb}.sig`, n.dmg, n.macUpdate, `${n.macUpdate}.sig`]) assert.ok(unix.includes(`out/${f}`), f);
    // Signing and notarization stay optional: skipped with a notice when the secrets are missing.
    assert.match(unix, /::notice::macOS signing skipped/);
    assert.match(unix, /--entitlements apps\/desktop\/src-tauri\/macos\/node\.entitlements/);
  });
});
