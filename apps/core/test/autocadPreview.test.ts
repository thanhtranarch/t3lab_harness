import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor, HostChangeItem } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import type { CallContext } from "../src/tools/types.js";
import { CAD_DRY_RUN_TOOLS, fakeAddin, fakeDrawing, freePorts, type FakeAddin, type FakeDrawing } from "./fakeHostAddin.js";

/**
 * Review before apply with the external AutoCAD add-in over its wire (Appendix K, K02;
 * hosts/autocad/docs/review-before-apply.md of thanhtranarch/t3lab_mcp): dry run → change set of target
 * "autocad" with rows keyed by handle → Apply with the preview token through the AutoCAD client.
 */

const AGENT: Actor = { kind: "model", id: "claude", label: "Claude" };
const TOKEN = "c".repeat(64);
const PLAN = "C:\\Proj\\Plan.dwg";

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

async function setup(o: { drawing?: FakeDrawing; capabilities?: string[]; version?: string; token?: string | null; revitToo?: boolean } = {}) {
  const ports = await freePorts(1);
  const drawing = o.drawing ?? fakeDrawing();
  const token = o.token === null ? undefined : (o.token ?? TOKEN);
  const addin = await fakeAddin(ports.min, { app: "T3LabCAD", tools: CAD_DRY_RUN_TOOLS, drawing, version: o.version ?? "1.1.0", activeDocument: PLAN, ...(token ? { token } : {}), ...(o.capabilities ? { capabilities: o.capabilities } : {}) });
  open.push(addin);
  const dir = mkdtempSync(join(tmpdir(), "t3-acpv-"));
  writeFileSync(join(dir, "auth_token"), TOKEN);
  const client = () => new HostClient("autocad", { ports, tokenFile: join(dir, "auth_token") });
  const server = new HostToolServer(client());
  await server.refresh();
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const project = store.createProject("P", "", dir);
  const conv = store.createConversation("C", project.id);
  // No Revit client: an AutoCAD set must never go to Revit.
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => dir, autocad: client(), projectFor: () => project.id });
  const ctx: CallContext = { conversationId: conv.id, rootFolder: dir, actorLabel: "Claude", hostPreview: { stage: (doc, p, rows, target) => changes.stagePreview(conv.id, doc, p, rows, AGENT, "run_1", target) } };
  const toolCalls = () => addin.calls.filter((c) => c.method === "tools/call").map((c) => ({ name: c.params!.name as string, args: c.params!.arguments as Record<string, unknown> }));
  return { addin, drawing, server, changes, conv, ctx, toolCalls, port: addin.port, ports, dir };
}

const rowsOf = (items: unknown[]) => (items as HostChangeItem[]).map((i) => [i.objectId, i.parameter, i.before, i.after, i.status]);
const staged = (text: string) => JSON.parse(text) as { message: string; changeSet: string; can_apply: boolean; preview_fidelity?: string; staged: string; errors?: unknown[] };

