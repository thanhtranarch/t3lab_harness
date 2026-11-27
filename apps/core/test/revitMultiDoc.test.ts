import type { ChatRequest, ProviderAdapter, RevitChangeItem, StreamEvent } from "@t3lab/protocol";
import { changeSetKey } from "@t3lab/protocol";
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
import { fakeRevitApp, until, type FakeDoc } from "./fakeRevit.js";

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
const resultOf = (req: ChatRequest) => (req.messages.at(-1)!.parts[0] as { content: { text: string }[] }).content[0]!.text;

const walls = (mark: string) => ({
  1001: { category: "Walls", name: "Basic Wall", params: { Comments: { value: null }, Mark: { value: mark } } },
  1002: { category: "Walls", name: "Basic Wall", params: { Comments: { value: "old" }, Mark: { value: `${mark}b` } } },
});
const DOCS = (): FakeDoc[] => [
  { title: "A", path: "C:\\P\\A.rvt", active: true, elements: walls("A1") },
  { title: "B", path: "C:\\P\\B.rvt", elements: walls("B1") },
  { title: "Site", path: "C:\\P\\Site.rvt", linked: true, elements: walls("S1") },
  { title: "Old issue", path: "C:\\P\\Old issue.rvt", readOnly: true, elements: walls("R1") },
  { title: "Door-Single", path: "C:\\P\\Door-Single.rfa", family: true, elements: walls("F1") },
];

let bridge: HostBridge;
afterEach(() => bridge?.stop());

async function setup(calls: { name: string; args: unknown }[]) {
  bridge = new HostBridge(join(mkdtempSync(join(tmpdir(), "t3-md-")), "b.sock"), { timeoutMs: 2000 });
  await bridge.start();
  const revit = await fakeRevitApp(bridge.path, { docs: DOCS() });
  await until(() => bridge.sessions().length === 1);
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  const { adapter, seen } = scripted(calls);
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, adapter);
  const tools = new ToolHost();
  const server = new RevitServer(bridge);
  tools.add(server);
  const conv = store.createConversation("C", store.createProject("P", "").id);
  const changes = new ChangeSets({ dir: null, bus, rootFor: () => null, revit: bridge });
  const runner = new Runner(store, bus, reg, tools, new PermissionEngine(), { changes });
  const send = () => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" }).done;
  const doc = (title: string) => revit.docs.find((d) => d.title === title)!;
  return { revit, server, changes, conv, send, seen, doc };
}

const rows = (items: unknown[]) => items as RevitChangeItem[];

