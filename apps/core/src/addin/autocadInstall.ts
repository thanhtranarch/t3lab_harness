/**
 * Installs the T3Lab AutoCAD plug-in for the current Windows user, without admin rights
 * (docs/architecture.md 6.7 AutoCAD, docs/release.md "AutoCAD plug-in"). Same pattern as the
 * Revit add-in (install.ts): one implementation run by the NSIS hook
 * (resources/autocad-addin/install.mjs) and by Settings → Connections → Autodesk →
 * "Install / repair plug-in" (`autocadAddin.*`, UI token only).
 *
 * AutoCAD's autoloader reads bundles from the per-user folder
 * %APPDATA%\Autodesk\ApplicationPlugins\ (Autodesk "Autoloader" white paper and the
 * PackageContents.xml reference). Layout:
 *   T3Lab.AutoCAD.bundle\PackageContents.xml           written last; one Components element per AutoCAD year
 *   T3Lab.AutoCAD.bundle\Contents\<version>\<year>\T3Lab.AutoCAD.dll
 *   T3Lab.AutoCAD.bundle\Contents\<version>\.t3lab-files   the files we wrote
 * Each Components element has RuntimeRequirements OS="Win64" Platform="AutoCAD*" with
 * SeriesMin = SeriesMax = that year's series (R24.3, R25.0, R25.1, R26.0), so AutoCAD and its
 * verticals (Civil 3D…) load only the build made for them, and LoadOnAutoCADStartup="True".
 * AutoCAD LT has no .NET API: it is not supported (Platform AutoCAD* does not match LT).
 * A loaded DLL is locked: the new version goes side by side (`<version>-2`), PackageContents.xml
 * points there and the user restarts AutoCAD. AutoCAD is never closed.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { AUTOCAD_SERIES, AUTOCAD_YEARS, type AutocadAddinResult, type AutocadAddinStatus, type AutocadYear } from "@t3lab/protocol";
import { registryHit, WINDOWS_ONLY_DETAIL, type AddinEnv, type AddinFs } from "./install.js";

export const BUNDLE_DIR = "T3Lab.AutoCAD.bundle";
export const ACAD_ASSEMBLY = "T3Lab.AutoCAD.dll";
export const PACKAGE_FILE = "PackageContents.xml";
const RECORD = ".t3lab-files";
/** Fixed GUIDs: the autoloader and upgrades know the package by them. Never change. */
export const PRODUCT_CODE = "{6F0B7E5C-3B1A-4C59-9D3A-9B1E7C2A4D10}";
export const UPGRADE_CODE = "{1D2E3F40-5A6B-4C7D-8E9F-0A1B2C3D4E5F}";

export interface AutocadBundle {
  dir: string;
  name: string;
  version: string;
  years: AutocadYear[];
}

