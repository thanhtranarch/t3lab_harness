import type { ToolInfo, ToolServerInfo, ToolSpec } from "@t3lab/protocol";
import type { CallContext, ToolOutput, ToolServer } from "./types.js";

/** Model-facing name: letters, digits, _ and -, at most 64 characters (what Claude and OpenAI accept). */
export function toolId(server: string, name: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${clean(server)}__${clean(name)}`.slice(0, 64);
}

/**
 * Built-in servers whose results carry outside content (PDF text, documents, web pages, cloud
 * data, add-in text): after one such result a run is "tainted" (9.5). MCP servers always are.
 */
const EXTERNAL_CONTENT_SERVERS = new Set(["drawings", "pdf", "tables", "knowledge", "aps", "clash", "revit", "autocad"]);

/** All tool servers behind one interface for the Orchestrator. */
export class ToolHost {
  private readonly servers = new Map<string, ToolServer>();

  add(server: ToolServer): void {
    this.servers.set(server.id, server);
  }

  has(id: string): boolean {
    return this.servers.has(id);
  }

  get(id: string): ToolServer | undefined {
    return this.servers.get(id);
  }

  /** Stops a server and takes its tools away. */
  async remove(id: string): Promise<boolean> {
    const s = this.servers.get(id);
    if (!s) return false;
    this.servers.delete(id);
    await s.stop();
    return true;
  }

  async startAll(): Promise<void> {
    await Promise.all([...this.servers.values()].map((s) => s.start()));
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.servers.values()].map((s) => s.stop()));
  }

  serverInfo(): ToolServerInfo[] {
    return [...this.servers.values()].map((s) => s.info());
  }

  list(): ToolInfo[] {
    const out: ToolInfo[] = [];
    for (const s of this.servers.values()) {
      for (const t of s.listTools()) {
        const external = t.externalContent || s.kind !== "builtin" || EXTERNAL_CONTENT_SERVERS.has(s.id);
        out.push({
          id: toolId(s.id, t.name), server: s.id, name: t.name, ...(t.title ? { title: t.title } : {}), description: t.description, inputSchema: t.inputSchema, risk: t.risk,
          ...(t.staged ? { staged: true } : {}), ...(t.hostReview ? { hostReview: true } : {}), ...(t.webStaged ? { webStaged: true } : {}), ...(t.selfApproval ? { selfApproval: true } : {}), ...(t.cliAsk ? { cliAsk: true } : {}),
          ...(t.hostScope ? { hostScope: t.hostScope } : {}), ...(t.unannotated ? { unannotated: true } : {}), ...(t.untrusted ? { untrusted: true } : {}), ...(t.fileWrite ? { fileWrite: t.fileWrite } : {}), ...(external ? { externalContent: true } : {}),
        });
      }
    }
    return out;
  }

  specs(): ToolSpec[] {
    return this.list().map((t) => ({ name: t.id, description: t.description || t.title || t.name, inputSchema: t.inputSchema }));
  }

  find(id: string): ToolInfo | undefined {
    return this.list().find((t) => t.id === id);
  }

  async call(id: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const t = this.find(id);
    if (!t) return { text: `Unknown tool: ${id}`, isError: true };
    try {
      return await this.servers.get(t.server)!.call(t.name, args, ctx);
    } catch (err) {
      return { text: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
}
