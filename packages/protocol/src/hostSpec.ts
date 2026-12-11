/**
 * Host descriptors (roadmap/y-host-adapter.md): what the Harness needs to reach each T3Lab MCP host.
 * Each MCP repository ships `bridge/t3lab-host.json` in its release, and its installer copies it next
 * to bridge.py (%APPDATA%\<dataDir>\t3lab-host.json). That file is the source of these facts; the
 * copies in hostDescriptors.json are the built-in fallback when no readable file is installed.
 *
 * transport "wire": the host's own TCP wire on 127.0.0.1 (Revit, AutoCAD, SketchUp, Tekla).
 * transport "mcp": only the stdio MCP bridge (Archicad: the bridge talks to Archicad's JSON API itself).
 */
import descriptors from "./hostDescriptors.json" with { type: "json" };

export const HOST_IDS = ["revit", "autocad", "sketchup", "tekla", "archicad"] as const;
export type HostId = (typeof HOST_IDS)[number];

/** Hosts with a TCP wire the Harness can call directly. */
export const WIRE_HOST_IDS = ["revit", "autocad", "sketchup", "tekla"] as const;
export type WireHostId = (typeof WIRE_HOST_IDS)[number];

export interface HostDescriptorWire {
  /** Wire protocol of this release: 0 = no auth token, 1 = token on every request. */
  protocol: number;
  /** What `health` answers as `app`; anything else on the port is not ours. */
  healthApp: string;
  /** The `health` field with the host's own version ("revit", "autocad", "sketchup", "tekla"). */
  hostVersionKey: string;
  /** The `health` field with the open document's name ("active_document"; Tekla: "model"). */
  documentKey: string;
  portMin: number;
  portMax: number;
  /** The auth token file, relative to dataDir; null = the host never asks for one. */
  tokenFile: string | null;
}

export interface HostDescriptor {
  schema: 1;
  id: HostId;
  /** As the UI and the tools name it: "Revit", "AutoCAD", "SketchUp", "Tekla", "Archicad". */
  app: string;
  /** The release's version (one version for every T3Lab MCP). */
  version: string;
  transport: "wire" | "mcp";
  wire: HostDescriptorWire | null;
  /** The host's own API, when the bridge talks to it (Archicad's JSON API). Informational. */
  hostApi?: { kind: string; portMin: number; portMax: number };
  /** Folder under %APPDATA% with bridge.py, the token file and this descriptor. */
  dataDir: string;
  mcp: {
    /** The MCP server name the bridge announces. */
    serverName: string;
    /** File name of the installed bridge, in dataDir. */
    bridge: string;
    /** Environment variable the bridge reads for its agent name (--agent). */
    agentEnv: string;
    /** Environment variable the bridge reads for its queue lane (--lane: person | auto). */
    laneEnv: string;
  };
  /** The argument a tool takes to work in another open document; null = one document per window. */
  documentArg: string | null;
  /** The argument that pins a call to one running window (its port). */
  instanceArg: string;
  /** Tools that run arbitrary code or commands: risk execute. */
  executeTools: string[];
}

const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const ENV_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const DATA_DIR_RE = /^T3Lab[A-Za-z0-9]{1,32}$/;
const isPort = (p: unknown): p is number => typeof p === "number" && Number.isInteger(p) && p >= 1024 && p <= 65535;
const isStr = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);

/** The T3Lab pyRevit extension's ports (48884-48894): never a host of ours. */
const PYREVIT = { min: 48884, max: 48894 };
/** Widest port range a descriptor may name (the hosts use 9, Archicad's own API 21). */
const MAX_RANGE = 32;

/**
 * Checks a parsed t3lab-host.json and returns it typed, or throws with every problem found. `expectId`
 * rejects a file of another host. Unknown fields are dropped. Ports must stay in 1024-65535, at most
 * 32 wide, and off the pyRevit range, so a damaged file cannot send the Harness elsewhere.
 */
