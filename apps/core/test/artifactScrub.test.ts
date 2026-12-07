import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Actor, type ArtifactEventPayload, type ChatMessage, type ChatRequest, type MessageCreatedPayload, type PermissionRequestedPayload,
  type ProviderAdapter, type StreamEvent, type ToolCallPayload, type ToolResultPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtifactError, ArtifactService } from "../src/artifacts/service.js";
import { REMOVED_NOTE, redactArgs, redactMessagePayload, redactReadResult } from "../src/artifacts/scrub.js";
import { ArtifactStore } from "../src/artifacts/store.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase, type Db } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ArtifactsServer } from "../src/tools/artifacts.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const USER: Actor = { kind: "user", id: "local" };

// Unique strings: each must be gone from the database after the delete.
const V1 = "ZEBRA-ALPHA-7731 door schedule first draft";
const OLD = "first draft";
const NEW = "QUOKKA-NEW-5512 second pass";
const V3 = "MANATEE-FULL-9904 full rewrite of the report";
// Text of an artifact that is not deleted: it must stay.
const KEEP = "PANGOLIN-KEEP-2207 other artifact";

type Step = (lastResult: string) => { name: string; args: unknown } | undefined;

/** A model that makes one tool call per turn; each step sees the text of the last tool result. */
function scripted(steps: Step[]): ProviderAdapter {
  let n = 0;
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req: ChatRequest) {
      const last = [...req.messages].reverse().find((m) => m.role === "tool");
      const part = last?.parts.find((p) => p.type === "tool_result");
      const lastText = part?.type === "tool_result" ? part.content.map((c) => (c.type === "text" ? c.text : "")).join("") : "";
      const step = steps[n++];
      const c = step?.(lastText);
      if (!c) {
        yield { type: "text_delta", text: "done" };
        yield { type: "finish", reason: "stop" } as StreamEvent;
        return;
      }
      yield { type: "tool_call_start", id: `t${n}`, name: c.name };
      yield { type: "tool_call_end", id: `t${n}`, args: c.args };
      yield { type: "finish", reason: "tool_calls" };
    },
  };
}

const idIn = (s: string) => /art_[0-9A-Z]{26}/.exec(s)?.[0] ?? "";

interface Row { id: string; conversation_id: string; seq: number; ts: string; run_id: string | null; parent_id: string | null; caused_by: string | null; type: string; from_json: string; to_json: string | null; payload_json: string; meta_json: string | null }
const rows = (db: Db): Row[] => db.prepare("SELECT * FROM event ORDER BY conversation_id, seq").all() as unknown as Row[];

function setup(db: Db = openDatabase(":memory:")) {
  const store = new Store(db);
  const bus = new EventBus(store);
  const artifactStore = new ArtifactStore(db);
  const service = new ArtifactService(artifactStore, bus);
  const project = store.createProject("P");
  const conv = store.createConversation("C", project.id);
  const other = store.createConversation("Other", project.id);
  const reg = new ProviderRegistry();
  const tools = new ToolHost();
  tools.add(new ArtifactsServer(service, (ctx) => (ctx.runId && ctx.callEventId ? store.runEvents(ctx.runId).find((e) => e.id === ctx.callEventId)?.from : undefined)));
  const permissions = new PermissionEngine();
  const runner = new Runner(store, bus, reg, tools, permissions, {});
  const send = async (conversationId: string, steps: Step[], text = "go") => {
    reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, scripted(steps));
    const r = runner.send({ conversationId, accountId: "p", model: "test-model", text });
    await r.done;
    return r.runId;
  };
  return { db, store, bus, artifactStore, service, conv, other, runner, send };
}

/**
 * Chat C: artifact A (create, patch, full text, read) and artifact B (create, read) in one run,
 * plus an approval request for A's create (as a rule that asks would store it) and one in the
 * other chat (as a delegated run asks in its parent chat). Chat Other: an artifact with the same
 * kind of calls.
 */
