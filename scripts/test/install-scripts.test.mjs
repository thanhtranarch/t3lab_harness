import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { releaseFileNames } from "../release-lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sh = join(here, "..", "install", "install.sh");
const ps1 = join(here, "..", "install", "install.ps1");
const shText = readFileSync(sh, "utf8");
const psText = readFileSync(ps1, "utf8");
const V = "9.8.7";
const names = releaseFileNames(V);

test("install.ps1 asset names match release-lib", () => {
  assert.equal(names.installer, `T3Lab-Harness-${V}-setup-win-x64.exe`);
  assert.ok(psText.includes('"T3Lab-Harness-$ver-setup-win-x64.exe"'));
  assert.ok(psText.includes('"T3Lab-Harness-$ver-portable-win-x64.zip"'));
  assert.equal(names.portable, `T3Lab-Harness-${V}-portable-win-x64.zip`);
});

test("install.sh asset names match release-lib", () => {
  assert.ok(shText.includes('"T3Lab-Harness-$VERSION-macos-arm64.dmg"'));
  assert.ok(shText.includes('"T3Lab-Harness-$VERSION-linux-amd64.deb"'));
  assert.ok(shText.includes('"T3Lab-Harness-$VERSION-linux-x86_64.AppImage"'));
  assert.match(names.dmg, /macos-arm64\.dmg$/);
  assert.match(names.deb, /linux-amd64\.deb$/);
  assert.match(names.appimage, /linux-x86_64\.AppImage$/);
});

test("scripts check SHA256SUMS and never elevate", () => {
  for (const t of [shText, psText]) assert.ok(t.includes("SHA256SUMS.txt"));
  assert.ok(psText.includes("Get-FileHash"));
  assert.ok(/sha256sum/.test(shText) && /shasum -a 256/.test(shText));
  assert.ok(!/RunAs|-Verb\s+runas|Start-Process[^\n]*-Verb/i.test(psText), "no elevation in ps1");
  assert.ok(psText.includes("'/S'"));
  const sudoLines = shText.split("\n").filter((l) => /\bsudo\b/.test(l) && !l.trim().startsWith("#"));
  assert.ok(sudoLines.every((l) => /apt|no sudo/.test(l)), "sudo only for the --deb apt path");
  for (const v of ["T3LAB_VERSION", "T3LAB_PORTABLE", "T3LAB_DIR", "T3LAB_NO_START"]) assert.ok(psText.includes(v));
  assert.ok(psText.includes("Tls12"));
});

// A POSIX sh is not on PATH in a plain PowerShell window on Windows (Git's sh lives in Git\\usr\\bin).
const shMissing = spawnSync("sh", ["-c", "exit 0"]).error ? "sh not on PATH; install.sh checks skipped" : false;