export function parseHostDescriptor(raw: unknown, expectId?: HostId): HostDescriptor {
  const bad: string[] = [];
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (o.schema !== 1) bad.push(`schema must be 1 (got ${JSON.stringify(o.schema)})`);
  const id = o.id as HostId;
  if (!HOST_IDS.includes(id)) bad.push(`id must be one of ${HOST_IDS.join(", ")}`);
  else if (expectId && id !== expectId) bad.push(`id is ${id}, expected ${expectId}`);
  if (typeof o.app !== "string" || !o.app.trim() || o.app.length > 40) bad.push("app must be a short name");
  if (typeof o.version !== "string" || !/^\d+(\.\d+)*/.test(o.version)) bad.push("version must be a version number");
  if (o.transport !== "wire" && o.transport !== "mcp") bad.push('transport must be "wire" or "mcp"');
  if (!isStr(o.dataDir, DATA_DIR_RE)) bad.push("dataDir must be a T3Lab* folder name");
  const mcp = (o.mcp && typeof o.mcp === "object" ? o.mcp : {}) as Record<string, unknown>;
  if (!isStr(mcp.serverName, NAME_RE)) bad.push("mcp.serverName must be a name");
  if (!isStr(mcp.bridge, /^[A-Za-z0-9_-]{1,64}\.py$/)) bad.push("mcp.bridge must be a .py file name");
  if (!isStr(mcp.agentEnv, ENV_RE)) bad.push("mcp.agentEnv must be an environment variable name");
  if (!isStr(mcp.laneEnv, ENV_RE)) bad.push("mcp.laneEnv must be an environment variable name");
  if (o.documentArg !== null && !isStr(o.documentArg, NAME_RE)) bad.push("documentArg must be a name or null");
  if (!isStr(o.instanceArg, NAME_RE)) bad.push("instanceArg must be a name");
  if (!Array.isArray(o.executeTools) || !o.executeTools.every((t) => isStr(t, NAME_RE))) bad.push("executeTools must be a list of tool names");
  let wire: HostDescriptorWire | null = null;
  if (o.transport === "wire") {
    const w = (o.wire && typeof o.wire === "object" ? o.wire : null) as Record<string, unknown> | null;
    if (!w) bad.push("wire is required for transport wire");
    else {
      if (w.protocol !== 0 && w.protocol !== 1) bad.push("wire.protocol must be 0 or 1");
      if (!isStr(w.healthApp, NAME_RE)) bad.push("wire.healthApp must be a name");
      if (!isStr(w.hostVersionKey, NAME_RE)) bad.push("wire.hostVersionKey must be a name");
      if (!isStr(w.documentKey, NAME_RE)) bad.push("wire.documentKey must be a name");
      if (!isPort(w.portMin) || !isPort(w.portMax) || w.portMax < w.portMin || w.portMax - w.portMin >= MAX_RANGE) bad.push(`wire ports must be 1024-65535, at most ${MAX_RANGE} wide`);
      else if (w.portMin <= PYREVIT.max && w.portMax >= PYREVIT.min) bad.push("wire ports must not overlap the T3Lab pyRevit ports 48884-48894");
      if (w.tokenFile !== null && w.tokenFile !== "auth_token") bad.push('wire.tokenFile must be "auth_token" or null');
      if (!bad.length)
        wire = { protocol: w.protocol as number, healthApp: w.healthApp as string, hostVersionKey: w.hostVersionKey as string, documentKey: w.documentKey as string, portMin: w.portMin as number, portMax: w.portMax as number, tokenFile: w.tokenFile as string | null };
    }
  } else if (o.wire !== null && o.wire !== undefined) bad.push("wire must be null for transport mcp");
  if (bad.length) throw new Error(`Invalid t3lab-host.json${HOST_IDS.includes(id) ? ` (${id})` : ""}: ${bad.join("; ")}.`);
  const h = o.hostApi as Record<string, unknown> | undefined;
  const hostApi = h && typeof h === "object" && typeof h.kind === "string" && isPort(h.portMin) && isPort(h.portMax) ? { kind: h.kind, portMin: h.portMin, portMax: h.portMax } : undefined;
  return {
    schema: 1,
    id,
    app: (o.app as string).trim(),
    version: o.version as string,
    transport: o.transport as "wire" | "mcp",
    wire,
    ...(hostApi ? { hostApi } : {}),
    dataDir: o.dataDir as string,
    mcp: { serverName: mcp.serverName as string, bridge: mcp.bridge as string, agentEnv: mcp.agentEnv as string, laneEnv: mcp.laneEnv as string },
    documentArg: o.documentArg as string | null,
    instanceArg: o.instanceArg as string,
    executeTools: [...(o.executeTools as string[])],
  };
}

/** The built-in descriptors (hostDescriptors.json), checked when this module loads. */
export const HOST_DESCRIPTORS: Record<HostId, HostDescriptor> = Object.fromEntries(
  HOST_IDS.map((id) => [id, parseHostDescriptor((descriptors as { hosts: Record<string, unknown> }).hosts[id], id)]),
) as Record<HostId, HostDescriptor>;

/** Fixed facts of a host with a TCP wire, as the Harness's wire client uses them. */
export interface WireHostSpec {
  id: WireHostId;
  app: string;
  healthApp: string;
  portMin: number;
  portMax: number;
  /** Folder under %APPDATA% with the auth token. */
  dataDir: string;
  /** The auth token file name in dataDir; null = never sent. */
  tokenFile: string | null;
  hostVersionKey: string;
  documentKey: string;
  documentArg: string | null;
  executeTools: string[];
}

/** A wire host's spec from its descriptor; throws for a host without a wire (Archicad). */
export function wireHostSpec(d: HostDescriptor): WireHostSpec {
  if (d.transport !== "wire" || !d.wire || !(WIRE_HOST_IDS as readonly string[]).includes(d.id)) throw new Error(`${d.app} has no TCP wire (transport ${d.transport}).`);
  return {
    id: d.id as WireHostId,
    app: d.app,
    healthApp: d.wire.healthApp,
    portMin: d.wire.portMin,
    portMax: d.wire.portMax,
    dataDir: d.dataDir,
    tokenFile: d.wire.tokenFile,
    hostVersionKey: d.wire.hostVersionKey,
    documentKey: d.wire.documentKey,
    documentArg: d.documentArg,
    executeTools: [...d.executeTools],
  };
}

/** Built-in wire specs of the four wire hosts. */
export const WIRE_HOSTS: Record<WireHostId, WireHostSpec> = Object.fromEntries(WIRE_HOST_IDS.map((id) => [id, wireHostSpec(HOST_DESCRIPTORS[id])])) as Record<WireHostId, WireHostSpec>;

/**
 * Environment for starting a host's MCP bridge for one lane and agent: the bridge reads them as its
 * --lane / --agent (lane "auto" lets a person working in the host go first; J.3.5). The agent name is
 * cut to 64 characters as the bridges do.
 */
export function hostBridgeEnv(d: HostDescriptor, o: { lane: "person" | "auto"; agent?: string }): Record<string, string> {
  return { [d.mcp.laneEnv]: o.lane, ...(o.agent?.trim() ? { [d.mcp.agentEnv]: o.agent.trim().slice(0, 64) } : {}) };
}
