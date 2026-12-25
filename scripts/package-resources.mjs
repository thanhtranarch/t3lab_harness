#!/usr/bin/env node
/**
 * Prepares what the installer ships next to the app (docs/architecture.md 10.1):
 *   resources/core/main.mjs   the Core's launcher (turns on the V8 compile cache), and core.mjs, the Core bundled into one file
 *   resources/core/mermaid.min.js  the Mermaid browser bundle, served to the artifact frame (A11)
 *   resources/core/knowledge/packs/  the built-in knowledge packs (rules, glossaries, checklists: T3Lab's own text)
 *   resources/core/fonts/     Noto Sans (Latin + Vietnamese subsets, OFL.txt) for the PDF reports (apps/core/assets/fonts)
 *   resources/cli/t3lab.mjs   the agent CLI, plus t3lab.cmd / t3lab shims
 *   resources/node/node(.exe) the pinned Node runtime, checked against its SHA-256, with its npm
 *                             (node/node_modules/npm), which installs npx servers of the MCP catalogue on the user's click
 *   resources/uv/uv(.exe)     the pinned uv, which installs the OCR worker when the user asks
 *   resources/knowledge-py/   the knowledge worker's source, lock file and extras.json (sizes of the optional parts)
 *   resources/ui/             the built web app (apps/desktop/dist), served by the Core to paired phones and browsers
 *
 * The Revit and AutoCAD add-ins are not shipped: on the user's click the app installs the newest release
 * of their own repositories, or the fallback in packages/protocol/src/addins.lock.json (offline, update
 * checks off, no published digest, or a zip IT put in data/hosts/downloads/<tag>/) (docs/architecture.md 6.7).
 *
 * On Linux and macOS (--target linux-x64 or darwin-arm64) the build is the same without Windows-only parts;
 * the Core reports the Autodesk add-ins as "Windows only" there.
 *
 * Usage: node scripts/package-resources.mjs [--target win-x64|linux-x64|darwin-arm64] [--skip-node]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { collect, licenseProblems, noticesText } from "./third-party.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tauri = join(repo, "apps/desktop/src-tauri");
const out = join(tauri, "resources");
const { values } = parseArgs({ options: { target: { type: "string" }, "skip-node": { type: "boolean" } } });
const target = values.target ?? `${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
const isWin = target.startsWith("win");

rmSync(out, { recursive: true, force: true });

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

// main.mjs is a small launcher that turns on the V8 compile cache and then loads core.mjs, the Core itself:
// a cache can only help code that is loaded after it is on (apps/core/src/main.ts, roadmap O04).
await build({
  ...common, entryPoints: [join(repo, "apps/core/src/main.ts")], outfile: join(out, "core/main.mjs"),
  plugins: [{ name: "core-next-to-launcher", setup: (b) => b.onResolve({ filter: /^\.\/start\.js$/ }, () => ({ path: "./core.mjs", external: true })) }],
});
await build({ ...common, entryPoints: [join(repo, "apps/core/src/start.ts")], outfile: join(out, "core/core.mjs") });
// The sign-in apps of this build (public client ids, no secrets): users then only press Sign in.
// Without the variables no file is written and the app asks for an id, as before.
const signInApps = { microsoftClientId: process.env.T3_MS_CLIENT_ID?.trim(), apsClientId: process.env.T3_APS_CLIENT_ID?.trim() };
if (signInApps.microsoftClientId && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(signInApps.microsoftClientId)) throw new Error("T3_MS_CLIENT_ID is not a GUID");
if (signInApps.apsClientId && !/^[A-Za-z0-9_-]{8,200}$/.test(signInApps.apsClientId)) throw new Error("T3_APS_CLIENT_ID is not an APS Client ID");
if (signInApps.microsoftClientId || signInApps.apsClientId) {
  writeFileSync(join(out, "core/sign-in-apps.json"), `${JSON.stringify({ microsoftClientId: signInApps.microsoftClientId || undefined, apsClientId: signInApps.apsClientId || undefined }, null, 2)}\n`);
}
// Code Mode's sandbox worker: one per script, started from core/main.mjs (apps/core/src/code/sandbox.ts).
await build({ ...common, entryPoints: [join(repo, "apps/core/src/code/worker.ts")], outfile: join(out, "core/codeWorker.mjs") });
// The PDF report fonts: the bundled Core finds them in core/fonts next to main.mjs (apps/core/src/reports/ttf.ts).
cpSync(join(repo, "apps/core/assets/fonts"), join(out, "core/fonts"), { recursive: true });
// The built-in knowledge packs (Core BIM, ISO 19650, Vietnam): the bundled Core finds them in core/knowledge/packs
// next to core.mjs (apps/core/src/app.ts, PackService builtin; roadmap/t-bim-knowledge.md T.9.1).
cpSync(join(repo, "apps/core/src/knowledge/packs"), join(out, "core/knowledge/packs"), { recursive: true });
// The Mermaid browser bundle for artifact diagrams: not imported by the Core, served as a file at
// /artifact-frame/mermaid.js; the bundled Core finds it next to main.mjs (apps/core/src/artifacts/framePage.ts).
copyFileSync(createRequire(join(repo, "apps/core/package.json")).resolve("mermaid/dist/mermaid.min.js"), join(out, "core/mermaid.min.js"));
await build({ ...common, entryPoints: [join(repo, "apps/cli/src/main.ts")], outfile: join(out, "cli/t3lab.mjs") });
// Every shipped part with its licence text, then the parts downloaded on a click (scripts/third-party.mjs);
// the UI shows the same list in Settings → About → Licences.
const thirdParty = collect();
const licenceProblems = licenseProblems(thirdParty);
if (licenceProblems.length) throw new Error(`Licence check failed:\n${licenceProblems.join("\n")}`);
writeFileSync(join(out, "THIRD_PARTY_NOTICES.txt"), noticesText(thirdParty));
// The app's own licence (GPL-3.0-or-later) ships next to the notices, as the GPL asks for object code.
copyFileSync(join(repo, "LICENSE"), join(out, "LICENSE.txt"));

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
  // bsdtar reads .zip too; only the listed members are extracted. On Windows the System32 one by full path:
  // Git for Windows puts a GNU tar first on PATH, which takes "D:\..." for a remote host and cannot read zip.
  execFileSync(bsdtar(), ["-xf", archive, "-C", tmp, ...members], { stdio: "inherit" });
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

// Earlier builds put the add-ins here; they are not shipped any more.
for (const old of ["revit-addin", "autocad-addin"]) rmSync(join(out, old), { recursive: true, force: true });

console.log(`Resources for ${target} are in ${out}`);
/** The tar that reads zip files: Windows' own bsdtar by full path, elsewhere the one on PATH. */
export function bsdtar(platform = process.platform, env = process.env) {
  return platform === "win32" ? join(env.SystemRoot ?? env.windir ?? "C:\\Windows", "System32", "tar.exe") : "tar";
}

