import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor, CheckDef, RevitChangeItem } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { ChecksStore } from "../src/checks/checks.js";
import { openDatabase } from "../src/db/database.js";
import { HostAddinError, HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import type { CallContext } from "../src/tools/types.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin, type FakeModel } from "./fakeHostAddin.js";

/**
 * Review before apply with the external Revit add-in (docs/architecture.md 5.8, 6.7; PROTOCOL.md
 * section 11 of thanhtranarch/t3lab_mcp-revit): dry run → change set → Apply with the preview token.
 */

const AGENT: Actor = { kind: "model", id: "claude", label: "Claude" };
const TOKEN = "a".repeat(64);

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

async function setup(o: { model?: FakeModel; capabilities?: string[]; checks?: CheckDef[] } = {}) {
  const ports = await freePorts(1);
  const model = o.model ?? fakeModel();
  const addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.2.0", token: TOKEN, ...(o.capabilities ? { capabilities: o.capabilities } : {}) });
  open.push(addin);
  const dir = mkdtempSync(join(tmpdir(), "t3-pv-"));
  writeFileSync(join(dir, "auth_token"), TOKEN);
  const client = () => new HostClient("revit", { ports, tokenFile: join(dir, "auth_token") });
  const server = new HostToolServer(client());
  await server.refresh();
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const project = store.createProject("P", "", dir);
  const conv = store.createConversation("C", project.id);
  const checks = new ChecksStore(null);
  if (o.checks) checks.set(project.id, o.checks);
  const changes = new ChangeSets({
    dir: null, bus, rootFor: () => dir, revit: client(), checks, projectFor: () => project.id,
    projectConversations: () => store.listConversations(project.id).map((c) => c.id),
    conversationTitle: (id) => store.getConversation(id)?.title,
  });
  const ctxFor = (conversationId: string): CallContext => ({ conversationId, rootFolder: dir, actorLabel: "Claude", hostPreview: { stage: (doc, p, rows) => changes.stagePreview(conversationId, doc, p, rows, AGENT, "run_1") } });
  const ctx = ctxFor(conv.id);
  const toolCalls = () => addin.calls.filter((c) => c.method === "tools/call").map((c) => ({ name: c.params!.name as string, args: c.params!.arguments as Record<string, unknown> }));
  return { addin, model, server, changes, conv, ctx, ctxFor, store, project, toolCalls, port: addin.port };
}

const rowsOf = (items: unknown[]) => (items as RevitChangeItem[]).map((i) => [i.elementId, i.parameter, i.before, i.after, i.status]);

describe("Revit review before apply (dry_run capability)", () => {
  it("detects the capability in health and stages only the tools that list preview_token", async () => {
    const s = await setup();
    expect(s.server.running()).toEqual([expect.objectContaining({ version: "1.2.0", protocol: 1, capabilities: ["dry_run"], supported: true })]);
    const tools = Object.fromEntries(s.server.listTools().map((t) => [t.name, t]));
    expect(tools.set_parameter!.staged).toBe(true);
    expect(tools.delete_elements!.staged).toBe(true);
    expect(tools.send_code_to_revit!.staged).toBeUndefined();
    expect(tools.query_elements!.staged).toBeUndefined();
    // The Harness owns dry_run / preview_token: the model is not offered them.
    expect(Object.keys((tools.set_parameter!.inputSchema as { properties: object }).properties)).toEqual(["element_ids", "values", "revit_document", "instance"]);
    expect(tools.set_parameter!.description).toMatch(/previewed .* staged in a change set/);

    // An add-in without the capability: nothing is staged and the schema is as the add-in gives it.
    const old = await setup({ capabilities: [] });
    const oldTools = Object.fromEntries(old.server.listTools().map((t) => [t.name, t]));
    expect(oldTools.set_parameter!.staged).toBeUndefined();
    expect(Object.keys((oldTools.set_parameter!.inputSchema as { properties: object }).properties)).toContain("preview_token");
  });

  it("a staged call is a dry run: the model is unchanged and the change list is stored as rows", async () => {
    const s = await setup();
    // dry_run / preview_token from the agent are ignored: the review step owns them.
    const out = await s.server.call("set_parameter", { element_ids: [1001, 1002, 9], values: { Comments: "Checked" }, dry_run: false, preview_token: "pv1:nope" }, s.ctx);
    expect(out.isError).toBe(false);
    const answer = JSON.parse(out.text) as { message: string; changeSet: string; can_apply: boolean; staged: string; errors: unknown[] };
    expect(answer.message).toMatch(/Staged a preview of set_parameter in "A.rvt": 2 changes to 2 elements.*model is not changed yet.*Apply/);
    expect(answer.can_apply).toBe(true);
    expect(answer.staged.split("\n")[1]).toBe("1001\tWalls\tWall 1001\tComments\t\tChecked");
    expect(s.toolCalls()).toEqual([{ name: "set_parameter", args: { element_ids: [1001, 1002, 9], values: { Comments: "Checked" }, dry_run: true } }]);
    expect(s.model.elements.get(1001)!.params.Comments).toBeNull();
    expect(s.model.changes).toBe(0);

    const set = s.changes.get(answer.changeSet);
    expect(set).toMatchObject({ target: "revit", state: "open", document: { title: "A.rvt", session: String(s.port), version: "2026" } });
    expect(set.preview).toMatchObject({ tool: "set_parameter", args: { element_ids: [1001, 1002, 9], values: { Comments: "Checked" } }, port: s.port, canApply: true, changesTotal: 2, errors: [{ elementId: 9, field: "Comments", message: "no such element" }] });
    expect(set.preview!.token).toMatch(/^pv1:[0-9a-f]{64}$/);
    expect(rowsOf(set.items)).toEqual([[1001, "Comments", null, "Checked", "pending"], [1002, "Comments", "old", "Checked", "pending"]]);
    expect(set.items[0]).toMatchObject({ kind: "revit", mode: "staged", uniqueId: "u-1001", category: "Walls", elementName: "Wall 1001", from: AGENT });

    // Created / deleted elements stay rows.
    const del = JSON.parse((await s.server.call("delete_elements", { element_ids: [1002] }, s.ctx)).text) as { changeSet: string };
    expect(s.changes.get(del.changeSet).items[0]).toMatchObject({ elementId: 1002, parameter: "exists", change: "deleted", before: "true", after: "false" });
    // Each previewed call is its own set: both are open for the same document.
    expect(s.changes.openSets(s.conv.id).map((x) => x.id).sort()).toEqual([answer.changeSet, del.changeSet].sort());

    // A token applies the whole call: no leaving rows out, no Apply to a copy.
    expect(() => s.changes.exclude(set.id, set.items[0]!.id, true)).toThrow(/cannot be left out one by one/);
    await expect(s.changes.applyToCopy(set.id)).rejects.toThrow(/only be applied to the open model/);
  });

  it("Apply sends the same arguments with the preview token: one write, rows applied, project checks run", async () => {
    const s = await setup({
      checks: [
        { id: "warn", name: "Warnings", enabled: true, kind: "revit_warnings", maxNew: 0 },
        { id: "marks", name: "Marks", enabled: true, kind: "revit_parameters", categories: ["Walls"], parameters: ["Mark"], scope: "changed" },
      ],
    });
    const { changeSet } = JSON.parse((await s.server.call("set_parameter", { element_ids: [1001, 1002], values: { Mark: "X" } }, s.ctx)).text) as { changeSet: string };
    const staged = s.changes.get(changeSet);
    expect(staged.preview!.warnings).toEqual([{ message: "Elements have duplicate Mark values.", elementIds: [1001, 1002] }]);
    expect((staged.items[0] as RevitChangeItem).warnings).toEqual(["Elements have duplicate Mark values."]);

    const set = await s.changes.apply(changeSet);
    expect(set.state).toBe("applied");
    expect(rowsOf(set.items)).toEqual([[1001, "Mark", "W1", "X", "applied"], [1002, "Mark", "W2", "X", "applied"]]);
    expect(s.model.elements.get(1001)!.params.Mark).toBe("X");
    const writes = s.toolCalls().filter((c) => c.name === "set_parameter");
    expect(writes).toEqual([
      { name: "set_parameter", args: { element_ids: [1001, 1002], values: { Mark: "X" }, dry_run: true } },
      { name: "set_parameter", args: { element_ids: [1001, 1002], values: { Mark: "X" }, preview_token: staged.preview!.token } },
    ]);
    // Checks after Apply, read through the add-in's get_warnings and query_elements.
    const byId = Object.fromEntries(set.checks!.map((c) => [c.checkId, c]));
    expect(byId.warn).toMatchObject({ status: "failed", failed: 1 });
    expect(byId.warn!.message).toMatch(/1 new Revit warning \(3 → 4\)/);
    expect(byId.marks).toMatchObject({ status: "passed", checked: 2 });
    expect(s.toolCalls().map((c) => c.name)).toEqual(["set_parameter", "get_warnings", "set_parameter", "get_warnings", "query_elements"]);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/already applied/);
  });

  it("overlap (T26): two chats previewed changes to one shared element; Apply is refused, then allowed with acceptOverlap", async () => {
    const s = await setup();
    const other = s.store.createConversation("Structure", s.project.id);
    const a = JSON.parse((await s.server.call("set_parameter", { element_ids: [1001, 1002], values: { Mark: "A" } }, s.ctx)).text) as { changeSet: string };
    const b = JSON.parse((await s.server.call("set_parameter", { element_ids: [1002], values: { Comments: "B" } }, s.ctxFor(other.id))).text) as { changeSet: string };
    const found = s.changes.overlaps(a.changeSet);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "element", setIds: [a.changeSet, b.changeSet], conversations: [{ id: other.id, title: "Structure" }] });
    expect(found[0]!.key).toMatch(/^element:revit:.*#1002$/);
    expect(s.changes.overlaps(b.changeSet)[0]!.conversations).toEqual([{ id: s.conv.id, title: "C" }]);

    await expect(s.changes.apply(a.changeSet)).rejects.toMatchObject({ code: "changeset_overlap", message: expect.stringMatching(/also changes 1 element .*"Structure"/) });
    expect(s.toolCalls().filter((c) => c.args.preview_token !== undefined)).toEqual([]);
    expect(s.model.elements.get(1002)!.params.Mark).toBe("W2");

    const set = await s.changes.apply(a.changeSet, { acceptOverlap: true });
    expect(set.state).toBe("applied");
    expect(s.model.elements.get(1002)!.params.Mark).toBe("A");
    expect(s.changes.overlaps(b.changeSet)).toEqual([]);
  });

  it("stale_preview: nothing changes, Preview again replaces the rows and token, then Apply works", async () => {
    const s = await setup();
    const { changeSet } = JSON.parse((await s.server.call("set_parameter", { element_ids: [1002], values: { Comments: "Checked" } }, s.ctx)).text) as { changeSet: string };
    const first = s.changes.get(changeSet).preview!.token;
    // The person edits the model in Revit after the preview.
    await s.server.call("user_edit", {}, s.ctx);
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/changed since this preview.*stale_preview.*Nothing was changed.*Preview again/);
    expect(s.changes.get(changeSet)).toMatchObject({ state: "open", preview: { stale: true } });
    expect(s.model.elements.get(1002)!.params.Comments).toBe("edited in Revit");
    await expect(s.changes.apply(changeSet)).rejects.toThrow(/out of date.*Preview again/);

    const again = await s.changes.repreview(changeSet);
    expect(again.preview!.stale).toBeUndefined();
    expect(again.preview!.token).not.toBe(first);
    expect(rowsOf(again.items)).toEqual([[1002, "Comments", "edited in Revit", "Checked", "pending"]]);
    expect(s.model.elements.get(1002)!.params.Comments).toBe("edited in Revit");

    const set = await s.changes.apply(changeSet);
    expect(set.state).toBe("applied");
    expect(s.model.elements.get(1002)!.params.Comments).toBe("Checked");
  });

  it("can_apply false: the rows and reasons are kept, Apply is refused and nothing is sent", async () => {
    const s = await setup();
    const out = JSON.parse((await s.server.call("set_parameter", { element_ids: [1001], values: { Locked: "x" } }, s.ctx)).text) as { message: string; changeSet: string; can_apply: boolean };
    expect(out.can_apply).toBe(false);
    expect(out.message).toMatch(/cannot be applied as it is/);
    const set = s.changes.get(out.changeSet);
    expect(set.preview).toMatchObject({ canApply: false, token: null, errors: [{ elementId: null, field: "Locked", message: "The parameter Locked is read-only." }] });
    await expect(s.changes.apply(set.id)).rejects.toThrow(/cannot be applied.*Locked is read-only.*Nothing was changed/);
    expect(s.toolCalls().filter((c) => c.args.preview_token !== undefined || c.args.dry_run === undefined)).toEqual([]);
    expect((await s.changes.discard(set.id)).state).toBe("discarded");
  });

  it("falls back when the add-in cannot preview: dry_run_unsupported or no capability, nothing ran", async () => {
    const m = fakeModel();
    m.unsupported = ["set_parameter"];
    const s = await setup({ model: m });
    const out = await s.server.call("set_parameter", { element_ids: [1001], values: { Comments: "x" } }, s.ctx);
    expect(out).toMatchObject({ isError: false, previewUnavailable: true });
    expect(out.text).toMatch(/has no dry run.*not previewed/);
    expect(s.changes.openSets(s.conv.id)).toEqual([]);
    expect(s.model.elements.get(1001)!.params.Comments).toBeNull();

    // The tool list says "staged" (seen earlier), but the running add-in no longer lists dry_run.
    const old = await setup({ capabilities: [] });
    old.server.setTools(DRY_RUN_TOOLS);
    const o2 = await old.server.call("set_parameter", { element_ids: [1001], values: { Comments: "x" } }, old.ctx);
    expect(o2).toMatchObject({ isError: false, previewUnavailable: true });
    expect(o2.text).toMatch(/does not offer "dry_run"\. Nothing was run/);
    expect(old.toolCalls()).toEqual([]);
    const err = await new HostClient("revit", { ports: { min: old.port, max: old.port }, tokenFile: null }).callTool("set_parameter", {}, { capability: "dry_run" }).catch((e: unknown) => e);
    expect((err as HostAddinError).code).toBe("no_capability");
  });

  it("an add-in without dry_run keeps the direct write: no change set, one call", async () => {
    const s = await setup({ capabilities: [] });
    const { hostPreview: _hp, ...direct } = s.ctx;
    const out = await s.server.call("set_parameter", { element_ids: [1001], values: { Comments: "Now" } }, direct);
    expect(out.isError).toBe(false);
    expect(s.toolCalls()).toEqual([{ name: "set_parameter", args: { element_ids: [1001], values: { Comments: "Now" } } }]);
    expect(s.model.elements.get(1001)!.params.Comments).toBe("Now");
    expect(s.changes.list(s.conv.id)).toEqual([]);
  });
});
