/**
 * resources/revit-addin/install.mjs: the Revit add-in installer as a command, bundled by
 * scripts/package-resources.mjs and run with the bundled Node by the NSIS hook
 * (apps/desktop/src-tauri/windows/hooks.nsh) and by the release workflow.
 *
 *   node install.mjs install                 every Revit year found, for this Windows user
 *   node install.mjs uninstall               our manifest and files only
 *   node install.mjs status                  JSON
 *   node install.mjs layout --year 2026 --out <dir>   the per-user layout of one year (for the zip)
 * Options: --bundle <dir> (default: the folder of this file), --years 2025,2026 (no detection).
 *
 * Exit code 0, also when no Revit was found; 2 when a year failed. The installer never fails
 * because of the add-in: it prints the reason instead.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AddinInstaller, addinEnvFrom, describeChange, installYear, readBundle } from "./install.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { bundle: { type: "string" }, years: { type: "string" }, year: { type: "string" }, out: { type: "string" } },
});
const bundleDir = values.bundle ?? dirname(fileURLToPath(import.meta.url));
const cmd = positionals[0] ?? "status";
const installer = new AddinInstaller({ bundleDir, env: addinEnvFrom(process.env), platform: process.platform });

if (cmd === "status") {
  console.log(JSON.stringify(installer.status(), null, 2));
} else if (cmd === "install" || cmd === "uninstall") {
  const r = cmd === "install" ? installer.install(values.years ? values.years.split(",").map((s) => s.trim()) : undefined) : installer.uninstall();
  if (!r.status.available && cmd === "install") console.log(`T3Lab Revit add-in: ${r.status.detail}`);
  else if (!r.status.addinsDir) console.log(`T3Lab Revit add-in: ${r.status.detail}`);
  else if (!r.changes.some((c) => c.action !== "skipped")) console.log(cmd === "install" ? "T3Lab Revit add-in: no Revit 2024–2027 found for this user; nothing installed." : "T3Lab Revit add-in: nothing to remove.");
  for (const c of r.changes) console.log(`T3Lab Revit add-in: ${describeChange(c, r.status.version)}`);
  if (r.restartRevit) console.log("T3Lab Revit add-in: Revit is running. Restart Revit to load the new add-in (it was not closed).");
  if (r.changes.some((c) => c.action === "failed")) process.exitCode = 2;
} else if (cmd === "layout") {
  const b = readBundle(bundleDir);
  if ("error" in b || !values.year || !values.out) {
    console.error("error" in b ? b.error : "layout needs --year and --out");
    process.exit(1);
  }
  const c = installYear(b, values.year, values.out);
  console.log(describeChange(c, b.version));
  if (c.action === "failed") process.exit(1);
} else {
  console.error(`Unknown command ${cmd}. Use install, uninstall, status or layout.`);
  process.exit(1);
}
