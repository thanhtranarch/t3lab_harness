/**
 * Installs the T3Lab Revit add-in for the current Windows user, without admin rights
 * (docs/architecture.md 6.7 and 10.2, docs/release.md "Revit add-in").
 *
 * The same code runs in three places:
 *   - the NSIS installer hook (resources/revit-addin/install.mjs, run with the bundled Node);
 *   - Settings → Connections → "Install / repair add-in" (the Core, UI token only);
 *   - the release workflow, to lay out the per-year zips (`install.mjs layout`).
 *
 * Layout in %APPDATA%\Autodesk\Revit\Addins\<year>\:
 *   T3Lab.Revit.addin                      our manifest (AddInId never changes)
 *   T3Lab\<version>\T3Lab.Revit.dll, …     the add-in files, one folder per version
 *   T3Lab\<version>\.t3lab-files           the names of the files we wrote (uninstall removes only those)
 * Revit keeps a loaded DLL locked. When the folder of this version holds a different, locked
 * DLL, the files go into T3Lab\<version>-2\ (side by side) and the manifest points there, so the
 * next Revit start loads the new one. Revit is never closed. Old folders are removed when they
 * are no longer locked.
 *
 * Every path comes from the environment (APPDATA, ProgramData, ProgramFiles) and every file
 * operation goes through `AddinFs`, so the tests run on Linux with temp folders.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import type { RevitAddinChange, RevitAddinResult, RevitAddinStatus, RevitAddinYear } from "@t3lab/protocol";
import { cachedRegistry, type AutodeskRegistry } from "./registry.js";

/** The add-in's AddInId. Must never change: Revit remembers the user's "Always load" answer by it. */
export const ADDIN_ID = "82944e0d-0891-4db9-a2af-4f061cb0744d";
export const ADDIN_NAME = "T3Lab Harness";
export const MANIFEST_FILE = "T3Lab.Revit.addin";
export const ASSEMBLY_FILE = "T3Lab.Revit.dll";
/** Our folder next to the manifest. */
export const ADDIN_FOLDER = "T3Lab";
/** In each version folder: the files we wrote, one per line. */
export const RECORD_FILE = ".t3lab-files";
/** The bundle description written by scripts/package-resources.mjs. */
export const BUNDLE_FILE = "addin.json";
/** The layout of the first separate add-in zips: T3Lab.Revit\T3Lab.Revit.dll next to the manifest. */
const LEGACY_DLL = ["T3Lab.Revit", ASSEMBLY_FILE];
/** Files of a build that are not copied (the manifest is written by us, symbols are not shipped). */
const SKIP = /\.(addin|pdb)$/i;

/** The file operations used here: node:fs by default; tests wrap it to simulate a locked DLL. */
export type AddinFs = Pick<typeof nodeFs, "existsSync" | "statSync" | "readFileSync" | "writeFileSync" | "copyFileSync" | "renameSync" | "rmSync" | "mkdirSync" | "readdirSync" | "unlinkSync" | "rmdirSync">;

/** Where to look, from the environment of the current user. */
export interface AddinEnv {
  /** %APPDATA% (roaming): the per-user add-ins folder is under it. */
  appData?: string;
  /** %ProgramData%: Revit's installer creates Autodesk\Revit\Addins\<year> there. */
  programData?: string;
  /** %ProgramFiles% (and %ProgramW6432%): Autodesk\Revit <year>\Revit.exe. */
  programFiles?: string[];
  /** Revit and AutoCAD years in the Windows registry (read-only, registry.ts); Windows only. */
  registry?: () => AutodeskRegistry;
}

export function addinEnvFrom(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): AddinEnv {
  const get = (...names: string[]) => names.map((n) => env[n]).find((v) => !!v);
  const programFiles = [...new Set([get("ProgramW6432", "PROGRAMW6432"), get("ProgramFiles", "PROGRAMFILES")].filter((v): v is string => !!v))];
  const appData = get("APPDATA", "AppData");
  const programData = get("ProgramData", "PROGRAMDATA", "ALLUSERSPROFILE");
  const registry = cachedRegistry(platform);
  return { ...(appData ? { appData } : {}), ...(programData ? { programData } : {}), programFiles, ...(registry ? { registry } : {}) };
}

/** What the app ships: resources/revit-addin/addin.json and one folder of files per Revit year. */
export interface AddinBundle {
  dir: string;
  name: string;
  version: string;
  addInId: string;
  years: string[];
}

