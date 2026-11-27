/**
 * Revit and AutoCAD installs from the Windows registry, read-only (docs/release.md "Revit add-in").
 * Used in addition to the folder checks of detectRevit / detectAutocad: a hit here is enough to
 * install the add-in for that year, a miss changes nothing.
 *
 * Read with `reg query` (reg.exe, spawned without a shell, Windows only). Nothing here writes to
 * the registry: the only command run is `reg query`. The parser is pure and tested on Linux with
 * reg.exe-shaped output (apps/core/test/fixtures/reg/).
 *
 * Keys read, per machine (HKLM) and per user (HKCU), 64-bit view:
 *   SOFTWARE\Autodesk\Revit\<year>\REVIT-…            a Revit year with its product key
 *   SOFTWARE\Autodesk\AutoCAD\R<rel>\ACAD-…:<lang>    an AutoCAD release with its product key
 *   SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*  DisplayName "Autodesk Revit 2026",
 *                                                         "AutoCAD 2026 - English", "Autodesk Civil 3D 2026", …
 * What was checked against which source is in docs/release.md ("Registry").
 */
import { execFileSync } from "node:child_process";

/** One key of `reg query` output with its values. */
export interface RegKey {
  key: string;
  values: { name: string; type: string; data: string }[];
}

/** The year each AutoCAD release key stands for (R24.3 = AutoCAD 2024, as in the AutoCAD.NET package versions). */
export const AUTOCAD_RELEASES: Record<string, string> = { "R24.3": "2024", "R25.0": "2025", "R25.1": "2026", "R26.0": "2027" };

/** Parses the text reg.exe prints: key lines start with HKEY_, value lines with spaces and "name    REG_x    data". */
export function parseRegQuery(text: string): RegKey[] {
  const out: RegKey[] = [];
  let cur: RegKey | undefined;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (/^HKEY_[A-Z_]+(\\|$)/.test(line)) {
      cur = { key: line, values: [] };
      out.push(cur);
      continue;
    }
    const m = /^\s+(.*?)\s{2,}(REG_[A-Z_]+)(?:\s{2,}(.*))?$/.exec(line);
    if (m && cur) cur.values.push({ name: m[1]!, type: m[2]!, data: m[3] ?? "" });
  }
  return out;
}

/** The last part of a key path. */
const leaf = (key: string) => key.slice(key.lastIndexOf("\\") + 1);
/** "HKEY_LOCAL_MACHINE\…" → "HKLM", for the "found by" text. */
const hive = (key: string) => (key.startsWith("HKEY_CURRENT_USER") ? "HKCU" : "HKLM");

/** Revit years from the subkeys of …\Autodesk\Revit\<year> (each listing is the output of one `reg query` of a year key). */
export function revitYearsFromKeys(yearListings: RegKey[]): Record<string, string> {
  const found: Record<string, string> = {};
  for (const k of yearListings) {
    const m = /\\Autodesk\\Revit\\(20\d\d)\\(REVIT-[^\\]+)$/i.exec(k.key);
    if (m && !found[m[1]!]) found[m[1]!] = `registry ${hive(k.key)}\\SOFTWARE\\Autodesk\\Revit\\${m[1]}`;
  }
  return found;
}

/** AutoCAD years from …\Autodesk\AutoCAD\R<rel>\ACAD-xxxx:yyy product keys (HKLM) or a CurVer value (HKCU). */
export function autocadYearsFromKeys(keys: RegKey[]): Record<string, string> {
  const found: Record<string, string> = {};
  for (const k of keys) {
    const product = /\\Autodesk\\AutoCAD\\(R\d+\.\d+)\\ACAD-[0-9A-Z]{4}:[0-9A-F]+$/i.exec(k.key);
    const release = /\\Autodesk\\AutoCAD\\(R\d+\.\d+)$/i.exec(k.key);
    const rel = product?.[1] ?? (release && k.values.some((v) => v.name === "CurVer" && /^ACAD-/i.test(v.data)) ? release[1] : undefined);
    const year = rel && AUTOCAD_RELEASES[rel.toUpperCase()];
    if (year && !found[year]) found[year] = `registry ${hive(k.key)}\\SOFTWARE\\Autodesk\\AutoCAD\\${rel}`;
  }
  return found;
}

