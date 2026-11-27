// Revit and AutoCAD from the Windows registry (src/addin/registry.ts): the parser and the year
// rules on reg.exe-shaped output (fixtures/reg/), and detection with a fake `reg query`.
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { detectAutocad } from "../src/addin/autocadInstall.js";
import { AddinInstaller, addinEnvFrom, detectRevit, type AddinEnv } from "../src/addin/install.js";
import { autocadYearsFromKeys, cachedRegistry, parseRegQuery, readAutodeskRegistry, revitYearsFromKeys, yearsFromUninstall, type RegQuery } from "../src/addin/registry.js";

const fx = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/reg/${name}`, import.meta.url)), "utf8");

/** A fake reg.exe: the fixture for each queried key, "" (reg exits 1) for the rest. Records every call. */
function fakeReg(calls: string[][] = []): RegQuery {
  const files: Record<string, string> = {
    "HKLM\\SOFTWARE\\Autodesk\\Revit": "revit-root.txt",
    "HKEY_LOCAL_MACHINE\\SOFTWARE\\Autodesk\\Revit\\2025": "revit-2025.txt",
    "HKEY_LOCAL_MACHINE\\SOFTWARE\\Autodesk\\Revit\\2026": "revit-2026.txt",
    "HKLM\\SOFTWARE\\Autodesk\\AutoCAD": "autocad-root.txt",
    "HKEY_LOCAL_MACHINE\\SOFTWARE\\Autodesk\\AutoCAD\\R24.3": "autocad-r24.3.txt",
    "HKEY_LOCAL_MACHINE\\SOFTWARE\\Autodesk\\AutoCAD\\R25.1": "autocad-r25.1.txt",
    "HKCU\\SOFTWARE\\Autodesk\\AutoCAD": "hkcu-autocad-root.txt",
    "HKEY_CURRENT_USER\\SOFTWARE\\Autodesk\\AutoCAD\\R25.0": "hkcu-autocad-r25.0.txt",
    "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall": "uninstall-hklm.txt",
  };
  return (args) => {
    calls.push(args);
    const f = files[args[0]!];
    return f ? fx(f) : "";
  };
}

describe("reg query parser", () => {
  it("reads keys and values, CRLF and the End of search line", () => {
    const keys = parseRegQuery(fx("autocad-r24.3.txt"));
    expect(keys).toEqual([
      { key: "HKEY_LOCAL_MACHINE\\SOFTWARE\\Autodesk\\AutoCAD\\R24.3", values: [{ name: "CurVer", type: "REG_SZ", data: "ACAD-7101:409" }] },
      { key: "HKEY_LOCAL_MACHINE\\SOFTWARE\\Autodesk\\AutoCAD\\R24.3\\ACAD-7101:409", values: [] },
    ]);
    const u = parseRegQuery(fx("uninstall-hklm.txt"));
    expect(u).toHaveLength(8);
    expect(u[0]!.values).toEqual([{ name: "DisplayName", type: "REG_SZ", data: "Autodesk Revit 2026" }]);
    expect(parseRegQuery("")).toEqual([]);
    expect(parseRegQuery("ERROR: The system was unable to find the specified registry key or value.\r\n")).toEqual([]);
    // A value with spaces in its name and an empty value.
    expect(parseRegQuery("HKEY_CURRENT_USER\\X\r\n    (Default)    REG_SZ\r\n    Install Dir    REG_EXPAND_SZ    %ProgramFiles%\\A B\r\n")[0]!.values).toEqual([
      { name: "(Default)", type: "REG_SZ", data: "" },
      { name: "Install Dir", type: "REG_EXPAND_SZ", data: "%ProgramFiles%\\A B" },
    ]);
  });

  it("Revit years need the REVIT- product key under the year key", () => {
    const keys = [...parseRegQuery(fx("revit-2025.txt")), ...parseRegQuery(fx("revit-2026.txt"))];
    expect(revitYearsFromKeys(keys)).toEqual({ "2026": "registry HKLM\\SOFTWARE\\Autodesk\\Revit\\2026" });
  });

  it("AutoCAD releases map to years; HKCU counts by its CurVer", () => {
    const keys = [...parseRegQuery(fx("autocad-r24.3.txt")), ...parseRegQuery(fx("autocad-r25.1.txt")), ...parseRegQuery(fx("hkcu-autocad-r25.0.txt"))];
    expect(autocadYearsFromKeys(keys)).toEqual({
      "2024": "registry HKLM\\SOFTWARE\\Autodesk\\AutoCAD\\R24.3",
      "2026": "registry HKLM\\SOFTWARE\\Autodesk\\AutoCAD\\R25.1",
      "2025": "registry HKCU\\SOFTWARE\\Autodesk\\AutoCAD\\R25.0",
    });
    // R24.1 (AutoCAD 2022) is older than the plug-in supports.
    expect(autocadYearsFromKeys(parseRegQuery("HKEY_LOCAL_MACHINE\\SOFTWARE\\Autodesk\\AutoCAD\\R24.1\\ACAD-5101:409\r\n"))).toEqual({});
  });

  it("uninstall entries: Revit, AutoCAD and Civil 3D, not LT, content or interop", () => {
    expect(yearsFromUninstall(parseRegQuery(fx("uninstall-hklm.txt")))).toEqual({
      revit: { "2026": 'uninstall entry "Autodesk Revit 2026" (HKLM)', "2027": 'uninstall entry "Revit 2027" (HKLM)' },
      autocad: { "2024": 'uninstall entry "AutoCAD 2024 - English" (HKLM)', "2025": 'uninstall entry "Autodesk Civil 3D 2025" (HKLM)' },
    });
  });
});

describe("registry detection", () => {
  it("reads both hives with reg query only, and merges keys and uninstall entries", () => {
    const calls: string[][] = [];
    const r = readAutodeskRegistry(fakeReg(calls));
    expect(r.revit).toEqual({ "2026": "registry HKLM\\SOFTWARE\\Autodesk\\Revit\\2026", "2027": 'uninstall entry "Revit 2027" (HKLM)' });
    expect(r.autocad).toEqual({
      "2024": "registry HKLM\\SOFTWARE\\Autodesk\\AutoCAD\\R24.3",
      "2025": "registry HKCU\\SOFTWARE\\Autodesk\\AutoCAD\\R25.0",
      "2026": "registry HKLM\\SOFTWARE\\Autodesk\\AutoCAD\\R25.1",
    });
    // Only queries: no add, delete, import or other reg verb ever reaches the runner.
    expect(calls.every((a) => /^HK(LM|CU|EY_LOCAL_MACHINE|EY_CURRENT_USER)\\/.test(a[0]!))).toBe(true);
    expect(calls.flat().filter((x) => /^(add|delete|import|export|copy|save|restore|load|unload|\/f|\/d)$/i.test(x))).toEqual([]);
    expect(calls.some((a) => a.includes("/s") && a.includes("DisplayName"))).toBe(true);
  });

  it("the cached reader is Windows only and runs reg once per minute", () => {
    expect(cachedRegistry("linux")).toBeUndefined();
    expect(addinEnvFrom({}, "linux").registry).toBeUndefined();
    const calls: string[][] = [];
    const read = cachedRegistry("win32", fakeReg(calls))!;
    read();
    const n = calls.length;
    read();
    expect(calls.length).toBe(n);
    // A failing reg.exe never breaks detection.
    expect(cachedRegistry("win32", () => { throw new Error("no reg.exe"); })!()).toEqual({ revit: {}, autocad: {} });
  });

  it("a registry hit installs the add-in for a year that has no folder", () => {
    const root = mkdtempSync(join(tmpdir(), "t3-reg-"));
    const env: AddinEnv = { appData: join(root, "AppData"), programFiles: [join(root, "PF")], registry: () => readAutodeskRegistry(fakeReg()) };
    mkdirSync(env.appData!, { recursive: true });
    expect(detectRevit(env, "2026")).toEqual({ found: true, by: "registry HKLM\\SOFTWARE\\Autodesk\\Revit\\2026" });
    expect(detectRevit(env, "2025")).toEqual({ found: false }); // the leftover year key alone is not enough
    expect(detectAutocad(env, "2024")).toEqual({ found: true, by: "registry HKLM\\SOFTWARE\\Autodesk\\AutoCAD\\R24.3" });
    expect(detectAutocad(env, "2027")).toEqual({ found: false });
    // A folder is checked first; a throwing registry reader counts as a miss.
    mkdirSync(join(env.appData!, "Autodesk", "Revit", "Addins", "2026"), { recursive: true });
    expect(detectRevit(env, "2026").by).toBe("per-user add-ins folder");
    expect(detectRevit({ ...env, registry: () => { throw new Error("x"); } }, "2027")).toEqual({ found: false });
    const status = new AddinInstaller({ bundleDir: undefined, env, revitRunning: () => false }).status();
    expect(status.years.find((y) => y.year === "2027")).toMatchObject({ revitFound: true, foundBy: 'uninstall entry "Revit 2027" (HKLM)', state: "not-installed" });
  });
});
