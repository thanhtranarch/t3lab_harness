/**
 * A2A (Agent2Agent) remote agents (docs/architecture.md 5.1, 5.2 "Remote agent").
 *
 * Written against the A2A specification 1.0.0 (a2a-protocol.org/latest/specification, read on
 * 2026-11-30): the Agent Card (4.4, 8), the JSON-RPC binding (9) with PascalCase methods
 * (SendMessage, SendStreamingMessage, GetTask, CancelTask), Server-Sent Events for streaming,
 * the `A2A-Version` header (3.6) and the error codes of 5.4. JSON field names are camelCase and
 * enums are their proto names ("TASK_STATE_COMPLETED", "ROLE_USER"), as 5.5 says.
 *
 * Shared by the Core (client, validation) and the UI (card summary, hints). Pure: no network.
 */
import { z } from "zod";
import { classifyHost, type ServerWhere } from "./servers.js";

/** The protocol version we speak, as sent in the A2A-Version header (Major.Minor, 3.6). */
export const A2A_PROTOCOL_VERSION = "1.0";
/** Well-known place of the Agent Card (spec 8.2 and 14.3). */
export const A2A_WELL_KNOWN_PATH = "/.well-known/agent-card.json";
/** The binding we implement (4.4.6 protocolBinding). */
export const A2A_BINDING = "JSONRPC";
export const A2A_TIMEOUT_DEFAULT_MS = 10 * 60_000;

/** Task states (spec 4.1.3). */
export const A2A_TERMINAL_STATES = ["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"] as const;
export const A2A_INTERRUPTED_STATES = ["TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"] as const;
export const isA2aTerminal = (s: string | undefined): boolean => !!s && (A2A_TERMINAL_STATES as readonly string[]).includes(s);
export const isA2aInterrupted = (s: string | undefined): boolean => !!s && (A2A_INTERRUPTED_STATES as readonly string[]).includes(s);

/** A2A error codes of the JSON-RPC binding (spec 5.4) and the JSON-RPC standard ones (9.5). */
export const A2A_ERRORS: Record<number, string> = {
  [-32700]: "JSONParseError",
  [-32600]: "InvalidRequestError",
  [-32601]: "MethodNotFoundError",
  [-32602]: "InvalidParamsError",
  [-32603]: "InternalError",
  [-32001]: "TaskNotFoundError",
  [-32002]: "TaskNotCancelableError",
  [-32003]: "PushNotificationNotSupportedError",
  [-32004]: "UnsupportedOperationError",
  [-32005]: "ContentTypeNotSupportedError",
  [-32006]: "InvalidAgentResponseError",
  [-32007]: "ExtendedAgentCardNotConfiguredError",
  [-32008]: "ExtensionSupportRequiredError",
  [-32009]: "VersionNotSupportedError",
};

// ---------- Data model (spec 4). Unknown fields are kept and ignored (5.7). ----------

/** A Part holds exactly one of text, raw, url, data (4.1.6). */
export const A2aPartSchema = z
  .object({
    text: z.string().optional(),
    raw: z.string().optional(),
    url: z.string().optional(),
    data: z.unknown().optional(),
    metadata: z.record(z.unknown()).optional(),
    filename: z.string().optional(),
    mediaType: z.string().optional(),
  })
  .passthrough()
  .refine((p) => ["text", "raw", "url", "data"].filter((k) => k in p).length === 1, "a Part must hold exactly one of text, raw, url, data");
export type A2aPart = z.infer<typeof A2aPartSchema>;

export const A2aMessageSchema = z
  .object({
    messageId: z.string().min(1),
    contextId: z.string().optional(),
    taskId: z.string().optional(),
    role: z.string(),
    parts: z.array(A2aPartSchema),
    metadata: z.record(z.unknown()).optional(),
    referenceTaskIds: z.array(z.string()).optional(),
  })
  .passthrough();
export type A2aMessage = z.infer<typeof A2aMessageSchema>;

export const A2aTaskStatusSchema = z.object({ state: z.string(), message: A2aMessageSchema.optional(), timestamp: z.string().optional() }).passthrough();
export type A2aTaskStatus = z.infer<typeof A2aTaskStatusSchema>;

export const A2aArtifactSchema = z
  .object({ artifactId: z.string().min(1), name: z.string().optional(), description: z.string().optional(), parts: z.array(A2aPartSchema).min(1) })
  .passthrough();
export type A2aArtifact = z.infer<typeof A2aArtifactSchema>;

