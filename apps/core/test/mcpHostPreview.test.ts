import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAuditLog, type Actor, type HostChangeItem } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { hostAppName, mcpPreviewDocument, mcpPreviewHost, parseHostStatus } from "../src/hosts/mcpPreview.js";
import { McpStdioServer } from "../src/tools/mcp.js";
import type { CallContext } from "../src/tools/types.js";

/**
 * Review before apply over MCP for SketchUp, Archicad and Tekla (roadmap K03, K.3 and K.5 item 4),
 * against a fake T3Lab host bridge (fixtures/fake-mcp-host-bridge.mjs).
 */

const FAKE = fileURLToPath(new URL("./fixtures/fake-mcp-host-bridge.mjs", import.meta.url));
const AGENT: Actor = { kind: "model", id: "claude", label: "Claude" };

const servers: McpStdioServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type Logged = { name: string; arguments: Record<string, unknown> };

async function setup(o: { id?: string; env?: Record<string, string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "t3-mcppv-"));
  dirs.push(dir);
  const log = join(dir, "calls.jsonl");
  const server = new McpStdioServer({ id: o.id ?? "t3lab-sketchup", command: process.execPath, args: [FAKE], env: { FAKE_LOG: log, ...o.env } }, { pingEveryMs: 0, waitReadyMs: 5000 });
  servers.push(server);
  await server.start();
  expect(server.info().status).toBe("ready");
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const project = store.createProject("P", "", dir);
  const conv = store.createConversation("C", project.id);
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => dir, mcp: (id) => (id === server.id ? server : undefined) });
  const ctx: CallContext = { conversationId: conv.id, rootFolder: dir, actorLabel: "Claude", hostPreview: { stage: (doc, p, rows, target) => changes.stagePreview(conv.id, doc, p, rows, AGENT, "run_1", target) } };
  const { hostPreview: _hp, ...direct } = ctx;
  /** Every tools/call the bridge got, without the status reads. */
  const calls = (): Logged[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Logged) : []).filter((c) => c.name !== "get_status" && c.name !== "health");
  const writes = () => calls().filter((c) => c.name === "set_properties" || c.name === "delete_objects" || c.name === "tag_objects");
  const model = async () => (JSON.parse((await server.call("get_objects", {}, direct)).text) as { state: number; objects: Record<string, { props: Record<string, unknown> }> });
  return { server, changes, conv, ctx, direct, calls, writes, model, store, bus };
}

const rowsOf = (items: unknown[]) => (items as HostChangeItem[]).map((i) => [i.kind, i.objectId, i.parameter, i.before, i.after, i.status]);

describe("host bridges that preview over MCP", () => {
  it("only the SketchUp, Archicad and Tekla bridges, all in HOST_DRAWING_SERVERS", () => {
    expect(mcpPreviewHost("t3lab-sketchup")).toEqual({ target: "sketchup", app: "SketchUp" });
    expect(mcpPreviewHost("t3lab-archicad")).toEqual({ target: "archicad", app: "Archicad" });
    expect(mcpPreviewHost("t3lab-tekla")).toEqual({ target: "tekla", app: "Tekla Structures" });
    // Revit and AutoCAD preview over their wire; any other server never.
    for (const id of ["t3lab-revit-mcp", "t3lab-autocad", "revit", "my-sketchup", "toString", "constructor"]) expect(mcpPreviewHost(id), id).toBeUndefined();
    expect(hostAppName("tekla")).toBe("Tekla Structures");
    expect(hostAppName("revit")).toBe("Revit");
  });

  it("reads capabilities and the document from a status answer, at the top or under health", () => {
    const r = (j: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(j) }], ...(isError ? { isError } : {}) });
    expect(parseHostStatus(r({ capabilities: ["dry_run"], document: { title: "Tower.skp", path: "C:\\M\\Tower.skp" } }))).toEqual({ capabilities: ["dry_run"], document: { title: "Tower.skp", path: "C:\\M\\Tower.skp" } });
    expect(parseHostStatus(r({ health: { capabilities: ["dry_run", 3] }, project_path: "D:\\P\\A.pln" }))).toEqual({ capabilities: ["dry_run"], document: { path: "D:\\P\\A.pln" } });
    expect(parseHostStatus(r({ capabilities: ["dry_run"] }, true))).toEqual({ capabilities: [] });
    expect(parseHostStatus({ content: [{ type: "text", text: "Archicad is running" }] })).toEqual({ capabilities: [] });
    const host = mcpPreviewHost("t3lab-archicad")!;
    expect(mcpPreviewDocument("t3lab-archicad", host, { capabilities: [], document: { path: "D:\\P\\A.pln" } })).toEqual({ title: "A.pln", path: "D:\\P\\A.pln" });
    // An unsaved model is known by its title on this bridge.
    expect(mcpPreviewDocument("t3lab-archicad", host, undefined)).toEqual({ title: "Archicad model", session: "t3lab-archicad" });
  });
});

