import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor, RevitChangeItem, ToolResultPayload } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { modelChangesText } from "../src/hosts/modelChanges.js";
import { HostToolServer } from "../src/hosts/tools.js";
import type { CallContext } from "../src/tools/types.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin, type FakeAddinOptions, type FakeModel } from "./fakeHostAddin.js";

/**
 * After every write (Monday list question 8–9; t3lab_mcp hosts/revit/docs/review-before-apply.md, "After every
 * write"): a direct write's model_changes becomes the "Model changes" card and a text the agent reads,
 * and an Apply that timed out is read back by uniqueId to find what landed.
 */

const AGENT: Actor = { kind: "model", id: "claude", label: "Claude" };
const TOKEN = "b".repeat(64);
const VERIFY_CAPS = ["dry_run", "write_verify"];

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

async function setup(o: { model?: FakeModel; addin?: FakeAddinOptions } = {}) {
  const ports = await freePorts(1);
  const model = o.model ?? fakeModel();
  model.writeVerify ??= true;
  const addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model, version: "1.0.0", token: TOKEN, capabilities: VERIFY_CAPS, ...o.addin });
  open.push(addin);
  const dir = mkdtempSync(join(tmpdir(), "t3-mc-"));
  writeFileSync(join(dir, "auth_token"), TOKEN);
  // Apply's client gives up quickly, as a Revit that does not answer within the time limit.
  const client = (callTimeoutMs?: number) => new HostClient("revit", { ports, tokenFile: join(dir, "auth_token"), ...(callTimeoutMs ? { callTimeoutMs } : {}) });
  const server = new HostToolServer(client());
  await server.refresh();
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const project = store.createProject("P", "", dir);
  const conv = store.createConversation("C", project.id);
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => dir, revit: client(400), retryScale: 1 });
  const direct: CallContext = { conversationId: conv.id, rootFolder: dir, actorLabel: "Claude" };
  const staged: CallContext = { ...direct, hostPreview: { stage: (doc, p, rows) => changes.stagePreview(conv.id, doc, p, rows, AGENT, "run_1") } };
  const toolCalls = () => addin.calls.filter((c) => c.method === "tools/call").map((c) => ({ name: c.params!.name as string, args: c.params!.arguments as Record<string, unknown> }));
  const stage = async (name: string, args: Record<string, unknown>) => (JSON.parse((await server.call(name, args, staged)).text) as { changeSet: string }).changeSet;
  return { model, server, changes, direct, stage, toolCalls };
}

const status = (items: unknown[]) => (items as RevitChangeItem[]).map((i) => [i.elementId, i.parameter, i.status]);

describe("a direct write's model changes", () => {
  it("gives the counts and the read-back to the card and to the agent", async () => {
    const s = await setup();
    const out = await s.server.call("set_parameter", { element_ids: [1001, 1002], values: { Mark: "X" } }, s.direct);
    expect(out.isError).toBe(false);
    expect(out.modelChanges).toEqual({ created: 0, modified: 2, deleted: 0, deletedOther: 0, changesTotal: 2, verify: { checked: 2, matched: 2, mismatched: [], outcome: "verified" } });
    expect(out.text).toContain("Model changes in Revit: 0 created, 2 modified, 0 deleted.");
    expect(out.text).toContain("Read back after the write: all 2 values match. You can tell the user it is done.");
  });

  it("partial: lists what did not land and tells the agent not to say it is done", async () => {
    const model = fakeModel();
    model.revert = ["1002:Mark"];
    const s = await setup({ model });
    const out = await s.server.call("set_parameter", { element_ids: [1001, 1002], values: { Mark: "X" } }, s.direct);
    expect(out.modelChanges!.verify).toMatchObject({ checked: 2, matched: 1, outcome: "partial", mismatched: [{ id: "1002", field: "Mark", expected: "X", actual: "W2" }] });
    expect(out.text).toContain("Read back after the write: 1 of 2 values did not land:\n- element 1002, Mark: expected X, found W2");
    expect(out.text).toContain("Do not say it is done.");
    expect(out.text).not.toContain("You can tell the user it is done");
  });

  it("an add-in without write_verify: no card, no text", async () => {
    const model = fakeModel();
    model.writeVerify = false;
    const s = await setup({ model, addin: { capabilities: ["dry_run"] } });
    const out = await s.server.call("set_parameter", { element_ids: [1001], values: { Mark: "X" } }, s.direct);
    expect(out.isError).toBe(false);
    expect(out.modelChanges).toBeUndefined();
    expect(out.text).not.toContain("Model changes");
  });

  it("text for deletes Revit made, many mismatches and not_checked", () => {
    const mismatched = Array.from({ length: 12 }, (_, i) => ({ id: String(i), field: "Mark", expected: "X", actual: null }));
    const t = modelChangesText({ created: 1, modified: 0, deleted: 2, deletedOther: 3, changesTotal: 6, verify: { checked: 12, matched: 0, mismatched, outcome: "partial" } }, "Revit");
    expect(t).toContain("Model changes in Revit: 1 created, 0 modified, 2 deleted.");
    expect(t).toContain("Revit also deleted 3 elements the call did not name");
    expect(t).toContain("- element 0, Mark: expected X, found nothing");
    expect(t).toContain("- and 2 more");
    const n = modelChangesText({ created: 0, modified: 1, deleted: 0, deletedOther: 0, changesTotal: 1, verify: { checked: 0, matched: 0, mismatched: [], outcome: "not_checked" } }, "Revit");
    expect(n).toContain("Revit did not read this write back (not_checked). Do not call it verified");
  });

  it("the payload type carries it", () => {
    const p: Pick<ToolResultPayload, "modelChanges"> = { modelChanges: { created: 0, modified: 1, deleted: 0, deletedOther: 0, changesTotal: 1, verify: { checked: 1, matched: 1, mismatched: [], outcome: "verified" } } };
    expect(p.modelChanges!.verify.outcome).toBe("verified");
  });
});

