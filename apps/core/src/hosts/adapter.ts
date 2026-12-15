/**
 * One way to reach any T3Lab host (roadmap/u-host-adapter.md): a HostAdapter holds the host's
 * descriptor and a transport. Revit, AutoCAD, SketchUp and Tekla speak the TCP wire (WireTransport,
 * over HostClient); Archicad has no wire, so its MCP bridge is the transport (McpTransport). Callers
 * pass lane and agent on every call and never see which transport answers.
 */
import { HOST_DESCRIPTORS, WIRE_HOST_IDS, hostBridgeEnv, wireHostSpec, type HostAddinInstance, type HostDescriptor, type HostId, type WireHostId } from "@t3lab/protocol";
import { HostAddinError, HostClient, type HostClientOptions, type HostLane, type WireCallResult, type WireTool } from "./client.js";
import { parseHostStatus, STATUS_TOOLS, type McpHostStatus } from "./mcpPreview.js";

export interface HostCallOptions {
  /** The add-in's queue lane: "person" for a chat, "auto" for a scheduled run. */
  lane: HostLane;
  /** Who calls, shown in the host's Agent Cursors bar (cut to 64 characters). */
  agent?: string;
  /** Instance (port) to use when several windows run; wire hosts only. */
  port?: number;
  timeoutMs?: number;
  /** Refuse, sending nothing, when the instance does not list this capability (wire hosts only). */
  capability?: string;
}

export interface HostTransport {
  readonly kind: "wire" | "mcp";
  /** Running instances; an MCP transport reports none (the bridge finds its host itself). */
  scan(): Promise<HostAddinInstance[]>;
  listTools(o?: { port?: number }): Promise<WireTool[]>;
  call(name: string, args: Record<string, unknown>, o: HostCallOptions): Promise<WireCallResult & { instance?: HostAddinInstance }>;
}

/** The wire: one HostClient per host. */
export class WireTransport implements HostTransport {
  readonly kind = "wire" as const;
  readonly client: HostClient<WireHostId>;

  constructor(readonly descriptor: HostDescriptor, o: Omit<HostClientOptions, "spec"> = {}) {
    const spec = wireHostSpec(descriptor);
    this.client = new HostClient<WireHostId>(spec.id, { ...o, spec });
  }

  scan(): Promise<HostAddinInstance[]> {
    return this.client.scan();
  }

  async listTools(o: { port?: number } = {}): Promise<WireTool[]> {
    return this.client.listTools((await this.client.pick(o.port)).port);
  }

  call(name: string, args: Record<string, unknown>, o: HostCallOptions) {
    return this.client.callTool(name, args, {
      lane: o.lane,
      ...(o.agent ? { agent: o.agent } : {}),
      ...(o.port !== undefined ? { port: o.port } : {}),
      ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
      ...(o.capability ? { capability: o.capability } : {}),
    });
  }
}

/** An MCP client of one running bridge (the MCP SDK's Client fits; tests pass a fake). */
export interface HostMcpClient {
  listTools(): Promise<{ tools: WireTool[] }>;
  callTool(p: { name: string; arguments: Record<string, unknown> }, o?: { timeout?: number }): Promise<WireCallResult>;
  close?(): Promise<void>;
}

/** Starts the host's bridge.py with these extra environment variables and connects to it. */
export type HostMcpClientFactory = (env: Record<string, string>) => Promise<HostMcpClient>;

/**
 * The host's own MCP bridge as transport. A running bridge reads lane and agent once, from its
 * environment, so there is one bridge per lane and agent, started on first use and kept.
 *
 * Review before apply (review.ts): a call that needs a capability (the dry run, Apply with its token,
 * Preview again) reads the bridge's status first (`health` or `get_status`, K.3 rule 1) and sends
 * nothing unless it lists the capability. Those calls go to one bridge per lane, started without an
 * agent, so the bridge process that made a preview token is the one that redeems it.
 */
export class McpTransport implements HostTransport {
  readonly kind = "mcp" as const;
  private readonly clients = new Map<string, Promise<HostMcpClient>>();
  private status: McpHostStatus | undefined;

  constructor(readonly descriptor: HostDescriptor, private readonly connect: HostMcpClientFactory) {}

  private client(lane: HostLane, agent?: string): Promise<HostMcpClient> {
    const env = hostBridgeEnv(this.descriptor, { lane, ...(agent ? { agent } : {}) });
    const key = JSON.stringify(env);
    let c = this.clients.get(key);
    if (!c) {
      c = this.connect(env);
      this.clients.set(key, c);
      // A bridge that failed to start is not kept: the next call tries again.
      c.catch(() => this.clients.delete(key));
    }
    return c;
  }

  async scan(): Promise<HostAddinInstance[]> {
    return [];
  }

  async listTools(): Promise<WireTool[]> {
    const r = await (await this.client("person")).listTools();
    return Array.isArray(r?.tools) ? r.tools.filter((t) => t && typeof t.name === "string") : [];
  }

