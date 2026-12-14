import type { BusEvent, ChatRequest, ProviderAdapter, ScriptReport, StreamEvent, ToolCallPayload, ToolResultPayload } from "@t3lab/protocol";
import { CODE_FALLBACK_NOTE, CODE_RUN_TOOL, CODE_SEARCH_TOOL, LEAN_INSTRUCTIONS, estimateMessages, estimateToolSpecs } from "@t3lab/protocol";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

/** An adapter that plays a script of turns and keeps a copy of every request. */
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
const runCode = (id: string, code: string) => () => callTool(id, CODE_RUN_TOOL, { code });

function setup(adapter: ProviderAdapter, o: { codeMode?: boolean; mode?: "read-only" | "ask" | "accept-edits" | "auto"; files?: Record<string, string> } = {}) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(new DrawingsServer(new DrawingIndex()));
  // Ask unless the test picks a mode: Ask and Read-only are IT policy caps, Accept edits and Auto the user's.
  const level = o.mode ?? "ask";
  const permissions = new PermissionEngine(level === "ask" || level === "read-only" ? { policy: { maxMode: level } } : {});
  if (level === "accept-edits" || level === "auto") permissions.setMode(level);
  const root = mkdtempSync(join(tmpdir(), "t3-code-"));
  writeFileSync(join(root, "spec.txt"), "Clear height 2.6 m");
  for (const [name, text] of Object.entries(o.files ?? {})) writeFileSync(join(root, name), text);
  const project = store.createProject("Riverside", "", root);
  const conv = store.createConversation("New chat", project.id);
  const runner = new Runner(store, bus, reg, tools, permissions, { codeMode: () => o.codeMode ?? true });
  return { store, bus, runner, permissions, conv, root };
}

const systemText = (req: ChatRequest) => req.messages.filter((m) => m.role === "system").flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n");
const toolNames = (req: ChatRequest) => (req.tools ?? []).map((t) => t.name);
const lastToolText = (req: ChatRequest) => (req.messages.at(-1)!.parts[0] as { content: { text: string }[] }).content[0]!.text;
const results = (store: Store, convId: string) => store.events(convId).filter((e) => e.type === "tool.result" || e.type === "tool.error") as BusEvent<ToolResultPayload>[];
const scriptResult = (store: Store, convId: string, callId: string) => results(store, convId).find((e) => e.payload.callId === callId)!;

