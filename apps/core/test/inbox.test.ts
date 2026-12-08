/**
 * Inbox (roadmap/m-app-features.md F01): inbox.list gives finished subagent runs not yet seen and
 * the chats waiting items are in; inbox.seen hides runs; subagents.finished is pushed live; only
 * the desktop's UI token may call either method.
 */
import {
  DEVICE_NEVER_METHODS,
  INBOX_LIMITS,
  type InboxList,
  type InboxPlan,
  type ServerMessage,
  type SubagentsFinishedPayload,
  type SubagentsStartedPayload,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import { inboxList, unseenRuns } from "../src/api/inboxRpc.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 2000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: unknown }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

async function boot() {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost() });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  return { core, ui };
}

/** A subagents_run that started and ended in `conversationId`, as the Hub records it. */
function subagentRun(c: Core, conversationId: string, id: string, status: SubagentsFinishedPayload["status"] = "finished") {
  const from = { kind: "agent" as const, id: "native", label: "Assistant" };
  c.bus.publish<SubagentsStartedPayload>({ conversationId, runId: "run_1", type: "subagents.started", from, payload: { orchestrationId: id, agents: [{ agentId: "a", label: "Clash", task: "t" }, { agentId: "b", label: "Naming", task: "t" }], by: "agent" } });
  c.bus.publish<SubagentsFinishedPayload>({ conversationId, runId: "run_1", type: "subagents.finished", from, payload: { orchestrationId: id, status, finished: status === "finished" ? 2 : 0, failed: status === "finished" ? 0 : 2 } });
}

describe("inbox (F01)", () => {
  it("lists finished subagent runs with their chat, newest first, and inbox.seen hides them", async () => {
    const { core: c, ui } = await boot();
    const project = (await ui.call("project.create", { name: "Riverside" })) as { id: string };
    const conv = (await ui.call("conversation.create", { projectId: project.id, title: "Coordination" })) as { id: string; title: string };
    subagentRun(c, conv.id, "orc_1");
    subagentRun(c, conv.id, "orc_2", "failed");
    const list = (await ui.call("inbox.list")) as InboxList;
    expect(list.runs.map((r) => r.id)).toEqual(["orc_2", "orc_1"]);
    expect(list.runs[1]).toMatchObject({ conversationId: conv.id, runId: "run_1", status: "finished", finished: 2, failed: 0, agents: ["Clash", "Naming"] });
    expect(list.chats).toEqual([{ id: conv.id, title: conv.title, projectId: project.id }]);

    await ui.call("inbox.seen", { ids: ["orc_1"] });
    expect(((await ui.call("inbox.list")) as InboxList).runs.map((r) => r.id)).toEqual(["orc_2"]);
  });

  it("pushes subagents.finished to the desktop after inbox.list, and names the chats of waiting approvals", async () => {
    const { core: c, ui } = await boot();
    const conv = (await ui.call("conversation.create", {})) as { id: string };
    await ui.call("inbox.list");
    subagentRun(c, conv.id, "orc_live");
    for (let i = 0; i < 200 && !ui.inbox.some((m) => "type" in m && m.type === "inbox"); i++) await sleep(5);
    const pushed = ui.inbox.find((m) => "type" in m && m.type === "inbox") as Extract<ServerMessage, { type: "inbox" }>;
    expect(pushed.event).toMatchObject({ type: "subagents.finished", conversationId: conv.id, payload: { orchestrationId: "orc_live" } });
    // Only subagents.finished: the started event is not pushed on this channel.
    expect(ui.inbox.filter((m) => "type" in m && m.type === "inbox")).toHaveLength(1);

    // A chat that only has a waiting approval is named too (the approval itself comes through approvals.subscribe).
    const other = (await ui.call("conversation.create", { title: "Sheets" })) as { id: string };
    const pending = c.runner.pendingApprovals;
    c.runner.pendingApprovals = () => [{ conversationId: other.id } as never as ReturnType<typeof pending>[number]];
    try {
      const list = (await ui.call("inbox.list")) as InboxList;
      expect(list.chats.map((x) => x.title)).toContain("Sheets");
    } finally {
      c.runner.pendingApprovals = pending;
    }
  });

  it("is the desktop's only: the CLI token and paired devices are refused", async () => {
    const { core: c } = await boot();
    for (const m of ["inbox.list", "inbox.seen"] as const) {
      expect(USER_ONLY_METHODS.has(m)).toBe(true);
      expect(DEVICE_NEVER_METHODS).toContain(m);
    }
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("inbox.list")).rejects.toThrow(/forbidden|unauthorized/);
    cli.ws.close();
  });

  it("leaves out runs older than the window and keeps at most the limit", () => {
    let now = new Date("2026-12-01T00:00:00Z");
    const store = new Store(openDatabase(":memory:"), () => now);
    const conv = store.createConversation("C");
    const from = { kind: "agent" as const, id: "native", label: "Assistant" };
    store.append<SubagentsFinishedPayload>({ conversationId: conv.id, type: "subagents.finished", from, payload: { orchestrationId: "orc_old", status: "finished", finished: 1, failed: 0 } });
    now = new Date(now.getTime() + (INBOX_LIMITS.runDays + 1) * 86_400_000);
    for (let i = 0; i < INBOX_LIMITS.runs + 5; i++) store.append<SubagentsFinishedPayload>({ conversationId: conv.id, type: "subagents.finished", from, payload: { orchestrationId: `orc_${i}`, status: "finished", finished: 1, failed: 0 } });
    const runs = unseenRuns(store, now);
    expect(runs).toHaveLength(INBOX_LIMITS.runs);
    expect(runs.some((r) => r.id === "orc_old")).toBe(false);
    // No started event recorded: no labels, still listed.
    expect(runs[0]!.agents).toEqual([]);
    store.markInboxSeen(runs.map((r) => r.id));
    expect(unseenRuns(store, now).map((r) => r.id).sort()).toEqual(["orc_0", "orc_1", "orc_2", "orc_3", "orc_4"]);
  });
});

