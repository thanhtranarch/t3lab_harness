/**
 * The Revit add-in's delete guard in the Harness (Monday list question 7): a write that would also
 * delete elements it did not name comes back as delete_needs_consent (nothing ran); the runner shows a
 * card with what would go, in every mode, and only the user's Allow runs the same call again with
 * allow_delete. The agent never sees or sends allow_delete.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HOST_ADDINS,
  type BusEvent, type ChatRequest, type PermissionRequestedPayload, type PermissionResolvedPayload, type ProviderAdapter, type StreamEvent, type ToolResultPayload,
} from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import type { WireTool } from "../src/hosts/client.js";
import { deleteConsentOf, deleteSummaryText, withoutAllowDelete } from "../src/hosts/deleteGuard.js";
import { HostToolServer, type HostConnection } from "../src/hosts/tools.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const REFUSAL = {
  error_code: "delete_needs_consent",
  message: "move_elements would also delete 3 elements (2 Doors, 1 Windows) that the call did not name. It was rolled back: nothing was changed.",
  nothing_ran: true,
  rolled_back: true,
  deleted_total: 3,
  by_category: [{ category: "Doors", count: 2 }, { category: "Windows", count: 1 }],
  deleted: [
    { id: 1003, uniqueId: "u-1003", category: "Doors", name: "D1" },
    { id: 1004, uniqueId: "u-1004", category: "Doors", name: "D2" },
    { id: 1005, uniqueId: "u-1005", category: "Windows", name: "W1" },
  ],
};
const text = (v: unknown) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });

describe("delete guard: reading the refusal", () => {
  it("reads deleted_total and by_category; any other result is not a refusal", () => {
    const s = deleteConsentOf({ ...text(REFUSAL), isError: true })!;
    expect(s).toEqual({ total: 3, byCategory: [{ category: "Doors", count: 2 }, { category: "Windows", count: 1 }] });
    expect(deleteSummaryText(s)).toBe("3 elements (2 Doors, 1 Windows)");
    expect(deleteConsentOf(text(REFUSAL))).toBeUndefined();
    expect(deleteConsentOf({ ...text({ error_code: "stale_preview" }), isError: true })).toBeUndefined();
    expect(deleteConsentOf({ ...text("not json"), isError: true })).toBeUndefined();
  });

  it("a refusal without by_category still counts; a blank category reads as (no category)", () => {
    expect(deleteConsentOf({ ...text({ error_code: "delete_needs_consent", deleted: [{ id: 1 }, { id: 2 }] }), isError: true })).toEqual({ total: 2, byCategory: [] });
    const s = deleteConsentOf({ ...text({ error_code: "delete_needs_consent", deleted_total: 1, by_category: [{ category: "", count: 1 }, { category: "Walls", count: 0 }] }), isError: true })!;
    expect(s.byCategory).toEqual([{ category: "(no category)", count: 1 }]);
    expect(deleteSummaryText({ total: 1, byCategory: [] })).toBe("1 element");
  });

  it("allow_delete is dropped from arguments", () => {
    expect(withoutAllowDelete({ a: 1, allow_delete: true })).toEqual({ a: 1 });
    const same = { a: 1 };
    expect(withoutAllowDelete(same)).toBe(same);
  });
});

const MOVE: WireTool = {
  name: "move_elements",
  description: "Moves elements",
  inputSchema: { type: "object", properties: { element_ids: { type: "array" }, allow_delete: { type: "boolean", description: "Only after the user agreed to it" } } },
};

/** A Revit wire server with one write tool; the add-in refuses with delete_needs_consent unless allow_delete is sent. */
function revitServer() {
  const sent: Record<string, unknown>[] = [];
  const connection = {
    id: "revit",
    spec: HOST_ADDINS.revit,
    scan: async () => [],
    listTools: async () => [],
    callTool: async (_name: string, args: Record<string, unknown>) => {
      sent.push(args);
      return args.allow_delete === true ? text({ moved: 1 }) : { ...text(REFUSAL), isError: true };
    },
  } as unknown as HostConnection;
  const server = new HostToolServer(connection);
  server.setTools([MOVE]);
  return { server, sent };
}

describe("delete guard: the Revit tool server", () => {
  it("never offers allow_delete to the agent", () => {
    const t = revitServer().server.listTools().find((x) => x.name === "move_elements")!;
    expect(Object.keys((t.inputSchema as { properties: object }).properties)).not.toContain("allow_delete");
  });

  it("drops the agent's allow_delete, returns the refusal with what would go, and sends allow_delete only with ctx.allowDelete", async () => {
    const { server, sent } = revitServer();
    const out = await server.call("move_elements", { element_ids: [1], allow_delete: true }, { conversationId: "c", rootFolder: null });
    expect(sent[0]).toEqual({ element_ids: [1] });
    expect(out).toMatchObject({ isError: true, deleteConsent: { total: 3 } });
    expect(out.text).toContain("rolled back");
    const again = await server.call("move_elements", { element_ids: [1] }, { conversationId: "c", rootFolder: null, allowDelete: true });
    expect(sent[1]).toEqual({ element_ids: [1], allow_delete: true });
    expect(again).toMatchObject({ isError: false });
    expect(again.deleteConsent).toBeUndefined();
  });
});