async function scenario(s: ReturnType<typeof setup>) {
  let a = "";
  let b = "";
  const runId = await s.send(s.conv.id, [
    () => ({ name: "artifacts__create", args: { title: "Doors", type: "markdown", text: V1 } }),
    (r) => ((a = idIn(r)), { name: "artifacts__update", args: { id: a, replace: [{ old: OLD, new: NEW }] } }),
    () => ({ name: "artifacts__update", args: { id: a, text: V3, title: "Doors v3" } }),
    () => ({ name: "artifacts__read", args: { id: a, version: 2 } }),
    () => ({ name: "artifacts__create", args: { title: "Keep", type: "markdown", text: KEEP } }),
    (r) => ((b = idIn(r)), { name: "artifacts__read", args: { id: b } }),
    // A failed patch of A: the args hold text too.
    () => ({ name: "artifacts__update", args: { id: a, replace: [{ old: "NOT-THERE-4410", new: "WALRUS-FAIL-3321" }] } }),
  ]);
  const otherRun = await s.send(s.other.id, [
    () => ({ name: "artifacts__create", args: { title: "Elsewhere", type: "csv", text: "Mark\nOTTER-OTHER-1188" } }),
    (r) => ({ name: "artifacts__read", args: { id: idIn(r) } }),
  ]);
  const evs = s.store.runEvents(runId);
  const createCall = evs.find((e) => e.type === "tool.call" && (e.payload as ToolCallPayload).name === "create")!;
  const askPayload = (cp: ToolCallPayload): PermissionRequestedPayload => ({ requestId: `req_${cp.callId}`, callId: cp.callId, toolId: cp.toolId, server: cp.server, name: cp.name, args: cp.args, risk: cp.risk });
  s.bus.publish<PermissionRequestedPayload>({ conversationId: s.conv.id, runId, causedBy: createCall.id, type: "permission.requested", from: { kind: "system", id: "harness" }, payload: askPayload(createCall.payload as ToolCallPayload) });
  s.bus.publish<PermissionRequestedPayload>({ conversationId: s.other.id, runId, causedBy: createCall.id, type: "permission.requested", from: { kind: "system", id: "harness" }, payload: askPayload(createCall.payload as ToolCallPayload) });
  return { a, b, runId, otherRun };
}

const SCRUBBED = [V1, NEW, V3, "ZEBRA", "QUOKKA", "MANATEE", "WALRUS-FAIL-3321"];

describe("pure redaction", () => {
  it("replaces text and replace edits by markers, once", () => {
    const args = { id: "art_1", title: "T", text: "héllo", replace: [{ old: "a", new: "bb" }, "odd"] };
    const r = redactArgs(args, "art_1 v2")!;
    expect(r).toEqual({ id: "art_1", title: "T", text: { stored: "art_1 v2", bytes: 6 }, replace: [{ old: { stored: "art_1 v2", bytes: 1 }, new: { stored: "art_1 v2", bytes: 2 } }, "odd"] });
    expect(args.text).toBe("héllo"); // the input is not changed
    expect(redactArgs(r, "art_1 v2")).toBeUndefined();
    expect(redactArgs({ id: "art_1" }, "x")).toBeUndefined();
    expect(redactArgs("text", "x")).toBeUndefined();
    expect(redactArgs(null, "x")).toBeUndefined();
  });

  it("redacts only the named call of an assistant message", () => {
    const p: MessageCreatedPayload = {
      messageId: "m", role: "assistant", text: "",
      toolCalls: [{ id: "c1", name: "artifacts__create", args: { text: "secret" } }, { id: "c2", name: "files__write", args: { text: "keep" } }, { id: "c3", name: "artifacts__create", args: { text: "also kept" } }],
    };
    const r = redactMessagePayload(p, "c1", "art_1 v1")!;
    expect(r.toolCalls).toEqual([{ id: "c1", name: "artifacts__create", args: { text: { stored: "art_1 v1", bytes: 6 } } }, p.toolCalls![1], p.toolCalls![2]]);
    expect(redactMessagePayload(r, "c1", "art_1 v1")).toBeUndefined();
    expect(redactMessagePayload(p, "c2", "x")).toBeUndefined();
  });

  it("a read result keeps its header line", () => {
    const p: ToolResultPayload = { callId: "c", toolId: "artifacts__read", text: `art_1 v2 of 3 (markdown) "T"\n\nbody\n\nmore`, isError: false, durationMs: 1 };
    const r = redactReadResult(p)!;
    expect(r.text).toBe(`art_1 v2 of 3 (markdown) "T"\n\n${REMOVED_NOTE}`);
    expect(redactReadResult(r)).toBeUndefined();
    expect(redactReadResult({ ...p, isError: true })).toBeUndefined();
  });
});

