/**
 * The Hub tools in the tool host (5.4), for the native agent: agents_list, agent_delegate
 * and ask_user. knowledge_search is the knowledge__search tool it already has. External
 * agents reach the same code through the Hub's MCP server.
 */
import type { ToolServerInfo } from "@t3lab/protocol";
import { HUB_TOOL_SERVER, type Runner } from "../orchestrator/runner.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../tools/types.js";
import type { Hub } from "./hub.js";

export const HUB_TOOL_DEFS: ToolDef[] = [
  {
    name: "agents_list",
    title: "List agents",
    description: "List the other agents you can give a task to with agent_delegate: id, name, kind, what they can do. Agents that are off, not installed, or signed in with a Google account are never listed.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    risk: "read",
  },
  {
    name: "agent_delegate",
    title: "Ask another agent",
    description:
      "Give a task to another agent (id from agents_list) and wait for its answer. It works in its own chat linked to this one; its file and Revit changes go to this chat's change set for the user to review, and its approvals are asked here. " +
      "Use it for work another agent is better at, not for things you can do yourself. One delegate at a time. Returns the agent's final answer and a short run summary.",
    inputSchema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Agent id from agents_list" },
        task: { type: "string", description: "What the agent should do, in full sentences" },
        context: { type: "string", description: "Facts it needs: file names, element ids, what you found so far" },
        expectedOutput: { type: "string", description: "The form of the answer you want back, e.g. a table or a yes/no with reasons" },
      },
      required: ["agentId", "task"],
      additionalProperties: false,
    },
    risk: "read",
  },
  {
    name: "ask_user",
    title: "Ask the user",
    description: "Ask the user a question in the chat and wait for the answer. Use it only when you cannot go on without the user's choice. It cannot approve anything: approvals are always the user's own action.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "One short, clear question" },
        options: { type: "array", items: { type: "string" }, maxItems: 6, description: "Suggested answers (optional); the user may type another" },
      },
      required: ["question"],
      additionalProperties: false,
    },
    risk: "read",
  },
];

export class HubToolServer implements ToolServer {
  readonly id = HUB_TOOL_SERVER;
  readonly label = "Hub";
  readonly kind = "builtin" as const;

  constructor(private readonly hub: () => Hub | undefined, private readonly runner: () => Runner | undefined) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Agents calling each other: list agents, delegate a task, ask the user (5.4)", toolCount: HUB_TOOL_DEFS.length };
  }

  listTools(): ToolDef[] {
    return HUB_TOOL_DEFS;
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const hub = this.hub();
    const run = ctx.runId ? this.runner()?.run(ctx.runId) : undefined;
    if (!hub || !run) return { text: "Hub tools work only inside a chat run.", isError: true };
    return hub.call(name, args, run, { ...(ctx.callId ? { callId: ctx.callId } : {}), ...(ctx.callEventId ? { callEventId: ctx.callEventId } : {}) }, ctx.signal ?? run.signal);
  }
}
