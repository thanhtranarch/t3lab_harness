// A fake T3Lab host bridge (SketchUp, Archicad or Tekla) over stdio MCP (JSON-RPC, one message per
// line), following the review-before-apply contract of roadmap/k-review-before-apply-hosts.md K.3.
// Objects have text ids. Like a v1.0.0 host part, a bridge WITHOUT the dry_run capability ignores
// dry_run / preview_token and writes: the tests check the Harness never sends them to it.
//
// Env:
//   FAKE_LOG           file: one JSON line per tools/call ({ name, arguments })
//   FAKE_STATUS_TOOL   "get_status" (default), "health", or "none"
//   FAKE_CAPS          comma list of capabilities (default "dry_run"; "" for none)
//   FAKE_NESTED_CAPS   "1": capabilities sit in a "health" object of the status answer
//   FAKE_FIDELITY      "executed" (default) or "computed"; "omit" leaves preview_fidelity out
//   FAKE_DOC           the open model's path (default C:\Models\Tower.skp)
//   FAKE_UNSUPPORTED   comma list of tools that answer dry_run_unsupported
//   FAKE_PARTIAL       "1": Apply does not write the first object (verify outcome "partial")
import { appendFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";

const env = process.env;
let caps = (env.FAKE_CAPS ?? "dry_run").split(",").filter(Boolean);
const statusTool = env.FAKE_STATUS_TOOL ?? "get_status";
const fidelity = env.FAKE_FIDELITY ?? "executed";
const doc = env.FAKE_DOC ?? "C:\\Models\\Tower.skp";
const unsupported = (env.FAKE_UNSUPPORTED ?? "").split(",").filter(Boolean);

/** The model: text ids ("007" is not the number 7). */
const objects = new Map([
  ["A1F3", { category: "Group", name: "Stair", props: { Tag: "Untagged", Material: null } }],
  ["007", { category: "Component", name: "Door 007", props: { Tag: "Doors", Material: "Oak" } }],
]);
/** Document state: any write or user edit moves it on (K.3 rule 7). */
let state = 0;
const tokens = new Map();

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const ok = (id, j) => send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(j) }] } });
const fail = (id, j) => send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(j) }], isError: true } });

const previewProps = { dry_run: { type: "boolean" }, preview_token: { type: "string" } };
const tools = [
  ...(statusTool === "none" ? [] : [{ name: statusTool, description: "Status of the host", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }]),
  { name: "get_objects", description: "Reads objects", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "set_properties", description: "Sets properties", inputSchema: { type: "object", properties: { ids: { type: "array" }, values: { type: "object" }, ...previewProps } } },
  { name: "delete_objects", description: "Deletes objects", inputSchema: { type: "object", properties: { ids: { type: "array" }, ...previewProps } }, annotations: { destructiveHint: true } },
  { name: "tag_objects", description: "Tags objects (no preview)", inputSchema: { type: "object", properties: { ids: { type: "array" }, tag: { type: "string" } } } },
  // Test hooks: the person edits the model in the program; the bridge loses its dry_run capability.
  { name: "user_edit", description: "test hook", inputSchema: { type: "object", properties: {} } },
  { name: "drop_capability", description: "test hook", inputSchema: { type: "object", properties: {} } },
];

const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== null).map((k) => [k.toLowerCase(), canon(v[k])])) : v);
const argsKey = (a) => {
  const { dry_run: _d, preview_token: _p, ...rest } = a;
  return createHash("sha256").update(JSON.stringify(canon(rest))).digest("hex");
};

/** The change list of a call, from the current values (what a computed preview does; an executed one gets the same here). */
function plan(name, a) {
  const changes = [];
  const errors = [];
  for (const id of a.ids ?? []) {
    const o = objects.get(String(id));
    if (!o) {
      errors.push({ id: String(id), field: null, message: "no such object" });
      continue;
    }
    if (name === "delete_objects") changes.push({ id: String(id), uniqueId: `guid-${id}`, category: o.category, name: o.name, field: "exists", before: true, after: false });
    else
      for (const [k, v] of Object.entries(a.values ?? {})) {
        if (k === "Locked") {
          errors.push({ id: null, field: "Locked", message: "Locked is read-only." });
          continue;
        }
        if (o.props[k] !== v) changes.push({ id: String(id), uniqueId: `guid-${id}`, category: o.category, name: o.name, field: k, before: o.props[k] ?? null, after: v });
      }
  }
  const canApply = !errors.some((e) => e.id === null);
  return { changes, errors, canApply };
}