describe("review before apply over MCP (bridge lists dry_run)", () => {
  it("stages the tools that list preview_token; the model is not offered dry_run / preview_token", async () => {
    const s = await setup();
    expect(s.server.previewable()).toBe(true);
    const tools = Object.fromEntries(s.server.listTools().map((t) => [t.name, t]));
    expect(tools.set_properties!.staged).toBe(true);
    expect(tools.delete_objects!.staged).toBe(true);
    expect(tools.tag_objects!.staged).toBeUndefined();
    expect(tools.get_objects!.staged).toBeUndefined();
    expect(tools.get_status!.staged).toBeUndefined();
    expect(Object.keys((tools.set_properties!.inputSchema as { properties: object }).properties)).toEqual(["ids", "values"]);
    expect(tools.set_properties!.description).toMatch(/SketchUp model at once.*previewed.*change set/);
  });

  it("executed: a staged call is a dry run with text ids; Apply sends the token once and records undo name and verify", async () => {
    const s = await setup();
    // dry_run / preview_token from the agent are dropped: the review step owns them.
    const out = await s.server.call("set_properties", { ids: ["A1F3", "007", "ZZ"], values: { Material: "Steel" }, dry_run: false, preview_token: "pv1:nope" }, s.ctx);
    expect(out.isError).toBe(false);
    const answer = JSON.parse(out.text) as { message: string; changeSet: string; can_apply: boolean; preview_fidelity: string; staged: string; errors: unknown[] };
    expect(answer.message).toMatch(/Staged a preview of set_properties in "Tower.skp": 2 changes to 2 objects\. The SketchUp bridge ran it as a dry run and rolled it back.*one undo step in SketchUp/);
    expect(answer).toMatchObject({ can_apply: true, preview_fidelity: "executed" });
    expect(answer.staged.split("\n")[2]).toBe("007\tComponent\tDoor 007\tMaterial\tOak\tSteel");
    expect(s.calls()).toEqual([{ name: "set_properties", arguments: { ids: ["A1F3", "007", "ZZ"], values: { Material: "Steel" }, dry_run: true } }]);
    expect((await s.model()).objects["007"]!.props.Material).toBe("Oak");

    const set = s.changes.get(answer.changeSet);
    expect(set).toMatchObject({ target: "sketchup", state: "open", document: { title: "Tower.skp", path: "C:\\Models\\Tower.skp" } });
    expect(set.preview).toMatchObject({ tool: "set_properties", args: { ids: ["A1F3", "007", "ZZ"], values: { Material: "Steel" } }, via: "mcp", server: "t3lab-sketchup", fidelity: "executed", canApply: true, changesTotal: 2, errors: [{ elementId: null, objectId: "ZZ", message: "no such object" }] });
    expect(set.preview!.port).toBeUndefined();
    expect(set.preview!.token).toMatch(/^pv1:[0-9a-f]{64}$/);
    // Text ids stay text: "007" is not the number 7.
    expect(rowsOf(set.items)).toEqual([["host", "A1F3", "Material", null, "Steel", "pending"], ["host", "007", "Material", "Oak", "Steel", "pending"]]);
    expect(set.items[1]).toMatchObject({ uniqueId: "guid-007", category: "Component", elementName: "Door 007", from: AGENT });
    expect(s.changes.content(set.id, set.items[1]!.id)).toEqual({ before: "Oak", after: "Steel" });
    expect(() => s.changes.exclude(set.id, set.items[0]!.id, true)).toThrow(/SketchUp preview cannot be left out one by one/);
    await expect(s.changes.applyToCopy(set.id)).rejects.toThrow(/SketchUp preview can only be applied to the open model/);

    const applied = await s.changes.apply(set.id);
    expect(applied).toMatchObject({ state: "applied", undoName: "T3Lab: set_properties", preview: { undoName: "T3Lab: set_properties", verify: { outcome: "verified", checked: 2, matched: 2 } } });
    expect(rowsOf(applied.items)).toEqual([["host", "A1F3", "Material", null, "Steel", "applied"], ["host", "007", "Material", "Oak", "Steel", "applied"]]);
    expect(applied.note).toBeUndefined();
    expect(s.writes()).toEqual([
      { name: "set_properties", arguments: { ids: ["A1F3", "007", "ZZ"], values: { Material: "Steel" }, dry_run: true } },
      { name: "set_properties", arguments: { ids: ["A1F3", "007", "ZZ"], values: { Material: "Steel" }, preview_token: set.preview!.token } },
    ]);
    expect((await s.model()).objects["007"]!.props.Material).toBe("Steel");
    await expect(s.changes.apply(set.id)).rejects.toThrow(/already applied/);
    await expect(s.changes.undo(set.id, applied.items[0]!.id)).rejects.toThrow(/undone in SketchUp.*"T3Lab: set_properties"/);
  });

  it("computed (Tekla): the preview says it was worked out without running, and applies the same way", async () => {
    const s = await setup({ id: "t3lab-tekla", env: { FAKE_FIDELITY: "computed", FAKE_STATUS_TOOL: "health", FAKE_NESTED_CAPS: "1", FAKE_DOC: "C:\\TeklaModels\\Plant" } });
    expect(s.server.previewable()).toBe(true);
    const out = JSON.parse((await s.server.call("delete_objects", { ids: ["007"] }, s.ctx)).text) as { message: string; changeSet: string; preview_fidelity: string; warnings: string[] };
    expect(out.preview_fidelity).toBe("computed");
    expect(out.message).toMatch(/Tekla Structures bridge worked the change out from the current values without running it \(computed/);
    expect(out.warnings).toEqual(["Deleting a door leaves a hole."]);
    const set = s.changes.get(out.changeSet);
    expect(set).toMatchObject({ target: "tekla", document: { title: "Plant", path: "C:\\TeklaModels\\Plant" }, preview: { fidelity: "computed", effects: { created: 0, modified: 0, deleted: 1 } } });
    expect(set.items[0]).toMatchObject({ kind: "host", objectId: "007", uniqueId: "guid-007", parameter: "exists", change: "deleted", before: "true", after: "false", warnings: ["Deleting a door leaves a hole."] });
    expect((await s.model()).objects["007"]).toBeDefined();

    const applied = await s.changes.apply(set.id);
    expect(applied).toMatchObject({ state: "applied", undoName: "T3Lab: delete_objects", preview: { verify: { outcome: "verified" } } });
    expect((await s.model()).objects["007"]).toBeUndefined();
  });

  it("a missing preview_fidelity reads as executed", async () => {
    const s = await setup({ id: "t3lab-archicad", env: { FAKE_FIDELITY: "omit" } });
    const out = JSON.parse((await s.server.call("set_properties", { ids: ["A1F3"], values: { Tag: "Stairs" } }, s.ctx)).text) as { changeSet: string; preview_fidelity: string };
    expect(out.preview_fidelity).toBe("executed");
    expect(s.changes.get(out.changeSet)).toMatchObject({ target: "archicad", preview: { fidelity: "executed" } });
  });

  it("stale preview: Apply is refused and nothing changes; Preview again gives a new token, then Apply works", async () => {
    const s = await setup({ id: "t3lab-archicad", env: { FAKE_DOC: "D:\\Projects\\Hall.pln" } });
    const { changeSet } = JSON.parse((await s.server.call("set_properties", { ids: ["007"], values: { Tag: "Fire doors" } }, s.ctx)).text) as { changeSet: string };
    const first = s.changes.get(changeSet).preview!.token;
    // The person edits the project in Archicad after the preview.
    await s.server.call("user_edit", {}, s.direct);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/changed since this preview, so Archicad refused it \(stale_preview: the model changed in Archicad since the preview\)\. Nothing was changed\. Press Preview again/);
    expect(s.changes.get(changeSet)).toMatchObject({ state: "open", preview: { stale: true } });
    expect((await s.model()).objects["007"]!.props.Tag).toBe("Edited by hand");
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/out of date.*Preview again/);

    const again = await s.changes.repreview(changeSet);
    expect(again.preview!.stale).toBeUndefined();
    expect(again.preview!.token).not.toBe(first);
    expect(again.preview).toMatchObject({ via: "mcp", server: "t3lab-archicad", fidelity: "executed" });
    expect(rowsOf(again.items)).toEqual([["host", "007", "Tag", "Edited by hand", "Fire doors", "pending"]]);
    expect((await s.model()).objects["007"]!.props.Tag).toBe("Edited by hand");

    const set = await s.changes.apply(changeSet);
    expect(set.state).toBe("applied");
    expect((await s.model()).objects["007"]!.props.Tag).toBe("Fire doors");
    // The token is single use: the same token again is refused by the bridge.
    const token = again.preview!.token!;
    const reuse = await s.server.hostCall("set_properties", { ids: ["007"], values: { Tag: "Fire doors" }, preview_token: token });
    expect(JSON.parse(reuse.content![0]!.text!)).toMatchObject({ error_code: "stale_preview", reason: "already_used" });
  });

  it("verify partial: the rows that did not land are failed and the set says so", async () => {
    const s = await setup({ env: { FAKE_PARTIAL: "1" } });
    const { changeSet } = JSON.parse((await s.server.call("set_properties", { ids: ["A1F3", "007"], values: { Tag: "Level 2" } }, s.ctx)).text) as { changeSet: string };
    const set = await s.changes.apply(changeSet);
    expect(set.state).toBe("applied");
    expect(set.preview!.verify).toMatchObject({ outcome: "partial", checked: 2, matched: 1, mismatched: [{ id: "A1F3", field: "Tag", expected: "Level 2", actual: "Untagged" }] });
    expect(rowsOf(set.items)).toEqual([["host", "A1F3", "Tag", "Untagged", "Level 2", "failed"], ["host", "007", "Tag", "Doors", "Level 2", "applied"]]);
    expect((set.items[0] as HostChangeItem).message).toMatch(/Read back after Apply: expected "Level 2", found "Untagged"/);
    expect(set.note).toMatch(/1 value that did not land/);
  });

  it("can_apply false: kept with its reasons, Apply is refused and no token is sent", async () => {
    const s = await setup();
    const out = JSON.parse((await s.server.call("set_properties", { ids: ["007"], values: { Locked: "x" } }, s.ctx)).text) as { message: string; changeSet: string; can_apply: boolean };
    expect(out.can_apply).toBe(false);
    expect(out.message).toMatch(/SketchUp would not apply it as it is/);
    await expect(s.changes.apply(out.changeSet)).rejects.toThrow(/cannot be applied: SketchUp would roll the whole change back \(Locked is read-only\.\)\. Nothing was changed/);
    expect(s.writes().filter((c) => c.arguments.preview_token !== undefined)).toEqual([]);
  });

  it("dry_run_unsupported: nothing ran, the runner falls back to ask-then-run", async () => {
    const s = await setup({ env: { FAKE_UNSUPPORTED: "set_properties" } });
    const out = await s.server.call("set_properties", { ids: ["007"], values: { Tag: "x" } }, s.ctx);
    expect(out).toMatchObject({ isError: false, previewUnavailable: true });
    expect(out.text).toMatch(/has no dry run.*not previewed/);
    expect(s.changes.openSets(s.conv.id)).toEqual([]);
    expect((await s.model()).objects["007"]!.props.Tag).toBe("Doors");
  });

  it("the bridge stops listing dry_run before Apply: the token is not sent and nothing changes", async () => {
    const s = await setup();
    const { changeSet } = JSON.parse((await s.server.call("set_properties", { ids: ["007"], values: { Tag: "x" } }, s.ctx)).text) as { changeSet: string };
    await s.server.call("drop_capability", {}, s.direct);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/does not offer "dry_run"\. Nothing was run\. Nothing was changed in the model/);
    await expect(s.changes.repreview(changeSet)).rejects.toThrow(/does not offer "dry_run".*not renewed/);
    expect(s.writes()).toHaveLength(1);
    expect(s.changes.get(changeSet).state).toBe("open");
    expect(s.server.previewable()).toBe(false);
    expect(s.server.listTools().find((t) => t.name === "set_properties")!.staged).toBeUndefined();
  });

  it("Apply when the bridge is no longer connected: refused, nothing sent", async () => {
    const s = await setup();
    const { changeSet } = JSON.parse((await s.server.call("set_properties", { ids: ["007"], values: { Tag: "x" } }, s.ctx)).text) as { changeSet: string };
    // The same set, seen by a store that has no such bridge (disconnected in Connections).
    const store = new Store(openDatabase(":memory:"));
    const conv = store.createConversation("C", null);
    const lonely = new ChangeSets({ dir: null, bus: new EventBus(store), rootFor: () => null, mcp: () => undefined });
    const set = s.changes.get(changeSet);
    const copy = lonely.stagePreview(conv.id, set.document!, set.preview!, [], AGENT, undefined, "sketchup");
    await expect(lonely.apply(copy.id)).rejects.toThrow(/SketchUp is not connected.*Nothing was changed/);
    // The bridge stopped: nothing is sent either.
    await s.server.stop();
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/is not running.*Nothing was changed in the model/);
    expect(s.changes.get(changeSet).state).toBe("open");
  });
});

