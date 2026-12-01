import type { ChatRequest, MessageCreatedPayload, ProviderAdapter, StreamEvent } from "@t3lab/protocol";
import { LEAN_INSTRUCTIONS, LEAN_SAVERS, MORE_TOOLS_TOOL, READ_RESULT_TOOL, UI_BLOCKS_INSTRUCTIONS } from "@t3lab/protocol";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

function scripted(turns: ((req: ChatRequest) => StreamEvent[])[]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(structuredClone({ ...req, signal: undefined }) as ChatRequest);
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

const BIG = "x".repeat(LEAN_SAVERS.trimToolResultChars * 3);

/** CLI mode with Code Mode off: the lean savers alone (codeMode.test.ts covers scripts). */
function setup(adapter: ProviderAdapter) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(new DrawingsServer(new DrawingIndex()));
  const root = mkdtempSync(join(tmpdir(), "t3-lean-"));
  writeFileSync(join(root, "big.txt"), BIG);
  const project = store.createProject("Riverside", "", root);
  const conv = store.createConversation("New chat", project.id);
  const runner = new Runner(store, bus, reg, tools, new PermissionEngine(), { codeMode: () => false });
  return { store, runner, conv };
}

const systemText = (req: ChatRequest) => req.messages.filter((m) => m.role === "system").flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n");
const toolText = (req: ChatRequest) => {
  const p = req.messages.at(-1)!.parts[0] as { content: { text: string }[] };
  return p.content[0]!.text;
};

describe("CLI mode (lean), scripts off", () => {
  it("swaps the UI block line for the CLI rules, cuts long tool results and offers the result reader", async () => {
    const { adapter, seen } = scripted([
      () => callTool("t1", "files__read", { path: "big.txt" }),
      () => callTool("r1", READ_RESULT_TOOL, { callId: "t1", offset: LEAN_SAVERS.trimToolResultChars }),
    ]);
    const { store, runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Read big.txt", lean: true }).done;

    expect(systemText(seen[0]!)).toContain(LEAN_INSTRUCTIONS);
    expect(systemText(seen[0]!)).not.toContain(UI_BLOCKS_INSTRUCTIONS);
    // The first request has nothing cut yet: no reader.
    expect(seen[0]!.tools?.map((t) => t.name)).not.toContain(READ_RESULT_TOOL);
    // The long result goes back cut, with a pointer to the rest, and the reader is offered.
    const cut = toolText(seen[1]!);
    expect(cut.length).toBeLessThan(LEAN_SAVERS.trimToolResultChars + 200);
    expect(cut).toContain(READ_RESULT_TOOL);
    expect(seen[1]!.tools?.map((t) => t.name)).toContain(READ_RESULT_TOOL);
    // The reader answers in the harness, without a tool server.
    const read = store.events(conv.id).filter((e) => e.type === "tool.result").map((e) => (e.payload as { text: string }).text);
    expect(read[1]!.startsWith("x")).toBe(true);
    // The question is stored with the flag, so the chat's toggle restores.
    const q = store.events(conv.id).find((e) => e.type === "message.created")!.payload as MessageCreatedPayload;
    expect(q.lean).toBe(true);
  });

  it("offers only the tools of the task's kind, and every tool once the model asks", async () => {
    const { adapter, seen } = scripted([() => callTool("m1", MORE_TOOLS_TOOL, { reason: "need drawings" })]);
    const { runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Rename the views by standard", lean: true }).done;
    const first = seen[0]!.tools!.map((t) => t.name);
    expect(first).toContain("files__read");
    expect(first).toContain(MORE_TOOLS_TOOL);
    expect(first.some((n) => n.startsWith("drawings__"))).toBe(false);
    const second = seen[1]!.tools!.map((t) => t.name);
    expect(second.some((n) => n.startsWith("drawings__"))).toBe(true);
    expect(second).not.toContain(MORE_TOOLS_TOOL);
  });

  it("leaves the normal mode as it was", async () => {
    const { adapter, seen } = scripted([() => callTool("t1", "files__read", { path: "big.txt" })]);
    const { runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Read big.txt" }).done;
    expect(systemText(seen[0]!)).toContain(UI_BLOCKS_INSTRUCTIONS);
    expect(systemText(seen[0]!)).not.toContain(LEAN_INSTRUCTIONS);
    expect(toolText(seen[1]!)).not.toContain(READ_RESULT_TOOL);
  });
});
