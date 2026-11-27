#!/usr/bin/env node
/**
 * Starts a packaged Core the way the Shell does and checks that it works:
 * READY line, /health, the OCR engine is installable, the CLI finds the Core, and it stops when stdin closes.
 * Usage: node scripts/smoke-core.mjs <node binary> <core main.mjs> [<cli t3lab.mjs>]
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [node, entry, cli] = process.argv.slice(2);
if (!node || !entry) throw new Error("Usage: smoke-core.mjs <node> <main.mjs> [t3lab.mjs]");
const data = mkdtempSync(join(tmpdir(), "t3-smoke-"));
const child = spawn(node, [entry], { env: { ...process.env, T3_DATA_DIR: data, T3_CORE_PORT: "0", T3_CLI_ACCESS: "1" }, stdio: ["pipe", "pipe", "inherit"] });
const ready = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("No READY line within 20 s")), 20_000);
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    const line = buf.split("\n").find((l) => l.startsWith("T3_CORE_READY "));
    if (line) {
      clearTimeout(t);
      resolve(JSON.parse(line.slice("T3_CORE_READY ".length)));
    }
  });
  child.on("exit", (code) => reject(new Error(`Core exited early with ${code}`)));
});
const health = await (await fetch(`http://127.0.0.1:${ready.port}/health`)).json();
if (!health.ok) throw new Error("Health check failed");
console.log(`Core ${health.version} ready on port ${ready.port}`);

// The OCR engine is not installed by the installer, but uv and the worker files must be found.
{
  const ws = new WebSocket(`ws://127.0.0.1:${ready.port}/ws?token=${encodeURIComponent(ready.token)}`);
  const reply = new Promise((resolve, reject) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id === 1) resolve(msg);
    };
    ws.onerror = () => reject(new Error("WebSocket error"));
  });
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ id: 1, method: "ocr.status", params: {} }));
  const { result } = await reply;
  ws.close();
  if (result?.state !== "not-installed") throw new Error(`OCR engine should be installable, got ${JSON.stringify(result)}`);
  console.log("OCR engine: uv and the worker files were found (not installed yet, as expected)");
}

if (cli) {
  const env = { ...process.env, T3_DATA_DIR: data };
  delete env.T3_CORE_PORT;
  delete env.T3_CORE_TOKEN;
  const tools = execFileSync(node, [cli, "tools"], { env, encoding: "utf8" });
  if (!/^files\.list +read /m.test(tools)) throw new Error(`Unexpected CLI output:\n${tools}`);
  console.log("CLI found the Core through core.json and listed the tools");
}

const exited = new Promise((resolve) => child.on("exit", resolve));
child.stdin.end();
const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("timeout"), 10_000))]);
if (code === "timeout") {
  child.kill();
  throw new Error("Core did not stop after stdin closed");
}
console.log("Core stopped when stdin closed");
