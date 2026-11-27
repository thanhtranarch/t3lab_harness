#!/usr/bin/env node
/**
 * Prepares what the installer ships next to the app (docs/architecture.md 10.1):
 *   resources/core/main.mjs   the Core, bundled into one file
 *   resources/cli/t3lab.mjs   the agent CLI, plus t3lab.cmd / t3lab shims
 *   resources/node/node(.exe) the pinned Node runtime, checked against its SHA-256, with its npm
 *                             (node/node_modules/npm), which installs npx servers of the MCP catalogue on the user's click
 *   resources/uv/uv(.exe)     the pinned uv, which installs the OCR worker when the user asks
 *   resources/knowledge-py/   the knowledge worker's source, lock file and extras.json (sizes of the optional parts)
 *   resources/ui/             the built web app (apps/desktop/dist), served by the Core to paired phones and browsers
 *   resources/revit-addin/    the Revit add-in per year (<year>/T3Lab.Revit.dll, deps), addin.json and install.mjs,
 *                             which the NSIS hook and Settings → Connections run to install it per user
 *   resources/autocad-addin/  the AutoCAD plug-in per year (<year>/T3Lab.AutoCAD.dll, T3Lab.AutoCAD.Core.dll), addin.json
 *                             and install.mjs (the per-user bundle in %APPDATA%\Autodesk\ApplicationPlugins)
 *
 * The add-in builds come from --addin-dir (a folder with one folder per Revit year, the name ending in
 * the year, as CI downloads them), else apps/revit-addin/dist/<year> or apps/revit-addin/bin/Release/<year>
 * (local `dotnet build -p:RevitVersion=<year>`). Sign the DLLs before this step. Without a build for
 * a year the installer ships without it and this script says so; --require-addin makes that an error.
 *
 * AutoCAD builds come from --autocad-dir (one folder per AutoCAD year, the name ending in the year),
 * else apps/autocad-addin/src/T3Lab.AutoCAD/bin/Release/<year>.
 *
 * Usage: node scripts/package-resources.mjs [--target win-x64|linux-x64|darwin-arm64] [--skip-node] [--addin-dir dir] [--require-addin] [--autocad-dir dir]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { AUTOCAD_YEARS, REVIT_YEARS } from "./release-lib.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tauri = join(repo, "apps/desktop/src-tauri");
const out = join(tauri, "resources");
const { values } = parseArgs({ options: { target: { type: "string" }, "skip-node": { type: "boolean" }, "addin-dir": { type: "string" }, "require-addin": { type: "boolean" }, "autocad-dir": { type: "string" } } });
const target = values.target ?? `${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
const isWin = target.startsWith("win");

rmSync(out, { recursive: true, force: true });

/** Licence texts of every npm package inside the bundles (MIT and similar licences require them). */
function notices(metafiles) {
  const pkgs = new Map();
  for (const m of metafiles) {
    for (const input of Object.keys(m.inputs)) {
      const i = input.lastIndexOf("node_modules/");
      if (i === -1) continue;
      const rest = input.slice(i + "node_modules/".length).split("/");
      const name = rest[0].startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
      const dir = join(repo, input.slice(0, i + "node_modules/".length), name);
      if (!pkgs.has(name)) pkgs.set(name, dir);
    }
  }
  const parts = ["Third-party software bundled in T3Lab Harness (Core and t3lab CLI).", "Node.js itself: see node/LICENSE.", ""];
  for (const [name, dir] of [...pkgs].sort(([a], [b]) => a.localeCompare(b))) {
    const pj = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const file = ["LICENSE", "LICENSE.md", "LICENSE.txt", "license", "LICENCE"].map((f) => join(dir, f)).find((f) => existsSync(f));
    parts.push("=".repeat(72), `${name} ${pj.version}  (${typeof pj.license === "string" ? pj.license : "see licence text"})`, "", file ? readFileSync(file, "utf8").trim() : "No licence file in the package.", "");
  }
  return parts.join("\n");
}

// ESM output still meets CommonJS packages (ws, MCP SDK deps) that call require(); give them one.
const banner = { js: "import { createRequire as __t3req } from 'node:module'; const require = __t3req(import.meta.url);" };
const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  conditions: ["development"], // workspace packages resolve to their TypeScript sources
  banner,
  legalComments: "external", // licence comments of bundled packages go to *.LEGAL.txt
  external: ["bufferutil", "utf-8-validate"], // optional speed-ups of ws, loaded in try/catch
  logLevel: "warning",
};

const core = await build({ ...common, metafile: true, entryPoints: [join(repo, "apps/core/src/main.ts")], outfile: join(out, "core/main.mjs") });
const cli = await build({ ...common, metafile: true, entryPoints: [join(repo, "apps/cli/src/main.ts")], outfile: join(out, "cli/t3lab.mjs") });
writeFileSync(join(out, "THIRD_PARTY_NOTICES.txt"), notices([core.metafile, cli.metafile]));