/** A model that calls the tool once, then says done. */
function scripted(args: Record<string, unknown>): ProviderAdapter {
  let n = 0;
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(_req: ChatRequest) {
      if (n++) {
        yield { type: "text_delta", text: "done" };
        yield { type: "finish", reason: "stop" } as StreamEvent;
        return;
      }
      yield { type: "tool_call_start", id: "t1", name: "revit__move_elements" };
      yield { type: "tool_call_end", id: "t1", args };
      yield { type: "finish", reason: "tool_calls" };
    },
  };
}

function setup(o: { mode?: "ask" | "accept-edits" | "auto"; answer: (p: PermissionRequestedPayload) => "allow_once" | "deny"; args?: Record<string, unknown> }) {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const reg = new ProviderRegistry();
  reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, scripted(o.args ?? { element_ids: [1001] }));
  const tools = new ToolHost();
  const revit = revitServer();
  tools.add(revit.server);
  // Ask (the default here) is an IT policy cap; Accept edits and Auto are the chat's own mode.
  const mode = o.mode ?? "ask";
  const permissions = new PermissionEngine(mode === "ask" ? { policy: { maxMode: "ask" } } : {});
  const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-del-")));
  const conv = store.createConversation("C", project.id);
  if (mode !== "ask") permissions.setMode(mode, conv.id);
  const runner = new Runner(store, bus, reg, tools, permissions, {});
  const asked: PermissionRequestedPayload[] = [];
  bus.subscribe(conv.id, (e) => {
    if (e.type !== "permission.requested") return;
    const p = e.payload as PermissionRequestedPayload;
    asked.push(p);
    permissions.respond(p.requestId, o.answer(p));
  });
  const send = () => runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" });
  const events = <P>(type: string) => store.events(conv.id).filter((e) => e.type === type) as BusEvent<P>[];
  return { send, asked, events, sent: revit.sent };
}

describe("delete guard: the runner's card", () => {
  it("Auto still asks for the deletes; Allow runs the same call again with allow_delete, and the answer is recorded", async () => {
    const s = setup({ mode: "auto", answer: () => "allow_once" });
    await s.send().done;
    // The write itself ran through Auto; only the deletes asked.
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]).toMatchObject({ toolId: "revit__move_elements", alwaysAsk: true, deletes: { total: 3, byCategory: [{ category: "Doors", count: 2 }, { category: "Windows", count: 1 }] } });
    expect(s.asked[0]!.reason).toContain("3 elements (2 Doors, 1 Windows)");
    expect(s.sent).toEqual([{ element_ids: [1001] }, { element_ids: [1001], allow_delete: true }]);
    const r = s.events<ToolResultPayload>("tool.result").map((e) => e.payload);
    expect(r.at(-1)).toMatchObject({ isError: false });
    expect(JSON.stringify(r.at(-1))).toContain("The user allowed deleting 3 elements");
    // The audit trail: the question and the answer are stored events.
    expect(s.events<PermissionResolvedPayload>("permission.resolved").map((e) => e.payload.decision)).toEqual(["allow_once"]);
  }, 30_000);

  it("Accept edits: the document write is an edit and runs; the deletes it did not name still ask", async () => {
    const s = setup({ mode: "accept-edits", answer: () => "allow_once" });
    await s.send().done;
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]).toMatchObject({ toolId: "revit__move_elements", alwaysAsk: true, deletes: { total: 3 } });
    expect(s.sent).toEqual([{ element_ids: [1001] }, { element_ids: [1001], allow_delete: true }]);
  }, 30_000);

  it("Deny keeps the elements: nothing is sent again and the agent is told not to retry", async () => {
    const s = setup({ mode: "auto", answer: () => "deny" });
    await s.send().done;
    expect(s.asked).toHaveLength(1);
    expect(s.sent).toEqual([{ element_ids: [1001] }]);
    // An error result is stored as tool.error.
    const last = s.events<ToolResultPayload>("tool.error").map((e) => e.payload).at(-1)!;
    expect(last).toMatchObject({ isError: true });
    expect(JSON.stringify(last)).toContain("did not allow deleting 3 elements");
  }, 30_000);

  it("Ask: the write asks first, then the deletes ask again with their own card", async () => {
    const s = setup({ answer: () => "allow_once" });
    await s.send().done;
    expect(s.asked).toHaveLength(2);
    expect(s.asked[0]!.deletes).toBeUndefined();
    expect(s.asked[1]).toMatchObject({ alwaysAsk: true, deletes: { total: 3 } });
    expect(s.sent).toHaveLength(2);
  }, 30_000);

  it("allow_delete from the agent never reaches the add-in", async () => {
    const s = setup({ mode: "auto", answer: () => "deny", args: { element_ids: [1001], allow_delete: true } });
    await s.send().done;
    expect(s.sent).toEqual([{ element_ids: [1001] }]);
    expect(s.asked).toHaveLength(1);
  }, 30_000);
});
