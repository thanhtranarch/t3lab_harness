/**
 * The T3Lab AutoCAD plug-in (docs/architecture.md 6.7, AutoCAD): the same bridge protocol as the
 * Revit add-in (named pipe, hello with app "AutoCAD", version and drawing). It is installed per
 * user as an autoloader bundle, %APPDATA%\Autodesk\ApplicationPlugins\T3Lab.AutoCAD.bundle,
 * by apps/core/src/addin/autocadInstall.ts. Its RPCs are for the UI token only.
 */

/** AutoCAD releases the plug-in is built for, with the series names PackageContents.xml uses. */
export const AUTOCAD_YEARS = ["2024", "2025", "2026", "2027"] as const;
export type AutocadYear = (typeof AUTOCAD_YEARS)[number];
export const AUTOCAD_SERIES: Record<AutocadYear, string> = { "2024": "R24.3", "2025": "R25.0", "2026": "R25.1", "2027": "R26.0" };

/** One drawing open in an AutoCAD window, as the plug-in reports it. */
export interface AutocadOpenDrawing {
  title: string;
  /** Empty for a drawing that was never saved. */
  path?: string;
  readOnly: boolean;
  active: boolean;
}

export interface AutocadAddinYear {
  year: string;
  /** Series name in PackageContents.xml, e.g. R25.0. */
  series: string;
  autocadFound: boolean;
  foundBy?: string;
  /** This year's plug-in DLL is in the installed bundle. */
  installed: boolean;
}

export interface AutocadAddinStatus {
  /** This build ships the plug-in (resources/autocad-addin with addin.json). */
  available: boolean;
  version?: string;
  /** %APPDATA%\Autodesk\ApplicationPlugins\T3Lab.AutoCAD.bundle */
  bundleDir?: string;
  /** The version in the installed PackageContents.xml. */
  installedVersion?: string;
  /** current, older, newer, not-installed, broken (PackageContents points to a missing DLL), no-autocad. */
  state: "current" | "older" | "newer" | "not-installed" | "broken" | "no-autocad";
  years: AutocadAddinYear[];
  autocadRunning: boolean;
  detail?: string;
  /** The Core runs on macOS or Linux: AutoCAD for Windows (and so the plug-in) is Windows only. */
  windowsOnly?: boolean;
}

export interface AutocadAddinResult {
  /** installed, updated, side-by-side (the old DLL is in use), unchanged, removed, failed. */
  action: "installed" | "updated" | "side-by-side" | "unchanged" | "removed" | "skipped" | "failed";
  /** The version folder under Contents\ that PackageContents.xml points to. */
  folder?: string;
  years: string[];
  leftover?: string[];
  restartAutocad: boolean;
  detail?: string;
  status: AutocadAddinStatus;
}
