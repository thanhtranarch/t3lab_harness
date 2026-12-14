import type { ChatRequest, ProviderAdapter, StreamEvent } from "@t3lab/protocol";
import { UI_BLOCKS_INSTRUCTIONS } from "@t3lab/protocol";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner, closeOpenToolCalls } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { makePdf } from "./fixtures/makePdf.js";

/** An adapter that plays a script: each call to chat() takes the next turn. */
function scripted(turns: ((req: ChatRequest) => StreamEvent[])[]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      yield* (turns[seen.length - 1] ?? (() => [{ type: "text_delta", text: "done" }, { type: "finish", reason: "stop" } as StreamEvent]))(req);
    },
  };
  return { adapter, seen };
}

const callTool = (id: string, name: string, args: unknown): StreamEvent[] => [
  { type: "tool_call_start", id, name },
  { type: "tool_call_end", id, args },
  { type: "finish", reason: "tool_calls" },
];

function setup(adapter: ProviderAdapter, maxSteps?: number) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(new DrawingsServer(new DrawingIndex()));
  // Ask (an IT policy cap now; a user picks Accept edits or Auto): writes ask.
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const root = mkdtempSync(join(tmpdir(), "t3-loop-"));
  writeFileSync(join(root, "spec.txt"), "Clear height 2.6 m");
  writeFileSync(join(root, "set.pdf"), makePdf([{ width: 2384, height: 1684, texts: [{ x: 300, y: 800, size: 10, text: "DOOR D-104" }, { x: 2000, y: 80, size: 24, text: "A-101" }] }]));
  const project = store.createProject("Riverside", "Answer in short sentences.", root);
  const conv = store.createConversation("New chat", project.id);
  const runner = new Runner(store, bus, reg, tools, permissions, maxSteps ? { maxSteps } : {});
  return { store, bus, runner, permissions, conv, root };
}

describe("tool loop", () => {
  it("runs a read tool without asking and sends the result back to the model", async () => {
    const { adapter, seen } = scripted([() => callTool("t1", "files__read", { path: "spec.txt" })]);
    const { store, runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "What height?" }).done;

    expect(seen[0]!.tools?.map((t) => t.name)).toContain("files__read");
    // Drawing tools are there, so the harness adds the BIM UI block line (P5) before the project instructions.
    expect(seen[0]!.messages[0]).toEqual({ role: "system", parts: [{ type: "text", text: UI_BLOCKS_INSTRUCTIONS }] });
    expect(seen[0]!.messages[1]).toEqual({ role: "system", parts: [{ type: "text", text: "Answer in short sentences." }] });
    expect(seen[1]!.messages.slice(-2)).toEqual([
      { role: "assistant", parts: [{ type: "tool_call", id: "t1", name: "files__read", args: { path: "spec.txt" } }] },
      { role: "tool", parts: [{ type: "tool_result", callId: "t1", content: [{ type: "text", text: "Clear height 2.6 m" }], isError: false }] },
    ]);
    expect(store.events(conv.id).map((e) => e.type)).toEqual(["message.created", "run.started", "model.request", "model.response", "message.created", "tool.call", "tool.result", "model.request", "model.response", "message.created", "run.finished"]);
  });

  it("keeps the drawing refs of a tool result on the event, not in the model's text", async () => {
    const { adapter, seen } = scripted([() => callTool("t1", "drawings__find", { text: "D-104" })]);
    const { store, runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Where is D-104?" }).done;
    const result = store.events(conv.id).find((e) => e.type === "tool.result")!.payload as { text: string; refs?: { path: string; page: number; label?: string }[] };
    expect(result.refs).toEqual([expect.objectContaining({ path: "set.pdf", page: 1, label: "A-101" })]);
    const sent = seen[1]!.messages.at(-1)!.parts[0] as { content: { text: string }[] };
    expect(sent.content[0]!.text).toContain("set.pdf | 1 | A-101 | DOOR D-104");
  });

  it("asks before a write tool and tells the model when the user says no", async () => {
    const { adapter, seen } = scripted([() => callTool("w1", "files__write", { path: "out.txt", text: "x" })]);
    const { store, bus, runner, permissions, conv } = setup(adapter);
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") permissions.respond((e.payload as { requestId: string }).requestId, "deny");
    });
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Save it" }).done;
    const types = store.events(conv.id).map((e) => e.type);
    expect(types).toEqual(["message.created", "run.started", "model.request", "model.response", "message.created", "tool.call", "permission.requested", "permission.resolved", "tool.error", "model.request", "model.response", "message.created", "run.finished"]);
    const result = seen[1]!.messages.at(-1)!.parts[0] as { isError: boolean; content: { text: string }[] };
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/did not allow/);
  });

  it("remembers 'allow for this chat'", async () => {
    const { adapter } = scripted([
      () => callTool("w1", "files__write", { path: "a.txt", text: "1" }),
      () => callTool("w2", "files__write", { path: "b.txt", text: "2" }),
    ]);
    const { store, bus, runner, permissions, conv } = setup(adapter);
    let asked = 0;
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") {
        asked++;
        permissions.respond((e.payload as { requestId: string }).requestId, "allow_conversation");
      }
    });
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Save both" }).done;
    expect(asked).toBe(1);
    expect(store.events(conv.id).filter((e) => e.type === "tool.result")).toHaveLength(2);
  });

  it("stops after the step limit", async () => {
    // A different folder each time, so the tool loop guard does not stop it first.
    let n = 0;
    const loop = () => callTool(`t${++n}`, "files__list", { path: `dir${n}` });
    const { adapter } = scripted([loop, loop, loop, loop]);
    const { store, runner, conv } = setup(adapter, 3);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" }).done;
    expect(store.events(conv.id).at(-1)).toMatchObject({ type: "run.failed", payload: { code: "max_steps" } });
  });

  it("closes tool calls that never got a result", () => {
    const fixed = closeOpenToolCalls([{ role: "assistant", parts: [{ type: "tool_call", id: "a", name: "t", args: {} }] }, { role: "user", parts: [{ type: "text", text: "hi" }] }]);
    expect(fixed[1]).toMatchObject({ role: "tool", parts: [{ type: "tool_result", callId: "a", isError: true }] });
    expect(fixed).toHaveLength(3);
  });

  it("drops tool results that no model call asked for (calls made from the CLI)", () => {
    const out = closeOpenToolCalls([
      { role: "user", parts: [{ type: "text", text: "hi" }] },
      { role: "tool", parts: [{ type: "tool_result", callId: "cli_1", content: [{ type: "text", text: "x" }], isError: false }] },
    ]);
    expect(out).toEqual([{ role: "user", parts: [{ type: "text", text: "hi" }] }]);
  });
});
