import * as nodeFs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  ADDIN_ID,
  AddinInstaller,
  addinEnvFrom,
  detectRevit,
  manifestXml,
  readManifest,
  RECORD_FILE,
  type AddinEnv,
  type AddinFs,
  WINDOWS_ONLY_DETAIL,
} from "../src/addin/install.js";
import { AutocadInstaller } from "../src/addin/autocadInstall.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";

const repoManifest = fileURLToPath(new URL("../../revit-addin/T3Lab.Revit.addin", import.meta.url));

/** A fake PC: %APPDATA%, %ProgramData%, %ProgramFiles% under one temp folder. */
function pc() {
  const root = mkdtempSync(join(tmpdir(), "t3-addin-"));
  const env: AddinEnv = { appData: join(root, "AppData", "Roaming"), programData: join(root, "ProgramData"), programFiles: [join(root, "Program Files")] };
  mkdirSync(env.appData!, { recursive: true });
  const addins = join(env.appData!, "Autodesk", "Revit", "Addins");
  return { root, env, addins };
}

/** A bundle as package-resources.mjs lays it out. */
function bundle(root: string, version: string, years = ["2024", "2025", "2026", "2027"], dll = `dll ${version}`) {
  const dir = join(root, `bundle-${version}-${Math.random().toString(36).slice(2)}`);
  for (const y of years) {
    mkdirSync(join(dir, y), { recursive: true });
    writeFileSync(join(dir, y, "T3Lab.Revit.dll"), `${dll} for ${y}`);
    if (y !== "2024") writeFileSync(join(dir, y, "T3Lab.Revit.deps.json"), "{}");
    writeFileSync(join(dir, y, "T3Lab.Revit.pdb"), "symbols");
    writeFileSync(join(dir, y, "T3Lab.Revit.addin"), "template");
  }
  writeFileSync(join(dir, "addin.json"), JSON.stringify({ name: "T3Lab Harness", version, addInId: ADDIN_ID, years }));
  return dir;
}

/** node:fs where some paths are "in use by Revit": overwriting or deleting them fails like on Windows. */
function lockingFs(locked: Set<string>): AddinFs {
  const busy = (p: unknown) => {
    if (locked.has(String(p))) throw Object.assign(new Error(`EBUSY: resource busy or locked, '${String(p)}'`), { code: "EBUSY" });
  };
  return {
    ...nodeFs,
    renameSync: (a, b) => {
      busy(b);
      busy(a);
      return nodeFs.renameSync(a, b);
    },
    unlinkSync: (p) => {
      busy(p);
      return nodeFs.unlinkSync(p);
    },
    copyFileSync: (a, b, m) => {
      busy(b);
      return nodeFs.copyFileSync(a, b, m);
    },
    writeFileSync: ((p: nodeFs.PathOrFileDescriptor, ...rest: unknown[]) => {
      busy(p);
      return (nodeFs.writeFileSync as (...a: unknown[]) => void)(p, ...rest);
    }) as typeof nodeFs.writeFileSync,
  };
}

describe("Revit year detection", () => {
  it("finds a year by the per-user add-ins folder, Revit's settings folder, the all-users folder or Revit.exe", () => {
    const { env } = pc();
    expect(detectRevit(env, "2025")).toEqual({ found: false });
    mkdirSync(join(env.appData!, "Autodesk", "Revit", "Addins", "2024"), { recursive: true });
    mkdirSync(join(env.appData!, "Autodesk", "Revit", "Autodesk Revit 2025"), { recursive: true });
    mkdirSync(join(env.programData!, "Autodesk", "Revit", "Addins", "2026"), { recursive: true });
    mkdirSync(join(env.programFiles![0]!, "Autodesk", "Revit 2027"), { recursive: true });
    expect(detectRevit(env, "2027")).toEqual({ found: false }); // the folder alone is not enough
    writeFileSync(join(env.programFiles![0]!, "Autodesk", "Revit 2027", "Revit.exe"), "");
    expect(detectRevit(env, "2024")).toEqual({ found: true, by: "per-user add-ins folder" });
    expect(detectRevit(env, "2025")).toEqual({ found: true, by: "Revit's per-user settings" });
    expect(detectRevit(env, "2026")).toEqual({ found: true, by: "all-users add-ins folder" });
    expect(detectRevit(env, "2027")).toEqual({ found: true, by: "Revit.exe" });
  });

  it("reads the Windows environment names", () => {
    expect(addinEnvFrom({ APPDATA: "C:\\Users\\a\\AppData\\Roaming", ProgramData: "C:\\ProgramData", ProgramFiles: "C:\\Program Files", ProgramW6432: "C:\\Program Files" })).toEqual({
      appData: "C:\\Users\\a\\AppData\\Roaming", programData: "C:\\ProgramData", programFiles: ["C:\\Program Files"],
    });
    expect(addinEnvFrom({})).toEqual({ programFiles: [] });
  });
});