export const A2aTaskSchema = z
  .object({ id: z.string().min(1), contextId: z.string().optional(), status: A2aTaskStatusSchema, artifacts: z.array(A2aArtifactSchema).optional(), history: z.array(A2aMessageSchema).optional() })
  .passthrough();
export type A2aTask = z.infer<typeof A2aTaskSchema>;

export const A2aStatusUpdateSchema = z.object({ taskId: z.string().min(1), contextId: z.string(), status: A2aTaskStatusSchema }).passthrough();
export const A2aArtifactUpdateSchema = z
  .object({ taskId: z.string().min(1), contextId: z.string(), artifact: A2aArtifactSchema, append: z.boolean().optional(), lastChunk: z.boolean().optional() })
  .passthrough();

const exactlyOne = (keys: string[]) => (o: Record<string, unknown>) => keys.filter((k) => o[k] !== undefined).length === 1;

/** One event of a stream (3.2.3): exactly one of task, message, statusUpdate, artifactUpdate. */
export const A2aStreamResponseSchema = z
  .object({ task: A2aTaskSchema.optional(), message: A2aMessageSchema.optional(), statusUpdate: A2aStatusUpdateSchema.optional(), artifactUpdate: A2aArtifactUpdateSchema.optional() })
  .passthrough()
  .refine(exactlyOne(["task", "message", "statusUpdate", "artifactUpdate"]), "a stream event must hold exactly one of task, message, statusUpdate, artifactUpdate");
export type A2aStreamResponse = z.infer<typeof A2aStreamResponseSchema>;

/** The result of SendMessage (9.4.1): a task or a direct message. */
export const A2aSendMessageResponseSchema = z
  .object({ task: A2aTaskSchema.optional(), message: A2aMessageSchema.optional() })
  .passthrough()
  .refine(exactlyOne(["task", "message"]), "the result must hold exactly one of task, message");
export type A2aSendMessageResponse = z.infer<typeof A2aSendMessageResponseSchema>;

// ---------- Agent Card (4.4) ----------

export const A2aInterfaceSchema = z.object({ url: z.string().min(1), protocolBinding: z.string().min(1), protocolVersion: z.string().min(1), tenant: z.string().optional() }).passthrough();
export type A2aInterface = z.infer<typeof A2aInterfaceSchema>;

export const A2aSkillSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    tags: z.array(z.string()),
    examples: z.array(z.string()).optional(),
    inputModes: z.array(z.string()).optional(),
    outputModes: z.array(z.string()).optional(),
  })
  .passthrough();

/** A security scheme holds one of these (4.5.1). */
export const A2aSecuritySchemeSchema = z
  .object({
    apiKeySecurityScheme: z.object({ location: z.string(), name: z.string(), description: z.string().optional() }).passthrough().optional(),
    httpAuthSecurityScheme: z.object({ scheme: z.string(), bearerFormat: z.string().optional(), description: z.string().optional() }).passthrough().optional(),
    oauth2SecurityScheme: z.object({}).passthrough().optional(),
    openIdConnectSecurityScheme: z.object({}).passthrough().optional(),
    mtlsSecurityScheme: z.object({}).passthrough().optional(),
  })
  .passthrough();

export const A2aAgentCardSchema = z
  .object({
    name: z.string().min(1),
    description: z.string(),
    supportedInterfaces: z.array(A2aInterfaceSchema).min(1),
    provider: z.object({ url: z.string().optional(), organization: z.string().optional() }).passthrough().optional(),
    version: z.string(),
    documentationUrl: z.string().optional(),
    capabilities: z.object({ streaming: z.boolean().optional(), pushNotifications: z.boolean().optional(), extendedAgentCard: z.boolean().optional(), extensions: z.array(z.object({ uri: z.string().optional(), required: z.boolean().optional() }).passthrough()).optional() }).passthrough(),
    securitySchemes: z.record(A2aSecuritySchemeSchema).optional(),
    securityRequirements: z.array(z.unknown()).optional(),
    defaultInputModes: z.array(z.string()),
    defaultOutputModes: z.array(z.string()),
    skills: z.array(A2aSkillSchema),
    signatures: z.array(z.unknown()).optional(),
    iconUrl: z.string().optional(),
  })
  .passthrough();
export type A2aAgentCard = z.infer<typeof A2aAgentCardSchema>;

/**
 * Headers the client sets itself on every A2A request (or that HTTP owns): an API key header
 * may not use these names, or it would replace Content-Type, Accept or A2A-Version.
 */