describe("Code Mode (CLI mode runs tools from scripts)", () => {
  it("offers only the code tools, with the tool index in the instructions", async () => {
    const { adapter, seen } = scripted([]);
    const { runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "hi", lean: true }).done;
    expect(toolNames(seen[0]!)).toEqual([CODE_SEARCH_TOOL, CODE_RUN_TOOL]);
    const sys = systemText(seen[0]!);
    expect(sys).toContain(LEAN_INSTRUCTIONS);
    expect(sys).toMatch(/files: list, read, find, write/);
  });

  it("finds tools and returns typed signatures", async () => {
    const { adapter, seen } = scripted([() => callTool("s1", CODE_SEARCH_TOOL, { query: "read file" })]);
    const { runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Find a tool", lean: true }).done;
    const text = lastToolText(seen[1]!);
    expect(text).toMatch(/await tools\.files\.read\(\{ path: string/);
    expect(text).toMatch(/\/\/ read\./);
  });

  it("runs a reading script without asking; its calls are nested and stay out of the model's context", async () => {
    const { adapter, seen } = scripted([runCode("c1", 'const t = await tools.files.read({ path: "spec.txt" }); print(t.length > 0 ? "found" : "empty");')]);
    const { store, runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Is there a height?", lean: true }).done;

    const events = store.events(conv.id);
    const runCall = events.find((e) => e.type === "tool.call" && (e.payload as ToolCallPayload).callId === "c1")!;
    const nestedCall = events.find((e) => e.type === "tool.call" && (e.payload as ToolCallPayload).toolId === "files__read")! as BusEvent<ToolCallPayload>;
    expect(nestedCall.parentId).toBe(runCall.id);
    expect(nestedCall.payload.parentCallId).toBe("c1");
    expect(events.some((e) => e.type === "permission.requested")).toBe(false);
    const nestedResult = results(store, conv.id).find((e) => e.payload.toolId === "files__read")!;
    expect(nestedResult.parentId).toBe(runCall.id);
    expect(nestedResult.payload.text).toContain("Clear height 2.6 m");

    // The model gets only the printed line, never the file's text.
    expect(lastToolText(seen[1]!)).toMatch(/^found\n\[script: 1 tool call, /);
    expect(JSON.stringify(seen[1]!.messages)).not.toContain("Clear height 2.6 m");
    const report = scriptResult(store, conv.id, "c1").payload.script!;
    expect(report).toMatchObject({ calls: 1, failed: 0, denied: 0 });
  }, 30_000);

  it("refuses unknown tools, the harness's own and the Hub's from a script, and records the unknown one", async () => {
    const code = [
      'for (const id of ["nope__tool", "harness__code_run", "hub__delegate"]) {',
      '  try { await call(id, {}); } catch (e) { print(id, e.name, e.message.split(".")[0]); }',
      "}",
    ].join("\n");
    const { adapter, seen } = scripted([runCode("c1", code)]);
    const { store, runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Try", lean: true }).done;
    const text = lastToolText(seen[1]!);
    expect(text).toContain("nope__tool ToolError Unknown tool: nope__tool");
    expect(text).toContain("harness__code_run ToolError harness__code_run cannot be called from a script");
    expect(text).toContain("hub__delegate ToolError hub__delegate cannot be called from a script");
    // The unknown tool went through the Runner, so it is in the record.
    expect(store.events(conv.id).some((e) => e.type === "tool.call" && (e.payload as ToolCallPayload).toolId === "nope__tool")).toBe(true);
  }, 30_000);

  it("asks before a write from a script and goes on once the user allows it", async () => {
    const { adapter, seen } = scripted([runCode("c1", 'await tools.files.write({ path: "out.txt", text: "x" }); print("saved");')]);
    const { store, bus, runner, permissions, conv, root } = setup(adapter);
    let asked: ToolCallPayload | undefined;
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") {
        asked = e.payload as ToolCallPayload;
        expect(e.parentId).toBeTruthy();
        permissions.respond((e.payload as { requestId: string }).requestId, "allow_once");
      }
    });
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Save", lean: true }).done;
    expect(asked?.parentCallId).toBe("c1");
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("x");
    expect(lastToolText(seen[1]!)).toMatch(/^saved\n/);
    expect(store.events(conv.id).filter((e) => e.type === "permission.requested")).toHaveLength(1);
  }, 30_000);

  it("after one refused write, later writes in the same script are not asked again", async () => {
    const code = 'for (const n of [1, 2, 3]) { try { await tools.files.write({ path: `o${n}.txt`, text: "x" }); } catch (e) { print(n, e.message.slice(0, 30)); } }';
    const { adapter, seen } = scripted([runCode("c1", code)]);
    const { store, bus, runner, permissions, conv, root } = setup(adapter);
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") permissions.respond((e.payload as { requestId: string }).requestId, "deny");
    });
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Save three", lean: true }).done;
    expect(store.events(conv.id).filter((e) => e.type === "permission.requested")).toHaveLength(1);
    expect(existsSync(join(root, "o1.txt"))).toBe(false);
    const text = lastToolText(seen[1]!);
    expect(text).toContain("1 The user did not allow");
    expect(text).toContain("2 Not run: an earlier change");
    expect(scriptResult(store, conv.id, "c1").payload.script).toMatchObject({ calls: 3, denied: 3 });
  }, 30_000);

  it("read-only mode: a script reads, and its write is refused without asking", async () => {
    const code = 'const t = await tools.files.read({ path: "spec.txt" }); print("read", t.length); try { await tools.files.write({ path: "o.txt", text: t }); } catch (e) { print("write refused"); }';
    const { adapter, seen } = scripted([runCode("c1", code)]);
    const { store, runner, conv, root } = setup(adapter, { mode: "read-only" });
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Copy", lean: true }).done;
    expect(lastToolText(seen[1]!)).toMatch(/read \d+\nwrite refused/);
    expect(existsSync(join(root, "o.txt"))).toBe(false);
    expect(store.events(conv.id).some((e) => e.type === "permission.requested")).toBe(false);
  }, 30_000);

  it("is off when the setting is off, and for grounded questions", async () => {
    for (const [o, extra] of [[{ codeMode: false }, {}], [{}, { grounded: true }]] as const) {
      const { adapter, seen } = scripted([]);
      const { runner, conv } = setup(adapter, o);
      await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "hi", lean: true, ...extra }).done;
      expect(toolNames(seen[0]!)).not.toContain(CODE_RUN_TOOL);
      expect(systemText(seen[0]!)).not.toContain("Tools are called from JavaScript");
    }
  });

  it("leaves Visual mode (lean off) without scripts", async () => {
    const { adapter, seen } = scripted([]);
    const { runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "hi" }).done;
    expect(toolNames(seen[0]!)).toContain("files__read");
    expect(toolNames(seen[0]!)).not.toContain(CODE_RUN_TOOL);
  });

  it("goes back to direct tools after two failed scripts", async () => {
    const { adapter, seen } = scripted([runCode("c1", "this is not js("), runCode("c2", "throw new Error('boom')")]);
    const { store, runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Do it", lean: true }).done;
    expect(scriptResult(store, conv.id, "c1").payload.script?.error).toMatch(/SyntaxError/);
    const second = scriptResult(store, conv.id, "c2").payload;
    expect(second.isError).toBe(true);
    expect(second.text).toContain("Error: Error: boom");
    expect(second.text).toContain(CODE_FALLBACK_NOTE);
    // The next request offers the tools themselves and no longer the script instructions.
    expect(toolNames(seen[2]!)).toContain("files__read");
    expect(toolNames(seen[2]!)).not.toContain(CODE_RUN_TOOL);
    expect(systemText(seen[2]!)).not.toContain("Tools are called from JavaScript");
  }, 30_000);

  it("stops a run that sends the same script again and again", async () => {
    const same = runCode("x", 'print(1)');
    const { adapter } = scripted([() => callTool("a", CODE_RUN_TOOL, { code: "print(1)" }), () => callTool("b", CODE_RUN_TOOL, { code: "print(1)" }), () => callTool("c", CODE_RUN_TOOL, { code: "print(1)" }), same, same]);
    const { store, runner, conv } = setup(adapter);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Loop", lean: true }).done;
    const failed = store.events(conv.id).find((e) => e.type === "run.failed");
    expect((failed?.payload as { code?: string } | undefined)?.code).toBe("tool_loop");
  }, 60_000);

  it("stops the script when the run is stopped while it waits for an approval", async () => {
    const { adapter } = scripted([runCode("c1", 'await tools.files.write({ path: "o.txt", text: "x" }); print("never");')]);
    const { store, bus, runner, conv, root } = setup(adapter);
    let runId = "";
    bus.subscribe(conv.id, (e) => {
      if (e.type === "permission.requested") runner.cancel(runId);
    });
    const r = runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "Save", lean: true });
    runId = r.runId;
    await r.done;
    expect(store.events(conv.id).some((e) => e.type === "run.cancelled")).toBe(true);
    expect(existsSync(join(root, "o.txt"))).toBe(false);
  }, 30_000);

  it("[measured] reading 30 files: direct tool calls vs one script", async () => {
    const files: Record<string, string> = {};
    for (let i = 1; i <= 30; i++) files[`door-${i}.txt`] = `Door D-${100 + i}\nFire rating: ${i % 4 === 0 ? "" : "EI30"}\n${"Notes. ".repeat(120)}`;
    const names = Object.keys(files);

    // Direct (CLI mode, scripts off): one read per call, all in one model turn, then the answer.
    const direct = scripted([() => names.flatMap((n, i) => callTool(`r${i}`, "files__read", { path: n }).slice(0, 2)).concat([{ type: "finish", reason: "tool_calls" }])]);
    const a = setup(direct.adapter, { codeMode: false, files });
    await a.runner.send({ conversationId: a.conv.id, accountId: "p", model: "m", text: "Which doors have no fire rating?", lean: true }).done;

    // Code Mode: one script reads them all and prints the answer.
    const code = `const names = ${JSON.stringify(names)};\nconst missing = [];\nfor (const n of names) { const t = await tools.files.read({ path: n }); if (/Fire rating: *\\n/.test(t)) missing.push(t.split("\\n")[0]); }\nprint(missing.length, "doors:", missing.join(", "));`;
    const viaCode = scripted([runCode("c1", code)]);
    const b = setup(viaCode.adapter, { files });
    await b.runner.send({ conversationId: b.conv.id, accountId: "p", model: "m", text: "Which doors have no fire rating?", lean: true }).done;
    expect(lastToolText(viaCode.seen[1]!)).toMatch(/^7 doors: Door D-104, /);
    expect((scriptResult(b.store, b.conv.id, "c1").payload.script as ScriptReport).calls).toBe(30);

    const total = (reqs: ChatRequest[]) => reqs.reduce((n, r) => n + estimateMessages(r.messages) + estimateToolSpecs(r.tools ?? []), 0);
    const before = total(direct.seen);
    const after = total(viaCode.seen);
    console.log(`[measured] code mode, 30 file reads: ${before} → ${after} request tokens over the run (−${Math.round((1 - after / before) * 100)} %)`);
    expect(after).toBeLessThan(before * 0.5);
  }, 60_000);
});
