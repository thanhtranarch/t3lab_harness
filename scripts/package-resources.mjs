#!/usr/bin/env node
/**
 * Prepares what the installer ships next to the app (docs/architecture.md 10.1):
 *   resources/core/main.mjs   the Core, bundled into one file
 *   resources/cli/t3lab.mjs   the agent CLI, plus t3lab.cmd / t3lab shims
 *   resources/node/node(.exe) the pinned Node runtime, checked against its SHA-256
 *
 * Usage: node scripts/package-resources.mjs [--target win-x64|linux-x64|darwin-arm64] [--skip-node]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tauri = join(repo, "apps/desktop/src-tauri");
const out = join(tauri, "resources");
const { values } = parseArgs({ options: { target: { type: "string" }, "skip-node": { type: "boolean" } } });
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

if (!values["skip-node"]) {
  const runtime = JSON.parse(readFileSync(join(tauri, "runtime.json"), "utf8")).node;
  const t = runtime.targets[target];
  if (!t) throw new Error(`No pinned Node runtime for ${target}. Known: ${Object.keys(runtime.targets).join(", ")}`);
  const cache = join(repo, ".cache/node");
  mkdirSync(cache, { recursive: true });
  const archive = join(cache, t.file);
  if (!existsSync(archive)) {
    const url = `https://nodejs.org/dist/${runtime.version}/${t.file}`;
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
  // tar reads .zip too (bsdtar on Windows 10+); only the binary and the licence are extracted.
  const root = t.binary.split("/")[0];
  execFileSync("tar", ["-xf", archive, "-C", tmp, t.binary, `${root}/LICENSE`], { stdio: "inherit" });
  mkdirSync(join(out, "node"), { recursive: true });
  const exe = join(out, "node", isWin ? "node.exe" : "node");
  copyFileSync(join(tmp, t.binary), exe);
  chmodSync(exe, 0o755);
  copyFileSync(join(tmp, root, "LICENSE"), join(out, "node/LICENSE"));
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`Resources for ${target} are in ${out}`);
