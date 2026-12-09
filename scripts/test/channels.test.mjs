// Update channels and the offline pack: node --test scripts/test/
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildLatestJson, channelLayout, channelOf, e5Manifest, GITHUB_BETA_TAG, GITHUB_REPO, githubRelease, githubUpdateUrl, offlinePackLayout, sha256 } from "../release-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = () => mkdtempSync(join(tmpdir(), "t3-channels-"));
const BASE = "https://dl.example.test/harness";
const SIG = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==";
const GH = "https://github.com/thanhtranarch/t3lab_harness";

function walk(dir, base = dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1).split("\\").join("/")];
  });
}

function artifacts(version) {
  const dir = tmp();
  const inDir = join(dir, "in");
  mkdirSync(join(inDir, "win"), { recursive: true });
  writeFileSync(join(inDir, `win/T3Lab Harness_${version}_x64-setup.exe`), `installer ${version}`);
  writeFileSync(join(inDir, `win/T3Lab Harness_${version}_x64-setup.exe.sig`), SIG);
  writeFileSync(join(inDir, "win/T3Lab-Harness-portable-win-x64.zip"), "portable");
  // An old add-in zip lying in the folder is not published: the add-ins come from their own repositories.
  writeFileSync(join(inDir, "win/t3lab-revit-addin-2026.zip"), "revit");
  return { dir, inDir };
}