describe("several Revit documents in one chat", () => {
  it("reports every open document per window, without linked models", async () => {
    const s = await setup([]);
    const out = await s.server.call("status", {}, { conversationId: "c", rootFolder: null });
    expect(out.text.split("\n")).toEqual([
      "session\trevit\tdocument\tactive\tworkshared\treadOnly\tpath",
      "revit-1\t2025\tA\tyes\t\t\tC:\\P\\A.rvt",
      "revit-1\t2025\tB\t\t\t\tC:\\P\\B.rvt",
      "revit-1\t2025\tOld issue\t\t\tyes\tC:\\P\\Old issue.rvt",
      "revit-1\t2025\tDoor-Single\t\t\tfamily\tC:\\P\\Door-Single.rfa",
    ]);
    // Reads go to a document that is not active when the tool names it.
    await s.server.call("document", { document: "B.rvt" }, { conversationId: "c", rootFolder: null });
    expect(s.revit.seen.at(-1)).toEqual({ method: "document.info", params: { document: "C:\\P\\B.rvt" } });
    // The user switches documents in Revit: the list follows.
    s.revit.activate("B");
    await until(() => bridge.sessions()[0]!.document?.title === "B");
    expect(bridge.sessions()[0]!.documents!.filter((d) => d.active).map((d) => d.title)).toEqual(["B"]);
  });

  it("keeps one change set per document, applies each as its own undo item, and selects only in the active one", async () => {
    const s = await setup([
      { name: "revit__set_parameters", args: { ids: [1001, 1002], parameter: "Comments", value: "Checked" } },
      { name: "revit__set_parameters", args: { ids: [1001], parameter: "Mark", value: "B9", document: "B.rvt" } },
      { name: "revit__rename", args: { items: [], document: "B" } },
      { name: "revit__set_parameters", args: { changes: [{ id: 1002, parameter: "Mark", value: "B8" }], document: "C:/P/B.rvt" } },
    ]);
    await s.send();
    const previews = s.revit.seen.filter((x) => x.method === "changes.preview");
    expect(previews.map((x) => x.params.document)).toEqual([undefined, "C:\\P\\B.rvt", "C:\\P\\B.rvt"]);
    expect(JSON.parse(resultOf(s.seen[2]!)).message).toMatch(/^Staged 1 change to 1 element in "B" \(Revit 2025\)/);

    const sets = s.changes.openSets(s.conv.id);
    expect(sets.map((x) => [x.document?.title, x.items.length]).sort()).toEqual([["A", 2], ["B", 2]]);
    expect(new Set(sets.map(changeSetKey)).size).toBe(2);
    const a = s.changes.open(s.conv.id, "revit", { title: "A", path: "C:\\P\\A.rvt" })!;
    const b = s.changes.open(s.conv.id, "revit", { title: "B", path: "c:/p/b.rvt" })!; // path case and slashes do not matter
    expect(s.doc("B").elements[1001]!.params.Mark!.value).toBe("B1"); // nothing applied yet

    // Apply B first: B is open but not active.
    const doneB = await s.changes.apply(b.id);
    const applies = () => s.revit.seen.filter((x) => x.method === "changes.apply");
    expect(applies()).toHaveLength(1);
    expect(applies()[0]!.params).toMatchObject({ label: "T3Lab: 2 changes", document: "C:\\P\\B.rvt" });
    expect(rows(doneB.items).map((i) => i.status)).toEqual(["applied", "applied"]);
    expect(doneB.note).toBe("Open B.rvt in Revit to see the selection.");
    expect(s.revit.methods()).not.toContain("selection.set");
    expect(s.doc("B").elements[1001]!.params.Mark!.value).toBe("B9");
    expect(s.doc("A").elements[1001]!.params.Comments!.value).toBeNull();
    // A is still open for review, untouched.
    expect(s.changes.get(a.id).state).toBe("open");
    await expect(s.changes.select(b.id)).rejects.toThrow("B is open in Revit but not active. Open B.rvt in Revit to see the selection.");

    // Then A, the active document: a second request, a second undo item, and the selection.
    const doneA = await s.changes.apply(a.id);
    expect(applies()).toHaveLength(2);
    expect(applies()[1]!.params).toMatchObject({ label: "T3Lab: 2 changes", document: "C:\\P\\A.rvt" });
    expect(doneA.note).toBeUndefined();
    expect(s.revit.seen.at(-1)).toEqual({ method: "selection.set", params: { ids: [1001, 1002], zoom: true, document: "C:\\P\\A.rvt" } });
    expect(s.doc("A").elements[1002]!.params.Comments!.value).toBe("Checked");
    expect(s.changes.openSets(s.conv.id)).toEqual([]);
  });

  it("refuses linked, read-only and family documents before anything is staged", async () => {
    const s = await setup([
      { name: "revit__set_parameters", args: { ids: [1001], parameter: "Mark", value: "X", document: "Site" } },
      { name: "revit__set_parameters", args: { ids: [1001], parameter: "Mark", value: "X", document: "Old issue" } },
      { name: "revit__set_parameters", args: { ids: [1001], parameter: "Mark", value: "X", document: "Door-Single.rfa" } },
    ]);
    await s.send();
    expect(resultOf(s.seen[1]!)).toBe('No connected Revit window has "Site" open. Open documents: A (active) in revit-1, B in revit-1, Old issue in revit-1, Door-Single in revit-1. Open it in Revit, then try again. A linked model is not listed: open it on its own to work on it.');
    expect(resultOf(s.seen[2]!)).toBe('"Old issue" is read-only in Revit, so changes cannot be staged for it. Nothing was changed.');
    expect(resultOf(s.seen[3]!)).toBe('"Door-Single" is a family document. These tools change project documents only. Nothing was changed.');
    expect(s.revit.methods()).not.toContain("changes.preview");
    expect(s.changes.openSets(s.conv.id)).toEqual([]);
  });

  it("passes on the add-in's refusal of a linked model it is asked for directly", async () => {
    const s = await setup([]);
    // Something only the add-in knows (here: a document the add-in treats as linked).
    s.revit.docs.find((d) => d.title === "B")!.linked = true;
    const out = await s.server.call("set_parameters", { ids: [1001], parameter: "Mark", value: "X", document: "B" }, { conversationId: s.conv.id, rootFolder: null, revitStaging: { stage: () => [] } });
    expect(out).toEqual({ isError: true, text: '"B" is a linked model. Open it on its own in Revit to change it. Nothing was changed.' });
  });

  it("stops Apply when the document was closed, and changes nothing", async () => {
    const s = await setup([{ name: "revit__set_parameters", args: { ids: [1001], parameter: "Mark", value: "B9", document: "B" } }]);
    await s.send();
    const b = s.changes.openSets(s.conv.id)[0]!;
    s.revit.close("B");
    await until(() => !bridge.sessions()[0]!.documents!.some((d) => d.title === "B"));
    await expect(s.changes.apply(b.id)).rejects.toThrow('No connected Revit window has "B" open. Open it in Revit with the T3Lab add-in, then try again. Nothing was changed in the model.');
    expect(s.revit.methods()).not.toContain("changes.apply");
    expect(s.changes.get(b.id).state).toBe("open");
  });

  it("keeps unsaved documents of two windows apart", async () => {
    bridge = new HostBridge(join(mkdtempSync(join(tmpdir(), "t3-md-")), "b.sock"), { timeoutMs: 2000 });
    await bridge.start();
    await fakeRevitApp(bridge.path, { docs: [{ title: "Project1", active: true, elements: walls("U1") }] });
    await fakeRevitApp(bridge.path, { docs: [{ title: "Project1", active: true, elements: walls("U2") }] });
    await until(() => bridge.sessions().length === 2);
    const store = new Store(openDatabase(":memory:"));
    const changes = new ChangeSets({ dir: null, bus: new EventBus(store), rootFor: () => null, revit: bridge });
    const server = new RevitServer(bridge);
    const conv = store.createConversation("C", null).id;
    const ctx = { conversationId: conv, rootFolder: null, revitStaging: { stage: (d: Parameters<ChangeSets["stageRevit"]>[1], r: Parameters<ChangeSets["stageRevit"]>[2]) => changes.stageRevit(conv, d, r, { kind: "model", id: "m" }) } };
    const [s1, s2] = bridge.sessions();
    await server.call("set_parameters", { ids: [1001], parameter: "Mark", value: "X", target: s1!.id }, ctx);
    await server.call("set_parameters", { ids: [1001], parameter: "Mark", value: "Y", target: s2!.id }, ctx);
    const sets = changes.openSets(conv);
    expect(sets.map((x) => x.document?.session).sort()).toEqual([s1!.id, s2!.id].sort());
    expect(bridge.findDocument("Revit", sets[0]!.document!)?.session.id).toBe(sets[0]!.document!.session);
  });
});
