import type { BusEvent, ChatRequest, MessageCreatedPayload, ProviderAdapter, RunFinishedPayload, StreamEvent, ToolCallPayload } from "@t3lab/protocol";
import { CODE_RUN_TOOL, RECIPE_DIR, summarizeRun } from "@t3lab/protocol";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { RecipeService } from "../src/recipes/service.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** An adapter that plays a script of turns and counts every request: a recipe run must add none. */
function scripted(turns: (() => StreamEvent[])[]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(structuredClone({ ...req, signal: undefined }) as ChatRequest);
      yield* (turns[seen.length - 1] ?? (() => [{ type: "text_delta", text: "done" }, { type: "finish", reason: "stop" } as StreamEvent]))();
    },
  };
  return { adapter, seen };
}

const runCode = (id: string, code: string) => (): StreamEvent[] => [
  { type: "tool_call_start", id, name: CODE_RUN_TOOL },
  { type: "tool_call_end", id, args: { code } },
  { type: "finish", reason: "tool_calls" },
];

function setup(code: string, o: { mode?: "read-only" | "ask" | "auto" } = {}) {
  const { adapter, seen } = scripted([runCode("c1", code)]);
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(new DrawingsServer(new DrawingIndex()));
  // Ask and Read-only are IT policy caps now (a user picks Accept edits or Auto); Ask is the default here.
  const permissions = new PermissionEngine(o.mode === "auto" ? {} : { policy: { maxMode: o.mode ?? "ask" } });
  if (o.mode === "auto") permissions.setMode("auto");
  const root = mkdtempSync(join(tmpdir(), "t3-recipe-"));
  writeFileSync(join(root, "spec.txt"), "Clear height 2.6 m");
  writeFileSync(join(root, "notes.txt"), "Door fire rating EI60");
  const project = store.createProject("Riverside", "", root);
  const conv = store.createConversation("New chat", project.id);
  const runner = new Runner(store, bus, reg, tools, permissions, { codeMode: () => true });
  const recipes = new RecipeService(store, runner, tools);
  return { store, bus, runner, permissions, conv, root, project, recipes, seen, tools };
}

const ended = (runner: Runner, runId: string) => new Promise<void>((r) => runner.afterRun(runId, r));
const answer = (store: Store, convId: string, runId: string) =>
  store.events(convId).filter((e): e is BusEvent<MessageCreatedPayload> => e.type === "message.created" && e.runId === runId && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => e.payload.text).join("\n");

const READ_SCRIPT = 'const t = await tools.files.read({ path: "spec.txt" }); print(t);';