/** Revit and AutoCAD (and Civil 3D, which is AutoCAD-based) years from the DisplayName of uninstall entries. */
export function yearsFromUninstall(keys: RegKey[]): { revit: Record<string, string>; autocad: Record<string, string> } {
  const revit: Record<string, string> = {};
  const autocad: Record<string, string> = {};
  for (const k of keys) {
    const name = k.values.find((v) => v.name === "DisplayName")?.data.trim();
    if (!name) continue;
    const by = `uninstall entry "${name}" (${hive(k.key)})`;
    const r = /^(?:Autodesk )?Revit (20\d\d)(?:$|[ .])/i.exec(name);
    if (r && !/\b(LT|Viewer|Content|Interoperability|Server)\b/i.test(name)) revit[r[1]!] ??= by;
    const a = /^(?:Autodesk )?(?:AutoCAD|Civil 3D) (20\d\d)(?:$|[ .])/i.exec(name);
    if (a) autocad[a[1]!] ??= by;
  }
  return { revit, autocad };
}

export interface AutodeskRegistry {
  /** year → where it was found */
  revit: Record<string, string>;
  autocad: Record<string, string>;
}

/** Runs `reg query <args>`; "" when the key does not exist (reg.exe exits 1). */
export type RegQuery = (args: string[]) => string;

export const regExe: RegQuery = (args) => {
  try {
    return execFileSync("reg.exe", ["query", ...args, "/reg:64"], { encoding: "utf8", windowsHide: true, timeout: 5000, shell: false, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
};

const ROOTS = ["HKLM\\SOFTWARE", "HKCU\\SOFTWARE"];
const UNINSTALL = "Microsoft\\Windows\\CurrentVersion\\Uninstall";

/** Reads both hives. Every call is a `reg query`; nothing is written. */
export function readAutodeskRegistry(query: RegQuery = regExe): AutodeskRegistry {
  const revitKeys: RegKey[] = [];
  const acadKeys: RegKey[] = [];
  const uninstall: RegKey[] = [];
  for (const root of ROOTS) {
    // Revit: the year keys, then the product key under each year.
    for (const k of parseRegQuery(query([`${root}\\Autodesk\\Revit`]))) {
      if (/\\Autodesk\\Revit\\20\d\d$/i.test(k.key)) revitKeys.push(...parseRegQuery(query([k.key])));
    }
    // AutoCAD: the release keys we know, each listed with its product keys (and CurVer for HKCU).
    for (const k of parseRegQuery(query([`${root}\\Autodesk\\AutoCAD`]))) {
      const rel = /\\Autodesk\\AutoCAD\\(R\d+\.\d+)$/i.exec(k.key)?.[1];
      if (rel && AUTOCAD_RELEASES[rel.toUpperCase()]) acadKeys.push(...parseRegQuery(query([k.key])));
    }
    uninstall.push(...parseRegQuery(query([`${root}\\${UNINSTALL}`, "/s", "/v", "DisplayName"])));
  }
  const u = yearsFromUninstall(uninstall);
  return { revit: { ...u.revit, ...revitYearsFromKeys(revitKeys) }, autocad: { ...u.autocad, ...autocadYearsFromKeys(acadKeys) } };
}

/** A reader that runs reg.exe at most once a minute (status is asked for often). Windows only. */
export function cachedRegistry(platform: NodeJS.Platform = process.platform, query: RegQuery = regExe, ttlMs = 60_000): (() => AutodeskRegistry) | undefined {
  if (platform !== "win32") return undefined;
  let at = 0;
  let last: AutodeskRegistry = { revit: {}, autocad: {} };
  return () => {
    if (!at || Date.now() - at > ttlMs) {
      try {
        last = readAutodeskRegistry(query);
      } catch {
        last = { revit: {}, autocad: {} };
      }
      at = Date.now();
    }
    return last;
  };
}
