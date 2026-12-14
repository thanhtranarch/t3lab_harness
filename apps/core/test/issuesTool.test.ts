import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BusEvent, ChatRequest, Issue, PermissionRequestedPayload, ProviderAdapter, ServerMessage, StreamEvent } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { IssueStore } from "../src/issues/store.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { IssuesToolServer, findingKey } from "../src/tools/issues.js";

const ctx = { conversationId: "conv1", rootFolder: null, actorLabel: "Claude Sonnet", runId: "run1" };
const tool = (store = new IssueStore(null)) => ({ store, server: new IssuesToolServer(store, (c) => (c === "conv1" ? "p1" : null)) });
const finding = (n: number, extra: Record<string, unknown> = {}) => ({ title: `Door ${n} too narrow`, description: "Clear width under 900 mm.", elements: [{ element_id: 1000 + n }], ...extra });

describe("issues tool server", () => {
  it("lists two tools: list (read) and add (write)", () => {
    const { server } = tool();
    expect(server.listTools().map((t) => [t.name, t.risk])).toEqual([["list", "read"], ["add", "write"]]);
    const add = server.listTools().find((t) => t.name === "add")!;
    expect((add.inputSchema as { properties: { issues: { maxItems: number } } }).properties.issues.maxItems).toBe(50);
  });

  it("add mirrors an outside issue (Revizto): its system is the source, and the same outside id is filed once", async () => {
    const { store, server } = tool();
    const ext = { system: "revizto", id: "4711", url: "https://eu.revizto.com/issue/4711" };
    const out = await server.call("add", { issues: [finding(1, { title: "Duct crosses beam B-12", external: ext })] }, ctx);
    expect(out.isError, out.text).toBe(false);
    expect(store.list("p1")[0]!.source).toEqual({ kind: "revizto", externalId: "4711", url: "https://eu.revizto.com/issue/4711", conversationId: "conv1", runId: "run1" });
    // Another title, the same Revizto id: skipped.
    const again = await server.call("add", { issues: [finding(2, { title: "Duct vs beam B-12 (group)", external: { system: "revizto", id: "4711" } })] }, ctx);
    expect(again.text).toMatch(/Skipped 1 already filed/);
    expect(store.list("p1")).toHaveLength(1);
    // A source kind the app owns, an http link or a bad name: nothing is filed.
    for (const bad of [{ system: "clash", id: "1" }, { system: "Revizto", id: "1" }, { system: "revizto", id: "1", url: "http://x.test/1" }]) {
      const r = await server.call("add", { issues: [finding(3, { external: bad })] }, ctx);
      expect(r.isError, JSON.stringify(bad)).toBe(true);
    }
    expect(store.list("p1")).toHaveLength(1);
  });

  it("add files issues with the agent as author and the chat and run as source", async () => {
    const { store, server } = tool();
    const out = await server.call("add", {
      issues: [
        finding(1, { priority: "high", labels: ["doors", "doors", "accessibility"], discipline: "arc" }),
        { title: "Wall without fire rating", elements: [{ guid: "2O2Fr$t4X7Zf8NOew3FLOH", file: "ARC.ifc", name: "Basic Wall" }] },
      ],
    }, ctx);
    expect(out.isError, out.text).toBe(false);
    expect(out.text).toMatch(/^Filed 2 issue\(s\):/);
    const [a, b] = store.list("p1");
    expect(a).toMatchObject({
      projectId: "p1", title: "Door 1 too narrow", description: "Clear width under 900 mm.", status: "open", priority: "high",
      labels: ["doors", "accessibility"], discipline: "arc", elements: [{ elementId: 1001 }],
      createdBy: "Claude Sonnet", source: { kind: "agent", conversationId: "conv1", runId: "run1" },
    });
    expect(b).toMatchObject({ priority: "normal", labels: [], description: "", elements: [{ guid: "2O2Fr$t4X7Zf8NOew3FLOH", file: "ARC.ifc", name: "Basic Wall" }] });
    expect(b!.discipline).toBeUndefined();
  });

  it("skips the same finding (same title and elements), already filed or twice in one call", async () => {
    const { store, server } = tool();
    await server.call("add", { issues: [finding(1)] }, ctx);
    const out = await server.call("add", {
      issues: [
        finding(1, { title: "  door 1 TOO   narrow " }), // the same, case and spaces aside
        finding(2),
        finding(2), // twice in this call
        finding(1, { elements: [{ element_id: 9999 }] }), // same title, other element: a new finding
      ],
    }, ctx);
    expect(out.isError).toBe(false);
    expect(out.text).toMatch(/Filed 2 issue\(s\)/);
    expect(out.text).toMatch(/Skipped 2 already filed/);
    expect(store.list("p1").map((i) => [i.title, i.elements.map((e) => e.elementId)])).toEqual([
      ["Door 1 too narrow", [1001]], ["Door 2 too narrow", [1002]], ["Door 1 too narrow", [9999]],
    ]);
    // Element order does not matter.
    expect(findingKey("A", [{ elementId: 2 }, { elementId: 1 }])).toBe(findingKey("a", [{ elementId: 1 }, { elementId: 2 }]));
    const again = await server.call("add", { issues: [finding(2)] }, ctx);
    expect(again.text).toMatch(/^No new issue was filed\./);
  });

  it("refuses 51 issues and bad input without filing anything", async () => {
    const { store, server } = tool();
    const many = await server.call("add", { issues: Array.from({ length: 51 }, (_, i) => finding(i)) }, ctx);
    expect(many).toMatchObject({ isError: true, text: expect.stringMatching(/51 issues in one call; at most 50\. Nothing was filed/) });
    expect((await server.call("add", { issues: Array.from({ length: 50 }, (_, i) => finding(i)) }, ctx)).isError).toBe(false);
    expect(store.list("p1")).toHaveLength(50);
    for (const bad of [
      { issues: [] },
      { issues: [{ title: "" }] },
      { issues: [{ title: "x", elements: [{ name: "no id" }] }] },
      { issues: [{ title: "x", discipline: "Arch Team" }] },
      { issues: [{ title: "x", priority: "urgent" }] },
      { issues: [finding(100), { title: "x", status: "closed" }] },
    ]) {
      const r = await server.call("add", bad, ctx);
      expect(r.isError, JSON.stringify(bad)).toBe(true);
      expect(r.text).toMatch(/^Nothing was filed/);
    }
    expect(store.list("p1")).toHaveLength(50);
    expect((await server.call("add", { issues: [finding(1)] }, { ...ctx, conversationId: "other" })).text).toMatch(/no project/);
  });

  it("list filters by status and discipline", async () => {
    const { store, server } = tool();
    expect((await server.call("list", {}, ctx)).text).toBe("This project has no issues yet.");
    await server.call("add", { issues: [finding(1, { discipline: "arc" }), finding(2, { discipline: "mep" }), finding(3, { discipline: "arc" })] }, ctx);
    const [first] = store.list("p1");
    store.update("p1", first!.id, { status: "resolved", assignee: "Lan | MEP", dueDate: "2026-12-20" });
    const all = await server.call("list", {}, ctx);
    expect(all.text).toMatch(/^3 of 3 issue\(s\) match\./);
    expect(all.text).toContain(`| ${first!.id} | Door 1 too narrow | resolved | normal | arc | Lan / MEP | 2026-12-20 | 1001 |`);
    expect((await server.call("list", { discipline: "arc" }, ctx)).text).toMatch(/^2 of 3/);
    expect((await server.call("list", { discipline: "arc", status: "open" }, ctx)).text).toMatch(/^1 of 3/);
    expect((await server.call("list", { limit: 1 }, ctx)).text).toMatch(/^3 of 3 issue\(s\) match, first 1 shown\./);
    expect((await server.call("list", { status: "done" }, ctx)).isError).toBe(true);
  });
});

