// The local Windows build script (scripts/build-windows.ps1), the only build: releases are built on the
// owner's PC, there is no GitHub Actions workflow (docs/release.md). node --test scripts/test/
// What this cannot test: running the script (Windows only, PowerShell is not run here).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => readFileSync(join(root, p), "utf8");
const script = read("scripts/build-windows.ps1");

/** Lines (trimmed) of `text` that contain `needle`. */
const linesWith = (text, needle) => text.split("\n").map((l) => l.trim()).filter((l) => l.includes(needle));

describe("scripts/build-windows.ps1", () => {
  it("is ASCII only (Windows PowerShell 5.1 reads a file without a BOM in the system code page)", () => {
    assert.doesNotMatch(script, /[^\x00-\x7f]/);
    assert.doesNotMatch(read("scripts/new-signing-certificate.ps1"), /[^\x00-\x7f]/);
    assert.doesNotMatch(read("scripts/release-local.ps1"), /[^\x00-\x7f]/);
  });

  it("release-local.ps1 builds signed on this PC, then publishes a GitHub Release only for a pushed, clean commit", () => {
    const rel = read("scripts/release-local.ps1");
    for (const s of ['"build-windows.ps1") -Msi -CertificateThumbprint $CertificateThumbprint', "gh auth status", "--untracked-files=no", "branch -r --contains $sha", '"--target", $sha', '"--prerelease"', "SHA256SUMS.txt", "Get-AuthenticodeSignature"]) {
      assert.ok(rel.includes(s), `release-local.ps1 lacks ${s}`);
    }
    assert.doesNotMatch(rel, /\$args\b/); // PowerShell's automatic variable, never reused
    assert.match(read(".gitignore"), /^release-out\/$/m);
  });

  it("-CertificateThumbprint signs with the same Tauri settings as CI's PFX mode, for the installer and the MSI", () => {
    for (const s of ["certificateThumbprint = $thumb", 'digestAlgorithm = "sha256"', "timestampUrl = $TimestampUrl", "tsp = $true", '"http://timestamp.digicert.com"']) {
      assert.ok(script.includes(s), `the signing overlay lacks ${s}`);
    }
    assert.equal(linesWith(script, 'if ($SignConfig) { $configs += @("--config", $SignConfig) }').length, 2);
    assert.ok(script.includes("Get-AuthenticodeSignature"));
  });

  it("runs the build commands in order", () => {
    const commands = [
      "pnpm install --frozen-lockfile",
      "pnpm build",
      "node scripts/smoke-core.mjs apps/desktop/src-tauri/resources/node/node.exe apps/desktop/src-tauri/resources/core/main.mjs apps/desktop/src-tauri/resources/cli/t3lab.mjs",
      '$configs = @("--config", "src-tauri/tauri.bundle.conf.json")',
      '$configs += @("--config", "src-tauri/tauri.msi.conf.json")',
      "pnpm --filter @t3lab/desktop tauri build @configs",
      // the portable zip
      '$dir = "portable/T3Lab Harness"',
      'Copy-Item "apps/desktop/src-tauri/target/release/t3lab-harness.exe" "$dir/T3Lab Harness.exe"',
      "Copy-Item -Recurse apps/desktop/src-tauri/resources/* $dir",
      'New-Item "$dir/portable.flag" -ItemType File | Out-Null',
      '[System.IO.Compression.ZipFile]::CreateFromDirectory((Resolve-Path "portable").Path, (Join-Path $Repo "T3Lab-Harness-portable-win-x64.zip")',
    ];
    for (const c of commands) {
      assert.ok(linesWith(script, c).length, `the script does not have: ${c}`);
    }
    assert.ok(linesWith(script, "pnpm package:resources --target win-x64").length);
  });

  it("-ReleaseConfig (release.yml) signs the update with the key from the environment; the MSI keeps updates off", () => {
    assert.ok(script.includes("[string]$ReleaseConfig"));
    assert.ok(script.includes("-ReleaseConfig needs the TAURI_SIGNING_PRIVATE_KEY environment variable"));
    // The MSI overlay comes after the updater overlay, so the MSI has no update address (docs/it-deployment.md).
    const msiStep = script.slice(script.indexOf('Write-Step "Build the per-machine MSI (WiX)"'));
    assert.ok(msiStep.indexOf("$UpdaterConfig) }") < msiStep.indexOf("tauri.msi.conf.json"), "the updater overlay must come before the MSI overlay");
    const wf = read(".github/workflows/release.yml");
    assert.ok(wf.includes("scripts/build-windows.ps1 -Portable @msi -ReleaseConfig apps/desktop/src-tauri/tauri.release.conf.json"));
    assert.ok(wf.includes("--pubkey \"$PUBKEY\" --require-signing-key"));
    assert.ok(wf.includes("--github \"$GITHUB_REPOSITORY\""));
  });

  it("a beta version builds no MSI (WiX takes only a numeric pre-release); release-local takes only this version's files", () => {
    assert.ok(script.includes('$appVersion -notmatch "^\\d+\\.\\d+\\.\\d+-\\d{1,5}$"'));
    assert.ok(script.includes("-Msi skipped: version $appVersion is a pre-release"));
    const rel = read("scripts/release-local.ps1");
    assert.ok(rel.includes('-Filter "*_${version}_*-setup.exe"'));
    assert.ok(rel.includes('-Filter "*_${version}_*.msi"'));
    assert.ok(rel.includes("if (-not $msiNeeded) { $msi = $null }"));
  });

  it("builds no add-ins: they come from their own repositories (addins.lock.json)", () => {
    for (const text of [script]) assert.doesNotMatch(text, /dotnet build|apps\/revit-addin|apps\/autocad-addin/);
  });

  it("checks the tools the build needs", () => {
    for (const s of ['"22.13.0"', "pnpm 10", "x86_64-pc-windows-msvc", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64"]) {
      assert.ok(script.includes(s), `no check for ${s}`);
    }
    assert.match(read("package.json"), /"node": ">=22\.13"/);
    assert.match(read("package.json"), /"packageManager": "pnpm@10\./);
  });
});