describe("add-in install", () => {
  it("installs for each Revit year found: the manifest and a versioned T3Lab folder; skips the others", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2025"), { recursive: true });
    mkdirSync(join(env.programData!, "Autodesk", "Revit", "Addins", "2026"), { recursive: true });
    const inst = new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false });
    const r = inst.install();
    expect(r.changes.map((c) => [c.year, c.action, c.folder])).toEqual([["2024", "skipped", undefined], ["2025", "installed", "0.1.0"], ["2026", "installed", "0.1.0"], ["2027", "skipped", undefined]]);
    expect(r.restartRevit).toBe(false);
    expect(readdirSync(join(addins, "2025")).sort()).toEqual(["T3Lab", "T3Lab.Revit.addin"]);
    expect(readdirSync(join(addins, "2025", "T3Lab", "0.1.0")).sort()).toEqual([RECORD_FILE, "T3Lab.Revit.deps.json", "T3Lab.Revit.dll"]); // no pdb, no template
    expect(readFileSync(join(addins, "2025", "T3Lab", "0.1.0", "T3Lab.Revit.dll"), "utf8")).toBe("dll 0.1.0 for 2025");
    const xml = readFileSync(join(addins, "2025", "T3Lab.Revit.addin"), "utf8");
    expect(xml).toContain("<Assembly>T3Lab\\0.1.0\\T3Lab.Revit.dll</Assembly>");
    expect(xml).toContain(`<AddInId>${ADDIN_ID}</AddInId>`);
    expect(existsSync(join(addins, "2024"))).toBe(false); // nothing for Revit years that are not there
    expect(r.status.years.map((y) => [y.year, y.state])).toEqual([["2024", "no-revit"], ["2025", "current"], ["2026", "current"], ["2027", "no-revit"]]);
    // Again: nothing to do.
    expect(inst.install().changes.filter((c) => c.action !== "skipped").map((c) => c.action)).toEqual(["unchanged", "unchanged"]);
  });

  it("updates to a new version in a new folder and removes the old one", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2026"), { recursive: true });
    new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false }).install();
    const next = new AddinInstaller({ bundleDir: bundle(root, "0.2.0"), env, revitRunning: () => false });
    expect(next.status().years.find((y) => y.year === "2026")).toMatchObject({ state: "older", installed: { version: "0.1.0", folder: "0.1.0", filesPresent: true } });
    const r = next.install();
    expect(r.changes.find((c) => c.year === "2026")).toEqual({ year: "2026", action: "updated", folder: "0.2.0" });
    expect(readdirSync(join(addins, "2026", "T3Lab"))).toEqual(["0.2.0"]);
    expect(readManifest(join(addins, "2026"))).toMatchObject({ folder: "0.2.0" });
  });

  it("puts the new DLL side by side when Revit has the old one open, and tells the user to restart Revit", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2026"), { recursive: true });
    new AddinInstaller({ bundleDir: bundle(root, "0.1.0", undefined, "first build"), env, revitRunning: () => false }).install();
    const loaded = join(addins, "2026", "T3Lab", "0.1.0", "T3Lab.Revit.dll");
    const locked = new Set([loaded]);
    // Repair with a different build of the same version while Revit runs: 0.1.0\ cannot be overwritten.
    const repair = new AddinInstaller({ bundleDir: bundle(root, "0.1.0", undefined, "fixed build"), env, fs: lockingFs(locked), revitRunning: () => true });
    const r = repair.install();
    const c = r.changes.find((x) => x.year === "2026")!;
    expect(c).toMatchObject({ action: "side-by-side", folder: "0.1.0-2", leftover: [loaded] });
    expect(r.restartRevit).toBe(true);
    expect(readFileSync(loaded, "utf8")).toBe("first build for 2026"); // the loaded DLL was not touched
    expect(readFileSync(join(addins, "2026", "T3Lab", "0.1.0-2", "T3Lab.Revit.dll"), "utf8")).toBe("fixed build for 2026");
    expect(readManifest(join(addins, "2026"))).toMatchObject({ folder: "0.1.0-2" });
    expect(r.status.years.find((y) => y.year === "2026")).toMatchObject({ state: "current" });

    // Revit closed: the next run cleans up the old folder.
    locked.clear();
    const again = repair.install().changes.find((x) => x.year === "2026")!;
    expect(again.leftover).toBeUndefined();
    expect(readdirSync(join(addins, "2026", "T3Lab")).length).toBe(1);
  });

  it("an update while Revit runs keeps the loaded version until Revit restarts", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2025"), { recursive: true });
    new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false }).install();
    const loaded = join(addins, "2025", "T3Lab", "0.1.0", "T3Lab.Revit.dll");
    const r = new AddinInstaller({ bundleDir: bundle(root, "0.2.0"), env, fs: lockingFs(new Set([loaded])), revitRunning: () => true }).install();
    expect(r.changes.find((c) => c.year === "2025")).toMatchObject({ action: "updated", folder: "0.2.0", leftover: [loaded] });
    expect(r.restartRevit).toBe(true);
    expect(existsSync(loaded)).toBe(true);
    expect(readManifest(join(addins, "2025"))).toMatchObject({ folder: "0.2.0" });
  });

  it("removes the first zip layout (T3Lab.Revit\\T3Lab.Revit.dll) when it installs", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2026", "T3Lab.Revit"), { recursive: true });
    writeFileSync(join(addins, "2026", "T3Lab.Revit", "T3Lab.Revit.dll"), "zip");
    writeFileSync(join(addins, "2026", "T3Lab.Revit.addin"), readFileSync(repoManifest, "utf8"));
    expect(new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false }).install().changes.find((c) => c.year === "2026")!.action).toBe("updated");
    expect(existsSync(join(addins, "2026", "T3Lab.Revit"))).toBe(false);
  });

  it("leaves a manifest of another add-in with our file name alone", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2026"), { recursive: true });
    writeFileSync(join(addins, "2026", "T3Lab.Revit.addin"), "<RevitAddIns><AddIn><AddInId>00000000-0000-0000-0000-000000000001</AddInId></AddIn></RevitAddIns>");
    const r = new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false }).install();
    expect(r.changes.find((c) => c.year === "2026")!.action).toBe("failed");
    expect(readFileSync(join(addins, "2026", "T3Lab.Revit.addin"), "utf8")).toContain("000000000001");
  });

  it("says what is missing: no bundle, no APPDATA", () => {
    const { root, env } = pc();
    expect(new AddinInstaller({ bundleDir: undefined, env, revitRunning: () => false }).status()).toMatchObject({ available: false, detail: /does not include the Revit add-in/ });
    expect(new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env: {}, revitRunning: () => false }).install()).toMatchObject({ changes: [], status: { available: true, detail: /APPDATA is not set/ } });
  });
});