describe("delete removes the text from stored events", () => {
  it("rewrites the artifact's calls, results, approvals and assistant messages, and nothing else", async () => {
    const s = setup();
    const { a, b, runId } = await scenario(s);
    expect(a).toMatch(/^art_/);
    expect(b).toMatch(/^art_/);
    const before = rows(s.db);
    const all = before.map((r) => r.payload_json).join("\n");
    for (const t of [V1, NEW, V3, KEEP, "WALRUS-FAIL-3321", "OTTER-OTHER-1188"]) expect(all).toContain(t);
    const historyBefore = s.runner.history(s.conv.id);

    s.service.remove(a, { author: USER });
    const after = rows(s.db);

    // No event of any chat holds A's text; B's and the other chat's text stay.
    const text = after.map((r) => r.payload_json).join("\n");
    for (const t of SCRUBBED) expect(text).not.toContain(t);
    expect(text).toContain(KEEP);
    expect(text).toContain("OTTER-OTHER-1188");

    // The same events, in the same order, with the same ids, seq, ts and links; one artifact.deleted more.
    const deleted = after.filter((r) => !before.some((x) => x.id === r.id));
    expect(deleted.map((r) => r.type)).toEqual(["artifact.deleted"]);
    const kept = after.filter((r) => r.type !== "artifact.deleted");
    expect(kept.map(({ payload_json: _p, meta_json: _m, ...k }) => k)).toEqual(before.map(({ payload_json: _p, meta_json: _m, ...k }) => k));

    // Exactly the expected events changed, each marked redacted; every other row is byte-identical.
    const changed = kept.filter((r, i) => r.payload_json !== before[i]!.payload_json);
    for (const [i, r] of kept.entries()) {
      if (changed.includes(r)) expect(JSON.parse(r.meta_json!)).toMatchObject({ redacted: true });
      else expect(r).toEqual(before[i]);
    }
    const kinds = changed.map((r) => {
      const p = JSON.parse(r.payload_json) as { name?: string };
      return r.type === "tool.call" || r.type === "permission.requested" ? `${r.type}:${p.name}` : r.type;
    });
    expect(kinds.sort()).toEqual([
      "message.created", "message.created", "message.created", "message.created", // create, patch, full text, failed patch
      "permission.requested:create", "permission.requested:create", // in this chat and in the other one
      "tool.call:create", "tool.call:update", "tool.call:update", "tool.call:update",
      "tool.result", // the read of v2
    ].sort());
    expect(changed.every((r) => r.run_id === runId)).toBe(true);

    // The markers: which version each call made, and the bytes removed.
    const calls = changed.filter((r) => r.type === "tool.call").map((r) => JSON.parse(r.payload_json) as ToolCallPayload);
    expect(calls.map((c) => c.args)).toEqual([
      { title: "Doors", type: "markdown", text: { stored: `${a} v1`, bytes: Buffer.byteLength(V1) } },
      { id: a, replace: [{ old: { stored: `${a} v2`, bytes: OLD.length }, new: { stored: `${a} v2`, bytes: NEW.length } }] },
      { id: a, text: { stored: `${a} v3`, bytes: V3.length }, title: "Doors v3" },
      { id: a, replace: [{ old: { stored: a, bytes: 14 }, new: { stored: a, bytes: 16 } }] },
    ]);
    const read = changed.find((r) => r.type === "tool.result")!;
    expect((JSON.parse(read.payload_json) as ToolResultPayload).text).toBe(`${a} v2 of 3 (markdown) "Doors v3"\n\n${REMOVED_NOTE}`);

    // The artifact events keep their sha256 and bytes (the version rows keep theirs too).
    const artEvents = (rs: Row[]) => rs.filter((r) => r.type === "artifact.created" || r.type === "artifact.updated");
    expect(artEvents(after)).toEqual(artEvents(before));
    const v1 = s.service.get(a, { version: 1 });
    expect(v1).toMatchObject({ text: "", versions: [{ version: 1, bytes: Buffer.byteLength(V1) }, { version: 2 }, { version: 3 }] });
    const delEv = after.find((r) => r.type === "artifact.deleted")!;
    expect(JSON.parse(delEv.payload_json) as ArtifactEventPayload).toMatchObject({ artifactId: a, version: 3, bytes: V3.length });

    // The history still pairs every tool call with its result, with markers in place of the text.
    const historyAfter = s.runner.history(s.conv.id);
    expect(historyAfter.length).toBe(historyBefore.length);
    const shape = (h: ChatMessage[]) => h.map((m) => [m.role, m.parts.map((p) => (p.type === "tool_call" ? `call:${p.id}:${p.name}` : p.type === "tool_result" ? `result:${p.callId}` : p.type))]);
    expect(shape(historyAfter)).toEqual(shape(historyBefore));
    expect(JSON.stringify(historyAfter)).not.toContain("ZEBRA");
    expect(JSON.stringify(historyAfter)).toContain(KEEP);

    // B is still readable.
    expect(s.service.get(b).text).toBe(KEEP);
  });

  it("is idempotent: a second delete changes no event and still fails with deleted", async () => {
    const s = setup();
    const { a } = await scenario(s);
    s.service.remove(a, { author: USER });
    const once = rows(s.db);
    const again = (() => {
      try {
        s.service.remove(a, { author: USER });
      } catch (e) {
        return e;
      }
    })();
    expect(again).toBeInstanceOf(ArtifactError);
    expect((again as ArtifactError).code).toBe("deleted");
    expect(rows(s.db)).toEqual(once);
    expect(s.artifactStore.scrubEvents(a, s.conv.id)).toBe(0);
  });

  it("a second delete removes the text from events stored after the first", async () => {
    const s = setup();
    const { a, runId } = await scenario(s);
    s.service.remove(a, { author: USER });
    // A read result that reached the store after the delete (a race with a running agent).
    const call = s.bus.publish<ToolCallPayload>({ conversationId: s.conv.id, runId, type: "tool.call", from: { kind: "model", id: "m" }, payload: { callId: "late", toolId: "artifacts__read", server: "artifacts", name: "read", args: { id: a }, risk: "read" } });
    s.bus.publish<ToolResultPayload>({ conversationId: s.conv.id, runId, causedBy: call.id, type: "tool.result", from: { kind: "tool", id: "artifacts__read" }, payload: { callId: "late", toolId: "artifacts__read", text: `${a} v3 of 3 (markdown) "Doors v3"\n\n${V3}`, isError: false, durationMs: 1 } });
    expect(() => s.service.remove(a, { author: USER })).toThrow(/already deleted/);
    expect(rows(s.db).map((r) => r.payload_json).join("\n")).not.toContain(V3);
  });

  it("is one transaction: a failure while rewriting events leaves the artifact and every event as they were", async () => {
    const s = setup();
    const { a } = await scenario(s);
    const before = rows(s.db);
    const real = s.artifactStore.scrubEvents.bind(s.artifactStore);
    const spy = vi.spyOn(s.artifactStore, "scrubEvents").mockImplementation((id, conv) => {
      expect(real(id, conv)).toBeGreaterThan(0); // some rows were already rewritten
      throw new Error("disk full");
    });
    expect(() => s.service.remove(a, { author: USER })).toThrow("disk full");
    spy.mockRestore();
    expect(rows(s.db)).toEqual(before);
    expect(s.service.get(a)).toMatchObject({ text: V3 });
    expect(s.service.get(a).artifact.deletedAt).toBeUndefined();
    // Then the delete works.
    s.service.remove(a, { author: USER });
    expect(rows(s.db).map((r) => r.payload_json).join("\n")).not.toContain(V3);
  });

  it("deleting an artifact made outside a run (no tool call) changes no event", () => {
    const s = setup();
    const { artifact } = s.service.create(s.conv.id, { title: "U", type: "markdown", text: "user made" }, { author: USER });
    const before = rows(s.db);
    s.service.remove(artifact.id, { author: USER });
    expect(rows(s.db).filter((r) => r.type !== "artifact.deleted")).toEqual(before);
  });
});

