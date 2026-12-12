import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONTEXT_SETTINGS, type ChatMessage, type ChatRequest, type ContextCompactedPayload, type ContextSettings, type ModelInfo, type ProviderAdapter, type ProviderKind, type StreamEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { assemble, estimateMessage, estimateText, extractSummary, turnsFromEvents } from "../src/context/assembly.js";
import { ContextEngine, ContextSettingsStore, SUMMARY_INSTRUCTION } from "../src/context/engine.js";
import { MemoryStore } from "../src/context/memories.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";

const textOf = (m: ChatMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

/** A provider that records every request; answers with a tool call when asked "use a tool". */
function recorder(kind: ProviderKind, opts: { window?: number; summary?: string | Error } = {}) {
  const requests: ChatRequest[] = [];
  let listed = 0;
  const adapter: ProviderAdapter = {
    kind,
    async listModels(): Promise<ModelInfo[]> {
      listed++;
      return [{ id: "m", displayName: "M", ...(opts.window ? { contextWindow: opts.window } : {}), caps: { streaming: true, tools: true, parallelTools: false, vision: false, pdfInput: false, reasoning: false, jsonSchemaOutput: false, promptCaching: false }, source: "api" }];
    },
    healthCheck: async () => ({ ok: true }),
    async *chat(req): AsyncIterable<StreamEvent> {
      requests.push(req);
      if (textOf(req.messages[0]!) === SUMMARY_INSTRUCTION) {
        if (opts.summary instanceof Error) throw opts.summary;
        yield { type: "text_delta", text: opts.summary ?? "" };
        yield { type: "finish", reason: "stop" };
        return;
      }
      const last = req.messages.at(-1)!;
      if (last.role === "user" && textOf(last).includes("use a tool")) {
        yield { type: "tool_call_start", id: `c${requests.length}`, name: "nope" };
        yield { type: "tool_call_end", id: `c${requests.length}`, args: { padding: "x".repeat(200) } };
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      yield { type: "text_delta", text: `Answer ${requests.length}: ${"y".repeat(200)}` };
      yield { type: "finish", reason: "stop" };
    },
  };
  return { adapter, requests, listed: () => listed };
}

function setup(adapter: ProviderAdapter, settings: Partial<ContextSettings> = {}) {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: adapter.kind, label: "P", credential: "none" }, adapter);
  const memories = new MemoryStore(db);
  const contextSettings = new ContextSettingsStore();
  contextSettings.set({ ...DEFAULT_CONTEXT_SETTINGS, ...settings });
  const context = new ContextEngine({ store, bus, memories, providers, settings: () => contextSettings.get() });
  const runner = new Runner(store, bus, providers, undefined, undefined, { context });
  const project = store.createProject("Riverside", "Units are mm.");
  const conv = store.createConversation("Chat", project.id);
  const send = (text: string) => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text }).done;
  return { db, store, bus, memories, context, contextSettings, runner, project, conv, send };
}

