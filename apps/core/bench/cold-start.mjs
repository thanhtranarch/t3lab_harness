// Core cold start: time from spawn to the T3_CORE_READY line, and RSS at ready (and later, if asked).
// usage: node cold-start.mjs [entry.js] [dataDir|fresh] [runs] [settleMs]
//   entry     default: apps/core/dist/main.js (run `pnpm --filter @t3lab/core build` first)
//   dataDir   default "fresh": a new temp folder for each run (so the V8 compile cache is empty every time)
//             "warm": one temp folder; an unmeasured run first fills the compile cache, then the measured runs (every start after the first)
//   settleMs  default 0: wait this long after ready and read RSS again (rssLaterMB)
// Prints one JSON line. RSS is read from /proc, so it is only reported on Linux.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [entryArg, dataArg = "fresh", runsArg, settleArg] = process.argv.slice(2);
const entry = entryArg ?? fileURLToPath(new URL("../dist/main.js", import.meta.url));
const runs = Number(runsArg ?? 5);
const settleMs = Number(settleArg ?? 0);
if (!existsSync(entry)) {
  console.error(`Core entry not found: ${entry} (build it with pnpm --filter @t3lab/core build)`);
  process.exit(2);
}
const rss = (pid) => {
  try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024; } catch { return 0; }
};
const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const warmDir = dataArg === "warm" ? mkdtempSync(join(tmpdir(), "t3warm-")) : undefined;
async function once() {
  const dir = dataArg === "fresh" ? mkdtempSync(join(tmpdir(), "t3cold-")) : warmDir ?? dataArg;
  const t0 = performance.now();
  const p = spawn(process.execPath, [entry], { env: { ...process.env, T3_DATA_DIR: dir, T3_CORE_PORT_RANDOM: "1", T3_ENABLE_MOCK: "0" }, stdio: ["pipe", "pipe", "ignore"] });
  const ms = await new Promise((res, rej) => {
    let buf = "";
    p.stdout.on("data", (d) => { buf += d; if (buf.includes("T3_CORE_READY")) res(performance.now() - t0); });
    p.on("exit", (c) => rej(new Error(`Core exited with code ${c} before it was ready`)));
  });
  const r0 = rss(p.pid);
  let r1 = r0;
  if (settleMs > 0) { await new Promise((r) => setTimeout(r, settleMs)); r1 = rss(p.pid); }
  p.removeAllListeners("exit");
  const closed = new Promise((r) => p.on("exit", r));
  p.stdin.end();
  await closed;
  if (dataArg === "fresh") rmSync(dir, { recursive: true, force: true });
  return { ms, r0, r1 };
}

if (warmDir) await once();
const out = [];
for (let i = 0; i < runs; i++) out.push(await once());
if (warmDir) rmSync(warmDir, { recursive: true, force: true });
console.log(JSON.stringify({
  entry, data: dataArg, runs,
  readyMsMedian: Math.round(med(out.map((o) => o.ms))), readyMsMin: Math.round(Math.min(...out.map((o) => o.ms))), readyMsMax: Math.round(Math.max(...out.map((o) => o.ms))),
  rssAtReadyMB: Math.round(med(out.map((o) => o.r0))), rssLaterMB: Math.round(med(out.map((o) => o.r1))),
}));