describe("hosts that do not advertise dry_run", () => {
  it("a bridge without the capability: nothing is staged and dry_run / preview_token are never sent", async () => {
    const s = await setup({ env: { FAKE_CAPS: "" } });
    expect(s.server.previewable()).toBe(false);
    const t = s.server.listTools().find((x) => x.name === "set_properties")!;
    expect(t.staged).toBeUndefined();
    expect(Object.keys((t.inputSchema as { properties: object }).properties)).toEqual(["ids", "values"]);

    // A staged call (a tool list seen earlier): nothing is sent, the runner asks and runs directly.
    const out = await s.server.call("set_properties", { ids: ["007"], values: { Tag: "x" } }, s.ctx);
    expect(out).toMatchObject({ isError: false, previewUnavailable: true });
    expect(out.text).toMatch(/does not offer "dry_run"\. Nothing was run\. The change was not previewed/);
    expect(s.writes()).toEqual([]);

    // The direct write (the current approval path): the agent's dry_run is dropped, so an old host part never sees it.
    const direct = await s.server.call("set_properties", { ids: ["007"], values: { Tag: "x" }, dry_run: true, preview_token: "pv1:x" }, s.direct);
    expect(direct.isError).toBe(false);
    expect(s.writes()).toEqual([{ name: "set_properties", arguments: { ids: ["007"], values: { Tag: "x" } } }]);
    expect((await s.model()).objects["007"]!.props.Tag).toBe("x");
    expect(s.changes.list(s.conv.id)).toEqual([]);
  });

  it("a bridge without a status tool has no capability", async () => {
    const s = await setup({ id: "t3lab-tekla", env: { FAKE_STATUS_TOOL: "none" } });
    expect(s.server.previewable()).toBe(false);
    const out = await s.server.call("set_properties", { ids: ["007"], values: { Tag: "x" } }, s.ctx);
    expect(out.previewUnavailable).toBe(true);
    expect(out.text).toMatch(/its status could not be read/);
    expect(s.writes()).toEqual([]);
  });

  it("a server outside the T3Lab host bridges is never staged, even with preview_token and dry_run", async () => {
    const s = await setup({ id: "other-bim" });
    expect(s.server.previewable()).toBe(false);
    const t = s.server.listTools().find((x) => x.name === "set_properties")!;
    expect(t.staged).toBeUndefined();
    // Its schema is its own: the Harness does not touch it or the arguments.
    expect(Object.keys((t.inputSchema as { properties: object }).properties)).toEqual(["ids", "values", "dry_run", "preview_token"]);
    const out = await s.server.call("set_properties", { ids: ["007"], values: { Tag: "x" } }, s.ctx);
    expect(out.previewUnavailable).toBeUndefined();
    expect(s.writes()).toEqual([{ name: "set_properties", arguments: { ids: ["007"], values: { Tag: "x" } } }]);
    expect(s.changes.list(s.conv.id)).toEqual([]);
  });
});

