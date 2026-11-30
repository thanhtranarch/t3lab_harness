#!/usr/bin/env node
/**
 * Starts a packaged Core and checks that it reads the machine-wide IT policy (docs/it-deployment.md):
 * policy.get names the machine file, and pairing a phone is refused when the file says remoteClients "off".
 * The caller writes the policy file first (CI: %ProgramData%\T3Lab\policy.json after the MSI install).
 * Usage: node scripts/smoke-policy.mjs <node binary> <core main.mjs> <expected policy file>
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [node, entry, expected] = process.argv.slice(2);
if (!node || !entry || !expected) throw new Error("Usage: smoke-policy.mjs <node> <main.mjs> <policy file>");
const data = mkdtempSync(join(tmpdir(), "t3-policy-"));
const env = { ...process.env, T3_DATA_DIR: data, T3_CORE_PORT: "0" };
delete env.T3_POLICY_FILE; // the real machine path, not an override
const child = spawn(node, [entry], { env, stdio: ["pipe", "pipe", "inherit"] });
try {
  const ready = await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("No READY line within 20 s")), 20_000);
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d;
      const line = buf.split("\n").find((l) => l.startsWith("T3_CORE_READY "));
      if (line) {
        clearTimeout(t);
        res(JSON.parse(line.slice("T3_CORE_READY ".length)));
      }
    });
    child.on("exit", (code) => rej(new Error(`Core exited early with ${code}`)));
  });
  const ws = new WebSocket(`ws://127.0.0.1:${ready.port}/ws?token=${encodeURIComponent(ready.token)}`);
  const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    pending.get(msg.id)?.(msg);
  };
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = () => j(new Error("WebSocket error")))));
  let id = 0;
  const call = (method, params = {}) => new Promise((r) => {
    pending.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const { result: state } = await call("policy.get");
  if (state?.source !== "machine" || resolve(state.file ?? "").toLowerCase() !== resolve(expected).toLowerCase()) throw new Error(`The Core did not read ${expected}: ${JSON.stringify(state)}`);
  if (state.policy.remoteClients !== "off") throw new Error(`Expected remoteClients "off" in the test policy, got ${JSON.stringify(state.policy)}`);
  const pair = await call("devices.pairStart");
  if (pair.error?.code !== "forbidden") throw new Error(`Pairing should be refused by the policy, got ${JSON.stringify(pair)}`);
  ws.close();
  console.log(`The Core read the machine policy ${state.file} and refused pairing: ${pair.error.message}`);
} finally {
  child.stdin.end();
  setTimeout(() => child.kill(), 5000).unref();
}
