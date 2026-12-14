/**
 * The t3lab CLI token and chats (review §2.1): it works in its project's "Agent CLI" chat; a chat
 * in Auto-approve lends it nothing. In Auto-approve nothing asks, the CLI included; external
 * agents' auto-approved actions are counted like ours.
 */
import type { AgentDescriptor, BusEvent, PermissionRequestedPayload, ProviderAdapter, ToolCallPayload } from "@t3lab/protocol";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentRegistry, type AgentRuntime, type AgentSession } from "../src/agents/runtime.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { CLI_CHAT, Runner, SendError } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import type { ToolDef, ToolServer } from "../src/tools/types.js";

/** poke: a write; verify: a network tool the CLI may call but that asks (cliAsk, like tables.verify). */
class FakeServer implements ToolServer {
  readonly id = "fake";
  readonly label = "Fake";
  readonly kind = "builtin" as const;
  calls: string[] = [];
  async start() {}
  async stop() {}
  info() {
    return { id: this.id, label: this.label, kind: this.kind, status: "running", tools: 2 } as never;
  }
  listTools(): ToolDef[] {
    return [
      { name: "poke", description: "Changes something", inputSchema: { type: "object" }, risk: "write" },
      { name: "verify", description: "Checks a table online", inputSchema: { type: "object" }, risk: "network", cliAsk: true },
    ];
  }
  async call(name: string) {
    this.calls.push(name);
    return { text: `${name} done`, isError: false };
  }
}

const idle: ProviderAdapter = { kind: "mock", listModels: async () => [], healthCheck: async () => ({ ok: true }), async *chat() {} };

/** An external agent whose turn asks for one action of its own (an ACP permission request). */
class AskingAgent implements AgentRuntime {
  decisions: string[] = [];
  seenApproved: number[] = [];
  runner?: Runner;
  readonly descriptor: AgentDescriptor = { id: "ext", name: "Ext", kind: "process", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: "ready" };
  async start(): Promise<AgentSession> {
    return {
      close: async () => {},
      prompt: async (_input, ctx) => {
        this.decisions.push(await ctx.askPermission({ callId: "c1", toolId: "ext__edit", server: "ext", name: "Edit a.md", args: {}, kind: "edit", paths: ["a.md"] }));
        this.seenApproved.push(this.runner!.opsRuns().find((r) => r.runId === ctx.runId)!.autoApproved);
        return { finishReason: "stop" };
      },
    };
  }
}

function setup() {
  const store = new Store(openDatabase(":memory:"));
  const bus = new EventBus(store);
  const providers = new ProviderRegistry();
  providers.add({ id: "p", kind: "mock", label: "P", credential: "none" }, idle);
  const tools = new ToolHost();
  const server = new FakeServer();
  tools.add(server);
  // Ask (an IT policy cap) until a test puts a chat in Auto (autoChat clears the cap).
  const permissions = new PermissionEngine({ policy: { maxMode: "ask" } });
  const autoChat = (id: string) => (permissions.setPolicy({}), permissions.setMode("auto", id));
  const askAgain = () => permissions.setPolicy({ maxMode: "ask" });
  const agent = new AskingAgent();
  const runner = new Runner(store, bus, providers, tools, permissions, { agents: new AgentRegistry().add(agent) });
  agent.runner = runner;
  const project = store.createProject("P", "", mkdtempSync(join(tmpdir(), "t3-clichat-")));
  const chat = store.createConversation("Design review", project.id);
  const asked: BusEvent<PermissionRequestedPayload>[] = [];
  bus.subscribeAll((e) => {
    if (e.type !== "permission.requested") return;
    asked.push(e as BusEvent<PermissionRequestedPayload>);
    permissions.respond((e.payload as PermissionRequestedPayload).requestId, "deny");
  });
  const calls = (conv: string) => store.events(conv).filter((e) => e.type === "tool.call").map((e) => e.payload as ToolCallPayload);
  return { store, runner, permissions, autoChat, askAgain, server, agent, project, chat, asked, calls };
}

