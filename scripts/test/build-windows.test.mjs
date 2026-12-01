// The local Windows build script (scripts/build-windows.ps1) and the runner choice in the workflows:
// node --test scripts/test/
// Checks that the script runs the same commands as .github/actions/windows-build and ci.yml, so the two
// cannot drift apart silently, and that every job's runs-on can be pointed at a self-hosted runner.
// What this cannot test: running the script (Windows only, PowerShell is not run here) or a real runner.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => readFileSync(join(root, p), "utf8");
const script = read("scripts/build-windows.ps1");
const action = read(".github/actions/windows-build/action.yml");
const ci = read(".github/workflows/ci.yml");
const release = read(".github/workflows/release.yml");

/** Lines (trimmed) of `text` that contain `needle`. */
const linesWith = (text, needle) => text.split("\n").map((l) => l.trim()).filter((l) => l.includes(needle));

describe("scripts/build-windows.ps1", () => {
  it("is ASCII only (Windows PowerShell 5.1 reads a file without a BOM in the system code page)", () => {
    assert.doesNotMatch(script, /[^\x00-\x7f]/);
    assert.doesNotMatch(read("scripts/new-signing-certificate.ps1"), /[^\x00-\x7f]/);
  });

  it("-CertificateThumbprint signs with the same Tauri settings as CI's PFX mode, for the installer and the MSI", () => {
    for (const s of ["certificateThumbprint = $thumb", 'digestAlgorithm = "sha256"', "timestampUrl = $TimestampUrl", "tsp = $true", '"http://timestamp.digicert.com"']) {
      assert.ok(script.includes(s), `the signing overlay lacks ${s}`);
    }
    assert.equal(linesWith(script, 'if ($SignConfig) { $configs += @("--config", $SignConfig) }').length, 2);
    assert.ok(script.includes("Get-AuthenticodeSignature"));
  });

  it("runs the action's commands, word for word", () => {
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
      "Compress-Archive -Path $dir -DestinationPath T3Lab-Harness-portable-win-x64.zip",
    ];
    for (const c of commands) {
      assert.ok(linesWith(action, c).length, `the action no longer has: ${c}`);
      assert.ok(linesWith(script, c).length, `the script does not have: ${c}`);
    }
    assert.ok(linesWith(action, "pnpm package:resources --target win-x64").length);
    assert.ok(linesWith(script, "pnpm package:resources --target win-x64").length);
  });

  it("builds no add-ins: they come from their own repositories (addins.lock.json)", () => {
    for (const text of [script, action, ci, release]) assert.doesNotMatch(text, /dotnet build|apps\/revit-addin|apps\/autocad-addin/);
  });

  it("checks the tools the build needs", () => {
    for (const s of ['"22.13.0"', "pnpm 10", "x86_64-pc-windows-msvc", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64"]) {
      assert.ok(script.includes(s), `no check for ${s}`);
    }
    assert.match(read("package.json"), /"node": ">=22\.13"/);
    assert.match(read("package.json"), /"packageManager": "pnpm@10\./);
  });
});

describe("runner choice in the workflows", () => {
  for (const [name, text] of [["ci.yml", ci], ["release.yml", release]]) {
    it(`${name}: every job can run on a self-hosted runner`, () => {
      const runsOn = linesWith(text, "runs-on:");
      assert.ok(runsOn.length > 0);
      for (const l of runsOn) {
        assert.ok(
          l === "runs-on: ${{ vars.WINDOWS_RUNNER || 'windows-latest' }}" || l === "runs-on: ${{ vars.LINUX_RUNNER || 'ubuntu-latest' }}",
          `${name}: ${l}`,
        );
      }
    });
  }

  it("the Windows jobs are the ones that use WINDOWS_RUNNER", () => {
    for (const job of ["shell-windows"]) assert.match(ci, new RegExp(`\\n  ${job}:[\\s\\S]*?runs-on: \\$\\{\\{ vars\\.WINDOWS_RUNNER`));
    for (const job of ["windows"]) assert.match(release, new RegExp(`\\n  ${job}:[\\s\\S]*?runs-on: \\$\\{\\{ vars\\.WINDOWS_RUNNER`));
  });

  it("the install checks never replace or delete what a self-hosted machine already has", () => {
    assert.match(action, /T3Lab Harness is already installed for this user/);
    assert.match(action, /already installed for all users in Program Files/);
    assert.match(action, /if \(Test-Path \$dir\) \{ throw/); // %ProgramData%\T3Lab is never deleted when it existed
  });
});
