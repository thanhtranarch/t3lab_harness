/**
 * The Hub (docs/architecture.md 5.4) over its real transport: a fake ACP agent gets the
 * `t3lab hub` stdio MCP server in session/new, starts the real CLI relay, and calls the
 * Hub tools through the official MCP client. The native agent uses the same tools from
 * the tool host (the offline mock calls them).
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { DEFAULT_GUARDS, type AgentDelegatedPayload, type ArtifactEventPayload, type AgentReturnedPayload, type BusEvent, type ChangeSet, type GuardSettings, type MessageCreatedPayload, type ModelRequestPayload, type PermissionRequestedPayload, type QuestionAnsweredPayload, type QuestionAskedPayload, type RunStartedPayload, type ServerMessage, type ToolResultPayload } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AcpAgent } from "../src/agents/acp.js";
import { MASK } from "../src/security/masker.js";
import type { AcpAgentConfig } from "../src/agents/config.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import type { ToolServer } from "../src/tools/types.js";

const fake = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const cliMain = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
const tsx = pathToFileURL(fileURLToPath(new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url))).href;
/** The real `t3lab hub` relay, from source. */
const relay = { command: process.execPath, args: ["--import", tsx, cliMain, "hub"] };
const agentCfg = (id: string, name: string): AcpAgentConfig => ({ id, name, command: process.execPath, args: [fake], env: {}, enabled: true });