export const A2A_RESERVED_HEADERS = ["content-type", "accept", "a2a-version", "a2a-extensions", "content-length", "transfer-encoding", "connection", "host"] as const;

/** True when a header name is one the A2A client sets itself (any letter case). */
export const isReservedA2aHeader = (name: string): boolean => (A2A_RESERVED_HEADERS as readonly string[]).includes(name.trim().toLowerCase());

/** How we send the key: none, `Authorization: Bearer <key>`, or a named header (an API key scheme in a header). */
export const A2aAuthSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("bearer") }),
  z.object({
    kind: z.literal("apiKey"),
    header: z
      .string()
      .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/, "a header name")
      .refine((h) => !isReservedA2aHeader(h), "a header the A2A client sets itself (Content-Type, Accept, A2A-Version …); use the key header the agent names"),
  }),
]);
export type A2aAuth = z.infer<typeof A2aAuthSchema>;

/** One security scheme of a card, in plain words, and whether we can use it. */
export interface A2aAuthScheme {
  name: string;
  kind: "bearer" | "apiKey" | "basic" | "oauth2" | "openIdConnect" | "mtls" | "other";
  /** apiKey: where the key goes ("header", "query", "cookie") and its name. */
  location?: string;
  header?: string;
  description?: string;
  /** The harness can send it (a bearer token or an API key in a header). */
  usable: boolean;
}

/** What the UI shows about a card, and what is saved with the agent (so nothing is fetched at start). */
export const A2aCardSummarySchema = z.object({
  name: z.string(),
  description: z.string(),
  version: z.string(),
  provider: z.string().optional(),
  documentationUrl: z.string().optional(),
  streaming: z.boolean(),
  pushNotifications: z.boolean(),
  skills: z.array(z.object({ id: z.string(), name: z.string(), description: z.string(), tags: z.array(z.string()) })),
  inputModes: z.array(z.string()),
  outputModes: z.array(z.string()),
  authSchemes: z.array(z.object({ name: z.string(), kind: z.string(), location: z.string().optional(), header: z.string().optional(), description: z.string().optional(), usable: z.boolean() })),
  /** The card names at least one security requirement. */
  authRequired: z.boolean(),
  /** Required extensions the harness does not know: the agent may refuse every request. */
  requiredExtensions: z.array(z.string()),
  signed: z.boolean(),
});
export type A2aCardSummary = z.infer<typeof A2aCardSummarySchema>;

export const A2A_ID_RE = /^a2a-[a-z0-9-]{1,40}$/;

/** A remote agent the user added (a2a-agents.json). The key is never here. */
export const A2aAgentConfigSchema = z.object({
  id: z.string().regex(A2A_ID_RE),
  name: z.string().trim().min(1).max(80),
  type: z.literal("a2a"),
  /** The card the user fetched (the well-known place, or the URL they gave). */
  cardUrl: z.string().url(),
  /** The JSON-RPC 1.x interface picked from the card (8.3.2). Every request goes here only. */
  endpoint: z.object({ url: z.string().url(), protocolVersion: z.string(), tenant: z.string().optional() }),
  auth: A2aAuthSchema.default({ kind: "none" }),
  card: A2aCardSummarySchema,
  /** Off until the user turns it on and accepts the notice. */
  enabled: z.boolean().default(false),
  timeoutMs: z.number().int().min(5_000).max(3_600_000).default(A2A_TIMEOUT_DEFAULT_MS),
  addedAt: z.string().optional(),
});
export type A2aAgentConfig = z.infer<typeof A2aAgentConfigSchema>;

/** What the Test button returns: the card in plain words, or why it cannot be used. */
export interface A2aCardTest {
  ok: boolean;
  /** Plain-words reason when ok is false. */
  error?: string;
  cardUrl?: string;
  card?: A2aCardSummary;
  endpoint?: { url: string; protocolVersion: string; tenant?: string };
  /** Where the endpoint runs (this PC, the office network, the internet). */
  where?: ServerWhere;
  host?: string;
  /** Problems the user should know about before turning it on (http to the internet, a scheme we cannot send). */
  warnings: string[];
}

// ---------- Pure helpers ----------

/**
 * The Agent Card URL for what the user typed. A URL ending in `.json` is taken as the card
 * itself (spec 8.2 "Direct Configuration"); any other URL means the server, whose card is at
 * `/.well-known/agent-card.json` on its origin (8.2 "Well-Known URI").
 */
