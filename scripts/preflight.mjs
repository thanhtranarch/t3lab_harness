#!/usr/bin/env node
/**
 * The gate before a local release build (docs/release.md, scripts/release-local.ps1 calls it).
 * Runs the pre-build checklist in order and stops at the first failure:
 *
 *   1. git: no uncommitted change to a tracked file, no untracked file under apps/ packages/ scripts/,
 *      and no CRLF checked out in apps/desktop/src-tauri/testdata (the Rust tests compare bytes)
 *   2. pnpm install --frozen-lockfile
 *   3. pnpm --filter @t3lab/protocol build
 *   4. pnpm typecheck
 *   5. pnpm test in protocol, core, cli and desktop (one step each)
 *   6. pnpm test:scripts
 *   7. cargo test in apps/desktop/src-tauri
 *   8. node scripts/release-check.mjs --version <version in tauri.conf.json>
 *
 * Prints a table at the end and writes release-out/preflight.json (sha, version, time, each step).
 * Exit code 0 only when every step passed.
 *
 *   node scripts/preflight.mjs                 everything
 *   node scripts/preflight.mjs --skip-rust     leave out cargo test
 *   node scripts/preflight.mjs --branch claude/build-all   also require this branch
 *   node scripts/preflight.mjs --dry-run       print the steps, run nothing
 *   node scripts/preflight.mjs --allow-dirty   skip the git cleanliness check (the CRLF check still runs)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tauri = join(root, "apps", "desktop", "src-tauri");

/** Untracked files here are source that would be missing from a clean checkout of the commit. */
export const SOURCE_DIRS = ["apps/", "packages/", "scripts/"];

/** Lines of `git status --porcelain` that block a build. */
export function dirtyProblems(porcelain, { allowDirty = false } = {}) {
  const problems = [];
  for (const line of porcelain.split(/\r?\n/).filter(Boolean)) {
    const code = line.slice(0, 2);
    const path = line.slice(3).replace(/^"|"$/g, "");
    if (code === "??") {
      if (SOURCE_DIRS.some((d) => path.startsWith(d))) problems.push(`untracked: ${path}`);
    } else if (!allowDirty) {
      problems.push(`changed: ${path}`);
    }
  }
  return problems;
}

/** Files of `git ls-files --eol` that are checked out with CRLF. */
export function crlfFiles(eolListing) {
  return eolListing.split(/\r?\n/).filter((l) => /\bw\/crlf\b/.test(l)).map((l) => l.split("\t").pop().trim());
}

/** The steps, in order. `run` is what to execute: { cmd, args, cwd } or { fn } (a JS check that returns a problem list). */
export function buildSteps({ skipRust = false, allowDirty = false, branch = "", version = "0.0.0" } = {}) {
  const pnpm = (name, args) => ({ name, cmd: "pnpm", args, shell: true });
  const steps = [
    { name: "git is clean", fn: "git", allowDirty, branch },
    pnpm("pnpm install --frozen-lockfile", ["install", "--frozen-lockfile"]),
    pnpm("protocol build", ["--filter", "@t3lab/protocol", "build"]),
    pnpm("typecheck", ["typecheck"]),
    pnpm("test protocol", ["--filter", "@t3lab/protocol", "test"]),
    pnpm("test core", ["--filter", "@t3lab/core", "test"]),
    pnpm("test cli", ["--filter", "@t3lab/cli", "test"]),
    pnpm("test desktop", ["--filter", "@t3lab/desktop", "test"]),
    pnpm("test scripts", ["test:scripts"]),
  ];
  if (!skipRust) steps.push({ name: "cargo test", cmd: "cargo", args: ["test"], cwd: tauri });
  steps.push({ name: "release-check", cmd: process.execPath, args: [join(root, "scripts", "release-check.mjs"), "--version", version] });
  return steps;
}