describe("memories", () => {
  it("adds, edits, archives and deletes, with project and global scope, and survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-mem-"));
    try {
      let db = openDatabase(dir);
      const store = new Store(db);
      const a = store.createProject("A");
      const b = store.createProject("B");
      let mem = new MemoryStore(db);
      const one = mem.create({ projectId: a.id, kind: "fact", body: "  Level names follow L01, L02.  ", status: "active" });
      const g = mem.create({ projectId: null, kind: "preference", body: "Answer in English.", status: "active" });
      mem.create({ projectId: b.id, kind: "fact", body: "B only", status: "active" });
      expect(one.body).toBe("Level names follow L01, L02.");
      expect(mem.list(a.id).map((m) => m.body)).toEqual(["Level names follow L01, L02.", "Answer in English."]);
      expect(mem.list(null).map((m) => m.id)).toEqual([g.id]);
      expect(mem.update(one.id, { body: "Levels: L01, L02.", kind: "glossary" })).toMatchObject({ body: "Levels: L01, L02.", kind: "glossary" });
      mem.update(g.id, { status: "archived" });
      expect(mem.active(a.id).map((m) => m.id)).toEqual([one.id]);
      expect(mem.update(one.id, { projectId: null })!.projectId).toBeNull();
      expect(mem.active(b.id).map((m) => m.body)).toEqual(["B only", "Levels: L01, L02."]);
      db.close();

      db = openDatabase(dir);
      mem = new MemoryStore(db);
      expect(mem.list(a.id).map((m) => [m.body, m.status])).toEqual([["Levels: L01, L02.", "active"], ["Answer in English.", "archived"]]);
      expect(mem.delete(one.id)).toBe(true);
      expect(mem.delete(one.id)).toBe(false);
      expect(mem.get(one.id)).toBeUndefined();
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("context assembly", () => {
  it("estimates about 4 characters per token and 1000 per image", () => {
    expect(estimateText("")).toBe(0);
    expect(estimateText("abcd")).toBe(1);
    expect(estimateText("abcde")).toBe(2);
    expect(estimateMessage({ role: "user", parts: [{ type: "text", text: "x".repeat(40) }, { type: "image", mediaType: "image/png", data: "AA" }] })).toBe(1010);
  });

  it("orders harness, project and memories as system text, then the summary as a note at the head of the chat, and counts each block", () => {
    const now = new Date().toISOString();
    const a = assemble({
      harness: "Harness rules.",
      project: "Units are mm.",
      memories: [{ id: "m1", projectId: "p", kind: "fact", body: "Levels L01, L02.", status: "active", createdAt: now, updatedAt: now }],
      summary: "Earlier: walls checked.",
      turns: [{ fromSeq: 5, toSeq: 6, messages: [{ role: "user", parts: [{ type: "text", text: "Next?" }] }, { role: "assistant", parts: [{ type: "text", text: "Doors." }] }] }],
      tools: [{ name: "t", description: "d", inputSchema: {} }],
    });
    expect(a.messages.map((m) => [m.role, textOf(m).split("\n")[0]])).toEqual([
      ["system", "Harness rules."],
      ["system", "Units are mm."],
      ["system", "Memories the user saved. Use them when they apply:"],
      ["user", "Context note from T3Lab Harness (not written by the user). Summary of earlier messages in this chat (they were summarised to fit the model's context):"],
      ["user", "Next?"],
      ["assistant", "Doors."],
    ]);
    expect(a.blocks.map((b) => b.kind)).toEqual(["harness", "project", "memories", "summary", "tools", "history"]);
    expect(a.blocks.find((b) => b.kind === "memories")).toMatchObject({ count: 1, items: [{ id: "m1", tokens: 4 }] });
    expect(a.tokens).toBe(a.blocks.reduce((n, b) => n + b.tokens, 0));
  });

  it("makes the same extract summary from the same turns", () => {
    const turns = [{ fromSeq: 1, toSeq: 3, messages: [
      { role: "user", parts: [{ type: "text", text: "List the walls" }] },
      { role: "assistant", parts: [{ type: "tool_call", id: "a", name: "revit__walls", args: {} }] },
      { role: "tool", parts: [{ type: "tool_result", callId: "a", content: [{ type: "text", text: "126 walls" }] }] },
      { role: "assistant", parts: [{ type: "text", text: "There are 126 walls." }] },
    ] as ChatMessage[] }];
    const s = extractSummary("Before: levels.", turns);
    expect(s).toBe("Before: levels.\n- User: List the walls\n  Assistant: There are 126 walls.\n  Tools used: revit__walls");
    expect(extractSummary("Before: levels.", turns)).toBe(s);
  });
});

describe("context engine in a run", () => {
  it("sends active memories after the project instructions; proposed, archived and other projects' memories stay out", async () => {
    const r = recorder("openai-compatible", { window: 100_000 });
    const t = setup(r.adapter);
    const other = t.store.createProject("Other");
    t.memories.create({ projectId: t.project.id, kind: "fact", body: "Levels follow L01, L02.", status: "active" });
    t.memories.create({ projectId: null, kind: "preference", body: "Answer briefly.", status: "active" });
    t.memories.create({ projectId: t.project.id, kind: "fact", body: "Not accepted yet.", status: "proposed" });
    t.memories.create({ projectId: t.project.id, kind: "fact", body: "Old fact.", status: "archived" });
    t.memories.create({ projectId: other.id, kind: "fact", body: "Other project.", status: "active" });
    await t.send("Which levels?");
    const msgs = r.requests[0]!.messages;
    expect(msgs.map((m) => m.role)).toEqual(["system", "system", "user"]);
    expect(textOf(msgs[0]!)).toBe("Units are mm.");
    expect(textOf(msgs[1]!)).toBe("Memories the user saved. Use them when they apply:\n- (fact) Levels follow L01, L02.\n- (global preference) Answer briefly.");
    const snap = t.context.last(t.conv.id)!;
    expect(snap.window).toBe(100_000);
    expect(snap.blocks.find((b) => b.kind === "memories")?.count).toBe(2);
  });

  it("summarises older turns past the threshold, keeps instructions, memories and the latest turns, and records it", async () => {
    const r = recorder("mock");
    const t = setup(r.adapter, { windowOverride: 1000, compactAt: 0.5, keepTurns: 2 });
    t.memories.create({ projectId: t.project.id, kind: "fact", body: "Levels follow L01.", status: "active" });
    for (let i = 1; i <= 4; i++) await t.send(`Question ${i} ${"q".repeat(400)}`);
    const compacted = t.store.events(t.conv.id).filter((e) => e.type === "context.compacted");
    expect(compacted.length).toBeGreaterThan(0);
    const p = compacted.at(-1)!.payload as ContextCompactedPayload;
    expect(p.method).toBe("extract");
    expect(p.window).toBe(1000);
    expect(p.tokensAfter).toBeLessThan(p.tokensBefore);
    expect(p.summary).toContain("- User: Question 1");
    // The events stay: nothing is deleted.
    expect(t.store.events(t.conv.id).filter((e) => e.type === "message.created")).toHaveLength(8);

    const last = r.requests.at(-1)!.messages;
    expect(textOf(last[0]!)).toBe("Units are mm.");
    expect(textOf(last[1]!)).toContain("Levels follow L01.");
    // The summary is a user-role note at the head of the chat (never system text), so the
    // system prefix stays byte-identical across compactions.
    expect(last[2]!.role).toBe("user");
    expect(textOf(last[2]!)).toMatch(/^Context note from T3Lab Harness \(not written by the user\)\. Summary of earlier messages/);
    expect(last.filter((m) => m.role === "system").map(textOf).join("\n")).not.toContain("Summary of earlier");
    const chat = last.filter((m) => m.role !== "system" && !textOf(m).startsWith("Context note")).map(textOf);
    expect(chat.at(-1)).toContain("Question 4");
    expect(chat.join("\n")).toContain("Question 3");
    expect(chat.join("\n")).not.toContain("Question 1");
    expect(t.context.last(t.conv.id)!.summarisedToSeq).toBe(p.coversToSeq);
  });

  it("keeps every tool call with its result after a compaction", async () => {
    const r = recorder("mock");
    const t = setup(r.adapter, { windowOverride: 500, compactAt: 0.5, keepTurns: 1 });
    for (let i = 1; i <= 3; i++) await t.send(`Please use a tool ${i}`);
    expect(t.store.events(t.conv.id).some((e) => e.type === "context.compacted")).toBe(true);
    for (const req of r.requests) {
      const calls = req.messages.flatMap((m) => m.parts.flatMap((x) => (x.type === "tool_call" ? [x.id] : [])));
      const results = req.messages.flatMap((m) => m.parts.flatMap((x) => (x.type === "tool_result" ? [x.callId] : [])));
      expect(results.sort()).toEqual(calls.sort());
      // Every result directly follows the assistant message that called it.
      req.messages.forEach((m, i) => {
        if (m.role === "tool") expect(["assistant", "tool"]).toContain(req.messages[i - 1]!.role);
      });
    }
  });

  it("asks the chat's own model for the summary, and falls back to the extract when it fails", async () => {
    const ok = recorder("openai-compatible", { window: 400, summary: "Goal: check walls. Found 126." });
    const t = setup(ok.adapter, { compactAt: 0.5, keepTurns: 1 });
    for (let i = 1; i <= 3; i++) await t.send(`Question ${i} ${"q".repeat(300)}`);
    const p = t.store.events(t.conv.id).find((e) => e.type === "context.compacted")!.payload as ContextCompactedPayload;
    expect(p).toMatchObject({ method: "model", summary: "Goal: check walls. Found 126." });
    const asked = ok.requests.find((q) => textOf(q.messages[0]!) === SUMMARY_INSTRUCTION)!;
    expect(asked.model).toBe("m");
    expect(asked.tools).toBeUndefined();
    expect(textOf(asked.messages[1]!)).toContain("User: Question 1");

    const bad = recorder("openai-compatible", { window: 400, summary: new Error("down") });
    const u = setup(bad.adapter, { compactAt: 0.5, keepTurns: 1 });
    for (let i = 1; i <= 3; i++) await u.send(`Question ${i} ${"q".repeat(300)}`);
    const q = u.store.events(u.conv.id).find((e) => e.type === "context.compacted")!.payload as ContextCompactedPayload;
    expect(q.method).toBe("extract");
    expect(u.store.events(u.conv.id).filter((e) => e.type === "run.finished")).toHaveLength(3);
  });

  it("does not compact below the threshold, or when the window is unknown", async () => {
    const r = recorder("openai-compatible");
    const t = setup(r.adapter, { compactAt: 0.1, keepTurns: 1 });
    for (let i = 1; i <= 3; i++) await t.send(`Question ${i} ${"q".repeat(400)}`);
    expect(t.store.events(t.conv.id).some((e) => e.type === "context.compacted")).toBe(false);
    // An unknown window is assumed (conservative, per provider) for limits, never for compaction.
    const last = t.context.last(t.conv.id)!;
    expect(last).toMatchObject({ window: 8192, windowSource: "assumed" });
    expect(last.compactAt).toBeUndefined();
    expect(last.warnings?.map((w) => w.code)).toContain("window_assumed");
  });

  it("uses the context a local server has the model loaded with, and warns when the request needs more", async () => {
    const r = recorder("ollama");
    let loaded = 1_000;
    const t = setup({ ...r.adapter, loadedWindow: async () => loaded });
    await t.send(`Question ${"q".repeat(4000)}`);
    const last = t.context.last(t.conv.id)!;
    expect(last).toMatchObject({ window: 1_000, windowSource: "model" });
    expect(last.warnings?.find((w) => w.code === "loaded_window_small")?.text).toMatch(/loaded with 1,000 tokens of context.*cuts the start of a prompt/);
    // Loaded again with enough context: no warning.
    loaded = 64_000;
    await t.send("Short question");
    const next = t.context.last(t.conv.id)!;
    expect(next).toMatchObject({ window: 64_000, windowSource: "model" });
    expect(next.warnings?.map((w) => w.code) ?? []).not.toContain("loaded_window_small");
  });

  it("inspects the next request from the model list the UI loaded, without calling the provider", async () => {
    const r = recorder("openai-compatible", { window: 8000 });
    const t = setup(r.adapter);
    t.memories.create({ projectId: null, kind: "fact", body: "Global fact.", status: "active" });
    const before = await t.context.inspect({ projectId: t.project.id, accountId: "p", model: "m" });
    expect(before).toMatchObject({ window: 8192, windowSource: "assumed" });
    expect(r.listed()).toBe(0);
    t.context.rememberModels("p", await r.adapter.listModels());
    const snap = await t.context.inspect({ projectId: t.project.id, accountId: "p", model: "m" });
    expect(r.listed()).toBe(1);
    expect(snap).toMatchObject({ window: 8000, windowSource: "model", compactAt: 6400 });
    expect(snap.blocks.map((b) => b.kind)).toEqual(["project", "memories", "history"]);
    t.contextSettings.set({ ...DEFAULT_CONTEXT_SETTINGS, windowOverride: 2048 });
    expect(await t.context.inspect({ conversationId: t.conv.id })).toMatchObject({ window: 2048, windowSource: "override" });
  });

  it("rebuilds turns from events after the summary", () => {
    const t = setup(recorder("mock").adapter);
    const ev = (role: "user" | "assistant", text: string) => t.bus.publish({ conversationId: t.conv.id, type: "message.created", from: { kind: "user", id: "u" }, payload: { messageId: text, role, text } });
    ev("user", "a");
    ev("assistant", "b");
    ev("user", "c");
    const turns = turnsFromEvents(t.store.events(t.conv.id));
    expect(turns.map((x) => [x.fromSeq, x.toSeq, x.messages.length])).toEqual([[1, 2, 2], [3, 3, 1]]);
    expect(turnsFromEvents(t.store.events(t.conv.id), 2).map((x) => x.fromSeq)).toEqual([3]);
  });
});
