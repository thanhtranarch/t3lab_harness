/**
 * Recipe runs against the fake Revit add-in (roadmap/y-bim-harness.md BH04): the saved script runs in
 * the Code Mode sandbox with no model call, as actor recipe:<id>, each write with its own
 * clientRequestId, through the same review before apply as a model's call; a changed tool schema on
 * the add-in stops the recipe before it starts (drift).
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CODE_RUN_TOOL, buildAuditLog, type BusEvent, type ChatRequest, type MessageCreatedPayload, type ProviderAdapter, type StreamEvent, type ToolCallPayload, type ToolResultPayload } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { RecipeService } from "../src/recipes/service.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const TOKEN = "b".repeat(64);
const SCRIPT = `const q = await tools.revit.query_elements({ categories: ["Walls"], fields: ["Comments"] });
const ids = q.elements.map((e) => e.id);
const r = await tools.revit.set_parameter({ element_ids: ids, values: { Comments: "Checked" } });
print(ids.join(",") + " can_apply=" + r.can_apply);`;

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

async function setup() {
  // One model turn: the script; every later request would be counted.
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(structuredClone({ ...req, signal: undefined }) as ChatRequest);
      const first: StreamEvent[] = [{ type: "tool_call_start", id: "c1", name: CODE_RUN_TOOL }, { type: "tool_call_end", id: "c1", args: { code: SCRIPT } }, { type: "finish", reason: "tool_calls" }];
      yield* seen.length === 1 ? first : [{ type: "text_delta", text: "done" } as StreamEvent, { type: "finish", reason: "stop" } as StreamEvent];
    },
  };
  const ports = await freePorts(1);
  const model = fakeModel();
  const addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.0.0", token: TOKEN });
  open.push(addin);
  const dir = mkdtempSync(join(tmpdir(), "t3-recipe-addin-"));
  writeFileSync(join(dir, "auth_token"), TOKEN);
  const client = () => new HostClient("revit", { ports, tokenFile: join(dir, "auth_token") });
  const revit = new HostToolServer(client());
  await revit.refresh();
  const tools = new ToolHost();
  tools.add(revit);

  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const project = store.createProject("Tower", "", dir);
  const conv = store.createConversation("C", project.id);
  const changes = new ChangeSets({
    dir: null, bus, rootFor: () => dir, revit: client(), projectFor: () => project.id,
    projectConversations: () => store.listConversations(project.id).map((c) => c.id),
    conversationTitle: (id) => store.getConversation(id)?.title,
  });
  // Ask (an IT policy cap): every write here must stage and wait for the user, which Auto would apply after a clean preview.
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const runner = new Runner(store, bus, reg, tools, permissions, { codeMode: () => true, changes, sessionIdleMs: 0 });
  const recipes = new RecipeService(store, runner, tools);
  let asks = 0;
  bus.subscribe(conv.id, (e) => {
    if (e.type === "permission.requested") {
      asks++;
      permissions.respond((e.payload as { requestId: string }).requestId, "allow_once");
    }
  });
  /** Starts the add-in again on the same port with other tools (an add-in update); the model stays. */
  const update = async (t: typeof DRY_RUN_TOOLS) => {
    await Promise.all(open.map((a) => a.close()));
    open = [await fakeAddin(ports.min, { tools: t, model, version: "1.1.0", token: TOKEN })];
    await revit.refresh();
  };
  return { store, runner, recipes, changes, conv, model, seen, asks: () => asks, update };
}

const ended = (runner: Runner, runId: string) => new Promise<void>((r) => runner.afterRun(runId, r));
const answer = (store: Store, convId: string, runId: string) =>
  store.events(convId).filter((e): e is BusEvent<MessageCreatedPayload> => e.type === "message.created" && e.runId === runId && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => e.payload.text).join("\n");