export function readBundle(dir: string | undefined, fs: AddinFs = nodeFs): AddinBundle | { error: string } {
  if (!dir) return { error: "This build does not include the Revit add-in." };
  const file = join(dir, BUNDLE_FILE);
  if (!fs.existsSync(file)) return { error: `This build does not include the Revit add-in (${file} is missing).` };
  try {
    const j = JSON.parse(String(fs.readFileSync(file, "utf8"))) as Partial<AddinBundle>;
    if (typeof j.version !== "string" || !Array.isArray(j.years)) throw new Error("version or years missing");
    if (j.addInId && j.addInId.toLowerCase() !== ADDIN_ID) throw new Error(`AddInId ${j.addInId} is not ${ADDIN_ID}`);
    const years = j.years.filter((y) => /^\d{4}$/.test(String(y)) && fs.existsSync(join(dir, String(y), ASSEMBLY_FILE))).map(String);
    if (!years.length) return { error: "This build does not include the Revit add-in for any Revit year." };
    return { dir, name: j.name ?? ADDIN_NAME, version: j.version, addInId: ADDIN_ID, years };
  } catch (err) {
    return { error: `${file} is not valid: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export function addinsRoot(env: AddinEnv): string | undefined {
  return env.appData ? join(env.appData, "Autodesk", "Revit", "Addins") : undefined;
}

function isDir(fs: AddinFs, p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(fs: AddinFs, p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Is Revit `year` installed for this user? Checked in order (the first hit is reported):
 * the per-user add-ins folder, Revit's per-user settings folder (created at the first start),
 * the all-users add-ins folder (created by Revit's installer), Revit.exe under Program Files, and
 * last the registry (HKLM/HKCU SOFTWARE\Autodesk\Revit\<year> or an "Autodesk Revit <year>"
 * uninstall entry; read-only, registry.ts), which also finds Revit installed somewhere else.
 */
export function detectRevit(env: AddinEnv, year: string, fs: AddinFs = nodeFs): { found: boolean; by?: string } {
  const places: [string, string | undefined, "dir" | "file"][] = [
    ["per-user add-ins folder", env.appData && join(env.appData, "Autodesk", "Revit", "Addins", year), "dir"],
    ["Revit's per-user settings", env.appData && join(env.appData, "Autodesk", "Revit", `Autodesk Revit ${year}`), "dir"],
    ["all-users add-ins folder", env.programData && join(env.programData, "Autodesk", "Revit", "Addins", year), "dir"],
    ...(env.programFiles ?? []).map((pf): [string, string, "file"] => ["Revit.exe", join(pf, "Autodesk", `Revit ${year}`, "Revit.exe"), "file"]),
  ];
  for (const [by, p, kind] of places) {
    if (p && (kind === "dir" ? isDir(fs, p) : isFile(fs, p))) return { found: true, by };
  }
  const reg = registryHit(env, "revit", year);
  return reg ? { found: true, by: reg } : { found: false };
}

/** Where the registry has this year, or undefined. Never throws. */
export function registryHit(env: AddinEnv, product: keyof AutodeskRegistry, year: string): string | undefined {
  try {
    return env.registry?.()[product][year];
  } catch {
    return undefined;
  }
}

/** The manifest. `folder` is the version folder under T3Lab\. Paths in it use backslashes (Windows). */
export function manifestXml(folder: string, name = ADDIN_NAME): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by T3Lab Harness for this Windows user. Settings → Connections → Revit add-in repairs or removes it. -->
<RevitAddIns>
  <AddIn Type="Application">
    <Name>${esc(name)}</Name>
    <Assembly>${ADDIN_FOLDER}\\${esc(folder)}\\${ASSEMBLY_FILE}</Assembly>
    <AddInId>${ADDIN_ID}</AddInId>
    <FullClassName>T3Lab.Revit.App</FullClassName>
    <VendorId>T3LAB</VendorId>
    <VendorDescription>T3Lab, https://github.com/thanhtranarch/t3lab_harness</VendorDescription>
  </AddIn>
</RevitAddIns>
`;
}

/** Our manifest in a year folder: the folder it points to, or "foreign" when the file is someone else's. */
export function readManifest(yearDir: string, fs: AddinFs = nodeFs): { folder: string | null; assembly: string } | "foreign" | null {
  const file = join(yearDir, MANIFEST_FILE);
  if (!isFile(fs, file)) return null;
  const xml = String(fs.readFileSync(file, "utf8"));
  if (!xml.toLowerCase().includes(ADDIN_ID)) return "foreign";
  const assembly = /<Assembly>\s*([^<]+?)\s*<\/Assembly>/i.exec(xml)?.[1] ?? "";
  const parts = assembly.split(/[\\/]+/);
  const folder = parts.length === 3 && parts[0] === ADDIN_FOLDER ? parts[1]! : null;
  return { folder, assembly };
}

/** "0.2.0-2" (a side-by-side folder) → "0.2.0". */
export function versionOfFolder(folder: string): string {
  return folder.replace(/-\d+$/, "");
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const pb = b.split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  for (let i = 0; i < 3; i++) {
    const d = Number(pa[i] ?? 0) - Number(pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  // A pre-release (more parts) sorts before the release.
  if (pa.length !== pb.length) return pa.length > pb.length ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

function hash(fs: AddinFs, p: string): string {
  return createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

/** A file is in use (Windows: EBUSY or EPERM/EACCES on a loaded DLL). */
function isLocked(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code;
  return code === "EBUSY" || code === "EPERM" || code === "EACCES";
}

class LockedError extends Error {}

/** The files of one Revit year in the bundle (DLLs and deps.json; not the manifest, not symbols). */
export function bundleFiles(bundle: AddinBundle, year: string, fs: AddinFs = nodeFs): string[] {
  const dir = join(bundle.dir, year);
  return (fs.readdirSync(dir) as string[]).filter((n) => !SKIP.test(n) && isFile(fs, join(dir, n))).sort();
}

/** Writes the files into `dest`; "unchanged" when they were all there already. Throws LockedError when one is in use. */
function writeFolder(fs: AddinFs, src: string, files: string[], dest: string): "written" | "unchanged" {
  fs.mkdirSync(dest, { recursive: true });
  let wrote = false;
  for (const f of files) {
    const from = join(src, f);
    const to = join(dest, f);
    if (isFile(fs, to) && hash(fs, to) === hash(fs, from)) continue;
    const tmp = `${to}.new`;
    try {
      fs.copyFileSync(from, tmp);
      fs.renameSync(tmp, to);
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* best effort */
      }
      if (isLocked(err)) throw new LockedError(to);
      throw err;
    }
    wrote = true;
  }
  const record = join(dest, RECORD_FILE);
  const text = `${files.join("\n")}\n`;
  if (!isFile(fs, record) || String(fs.readFileSync(record, "utf8")) !== text) fs.writeFileSync(record, text);
  return wrote ? "written" : "unchanged";
}

/** Removes the files a version folder's record lists, the record, and the folder when empty. Returns the files left (in use). */
function removeRecorded(fs: AddinFs, dir: string): string[] {
  const record = join(dir, RECORD_FILE);
  if (!isFile(fs, record)) return []; // not written by us: left alone
  const names = String(fs.readFileSync(record, "utf8")).split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !/[\\/]/.test(s) && s !== "." && s !== "..");
  const left: string[] = [];
  for (const n of names) {
    const p = join(dir, n);
    if (!isFile(fs, p)) continue;
    try {
      fs.unlinkSync(p);
    } catch (err) {
      if (!isLocked(err)) throw err;
      left.push(p);
    }
  }
  if (left.length) return left; // keep the record, so the next run removes them
  fs.unlinkSync(record);
  removeIfEmpty(fs, dir);
  return [];
}

function removeIfEmpty(fs: AddinFs, dir: string): void {
  try {
    if (isDir(fs, dir) && (fs.readdirSync(dir) as string[]).length === 0) fs.rmdirSync(dir);
  } catch {
    /* in use or not empty: left */
  }
}

function removeLegacy(fs: AddinFs, yearDir: string): string[] {
  const dll = join(yearDir, ...LEGACY_DLL);
  if (!isFile(fs, dll)) return [];
  try {
    fs.unlinkSync(dll);
  } catch (err) {
    if (!isLocked(err)) throw err;
    return [dll];
  }
  removeIfEmpty(fs, join(yearDir, LEGACY_DLL[0]!));
  return [];
}

function writeManifest(fs: AddinFs, yearDir: string, folder: string, name: string): void {
  const file = join(yearDir, MANIFEST_FILE);
  const xml = manifestXml(folder, name);
  if (isFile(fs, file) && String(fs.readFileSync(file, "utf8")) === xml) return;
  const tmp = `${file}.new`;
  fs.writeFileSync(tmp, xml);
  fs.renameSync(tmp, file);
}

/**
 * Installs one Revit year into `yearDir` (normally %APPDATA%\Autodesk\Revit\Addins\<year>).
 * Also used to lay out a zip (an empty folder as `yearDir`).
 */
export function installYear(bundle: AddinBundle, year: string, yearDir: string, fs: AddinFs = nodeFs): RevitAddinChange {
  try {
    const files = bundleFiles(bundle, year, fs);
    if (!files.includes(ASSEMBLY_FILE)) return { year, action: "failed", detail: `The build has no ${ASSEMBLY_FILE} for Revit ${year}.` };
    fs.mkdirSync(yearDir, { recursive: true });
    const before = readManifest(yearDir, fs);
    if (before === "foreign") return { year, action: "failed", detail: `${join(yearDir, MANIFEST_FILE)} belongs to another add-in (a different AddInId); it was left as it is.` };
    const root = join(yearDir, ADDIN_FOLDER);
    let chosen: string | undefined;
    let wrote: "written" | "unchanged" = "unchanged";
    for (let n = 1; n <= 20 && !chosen; n++) {
      const folder = n === 1 ? bundle.version : `${bundle.version}-${n}`;
      try {
        wrote = writeFolder(fs, join(bundle.dir, year), files, join(root, folder));
        chosen = folder;
      } catch (err) {
        if (!(err instanceof LockedError)) throw err;
      }
    }
    if (!chosen) return { year, action: "failed", detail: "Every add-in folder is in use. Close Revit and try again." };
    writeManifest(fs, yearDir, chosen, bundle.name);
    // Old version folders and the first zip layout: removed now, or on the next run when Revit still has them open.
    const leftover: string[] = [];
    if (isDir(fs, root)) {
      for (const d of fs.readdirSync(root) as string[]) {
        if (d !== chosen && isDir(fs, join(root, d))) leftover.push(...removeRecorded(fs, join(root, d)));
      }
    }
    leftover.push(...removeLegacy(fs, yearDir));
    const same = before && before.folder === chosen;
    const action: RevitAddinChange["action"] = chosen !== bundle.version ? "side-by-side" : same && wrote === "unchanged" ? "unchanged" : before ? "updated" : "installed";
    return { year, action, folder: chosen, ...(leftover.length ? { leftover } : {}) };
  } catch (err) {
    return { year, action: "failed", detail: err instanceof Error ? err.message : String(err) };
  }
}

/** Removes our manifest and our recorded files from one year folder; other add-ins and unknown files stay. */
export function uninstallYear(year: string, yearDir: string, fs: AddinFs = nodeFs): RevitAddinChange {
  try {
    const m = readManifest(yearDir, fs);
    const root = join(yearDir, ADDIN_FOLDER);
    const ours = isDir(fs, root) ? (fs.readdirSync(root) as string[]).filter((d) => isFile(fs, join(root, d, RECORD_FILE))) : [];
    if (m === "foreign" || (!m && !ours.length)) return { year, action: "skipped" };
    if (m) fs.unlinkSync(join(yearDir, MANIFEST_FILE));
    const leftover: string[] = [];
    for (const d of ours) leftover.push(...removeRecorded(fs, join(root, d)));
    removeIfEmpty(fs, root);
    if (m) leftover.push(...removeLegacy(fs, yearDir));
    return { year, action: "removed", ...(leftover.length ? { leftover, detail: "Some files are in use by Revit; they are removed the next time, after Revit is closed." } : {}) };
  } catch (err) {
    return { year, action: "failed", detail: err instanceof Error ? err.message : String(err) };
  }
}

/** True when Revit.exe runs for any user session we can see. Windows only; never stops it. */
export function revitProcessRunning(platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== "win32") return false;
  try {
    const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq Revit.exe", "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    return /"revit\.exe"/i.test(out);
  } catch {
    return false;
  }
}

export interface AddinInstallerOptions {
  bundleDir: string | undefined;
  env: AddinEnv;
  fs?: AddinFs;
  /** Revit is running; by default Revit.exe in the process list. The Core adds connected add-ins. */
  revitRunning?: () => boolean;
  /** The OS the Core runs on. Anything but win32 reports the add-in as Windows only and installs nothing. Unset: win32. */
  platform?: NodeJS.Platform;
}

/** The text the Core gives for an Autodesk add-in on macOS or Linux. */
export const WINDOWS_ONLY_DETAIL = "Windows only: Revit and AutoCAD for Windows run on Windows, so this add-in cannot be installed on macOS or Linux.";

/** Status, install and uninstall over every Revit year the bundle has. */
export class AddinInstaller {
  private readonly fs: AddinFs;

  constructor(private readonly o: AddinInstallerOptions) {
    this.fs = o.fs ?? nodeFs;
  }

  private bundle(): AddinBundle | { error: string } {
    return readBundle(this.o.bundleDir, this.fs);
  }

  private running(): boolean {
    try {
      return (this.o.revitRunning ?? (() => revitProcessRunning()))();
    } catch {
      return false;
    }
  }

  private windowsOnly(): boolean {
    return (this.o.platform ?? "win32") !== "win32";
  }

  status(): RevitAddinStatus {
    if (this.windowsOnly()) return { available: false, years: [], revitRunning: false, detail: WINDOWS_ONLY_DETAIL, windowsOnly: true };
    const b = this.bundle();
    const root = addinsRoot(this.o.env);
    const available = !("error" in b);
    const years = available ? b.years : ["2024", "2025", "2026", "2027"];
    const out: RevitAddinYear[] = years.map((year) => {
      const d = detectRevit(this.o.env, year, this.fs);
      const m = root ? readManifest(join(root, year), this.fs) : null;
      const installed = m && m !== "foreign" ? { version: m.folder ? versionOfFolder(m.folder) : "unknown", folder: m.folder ?? m.assembly, filesPresent: !!m.folder && isFile(this.fs, join(root!, year, ADDIN_FOLDER, m.folder, ASSEMBLY_FILE)) } : undefined;
      const state: RevitAddinYear["state"] = installed
        ? !installed.filesPresent ? "broken"
        : !available || installed.version === "unknown" ? "older"
        : (({ "-1": "older", "0": "current", "1": "newer" }) as const)[String(compareVersions(installed.version, b.version)) as "-1" | "0" | "1"]
        : d.found ? "not-installed" : "no-revit";
      return { year, revitFound: d.found, ...(d.by ? { foundBy: d.by } : {}), ...(installed ? { installed } : {}), state };
    });
    return {
      available,
      ...(available ? { version: b.version } : {}),
      ...(root ? { addinsDir: root } : {}),
      years: out,
      revitRunning: this.running(),
      ...("error" in b ? { detail: b.error } : !root ? { detail: "APPDATA is not set, so the Revit add-ins folder cannot be found." } : {}),
    };
  }

  /** Installs for every Revit year found (or the given years, e.g. for a test). */
  install(years?: string[]): RevitAddinResult {
    if (this.windowsOnly()) return { changes: [], restartRevit: false, status: this.status() };
    const b = this.bundle();
    const root = addinsRoot(this.o.env);
    if ("error" in b || !root) return { changes: [], restartRevit: false, status: this.status() };
    const changes = b.years.map((year): RevitAddinChange => {
      const wanted = years ? years.includes(year) : detectRevit(this.o.env, year, this.fs).found;
      return wanted ? installYear(b, year, join(root, year), this.fs) : { year, action: "skipped", detail: `Revit ${year} was not found.` };
    });
    const changed = changes.some((c) => c.action === "installed" || c.action === "updated" || c.action === "side-by-side");
    const status = this.status();
    return { changes, restartRevit: changed && status.revitRunning, status };
  }

  /** Removes our files from every year folder under the add-ins folder. */
  uninstall(): RevitAddinResult {
    if (this.windowsOnly()) return { changes: [], restartRevit: false, status: this.status() };
    const root = addinsRoot(this.o.env);
    const changes: RevitAddinChange[] = [];
    if (root && isDir(this.fs, root)) {
      for (const year of (this.fs.readdirSync(root) as string[]).filter((y) => /^\d{4}$/.test(y)).sort()) {
        const c = uninstallYear(year, join(root, year), this.fs);
        if (c.action !== "skipped") changes.push(c);
      }
    }
    const status = this.status();
    return { changes, restartRevit: changes.some((c) => c.action === "removed") && status.revitRunning, status };
  }
}

/** One line per change, for the installer's log and the CLI. */
export function describeChange(c: RevitAddinChange, version?: string): string {
  const where = c.folder ? ` (T3Lab\\${c.folder})` : "";
  const text: Record<RevitAddinChange["action"], string> = {
    installed: `installed ${version ?? ""}${where}`,
    updated: `updated to ${version ?? ""}${where}`,
    "side-by-side": `the old add-in is in use, so ${version ?? "the new version"} was put next to it${where}; restart Revit to load it`,
    unchanged: `already up to date${where}`,
    removed: "removed",
    skipped: "skipped",
    failed: "failed",
  };
  return `Revit ${c.year}: ${text[c.action].replace(/\s+/g, " ").trim()}${c.detail ? `. ${c.detail}` : ""}${c.leftover?.length ? ` (in use, removed later: ${c.leftover.length} file${c.leftover.length > 1 ? "s" : ""})` : ""}`;
}