export function agentCardUrl(input: string): { ok: true; url: string; host: string; where: ServerWhere } | { ok: false; error: string } {
  const text = input.trim();
  if (!text) return { ok: false, error: "Enter the agent's address, for example https://agent.example.com" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "This is not a valid address. Start it with http:// or https://" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "Only http:// and https:// addresses are allowed" };
  if (url.username || url.password) return { ok: false, error: "Do not put a user name or password in the address. Use the key field instead" };
  if (url.hash) return { ok: false, error: "The address cannot have a # part" };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const card = /\.json$/i.test(url.pathname) ? `${url.origin}${url.pathname}${url.search}` : `${url.origin}${A2A_WELL_KNOWN_PATH}`;
  return { ok: true, url: card, host, where: classifyHost(url.hostname) };
}

/** True when a card is the older 0.3 shape (top-level url and protocolVersion, no supportedInterfaces). */
export function isLegacyCard(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const o = raw as Record<string, unknown>;
  return !("supportedInterfaces" in o) && typeof o.url === "string" && typeof o.protocolVersion === "string";
}

/** Major version of "1.0" → 1. */
const major = (v: string) => Number.parseInt(v.split(".")[0] ?? "", 10);

/**
 * The interface to use (8.3.2): the first JSONRPC entry of protocol version 1.x. Entries we do
 * not speak (gRPC, HTTP+JSON, 0.3) are skipped; the error names what the card offers.
 */
export function pickInterface(card: Pick<A2aAgentCard, "supportedInterfaces">): { ok: true; value: A2aInterface } | { ok: false; error: string } {
  const hit = card.supportedInterfaces.find((i) => i.protocolBinding.toUpperCase() === A2A_BINDING && major(i.protocolVersion) === 1);
  if (hit) {
    let u: URL;
    try {
      u = new URL(hit.url);
    } catch {
      return { ok: false, error: `The card's JSONRPC address is not a valid URL: ${hit.url}` };
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: `The card's JSONRPC address must be http:// or https://: ${hit.url}` };
    return { ok: true, value: hit };
  }
  const offered = card.supportedInterfaces.map((i) => `${i.protocolBinding} ${i.protocolVersion}`).join(", ");
  return { ok: false, error: `This agent offers ${offered || "no interface"}. T3Lab Harness speaks A2A ${A2A_PROTOCOL_VERSION} over JSONRPC only.` };
}

/** The card's security schemes in plain words. */
export function authSchemes(card: Pick<A2aAgentCard, "securitySchemes">): A2aAuthScheme[] {
  return Object.entries(card.securitySchemes ?? {}).map(([name, s]): A2aAuthScheme => {
    const description = (Object.values(s).find((v) => v && typeof v === "object" && "description" in (v as object)) as { description?: string } | undefined)?.description;
    const d = description ? { description } : {};
    if (s.httpAuthSecurityScheme) {
      const scheme = s.httpAuthSecurityScheme.scheme.toLowerCase();
      if (scheme === "bearer") return { name, kind: "bearer", usable: true, ...d };
      if (scheme === "basic") return { name, kind: "basic", usable: false, ...d };
      return { name, kind: "other", usable: false, ...d };
    }
    if (s.apiKeySecurityScheme) {
      const loc = s.apiKeySecurityScheme.location.toLowerCase();
      return { name, kind: "apiKey", location: loc, header: s.apiKeySecurityScheme.name, usable: loc === "header", ...d };
    }
    if (s.oauth2SecurityScheme) return { name, kind: "oauth2", usable: false, ...d };
    if (s.openIdConnectSecurityScheme) return { name, kind: "openIdConnect", usable: false, ...d };
    if (s.mtlsSecurityScheme) return { name, kind: "mtls", usable: false, ...d };
    return { name, kind: "other", usable: false, ...d };
  });
}

/** The auth setting that fits a card best: the first usable scheme, else none. */
export function defaultAuth(schemes: A2aAuthScheme[]): A2aAuth {
  const s = schemes.find((x) => x.usable);
  if (!s) return { kind: "none" };
  return s.kind === "apiKey" && s.header ? { kind: "apiKey", header: s.header } : { kind: "bearer" };
}