export function readAutocadBundle(dir: string | undefined, fs: AddinFs = nodeFs): AutocadBundle | { error: string } {
  if (!dir) return { error: "This build does not include the AutoCAD plug-in." };
  const file = join(dir, "addin.json");
  if (!fs.existsSync(file)) return { error: `This build does not include the AutoCAD plug-in (${file} is missing).` };
  try {
    const j = JSON.parse(String(fs.readFileSync(file, "utf8"))) as { name?: string; version?: unknown; years?: unknown[] };
    if (typeof j.version !== "string" || !Array.isArray(j.years)) throw new Error("version or years missing");
    const years = j.years.map(String).filter((y): y is AutocadYear => (AUTOCAD_YEARS as readonly string[]).includes(y) && fs.existsSync(join(dir, y, ACAD_ASSEMBLY)));
    if (!years.length) return { error: "This build does not include the AutoCAD plug-in for any AutoCAD year." };
    return { dir, name: j.name ?? "T3Lab Harness", version: j.version, years };
  } catch (err) {
    return { error: `${file} is not valid: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export function pluginsRoot(env: AddinEnv): string | undefined {
  return env.appData ? join(env.appData, "Autodesk", "ApplicationPlugins") : undefined;
}

const isDir = (fs: AddinFs, p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (fs: AddinFs, p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * Is AutoCAD `year` (or a vertical built on it) installed? AutoCAD's per-user settings folder
 * (%APPDATA%\Autodesk\AutoCAD <year>, made at first start; Civil 3D uses C3D <year>), or
 * acad.exe under Program Files\Autodesk\AutoCAD <year>, and last the registry (HKLM/HKCU
 * SOFTWARE\Autodesk\AutoCAD\R<release>\ACAD-…, or an "AutoCAD <year>" / "Civil 3D <year>" uninstall
 * entry; read-only, registry.ts).
 */
export function detectAutocad(env: AddinEnv, year: string, fs: AddinFs = nodeFs): { found: boolean; by?: string } {
  const places: [string, string | undefined, "dir" | "file"][] = [
    ["AutoCAD's per-user settings", env.appData && join(env.appData, "Autodesk", `AutoCAD ${year}`), "dir"],
    ["Civil 3D's per-user settings", env.appData && join(env.appData, "Autodesk", `C3D ${year}`), "dir"],
    ...(env.programFiles ?? []).map((pf): [string, string, "file"] => ["acad.exe", join(pf, "Autodesk", `AutoCAD ${year}`, "acad.exe"), "file"]),
  ];
  for (const [by, p, kind] of places) if (p && (kind === "dir" ? isDir(fs, p) : isFile(fs, p))) return { found: true, by };
  const reg = registryHit(env, "autocad", year);
  return reg ? { found: true, by: reg } : { found: false };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** PackageContents.xml for the years in `folder` (Contents\<folder>\<year>\). */
export function packageContentsXml(version: string, folder: string, years: readonly AutocadYear[], name = "T3Lab Harness"): string {
  const series = years.map((y) => AUTOCAD_SERIES[y]);
  const comps = years
    .map(
      (y) => `  <Components Description="AutoCAD ${y}">
    <RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="${AUTOCAD_SERIES[y]}" SeriesMax="${AUTOCAD_SERIES[y]}" />
    <ComponentEntry AppName="T3LabHarness" Version="${esc(version)}" ModuleName="./Contents/${esc(folder)}/${y}/${ACAD_ASSEMBLY}" AppDescription="Connects AutoCAD to T3Lab Harness" LoadOnAutoCADStartup="True" />
  </Components>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by T3Lab Harness for this Windows user. Settings → Connections → Autodesk → AutoCAD plug-in repairs or removes it. -->
<ApplicationPackage SchemaVersion="1.0" AutodeskProduct="AutoCAD" ProductType="Application" Name="${esc(name)}" Description="T3Lab Harness bridge: lets the assistant read drawings and stage changes you review." AppVersion="${esc(version)}" Author="T3Lab" ProductCode="${PRODUCT_CODE}" UpgradeCode="${UPGRADE_CODE}">
  <CompanyDetails Name="T3Lab" Url="https://github.com/thanhtranarch/t3lab_harness" />
  <RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="${series.reduce((a, b) => (a < b ? a : b))}" SeriesMax="${series.reduce((a, b) => (a > b ? a : b))}" />
${comps}
</ApplicationPackage>
`;
}

/** The version, folder and years PackageContents.xml points to. */
export function readPackageContents(bundleDir: string, fs: AddinFs = nodeFs): { version: string; folder: string; years: string[] } | null {
  const f = join(bundleDir, PACKAGE_FILE);
  if (!fs.existsSync(f)) return null;
  const xml = String(fs.readFileSync(f, "utf8"));
  const version = /AppVersion="([^"]+)"/.exec(xml)?.[1] ?? "";
  const mods = [...xml.matchAll(/ModuleName="\.\/Contents\/([^/"]+)\/(\d{4})\//g)];
  return { version, folder: mods[0]?.[1] ?? "", years: mods.map((m) => m[2]!) };
}

function cmpVersion(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

const hash = (fs: AddinFs, p: string) => createHash("sha256").update(fs.readFileSync(p) as Buffer).digest("hex");
const locked = (err: unknown) => ["EBUSY", "EPERM", "EACCES"].includes((err as NodeJS.ErrnoException)?.code ?? "");

export function autocadProcessRunning(platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== "win32") return false;
  try {
    return /acad\.exe/i.test(execFileSync("tasklist", ["/FI", "IMAGENAME eq acad.exe", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 5000 }));
  } catch {
    return false;
  }
}

export interface AutocadInstallerOptions {
  bundleDir: string | undefined;
  env: AddinEnv;
  fs?: AddinFs;
  autocadRunning?: () => boolean;
  /** The OS the Core runs on. Anything but win32 reports the plug-in as Windows only and installs nothing. Unset: win32. */
  platform?: NodeJS.Platform;
}

export class AutocadInstaller {
  private readonly fs: AddinFs;
  constructor(private readonly o: AutocadInstallerOptions) {
    this.fs = o.fs ?? nodeFs;
  }

  private target(): string | undefined {
    const r = pluginsRoot(this.o.env);
    return r ? join(r, BUNDLE_DIR) : undefined;
  }

  private windowsOnly(): boolean {
    return (this.o.platform ?? "win32") !== "win32";
  }

  status(): AutocadAddinStatus {
    if (this.windowsOnly()) return { available: false, state: "no-autocad", years: [], autocadRunning: false, detail: WINDOWS_ONLY_DETAIL, windowsOnly: true };
    const fs = this.fs;
    const b = readAutocadBundle(this.o.bundleDir, fs);
    const dir = this.target();
    const pkg = dir ? readPackageContents(dir, fs) : null;
    const years = AUTOCAD_YEARS.map((y) => {
      const d = detectAutocad(this.o.env, y, fs);
      const installed = !!pkg && !!dir && pkg.years.includes(y) && isFile(fs, join(dir, "Contents", pkg.folder, y, ACAD_ASSEMBLY));
      return { year: y, series: AUTOCAD_SERIES[y], autocadFound: d.found, ...(d.by ? { foundBy: d.by } : {}), installed };
    });
    const anyAutocad = years.some((y) => y.autocadFound);
    const broken = !!pkg && !!dir && pkg.years.some((y) => !isFile(fs, join(dir, "Contents", pkg.folder, y, ACAD_ASSEMBLY)));
    const version = "error" in b ? undefined : b.version;
    const state: AutocadAddinStatus["state"] = broken ? "broken" : pkg ? (version && cmpVersion(pkg.version, version) < 0 ? "older" : version && cmpVersion(pkg.version, version) > 0 ? "newer" : "current") : anyAutocad ? "not-installed" : "no-autocad";
    return {
      available: !("error" in b),
      ...(version ? { version } : {}),
      ...(dir ? { bundleDir: dir } : {}),
      ...(pkg ? { installedVersion: pkg.version } : {}),
      state,
      years,
      autocadRunning: this.o.autocadRunning?.() ?? false,
      ...("error" in b ? { detail: b.error } : !dir ? { detail: "APPDATA is not set, so the per-user plug-in folder is unknown." } : {}),
    };
  }

  /** Installs or repairs for the AutoCAD years found (or `years`). */
  install(years?: string[]): AutocadAddinResult {
    if (this.windowsOnly()) return { action: "skipped", years: [], restartAutocad: false, detail: WINDOWS_ONLY_DETAIL, status: this.status() };
    const fs = this.fs;
    const b = readAutocadBundle(this.o.bundleDir, fs);
    const dir = this.target();
    const done = (r: Omit<AutocadAddinResult, "status">): AutocadAddinResult => ({ ...r, status: this.status() });
    if ("error" in b) return done({ action: "failed", years: [], restartAutocad: false, detail: b.error });
    if (!dir) return done({ action: "failed", years: [], restartAutocad: false, detail: "APPDATA is not set." });
    const want = b.years.filter((y) => (years ? years.includes(y) : detectAutocad(this.o.env, y, fs).found));
    if (!want.length) return done({ action: "skipped", years: [], restartAutocad: false, detail: "No AutoCAD 2024–2027 found for this user; nothing installed." });
    const before = readPackageContents(dir, fs);
    // Same files already in place: nothing to do.
    const same = before && before.version === b.version && want.every((y) => before.years.includes(y)) && want.every((y) => this.sameFiles(b, y, join(dir, "Contents", before.folder, y)));
    if (same && before.years.length === want.length) return done({ action: "unchanged", folder: before.folder, years: want, restartAutocad: false });
    let folder = b.version;
    let sideBySide = false;
    for (let n = 1; ; n++) {
      folder = n === 1 ? b.version : `${b.version}-${n}`;
      try {
        this.writeFolder(b, want, join(dir, "Contents", folder));
        break;
      } catch (err) {
        if (!locked(err) || n > 20) return done({ action: "failed", years: want, restartAutocad: false, detail: err instanceof Error ? err.message : String(err) });
        sideBySide = true;
      }
    }
    fs.mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `${PACKAGE_FILE}.tmp`);
    fs.writeFileSync(tmp, packageContentsXml(b.version, folder, want, b.name));
    fs.renameSync(tmp, join(dir, PACKAGE_FILE));
    const leftover = this.removeOld(dir, folder);
    const running = this.o.autocadRunning?.() ?? false;
    return done({ action: sideBySide ? "side-by-side" : before ? "updated" : "installed", folder, years: want, ...(leftover.length ? { leftover } : {}), restartAutocad: running || sideBySide });
  }

  /** The bundle for every shipped year in `<out>/T3Lab.AutoCAD.bundle` (the zip for a manual install). */
  layout(out: string): string {
    const b = readAutocadBundle(this.o.bundleDir, this.fs);
    if ("error" in b) throw new Error(b.error);
    const dir = join(out, BUNDLE_DIR);
    this.writeFolder(b, b.years, join(dir, "Contents", b.version));
    this.fs.writeFileSync(join(dir, PACKAGE_FILE), packageContentsXml(b.version, b.version, b.years, b.name));
    return dir;
  }

  uninstall(): AutocadAddinResult {
    if (this.windowsOnly()) return { action: "skipped", years: [], restartAutocad: false, detail: WINDOWS_ONLY_DETAIL, status: this.status() };
    const fs = this.fs;
    const dir = this.target();
    if (!dir || !fs.existsSync(dir)) return { action: "skipped", years: [], restartAutocad: false, detail: "Nothing to remove.", status: this.status() };
    const pkgFile = join(dir, PACKAGE_FILE);
    if (fs.existsSync(pkgFile)) fs.unlinkSync(pkgFile);
    const leftover = this.removeOld(dir, null);
    try {
      if (!leftover.length) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // kept until the next install or uninstall
    }
    return { action: "removed", years: [], ...(leftover.length ? { leftover } : {}), restartAutocad: !!leftover.length, status: this.status() };
  }

  private sameFiles(b: AutocadBundle, year: string, dest: string): boolean {
    const fs = this.fs;
    const src = join(b.dir, year);
    return (fs.readdirSync(src) as string[]).filter((f) => !/\.pdb$/i.test(f)).every((f) => isFile(fs, join(dest, f)) && hash(fs, join(src, f)) === hash(fs, join(dest, f)));
  }

  /** Copies every year into Contents\<folder>\ and records the files. Throws a lock error when a file is in use. */
  private writeFolder(b: AutocadBundle, years: string[], dest: string): void {
    const fs = this.fs;
    const written: string[] = [];
    for (const y of years) {
      const src = join(b.dir, y);
      fs.mkdirSync(join(dest, y), { recursive: true });
      for (const f of fs.readdirSync(src) as string[]) {
        if (/\.pdb$/i.test(f) || !isFile(fs, join(src, f))) continue;
        const to = join(dest, y, f);
        if (isFile(fs, to) && hash(fs, to) === hash(fs, join(src, f))) {
          written.push(`${y}/${f}`);
          continue;
        }
        fs.copyFileSync(join(src, f), to);
        written.push(`${y}/${f}`);
      }
    }
    fs.writeFileSync(join(dest, RECORD), `${written.join("\n")}\n`);
  }

  /** Removes our version folders other than `keep`; returns files still locked. */
  private removeOld(dir: string, keep: string | null): string[] {
    const fs = this.fs;
    const contents = join(dir, "Contents");
    if (!fs.existsSync(contents)) return [];
    const leftover: string[] = [];
    for (const v of fs.readdirSync(contents) as string[]) {
      if (v === keep) continue;
      const vdir = join(contents, v);
      if (!fs.existsSync(join(vdir, RECORD))) continue; // not ours
      for (const rel of String(fs.readFileSync(join(vdir, RECORD), "utf8")).split(/\r?\n/).filter(Boolean)) {
        try {
          fs.rmSync(join(vdir, ...rel.split("/")), { force: true });
        } catch (err) {
          if (locked(err)) leftover.push(join(vdir, ...rel.split("/")));
        }
      }
      if (!leftover.some((l) => l.startsWith(vdir))) fs.rmSync(vdir, { recursive: true, force: true });
    }
    return leftover;
  }
}

export function describeAutocad(r: Pick<AutocadAddinResult, "action" | "folder" | "years" | "detail">, version?: string): string {
  switch (r.action) {
    case "installed":
      return `installed ${version ?? ""} for AutoCAD ${r.years.join(", ")}`.replace("  ", " ");
    case "updated":
      return `updated to ${version ?? r.folder} for AutoCAD ${r.years.join(", ")}`;
    case "side-by-side":
      return `AutoCAD has the old plug-in open; the new one is in Contents\\${r.folder} and loads after a restart of AutoCAD`;
    case "unchanged":
      return `already up to date for AutoCAD ${r.years.join(", ")}`;
    case "removed":
      return "removed";
    case "skipped":
      return r.detail ?? "nothing to do";
    default:
      return `failed: ${r.detail ?? "unknown error"}`;
  }
}