test("install.sh passes sh -n", { skip: shMissing }, () => {
  const r = spawnSync("sh", ["-n", sh], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

const pwsh = spawnSync("pwsh", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8" });
test("install.ps1 parses", { skip: pwsh.error ? "pwsh not installed; PowerShell syntax check skipped" : false }, () => {
  const cmd = `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${ps1.replace(/'/g, "''")}',[ref]$t,[ref]$e);if($e.Count){$e|%{$_.Message};exit 1}`;
  const r = spawnSync("pwsh", ["-NoProfile", "-Command", cmd], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

/** The site's /release.json and GitHub's download paths, on one local server. */
async function fakeRelease({ sums = true, corrupt = false, index = "beta" } = {}) {
  const appimage = Buffer.from("#!/bin/sh\necho fake appimage\n");
  const hash = createHash("sha256").update(corrupt ? Buffer.from("other") : appimage).digest("hex");
  const sumsText = `${hash}  ${names.appimage}\n`;
  const rel = (version) => ({ tag: `v${version}`, version, files: [{ name: releaseFileNames(version).appimage, size: appimage.length }] });
  const lists = { beta: { stable: null, beta: rel(V) }, both: { stable: rel(V), beta: rel("9.9.0-beta.1") }, empty: { stable: null, beta: null } };
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (req.url === "/release.json" && lists[index]) res.end(JSON.stringify(lists[index]));
    else if (req.url === `/dl/v${V}/${names.appimage}`) res.end(appimage);
    else if (req.url === `/dl/v${V}/SHA256SUMS.txt` && sums) res.end(sumsText);
    else { res.statusCode = req.url === "/release.json" ? 502 : 404; res.end("no"); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, asked, env: { T3LAB_RELEASE_URL: `${base}/release.json`, T3LAB_DOWNLOAD_BASE: `${base}/dl` } };
}

function runSh(args, env) {
  return new Promise((resolve) => {
    const p = spawn("sh", [sh, ...args], { env, encoding: "utf8" });
    let out = "";
    // A hung download must fail the test, not stop the whole run.
    const timer = setTimeout(() => { out += "\n(timed out after 60 s)"; p.kill(); }, 60_000);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => (clearTimeout(timer), resolve({ code: -1, out: out + String(e) })));
    p.on("close", (code) => (clearTimeout(timer), resolve({ code, out })));
  });
}

async function scenario(opts, args = []) {
  const { server, asked, env: urls } = await fakeRelease(opts);
  const home = mkdtempSync(join(tmpdir(), "t3lab-home-"));
  try {
    const env = {
      PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), ...urls, T3LAB_NO_START: "1",
      T3LAB_UNAME_S: "Linux", T3LAB_UNAME_M: "x86_64",
      // On Windows the script may find System32 programs (curl.exe) first, and they need SystemRoot to open sockets.
      ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot, windir: process.env.windir, SYSTEMDRIVE: process.env.SYSTEMDRIVE } : {}),
    };
    const r = await runSh(args, env);
    return { ...r, home, asked };
  } finally {
    server.close();
  }
}

test("install.sh installs the AppImage into a temp HOME", { skip: shMissing }, async () => {
  const r = await scenario({});
  try {
    assert.equal(r.code, 0, r.out);
    const bin = join(r.home, ".local/bin/t3lab-harness");
    assert.ok(existsSync(bin));
    // Windows has no executable bit: there, Node reports the mode of an ordinary file.
    if (process.platform !== "win32") assert.ok(statSync(bin).mode & 0o100, "executable");
    const desk = readFileSync(join(r.home, ".local/share/applications/t3lab-harness.desktop"), "utf8");
    // Git Bash on Windows writes the path in its own /c/... form; the end of it is what can be compared there.
    if (process.platform === "win32") assert.match(desk, /^Exec=\S*\/\.local\/bin\/t3lab-harness$/m);
    else assert.ok(desk.includes(`Exec=${bin}`));
  } finally { rmSync(r.home, { recursive: true, force: true }); }
});

test("the scripts never call GitHub's API", () => {
  for (const t of [shText, psText]) {
    assert.ok(!t.includes("api.github.com"));
    assert.ok(t.includes("https://harness.t3lab.space/release.json"));
  }
});

test("install.sh takes the stable release before a newer beta", { skip: shMissing }, async () => {
  const r = await scenario({ index: "both" });
  try { assert.equal(r.code, 0, r.out); assert.ok(r.out.includes(`Version ${V}\n`)); }
  finally { rmSync(r.home, { recursive: true, force: true }); }
});

test("install.sh says which of the two failed: no installer yet, or no answer", { skip: shMissing }, async () => {
  for (const [opts, want] of [[{ index: "empty" }, /no Linux installer .* is published yet/], [{ index: "down" }, /could not reach .*release\.json/]]) {
    const r = await scenario(opts);
    rmSync(r.home, { recursive: true, force: true });
    assert.notEqual(r.code, 0);
    assert.match(r.out, want);
  }
});

test("install.sh: a version that is not published is named, not blamed on the network", { skip: shMissing }, async () => {
  const r = await scenario({}, ["--version", "1.0.0"]);
  rmSync(r.home, { recursive: true, force: true });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /no release v1\.0\.0 with a SHA256SUMS\.txt/);
  assert.ok(!r.out.includes("could not reach"));
});

test("install.sh accepts --version", { skip: shMissing }, async () => {
  const r = await scenario({}, ["--version", V]);
  try {
    assert.equal(r.code, 0, r.out);
    assert.ok(r.out.includes(`Version ${V}`));
    // A named version needs no look-up.
    assert.ok(!r.asked.includes("/release.json"));
  }
  finally { rmSync(r.home, { recursive: true, force: true }); }
});

test("install.sh fails on a hash mismatch and installs nothing", { skip: shMissing }, async () => {
  const r = await scenario({ corrupt: true });
  try {
    assert.notEqual(r.code, 0);
    assert.match(r.out, /mismatch/);
    assert.ok(!existsSync(join(r.home, ".local/bin/t3lab-harness")));
  } finally { rmSync(r.home, { recursive: true, force: true }); }
});

test("install.sh fails when SHA256SUMS.txt is missing", { skip: shMissing }, async () => {
  const r = await scenario({ sums: false });
  try {
    assert.notEqual(r.code, 0);
    assert.match(r.out, /SHA256SUMS\.txt/);
    assert.ok(!existsSync(join(r.home, ".local/bin/t3lab-harness")));
  } finally { rmSync(r.home, { recursive: true, force: true }); }
});

test("install.sh refuses unsupported platforms", { skip: shMissing }, async () => {
  for (const [s, m] of [["Linux", "aarch64"], ["Darwin", "x86_64"], ["FreeBSD", "amd64"]]) {
    const home = mkdtempSync(join(tmpdir(), "t3lab-home-"));
    const r = await runSh([], { PATH: process.env.PATH, HOME: home, T3LAB_UNAME_S: s, T3LAB_UNAME_M: m });
    rmSync(home, { recursive: true, force: true });
    assert.notEqual(r.code, 0, `${s}/${m}`);
    assert.match(r.out, /not supported/);
  }
});