export function summarizeCard(card: A2aAgentCard): A2aCardSummary {
  const schemes = authSchemes(card);
  return {
    name: card.name.slice(0, 200),
    description: card.description.slice(0, 2000),
    version: card.version.slice(0, 60),
    ...(card.provider?.organization ? { provider: card.provider.organization.slice(0, 120) } : {}),
    ...(card.documentationUrl ? { documentationUrl: card.documentationUrl.slice(0, 500) } : {}),
    streaming: card.capabilities.streaming === true,
    pushNotifications: card.capabilities.pushNotifications === true,
    skills: card.skills.slice(0, 50).map((s) => ({ id: s.id.slice(0, 100), name: s.name.slice(0, 200), description: s.description.slice(0, 1000), tags: s.tags.slice(0, 20).map((t) => t.slice(0, 60)) })),
    inputModes: card.defaultInputModes.slice(0, 30),
    outputModes: card.defaultOutputModes.slice(0, 30),
    authSchemes: schemes,
    authRequired: (card.securityRequirements?.length ?? 0) > 0,
    requiredExtensions: (card.capabilities.extensions ?? []).filter((e) => e.required && e.uri).map((e) => e.uri!),
    signed: (card.signatures?.length ?? 0) > 0,
  };
}

/** Parses a fetched card; the error says what is missing, in plain words. */
export function parseAgentCard(raw: unknown): { ok: true; card: A2aAgentCard } | { ok: false; error: string } {
  if (isLegacyCard(raw)) {
    const v = String((raw as { protocolVersion: unknown }).protocolVersion);
    return { ok: false, error: `This agent card is in the older A2A ${v} format. T3Lab Harness speaks A2A ${A2A_PROTOCOL_VERSION} only.` };
  }
  const r = A2aAgentCardSchema.safeParse(raw);
  if (!r.success) return { ok: false, error: `This is not an A2A ${A2A_PROTOCOL_VERSION} agent card: ${r.error.issues.slice(0, 4).map((i) => `${i.path.join(".") || "card"}: ${i.message}`).join("; ")}` };
  return { ok: true, card: r.data };
}

/** Text of the parts: text as is, structured data as a JSON block, files as a line with their name and link. */
export function partsText(parts: A2aPart[]): string {
  const out: string[] = [];
  for (const p of parts) {
    if (typeof p.text === "string") out.push(p.text);
    else if (p.data !== undefined) out.push(`\n\`\`\`json\n${JSON.stringify(p.data, null, 2)}\n\`\`\`\n`);
    else if (typeof p.url === "string") out.push(`[File${p.filename ? ` ${p.filename}` : ""}${p.mediaType ? ` (${p.mediaType})` : ""}: ${p.url}]`);
    else if (typeof p.raw === "string") out.push(`[File${p.filename ? ` ${p.filename}` : ""}${p.mediaType ? ` (${p.mediaType})` : ""}: ${Math.floor((p.raw.length * 3) / 4)} bytes, not shown]`);
  }
  return out.join("");
}

/** True when the agent says it accepts this media type (exact, `type/*` or `*\/*`). */
export function acceptsMode(modes: string[], mediaType: string): boolean {
  const [type] = mediaType.split("/");
  return modes.some((m) => m === mediaType || m === "*/*" || m === `${type}/*`);
}

/** Who sees the data: the notice text for a remote agent. */
export function a2aNotice(c: Pick<A2aAgentConfig, "name" | "endpoint">): string {
  let host = c.endpoint.url;
  let where: ServerWhere = "cloud";
  let plain = false;
  try {
    const u = new URL(c.endpoint.url);
    host = u.host;
    where = classifyHost(u.hostname);
    plain = u.protocol === "http:";
  } catch {
    // shown as typed
  }
  const place = where === "this-pc" ? "a program on this PC" : where === "lan" ? "a computer on your office network" : "a server on the internet (a cloud destination)";
  return [
    `"${c.name}" is a remote agent at ${host}, ${place}. Each message you send to it, the recent messages of the chat (on the first message), and the files you attach are sent to that host.`,
    "It runs there under its owner's rules and terms: T3Lab Harness cannot see or limit what it does with the text. It gets no harness tools and writes nothing on this PC.",
    ...(plain && where !== "this-pc" ? ["The address uses http://, so the text and any key travel unencrypted and can be read on the way."] : []),
    "Nothing is sent until you turn it on and send it a message. It is not offered to other agents unless you turn on \"Can be delegated to\".",
  ].join(" ");
}

/** The id for a new remote agent from its name: `a2a-<slug>-<4 hex>`; the caller adds the random part. */
export const a2aSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "agent";

/** Name of the environment variable (Credential Manager entry) of a remote agent's key. */
export const a2aKeyRef = (id: string): string => `T3_A2A_KEY_${id.replace(/^a2a-/, "").toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
export const A2A_KEY_PREFIX = "T3_A2A_KEY_";