describe("the CLI token and chats", () => {
  it("the CLI token naming another chat is refused; its own Agent CLI chat works", async () => {
    const s = setup();
    s.autoChat(s.chat.id);
    const err = await s.runner.callTool({ toolId: "fake__poke", args: {}, conversationId: s.chat.id, caller: "cli", client: "codex" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SendError);
    expect((err as SendError).code).toBe("forbidden");
    expect(s.server.calls).toEqual([]);
    expect(s.store.events(s.chat.id)).toHaveLength(0);
    // Without a chat: the project's Agent CLI chat, in its own mode (Ask: the write asks; the test denies).
    s.askAgain();
    const r = await s.runner.callTool({ toolId: "fake__poke", args: {}, projectId: s.project.id, caller: "cli", client: "codex" });
    const cli = s.store.getConversation(r.conversationId)!;
    expect(cli.title).toBe(CLI_CHAT);
    expect(s.asked).toHaveLength(1);
    // Passing the Agent CLI chat itself is fine too.
    await s.runner.callTool({ toolId: "fake__poke", args: {}, conversationId: cli.id, caller: "cli" });
  });

  it("an unknown caller in an Auto chat gets Ask there (that chat's mode lends nothing); the person at the desktop gets the chat's mode", async () => {
    const s = setup();
    s.autoChat(s.chat.id);
    const r = await s.runner.callTool({ toolId: "fake__poke", args: {}, conversationId: s.chat.id, client: "codex" });
    expect(r.isError).toBe(true);
    expect(s.asked).toHaveLength(1);
    expect(s.server.calls).toEqual([]);
    await s.runner.callTool({ toolId: "fake__poke", args: {}, conversationId: s.chat.id, caller: "ui", client: "chat" });
    expect(s.asked).toHaveLength(1);
    expect(s.server.calls).toEqual(["poke"]);
    expect(s.calls(s.chat.id).at(-1)?.permission?.auto).toBe(true);
  });

  it("Auto asks nothing of the CLI, cliAsk tools included; in Ask they still ask", async () => {
    const s = setup();
    const first = await s.runner.callTool({ toolId: "fake__verify", args: {}, projectId: s.project.id, caller: "cli" });
    expect(s.asked).toHaveLength(1);
    expect(first.isError).toBe(true);
    s.autoChat(first.conversationId);
    const second = await s.runner.callTool({ toolId: "fake__verify", args: {}, projectId: s.project.id, caller: "cli" });
    expect(second.isError).toBe(false);
    expect(s.asked).toHaveLength(1);
    expect(s.server.calls).toEqual(["verify"]);
  });
});

describe("external agents in Auto", () => {
  it("their own actions run without asking and are counted for the run", async () => {
    const s = setup();
    s.autoChat(s.chat.id);
    await s.runner.send({ conversationId: s.chat.id, agentId: "ext", text: "edit it" }).done;
    expect(s.agent.decisions).toEqual(["allow_conversation"]);
    expect(s.agent.seenApproved).toEqual([1]);
    expect(s.asked).toHaveLength(0);
    // In Ask the same action asks (and is not counted).
    s.askAgain();
    const ask = s.store.createConversation("Ask chat", s.project.id);
    await s.runner.send({ conversationId: ask.id, agentId: "ext", text: "edit it" }).done;
    expect(s.agent.decisions).toEqual(["allow_conversation", "deny"]);
    expect(s.agent.seenApproved).toEqual([1, 0]);
    // In Accept edits an edit of a file in the project folder is an edit: it runs without asking, counted.
    s.permissions.setPolicy({});
    const edits = s.store.createConversation("Edits chat", s.project.id);
    s.permissions.setMode("accept-edits", edits.id);
    await s.runner.send({ conversationId: edits.id, agentId: "ext", text: "edit it" }).done;
    expect(s.agent.decisions).toEqual(["allow_conversation", "deny", "allow_conversation"]);
    expect(s.agent.seenApproved).toEqual([1, 0, 1]);
  });
});
