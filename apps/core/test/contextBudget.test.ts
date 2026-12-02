/**
 * Context budget inside one long turn, and a cache-friendly prompt prefix (P7).
 * - A tool loop of 15 big results is one turn: summaries cut only between turns, so the older
 *   tool results are cut instead and the request stays within the window.
 * - The system text (harness, project, pinned memories) and the tools are byte-identical from step
 *   to step and from turn to turn, and each step's request is a prefix of the next one, so a
 *   provider's prompt cache reads everything before the newest step.
 */
import { DEFAULT_CONTEXT_SETTINGS, type ChatMessage, type ChatRequest, type ContextSettings, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { CONTEXT_NOTE, estimateMessage, estimateTools } from "../src/context/assembly.js";
import { ContextEngine, ContextSettingsStore } from "../src/context/engine.js";
import { MemoryStore } from "../src/context/memories.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const textOf = (m: ChatMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
const tokensOf = (r: ChatRequest) => r.messages.reduce((n, m) => n + estimateMessage(m), 0) + estimateTools(r.tools ?? []);
const systemOf = (r: ChatRequest) => JSON.stringify(r.messages.filter((m) => m.role === "system"));

/** Reads `files` one per step in one turn (steps = files.length), then answers. */
function looper(window: number, files: string[]) {
  const steps = files.length;
  const requests: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "openai-compatible",
    async listModels(): Promise<ModelInfo[]> {
      return [{ id: "m", displayName: "M", contextWindow: window, caps: { streaming: true, tools: true, parallelTools: false, vision: false, pdfInput: false, reasoning: false, jsonSchemaOutput: false, promptCaching: true }, source: "api" }];
    },
    healthCheck: async () => ({ ok: true }),
    async *chat(req): AsyncIterable<StreamEvent> {
      requests.push(req);
      // Steps counted within the current turn: tool messages since the newest user message.
      const lastUser = req.messages.map((m) => m.role).lastIndexOf("user");
      const done = req.messages.slice(lastUser).filter((m) => m.role === "tool").length;
      if (done < steps) {
        const id = `c${requests.length}`;
        yield { type: "tool_call_start", id, name: "files__read" };
        yield { type: "tool_call_end", id, args: { path: files[done] } };
        yield { type: "finish", reason: "tool_calls" };
        return;
      }
      yield { type: "text_delta", text: "Done." };
      yield { type: "finish", reason: "stop" };
    },
  };
  return { adapter, requests };
}

function setup(adapter: ProviderAdapter, files: Record<string, string>, settings: Partial<ContextSettings> = {}) {
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: adapter.kind, label: "P", credential: "none" }, adapter);
  const memories = new MemoryStore(db);
  const contextSettings = new ContextSettingsStore();
  contextSettings.set({ ...DEFAULT_CONTEXT_SETTINGS, ...settings });
  const context = new ContextEngine({ store, bus, memories, providers, settings: () => contextSettings.get() });
  const tools = new ToolHost();
  tools.add(new FilesServer());
  const root = mkdtempSync(join(tmpdir(), "t3-budget-"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(root, name), body);
  const runner = new Runner(store, bus, providers, tools, new PermissionEngine(), { context });
  const project = store.createProject("Riverside", "Units are mm.", root);
  const conv = store.createConversation("Chat", project.id);
  const send = (text: string) => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text }).done;
  return { store, memories, project, conv, send };
}

describe("context budget in one long tool loop", () => {
  it("15 tool results of 60k characters in one turn stay within a 100k-token window; the newest steps stay whole", async () => {
    const big = Array.from({ length: 1500 }, (_, i) => `Row ${String(i).padStart(5, "0")}: wall W-${i} 200 mm, fire rating 60 min.`).join("\n").padEnd(60_000, ".");
    const names = Array.from({ length: 15 }, (_, i) => `schedule-${i + 1}.txt`);
    const r = looper(100_000, names);
    const t = setup(r.adapter, Object.fromEntries(names.map((n) => [n, big])));
    await t.send("Check every wall in the schedule.");
    expect(t.store.events(t.conv.id).some((e) => e.type === "run.finished")).toBe(true);
    // 15 reads and the answer: the 16 model turns a run may take.
    expect(r.requests).toHaveLength(16);
    const sizes = r.requests.map(tokensOf);
    // Without the cut the last request would be about 15 x 15k = 225k tokens.
    expect(Math.max(...sizes)).toBeLessThanOrEqual(100_000);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(100_000 * DEFAULT_CONTEXT_SETTINGS.compactAt);
    const last = r.requests.at(-1)!;
    const results = last.messages.filter((m) => m.role === "tool").map((m) => m.parts.map((p) => (p.type === "tool_result" ? p.content.map((c) => (c.type === "text" ? c.text : "")).join("") : "")).join(""));
    expect(results).toHaveLength(15);
    // The last two steps are whole; the older ones are cut and say so.
    for (const whole of results.slice(-2)) expect(whole.length).toBeGreaterThanOrEqual(60_000);
    for (const cut of results.slice(0, -2)) expect(cut.length).toBeLessThan(10_000);
    // Every call still has its result right after it.
    last.messages.forEach((m, i) => {
      if (m.role === "tool") expect(["assistant", "tool"]).toContain(last.messages[i - 1]!.role);
    });
    console.log(`[budget] request tokens per step: ${sizes.join(", ")}`);
  });
});