describe("recipe.run with the fake Revit add-in (BH04)", () => {
  it("runs twice with the same result and no model call; writes are previewed and staged, each with its own key, as recipe:<id>", async () => {
    const s = await setup();
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Mark the walls checked", lean: true }).done;
    const modelCalls = s.seen.length;
    expect(modelCalls).toBeGreaterThan(0);

    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Mark walls", params: [{ value: "Checked", name: "comment", title: "Comment" }] });
    expect(Object.keys(recipe.pins).sort()).toEqual(["revit__query_elements", "revit__set_parameter"]);
    expect(recipe.risk).toBe("write");
    expect(recipe.script).toContain("Comments: input.comment");

    const runs: { runId: string; text: string; changeSet: string }[] = [];
    for (const key of ["run-recipe-0001", "run-recipe-0002"]) {
      const { runId } = await s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: { comment: "Fire checked" }, clientRequestId: key });
      await ended(s.runner, runId);
      const evs = s.store.runEvents(runId);
      expect(evs.some((e) => e.type === "run.finished")).toBe(true);
      const calls = evs.filter((e): e is BusEvent<ToolCallPayload> => e.type === "tool.call").map((e) => e);
      const write = calls.find((e) => e.payload.toolId === "revit__set_parameter")!;
      const read = calls.find((e) => e.payload.toolId === "revit__query_elements")!;
      // The recipe is the actor; only the write carries a key, its own.
      expect(write.from.id).toBe(`recipe:${recipe.id}`);
      expect(write.payload).toMatchObject({ staged: true, clientRequestId: `${key}:w1`, args: { element_ids: [1001, 1002], values: { Comments: "Fire checked" } } });
      expect(read.payload.clientRequestId).toBeUndefined();
      const audit = buildAuditLog(evs).filter((r) => r.tool === "set_parameter");
      expect(audit).toEqual([expect.objectContaining({ who: expect.objectContaining({ id: `recipe:${recipe.id}` }), result: "ok", detail: expect.stringContaining(`request ${key}:w1`) })]);
      const res = evs.find((e) => e.type === "tool.result" && (e.payload as ToolResultPayload).callId === write.payload.callId)!.payload as ToolResultPayload;
      runs.push({ runId, text: answer(s.store, s.conv.id, runId), changeSet: (JSON.parse(res.text) as { changeSet: string }).changeSet });
    }

    // Same output, no model call, and nothing written to the model yet: each run staged a preview.
    const strip = (t: string) => t.replace(/\[script: [^\]]*\]/, "");
    expect(runs[0]!.text).toContain("1001,1002 can_apply=true");
    expect(strip(runs[1]!.text)).toBe(strip(runs[0]!.text));
    expect(s.seen.length).toBe(modelCalls);
    expect(s.model.changes).toBe(0);
    const rows = (id: string) => s.changes.get(id).items.map((i) => [(i as { elementId: number }).elementId, (i as { after: string }).after]);
    expect(rows(runs[0]!.changeSet)).toEqual([[1001, "Fire checked"], [1002, "Fire checked"]]);
    expect(rows(runs[1]!.changeSet)).toEqual(rows(runs[0]!.changeSet));

    // Apply is still the user's: the first run's change set writes once (the model's run and the
    // second recipe run staged the same rows, so the user applies it anyway).
    await s.changes.apply(runs[0]!.changeSet, { acceptOverlap: true });
    expect(s.model.elements.get(1001)!.params.Comments).toBe("Fire checked");
    expect(s.model.changes).toBe(1);
  }, 30_000);

  it("stops before it starts when the add-in's tool schema changed since the recipe was saved", async () => {
    const s = await setup();
    await s.runner.send({ conversationId: s.conv.id, accountId: "p", model: "m", text: "Mark the walls checked", lean: true }).done;
    const recipe = await s.recipes.save({ conversationId: s.conv.id, callId: "c1", title: "Mark walls", params: [] });
    const runsBefore = s.store.events(s.conv.id).filter((e) => e.type === "run.started").length;

    const changed = DRY_RUN_TOOLS.map((t) => (t.name === "set_parameter" ? { ...t, inputSchema: { ...t.inputSchema, properties: { ...(t.inputSchema as { properties: object }).properties, unit: { type: "string" } } } } : t));
    await s.update(changed);
    await expect(s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: {} })).rejects.toThrow(/needs repair.*inputs changed.*revit__set_parameter/);
    await s.update(DRY_RUN_TOOLS.filter((t) => t.name !== "set_parameter"));
    await expect(s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: {} })).rejects.toThrow(/no longer available: revit__set_parameter/);
    expect(s.store.events(s.conv.id).filter((e) => e.type === "run.started")).toHaveLength(runsBefore);
    expect(s.model.changes).toBe(0);

    // The add-in as it was: the recipe runs again.
    await s.update(DRY_RUN_TOOLS);
    const { runId } = await s.recipes.run({ conversationId: s.conv.id, id: recipe.id, inputs: {} });
    await ended(s.runner, runId);
    expect(s.store.runEvents(runId).some((e) => e.type === "run.finished")).toBe(true);
  }, 30_000);
});
