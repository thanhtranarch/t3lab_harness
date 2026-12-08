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
 *
 * --teams drives the agent teams demo itself instead of waiting for a UI, then writes and exits.
 * Start a fresh Core for it (an empty T3_DATA_DIR, the offline mock on). Through the offline mock:
 * the BIM coordination team from its template, a "Plan with a team" chat with a two-step plan,
 * accepted and run to the end in its team chat; then in that team chat the lead gives work to two
 * members, an approval is answered and the lead changes (one team, one team chat). Only the reads the demo needs are recorded (TEAM_READS), and they are merged
 * into the fixture that is there (--out): the driven project becomes the fixture's sample project,
 * lists gain the new items, and the new chats' events are added.
 *
 *   T3_CORE_PORT=47321 T3_CORE_TOKEN=dev T3_DATA_DIR=$(mktemp -d) pnpm --filter @t3lab/core dev
 *   node scripts/record-demo.mjs --upstream 47321 --port 47322 --teams
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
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

function save(merge = false) {
  for (const [method, list] of calls) for (const c of list.values()) c.result = scrub(method, c.result);
  const fixture = {
    calls: Object.fromEntries([...calls].sort().map(([m, list]) => [m, [...list.values()]])),
    events: Object.fromEntries([...events].map(([c, list]) => [c, [...list.values()].sort((a, b) => a.seq - b.seq)])),
  };
  let text = JSON.stringify(fixture);
  // The text is JSON: replace the escaped forms, so a backslash in `to` stays valid JSON.
  for (const [from, to] of [...replace, [dirname(process.execPath), ""], ["/root/.local/bin/", ""]]) text = text.split(JSON.stringify(from).slice(1, -1)).join(JSON.stringify(to).slice(1, -1));
  if (merge) text = JSON.stringify(mergeFixtures(JSON.parse(readFileSync(out, "utf8")), JSON.parse(text)));
  JSON.parse(text);
  writeFileSync(out, `${text}\n`);
  console.log(`Wrote ${out}: ${calls.size} methods, ${events.size} conversations, ${Math.round(text.length / 1024)} KB.`);
}

/* ───────────── --teams: drive the agent teams demo and merge its reads ───────────── */

/** The reads the agent teams demo needs, with the params the desktop sends. A `$name` is filled in by the drive. */
const TEAM_READS = [
  ["agentTeams.list", {}],
  ["agentTeams.templates", {}],
  ["agentPresets.list", {}],
  ["agents.list", {}],
  ["teamChat.status", {}],
  ["teamChat.status", { conversationId: "$teamChat" }],
  ["planner.list", {}],
  ["planner.list", { active: true }],
  ["planner.list", { active: false }],
  ["planner.get", { sessionId: "$session" }],
  ["planner.get", { conversationId: "$planChat" }],
  ["artifact.get", { id: "$artifact", version: 1 }],
  ["inbox.list", {}],
  ["approvals.subscribe", {}],
  ["conversation.list", { projectId: "$project" }],
];

/** The same item in two lists: its id. */
const itemId = (x) => (x && typeof x === "object" ? (x.id ?? x.conversationId) : undefined);
/** A list gains the new items (a kept item wins), newest first when every item has a time. */
function mergeList(had, got) {
  const ids = new Set(had.map(itemId));
  const all = [...had, ...got.filter((x) => itemId(x) === undefined || !ids.has(itemId(x)))];
  return all.every((x) => typeof x?.updatedAt === "string") ? all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : all;
}
/** A recorded answer again: lists merge, objects merge their list fields, anything else is the new answer. */
function mergeResult(had, got) {
  if (Array.isArray(had) && Array.isArray(got)) return mergeList(had, got);
  if (had && got && typeof had === "object" && typeof got === "object" && !Array.isArray(had) && !Array.isArray(got)) {
    return Object.fromEntries([...new Set([...Object.keys(had), ...Object.keys(got)])].map((k) => [k, Array.isArray(had[k]) && Array.isArray(got[k]) ? mergeList(had[k], got[k]) : k in got ? got[k] : had[k]]));
  }
  return got;
}
function mergeFixtures(had, got) {
  const calls = { ...had.calls };
  for (const [method, list] of Object.entries(got.calls)) {
    const kept = [...(calls[method] ?? [])];
    for (const c of list) {
      const i = kept.findIndex((k) => keyOf(k.params) === keyOf(c.params));
      if (i < 0) kept.push(c);
      else kept[i] = { params: kept[i].params, result: mergeResult(kept[i].result, c.result) };
    }
    calls[method] = kept;
  }
  return { calls: Object.fromEntries(Object.entries(calls).sort(([a], [b]) => a.localeCompare(b))), events: { ...had.events, ...got.events } };
}