describe("Apply that timed out: read back by uniqueId", () => {
  it("Revit ran it: rows that landed are applied, the set is applied with a note", async () => {
    const s = await setup({ addin: { applyUnanswered: "commit" } });
    const id = await s.stage("set_parameter", { element_ids: [1001, 1002], values: { Mark: "X" } });
    const set = await s.changes.apply(id);
    expect(set.state).toBe("applied");
    expect(status(set.items)).toEqual([[1001, "Mark", "applied"], [1002, "Mark", "applied"]]);
    expect(set.preview!.verify).toEqual({ checked: 2, matched: 2, mismatched: [], outcome: "verified" });
    expect(set.note).toMatch(/Apply timed out, but reading the model back shows every checked change landed \(2 values\)/);
    const rb = s.toolCalls().find((c) => c.name === "read_back")!;
    expect(rb.args.items).toEqual([{ unique_id: "u-1001", element_id: 1001, field: "Mark" }, { unique_id: "u-1002", element_id: 1002, field: "Mark" }]);
  });

  it("Revit ran it but a value did not land: that row is Failed", async () => {
    const model = fakeModel();
    model.revert = ["1002:Mark"];
    const s = await setup({ model, addin: { applyUnanswered: "commit" } });
    const id = await s.stage("set_parameter", { element_ids: [1001, 1002], values: { Mark: "X" } });
    const set = await s.changes.apply(id);
    expect(set.state).toBe("applied");
    expect(status(set.items)).toEqual([[1001, "Mark", "applied"], [1002, "Mark", "failed"]]);
    expect((set.items[1] as RevitChangeItem).message).toBe("Read back after Apply timed out: expected X, found W2.");
    expect(set.preview!.verify).toMatchObject({ checked: 2, matched: 1, outcome: "partial" });
    expect(set.note).toMatch(/found 1 of 2 values landed\. The 1 that did not are marked Failed/);
  });

  it("deleted elements read back as gone", async () => {
    const s = await setup({ addin: { applyUnanswered: "commit" } });
    const id = await s.stage("delete_elements", { element_ids: [1002] });
    const set = await s.changes.apply(id);
    expect(status(set.items)).toEqual([[1002, "exists", "applied"]]);
    expect(s.model.elements.has(1002)).toBe(false);
  });

  it("Revit did not run it: nothing landed, the set stays open, Preview again", async () => {
    const s = await setup({ addin: { applyUnanswered: "drop" } });
    const id = await s.stage("set_parameter", { element_ids: [1001, 1002], values: { Mark: "X" } });
    await expect(s.changes.apply(id)).rejects.toThrow(/none of the 2 checked values changed, so Revit did not apply it\. Press Preview again/);
    expect(s.changes.get(id).state).toBe("open");
    expect(status(s.changes.get(id).items)).toEqual([[1001, "Mark", "pending"], [1002, "Mark", "pending"]]);
  });

  it("an add-in without write_verify: the old message, check the model", async () => {
    const s = await setup({ addin: { applyUnanswered: "commit", capabilities: ["dry_run"] } });
    const id = await s.stage("set_parameter", { element_ids: [1001], values: { Mark: "X" } });
    await expect(s.changes.apply(id)).rejects.toThrow(/Check the model in Revit before you apply again\. \(Reading the changes back did not work either: .*write_verify/);
    expect(s.toolCalls().some((c) => c.name === "read_back")).toBe(false);
  });
});
