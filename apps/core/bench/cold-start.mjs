// Core cold start: time from spawn to the T3_CORE_READY line, and RSS at ready (and later, if asked).
// usage: node cold-start.mjs [entry.js] [dataDir|fresh] [runs] [settleMs]
//   entry     default: apps/core/dist/main.js (run `pnpm --filter @t3lab/core build` first)
//   dataDir   default "fresh": a new temp folder for each run (so the V8 compile cache is empty every time)
//             "warm": one temp folder; an unmeasured run first fills the compile cache, then the measured runs (every start after the first)
//   settleMs  default 0: wait this long after ready and read RSS again (rssLaterMB)
// Prints one JSON line. RSS is read from /proc on Linux (and from PowerShell on Windows).
//
// Gate O11 (roadmap/o-rust-perf.md O.6): one markdown table to paste, for the tray-hosted Core on Windows.
// usage: node cold-start.mjs --o11 [--node <node.exe>] [--entry <main.mjs>] [--idle-min 60] [--excel <f.xlsx>] [--drawings <set.pdf>] [--clash <report>]
//   --node / --entry   the installed app's Node and Core; default: this Node and apps/core/dist/main.js
//   first start        a new temp data folder (no V8 compile cache); second start: the same folder again
//   idle RSS           the second Core is left alone for --idle-min minutes, then its working set is read
//   files              read with the Core's own code from this checkout (o11-files.ts, run with --node); no names are printed
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const o11 = process.argv.includes("--o11");
const [entryArg, dataArg = "fresh", runsArg, settleArg] = o11 ? [] : process.argv.slice(2);
const opt = o11
  ? parseArgs({ options: { o11: { type: "boolean" }, node: { type: "string" }, entry: { type: "string" }, "idle-min": { type: "string" }, excel: { type: "string" }, drawings: { type: "string" }, clash: { type: "string" } } }).values
  : {};
const node = opt.node ?? process.execPath;
const entry = opt.entry ?? entryArg ?? fileURLToPath(new URL("../dist/main.js", import.meta.url));
const runs = Number(runsArg ?? 5);
const settleMs = Number(settleArg ?? 0);
if (!existsSync(entry)) {
  console.error(`Core entry not found: ${entry} (build it with pnpm --filter @t3lab/core build)`);
  process.exit(2);
}
for (const f of [opt.node, opt.excel, opt.drawings, opt.clash]) {
  if (f !== undefined && !existsSync(f)) {
    console.error(`File not found: ${f}`);
    process.exit(2);
  }
}
const rss = (pid) => {
  try {
    if (process.platform === "win32") return Number(spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${Number(pid)}).WorkingSet64`], { encoding: "utf8" }).stdout.trim()) / 1048576 || 0;
    return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024;
  } catch { return 0; }
};
const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** Spawns a Core on `dir` and waits for its ready line. `stop` closes its stdin and waits for the exit. */
async function start(dir, env = {}) {
  const t0 = performance.now();
  const p = spawn(node, [entry], { env: { ...process.env, T3_DATA_DIR: dir, T3_CORE_PORT_RANDOM: "1", T3_ENABLE_MOCK: "0", ...env }, stdio: ["pipe", "pipe", "ignore"] });
  const ms = await new Promise((res, rej) => {
    let buf = "";
    p.stdout.on("data", (d) => { buf += d; if (buf.includes("T3_CORE_READY")) res(performance.now() - t0); });
    p.on("error", rej);
    p.on("exit", (c) => rej(new Error(`Core exited with code ${c} before it was ready`)));
  });
  const stop = async () => {
    if (p.exitCode !== null) throw new Error(`Core exited with code ${p.exitCode} during the measurement`);
    p.removeAllListeners("exit");
    const closed = new Promise((r) => p.on("exit", r));
    p.stdin.end();
    await closed;
  };
  return { ms, pid: p.pid, stop };
}

const warmDir = dataArg === "warm" ? mkdtempSync(join(tmpdir(), "t3warm-")) : undefined;
async function once() {
  const dir = dataArg === "fresh" ? mkdtempSync(join(tmpdir(), "t3cold-")) : warmDir ?? dataArg;
  const core = await start(dir);
  const r0 = rss(core.pid);
  let r1 = r0;
  if (settleMs > 0) { await new Promise((r) => setTimeout(r, settleMs)); r1 = rss(core.pid); }
  await core.stop();
  if (dataArg === "fresh") rmSync(dir, { recursive: true, force: true });
  return { ms: core.ms, r0, r1 };
}

/** Times the three real files with o11-files.ts, run by the same Node as the Core. */
function fileCells() {
  const args = ["excel", "drawings", "clash"].flatMap((k) => (opt[k] ? [`--${k}`, resolve(opt[k])] : []));
  if (!args.length) return { excel: "-", drawings: "-", clash: "-" };
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url);
  const script = fileURLToPath(new URL("./o11-files.ts", import.meta.url));
  const r = spawnSync(node, ["--conditions=development", "--import", existsSync(loader) ? loader.href : "tsx", script, ...args], { encoding: "utf8", cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: ["ignore", "pipe", "inherit"] });
  if (r.status !== 0) {
    console.error("The file measurements failed (run pnpm install in this checkout).");
    return { excel: "failed", drawings: "failed", clash: "failed" };
  }
  return JSON.parse(r.stdout.trim().split("\n").pop());
}

async function gateO11() {
  const idleMin = Number(opt["idle-min"] ?? 60);
  const cell = (mb) => (mb > 0 ? `${Math.round(mb)} MB` : "-");
  const dir = mkdtempSync(join(tmpdir(), "t3o11-"));
  const env = { T3_PACKAGED: "1" };
  // The Core first: a file run would start the same node.exe before the "first start" is timed.
  const first = await start(dir, env);
  await first.stop();
  const second = await start(dir, env);
  const ready = rss(second.pid);
  console.error(`First start ${Math.round(first.ms)} ms, second ${Math.round(second.ms)} ms. Waiting ${idleMin} min for the idle memory; keep this window open and the PC awake.`);
  await new Promise((r) => setTimeout(r, idleMin * 60_000));
  const idle = rss(second.pid);
  await second.stop();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { console.error(`Delete this folder by hand: ${dir}`); }
  const files = fileCells();
  const version = spawnSync(node, ["--version"], { encoding: "utf8" }).stdout?.trim() || "-";
  console.log([
    `| Date | System, Node | Excel | Drawing set | Clash file | Core first start | Second start | RSS at ready | RSS after ${idleMin} min |`,
    "|---|---|---|---|---|---|---|---|---|",
    `| ${new Date().toISOString().slice(0, 10)} | ${process.platform}-${process.arch}, ${version} | ${files.excel} | ${files.drawings} | ${files.clash} | ${Math.round(first.ms)} ms | ${Math.round(second.ms)} ms | ${cell(ready)} | ${cell(idle)} |`,
  ].join("\n"));
}

if (o11) await gateO11();
else {
  if (warmDir) await once();
  const out = [];
  for (let i = 0; i < runs; i++) out.push(await once());
  if (warmDir) rmSync(warmDir, { recursive: true, force: true });
  console.log(JSON.stringify({
    entry, data: dataArg, runs,
    readyMsMedian: Math.round(med(out.map((o) => o.ms))), readyMsMin: Math.round(Math.min(...out.map((o) => o.ms))), readyMsMax: Math.round(Math.max(...out.map((o) => o.ms))),
    rssAtReadyMB: Math.round(med(out.map((o) => o.r0))), rssLaterMB: Math.round(med(out.map((o) => o.r1))),
  }));
}
