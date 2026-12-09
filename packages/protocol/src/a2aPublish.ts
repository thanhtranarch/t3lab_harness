/**
 * Publishing Harness agents over A2A (docs/architecture.md 5.1, 9.8): the server side of the A2A
 * client in a2a.ts, on the same A2A 1.0 JSON-RPC binding (SendMessage, SendStreamingMessage with
 * SSE, GetTask, CancelTask), the same Agent Card shape and the same `A2A-Version: 1.0` header.
 *
 * Off by default. The user picks which agents to publish and makes API keys for the callers
 * (shown once, stored as SHA-256, revocable, with a rate limit and a cap on running tasks). A
 * call runs with the agent's mode, never looser than Ask and the IT policy's maxMode; Read-only
 * is the default. Pure: no network.
 */
import { z } from "zod";
import { A2A_BINDING, A2A_PROTOCOL_VERSION, A2A_WELL_KNOWN_PATH, type A2aAgentCard } from "./a2a.js";
import { capMode, type PermissionMode, type PermissionPolicy, type PermissionVerdict } from "./permissions.js";
import type { ToolRisk } from "./tools.js";

/** Every published agent lives under this path: `/a2a/<id>/rpc` and `/a2a/<id>/.well-known/agent-card.json`. */
export const A2A_PUBLISH_PREFIX = "/a2a/";
/** The prefix of a caller's API key. */
export const A2A_CALLER_KEY_PREFIX = "t3a_";
export const A2A_PUBLISH_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Agents a published entry may run. The native Assistant only for now (no presets exist on main). */
export const A2A_PUBLISHABLE_AGENTS = ["native"] as const;
/** Largest JSON-RPC request body the server reads. */
export const A2A_MAX_REQUEST_BYTES = 1_000_000;
/** Longest message text a caller may send (characters). */
export const A2A_MAX_MESSAGE_CHARS = 100_000;
export const A2A_KEY_DEFAULTS = { perMinute: 20, maxConcurrent: 2 } as const;

/**
 * The modes a published agent may use. Never Auto-approve writes: a remote caller's writes
 * always wait for the user at the PC (or are denied in Read-only).
 */
export const A2aPublishModeSchema = z.enum(["read-only", "ask"]);
export type A2aPublishMode = z.infer<typeof A2aPublishModeSchema>;

/** One agent the user published (a2a-publish.json). */
export const PublishedAgentSchema = z.object({
  id: z.string().regex(A2A_PUBLISH_ID_RE, "lower-case letters, digits and hyphens"),
  /** The Harness agent that answers. */
  agentId: z.enum(A2A_PUBLISHABLE_AGENTS),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).default(""),
  /** The model of the native agent (from the live model list; never hard-coded). */
  accountId: z.string().min(1).max(100),
  model: z.string().min(1).max(200),
  mode: A2aPublishModeSchema.default("read-only"),
  /** The project whose instructions, knowledge and folder the runs use; a project of its own when left out. */
  projectId: z.string().max(100).optional(),
  enabled: z.boolean().default(true),
});
export type PublishedAgent = z.infer<typeof PublishedAgentSchema>;

export const A2aPublishSettingsSchema = z.object({
  /** The master switch. Off by default. */
  enabled: z.boolean().default(false),
  agents: z.array(PublishedAgentSchema).max(20).default([]),
});
export type A2aPublishSettings = z.infer<typeof A2aPublishSettingsSchema>;