describe("add-in uninstall", () => {
  it("removes only our manifest and the files we wrote", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2025"), { recursive: true });
    mkdirSync(join(addins, "2026"), { recursive: true });
    const inst = new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false });
    inst.install();
    // Another vendor's add-in, a file the user put into our folder, and a folder we did not write.
    writeFileSync(join(addins, "2026", "Other.addin"), "<RevitAddIns/>");
    mkdirSync(join(addins, "2026", "Other"));
    writeFileSync(join(addins, "2026", "Other", "Other.dll"), "x");
    writeFileSync(join(addins, "2026", "T3Lab", "0.1.0", "notes.txt"), "mine");
    mkdirSync(join(addins, "2026", "T3Lab", "custom"));
    const r = inst.uninstall();
    expect(r.changes.map((c) => [c.year, c.action])).toEqual([["2025", "removed"], ["2026", "removed"]]);
    expect(readdirSync(join(addins, "2025"))).toEqual([]); // the year folder is Revit's: kept
    expect(readdirSync(join(addins, "2026")).sort()).toEqual(["Other", "Other.addin", "T3Lab"]);
    expect(readdirSync(join(addins, "2026", "T3Lab")).sort()).toEqual(["0.1.0", "custom"]);
    expect(readdirSync(join(addins, "2026", "T3Lab", "0.1.0"))).toEqual(["notes.txt"]);
    expect(inst.status().years.every((y) => !y.installed)).toBe(true);
    expect(inst.uninstall().changes).toEqual([]);
  });

  it("removes the manifest even when Revit has the DLL open, and the DLL on the next run", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2027"), { recursive: true });
    new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false }).install();
    const dll = join(addins, "2027", "T3Lab", "0.1.0", "T3Lab.Revit.dll");
    const locked = new Set([dll]);
    const inst = new AddinInstaller({ bundleDir: undefined, env, fs: lockingFs(locked), revitRunning: () => true });
    const r = inst.uninstall();
    expect(r.changes).toEqual([{ year: "2027", action: "removed", leftover: [dll], detail: expect.stringMatching(/in use by Revit/) }]);
    expect(r.restartRevit).toBe(true);
    expect(existsSync(join(addins, "2027", "T3Lab.Revit.addin"))).toBe(false);
    locked.clear();
    expect(inst.uninstall().changes).toEqual([{ year: "2027", action: "removed" }]);
    expect(readdirSync(join(addins, "2027"))).toEqual([]);
  });
});