describe("cache-friendly prefix", () => {
  it("keeps the system text and tools byte-identical between steps and turns, and each step's request is a prefix of the next", async () => {
    const names = ["a.txt", "b.txt", "c.txt", "d.txt"];
    const r = looper(1_000_000, names);
    const t = setup(r.adapter, Object.fromEntries(names.map((n) => [n, `${n}: clear height 2.6 m. `.repeat(200)])), { memoryTopK: 2 });
    // More unpinned memories than top-k: the ranked ones change with each message.
    const pinned = t.memories.create({ projectId: t.project.id, kind: "fact", body: "Levels follow L01, L02.", status: "active" });
    t.memories.update(pinned.id, { pinned: true });
    for (const body of ["Doors are 900 mm wide.", "Walls are 200 mm thick.", "Clear height is 2.6 m.", "Stairs have 18 risers."]) t.memories.create({ projectId: t.project.id, kind: "fact", body, status: "active" });

    await t.send("What width are the doors?");
    await t.send("How thick are the walls?");
    const turn1 = r.requests.slice(0, 5);
    const turn2 = r.requests.slice(5);
    expect(turn1).toHaveLength(5);
    expect(turn2).toHaveLength(5);

    // System text: only the stable part (project + pinned memory), identical everywhere.
    for (const q of r.requests) expect(systemOf(q)).toBe(systemOf(r.requests[0]!));
    expect(systemOf(r.requests[0]!)).toContain("Levels follow L01, L02.");
    expect(systemOf(r.requests[0]!)).not.toContain("Doors are 900 mm");
    for (const q of r.requests) expect(JSON.stringify(q.tools)).toBe(JSON.stringify(r.requests[0]!.tools));

    // Ranked memories: a user-role note just before the newest user message, chosen per message.
    const ranked = (q: ChatRequest) => {
      const i = q.messages.map((m) => m.role).lastIndexOf("user");
      const note = q.messages[i - 1]!;
      expect(note.role).toBe("user");
      expect(textOf(note).startsWith(CONTEXT_NOTE)).toBe(true);
      return textOf(note);
    };
    expect(ranked(turn1[0]!)).toContain("Doors are 900 mm wide.");
    expect(ranked(turn2[0]!)).toContain("Walls are 200 mm thick.");

    // Within a turn each request starts with the whole previous request.
    let saved = 0;
    let sent = 0;
    for (const turn of [turn1, turn2]) {
      for (let i = 1; i < turn.length; i++) {
        const prev = turn[i - 1]!;
        const next = turn[i]!;
        expect(next.messages.slice(0, prev.messages.length)).toEqual(prev.messages);
        saved += tokensOf(prev);
        sent += tokensOf(next);
      }
    }
    // Across turns, with ranked memories, the system text and tools are shared; the history after
    // the previous message's ranked note is read again once, then cached for the new turn's steps.
    const systemCount = turn1[0]!.messages.filter((m) => m.role === "system").length;
    const shared = turn2[0]!.messages.findIndex((m, i) => JSON.stringify(m) !== JSON.stringify(turn1.at(-1)!.messages[i]));
    expect(shared).toBe(systemCount);
    console.log(`[budget] tool-loop steps: ${saved} of ${sent} estimated input tokens (${Math.round((100 * saved) / sent)}%) are a byte-identical prefix of the previous request`);
  });

  it("without ranked memories the next turn starts with the whole previous request", async () => {
    const r = looper(1_000_000, ["a.txt", "b.txt"]);
    const t = setup(r.adapter, { "a.txt": "Clear height 2.6 m. ".repeat(200), "b.txt": "Doors 900 mm. ".repeat(200) });
    t.memories.create({ projectId: t.project.id, kind: "fact", body: "Doors are 900 mm wide.", status: "active" });
    await t.send("What width are the doors?");
    await t.send("And the clear height?");
    expect(r.requests).toHaveLength(6);
    const end1 = r.requests[2]!;
    const start2 = r.requests[3]!;
    expect(start2.messages.slice(0, end1.messages.length)).toEqual(end1.messages);
    expect(systemOf(start2)).toContain("Doors are 900 mm wide.");
  });
});
