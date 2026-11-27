import type { BusEvent, ChangeSetEventPayload, ChatRequest, PermissionRequestedPayload, ProviderAdapter, RevitChangeItem, StreamEvent } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HostBridge } from "../src/bridge/hostBridge.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { RevitServer } from "../src/tools/revit.js";
import { fakeModel, fakeRevit, until } from "./fakeRevit.js";

/** A model that calls one tool per turn from `calls`, then says done. */
function scripted(calls: { name: string; args: unknown }[]) {
  const seen: ChatRequest[] = [];
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      seen.push(req);
      const c = calls[seen.length - 1];
      if (!c) {
        yield { type: "text_delta", text: "done" };
        yield { type: "finish", reason: "stop" } as StreamEvent;
        return;
      }
      yield { type: "tool_call_start", id: `t${seen.length}`, name: c.name };
      yield { type: "tool_call_end", id: `t${seen.length}`, args: c.args };
      yield { type: "finish", reason: "tool_calls" };
    },
  };
  return { adapter, seen };
}
const lastResult = (req: ChatRequest) => (req.messages.at(-1)!.parts[0] as { content: { text: string }[] }).content[0]!.text;

const MODEL = () => ({
  1001: { category: "Walls", name: "Basic Wall: Ext 300", params: { Comments: { value: null }, Mark: { value: "W1" }, Area: { value: "12.5 m²", readOnly: true } } },
  1002: { category: "Walls", name: "Basic Wall: Ext 300", params: { Comments: { value: "old" }, Mark: { value: "W2", warning: "Elements have duplicate \"Mark\" values." } } },
  2001: { category: "Sheets", name: "A101 - Plan", params: { "Sheet Number": { value: "A101" }, "Sheet Name": { value: "Plan" } } },
});

let bridge: HostBridge;
afterEach(() => bridge?.stop());

async function setup(calls: { name: string; args: unknown }[], opts: { timeoutMs?: number; silent?: string[]; changes?: boolean } = {}) {
  bridge = new HostBridge(join(mkdtempSync(join(tmpdir(), "t3-rcs-")), "b.sock"), { timeoutMs: opts.timeoutMs ?? 2000 });
  await bridge.start();
  const model = fakeModel(MODEL());
  const revit = await fakeRevit(bridge.path, model.doc, model.answers, opts.silent ? { silent: opts.silent } : {});
  await until(() => bridge.sessions().length === 1);
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  const { adapter, seen } = scripted(calls);
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  tools.add(new RevitServer(bridge));
  const permissions = new PermissionEngine();
  const project = store.createProject("P", ""); // no project folder: Revit changes do not need one
  const conv = store.createConversation("C", project.id);
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => null, revit: bridge });
  const runner = new Runner(store, bus, reg, tools, permissions, opts.changes === false ? {} : { changes });
  const asked: PermissionRequestedPayload[] = [];
  bus.subscribeAll((e) => {
    if (e.type !== "permission.requested") return;
    asked.push(e.payload as PermissionRequestedPayload);
    setTimeout(() => permissions.respond((e.payload as PermissionRequestedPayload).requestId, "allow_once"), 5);
  });
  const send = () => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" }).done;
  const csEvents = () => store.events(conv.id).filter((e) => e.type.startsWith("changeset.")) as BusEvent<ChangeSetEventPayload>[];
  const methods = () => revit.seen.map((s) => s.method);
  return { model, revit, store, runner, changes, conv, send, seen, asked, csEvents, methods, project };
}

const rows = (items: unknown[]) => items as RevitChangeItem[];