/** A provider that plays a script: each chat() call takes the next turn. */
function scripted(turns: ((req: ChatRequest) => StreamEvent[])[]) {
  let n = 0;
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(req) {
      const turn = turns[n++];
      yield* turn ? turn(req) : [{ type: "text_delta", text: "done" } as StreamEvent, { type: "finish", reason: "stop" } as StreamEvent];
    },
  };
  return adapter;
}
const callTool = (id: string, name: string, args: unknown): StreamEvent[] => [
  { type: "tool_call_start", id, name },
  { type: "tool_call_end", id, args },
  { type: "finish", reason: "tool_calls" },
];
const done: StreamEvent[] = [{ type: "text_delta", text: "Filed." }, { type: "finish", reason: "stop" }];

describe("issues.add in a run", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("asks once for the whole call; denied files nothing, allowed shows in issues.list", async () => {
    const args = { issues: [finding(1, { discipline: "arc" }), finding(2), finding(3)] };
    const providers = new ProviderRegistry();
    providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, scripted([() => callTool("t1", "issues__add", args), () => done, () => callTool("t2", "issues__add", args), () => done]));
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", policy: { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools: new ToolHost(), apsTools: true });
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("open", r));
    let id = 0;
    const call = async <T,>(method: string, params: unknown = {}): Promise<T> => {
      const my = ++id;
      ws.send(JSON.stringify({ id: my, method, params }));
      for (let i = 0; i < 400; i++) {
        const m = inbox.find((x) => "id" in x && x.id === my);
        if (m) return "result" in m ? (m.result as T) : Promise.reject(new Error((m as { error: { message: string } }).error.message));
        await new Promise((r) => setTimeout(r, 5));
      }
      throw new Error(`timeout: ${method}`);
    };
    const events = () => inbox.flatMap((m) => ("type" in m && m.type === "event" ? [m.event as BusEvent] : []));
    const until = async (pred: () => boolean) => {
      for (let i = 0; i < 400 && !pred(); i++) await new Promise((r) => setTimeout(r, 5));
      expect(pred()).toBe(true);
    };

    const tools = await call<{ id: string; risk: string }[]>("tools.list");
    expect(tools.filter((t) => t.id.startsWith("issues__")).map((t) => [t.id, t.risk])).toEqual([["issues__list", "read"], ["issues__add", "write"]]);

    const root = mkdtempSync(join(tmpdir(), "t3-issuestool-"));
    const project = await call<{ id: string }>("project.create", { name: "Hospital", rootFolder: root });
    const conv = await call<{ id: string }>("conversation.create", { projectId: project.id });
    await call("events.subscribe", { conversationId: conv.id });
    const asks = () => events().filter((e) => e.type === "permission.requested").map((e) => e.payload as PermissionRequestedPayload);
    const finished = () => events().filter((e) => e.type === "run.finished").length;

    // Denied: nothing is filed.
    await call("chat.send", { conversationId: conv.id, accountId: "p", model: "m", text: "check the doors" });
    await until(() => asks().length === 1);
    expect(asks()[0]).toMatchObject({ toolId: "issues__add", server: "issues", name: "add", risk: "write", args });
    expect(await call<Issue[]>("issues.list", { projectId: project.id })).toEqual([]);
    await call("permission.respond", { requestId: asks()[0]!.requestId, decision: "deny" });
    await until(() => finished() === 1);
    expect(await call<Issue[]>("issues.list", { projectId: project.id })).toEqual([]);

    // Allowed once: one card for all three, then they are the project's issues.
    await call("chat.send", { conversationId: conv.id, accountId: "p", model: "m", text: "check the doors again" });
    await until(() => asks().length === 2);
    await call("permission.respond", { requestId: asks()[1]!.requestId, decision: "allow_once" });
    await until(() => finished() === 2);
    expect(asks()).toHaveLength(2);
    const listed = await call<Issue[]>("issues.list", { projectId: project.id });
    expect(listed.map((i) => i.title)).toEqual(["Door 1 too narrow", "Door 2 too narrow", "Door 3 too narrow"]);
    expect(listed[0]).toMatchObject({ discipline: "arc", status: "open", source: { kind: "agent", conversationId: conv.id, runId: expect.any(String) } });
    expect(listed[0]!.createdBy).toBeTruthy();
    ws.close();
  });
});