function git(args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr || r.stdout || "").trim()}`);
  return r.stdout;
}

/** The git step: returns a list of problems (empty = ok). */
export function gitCheck({ allowDirty, branch }, exec = git) {
  const problems = dirtyProblems(exec(["status", "--porcelain", "--untracked-files=all"]), { allowDirty });
  const crlf = crlfFiles(exec(["ls-files", "--eol", "apps/desktop/src-tauri/testdata"]));
  for (const f of crlf) problems.push(`CRLF in the work tree: ${f} (see .gitattributes)`);
  if (branch) {
    const now = exec(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    if (now !== branch) problems.push(`on branch ${now}, expected ${branch}`);
  }
  return problems;
}

/**
 * Runs the steps in order and stops at the first failure.
 * `exec(step)` returns { ok, detail }; the default runs the command with inherited output.
 */
export function runSteps(steps, exec, log = console.log) {
  const results = [];
  for (const step of steps) {
    log(`\n==> ${step.name}`);
    const started = Date.now();
    let r;
    try {
      r = exec(step);
    } catch (err) {
      r = { ok: false, detail: err.message };
    }
    results.push({ name: step.name, ok: r.ok, detail: r.detail ?? "", seconds: Math.round((Date.now() - started) / 100) / 10 });
    if (!r.ok) break;
  }
  return results;
}

export function summary(steps, results) {
  const lines = ["", "Preflight summary", "-----------------"];
  for (const s of steps) {
    const r = results.find((x) => x.name === s.name);
    const mark = !r ? "not run" : r.ok ? "ok" : "FAILED";
    lines.push(`  ${mark.padEnd(8)} ${s.name}${r ? `  (${r.seconds}s)` : ""}${r && !r.ok && r.detail ? `\n           ${r.detail.split("\n").join("\n           ")}` : ""}`);
  }
  return lines.join("\n");
}

function defaultExec(step, opts) {
  if (step.fn === "git") {
    const problems = gitCheck({ allowDirty: step.allowDirty, branch: step.branch });
    return { ok: problems.length === 0, detail: problems.join("\n") };
  }
  // A path with spaces is fine: the working directory is an option, not part of a command line.
  const r = spawnSync(step.cmd, step.args, { cwd: step.cwd ?? root, stdio: "inherit", shell: !!step.shell });
  if (r.error) return { ok: false, detail: r.error.message };
  return { ok: r.status === 0, detail: r.status === 0 ? "" : `exit code ${r.status}` };
}

function main() {
  const { values } = parseArgs({ options: { "skip-rust": { type: "boolean" }, "dry-run": { type: "boolean" }, "allow-dirty": { type: "boolean" }, branch: { type: "string" } } });
  const conf = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf8"));
  const steps = buildSteps({ skipRust: !!values["skip-rust"], allowDirty: !!values["allow-dirty"], branch: values.branch ?? "", version: conf.version });
  if (values["dry-run"]) {
    for (const s of steps) console.log(s.fn ? s.name : `${s.name}: ${s.cmd === process.execPath ? "node" : s.cmd} ${s.args.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}${s.cwd ? `   (in ${s.cwd})` : ""}`);
    return 0;
  }
  const results = runSteps(steps, defaultExec);
  console.log(summary(steps, results));
  const ok = results.length === steps.length && results.every((r) => r.ok);
  let sha = "";
  try {
    sha = git(["rev-parse", "HEAD"]).trim();
  } catch {
    // no git: the record just has no sha
  }
  try {
    mkdirSync(join(root, "release-out"), { recursive: true });
    writeFileSync(join(root, "release-out", "preflight.json"), `${JSON.stringify({ sha, version: conf.version, at: new Date().toISOString(), skippedRust: !!values["skip-rust"], ok, steps: results }, null, 2)}\n`);
  } catch {
    // the record is a convenience
  }
  console.log(ok ? "\nPreflight passed." : "\nPreflight FAILED. Nothing should be built from this tree.");
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
