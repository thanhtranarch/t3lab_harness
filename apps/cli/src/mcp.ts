/**
 * `t3lab mcp`: T3Lab Harness as a stdio MCP server for apps outside it: Claude Desktop, Codex,
 * Antigravity, Cursor, Claude Code. Each app keeps its own sign-in (its plan, its terms); through
 * this server it gets the Harness's tools (Revit, drawings, knowledge, PDF, skills) and its agents:
 * it can give the Assistant, Codex or Claude Code in the Harness a task and read the answer, so
 * the apps work with each other in chats the user sees in the Harness.
 *
 * It speaks MCP's JSON-RPC, one message per line (stdio transport), with no packages. Every call
 * goes to the running Core with the CLI token (core.json): the permission mode of the chat in the
 * Harness decides which writes ask the user, and the IT policy's cliAccess "off" turns it all off.
 */
import type { Readable, Writable } from "node:stream";
import type { AgentDescriptor, ToolInfo } from "@t3lab/protocol";
import { CoreNotSent, CoreUnreachable, connect, findEndpoint, type Rpc } from "./connect.js";

export interface McpIo {
  env: NodeJS.ProcessEnv;
  stdin: Readable;
  stdout: Writable;
  err: (s: string) => void;
  /** Tests give a fake Core. */
  rpc?: () => Promise<Rpc>;
  version?: string;
  /** Wait before the one retry after a lost connection (default 1000). */
  retryMs?: number;
}

const PROTOCOL = "2025-06-18";

/** The Harness's own tools for working with its agents. */
const AGENT_TOOLS = [
  {
    name: "harness_agents",
    title: "Harness agents",
    description: "Lists the agents in T3Lab Harness (the Assistant and the external agents that are on, such as Codex or Claude Code) with their ids, to give one a task with harness_ask_agent.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "harness_ask_agent",
    title: "Ask a Harness agent",
    description: "Gives an agent in T3Lab Harness a task and returns its answer. It runs in a chat of the Harness that the user can follow; that chat's permission mode decides which changes ask the user there. Pass conversationId from an earlier answer to continue that chat. If it is still running when the wait ends, call harness_agent_result later.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "The task or question" },
        agentId: { type: "string", description: "An id from harness_agents; the Assistant when left out" },
        conversationId: { type: "string", description: "Continue this chat (from an earlier answer)" },
        waitSeconds: { type: "integer", minimum: 0, maximum: 600, description: "How long to wait for the answer (default 120)" },
      },
      required: ["message"],
      additionalProperties: false,
    },
  },
  {
    name: "harness_agent_result",
    title: "Result of a Harness agent",
    description: "The answer of a task given with harness_ask_agent that was still running.",
    inputSchema: { type: "object", properties: { conversationId: { type: "string" }, runId: { type: "string" } }, required: ["conversationId", "runId"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
] as const;

type JsonRpc = { jsonrpc: "2.0"; id?: number | string | null; method?: string; params?: Record<string, unknown> };
const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], isError });