  /** The bridge's last status answer (capabilities, open document); undefined before the first read or without a status tool. */
  lastStatus(): McpHostStatus | undefined {
    return this.status;
  }

  /** Reads the bridge's status again. No status tool, an error or no answer: undefined (no capabilities). */
  async readStatus(lane: HostLane = "person"): Promise<McpHostStatus | undefined> {
    const c = await this.client(lane);
    let name: string | undefined;
    try {
      const tools = (await c.listTools())?.tools ?? [];
      name = STATUS_TOOLS.find((n) => tools.some((t) => t?.name === n));
    } catch {
      name = undefined;
    }
    try {
      this.status = name ? parseHostStatus(await c.callTool({ name, arguments: {} })) : undefined;
    } catch {
      this.status = undefined;
    }
    return this.status;
  }

  async call(name: string, args: Record<string, unknown>, o: HostCallOptions) {
    if (o.capability) {
      const s = await this.readStatus(o.lane);
      if (!s?.capabilities.includes(o.capability)) throw new HostAddinError("no_capability", `The T3Lab ${this.descriptor.app} bridge does not offer "${o.capability}"${s ? "" : " (its status could not be read)"}. Nothing was run.`);
      const c = await this.client(o.lane);
      return c.callTool({ name, arguments: args }, o.timeoutMs !== undefined ? { timeout: o.timeoutMs } : undefined);
    }
    const c = await this.client(o.lane, o.agent);
    return c.callTool({ name, arguments: args }, o.timeoutMs !== undefined ? { timeout: o.timeoutMs } : undefined);
  }

  /** Closes every bridge it started. */
  async close(): Promise<void> {
    const all = [...this.clients.values()];
    this.clients.clear();
    await Promise.all(all.map(async (p) => (await p.catch(() => undefined))?.close?.()));
  }
}

export interface HostAdapter {
  readonly id: HostId;
  readonly descriptor: HostDescriptor;
  readonly transport: HostTransport;
  /** True for a tool that runs arbitrary code or commands (risk execute). */
  isExecuteTool(name: string): boolean;
}

export interface CreateHostAdapterOptions {
  /** Options of the wire client (tests move the ports and the token file). */
  wire?: Omit<HostClientOptions, "spec">;
  /** Needed for a host whose transport is mcp (Archicad). */
  mcp?: HostMcpClientFactory;
}

/** The adapter of one host, with the transport its descriptor names. */
export function createHostAdapter(descriptor: HostDescriptor, o: CreateHostAdapterOptions = {}): HostAdapter {
  let transport: HostTransport;
  if (descriptor.transport === "wire" && (WIRE_HOST_IDS as readonly string[]).includes(descriptor.id)) transport = new WireTransport(descriptor, o.wire);
  else if (descriptor.transport === "mcp") {
    if (!o.mcp) throw new Error(`${descriptor.app} is reached through its MCP bridge; no bridge starter was given.`);
    transport = new McpTransport(descriptor, o.mcp);
  } else throw new Error(`${descriptor.app}: transport ${descriptor.transport} is not available for this host.`);
  const execute = new Set(descriptor.executeTools);
  return { id: descriptor.id, descriptor, transport, isExecuteTool: (name) => execute.has(name) };
}

/** What a wire client offers (the TCP HostClient, or the sample model of the evals). */
export type HostConnection = Pick<HostClient, "id" | "spec" | "scan" | "listTools" | "callTool">;

/** A wire transport over any HostConnection (HostToolServer's older way in; tests and evals use it). */
export class ConnectionTransport implements HostTransport {
  readonly kind = "wire" as const;
  constructor(readonly client: HostConnection) {}

  scan(): Promise<HostAddinInstance[]> {
    return this.client.scan();
  }

  async listTools(o: { port?: number } = {}): Promise<WireTool[]> {
    return this.client.listTools(this.port(o.port));
  }

  private port(p?: number): number {
    if (p === undefined) throw new Error(`${this.client.spec.app}: no instance chosen.`);
    return p;
  }

  call(name: string, args: Record<string, unknown>, o: HostCallOptions) {
    return this.client.callTool(name, args, {
      lane: o.lane,
      ...(o.agent ? { agent: o.agent } : {}),
      ...(o.port !== undefined ? { port: o.port } : {}),
      ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
      ...(o.capability ? { capability: o.capability } : {}),
    });
  }
}

/** An adapter over a ready wire connection; the descriptor's name and execute tools come from the connection's spec. */
export function connectionAdapter(client: HostConnection): HostAdapter {
  const descriptor: HostDescriptor = { ...HOST_DESCRIPTORS[client.id], app: client.spec.app, executeTools: [...(client.spec.executeTools ?? [])] };
  const execute = new Set(descriptor.executeTools);
  return { id: client.id, descriptor, transport: new ConnectionTransport(client), isExecuteTool: (name) => execute.has(name) };
}