describe("inbox: plans (N03a)", () => {
  it("lists a proposal waiting for Accept and its planner chat, pushes planner.proposed and planner.state, and inbox.seen hides it", async () => {
    const { core: c, ui } = await boot();
    const first = (await ui.call("inbox.list")) as InboxList;
    expect(first.plans).toEqual([]);
    const { session } = c.planner.start({});
    c.planner.propose({ sessionId: session.id, title: "Door check", steps: [{ title: "Read", detail: "" }, { title: "Report", detail: "" }], team: { kind: "existing", teamId: "team-x", teamName: "X" }, artifactId: "art_1", artifactVersion: 1 });
    for (let i = 0; i < 200 && !ui.inbox.some((m) => "type" in m && m.type === "inbox"); i++) await sleep(5);
    const pushed = ui.inbox.filter((m) => "type" in m && m.type === "inbox") as Extract<ServerMessage, { type: "inbox" }>[];
    expect(pushed.map((m) => m.event.type)).toEqual(["planner.proposed"]);
    const list = (await ui.call("inbox.list")) as InboxList;
    expect(list.plans).toEqual([{ id: `${session.id}:proposed:1`, sessionId: session.id, conversationId: session.conversationId, title: "Door check", kind: "proposed", done: 0, total: 2, at: expect.any(String) }]);
    expect(list.chats.map((x) => x.id)).toContain(session.conversationId);
    // A stopped plan is not in the inbox; its state change is pushed.
    c.planner.control(session.id, "stop");
    for (let i = 0; i < 200 && !ui.inbox.some((m) => "type" in m && m.type === "inbox" && m.event.type === "planner.state"); i++) await sleep(5);
    expect(ui.inbox.some((m) => "type" in m && m.type === "inbox" && m.event.type === "planner.state")).toBe(true);
    expect(((await ui.call("inbox.list")) as InboxList).plans).toEqual([]);
  });

  it("inboxList names the chats of the plans it gives; without a plans source the field is left out", () => {
    const store = new Store(openDatabase(":memory:"));
    const conv = store.createConversation("Plan: New plan");
    const plan: InboxPlan = { id: "pls_1:done:1", sessionId: "pls_1", conversationId: conv.id, title: "Doors", kind: "done", done: 2, total: 2, at: "x" };
    expect(inboxList({ store, waitingIn: () => [], plans: () => [plan] })).toEqual({ runs: [], chats: [{ id: conv.id, title: "Plan: New plan", projectId: null }], plans: [plan] });
    expect(inboxList({ store, waitingIn: () => [] })).toEqual({ runs: [], chats: [] });
  });
});