describe("AutoCAD review before apply over the wire (dry_run capability)", () => {
  it("detects the capability and stages only the AutoCAD tools that list preview_token", async () => {
    const s = await setup();
    expect(s.server.running()).toEqual([expect.objectContaining({ protocol: 1, capabilities: ["dry_run"], supported: true, activeDocument: PLAN })]);
    expect(s.server.previewable()).toBe(true);
    const tools = Object.fromEntries(s.server.listTools().map((t) => [t.name, t]));
    for (const n of ["update_entities", "delete_entities", "add_entities", "set_layer"]) expect(tools[n]!.staged).toBe(true);
    expect(tools.run_command!.staged).toBeUndefined();
    expect(tools.query_entities!.staged).toBeUndefined();
    expect(Object.keys((tools.update_entities!.inputSchema as { properties: object }).properties)).toEqual(["handles", "set", "items", "autocad_document", "instance"]);
    expect(tools.update_entities!.description).toMatch(/does not change the drawing at once.*staged in a change set/);

    // Add-in 1.0.0 (protocol 0, no capability): nothing staged, the schema is the add-in's.
    const old = await setup({ version: "1.0.0", token: null, capabilities: [] });
    expect(old.server.previewable()).toBe(false);
    const oldTools = Object.fromEntries(old.server.listTools().map((t) => [t.name, t]));
    expect(oldTools.update_entities!.staged).toBeUndefined();
    expect(Object.keys((oldTools.update_entities!.inputSchema as { properties: object }).properties)).toContain("preview_token");
  });

  it("a staged call is a dry run: the drawing is unchanged and the rows are keyed by handle", async () => {
    const s = await setup();
    // dry_run / preview_token from the agent are ignored: the review step owns them.
    const out = await s.server.call("update_entities", { handles: ["2F1", "2F4", "ZZ"], set: { layer: "A-WALL" }, dry_run: false, preview_token: "pv1:nope" }, s.ctx);
    expect(out.isError).toBe(false);
    const a = staged(out.text);
    expect(a.message).toMatch(/Staged a preview of update_entities in "Plan.dwg": 2 changes to 2 objects.*drawing is not changed yet.*one Undo step in AutoCAD/);
    expect(a.can_apply).toBe(true);
    expect(a.preview_fidelity).toBe("executed");
    expect(a.staged.split("\n")[1]).toBe("2F1\tLINE\t0\tLayer\t0\tA-WALL");
    expect(s.toolCalls()).toEqual([{ name: "update_entities", args: { handles: ["2F1", "2F4", "ZZ"], set: { layer: "A-WALL" }, dry_run: true } }]);
    // Every request carried the token (wire protocol 1).
    expect(s.addin.calls.every((c) => c.auth === TOKEN)).toBe(true);
    expect(s.drawing.entities.get("2F1")!.layer).toBe("0");
    expect(s.drawing.changes).toBe(0);

    const set = s.changes.get(a.changeSet);
    expect(set).toMatchObject({ target: "autocad", state: "open", document: { title: "Plan.dwg", path: PLAN } });
    expect(set.document!.version).toBeUndefined();
    expect(set.preview).toMatchObject({ tool: "update_entities", args: { handles: ["2F1", "2F4", "ZZ"], set: { layer: "A-WALL" } }, port: s.port, canApply: true, changesTotal: 2, fidelity: "executed", via: "wire", undoName: "T3Lab: Modify entities" });
    expect(set.preview!.errors).toEqual([{ elementId: null, objectId: "ZZ", field: null, message: "No object with handle 'ZZ' in this drawing." }]);
    expect(set.preview!.warnings).toEqual([{ message: "skipped: 1", elementIds: [], objectIds: ["ZZ"] }]);
    expect(rowsOf(set.items)).toEqual([["2F1", "Layer", "0", "A-WALL", "pending"], ["2F4", "Layer", "A-ANNO", "A-WALL", "pending"]]);
    expect(set.items[0]).toMatchObject({ kind: "host", mode: "staged", category: "LINE", from: AGENT });

    // A token applies the whole call: no leaving rows out, no Apply to a copy.
    expect(() => s.changes.exclude(set.id, set.items[0]!.id, true)).toThrow(/Rows of a AutoCAD preview cannot be left out/);
    await expect(s.changes.applyToCopy(set.id)).rejects.toThrow(/only be applied to the open model/);
  });

  it("the autocad_document pin names the drawing; an unsaved drawing is known by its window", async () => {
    const s = await setup();
    const a = staged((await s.server.call("delete_entities", { handles: ["2F4"], autocad_document: "D:\\Other\\B.dwg" }, s.ctx)).text);
    expect(s.changes.get(a.changeSet).document).toEqual({ title: "B.dwg", path: "D:\\Other\\B.dwg" });
    expect(s.changes.get(a.changeSet).items[0]).toMatchObject({ objectId: "2F4", parameter: "exists", change: "deleted", before: "true", after: "false" });
    const b = staged((await s.server.call("delete_entities", { handles: ["2F4"], autocad_document: "Drawing1.dwg" }, s.ctx)).text);
    expect(s.changes.get(b.changeSet).document).toEqual({ title: "Drawing1.dwg", session: String(s.port) });
    // The pin is sent to the add-in as given (the token ignores it).
    expect(s.toolCalls().at(-1)!.args).toEqual({ handles: ["2F4"], autocad_document: "Drawing1.dwg", dry_run: true });
  });

  it("Apply sends one call with the same arguments and the token; the set keeps undo name and verify", async () => {
    const s = await setup();
    const { changeSet } = staged((await s.server.call("update_entities", { handles: ["2F1", "2F4"], set: { layer: "A-WALL" } }, s.ctx)).text);
    const token = s.changes.get(changeSet).preview!.token;
    const set = await s.changes.apply(changeSet);
    expect(set.state).toBe("applied");
    expect(rowsOf(set.items)).toEqual([["2F1", "Layer", "0", "A-WALL", "applied"], ["2F4", "Layer", "A-ANNO", "A-WALL", "applied"]]);
    expect(set.undoName).toBe("T3Lab: Modify entities");
    expect(set.preview!.verify).toEqual({ checked: 2, matched: 2, mismatched: [], outcome: "verified" });
    expect(set.note).toBeUndefined();
    expect(set.checks).toBeUndefined();
    expect(s.drawing.entities.get("2F1")!.layer).toBe("A-WALL");
    expect(s.drawing.changes).toBe(1);
    expect(s.toolCalls()).toEqual([
      { name: "update_entities", args: { handles: ["2F1", "2F4"], set: { layer: "A-WALL" }, dry_run: true } },
      { name: "update_entities", args: { handles: ["2F1", "2F4"], set: { layer: "A-WALL" }, preview_token: token } },
    ]);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/already applied/);
    // Undo is AutoCAD's: one step with the add-in's name.
    await expect(s.changes.undo(changeSet, set.items[0]!.id)).rejects.toThrow(/undone in AutoCAD.*"T3Lab: Modify entities"/);
  });

  it("created objects get their real handles from the apply", async () => {
    const s = await setup();
    const { changeSet } = staged((await s.server.call("add_entities", { items: [{ type: "line", layer: "A-WALL" }] }, s.ctx)).text);
    const provisional = (s.changes.get(changeSet).items[0] as HostChangeItem).objectId;
    expect(s.changes.get(changeSet).items[0]).toMatchObject({ parameter: "exists", change: "created" });
    const set = await s.changes.apply(changeSet);
    const real = (set.items[0] as HostChangeItem).objectId;
    expect(real).not.toBe(provisional);
    expect(s.drawing.entities.get(real)).toEqual({ type: "LINE", layer: "A-WALL" });
    expect(set.items[0]).toMatchObject({ change: "created", status: "applied" });
  });

  it("stale_preview: nothing changes, Preview again replaces the rows and token, then Apply works", async () => {
    const s = await setup();
    const { changeSet } = staged((await s.server.call("update_entities", { handles: ["2F1"], set: { layer: "A-WALL" } }, s.ctx)).text);
    const first = s.changes.get(changeSet).preview!.token;
    // The person edits the drawing in AutoCAD after the preview.
    await s.server.call("user_edit", {}, s.ctx);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/changed since this preview, so AutoCAD refused it \(stale_preview: the drawing changed in AutoCAD since the preview\).*Nothing was changed.*Preview again/);
    expect(s.changes.get(changeSet)).toMatchObject({ state: "open", preview: { stale: true } });
    expect(s.drawing.entities.get("2F1")!.layer).toBe("EDITED");
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/out of date.*Preview again/);

    const again = await s.changes.repreview(changeSet);
    expect(again.preview!.stale).toBeUndefined();
    expect(again.preview!.token).not.toBe(first);
    expect(again.preview).toMatchObject({ fidelity: "executed", undoName: "T3Lab: Modify entities", port: s.port });
    expect(rowsOf(again.items)).toEqual([["2F1", "Layer", "EDITED", "A-WALL", "pending"]]);
    expect(s.drawing.entities.get("2F1")!.layer).toBe("EDITED");

    const set = await s.changes.apply(changeSet);
    expect(set.state).toBe("applied");
    expect(s.drawing.entities.get("2F1")!.layer).toBe("A-WALL");
    // Writes: dry run, refused apply, dry run again, apply (the user_edit is the person's).
    expect(s.toolCalls().filter((c) => c.name === "update_entities").map((c) => Object.keys(c.args).filter((k) => k === "dry_run" || k === "preview_token"))).toEqual([["dry_run"], ["preview_token"], ["dry_run"], ["preview_token"]]);
  });

  it("verify partial: the values that did not land are failed and the set says so", async () => {
    const d = fakeDrawing();
    d.dropFields = ["Layer"];
    const s = await setup({ drawing: d });
    const { changeSet } = staged((await s.server.call("update_entities", { handles: ["2F4"], set: { layer: "A-WALL", text: "PHÒNG KHÁCH" } }, s.ctx)).text);
    const set = await s.changes.apply(changeSet);
    expect(rowsOf(set.items)).toEqual([["2F4", "Layer", "A-ANNO", "A-WALL", "failed"], ["2F4", "Text", "P.KHÁCH", "PHÒNG KHÁCH", "applied"]]);
    expect(set.preview!.verify).toMatchObject({ outcome: "partial", checked: 2, matched: 1 });
    expect(set.note).toMatch(/AutoCAD applied the change, but reading it back found 1 value that did not land/);
  });

  it("can_apply false: kept with its reason, Apply is refused and no token is sent", async () => {
    const s = await setup();
    const a = staged((await s.server.call("set_layer", { name: "LOCKED", on: false }, s.ctx)).text);
    expect(a.can_apply).toBe(false);
    expect(a.message).toMatch(/AutoCAD would roll it back, so it cannot be applied as it is/);
    await expect(s.changes.apply(a.changeSet)).rejects.toThrow(/cannot be applied: AutoCAD would roll the whole change back \(Layer LOCKED is locked\.\)/);
    expect(s.toolCalls().filter((c) => c.args.preview_token !== undefined)).toEqual([]);
  });

  it("dry_run_unsupported or no capability: previewUnavailable, nothing ran, the write asks and runs as before", async () => {
    const s = await setup();
    const out = await s.server.call("set_layer", { name: "A-WALL", make_current: true }, s.ctx);
    expect(out).toMatchObject({ isError: false, previewUnavailable: true });
    expect(out.text).toMatch(/no review before apply with make_current.*not previewed/);
    expect(s.changes.openSets(s.conv.id)).toEqual([]);
    expect(s.drawing.changes).toBe(0);

    // The tool list says "staged" (seen earlier), but the running add-in no longer lists dry_run: nothing is sent.
    const old = await setup({ capabilities: [] });
    old.server.setTools(CAD_DRY_RUN_TOOLS);
    const o2 = await old.server.call("update_entities", { handles: ["2F1"], set: { layer: "X" } }, old.ctx);
    expect(o2).toMatchObject({ isError: false, previewUnavailable: true });
    expect(o2.text).toMatch(/AutoCAD add-in .* does not offer "dry_run"\. Nothing was run/);
    expect(old.toolCalls()).toEqual([]);

    // Without the capability the runner calls the tool directly (after the user's yes): one write.
    const { hostPreview: _hp, ...direct } = old.ctx;
    expect((await old.server.call("update_entities", { handles: ["2F1"], set: { layer: "X" } }, direct)).isError).toBe(false);
    expect(old.toolCalls()).toEqual([{ name: "update_entities", args: { handles: ["2F1"], set: { layer: "X" } } }]);
    expect(old.drawing.entities.get("2F1")!.layer).toBe("X");
  });

  it("Apply is refused without sending the token when the add-in no longer lists dry_run (an older add-in would write)", async () => {
    const s = await setup();
    const { changeSet } = staged((await s.server.call("update_entities", { handles: ["2F1"], set: { layer: "A-WALL" } }, s.ctx)).text);
    // AutoCAD restarts with add-in 1.0.0 on the same port.
    await s.addin.close();
    const old = await fakeAddin(s.port, { app: "T3LabCAD", tools: CAD_DRY_RUN_TOOLS, drawing: s.drawing, version: "1.0.0", activeDocument: PLAN, capabilities: [] });
    open.push(old);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/does not offer "dry_run"\. Nothing was run\. Nothing was changed in the model/);
    expect(old.calls.filter((c) => c.method === "tools/call")).toEqual([]);
    expect(s.changes.get(changeSet).state).toBe("open");
    await expect(s.changes.repreview(changeSet)).rejects.toThrow(/does not offer "dry_run".*preview was not renewed/);
    expect(old.calls.filter((c) => c.method === "tools/call")).toEqual([]);
  });

  it("an AutoCAD set is applied by the AutoCAD client, never the Revit one", async () => {
    const s = await setup();
    const { changeSet } = staged((await s.server.call("update_entities", { handles: ["2F1"], set: { layer: "A-WALL" } }, s.ctx)).text);
    const revitCalls: string[] = [];
    const store = new Store(openDatabase(":memory:"));
    const conv = store.createConversation("C2", null);
    const changes = new ChangeSets({ dir: null, bus: new EventBus(store), rootFor: () => s.dir, revit: { callTool: async (name) => { revitCalls.push(name); throw new Error("not Revit"); } } });
    const set = s.changes.get(changeSet);
    const copy = changes.stagePreview(conv.id, set.document!, set.preview!, [], AGENT, undefined, "autocad");
    // No AutoCAD client in this store: refused, and Revit is not called.
    await expect(changes.apply(copy.id)).rejects.toThrow(/AutoCAD is not available here/);
    expect(revitCalls).toEqual([]);
    expect((await s.changes.apply(changeSet)).state).toBe("applied");
  });
});
