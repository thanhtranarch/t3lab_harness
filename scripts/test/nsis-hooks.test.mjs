// The NSIS installer hooks (apps/desktop/src-tauri/windows/hooks.nsh): node --test scripts/test/
// Compiles them with makensis inside a small script shaped like Tauri's installer.nsi (the hooks
// file is included at the top, the macros are inserted into the Install and Uninstall sections,
// LogicLib and the UpdateMode variable exist). Skipped where makensis is not installed.
// What this cannot test: the installer running on Windows (CI's shell-windows job does that).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const hooks = join(root, "apps/desktop/src-tauri/windows/hooks.nsh");
const bundleConf = JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.bundle.conf.json"), "utf8"));
const makensis = spawnSync("makensis", ["-VERSION"], { encoding: "utf8" });

describe("NSIS hooks", () => {
  it("are wired into the bundle config with the add-in resources", () => {
    assert.equal(bundleConf.bundle.windows.nsis.installerHooks, "windows/hooks.nsh");
    assert.equal(bundleConf.bundle.resources["resources/revit-addin/"], "revit-addin/");
    assert.equal(bundleConf.bundle.resources["resources/node/"], "node/"); // the hook runs $INSTDIR\node\node.exe
    const text = readFileSync(hooks, "utf8");
    assert.match(text, /!macro NSIS_HOOK_POSTINSTALL[\s\S]*revit-addin\\install\.mjs" install'[\s\S]*!macroend/);
    assert.match(text, /!macro NSIS_HOOK_PREUNINSTALL[\s\S]*\$UpdateMode <> 1[\s\S]*install\.mjs" uninstall'[\s\S]*!macroend/);
    assert.doesNotMatch(text, /Abort|Quit|taskkill/i); // never stops the installer or Revit
    // Interactive uninstall asks (default Yes), silent and passive remove without asking, an update never removes.
    const pre = /!macro NSIS_HOOK_PREUNINSTALL([\s\S]*?)!macroend/.exec(text)[1];
    assert.match(pre, /MessageBox MB_YESNO\|MB_ICONQUESTION\|MB_DEFBUTTON1 "Also remove the T3Lab add-ins for Revit and AutoCAD\?/);
    assert.match(pre, /\/SD IDYES/);
    assert.match(pre, /\$\{IfNot\} \$\{Silent\}\s*\$\{AndIf\} \$PassiveMode <> 1\s*MessageBox/);
    assert.ok(pre.indexOf("$UpdateMode <> 1") < pre.indexOf("MessageBox"), "an update neither asks nor removes");
    assert.ok(pre.indexOf("MessageBox") < pre.indexOf("uninstall'"), "asks before removing");
  });

  it("compile with makensis", { skip: makensis.status !== 0 && "makensis is not installed" }, () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-nsis-"));
    const script = join(dir, "installer.nsi");
    writeFileSync(
      script,
      `Unicode true
!include LogicLib.nsh
!include "${hooks}"
Name "T3Lab Harness hook test"
OutFile "${join(dir, "hooktest-installer.exe")}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\\T3Lab Harness"
Var UpdateMode
Var PassiveMode
Section Install
  SetOutPath $INSTDIR
  !ifmacrodef NSIS_HOOK_POSTINSTALL
    !insertmacro NSIS_HOOK_POSTINSTALL
  !endif
  WriteUninstaller "$INSTDIR\\uninstall.exe"
SectionEnd
Function un.onInit
  StrCpy $UpdateMode 0
  StrCpy $PassiveMode 0
FunctionEnd
Section Uninstall
  !ifmacrodef NSIS_HOOK_PREUNINSTALL
    !insertmacro NSIS_HOOK_PREUNINSTALL
  !endif
SectionEnd
`,
    );
    const r = spawnSync("makensis", ["-V2", "-WX", script], { encoding: "utf8" });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  });
});