function write(name, a, skipFirst = false) {
  let first = true;
  for (const id of a.ids ?? []) {
    const o = objects.get(String(id));
    if (!o) continue;
    if (skipFirst && first) {
      first = false;
      continue;
    }
    first = false;
    if (name === "delete_objects") objects.delete(String(id));
    else for (const [k, v] of Object.entries(a.values ?? {})) if (k !== "Locked") o.props[k] = v;
  }
  state++;
}

function onCall(id, name, a) {
  if (env.FAKE_LOG) appendFileSync(env.FAKE_LOG, `${JSON.stringify({ name, arguments: a })}\n`);
  if (name === statusTool) {
    const c = env.FAKE_NESTED_CAPS === "1" ? { health: { capabilities: caps } } : { capabilities: caps };
    return ok(id, { ok: true, ...c, document: { title: doc.split("\\").pop(), path: doc } });
  }
  if (name === "get_objects") return ok(id, { state, objects: Object.fromEntries(objects) });
  if (name === "user_edit") {
    objects.get("007").props.Tag = "Edited by hand";
    state++;
    return ok(id, { ok: true });
  }
  if (name === "drop_capability") {
    caps = [];
    return ok(id, { ok: true });
  }
  if (name === "tag_objects") {
    write("set_properties", { ids: a.ids, values: { Tag: a.tag } });
    return ok(id, { ok: true });
  }
  if (name !== "set_properties" && name !== "delete_objects") return fail(id, { error_code: "unknown_tool", message: `Unknown tool ${name}` });
  const previews = caps.includes("dry_run");
  if (previews && a.dry_run === true) {
    if (unsupported.includes(name)) return fail(id, { error_code: "dry_run_unsupported", message: `${name} has no dry run.`, nothing_ran: true });
    const p = plan(name, a);
    const token = p.canApply ? `pv1:${randomBytes(32).toString("hex")}` : null;
    if (token) tokens.set(token, { tool: name, key: argsKey(a), state, used: false });
    return ok(id, {
      dry_run: true, tool: name, changes: p.changes, changes_total: p.changes.length, warnings: name === "delete_objects" ? [{ message: "Deleting a door leaves a hole.", ids: ["007"] }] : [], errors: p.errors,
      effects: { created: 0, modified: name === "delete_objects" ? 0 : new Set(p.changes.map((c) => c.id)).size, deleted: name === "delete_objects" ? p.changes.length : 0 },
      can_apply: p.canApply, preview_token: token, ...(fidelity === "omit" ? {} : { preview_fidelity: fidelity }),
    });
  }
  if (previews && typeof a.preview_token === "string") {
    const t = tokens.get(a.preview_token);
    const refuse = (reason) => fail(id, { error_code: "stale_preview", reason, message: `The preview is out of date (${reason}).`, nothing_ran: true });
    if (!t) return refuse("unknown_token");
    if (t.used) return refuse("already_used");
    if (t.tool !== name) return refuse("other_tool");
    if (t.key !== argsKey(a)) return refuse("arguments_changed");
    if (t.state !== state) return refuse("model_changed");
    t.used = true;
    const p = plan(name, a);
    write(name, a, env.FAKE_PARTIAL === "1");
    const mismatched = [];
    for (const c of p.changes) {
      const o = objects.get(c.id);
      const actual = c.field === "exists" ? !!o : (o?.props[c.field] ?? null);
      if (actual !== c.after) mismatched.push({ id: c.id, field: c.field, expected: c.after, actual });
    }
    return ok(id, {
      ok: true, applied_preview: true, changes: p.changes, warnings: [], errors: [], undo_name: `T3Lab: ${name}`,
      verify: { checked: p.changes.length, matched: p.changes.length - mismatched.length, mismatched, outcome: mismatched.length ? "partial" : "verified" },
    });
  }
  // A plain write (or an old host part that does not know dry_run / preview_token: it writes).
  write(name, a);
  return ok(id, { ok: true, wrote: (a.ids ?? []).length });
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake-host-bridge", version: "1" } } });
    else if (m.method === "ping") send({ jsonrpc: "2.0", id: m.id, result: {} });
    else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools } });
    else if (m.method === "tools/call") onCall(m.id, m.params.name, m.params.arguments ?? {});
  }
});
