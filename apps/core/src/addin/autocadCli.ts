/**
 * resources/autocad-addin/install.mjs: the AutoCAD plug-in installer as a command, bundled by
 * scripts/package-resources.mjs and run with the bundled Node by the NSIS hook.
 *
 *   node install.mjs install | uninstall | status      (--bundle <dir>, --years 2025,2026)
 *   node install.mjs layout --out <dir>               the bundle folder for the manual-install zip
 *
 * Exit code 0, also when no AutoCAD was found; 2 when the install failed. The installer never
 * fails because of the plug-in: it prints the reason instead.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AutocadInstaller, describeAutocad } from "./autocadInstall.js";
import { addinEnvFrom } from "./install.js";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { bundle: { type: "string" }, years: { type: "string" }, out: { type: "string" } } });
const installer = new AutocadInstaller({ bundleDir: values.bundle ?? dirname(fileURLToPath(import.meta.url)), env: addinEnvFrom(process.env), platform: process.platform });
const cmd = positionals[0] ?? "status";
if (cmd === "status") console.log(JSON.stringify(installer.status(), null, 2));
else if (cmd === "layout") {
  if (!values.out) {
    console.error("layout needs --out");
    process.exit(1);
  }
  console.log(installer.layout(values.out));
}
else if (cmd === "install" || cmd === "uninstall") {
  const r = cmd === "install" ? installer.install(values.years?.split(",").map((s) => s.trim())) : installer.uninstall();
  console.log(`T3Lab AutoCAD plug-in: ${describeAutocad(r, r.status.version)}`);
  if (r.restartAutocad) console.log("T3Lab AutoCAD plug-in: restart AutoCAD to load the new plug-in (it was not closed).");
  if (r.action === "failed") process.exitCode = 2;
} else {
  console.error(`Unknown command ${cmd}. Use install, uninstall, status or layout.`);
  process.exit(1);
}