describe("Revit change sets (step 9)", () => {
  it("stages set_parameters after a dry run, without asking and without changing the model", async () => {
    const s = await setup([{ name: "revit__set_parameters", args: { ids: [1001, 1002, 9999], parameter: "Comments", value: "Checked" } }, { name: "revit__set_parameters", args: { changes: [{ id: 1001, parameter: "Area", value: 3 }, { id: 1002, parameter: "Mark", value: "W1" }] } }]);
    await s.send();
    expect(s.asked).toEqual([]);
    expect(s.methods()).toEqual(["changes.preview", "changes.preview"]);
    expect(s.revit.seen[0]!.params).toEqual({ ops: [
      { kind: "setParameter", elementId: 1001, parameter: "Comments", value: "Checked" },
      { kind: "setParameter", elementId: 1002, parameter: "Comments", value: "Checked" },
      { kind: "setParameter", elementId: 9999, parameter: "Comments", value: "Checked" },
    ] });
    expect(s.model.elements[1001]!.params.Comments!.value).toBeNull(); // nothing applied

    const out = JSON.parse(lastResult(s.seen[1]!)) as { message: string; staged: string; notStaged: string; warnings: string[] };
    expect(out.message).toMatch(/^Staged 2 changes to 2 elements in "Riverside-ARC" \(Revit 2025\)\. A dry run/);
    expect(out.staged.split("\n")[1]).toBe("1001\tWalls\tBasic Wall: Ext 300\tComments\t\tChecked\t");
    expect(out.notStaged).toContain("9999\tComments\tNo element with id 9999.");
    expect(out.warnings).toEqual([]);
    const second = JSON.parse(lastResult(s.seen[2]!)) as { notStaged: string; warnings: string[] };
    expect(second.notStaged).toContain('"Area" is read-only.');
    expect(second.warnings).toEqual(['Elements have duplicate "Mark" values.']);

    const set = s.changes.open(s.conv.id, "revit")!;
    expect(set).toMatchObject({ target: "revit", state: "open", document: { title: "Riverside-ARC", path: "C:\\Projects\\Riverside-ARC.rvt", version: "2025" } });
    expect(rows(set.items).map((i) => [i.elementId, i.category, i.parameter, i.before, i.after, i.status])).toEqual([
      [1001, "Walls", "Comments", null, "Checked", "pending"],
      [1002, "Walls", "Comments", "old", "Checked", "pending"],
      [1002, "Walls", "Mark", "W2", "W1", "pending"],
    ]);
    expect(s.changes.open(s.conv.id, "files")).toBeUndefined();
    expect(s.csEvents().map((e) => e.type)).toEqual(["changeset.updated", "changeset.updated"]);
    // The tool row says it was staged.
    expect(s.store.events(s.conv.id).find((e) => e.type === "tool.call")!.payload).toMatchObject({ staged: true });
  });

  it("refuses the whole call when no row can be staged", async () => {
    const s = await setup([{ name: "revit__set_parameters", args: { ids: [1001], parameter: "Nope", value: 1 } }]);
    await s.send();
    expect(lastResult(s.seen[1]!)).toMatch(/^Nothing was staged\. The model is not changed\.\nNot staged \(1\):\nid\tparameter\treason\n1001\tNope\tNo parameter "Nope" on this element\./);
    expect(s.changes.open(s.conv.id, "revit")).toBeUndefined();
  });

  it("applies the included rows as one undo item, skips a conflict and selects what changed", async () => {
    const s = await setup([
      { name: "revit__set_parameters", args: { ids: [1001, 1002], parameter: "Comments", value: "Checked" } },
      { name: "revit__rename", args: { items: [{ id: 2001, number: "A-101", name: "Ground floor plan" }] } },
    ]);
    await s.send();
    const set = s.changes.open(s.conv.id, "revit")!;
    const [c1, c2, num, name] = rows(set.items);
    expect([num!.op, name!.op]).toEqual([{ kind: "rename", elementId: 2001, field: "number", value: "A-101" }, { kind: "rename", elementId: 2001, field: "name", value: "Ground floor plan" }]);
    s.changes.exclude(set.id, name!.id, true);
    // Someone edits the model in Revit after the dry run.
    s.model.elements[1002]!.params.Comments!.value = "edited by hand";

    const done = await s.changes.apply(set.id);
    const apply = s.revit.seen.find((x) => x.method === "changes.apply")!;
    expect(apply.params).toMatchObject({ label: "T3Lab: 3 changes", document: "C:\\Projects\\Riverside-ARC.rvt" });
    expect(apply.params.notAfter).toBeGreaterThan(Date.now());
    expect((apply.params.ops as unknown[]).map((o) => (o as { expected: unknown }).expected)).toEqual([null, "old", "A101"]);
    expect(s.revit.seen.filter((x) => x.method === "changes.apply")).toHaveLength(1); // one request, one undo item
    expect(done.state).toBe("applied");
    expect(done.undoName).toBe("T3Lab: 3 changes");
    expect([c1, c2, num, name].map((i) => done.items.find((x) => x.id === i!.id)!.status)).toEqual(["applied", "conflict", "applied", "discarded"]);
    expect(done.items.find((x) => x.id === c2!.id)!.message).toContain("edited by hand");
    expect(s.model.elements[1001]!.params.Comments!.value).toBe("Checked");
    expect(s.model.elements[1002]!.params.Comments!.value).toBe("edited by hand");
    expect(s.model.elements[2001]!.params["Sheet Name"]!.value).toBe("Plan");
    // The changed elements are selected in Revit after the apply.
    expect(s.revit.seen.at(-1)).toEqual({ method: "selection.set", params: { ids: [1001, 2001], zoom: true, document: "C:\\Projects\\Riverside-ARC.rvt" } });
    expect(s.csEvents().at(-1)!.type).toBe("changeset.applied");
    await expect(s.changes.apply(set.id)).rejects.toThrow(/already applied/);
    // Revit undo happens in Revit.
    await expect(s.changes.undo(set.id, c1!.id)).rejects.toThrow(/undone in Revit/);
  });

  it("says Revit is busy and changes nothing when the add-in does not answer", async () => {
    const s = await setup([{ name: "revit__set_parameters", args: { ids: [1001], parameter: "Comments", value: "Checked" } }], { timeoutMs: 300, silent: ["changes.apply"] });
    await s.send();
    const set = s.changes.open(s.conv.id, "revit")!;
    await expect(s.changes.apply(set.id)).rejects.toThrow("Revit did not answer within 0 s. It may be busy, or a dialog or command is open. Finish it and try again. The add-in will not start this request later. Nothing was changed in the model.");
    const sent = s.revit.seen.find((x) => x.method === "changes.apply")!;
    expect(Number(sent.params.notAfter)).toBeLessThanOrEqual(Date.now()); // a late start is refused by the add-in
    expect(s.changes.get(set.id).state).toBe("open");
    expect(rows(s.changes.get(set.id).items)[0]!.status).toBe("pending");
    expect(s.model.elements[1001]!.params.Comments!.value).toBeNull();
  });

  it("refuses to apply when the document is not open, and never writes without Apply", async () => {
    const s = await setup([{ name: "revit__set_parameters", args: { ids: [1001], parameter: "Comments", value: "Checked" } }]);
    await s.send();
    const set = s.changes.open(s.conv.id, "revit")!;
    // Select in Revit only changes the selection.
    expect(await s.changes.select(set.id)).toEqual({ selected: 1, missing: [] });
    // An older add-in reports only the active document: Riverside-ARC is no longer open as far as we know.
    s.revit.setDocument("Riverside-STR");
    await until(() => bridge.sessions()[0]?.document?.title === "Riverside-STR");
    await expect(s.changes.apply(set.id)).rejects.toThrow('No connected Revit window has "Riverside-ARC" open. Open it in Revit with the T3Lab add-in, then try again. Nothing was changed in the model.');
    // Staging for the other document gets its own set; this one stays as it was.
    s.changes.stageRevit(s.conv.id, { title: "Riverside-STR" }, [], { kind: "model", id: "m" });
    expect(s.changes.openSets(s.conv.id).map((x) => x.document?.title).sort()).toEqual(["Riverside-ARC", "Riverside-STR"]);
    await s.changes.discard(set.id);
    expect(s.methods()).not.toContain("changes.apply");
    expect(s.model.elements[1001]!.params.Comments!.value).toBeNull();
    expect(rows(s.changes.get(set.id).items)[0]!.status).toBe("discarded");
  });

  it("stages CLI calls of external agents too, and refuses without change sets", async () => {
    const s = await setup([]);
    const out = await s.runner.callTool({ toolId: "revit.set_parameters", args: { ids: [1001], parameter: "Mark", value: "W9" }, projectId: s.project.id, client: "codex" });
    expect(out.isError).toBe(false);
    expect(s.asked).toEqual([]);
    expect(rows(s.changes.open(out.conversationId, "revit")!.items)[0]).toMatchObject({ after: "W9", from: { kind: "agent", id: "cli:codex" } });
    expect(s.methods()).toEqual(["changes.preview"]);

    await bridge.stop();
    const t = await setup([{ name: "revit__set_parameters", args: { ids: [1001], parameter: "Mark", value: "W9" } }], { changes: false });
    await t.send();
    expect(lastResult(t.seen[1]!)).toBe("Revit changes must be reviewed in a change set, and none is available here. Nothing was changed.");
    expect(t.methods()).toEqual([]);
  });
});