/** A knowledge tool with a citation and a sheet ref, so the Hub's knowledge_search is checked end to end. */
const knowledge: ToolServer = {
  id: "knowledge", label: "Knowledge", kind: "builtin",
  start: async () => {}, stop: async () => {},
  info: () => ({ id: "knowledge", label: "Knowledge", kind: "builtin", status: "ready", toolCount: 1 }),
  listTools: () => [{ name: "search", description: "Search", inputSchema: { type: "object" }, risk: "read" }],
  call: async (_n, args) => ({ text: `1 passage for "${(args as { query: string }).query}". [Spec.pdf, p. 14] Walls W3 are EI 60.`, isError: false, refs: [{ path: "Spec.pdf", page: 14 }] }),
};

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot(o: { guards?: Partial<GuardSettings>; hub?: { maxDepth?: number; askTimeoutMs?: number } } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  tools.add(knowledge);
  const agents = new AgentRegistry()
    .add(new AcpAgent(agentCfg("fake", "Fake Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("fake2", "Second Agent"), { clientVersion: "test" }))
    .add(new AcpAgent(agentCfg("gemini-cli", "Gemini CLI"), { clientVersion: "test" }));
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", policy: { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools, agents, hubTools: true, artifactTools: true, hubRelay: relay, ...(o.hub ? { hub: o.hub } : {}) });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  if (o.guards) await ui.call("guards.set", { settings: { ...DEFAULT_GUARDS, ...o.guards } });
  const root = mkdtempSync(join(tmpdir(), "t3-hub-"));
  writeFileSync(join(root, "notes.txt"), "line one\nCorridor clear height 2.6 m\nline three\n");
  const project = (await ui.call("project.create", { name: "Hub", rootFolder: root })) as { id: string };
  const conv = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
  return { core, ui, root, project, conv };
}

function connect(port: number, token: string, path = "/ws") {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}?token=${token}`);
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
    ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  return { ws, call, open };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined, ms = 15_000): Promise<T> {
  for (let t = 0; t < ms; t += 20) {
    const v = f();
    if (v) return v;
    await sleep(20);
  }
  throw new Error("timed out waiting");
}

const evs = (c: Core, conv: string, type?: string) => c.store.events(conv).filter((e) => !type || e.type === type);
const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const answerOf = (c: Core, runId: string) => c.store.runEvents(runId).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text).join("\n");

async function send(ui: ReturnType<typeof connect>, c: Core, conversationId: string, text: string, agentId?: string) {
  const r = (await ui.call("chat.send", { conversationId, text, ...(agentId ? { agentId } : { accountId: "mock", model: "mock-echo" }) })) as { runId: string };
  await until(() => ended(c, r.runId), 30_000);
  return r.runId;
}
const hubCall = (tool: string, args: unknown = {}) => `hub ${JSON.stringify({ tool, args })}`;

describe("Hub MCP server (5.4)", () => {
  it("gives an ACP agent the four tools over stdio; agents_list leaves out the caller and Google sign-ins; knowledge keeps its citations", async () => {
    const { core: c, ui, conv } = await boot();
    const r1 = await send(ui, c, conv.id, "hub tools", "fake");
    expect(answerOf(c, r1)).toBe("agents_list,agent_delegate,knowledge_search,ask_user,pipeline_run,parallel_judge,subagents_run,group_chat,handoff,memory_search,memory_save,history_search,skill_propose,artifact_create,artifact_update,artifact_read,ask_later,plan_propose");

    const r2 = await send(ui, c, conv.id, hubCall("agents_list"), "fake");
    const listed = answerOf(c, r2);
    expect(listed).toMatch(/^HUB: 2 agents can take a task/);
    // The agent list is the first JSON array; the models a native agent can run on follow it.
    const start = listed.indexOf("[");
    const ids = (JSON.parse(listed.slice(start, listed.indexOf("\n]", start) + 2)) as { id: string }[]).map((a) => a.id);
    expect(ids).toEqual(["native", "fake2"]);
    // Recorded like every tool, with the agent as the caller.
    const call = evs(c, conv.id, "tool.call").find((e) => e.runId === r2)!;
    expect(call.from).toMatchObject({ kind: "agent", id: "fake" });
    expect(call.payload).toMatchObject({ toolId: "hub__agents_list", server: "hub" });

    const r3 = await send(ui, c, conv.id, hubCall("knowledge_search", { query: "wall type W3" }), "fake");
    expect(answerOf(c, r3)).toContain("[Spec.pdf, p. 14]");
    const res = evs(c, conv.id, "tool.result").find((e) => e.runId === r3)!.payload as ToolResultPayload;
    expect(res.toolId).toBe("knowledge__search");
    expect(res.refs).toEqual([{ path: "Spec.pdf", page: 14 }]);

    // A Google sign-in is never a target, and its switch cannot be turned on (4.3 rule 9).
    const list = (await ui.call("agents.list")) as { id: string; delegatable: boolean; delegationLocked?: string }[];
    expect(list.find((a) => a.id === "gemini-cli")).toMatchObject({ delegatable: false });
    expect(list.find((a) => a.id === "gemini-cli")!.delegationLocked).toMatch(/Google/);
    await expect(ui.call("agents.setDelegatable", { id: "gemini-cli", delegatable: true })).rejects.toThrow(/Google/);
    const r4 = await send(ui, c, conv.id, hubCall("agent_delegate", { agentId: "gemini-cli", task: "review" }), "fake");
    expect(answerOf(c, r4)).toMatch(/^HUB\(error\): .*Google/);
    // Turning "Can be delegated to" off takes an agent out of the list.
    await ui.call("agents.setDelegatable", { id: "fake2", delegatable: false });
    const r5 = await send(ui, c, conv.id, hubCall("agents_list"), "fake");
    expect(answerOf(c, r5)).toMatch(/^HUB: 1 agent can/);
  }, 60_000);

  it("plan_propose (agent teams, not built yet) is not offered, and a call is refused as an error without breaking the run", async () => {
    const { core: c, ui, conv } = await boot();
    const r = await send(ui, c, conv.id, hubCall("plan_propose", { title: "x", steps: [{ title: "a", detail: "b" }], team: { teamId: "team-a" } }), "fake");
    expect(answerOf(c, r)).toMatch(/^HUB\(error\): .*plan_propose/);
    expect(ended(c, r)!.type).toBe("run.finished");
  });

  it("native → ACP: the delegate answers in a child chat linked to the run, with a summary; ACP → native uses the agent priority", async () => {
    const { core: c, ui, conv } = await boot();
    const parent = await send(ui, c, conv.id, "ask fake to read the notes");
    const delegated = evs(c, conv.id, "agent.delegated")[0]!;
    const d = delegated.payload as AgentDelegatedPayload;
    expect(delegated.runId).toBe(parent);
    expect(d).toMatchObject({ agentId: "fake", agentLabel: "Fake Agent", task: "read the notes", depth: 1 });
    const returned = evs(c, conv.id, "agent.returned")[0]!;
    expect(returned.causedBy).toBe(delegated.id);
    const rp = returned.payload as AgentReturnedPayload;
    expect(rp.text).toContain("Line 2 says: Corridor clear height 2.6 m");
    expect(rp.summary).toMatchObject({ status: "finished", toolCalls: 1 });
    // The child chat: its run names the parent run.
    const childStart = evs(c, d.childConversationId, "run.started")[0]!;
    expect((childStart.payload as RunStartedPayload).parent).toMatchObject({ runId: parent, conversationId: conv.id, depth: 1 });
    expect(c.store.getConversation(d.childConversationId)!.title).toMatch(/^↳ Fake Agent: read the notes/);
    // The parent's model got the answer and the summary.
    const toolRes = evs(c, conv.id, "tool.result").find((e) => (e.payload as ToolResultPayload).toolId === "hub__agent_delegate")!.payload as ToolResultPayload;
    expect(toolRes.text).toMatch(/^Fake Agent answered:/);
    expect(toolRes.text).toMatch(/Run summary: Fake Agent finished after .*1 tool call/);
    expect(answerOf(c, parent)).toContain("Fake Agent answered");

    // ACP → native: the chat's last model is used, and the child's model calls queue as "agent".
    const back = await send(ui, c, conv.id, hubCall("agent_delegate", { agentId: "native", task: "say hi" }), "fake");
    expect(answerOf(c, back)).toMatch(/^HUB: Assistant answered:/);
    const d2 = evs(c, conv.id, "agent.delegated").at(-1)!.payload as AgentDelegatedPayload;
    const req = c.store.runEvents(d2.childRunId).find((e) => e.type === "model.request")!.payload as ModelRequestPayload;
    expect(req.priority).toBe("agent");
  }, 60_000);

  it("refuses past the depth limit, refuses cycles, and runs one delegate at a time", async () => {
    const { core: c, ui, conv } = await boot({ hub: { maxDepth: 1 } });
    // native → fake → fake2: fake is at depth 1 = the limit.
    await send(ui, c, conv.id, `ask fake to ${hubCall("agent_delegate", { agentId: "fake2", task: "x" })}`);
    const r = evs(c, conv.id, "agent.returned")[0]!.payload as AgentReturnedPayload;
    expect(r.text).toMatch(/depth limit \(1\)/);
    await c.close();

    const b = await boot();
    core = b.core;
    // native → fake → native would be a cycle.
    await send(b.ui, b.core, b.conv.id, `ask fake to ${hubCall("agent_delegate", { agentId: "native", task: "x" })}`);
    expect((evs(b.core, b.conv.id, "agent.returned")[0]!.payload as AgentReturnedPayload).text).toMatch(/native → fake → native would be a cycle/);
    // Two delegations at once from one run: the second is refused.
    const two = await send(b.ui, b.core, b.conv.id, `hub2 ${JSON.stringify({ tool: "agent_delegate", args: { agentId: "fake2", task: "read the notes" } })}`, "fake");
    const text = answerOf(b.core, two);
    expect(text).toMatch(/One delegate at a time/);
    expect(text).toMatch(/Second Agent answered/);
  }, 60_000);

  it("the child inherits what is left of the parent's guards, and stopping the parent stops the child", async () => {
    const { core: c, ui, conv } = await boot({ guards: { runTimeoutMs: 60_000, budgetTokens: 5_000 } });
    const { runId: parent } = (await ui.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "ask fake to wait" })) as { runId: string };
    const d = await until(() => evs(c, conv.id, "agent.delegated")[0]?.payload as AgentDelegatedPayload | undefined);
    const child = await until(() => c.runner.run(d.childRunId));
    const p = c.runner.run(parent)!;
    expect(child.depth).toBe(1);
    expect(child.guard.limits.runTimeoutMs).toBeLessThanOrEqual(60_000);
    expect(child.guard.limits.runTimeoutMs).toBeGreaterThan(50_000);
    expect(child.guard.limits.budgetTokens).toBe(5_000 - p.guard.spent);
    expect(p.guard.spent).toBeGreaterThan(0);
    expect(child.guard.limits.maxSteps).toBe(15); // 16 turns, one used by the parent
    await sleep(500); // the child is waiting
    await ui.call("run.cancel", { runId: parent });
    await until(() => ended(c, parent));
    expect((await until(() => ended(c, d.childRunId))).type).toBe("run.cancelled");
    expect(ended(c, parent)!.type).toBe("run.cancelled");
    expect((evs(c, conv.id, "agent.returned")[0]!.payload as AgentReturnedPayload).summary.status).toBe("cancelled");
  }, 60_000);

  it("a delegate's writes land in the parent chat's change set, and its approvals are asked in the parent chat", async () => {
    const { core: c, ui, conv } = await boot();
    const asked: BusEvent<PermissionRequestedPayload>[] = [];
    const off = connect(c.port, "ui-token");
    await off.open;
    await off.call("approvals.subscribe");
    off.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") {
        asked.push(m.event as BusEvent<PermissionRequestedPayload>);
        void off.call("permission.respond", { requestId: (m.event.payload as PermissionRequestedPayload).requestId, decision: "allow_once" });
      }
    });
    const parent = await send(ui, c, conv.id, "ask fake to write the report");
    // The agent asks for the action, then for the file write: both in the parent chat.
    expect(asked).toHaveLength(2);
    expect(asked.every((a) => a.payload.via?.label === "Fake Agent")).toBe(true);
    const d = evs(c, conv.id, "agent.delegated")[0]!.payload as AgentDelegatedPayload;
    expect(asked[0]!.conversationId).toBe(conv.id);
    expect(asked[0]!.runId).toBe(d.childRunId);
    expect(asked[0]!.payload.via).toMatchObject({ agentId: "fake", label: "Fake Agent", conversationId: d.childConversationId });
    const sets = (await ui.call("changeset.list", { conversationId: conv.id })) as ChangeSet[];
    expect(sets.flatMap((s) => s.items.map((i) => (i.kind === "file" ? i.path : "")))).toEqual(["report.md"]);
    expect(await ui.call("changeset.list", { conversationId: d.childConversationId })).toEqual([]);
    expect(answerOf(c, parent)).toContain("Wrote the report");
  }, 60_000);

  it("ask_user: a question card in the chat, answered; it times out; the run's cancel ends it; it never approves anything", async () => {
    const { core: c, ui, conv } = await boot({ hub: { askTimeoutMs: 600 } });
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, agentId: "fake", text: hubCall("ask_user", { question: "Which level?", options: ["Level 1", "Level 2"] }) })) as { runId: string };
    const q = await until(() => evs(c, conv.id, "question.asked")[0]);
    const qp = q.payload as QuestionAskedPayload;
    expect(qp).toMatchObject({ question: "Which level?", options: ["Level 1", "Level 2"], agentLabel: "Fake Agent" });
    expect(q.runId).toBe(runId);
    // The answer RPC is not a permission answer, and permission.respond cannot answer a question.
    expect(await ui.call("permission.respond", { requestId: qp.questionId, decision: "allow_once" })).toEqual({ ok: false });
    expect(await ui.call("question.respond", { questionId: qp.questionId, answer: "Level 2" })).toEqual({ ok: true });
    await until(() => ended(c, runId));
    expect(answerOf(c, runId)).toBe("HUB: The user answered: Level 2");
    expect((evs(c, conv.id, "question.answered")[0]!.payload as QuestionAnsweredPayload)).toMatchObject({ status: "answered", answer: "Level 2" });

    const late = await send(ui, c, conv.id, hubCall("ask_user", { question: "Still there?" }), "fake");
    expect(answerOf(c, late)).toMatch(/^HUB\(error\): The user did not answer/);
    expect((evs(c, conv.id, "question.answered").at(-1)!.payload as QuestionAnsweredPayload).status).toBe("timeout");
  }, 60_000);

  it("ask_user ends when the run is stopped", async () => {
    const { core: c, ui, conv } = await boot();
    const { runId } = (await ui.call("chat.send", { conversationId: conv.id, agentId: "fake", text: hubCall("ask_user", { question: "Wait?" }) })) as { runId: string };
    await until(() => evs(c, conv.id, "question.asked")[0]);
    await ui.call("run.cancel", { runId });
    await until(() => ended(c, runId));
    expect((await until(() => evs(c, conv.id, "question.answered")[0])).payload).toMatchObject({ status: "cancelled" });
    expect(ended(c, runId)!.type).toBe("run.cancelled");
  }, 30_000);

  it("Hub tokens: one per session, only for the run while it runs, deleted with the session; no other token opens the Hub", async () => {
    const { core: c, ui, conv } = await boot();
    // The Core learns each Hub token so that events never store it (P2); catch it there.
    const learned: string[] = [];
    const add = c.masker.add.bind(c.masker);
    c.masker.add = (v) => { if (v) learned.push(v); add(v); };
    const r = await send(ui, c, conv.id, "hub env", "fake");
    const spec = JSON.parse(answerOf(c, r)) as { env: { name: string; value: string }[] };
    const env = Object.fromEntries(spec.env.map((e) => [e.name, e.value]));
    // The agent echoed its environment: the stored answer has the token masked.
    expect(env.T3_HUB_TOKEN).toBe(MASK);
    env.T3_HUB_TOKEN = learned.at(-1)!;
    expect(Number(env.T3_HUB_PORT)).toBe(c.hubPort);
    // The UI token, the CLI token and a wrong token do not open the Hub; a Hub token does not open the API.
    for (const t of ["ui-token", "cli-token", "wrong"]) await expect(connect(c.hubPort, t, "/hub").open).rejects.toThrow("HTTP 401");
    await expect(connect(c.port, env.T3_HUB_TOKEN!).open).rejects.toThrow("HTTP 401");

    // The run ended: the token still connects (the session lives) but every call is refused.
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StdioClientTransport({ command: relay.command, args: relay.args, env: { ...env, PATH: process.env.PATH ?? "" }, stderr: "pipe" }));
    const after = await client.callTool({ name: "agents_list", arguments: {} });
    expect(after.isError).toBe(true);
    expect((after.content as { text: string }[])[0]!.text).toMatch(/No run is active/);
    const other = await client.callTool({ name: "permission_respond", arguments: {} });
    expect((other.content as { text: string }[])[0]!.text).toMatch(/No run is active|Unknown Hub tool/);
    await client.close();

    // The session ends: the token is gone.
    await c.runner.closeSessions("fake");
    await expect(connect(c.hubPort, env.T3_HUB_TOKEN!, "/hub").open).rejects.toThrow("HTTP 401");
  }, 60_000);

  it("artifact tools: a Hub token creates, updates and reads an artifact in its run's chat, with the same limits and checks", async () => {
    const { core: c, ui, conv, project } = await boot();
    const r1 = await send(ui, c, conv.id, hubCall("artifact_create", { title: "Door schedule", type: "csv", text: "Mark,Width\nD1,900\n" }), "fake");
    expect(answerOf(c, r1)).toMatch(/^HUB: Created artifact art_[0-9A-Za-z]{26} v1 "Door schedule"$/);
    const [a] = c.artifacts.list(conv.id);
    expect(a).toMatchObject({ conversationId: conv.id, title: "Door schedule", type: "csv", latestVersion: 1 });
    // Recorded like the native agent's call: the artifacts tool, the agent as the caller and author.
    const call = evs(c, conv.id, "tool.call").find((e) => e.runId === r1)!;
    expect(call.from).toMatchObject({ kind: "agent", id: "fake" });
    expect(call.payload).toMatchObject({ toolId: "artifacts__create", server: "artifacts" });
    const created = evs(c, conv.id, "artifact.created")[0]!;
    expect(created).toMatchObject({ runId: r1, causedBy: call.id, from: { kind: "agent", id: "fake" } });
    expect((created.payload as ArtifactEventPayload).artifactId).toBe(a!.id);
    expect(c.artifacts.get(a!.id).versions[0]!.author).toMatchObject({ kind: "agent", id: "fake" });

    const r2 = await send(ui, c, conv.id, hubCall("artifact_update", { id: a!.id, replace: [{ old: "D1,900", new: "D1,950" }] }), "fake");
    expect(answerOf(c, r2)).toBe(`HUB: Updated ${a!.id} to v2`);
    const r3 = await send(ui, c, conv.id, hubCall("artifact_read", { id: a!.id }), "fake");
    expect(answerOf(c, r3)).toContain("D1,950");
    expect(answerOf(c, r3)).toContain(`${a!.id} v2 of 2 (csv)`);

    // Same checks: a bad patch, a two-line title and a key are refused and change nothing.
    const bad = await send(ui, c, conv.id, hubCall("artifact_update", { id: a!.id, replace: [{ old: "D9", new: "x" }] }), "fake");
    expect(answerOf(c, bad)).toMatch(/^HUB\(error\): replace\[0\]: the old text was not found/);
    const title = await send(ui, c, conv.id, hubCall("artifact_create", { title: "A\nB", type: "markdown", text: "# x" }), "fake");
    expect(answerOf(c, title)).toMatch(/^HUB\(error\): title: must be one line/);
    const key = await send(ui, c, conv.id, hubCall("artifact_create", { title: "Config", type: "code", text: `API_KEY = "sk-ant-${"a1B2c3D4e5".repeat(4)}"` }), "fake");
    expect(answerOf(c, key)).toMatch(/^HUB\(error\): Refused: the text holds what looks like a key/);
    expect(c.artifacts.list(conv.id)).toHaveLength(1);
    expect(c.artifacts.get(a!.id).artifact.latestVersion).toBe(2);

    // Only the run's own chat: an artifact of another chat reads as not found.
    const other = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
    const theirs = c.artifacts.create(other.id, { title: "Theirs", type: "markdown", text: "# other chat" }, { author: { kind: "user", id: "user" } }).artifact;
    const r4 = await send(ui, c, conv.id, hubCall("artifact_read", { id: theirs.id }), "fake");
    expect(answerOf(c, r4)).toBe(`HUB(error): No artifact ${theirs.id} in this chat.`);
    const r5 = await send(ui, c, conv.id, hubCall("artifact_update", { id: theirs.id, text: "# mine" }), "fake");
    expect(answerOf(c, r5)).toMatch(/^HUB\(error\): No artifact/);
    expect(c.artifacts.get(theirs.id).artifact.latestVersion).toBe(1);
  }, 60_000);

  it("artifact tools: a call between runs is refused and makes nothing", async () => {
    const { core: c, ui, conv } = await boot();
    const learned: string[] = [];
    const add = c.masker.add.bind(c.masker);
    c.masker.add = (v) => { if (v) learned.push(v); add(v); };
    const r = await send(ui, c, conv.id, "hub env", "fake");
    const spec = JSON.parse(answerOf(c, r)) as { env: { name: string; value: string }[] };
    const env = Object.fromEntries(spec.env.map((e) => [e.name, e.value]));
    env.T3_HUB_TOKEN = learned.at(-1)!;
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StdioClientTransport({ command: relay.command, args: relay.args, env: { ...env, PATH: process.env.PATH ?? "" }, stderr: "pipe" }));
    // The MCP list shows the three tools under Hub names, with no native tool names in them.
    const listed = (await client.listTools()).tools.filter((t) => t.name.startsWith("artifact"));
    expect(listed.map((t) => t.name)).toEqual(["artifact_create", "artifact_update", "artifact_read"]);
    expect(JSON.stringify(listed)).not.toMatch(/artifacts\./);
    const out = await client.callTool({ name: "artifact_create", arguments: { title: "Late", type: "markdown", text: "# late" } });
    expect(out.isError).toBe(true);
    expect((out.content as { text: string }[])[0]!.text).toMatch(/No run is active/);
    await client.close();
    expect(c.artifacts.list(conv.id)).toEqual([]);
    expect(evs(c, conv.id, "artifact.created")).toEqual([]);
  }, 60_000);

  it("the CLI token gains nothing: no Hub tools, no new RPCs", async () => {
    const { core: c } = await boot();
    const cli = connect(c.port, "cli-token");
    await cli.open;
    const tools = (await cli.call("tools.list")) as { server: string }[];
    expect(tools.some((t) => t.server === "hub")).toBe(false);
    const r = (await cli.call("tools.call", { toolId: "hub__agents_list", args: {} })) as { isError: boolean; text: string };
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/only be used by an agent inside a chat run/);
    await expect(cli.call("question.respond", { questionId: "q_x", answer: "yes" })).rejects.toThrow(/forbidden/);
    await expect(cli.call("agents.setDelegatable", { id: "fake", delegatable: true })).rejects.toThrow(/forbidden/);
    // The Hub's artifact names are not tool host tools: the CLI cannot reach anything by them.
    expect(tools.some((t) => (t as { name?: string }).name?.startsWith("artifact_"))).toBe(false);
    const art = (await cli.call("tools.call", { toolId: "artifact_create", args: { title: "x", type: "markdown", text: "# x" } })) as { isError: boolean; text: string };
    expect(art).toMatchObject({ isError: true });
    expect(art.text).toMatch(/Unknown tool: artifact_create/);
    const ui = connect(c.port, "ui-token");
    await ui.open;
    expect(((await ui.call("tools.list")) as { server: string }[]).some((t) => t.server === "hub")).toBe(true);
  }, 30_000);
});