describe("the database file", () => {
  let dir: string | undefined;
  let db: Db | undefined;
  afterEach(() => {
    db?.close();
    db = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const fileHas = (path: string, needle: string) => {
    const bytes = readFileSync(path);
    return bytes.includes(Buffer.from(needle, "utf8"));
  };
  const files = (d: string) => ["harness.db", "harness.db-wal"].map((f) => join(d, f)).filter((f) => existsSync(f));

  it("holds no copy of the deleted text, small or larger than a page", async () => {
    dir = mkdtempSync(join(tmpdir(), "t3lab-a20-"));
    db = openDatabase(dir);
    const s = setup(db);
    const BIG = `CAPYBARA-BIG-6650 ${"row of a long schedule; ".repeat(1500)}`; // ~36 KB: overflow pages
    let a = "";
    await s.send(s.conv.id, [
      () => ({ name: "artifacts__create", args: { title: "Big", type: "markdown", text: BIG } }),
      (r) => ((a = idIn(r)), { name: "artifacts__update", args: { id: a, replace: [{ old: "CAPYBARA-BIG-6650", new: "AXOLOTL-SMALL-4471" }] } }),
      () => ({ name: "artifacts__read", args: { id: a } }),
      () => ({ name: "artifacts__create", args: { title: "Keep", type: "markdown", text: KEEP } }),
    ]);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const found = (needle: string) => files(dir!).some((f) => fileHas(f, needle));
    expect(found("CAPYBARA-BIG-6650")).toBe(true);
    expect(found("AXOLOTL-SMALL-4471")).toBe(true);

    s.service.remove(a, { author: USER });

    expect(found("CAPYBARA-BIG-6650")).toBe(false);
    expect(found("AXOLOTL-SMALL-4471")).toBe(false);
    expect(found("row of a long schedule")).toBe(false);
    expect(found(KEEP)).toBe(true);
    expect((db.prepare("PRAGMA secure_delete").get() as { secure_delete: number }).secure_delete).toBe(1);
  });
});
