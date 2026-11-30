#!/usr/bin/env node
/**
 * Starts a built desktop app (Linux or macOS) and checks that its Shell started the bundled Core:
 * waits for "Core listening on 127.0.0.1:<port>" in the Shell's log, asks that Core for /health,
 * then stops the app and checks that the Core stopped with it (the Core exits when its stdin closes).
 *
 * The app writes its logs under <data root>/logs (docs/architecture.md 3.4); the data root is
 * given here, so the run can point HOME or XDG_DATA_HOME at a temporary folder first.
 * Linux CI runs it under xvfb-run (no display). Used by .github/workflows/release-unix.yml.
 *
 * Usage: node scripts/smoke-app.mjs <app executable> <data root> [timeout seconds, default 120]
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [exe, root, secs = "120"] = process.argv.slice(2);
if (!exe || !root) throw new Error("Usage: smoke-app.mjs <app executable> <data root> [timeout seconds]");
const log = join(root, "logs", "shell.log");
const coreLog = join(root, "logs", "core.log");
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");

console.log(`Starting ${exe}; Shell log: ${log}`);
// Its own process group, so the whole app can be stopped if a launcher keeps the signal to itself.
const app = spawn(exe, [], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, RUST_BACKTRACE: "1" }, detached: true });
let exited = null;
app.on("exit", (code, signal) => (exited = { code, signal }));

const deadline = Date.now() + Number(secs) * 1000;
let port;
while (Date.now() < deadline && !exited) {
  const m = /Core listening on 127\.0\.0\.1:(\d+)/.exec(read(log));
  if (m) {
    port = Number(m[1]);
    break;
  }
  if (/Core start failed/.test(read(log))) break;
  await new Promise((r) => setTimeout(r, 500));
}

let failure;
if (!port) {
  failure = exited ? `The app exited early (${JSON.stringify(exited)})` : "The Shell did not start the Core in time";
} else {
  try {
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    if (!health.ok) throw new Error(`/health says ${JSON.stringify(health)}`);
    console.log(`The app started its Core ${health.version} on port ${port}.`);
  } catch (err) {
    failure = `The Core on port ${port} did not answer: ${err.message}`;
  }
}

if (!exited) app.kill("SIGTERM");
await new Promise((r) => (exited ? r() : app.on("exit", r)));
const coreUp = () => fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
const stopped = async (ms) => {
  const stopBy = Date.now() + ms;
  while (Date.now() < stopBy) {
    if (!(await coreUp())) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
if (port && !failure && !(await stopped(15_000))) {
  // Closing the Shell closes the Core's stdin: it must stop within a few seconds. An AppImage's
  // launcher (APPIMAGE_EXTRACT_AND_RUN) does not pass the signal on to the app, so stop the
  // launcher's process group and check again.
  try {
    process.kill(-app.pid, "SIGTERM");
    console.log("The launcher did not pass the signal on; stopped its process group.");
  } catch {}
  if (!(await stopped(15_000))) failure = "The Core still runs after the app stopped";
}

console.log(`── shell.log ──\n${read(log).trim()}`);
if (read(coreLog).trim()) console.log(`── core.log (last lines) ──\n${read(coreLog).trim().split("\n").slice(-20).join("\n")}`);
if (failure) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${failure}` : `Error: ${failure}`);
  process.exit(1);
}
console.log("App smoke test passed: the Shell started the bundled Core, and the Core stopped with the app.");