/** A caller's key as the UI sees it: never the key, only its first characters. */
export interface A2aCallerKey {
  id: string;
  name: string;
  /** `t3a_ab12…`, to recognise it. */
  prefix: string;
  /** Published agents this key may call; empty means every published agent. */
  agentIds: string[];
  perMinute: number;
  maxConcurrent: number;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

/** One remote call, for the audit list (no message text). */
export interface A2aAuditEntry {
  id: number;
  ts: string;
  keyId?: string;
  keyName?: string;
  agentId?: string;
  /** SendMessage, SendStreamingMessage, GetTask, CancelTask, card, or "refused". */
  method: string;
  taskId?: string;
  /** The task's state at the end of the call, or the refusal. */
  outcome: string;
  inputTokens?: number;
  outputTokens?: number;
  /** The caller's address. */
  address: string;
  durationMs?: number;
  /** Length of the caller's message (never its text). */
  chars?: number;
  /** Why it was refused or failed, masked. */
  error?: string;
}

/** What Connections → AI services → Agents → Publish shows. */
export interface A2aPublishStatus {
  settings: A2aPublishSettings;
  /** The IT policy allows publishing (a2aPublish is not "off"). */
  allowed: boolean;
  keys: A2aCallerKey[];
  /** Where callers reach the agents: this PC (loopback) and, when Wi-Fi access is on, the LAN address. */
  endpoints: { where: "this-pc" | "lan" | "tailscale"; base: string }[];
  /** Tasks running now. */
  running: number;
}

export const A2aPublishRequestSchemas = {
  /** The publish settings, keys and endpoints. UI only. */
  "a2aPublish.status": z.object({}),
  /** The master switch. UI only; refused when the IT policy turns publishing off. */
  "a2aPublish.setEnabled": z.object({ enabled: z.boolean() }),
  /** Adds or replaces a published agent. UI only. */
  "a2aPublish.saveAgent": z.object({ agent: PublishedAgentSchema }),
  "a2aPublish.removeAgent": z.object({ id: z.string().regex(A2A_PUBLISH_ID_RE) }),
  /** Makes a caller key. The key is in the answer once and never again. UI only. */
  "a2aPublish.createKey": z.object({
    name: z.string().trim().min(1).max(60),
    agentIds: z.array(z.string().regex(A2A_PUBLISH_ID_RE)).max(20).default([]),
    perMinute: z.number().int().min(1).max(600).default(A2A_KEY_DEFAULTS.perMinute),
    maxConcurrent: z.number().int().min(1).max(10).default(A2A_KEY_DEFAULTS.maxConcurrent),
  }),
  /** Revokes a key at once: its running tasks are cancelled. UI only. */
  "a2aPublish.revokeKey": z.object({ id: z.string().min(1).max(60) }),
  /** The last remote calls. UI only. */
  "a2aPublish.audit": z.object({ limit: z.number().int().min(1).max(500).default(50) }),
} as const;

export interface A2aPublishResults {
  "a2aPublish.status": A2aPublishStatus;
  "a2aPublish.setEnabled": A2aPublishStatus;
  "a2aPublish.saveAgent": A2aPublishStatus;
  "a2aPublish.removeAgent": A2aPublishStatus;
  "a2aPublish.createKey": { key: string; caller: A2aCallerKey };
  "a2aPublish.revokeKey": { ok: boolean };
  "a2aPublish.audit": A2aAuditEntry[];
}

// ---------- Pure helpers ----------

/** The path of a published agent's card and of its JSON-RPC endpoint. */
export const a2aPublishCardPath = (id: string) => `${A2A_PUBLISH_PREFIX}${id}${A2A_WELL_KNOWN_PATH}`;
export const a2aPublishRpcPath = (id: string) => `${A2A_PUBLISH_PREFIX}${id}/rpc`;

/** `/a2a/<id>/rpc` → { id, kind: "rpc" }; `/a2a/<id>/.well-known/agent-card.json` → card; the root well-known → card of the first agent. */
export function parsePublishPath(path: string): { kind: "rpc" | "card"; id?: string } | undefined {
  if (path === A2A_WELL_KNOWN_PATH) return { kind: "card" };
  if (!path.startsWith(A2A_PUBLISH_PREFIX)) return undefined;
  const rest = path.slice(A2A_PUBLISH_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash < 1) return undefined;
  const id = rest.slice(0, slash);
  if (!A2A_PUBLISH_ID_RE.test(id)) return undefined;
  const tail = rest.slice(slash);
  if (tail === "/rpc") return { kind: "rpc", id };
  if (tail === A2A_WELL_KNOWN_PATH) return { kind: "card", id };
  return undefined;
}

/** A published id from a name: `spec-reader`. */
export const a2aPublishSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "agent";

/** The security scheme name in the card. */
export const A2A_PUBLISH_SCHEME = "harnessKey";

/**
 * The Agent Card of a published agent (spec 4.4), at `base` (`http://192.168.1.20:47382`). It
 * names one JSONRPC 1.0 interface and a bearer key, and holds nothing about the PC or the model.
 */
export function publishedAgentCard(a: Pick<PublishedAgent, "id" | "name" | "description" | "mode">, base: string, version: string): A2aAgentCard {
  const writes = a.mode === "ask" ? "Tools that change files or the Revit model wait for approval by the user at the PC." : "Read-only: tools that change files or models are not used.";
  return {
    name: a.name,
    description: `${a.description ? `${a.description} ` : ""}A T3Lab Harness agent. ${writes}`.trim(),
    supportedInterfaces: [{ url: `${base}${a2aPublishRpcPath(a.id)}`, protocolBinding: A2A_BINDING, protocolVersion: A2A_PROTOCOL_VERSION }],
    provider: { organization: "T3Lab Harness" },
    version,
    capabilities: { streaming: true, pushNotifications: false, extendedAgentCard: false },
    securitySchemes: { [A2A_PUBLISH_SCHEME]: { httpAuthSecurityScheme: { scheme: "Bearer", description: "An API key made in T3Lab Harness (Connections → AI services → Agents → Publish)." } } },
    securityRequirements: [{ schemes: { [A2A_PUBLISH_SCHEME]: { list: [] } } }],
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain"],
    skills: [{ id: "chat", name: a.name, description: a.description || "Answers questions with the T3Lab Harness tools and knowledge of its project.", tags: ["bim", "t3lab"] }],
  };
}

/**
 * The mode a remote call runs with: the published agent's mode, capped by the user's default
 * mode and by the IT policy. Never looser than Ask.
 */
export function publishMode(mode: A2aPublishMode, userDefault: PermissionMode, policy?: PermissionPolicy): A2aPublishMode {
  const m = capMode(capMode(mode, { maxMode: userDefault }), policy);
  return m === "read-only" ? "read-only" : "ask";
}

/**
 * The verdict for a tool call in a run a remote caller started, on top of the ordinary one:
 * reads run as usual (a deny rule still stops them); Hub tools are not offered to remote callers;
 * in Read-only every other call is denied; in Ask every other call asks the user at the PC, even
 * when a rule, a change set or a mode would let it run without asking.
 */
export function remoteCallVerdict(v: PermissionVerdict, call: { risk: ToolRisk; selfApproval?: boolean }, mode: A2aPublishMode): PermissionVerdict {
  if (call.selfApproval) return { decision: "deny", source: "mode", reason: "A remote caller (A2A) cannot use Hub tools (other agents, pipelines, memories, questions)." };
  if (call.risk === "read") return v;
  if (mode === "read-only") return { decision: "deny", source: "mode", reason: "A remote caller (A2A) runs this agent read-only: only tools that read run." };
  if (v.decision === "deny") return v;
  return { decision: "ask", source: "mode", reason: "A remote caller (A2A) asked for this: it waits for your approval at the PC." };
}

/** Simple rate limit: at most `perMinute` calls in any 60 seconds. Returns ms to wait, or 0. */
export function rateLimitWait(times: number[], now: number, perMinute: number): number {
  const recent = times.filter((t) => t > now - 60_000);
  if (recent.length < perMinute) return 0;
  return Math.max(1, recent[recent.length - perMinute]! + 60_000 - now);
}