describe("macOS and Linux", () => {
  it("report the Revit and AutoCAD add-ins as Windows only and write nothing", () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2026"), { recursive: true });
    for (const platform of ["darwin", "linux"] as const) {
      const inst = new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false, platform });
      expect(inst.status()).toMatchObject({ available: false, windowsOnly: true, years: [], detail: WINDOWS_ONLY_DETAIL });
      expect(inst.install().changes).toEqual([]);
      expect(inst.uninstall().changes).toEqual([]);
      expect(readdirSync(join(addins, "2026"))).toEqual([]);
      const acad = new AutocadInstaller({ bundleDir: undefined, env, platform });
      expect(acad.status()).toMatchObject({ available: false, windowsOnly: true, years: [], detail: WINDOWS_ONLY_DETAIL });
      expect(acad.install().action).toBe("skipped");
      expect(acad.uninstall().action).toBe("skipped");
    }
    // Unset is Windows (the installer hook and the existing tests).
    expect(new AddinInstaller({ bundleDir: bundle(root, "0.1.0"), env, revitRunning: () => false }).status().windowsOnly).toBeUndefined();
  });
});

describe("AddInId", () => {
  it("is the one in the repo's manifest and stays the same for every version and folder", () => {
    expect(readFileSync(repoManifest, "utf8")).toContain(`<AddInId>${ADDIN_ID}</AddInId>`);
    for (const f of ["0.1.0", "0.2.0-2", "1.0.0-beta.1"]) expect(manifestXml(f)).toContain(`<AddInId>${ADDIN_ID}</AddInId>`);
    expect(manifestXml("0.1.0").replace("0.1.0", "X")).toBe(manifestXml("0.2.0").replace("0.2.0", "X"));
  });
});

describe("revitAddin RPCs", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  function socket(port: number, token: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d)) as ServerMessage));
    let next = 1;
    const call = async (method: string, params: unknown = {}) => {
      const id = next++;
      ws.send(JSON.stringify({ id, method, params }));
      for (let i = 0; i < 300; i++) {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (m && "id" in m) return "result" in m ? m.result : Promise.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`no answer to ${method}`);
    };
    return { open: new Promise((r) => ws.once("open", r)), call, close: () => ws.close() };
  }

  it("installs from the desktop app only; the CLI token cannot", async () => {
    const { root, env, addins } = pc();
    mkdirSync(join(addins, "2026"), { recursive: true });
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, {
      db: ":memory:",
      addin: { bundleDir: bundle(root, "0.1.0"), env: { APPDATA: env.appData! }, revitRunning: () => false, platform: "win32" },
    });
    const ui = socket(core.port, "ui-token");
    const cli = socket(core.port, "cli-token");
    await Promise.all([ui.open, cli.open]);
    for (const m of ["revitAddin.status", "revitAddin.install", "revitAddin.uninstall"]) await expect(cli.call(m), m).rejects.toMatchObject({ code: "forbidden" });
    expect(existsSync(join(addins, "2026", "T3Lab.Revit.addin"))).toBe(false);
    expect(await ui.call("revitAddin.status")).toMatchObject({ available: true, version: "0.1.0", years: expect.arrayContaining([{ year: "2026", revitFound: true, foundBy: "per-user add-ins folder", state: "not-installed" }]) });
    expect(await ui.call("revitAddin.install")).toMatchObject({ restartRevit: false, changes: expect.arrayContaining([{ year: "2026", action: "installed", folder: "0.1.0" }]) });
    expect(existsSync(join(addins, "2026", "T3Lab.Revit.addin"))).toBe(true);
    expect(await ui.call("revitAddin.uninstall")).toMatchObject({ changes: [{ year: "2026", action: "removed" }] });
    ui.close();
    cli.close();
  });
});
