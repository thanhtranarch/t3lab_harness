/**
 * The Hub's MCP server (5.4) on its own loopback listener. External agents start
 * `t3lab hub` as a stdio MCP server (it is in their ACP session/new); the relay sends
 * each MCP message as one WebSocket frame here, with the session's Hub token. The MCP
 * protocol itself is the official SDK's Server on a small WebSocket transport.
 *
 * Its own port, apart from the UI / CLI / device listener: only Hub tokens open it, and
 * a Hub token opens nothing else.
 */
import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, JSONRPCMessageSchema, ListToolsRequestSchema, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { HUB_SERVER_NAME, HUB_TOOLS } from "@t3lab/protocol";
import { WebSocketServer, type WebSocket } from "ws";
import { KNOWLEDGE_SEARCH_DEF } from "../tools/knowledge.js";
import type { Hub } from "./hub.js";
import { HUB_ARTIFACT_TOOL_DEFS, HUB_TOOL_DEFS } from "./tools.js";
import { SKILL_PROPOSE_DEF } from "../tools/skillsTool.js";

/** MCP over one WebSocket: one JSON-RPC message per text frame. */
class WsTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  constructor(private readonly ws: WebSocket) {}

  async start(): Promise<void> {
    this.ws.on("message", (data) => {
      try {
        this.onmessage?.(JSONRPCMessageSchema.parse(JSON.parse(String(data))));
      } catch (err) {
        this.onerror?.(err instanceof Error ? err : new Error(String(err)));
      }
    });
    this.ws.on("close", () => this.onclose?.());
    this.ws.on("error", (e) => this.onerror?.(e));
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(message));
  }

  async close(): Promise<void> {
    this.ws.close();
  }
}

/**
 * The Hub tools as an MCP client sees them, in HUB_TOOLS order. knowledge_search is the knowledge tool's schema; artifact_* are the artifacts tools.
 * A name with no definition yet (plan_propose until N03b) is left out.
 */
function mcpTools(): { name: string; title?: string; description: string; inputSchema: { type: "object"; [k: string]: unknown } }[] {
  const defs = HUB_TOOLS.flatMap((name) => {
    const def =
      name === "knowledge_search" ? { ...KNOWLEDGE_SEARCH_DEF, name }
      : name === "skill_propose" ? { ...SKILL_PROPOSE_DEF, name }
      : (HUB_TOOL_DEFS.find((t) => t.name === name) ?? HUB_ARTIFACT_TOOL_DEFS.find((t) => t.name === name));
    return def ? [def] : [];
  });
  return defs.map((t) => ({ name: t.name, ...(t.title ? { title: t.title } : {}), description: t.description, inputSchema: t.inputSchema as { type: "object" } }));
}

export interface HubListener {
  port: number;
  close(): Promise<void>;
}

function tokenOf(req: IncomingMessage): string {
  const url = new URL(req.url ?? "/", "http://localhost");
  const auth = req.headers.authorization;
  return url.searchParams.get("token") ?? (auth?.startsWith("Bearer ") ? auth.slice(7) : "");
}

/** Starts the Hub listener on 127.0.0.1 (a free port unless one is given). */
export async function startHubListener(hub: Hub, version: string, port = 0): Promise<HubListener> {
  const http: HttpServer = createServer((_req, res) => res.writeHead(404).end());
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const tools = mcpTools();

  http.on("upgrade", (req, socket, head) => {
    const token = tokenOf(req);
    if (new URL(req.url ?? "/", "http://localhost").pathname !== "/hub" || !token || !hub.knows(token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, token));
  });

  wss.on("connection", (ws: WebSocket, token: string) => {
    const server = new Server({ name: HUB_SERVER_NAME, title: "T3Lab Harness Hub", version }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
    server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
      const r = await hub.callFromMcp(token, req.params.name, req.params.arguments ?? {}, extra.signal);
      return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
    });
    void server.connect(new WsTransport(ws));
  });

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(port, "127.0.0.1", () => resolve());
  });
  return {
    port: (http.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        http.close(() => resolve());
      }),
  };
}