/** A plain client: numbered calls; anything pushed goes to `onPush`. */
function client(url, onPush = () => {}) {
  const ws = new WebSocket(url);
  let next = 1;
  const waiting = new Map();
  ws.on("message", (data) => {
    const m = JSON.parse(String(data));
    if ("id" in m && waiting.has(m.id)) {
      const { resolve, reject, method } = waiting.get(m.id);
      waiting.delete(m.id);
      "error" in m ? reject(new Error(`${method}: ${m.error.code}: ${m.error.message}`)) : resolve(m.result);
    } else onPush(m);
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject, method });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const open = new Promise((resolve, reject) => (ws.once("open", resolve), ws.once("error", reject)));
  return { ws, call, open };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms = 120_000) {
  for (let t = 0; t < ms; t += 50) {
    const v = await f();
    if (v) return v;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function driveTeams() {
  const pushed = [];
  // Writes and the drive's own reads go straight to the Core: only the demo's reads are recorded.
  const core = client(`ws://127.0.0.1:${upstream}/ws?token=${encodeURIComponent(token)}`, (m) => pushed.push(m));
  await core.open;
  await core.call("approvals.subscribe");
  const ended = (runId) => pushed.some((m) => m.type === "event" && m.event.runId === runId && /^run\.(finished|failed|cancelled)$/.test(m.event.type));
  const send = async (conversationId, text, extra = {}) => {
    await core.call("events.subscribe", { conversationId, afterSeq: 0 });
    return (await core.call("chat.send", { conversationId, text, ...extra })).runId;
  };
  const finish = (runId) => until(() => ended(runId), `run ${runId}`);

  // The offline mock and the first model of its live list (never a model name in the code).
  const model = (await core.call("provider.models", { accountId: "mock" }))[0]?.id;
  if (!model) throw new Error("The Core has no offline mock: start it with the mock on.");
  const had = JSON.parse(readFileSync(out, "utf8"));
  const sample = had.calls["project.list"]?.[0]?.result?.find((p) => p.rootFolder);
  const root = mkdtempSync(join(tmpdir(), "t3-demo-teams-"));
  const project = await core.call("project.create", { name: sample?.name ?? "Riverside Residences", rootFolder: root });
  // The driven project is the fixture's sample project.
  if (sample) replace.push([project.id, sample.id], [root, sample.rootFolder]);

  const { team } = await core.call("agentTeams.fromTemplate", { templateId: "bim-coordination", accountId: "mock", model });
  const member = (key) => team.members.find((m) => m.agentId.endsWith(`-${key}`)).agentId;

  // Plan with a team: two steps, accepted, run to the end in the plan's team chat.
  const { session, conversation } = await core.call("planner.start", { projectId: project.id, teamId: team.id });
  await finish(await send(conversation.id, `propose a plan for team ${team.id}: Level 2 check: Group the clashes; Report the renames`, { accountId: "mock", model }));
  const proposed = await core.call("planner.get", { sessionId: session.id });
  if (proposed.state !== "proposed") throw new Error(`The plan was not proposed (${proposed.state}).`);
  const { teamConversation } = await core.call("planner.accept", { sessionId: session.id, revision: proposed.revision, team: { kind: "existing", teamId: team.id } });
  const final = await until(async () => {
    const s = await core.call("planner.get", { sessionId: session.id });
    const idle = (await core.call("teamChat.status", { conversationId: teamConversation.id }))[0]?.state === "idle";
    return ["done", "failed", "stopped"].includes(s.state) && idle ? s : undefined;
  }, "the plan's end");
  if (final.state !== "done") throw new Error(`The plan ended ${final.state} (${final.reason ?? ""}).`);

  // The same team chat afterwards (one team chat in the demo): the lead gives work to two members.
  const chat = teamConversation;
  await finish(await send(chat.id, `open ${member("clash")}, ${member("naming")} as subagents: check the level 2 model`));
  // A member's write that asks first: the user allows it.
  const before = await core.call("changeset.settings");
  await core.call("changeset.setSettings", { settings: { stageWrites: false } });
  const r2 = await send(chat.id, `ask ${member("naming")} to write a note with the view renames`);
  const asked = await until(() => pushed.find((m) => m.type === "approval" && m.event.type === "permission.requested"), "the approval");
  await core.call("permission.respond", { requestId: asked.event.payload.requestId, decision: "allow_once" });
  await finish(r2);
  await core.call("changeset.setSettings", { settings: { stageWrites: before.stageWrites } });
  // Another lead.
  await core.call("teamChat.setLead", { conversationId: chat.id, agentId: member("clash"), note: "Clash leads the next round." });
  await finish(await send(chat.id, "Which clash group is the largest?"));

  // The demo's reads, through the recorder.
  const rec = client(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
  await rec.open;
  const fill = { $teamChat: chat.id, $session: session.id, $planChat: conversation.id, $artifact: final.artifactId, $project: project.id };
  for (const [method, params] of TEAM_READS) await rec.call(method, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, fill[v] ?? v])));
  // The chats of the demo and their member chats: their stored events.
  const chats = new Set([chat.id, conversation.id]);
  for (const m of pushed) if (m.type === "event" && (m.event.type === "subagents.child" || m.event.type === "agent.delegated")) chats.add(m.event.payload.childConversationId);
  for (const id of chats) await rec.call("events.subscribe", { conversationId: id, afterSeq: 0 });
  await until(() => [...chats].every((id) => events.get(id)?.size), "the chats' events", 10_000);
  await sleep(500);
  rec.ws.close();
  core.ws.close();
  save(true);
  process.exit(0);
}

if (process.argv.includes("--teams")) {
  console.log(`Driving the agent teams demo on the Core on ${upstream}; merging its reads into ${out}.`);
  wss.on("listening", () => driveTeams().catch((e) => (console.error(e), process.exit(1))));
} else {
  process.on("SIGINT", () => (save(), process.exit(0)));
  process.on("SIGTERM", () => (save(), process.exit(0)));
  console.log(`Recording: ws://127.0.0.1:${port}/ws → Core on ${upstream}. Stop with Ctrl+C to write ${out}.`);
}