// Shims so an agent's shell can run `t3lab` with the bundled Node. They are not put on PATH.
writeFileSync(join(out, "cli/t3lab.cmd"), '@echo off\r\n"%~dp0..\\node\\node.exe" "%~dp0t3lab.mjs" %*\r\n');
writeFileSync(join(out, "cli/t3lab"), '#!/bin/sh\nd="$(dirname "$0")"\nexec "$d/../node/node" "$d/t3lab.mjs" "$@"\n');
chmodSync(join(out, "cli/t3lab"), 0o755);

/** Downloads a pinned archive once into .cache, checks its SHA-256 and extracts the listed members. */
async function pinned(name, url, t, members) {
  const cache = join(repo, ".cache", name);
  mkdirSync(cache, { recursive: true });
  const archive = join(cache, t.file);
  if (!existsSync(archive)) {
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
    writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  }
  const sha = createHash("sha256").update(readFileSync(archive)).digest("hex");
  if (sha !== t.sha256) {
    rmSync(archive);
    throw new Error(`SHA-256 mismatch for ${t.file}: got ${sha}, expected ${t.sha256}`);
  }
  const tmp = join(cache, `x-${target}`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  // tar reads .zip too (bsdtar on Windows 10+); only the listed members are extracted.
  execFileSync("tar", ["-xf", archive, "-C", tmp, ...members], { stdio: "inherit" });
  return tmp;
}

const runtimes = JSON.parse(readFileSync(join(tauri, "runtime.json"), "utf8"));
const forTarget = (name) => {
  const t = runtimes[name].targets[target];
  if (!t) throw new Error(`No pinned ${name} for ${target}. Known: ${Object.keys(runtimes[name].targets).join(", ")}`);
  return t;
};

if (!values["skip-node"]) {
  const t = forTarget("node");
  const root = t.binary.split("/")[0];
  // npm sits next to node.exe in the Windows zip and under lib/ in the Unix tarballs.
  const npmMember = isWin ? `${root}/node_modules/npm` : `${root}/lib/node_modules/npm`;
  const tmp = await pinned("node", `https://nodejs.org/dist/${runtimes.node.version}/${t.file}`, t, [t.binary, `${root}/LICENSE`, npmMember]);
  mkdirSync(join(out, "node"), { recursive: true });
  const exe = join(out, "node", isWin ? "node.exe" : "node");
  copyFileSync(join(tmp, t.binary), exe);
  chmodSync(exe, 0o755);
  copyFileSync(join(tmp, root, "LICENSE"), join(out, "node/LICENSE"));
  // findNpmCli (apps/core/src/tools/mcpCatalog.ts) looks for node/node_modules/npm/bin/npm-cli.js.
  cpSync(join(tmp, npmMember), join(out, "node", "node_modules", "npm"), { recursive: true });
  rmSync(tmp, { recursive: true, force: true });

  // uv installs the OCR worker's private Python and packages, only when the user asks (docs/architecture.md 2.4).
  const u = forTarget("uv");
  const utmp = await pinned("uv", `https://github.com/astral-sh/uv/releases/download/${runtimes.uv.version}/${u.file}`, u, [u.binary]);
  mkdirSync(join(out, "uv"), { recursive: true });
  const uvExe = join(out, "uv", isWin ? "uv.exe" : "uv");
  copyFileSync(join(utmp, u.binary), uvExe);
  chmodSync(uvExe, 0o755);
  copyFileSync(join(tauri, "licenses", "uv-LICENSE-MIT"), join(out, "uv/LICENSE-MIT"));
  rmSync(utmp, { recursive: true, force: true });
}

// The knowledge worker's source, lock file and extras.json; uv builds it on the user's PC when it is installed,
// with the optional parts (CAD/IFC formats, UMAP) the user turned on.
const kp = join(repo, "apps/knowledge-py");
const kout = join(out, "knowledge-py");
for (const f of ["pyproject.toml", "uv.lock", "extras.json", ".python-version", "LICENSE"]) {
  if (existsSync(join(kp, f))) {
    mkdirSync(kout, { recursive: true });
    copyFileSync(join(kp, f), join(kout, f));
  }
}
cpSync(join(kp, "src"), join(kout, "src"), { recursive: true, filter: (src) => !src.includes("__pycache__") });

// The web app the Core serves at `/` for phones and browsers (docs/architecture.md 9.7). Run after `pnpm build`.
const dist = join(repo, "apps/desktop/dist");
if (!existsSync(join(dist, "index.html"))) throw new Error("apps/desktop/dist is missing: run pnpm build first");
cpSync(dist, join(out, "ui"), { recursive: true, filter: (src) => !src.endsWith(".map") });

// The Revit add-in (docs/release.md "Revit add-in"): per-year builds, addin.json and the installer command.
const addinOut = join(out, "revit-addin");
const addinSrc = join(repo, "apps/revit-addin");
const csproj = readFileSync(join(addinSrc, "T3Lab.Revit.csproj"), "utf8");
const addinVersion = /<Version>([^<]+)<\/Version>/.exec(csproj)?.[1];
const addInId = /<AddInId>([^<]+)<\/AddInId>/.exec(readFileSync(join(addinSrc, "T3Lab.Revit.addin"), "utf8"))?.[1]?.trim().toLowerCase();
if (!addinVersion || !addInId) throw new Error("apps/revit-addin: no <Version> in the csproj or no <AddInId> in T3Lab.Revit.addin");
const yearDirs = (year) => {
  if (values["addin-dir"]) {
    const d = values["addin-dir"];
    if (!existsSync(d)) return [];
    return [join(d, year), ...readdirSync(d).filter((n) => new RegExp(`(^|\\D)${year}$`).test(n)).map((n) => join(d, n))];
  }
  return [join(addinSrc, "dist", year), join(addinSrc, "bin", "Release", year)];
};
const addinYears = [];
for (const year of REVIT_YEARS) {
  const src = yearDirs(year).find((d) => existsSync(join(d, "T3Lab.Revit.dll")));
  if (!src) continue;
  mkdirSync(join(addinOut, year), { recursive: true });
  for (const f of readdirSync(src)) {
    if (/\.(addin|pdb)$/i.test(f) || !statSync(join(src, f)).isFile()) continue;
    copyFileSync(join(src, f), join(addinOut, year, f));
  }
  addinYears.push(year);
}
const missingYears = REVIT_YEARS.filter((y) => !addinYears.includes(y));
if (missingYears.length) {
  const msg = `No Revit add-in build for ${missingYears.join(", ")}${values["addin-dir"] ? ` in ${values["addin-dir"]}` : ""}: the installer ships without ${missingYears.length === REVIT_YEARS.length ? "the add-in" : "those years"}. Build it first: dotnet build apps/revit-addin/T3Lab.Revit.csproj -c Release -p:RevitVersion=<year>`;
  if (values["require-addin"]) throw new Error(msg);
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : `Warning: ${msg}`);
}
mkdirSync(addinOut, { recursive: true });
writeFileSync(join(addinOut, "addin.json"), JSON.stringify({ name: "T3Lab Harness", version: addinVersion, addInId, years: addinYears }, null, 2) + "\n");
await build({ ...common, entryPoints: [join(repo, "apps/core/src/addin/cli.ts")], outfile: join(addinOut, "install.mjs") });
rmSync(join(addinOut, "install.mjs.LEGAL.txt"), { force: true });
console.log(`Revit add-in ${addinVersion} for ${addinYears.join(", ") || "no Revit year"} is in ${addinOut}`);

