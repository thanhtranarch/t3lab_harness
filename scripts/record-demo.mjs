#!/usr/bin/env node
/**
 * Records the data of the preview demo (apps/desktop/src/demo/fixture.json).
 *
 * A WebSocket proxy sits between a UI and a running dev Core: it forwards everything and keeps
 * each RPC answer (method, params, result) and each stored event per conversation. Walk the UI
 * through the screens to record, then stop the proxy (Ctrl+C) and it writes the fixture.
 *
 *   T3_CORE_PORT=47321 T3_CORE_TOKEN=dev pnpm --filter @t3lab/core dev     # a Core with sample data
 *   node scripts/record-demo.mjs --upstream 47321 --port 47322 --replace "/path/of/Riverside=C:\\Projects\\Riverside"
 *   VITE_CORE_PORT=47322 pnpm --filter @t3lab/desktop dev                   # click through the UI
 *
 * --replace old=new (repeatable) rewrites text in the recording, e.g. this machine's folders.
 * Keys and tokens never pass through RPC results; check the file before you commit it anyway.
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(repo, "apps/core/package.json"));
const { WebSocketServer, WebSocket } = require("ws");

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const upstream = Number(arg("upstream", "47321"));
const port = Number(arg("port", "47322"));
const token = arg("token", "dev");
const out = arg("out", join(repo, "apps/desktop/src/demo/fixture.json"));
const replace = process.argv.flatMap((a, i) => (a === "--replace" ? [process.argv[i + 1]] : [])).map((r) => r.split(/=(.*)/s).slice(0, 2));

/** Methods whose answers change the Core: they are never replayed by the demo. */
const WRITES = /\.(send|set|save|create|update|delete|remove|apply|discard|undo|start|cancel|respond|run|import|add|rename|archive|pair|revoke|test|install|evaluate|exclude|select|repreview|feedback)$/;

const calls = new Map();
const events = new Map();
const keyOf = (v) => JSON.stringify(v, (k, x) => (k === "clientRequestId" ? undefined : x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));

const wss = new WebSocketServer({ port });
wss.on("connection", (client) => {
  const up = new WebSocket(`ws://127.0.0.1:${upstream}/ws?token=${encodeURIComponent(token)}`);
  const pending = new Map();
  const queue = [];
  up.on("open", () => queue.splice(0).forEach((m) => up.send(m)));
  client.on("message", (data) => {
    const m = JSON.parse(String(data));
    pending.set(m.id, { method: m.method, params: m.params });
    up.readyState === WebSocket.OPEN ? up.send(String(data)) : queue.push(String(data));
  });
  up.on("message", (data) => {
    const m = JSON.parse(String(data));
    if ("id" in m && pending.has(m.id)) {
      const { method, params } = pending.get(m.id);
      pending.delete(m.id);
      if ("result" in m && !WRITES.test(method)) {
        const list = calls.get(method) ?? new Map();
        list.set(keyOf(params), { params, result: m.result });
        calls.set(method, list);
      }
    } else if (m.type === "event" && m.event.type !== "message.delta" && m.event.type !== "reasoning.delta") {
      const list = events.get(m.event.conversationId) ?? new Map();
      list.set(m.event.id, m.event);
      events.set(m.event.conversationId, list);
    }
    client.send(String(data));
  });
  client.on("close", () => up.close());
  up.on("close", () => client.close());
});

/** Machine facts that do not belong in a public demo: this PC's proxy, user and machine names, tool paths. */
function scrub(method, result) {
  if (method === "network.get" && result?.effective) return { ...result, effective: { mode: "system", source: "none" } };
  if (method === "team.get" && result?.me) return { ...result, me: { user: "you", machine: "PC" } };
  // The sample project first, so the demo opens on it (the Core lists its General project first).
  if (method === "project.list" && Array.isArray(result)) return [...result].sort((a, b) => (a.rootFolder ? 0 : 1) - (b.rootFolder ? 0 : 1));
  return result;
}

function save() {
  for (const [method, list] of calls) for (const c of list.values()) c.result = scrub(method, c.result);
  const fixture = {
    calls: Object.fromEntries([...calls].sort().map(([m, list]) => [m, [...list.values()]])),
    events: Object.fromEntries([...events].map(([c, list]) => [c, [...list.values()].sort((a, b) => a.seq - b.seq)])),
  };
  let text = JSON.stringify(fixture);
  // The text is JSON: replace the escaped forms, so a backslash in `to` stays valid JSON.
  for (const [from, to] of [...replace, [dirname(process.execPath), ""], ["/root/.local/bin/", ""]]) text = text.split(JSON.stringify(from).slice(1, -1)).join(JSON.stringify(to).slice(1, -1));
  JSON.parse(text);
  writeFileSync(out, `${text}\n`);
  console.log(`Wrote ${out}: ${calls.size} methods, ${events.size} conversations, ${Math.round(text.length / 1024)} KB.`);
}
process.on("SIGINT", () => (save(), process.exit(0)));
process.on("SIGTERM", () => (save(), process.exit(0)));
console.log(`Recording: ws://127.0.0.1:${port}/ws → Core on ${upstream}. Stop with Ctrl+C to write ${out}.`);