export function runMcp(io: McpIo): Promise<number> {
  let rpc: Rpc | undefined;
  let client = io.env.T3_MCP_CLIENT ?? "";
  const projectId = io.env.T3_PROJECT || undefined;
  /** After a restart the Core has a new port and token: the discovery file has them, an env set by the app that started us does not. */
  const freshEndpoint = () => {
    try {
      return findEndpoint({ ...io.env, T3_CORE_PORT: undefined, T3_CORE_TOKEN: undefined });
    } catch {
      return findEndpoint(io.env);
    }
  };
  const core = async (fresh: boolean): Promise<Rpc> => {
    if (!rpc) {
      rpc = await (io.rpc ?? (async () => connect(fresh ? freshEndpoint() : findEndpoint(io.env))))();
    }
    return rpc;
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /**
   * A call to the Core. A lost connection is opened again: when the Core cannot be reached, or the
   * call was never sent on the closed connection, it is tried once more after a second with the
   * endpoint read again. A call that was already sent when the connection closed is not repeated
   * (a write might have run), unless it only reads (`readOnly`): then sending it again is safe.
   */
  const call = async <T>(f: (r: Rpc) => Promise<T>, readOnly = false): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      let r: Rpc;
      try {
        r = await core(attempt > 0);
      } catch (err) {
        rpc = undefined;
        if (err instanceof CoreUnreachable && attempt === 0) {
          await wait(io.retryMs ?? 1000);
          continue;
        }
        throw err;
      }
      try {
        return await f(r);
      } catch (err) {
        if (err instanceof CoreUnreachable) {
          r.close();
          rpc = undefined;
          if ((readOnly || err instanceof CoreNotSent) && attempt === 0) {
            await wait(io.retryMs ?? 1000);
            continue;
          }
        }
        throw err;
      }
    }
  };
  const send = (m: unknown) => io.stdout.write(`${JSON.stringify(m)}\n`);
  const reply = (id: JsonRpc["id"], result: unknown) => send({ jsonrpc: "2.0", id, result });
  const fail = (id: JsonRpc["id"], code: number, message: string) => send({ jsonrpc: "2.0", id, error: { code, message } });

  const listTools = async () => {
    const tools: ToolInfo[] = await call((r) => r.call("tools.list", {}), true);
    return [
      ...AGENT_TOOLS,
      ...tools.map((t) => ({
        name: t.id,
        title: t.title ?? `${t.server}.${t.name}`,
        description: `${t.description}${t.risk === "read" ? "" : " (Changes data: the user approves it in T3Lab Harness.)"}`,
        inputSchema: t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object" },
        annotations: { readOnlyHint: t.risk === "read", destructiveHint: t.risk === "destructive" },
      })),
    ];
  };

  const callTool = async (name: string, args: Record<string, unknown>) => {
    const who = client || "Another app";
    if (name === "harness_agents") {
      const agents: AgentDescriptor[] = await call((r) => r.call("agents.list", {}));
      const usable = agents.filter((a) => a.status === "ready");
      return text(usable.map((a) => `${a.id}  ${a.name}${a.description ? ` — ${a.description}` : ""}`).join("\n") || "No agent is ready in T3Lab Harness.");
    }
    if (name === "harness_ask_agent") {
      const message = typeof args.message === "string" ? args.message : "";
      if (!message.trim()) return text("Give the task in `message`.", true);
      const waitMs = Math.min(600, Math.max(0, Number(args.waitSeconds ?? 120))) * 1000;
      const r = await call((c) => c.call("agents.ask", {
        text: message, client: who, waitMs,
        ...(typeof args.agentId === "string" ? { agentId: args.agentId } : {}),
        ...(typeof args.conversationId === "string" ? { conversationId: args.conversationId } : {}),
        ...(projectId ? { projectId } : {}),
      }));
      return askText(r);
    }
    if (name === "harness_agent_result") {
      const r = await call((c) => c.call("agents.result", { conversationId: String(args.conversationId ?? ""), runId: String(args.runId ?? "") }));
      return askText(r);
    }
    const r = await call((c) => c.call("tools.call", { toolId: name, args, client: who, ...(projectId ? { projectId } : {}) }));
    return text(r.text, r.isError);
  };

  const handle = async (m: JsonRpc) => {
    if (!m.method) return; // a response to nothing we sent
    const id = m.id;
    const notification = id === undefined || id === null;
    try {
      switch (m.method) {
        case "initialize": {
          const info = m.params?.clientInfo as { name?: string } | undefined;
          if (!client && info?.name) client = info.name.slice(0, 60);
          return reply(id, {
            protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : PROTOCOL,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "t3lab-harness", title: "T3Lab Harness", version: io.version ?? "0.1.0" },
            instructions: "T3Lab Harness tools for BIM work (Revit, AutoCAD, PDF drawing sets, knowledge bases, PDF export) and its agents. Read tools run at once; tools that change data follow the permission mode of the chat in the T3Lab app: some run at once, others wait for the user's approval. To hand work to another agent (Codex, Claude Code, the Assistant), call harness_agents, then harness_ask_agent.",
          });
        }
        case "ping":
          return reply(id, {});
        case "tools/list":
          return reply(id, { tools: await listTools() });
        case "tools/call": {
          const name = String(m.params?.name ?? "");
          const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
          try {
            return reply(id, await callTool(name, args));
          } catch (err) {
            // Tool failures are results the model can read, not protocol errors.
            return reply(id, text(err instanceof Error ? err.message : String(err), true));
          }
        }
        default:
          if (!notification) fail(id, -32601, `Method not found: ${m.method}`);
      }
    } catch (err) {
      if (!notification) fail(id, -32603, err instanceof Error ? err.message : String(err));
    }
  };

  return new Promise((resolve) => {
    let buf = "";
    io.stdin.setEncoding?.("utf8");
    io.stdin.on("data", (chunk: string | Buffer) => {
      buf += String(chunk);
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: JsonRpc;
        try {
          msg = JSON.parse(line) as JsonRpc;
        } catch {
          send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
          continue;
        }
        void handle(msg);
      }
    });
    io.stdin.on("end", () => {
      rpc?.close();
      resolve(0);
    });
  });
}

function askText(r: { conversationId: string; runId: string; status: string; text: string; error?: string }) {
  const ref = `(conversationId: ${r.conversationId}, runId: ${r.runId})`;
  if (r.status === "running") return text(`Still running in T3Lab Harness. Call harness_agent_result with ${ref} later.`);
  if (r.status === "failed") return text(`The agent's run failed: ${r.error ?? "unknown error"} ${ref}`, true);
  if (r.status === "cancelled") return text(`The run was stopped in T3Lab Harness. ${ref}`, true);
  return text(`${r.text || "(The agent finished without a text answer.)"}\n\n${ref}`);
}