// The AutoCAD plug-in (docs/release.md "AutoCAD plug-in"): per-year builds, addin.json and the installer command.
const acadOut = join(out, "autocad-addin");
const acadSrc = join(repo, "apps/autocad-addin");
const acadVersion = /<Version>([^<]+)<\/Version>/.exec(readFileSync(join(acadSrc, "Directory.Build.props"), "utf8"))?.[1];
if (!acadVersion) throw new Error("apps/autocad-addin/Directory.Build.props has no <Version>");
const acadDirs = (year) => {
  const d = values["autocad-dir"];
  if (d) return existsSync(d) ? [join(d, year), ...readdirSync(d).filter((n) => new RegExp(`(^|\\D)${year}$`).test(n)).map((n) => join(d, n))] : [];
  return [join(acadSrc, "src", "T3Lab.AutoCAD", "bin", "Release", year)];
};
const acadYears = [];
for (const year of AUTOCAD_YEARS) {
  const src = acadDirs(year).find((d) => existsSync(join(d, "T3Lab.AutoCAD.dll")));
  if (!src) continue;
  mkdirSync(join(acadOut, year), { recursive: true });
  for (const f of ["T3Lab.AutoCAD.dll", "T3Lab.AutoCAD.Core.dll"]) if (existsSync(join(src, f))) copyFileSync(join(src, f), join(acadOut, year, f));
  acadYears.push(year);
}
if (acadYears.length < AUTOCAD_YEARS.length) {
  const msg = `No AutoCAD plug-in build for ${AUTOCAD_YEARS.filter((y) => !acadYears.includes(y)).join(", ")}: the installer ships without ${acadYears.length ? "those years" : "the plug-in"}. Build it: dotnet build apps/autocad-addin/src/T3Lab.AutoCAD/T3Lab.AutoCAD.csproj -c Release -p:AutocadVersion=<year>`;
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : `Warning: ${msg}`);
}
mkdirSync(acadOut, { recursive: true });
writeFileSync(join(acadOut, "addin.json"), JSON.stringify({ name: "T3Lab Harness", version: acadVersion, years: acadYears }, null, 2) + "\n");
await build({ ...common, entryPoints: [join(repo, "apps/core/src/addin/autocadCli.ts")], outfile: join(acadOut, "install.mjs") });
rmSync(join(acadOut, "install.mjs.LEGAL.txt"), { force: true });
console.log(`AutoCAD plug-in ${acadVersion} for ${acadYears.join(", ") || "no AutoCAD year"} is in ${acadOut}`);

console.log(`Resources for ${target} are in ${out}`);