describe("recipes (BH03–BH05)", () => {
  it("saves the script of a run with inputs, then runs it twice with the same result and no model call", async () => {
    const s = setup(READ_SCRIPT);
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "What is the clear height?", lean: true }).done;
    const calls = s.seen.length;

    const draft = s.recipes.draft(s.conv.id, "c1");
    expect(draft.tools).toEqual(["files__read"]);
    expect(draft.risk).toBe("read");
    expect(draft.candidates.map((c) => [c.value, c.suggestedName])).toEqual([["spec.txt", "path"]]);
    expect(draft.title).toBe("What is the clear height?");

    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Read a spec file", params: [{ value: "spec.txt", name: "path", title: "File" }] });
    expect(recipe.id).toBe("read-a-spec-file");
    expect(recipe.script).toContain("input.path");
    expect(Object.keys(recipe.pins)).toEqual(["files__read"]);
    expect(recipe.provenance).toMatchObject({ conversationId: s.conv.id, callId: "c1", model: "m" });
    const file = join(s.root, ...RECIPE_DIR.split("/"), "read-a-spec-file.json");
    expect(JSON.parse(readFileSync(file, "utf8")).schema).toBe("t3lab.recipe/1");
    expect((await s.recipes.list(s.project.id)).map((r) => r.id)).toEqual(["read-a-spec-file"]);

    const texts: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { runId } = await s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { path: "notes.txt" } });
      await ended(s.runner, runId);
      texts.push(answer(s.store, s.conv.id, runId));
      const evs = s.store.runEvents(runId);
      const fin = evs.find((e) => e.type === "run.finished")!.payload as RunFinishedPayload;
      expect(fin).toMatchObject({ inputTokens: 0, outputTokens: 0 });
      const sum = summarizeRun(evs, { runId })!;
      expect(sum.recipe).toEqual({ id: recipe.id, title: "Read a spec file" });
      expect(sum.turns.count).toBe(0);
      expect(sum.scripts).toBeUndefined();
      // The file read ran under the recipe's script call, like a model's script.
      const nested = evs.find((e) => e.type === "tool.call" && (e.payload as ToolCallPayload).toolId === "files__read")! as BusEvent<ToolCallPayload>;
      expect(nested.payload.parentCallId).toMatch(/^recipe_/);
      expect(nested.from.id).toBe(`recipe:${recipe.id}`);
    }
    expect(texts[0]).toContain("Door fire rating EI60");
    // Same output both times; only the script's own time in its last line may differ.
    const strip = (t: string) => t.replace(/\[script: [^\]]*\]/, "");
    expect(strip(texts[1]!)).toBe(strip(texts[0]!));
    expect(s.seen.length).toBe(calls);
  }, 30_000);

  it("offers Save only for scripts that ran to their end, and never for a recipe's own script", async () => {
    const s = setup('throw new Error("boom");');
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Fail", lean: true }).done;
    expect(() => s.recipes.draft(s.conv.id, "c1")).toThrow(/ran to its end/);
    const ok = setup(READ_SCRIPT);
    const sent = ok.runner.send({ conversationId: ok.conv.id, accountId: "p", model: "m", text: "Read", lean: true });
    await sent.done;
    expect(summarizeRun(ok.store.events(ok.conv.id), { runId: sent.runId })!.scripts).toEqual(["c1"]);
    const recipe = await ok.recipes.save({ conversationId: ok.conv.id, callId: "c1", title: "Read", params: [] });
    const { runId } = await ok.recipes.run({ conversationId: ok.conv.id, id: recipe.id, inputs: {} });
    await ended(ok.runner, runId);
    const callId = (ok.store.runEvents(runId).find((e) => e.type === "tool.call")!.payload as ToolCallPayload).callId;
    expect(() => ok.recipes.draft(ok.conv.id, callId)).toThrow(/already the recipe/);
  }, 30_000);

  it("does not run when a pinned tool changed or is gone (drift)", async () => {
    const s = setup(READ_SCRIPT);
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Read", lean: true }).done;
    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Read", params: [] });
    const file = join(s.root, ...RECIPE_DIR.split("/"), `${recipe.id}.json`);
    writeFileSync(file, JSON.stringify({ ...recipe, pins: { files__read: `sha256:${"1".repeat(64)}` } }));
    await expect(s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: {} })).rejects.toThrow(/needs repair.*files__read/);
    writeFileSync(file, JSON.stringify({ ...recipe, pins: { ...recipe.pins, revit__query_elements: `sha256:${"2".repeat(64)}` } }));
    await expect(s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: {} })).rejects.toThrow(/no longer available: revit__query_elements/);
    expect(s.store.events(s.conv.id).filter((e) => e.type === "run.started")).toHaveLength(1);
  }, 30_000);

  it("a recipe's write asks in Ask, as a model's does, and writes once allowed", async () => {
    const s = setup('await tools.files.write({ path: "out.txt", text: "x" }); print("saved");');
    let asks = 0;
    s.bus.subscribe(s.conv.id, (e) => {
      if (e.type === "permission.requested") {
        asks++;
        s.permissions.respond((e.payload as { requestId: string }).requestId, "allow_once");
      }
    });
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Save a file", lean: true }).done;
    expect(asks).toBe(1);
    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Write out", params: [{ value: "out.txt", name: "path" }] });
    expect(recipe.risk).toBe("write");
    const { runId } = await s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { path: "out2.txt" } });
    await ended(s.runner, runId);
    expect(asks).toBe(2);
    expect(readFileSync(join(s.root, "out2.txt"), "utf8")).toBe("x");
    expect(answer(s.store, s.conv.id, runId)).toMatch(/^saved\n/);
  }, 30_000);

  it("under Auto the first run of a recipe asks before each change, later runs follow the mode", async () => {
    const s = setup('await tools.files.write({ path: "out.txt", text: "x" }); print("saved");', { mode: "auto" });
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Save a file", lean: true }).done;
    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Write out", params: [{ value: "out.txt", name: "path" }] });
    let asks = 0;
    s.bus.subscribe(s.conv.id, (e) => {
      if (e.type === "permission.requested") {
        asks++;
        s.permissions.respond((e.payload as { requestId: string }).requestId, "allow_once");
      }
    });
    const first = await s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { path: "a.txt" } });
    await ended(s.runner, first.runId);
    expect(asks).toBe(1);
    expect(readFileSync(join(s.root, "a.txt"), "utf8")).toBe("x");
    const second = await s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { path: "b.txt" } });
    await ended(s.runner, second.runId);
    expect(asks).toBe(1);
    expect(readFileSync(join(s.root, "b.txt"), "utf8")).toBe("x");
  }, 30_000);

  it("in Read-only a recipe's write is refused without asking, and the run fails", async () => {
    const s = setup('await tools.files.write({ path: "out.txt", text: "x" }); print("saved");', { mode: "auto" });
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Save a file", lean: true }).done;
    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Write out", params: [{ value: "out.txt", name: "path" }] });
    s.permissions.setPolicy({ maxMode: "read-only" });
    let asked = false;
    s.bus.subscribe(s.conv.id, (e) => {
      if (e.type === "permission.requested") asked = true;
    });
    const { runId } = await s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { path: "ro.txt" } });
    await ended(s.runner, runId);
    expect(asked).toBe(false);
    expect(existsSync(join(s.root, "ro.txt"))).toBe(false);
    expect(s.store.runEvents(runId).some((e) => e.type === "run.failed")).toBe(true);
  }, 30_000);

  it("refuses wrong inputs, unknown recipes and input names that break the script", async () => {
    const s = setup(READ_SCRIPT);
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Read", lean: true }).done;
    await expect(s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Bad", params: [{ value: "spec.txt", name: "1path" }] })).rejects.toThrow(/valid input name/);
    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Read", params: [{ value: "spec.txt", name: "path" }] });
    // Saving the same title again keeps the first and picks a new id.
    expect((await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Read", params: [] })).id).toBe("read-2");
    await expect(s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { path: 3 as unknown as string } })).rejects.toThrow(/must be a string/);
    await expect(s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { nope: "x" } })).rejects.toThrow(/Unknown input/);
    await expect(s.recipes.run({ conversationId: s.conv.id, id: "missing", inputs: {} })).rejects.toThrow(/No recipe/);
    expect(await s.recipes.delete(s.project.id, "read-2")).toBe(true);
    expect((await s.recipes.list(s.project.id)).map((r) => r.id)).toEqual(["read"]);
  }, 30_000);
});