describe("audit rows for host change sets (K05, K.4.5)", () => {
  const AUDIT_TYPES = ["tool.call", "changeset.previewed", "changeset.refused", "changeset.applied", "changeset.discarded"] as const;
  type S = Awaited<ReturnType<typeof setup>>;
  /** A staged call as the runner records it: the tool.call event, then the preview staged with its call id. */
  async function stagedCall(s: S, callId: string, name: string, args: Record<string, unknown>) {
    s.bus.publish({ conversationId: s.conv.id, runId: "run_1", type: "tool.call", from: AGENT, payload: { callId, toolId: `${s.server.id}__${name}`, server: s.server.id, name, args, risk: "write", staged: true } });
    const ctx: CallContext = { ...s.ctx, hostPreview: { stage: (doc, p, rows, target) => s.changes.stagePreview(s.conv.id, doc, p, rows, AGENT, "run_1", target, callId) } };
    return JSON.parse((await s.server.call(name, args, ctx)).text) as { changeSet: string };
  }
  const audit = (s: S) => buildAuditLog(s.store.events(s.conv.id, 0, AUDIT_TYPES));

  it("staged, refused as stale (model_changed), refused again without asking the host, applied: one row each, no token, no folder", async () => {
    const s = await setup({ id: "t3lab-archicad", env: { FAKE_DOC: "D:\\Projects\\Client X\\Hall.pln" } });
    const { changeSet } = await stagedCall(s, "call_1", "set_properties", { ids: ["007"], values: { Tag: "Fire doors" } });
    const tokens = [s.changes.get(changeSet).preview!.token!];
    await s.server.call("user_edit", {}, s.direct);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/stale_preview/);
    expect(s.changes.get(changeSet).preview).toMatchObject({ stale: true, staleReason: "model_changed" });
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/out of date/);
    const again = await s.changes.repreview(changeSet);
    expect(again.preview!.staleReason).toBeUndefined();
    tokens.push(again.preview!.token!);
    await s.changes.apply(changeSet);

    const rows = audit(s);
    expect(rows.map((r) => [r.action, r.tool, r.target, r.result, r.detail])).toEqual([
      ["tool_call", "set_properties", "Hall.pln", "ok", "staged in a change set; archicad preview, 1 object, executed"],
      ["changeset_refused", "set_properties", "Hall.pln", "error", "stale_preview: model_changed, archicad change set"],
      ["changeset_refused", "set_properties", "Hall.pln", "error", "stale_preview: model_changed, archicad change set, not sent"],
      ["changeset_applied", "set_properties", "Hall.pln", "ok", "archicad change set, 1 object, tool set_properties, executed, verify verified, undo 'T3Lab: set_properties'"],
    ]);
    // Preview again gives no row; the new events and the rows carry no token and no folder.
    expect(JSON.stringify(s.store.events(s.conv.id, 0, ["changeset.previewed", "changeset.refused"]))).not.toContain("pv1:");
    for (const t of tokens) expect(JSON.stringify(rows)).not.toContain(t);
    expect(JSON.stringify(rows)).not.toContain("Client X");
  });

  it("a partial read-back makes the apply row an error", async () => {
    const s = await setup({ id: "t3lab-tekla", env: { FAKE_PARTIAL: "1", FAKE_FIDELITY: "computed" } });
    const { changeSet } = await stagedCall(s, "call_2", "set_properties", { ids: ["A1F3", "007"], values: { Tag: "Level 2" } });
    await s.changes.apply(changeSet);
    const row = audit(s).find((r) => r.action === "changeset_applied")!;
    expect(row).toMatchObject({ result: "error", detail: "tekla change set, 2 objects, tool set_properties, computed, verify partial, 1 failed, undo 'T3Lab: set_properties'" });
  });

  it("can_apply false: a refused row, and the host is not called", async () => {
    const s = await setup();
    const { changeSet } = await stagedCall(s, "call_3", "set_properties", { ids: ["007"], values: { Locked: "x" } });
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/cannot be applied/);
    expect(audit(s).map((r) => [r.action, r.detail])).toEqual([
      ["tool_call", "staged in a change set; sketchup preview, 0 objects, executed, can_apply false"],
      ["changeset_refused", "can_apply false, sketchup change set, not sent"],
    ]);
    expect(s.writes().filter((c) => c.arguments.preview_token !== undefined)).toEqual([]);
  });
});