describe("channels", () => {
  it("puts tags with a pre-release suffix on beta and plain tags on stable", () => {
    assert.equal(channelOf("0.2.0"), "stable");
    assert.equal(channelOf("0.2.0-beta.1"), "beta");
    assert.equal(channelOf("1.0.0-rc.2"), "beta");
    assert.throws(() => channelOf("v1"), /not a version/);
    assert.deepEqual(channelLayout("stable"), { latest: "latest.json", page: "index.html", prefix: "" });
    assert.deepEqual(channelLayout("beta"), { latest: "beta/latest.json", page: "beta/index.html", prefix: "beta/" });
    assert.throws(() => channelLayout("nightly"), /Unknown channel/);
  });

  it("marks a beta latest.json and points its page to the beta page", () => {
    const input = { version: "0.3.0-beta.1", notes: "", pubDate: "2026-12-01T10:00:00Z", baseUrl: BASE, installer: { file: "a.exe", sha256: "aa", signature: SIG }, channel: "beta", offline: { file: "o.zip", sha256: "oo" } };
    const j = buildLatestJson(input);
    assert.equal(j.channel, "beta");
    assert.equal(j.page, `${BASE}/beta/index.html`);
    assert.equal(j.platforms["windows-x86_64"].url, `${BASE}/0.3.0-beta.1/a.exe`);
    assert.deepEqual(j.offline, { url: `${BASE}/0.3.0-beta.1/o.zip`, sha256: "oo" });
    assert.equal(j.addins, undefined);
    assert.equal(j.autocad, undefined);
    assert.equal(buildLatestJson({ ...input, channel: "stable", version: "0.3.0" }).channel, undefined);
  });

  it("release-manifest writes a beta release under beta/ and never touches the stable latest.json", () => {
    const { dir, inDir } = artifacts("0.3.0-beta.1");
    const out = join(dir, "site");
    execFileSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.3.0-beta.1", "--base-url", BASE, "--in", inDir, "--out", out, "--pub-date", "2026-11-27T10:00:00Z"], { stdio: "pipe" });
    const files = walk(out).sort();
    assert.ok(files.includes("beta/latest.json"));
    assert.ok(files.includes("beta/index.html"));
    assert.ok(!files.includes("latest.json"), "a beta does not write the stable latest.json");
    assert.ok(!files.includes("index.html"));
    assert.ok(!files.some((f) => /addin|autocad/i.test(f)), files.join(", "));
    const latest = JSON.parse(readFileSync(join(out, "beta/latest.json"), "utf8"));
    assert.equal(latest.version, "0.3.0-beta.1");
    assert.equal(latest.channel, "beta");
    assert.match(readFileSync(join(out, "beta/index.html"), "utf8"), /Windows · beta/);
    // A pre-release can never be forced onto stable.
    const r = spawnSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.3.0-beta.1", "--channel", "stable", "--base-url", BASE, "--in", inDir, "--out", join(dir, "o2")], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /beta channel only/);
    rmSync(dir, { recursive: true, force: true });
  });

  it("on GitHub, stable is the latest release and beta the channel-beta pre-release", () => {
    assert.equal(GITHUB_REPO, "thanhtranarch/t3lab_harness");
    assert.equal(githubUpdateUrl(), "https://github.com/thanhtranarch/t3lab_harness/releases/latest/download/latest.json");
    assert.equal(githubUpdateUrl(GITHUB_REPO, "beta"), `https://github.com/thanhtranarch/t3lab_harness/releases/download/${GITHUB_BETA_TAG}/latest.json`);
    assert.equal(GITHUB_BETA_TAG, "channel-beta");
    assert.throws(() => githubUpdateUrl("not a repo"), /not a GitHub repository/);
    assert.throws(() => githubUpdateUrl(GITHUB_REPO, "nightly"), /Unknown channel/);
    assert.deepEqual(githubRelease(GITHUB_REPO, "v0.3.0-beta.1"), {
      assetBaseUrl: `${GH}/releases/download/v0.3.0-beta.1`,
      page: `${GH}/releases/tag/v0.3.0-beta.1`,
    });
    assert.throws(() => githubRelease(GITHUB_REPO, "0.3.0"), /release tag/);
    assert.throws(() => githubRelease(GITHUB_REPO, "channel-beta"), /release tag/);
  });

  it("a latest.json for GitHub points every file at the tag's release assets", () => {
    const { assetBaseUrl, page } = githubRelease(GITHUB_REPO, "v0.3.0");
    const j = buildLatestJson({ version: "0.3.0", notes: "", pubDate: "2026-12-01T10:00:00Z", assetBaseUrl, pageUrl: page, installer: { file: "T3Lab-Harness-0.3.0-setup-win-x64.exe", sha256: "aa", signature: SIG }, portable: { file: "T3Lab-Harness-0.3.0-portable-win-x64.zip", sha256: "bb" } });
    assert.equal(j.platforms["windows-x86_64"].url, `${GH}/releases/download/v0.3.0/T3Lab-Harness-0.3.0-setup-win-x64.exe`);
    assert.equal(j.installer.url, j.platforms["windows-x86_64"].url);
    assert.equal(j.portable.url, `${GH}/releases/download/v0.3.0/T3Lab-Harness-0.3.0-portable-win-x64.zip`);
    assert.equal(j.page, `${GH}/releases/tag/v0.3.0`);
    assert.throws(() => buildLatestJson({ version: "0.3.0", notes: "", pubDate: "2026-12-01T10:00:00Z", assetBaseUrl, installer: { file: "a.exe", sha256: "aa", signature: SIG } }), /pageUrl/);
  });

  it("release-manifest --github writes one flat folder of release assets with GitHub URLs", () => {
    const { dir, inDir } = artifacts("0.3.0-beta.1");
    writeFileSync(join(inDir, "win/T3Lab Harness_0.3.0-beta.1_x64_en-US.msi"), "msi");
    const out = join(dir, "assets");
    execFileSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.3.0-beta.1", "--github", GITHUB_REPO, "--in", inDir, "--out", out, "--pub-date", "2026-11-27T10:00:00Z"], { stdio: "pipe" });
    assert.deepEqual(walk(out).sort(), [
      "SHA256SUMS.txt",
      "T3Lab-Harness-0.3.0-beta.1-portable-win-x64.zip",
      "T3Lab-Harness-0.3.0-beta.1-setup-win-x64.exe",
      "T3Lab-Harness-0.3.0-beta.1-setup-win-x64.exe.sig",
      "T3Lab-Harness-0.3.0-beta.1-win-x64.msi",
      "latest.json",
    ]);
    const latest = JSON.parse(readFileSync(join(out, "latest.json"), "utf8"));
    const dl = `${GH}/releases/download/v0.3.0-beta.1`;
    assert.equal(latest.version, "0.3.0-beta.1");
    assert.equal(latest.channel, "beta");
    assert.deepEqual(latest.platforms, { "windows-x86_64": { signature: SIG, url: `${dl}/T3Lab-Harness-0.3.0-beta.1-setup-win-x64.exe` } });
    assert.equal(latest.installer.sha256, sha256(Buffer.from("installer 0.3.0-beta.1")));
    assert.equal(latest.portable.url, `${dl}/T3Lab-Harness-0.3.0-beta.1-portable-win-x64.zip`);
    assert.equal(latest.page, `${GH}/releases/tag/v0.3.0-beta.1`);
    assert.equal(readFileSync(join(out, "T3Lab-Harness-0.3.0-beta.1-setup-win-x64.exe.sig"), "utf8"), SIG);
    const sums = readFileSync(join(out, "SHA256SUMS.txt"), "utf8");
    assert.ok(sums.includes(`${sha256(Buffer.from("msi"))}  T3Lab-Harness-0.3.0-beta.1-win-x64.msi`));
    assert.ok(sums.includes(`${sha256(Buffer.from("portable"))}  T3Lab-Harness-0.3.0-beta.1-portable-win-x64.zip`));
    // The tag must be the version, and the two hosting modes do not mix.
    const bad = spawnSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.3.0-beta.1", "--github", GITHUB_REPO, "--tag", "v0.3.0", "--in", inDir, "--out", join(dir, "o2")], { encoding: "utf8" });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /not version 0\.3\.0-beta\.1/);
    const both = spawnSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.3.0-beta.1", "--github", GITHUB_REPO, "--base-url", BASE, "--in", inDir, "--out", join(dir, "o3")], { encoding: "utf8" });
    assert.equal(both.status, 1);
    assert.match(both.stderr, /either --github or --base-url/);
    rmSync(dir, { recursive: true, force: true });
  });

  it("release-manifest writes a plain tag to the stable latest.json and lists the offline pack", () => {
    const { dir, inDir } = artifacts("0.3.0");
    writeFileSync(join(inDir, "win/T3Lab-Harness-0.3.0-offline-win-x64.zip"), "offline");
    const out = join(dir, "site");
    execFileSync(process.execPath, [join(root, "scripts/release-manifest.mjs"), "--version", "0.3.0", "--base-url", BASE, "--in", inDir, "--out", out, "--pub-date", "2026-11-27T10:00:00Z"], { stdio: "pipe" });
    const latest = JSON.parse(readFileSync(join(out, "latest.json"), "utf8"));
    assert.equal(latest.channel, undefined);
    assert.equal(latest.offline.sha256, sha256(Buffer.from("offline")));
    assert.ok(!existsSync(join(out, "beta")));
    assert.match(readFileSync(join(out, "0.3.0/SHA256SUMS.txt"), "utf8"), /T3Lab-Harness-0\.3\.0-offline-win-x64\.zip/);
    assert.match(readFileSync(join(out, "index.html"), "utf8"), /Offline pack/);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("offline pack", () => {
  it("has the installer, its signature, knowledge files, offline.json and every hash (no add-ins)", () => {
    const l = offlinePackLayout({
      version: "0.3.0",
      created: "2026-11-27T10:00:00Z",
      installer: { src: "x", sha256: "11" },
      signature: { src: "y", sha256: "22" },
      knowledge: [{ src: "k", name: "models/m/r/file.onnx", sha256: "44" }],
    });
    assert.equal(l.folder, "T3Lab-Harness-0.3.0-offline-win-x64");
    assert.deepEqual(l.manifest, { format: "t3lab-offline-pack", version: "0.3.0", channel: "stable", created: "2026-11-27T10:00:00Z", installer: "installer/T3Lab-Harness-0.3.0-setup-win-x64.exe", contents: { knowledge: 1 } });
    assert.deepEqual(l.entries.map((e) => e.dest), ["installer/T3Lab-Harness-0.3.0-setup-win-x64.exe", "installer/T3Lab-Harness-0.3.0-setup-win-x64.exe.sig", "knowledge/models/m/r/file.onnx"]);
    const lines = l.sums.trim().split("\n");
    assert.deepEqual(lines.map((x) => x.split("  ")[1]), ["README.txt", "installer/T3Lab-Harness-0.3.0-setup-win-x64.exe", "installer/T3Lab-Harness-0.3.0-setup-win-x64.exe.sig", "knowledge/models/m/r/file.onnx", "offline.json"]);
    assert.ok(l.sums.includes(`${sha256(l.manifestText)}  offline.json`));
    assert.throws(() => offlinePackLayout({ version: "0.3.0", created: "2026-11-27", installer: { sha256: "1" } }), /signature/);
    assert.throws(() => offlinePackLayout({ version: "0.3.0", created: "2026-11-27", installer: { sha256: "1" }, signature: { sha256: "2" }, knowledge: [{ name: "../evil", sha256: "3" }] }), /Bad path/);
  });

  it("offline-pack lays out the folder that the app checks", () => {
    const { dir, inDir } = artifacts("0.3.0-beta.2");
    const k = join(dir, "knowledge");
    mkdirSync(join(k, "uv-cache", "wheels"), { recursive: true });
    writeFileSync(join(k, "uv-cache", "wheels", "rapidocr.whl"), "wheel");
    const out = join(dir, "offline");
    const printed = execFileSync(process.execPath, [join(root, "scripts/offline-pack.mjs"), "--version", "0.3.0-beta.2", "--in", inDir, "--out", out, "--knowledge", k, "--created", "2026-11-27T10:00:00Z"], { encoding: "utf8" }).trim();
    const pack = join(out, "T3Lab-Harness-0.3.0-beta.2-offline-win-x64");
    assert.equal(printed, pack);
    const files = walk(pack).sort();
    assert.deepEqual(files, [
      "README.txt",
      "SHA256SUMS.txt",
      "installer/T3Lab-Harness-0.3.0-beta.2-setup-win-x64.exe",
      "installer/T3Lab-Harness-0.3.0-beta.2-setup-win-x64.exe.sig",
      "knowledge/uv-cache/wheels/rapidocr.whl",
      "offline.json",
    ]);
    // Every file except SHA256SUMS.txt itself is listed with its real hash (the Shell checks this, src-tauri/src/offline.rs).
    const sums = Object.fromEntries(readFileSync(join(pack, "SHA256SUMS.txt"), "utf8").trim().split("\n").map((l) => l.split("  ").reverse()));
    for (const f of files.filter((x) => x !== "SHA256SUMS.txt")) assert.equal(sums[f], sha256(readFileSync(join(pack, f))), f);
    assert.equal(JSON.parse(readFileSync(join(pack, "offline.json"), "utf8")).channel, "beta");
    const bad = spawnSync(process.execPath, [join(root, "scripts/offline-pack.mjs"), "--version", "0.3.0", "--in", join(dir, "knowledge"), "--out", out], { encoding: "utf8" });
    assert.equal(bad.status, 1);
    rmSync(dir, { recursive: true, force: true });
  });

  it("takes the pinned model files (MIT, multilingual-e5-small) from localEmbed.ts", () => {
    const m = e5Manifest(readFileSync(join(root, "apps/core/src/knowledge/localEmbed.ts"), "utf8"));
    assert.equal(m.repo, "intfloat/multilingual-e5-small");
    assert.match(m.revision, /^[0-9a-f]{40}$/);
    assert.equal(m.files.length, 2);
    for (const f of m.files) assert.match(f.sha256, /^[0-9a-f]{64}$/);
  });

});
