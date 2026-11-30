/**
 * The T3Lab Revit add-in, installed per user by the app (docs/architecture.md 6.7, 10.2).
 * The installer (NSIS hook) and Settings → Connections → "Install / repair add-in" run the same
 * code: apps/core/src/addin/install.ts. RPCs are for the UI token only (USER_ONLY_METHODS).
 */

/** What was found for one Revit year on this PC, for this Windows user. */
export interface RevitAddinYear {
  year: string;
  /** Revit of this year looks installed (see `foundBy`). */
  revitFound: boolean;
  /** Which place showed it: the per-user add-ins folder, Revit's per-user settings folder, the all-users add-ins folder or Revit.exe. */
  foundBy?: string;
  /** Our .addin manifest in %APPDATA%\Autodesk\Revit\Addins\<year>\, when there is one. */
  installed?: { version: string; folder: string; filesPresent: boolean };
  /**
   * - `current`: the bundled version is installed;
   * - `older` / `newer`: another version is installed;
   * - `broken`: the manifest points to a missing DLL;
   * - `not-installed`: Revit found, add-in not installed;
   * - `no-revit`: this Revit year was not found (nothing is installed for it).
   */
  state: "current" | "older" | "newer" | "broken" | "not-installed" | "no-revit";
}

export interface RevitAddinStatus {
  /** This build ships the add-in (resources/revit-addin with addin.json). */
  available: boolean;
  /** The bundled add-in version. */
  version?: string;
  /** %APPDATA%\Autodesk\Revit\Addins, when APPDATA is set. */
  addinsDir?: string;
  years: RevitAddinYear[];
  /** Revit is running (a connected add-in or Revit.exe in the process list). */
  revitRunning: boolean;
  /** Why nothing can be installed, when `available` is false or APPDATA is missing. */
  detail?: string;
  /** The Core runs on macOS or Linux: Revit (and so the add-in) is Windows only. */
  windowsOnly?: boolean;
}

export interface RevitAddinChange {
  year: string;
  /**
   * - `installed`, `updated`: files written, the manifest points to them;
   * - `side-by-side`: the old DLL is in use, so the new one went into a new folder and the manifest points there;
   * - `unchanged`: the same files were already there;
   * - `removed`: our manifest and files were deleted (uninstall);
   * - `skipped`: this Revit year was not found;
   * - `failed`: see `detail`.
   */
  action: "installed" | "updated" | "side-by-side" | "unchanged" | "removed" | "skipped" | "failed";
  /** The folder under T3Lab\ the manifest points to. */
  folder?: string;
  /** Files that could not be deleted because Revit has them open; removed on the next install or uninstall. */
  leftover?: string[];
  detail?: string;
}

export interface RevitAddinResult {
  changes: RevitAddinChange[];
  /** Revit is running and has the old add-in (or none) loaded: the user restarts Revit. Revit is never closed by the app. */
  restartRevit: boolean;
  status: RevitAddinStatus;
}
