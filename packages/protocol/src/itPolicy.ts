import { z } from "zod";
import { ApsClientIdSchema } from "./aps.js";
import { MsClientIdSchema, MsPolicyTenantSchema } from "./microsoft.js";
import { ProxySettingsSchema } from "./network.js";
import { PolicyModeSchema } from "./permissions.js";

/**
 * IT policy (v2, docs/it-deployment.md): one JSON file that a company puts on each PC to turn
 * features off or limit them. The machine-wide file (`%ProgramData%\T3Lab\policy.json` on Windows)
 * wins over the per-user `policy.json` in the data folder. A missing field means "the user decides".
 * A file that cannot be read or does not match this schema counts as the strictest policy
 * (LOCKED_POLICY): every feature it can turn off is off and the mode is Read-only.
 */

/** "off" turns the feature off; "on" is the same as leaving the field out. */
const OnOffSchema = z.enum(["on", "off"]);
/** "off", "on" (no limit) or a list of ids that are allowed (an empty list allows none). */
const AllowListSchema = z.union([z.enum(["on", "off"]), z.array(z.string().trim().min(1).max(200)).max(500)]);

/**
 * The feature switches (features.ts) that have no policy field of their own: the keys of `features`
 * (FT10). Written here, as features.ts imports this file; features.test.ts keeps the two in step.
 */
export const POLICY_FEATURE_IDS = [
  "assistant.brief", "assistant.calendar", "assistant.team", "assistant.week", "assistant.quickAdd", "assistant.helpers", "assistant.ask", "assistant.updates",
  "assistant.closeAtSource", "assistant.chatTasks", "assistant.replyDraft",
  "assistant.inboxCards", "assistant.phoneToday", "learning", "batch", "knowledgePacks", "artifacts", "artifactScripts", "a2a", "groupChat", "router", "vectorMap",
] as const;

export const ItPolicySchema = z
  .object({
    /** Optional. Only 1 exists. */
    version: z.literal(1).optional(),
    /** Shown to users next to every managed setting, e.g. "IT helpdesk, ext. 1234". */
    contact: z.string().trim().max(500).optional(),
    /**
     * The loosest permission mode a chat may use (9.3): "auto", "accept-edits", or the stricter levels
     * only a policy imposes, "ask" (every write asks) and "read-only". The old "auto-approve" and
     * "auto-writes" are read as "auto".
     */
    maxMode: PolicyModeSchema.optional(),
    /** "off": Auto cannot be used (the mode cap is Accept edits, or stricter when maxMode says so). */
    autoApprove: OnOffSchema.optional(),
    /** "off": no phone pairing, no device tokens, no LAN listener and no Tailscale route (9.7). */
    remoteClients: OnOffSchema.optional(),
    /** "off": the direct Wi-Fi / LAN listener stays off; Tailscale may still be used. */
    lanListener: OnOffSchema.optional(),
    /** External agents (Codex, Claude Code, ACP and process agents): "off" or a list of agent ids. */
    externalAgents: AllowListSchema.optional(),
    /** "off": the `t3lab` CLI cannot reach the Core (no core.json, the CLI token is refused, agents get no CLI). */
    cliAccess: OnOffSchema.optional(),
    /** "off": no MCP servers added in the app (Connections → MCP servers) and no servers from mcp.json. */
    extensions: OnOffSchema.optional(),
    /** "off": no Builder tools (HTTP and script tools made in the app): none are offered to agents, and none can be saved or tested. */
    userTools: OnOffSchema.optional(),
    /** "off": CLI mode never runs tools from scripts (Code Mode); the Settings switch is managed. */
    codeMode: OnOffSchema.optional(),
    /** Built-in MCP catalogue: "off" or a list of catalogue ids that may be connected. The ids t3lab-revit-mcp and t3lab-autocad also decide the one-click install of the Revit / AutoCAD add-ins (hostAddins.install). */
    mcpCatalog: AllowListSchema.optional(),
    /** Cloud model providers: "off" or a list of provider kinds or account ids. Local servers and the offline mock are never limited. */
    cloudProviders: AllowListSchema.optional(),
    /** "off": a request never falls back to a cloud account (4.5). */
    cloudFallback: OnOffSchema.optional(),
    /** In-app updates: "off", or the only channel allowed ("stable" / "beta"). */
    updates: z.enum(["on", "off", "stable", "beta"]).optional(),
    /** "off": no Harness agent is published over A2A to other machines or programs (9.8). */
    a2aPublish: OnOffSchema.optional(),
    /** "off": no web connector (Connections → Desktop remote): the listener never opens, the switch is
        refused, stored connections are refused, the app never starts a tunnel for it. */
    webConnector: OnOffSchema.optional(),
    /** "off": no scheduled check runs, on its timer or with Run now; schedules can still be listed (roadmap/j-scheduled-checks.md J.3.4). */
    schedules: OnOffSchema.optional(),
    /** The proxy and TLS settings for every user (Settings → Network is then managed). See ProxySettingsSchema. */
    proxy: ProxySettingsSchema.optional(),
    /** Team sync through a shared folder: "off", or "follow" (this PC may take the team's items but never publish). */
    teamSync: z.enum(["on", "off", "follow"]).optional(),
    /** The only team folder allowed, e.g. "\\\\server\\bim\\T3Lab team". The user still opts in. */
    teamFolder: z.string().trim().min(1).max(1000).optional(),
    /** "off": no report or run summary is posted to a Microsoft Teams channel (notify.teams.*), and no webhook URL can be set. */
    teamsPosts: OnOffSchema.optional(),
    /** "off": nothing is posted to Teams without a click (scheduled-run results, approval cards), even where a schedule or project opted in. Those switches are off by default; teamsPosts "off" also turns this off. */
    teamsAutoPost: OnOffSchema.optional(),
    /** "off": no question from a Teams channel is answered (outgoing webhook, `/teams/outgoing`) and no outgoing-webhook key can be saved. A project still takes questions only once the user saved its key; teamsPosts "off" also turns this off. */
    teamsInbound: OnOffSchema.optional(),
    /** "off": no agent team can be made, changed or run, and no plan with a team; reading, and taking a chat out of its team, still work (roadmap/n-agent-teams-plan.md NP.4.6). */
    agentTeams: OnOffSchema.optional(),
    /** 1–6: caps how many members of any team work at once (AGENT_TEAM_LIMITS.maxParallelMax). 1: one at a time. */
    agentTeamMaxParallel: z.number().int().min(1).max(6).optional(),
    /** Knowledge pack updates without an app release (card BK20): "off" (no check, no download), "on" (the user checks and applies with a click), "auto" (the user may let new versions apply by themselves). */
    packUpdates: z.enum(["on", "off", "auto"]).optional(),
    /** The only pack update feed allowed (an https:// address or a full path); the user cannot use another. */
    packFeed: z.string().trim().min(1).max(1000).optional(),
    /** "off": no project assistant (roadmap AB.9, BA15): Today is hidden, nothing is read from any source, no card is made. */
    assistant: OnOffSchema.optional(),
    /** The assistant's sources: "off", "on" or a list of source ids (folder, issue, check, changeset, outlook, teams, zalo, whatsapp, acc, mcp, planner, excel, manual, transcript). */
    assistantSources: AllowListSchema.optional(),
    /** "off": the assistant never sends mail or chat text to a cloud model, even with the user's consent (the user's switch is off by default too). */
    assistantCloud: OnOffSchema.optional(),
    /** "off": no Web Push to phones (counts only; the user's switch is off by default too). */
    assistantPush: OnOffSchema.optional(),
    /** "off": no free local model is offered or downloaded (the built-in runtime, model packs, Ollama pulls); local servers already set up still work (roadmap/q-local-model.md LM03, LM17). */
    localModel: OnOffSchema.optional(),
    /** Which model packs may be installed, by pack id; "off" = none (LM17). */
    modelPacks: AllowListSchema.optional(),
    /** Where packs may come from: "share" = only a team folder or network share, never the Internet (LM17). */
    modelPackSource: z.enum(["internet", "share"]).optional(),
    /** "off": no agent sees the screen or uses the mouse and keyboard (roadmap/ad-desktop-control.md); a running session ends. Off by default for the user too. */
    desktopControl: OnOffSchema.optional(),
    /** The Application (client) ID of the company's Entra app, for every user's Microsoft 365 sign-in. A public id: secrets never belong in this file. */
    microsoftClientId: MsClientIdSchema.optional(),
    /** The Entra tenant of that sign-in: a tenant id (GUID), a domain or "organizations". */
    microsoftTenant: MsPolicyTenantSchema.optional(),
    /** The Client ID of the company's APS app, for every user's Autodesk sign-in. A public id, no secret. */
    apsClientId: ApsClientIdSchema.optional(),
    /** The functions with no field of their own, by feature id: "off" turns one off and locks its switch. An unknown id locks the file. */
    features: z.record(z.enum(POLICY_FEATURE_IDS), OnOffSchema).optional(),
  })
  .strict();

export type ItPolicy = z.infer<typeof ItPolicySchema>;
export type ItPolicyAllowList = "on" | "off" | string[];

/**
 * Every field the schema knows; the Shell (src-tauri/src/policy.rs) keeps the same list. Written out,
 * not read from the schema, so the UI start-up (which asks policyManages) does not carry zod;
 * itPolicy.test.ts checks it against ItPolicySchema.shape.
 */
export const IT_POLICY_FIELDS: readonly (keyof ItPolicy)[] = [
  "version", "contact", "maxMode", "autoApprove", "remoteClients", "lanListener", "externalAgents", "cliAccess", "extensions", "userTools",
  "codeMode", "mcpCatalog", "cloudProviders", "cloudFallback", "updates", "a2aPublish", "webConnector", "schedules", "proxy", "teamSync",
  "teamFolder", "teamsPosts", "teamsAutoPost", "teamsInbound", "agentTeams", "agentTeamMaxParallel", "packUpdates", "packFeed",
  "assistant", "assistantSources", "assistantCloud", "assistantPush",
  "localModel", "modelPacks", "modelPackSource", "desktopControl",
  "microsoftClientId", "microsoftTenant", "apsClientId", "features",
];

/** What a broken machine policy means: everything the policy can turn off is off. */
export const LOCKED_POLICY: Readonly<ItPolicy> = Object.freeze({
  maxMode: "read-only",
  autoApprove: "off",
  remoteClients: "off",
  lanListener: "off",
  externalAgents: "off",
  cliAccess: "off",
  extensions: "off",
  userTools: "off",
  codeMode: "off",
  mcpCatalog: "off",
  cloudProviders: "off",
  cloudFallback: "off",
  updates: "off",
  a2aPublish: "off",
  webConnector: "off",
  schedules: "off",
  teamSync: "off",
  teamsPosts: "off",
  teamsAutoPost: "off",
  teamsInbound: "off",
  agentTeams: "off",
  packUpdates: "off",
  assistant: "off",
  assistantSources: "off",
  assistantCloud: "off",
  assistantPush: "off",
  localModel: "off",
  modelPacks: "off",
  modelPackSource: "share",
  desktopControl: "off",
  features: Object.freeze(Object.fromEntries(POLICY_FEATURE_IDS.map((id) => [id, "off" as const]))),
});

/** The error text for anything the policy turned off. The UI translates it (coreErrors.ts). */
export const POLICY_OFF_MESSAGE = "Turned off by your organization's policy.";

/** Where the policy in force came from. */
export type ItPolicySource = "machine" | "user" | "none";

/** `policy.get`: the policy in force, where it came from and why it is locked, if it is. */
export interface ItPolicyState {
  policy: ItPolicy;
  source: ItPolicySource;
  /** The file it was read from. */
  file?: string;
  /** The file was broken: this says why, and `policy` is LOCKED_POLICY (plus the old contact, if any). */
  error?: string;
  /** True when any field limits something (the UI shows "Managed by your organization"). */
  managed: boolean;
}

/** Parses a policy file's text. Broken JSON or an unknown or invalid field gives LOCKED_POLICY with the reason. */
export function parseItPolicy(text: string): { policy: ItPolicy; error?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    return { policy: { ...LOCKED_POLICY }, error: `Not valid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  const r = ItPolicySchema.safeParse(raw);
  if (r.success) return { policy: r.data };
  const error = r.error.issues.map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`).join("; ");
  // Keep a valid contact so users still know whom to ask, a valid proxy so the PC still reaches what IT allows, and
  // valid sign-in ids so a typo elsewhere in the file does not end everyone's sign-in.
  const contact = raw && typeof raw === "object" ? ItPolicySchema.shape.contact.safeParse((raw as { contact?: unknown }).contact) : undefined;
  const proxy = raw && typeof raw === "object" ? ItPolicySchema.shape.proxy.safeParse((raw as { proxy?: unknown }).proxy) : undefined;
  return { policy: { ...LOCKED_POLICY, ...(contact?.success && contact.data ? { contact: contact.data } : {}), ...(proxy?.success && proxy.data ? { proxy: proxy.data } : {}), ...validAppIds(raw) }, error };
}

/** The sign-in ids of a broken file that are valid. The Microsoft two are kept together or not at all: half of them could sign in to the wrong tenant. */
function validAppIds(raw: unknown): Pick<ItPolicy, "microsoftClientId" | "microsoftTenant" | "apsClientId"> {
  if (!raw || typeof raw !== "object") return {};
  const { microsoftClientId, microsoftTenant, apsClientId } = raw as Record<string, unknown>;
  const ms = ItPolicySchema.pick({ microsoftClientId: true, microsoftTenant: true }).safeParse({ microsoftClientId, microsoftTenant });
  const aps = ItPolicySchema.pick({ apsClientId: true }).safeParse({ apsClientId });
  const out = { ...(ms.success ? ms.data : {}), ...(aps.success ? aps.data : {}) };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/** True when the policy limits anything (contact and version alone do not). */
export function policyManages(p: ItPolicy): boolean {
  if (Object.values(p.features ?? {}).includes("off")) return true;
  return IT_POLICY_FIELDS.some((k) => k !== "contact" && k !== "version" && k !== "features" && p[k] !== undefined && p[k] !== "on");
}

/** An allow-list check: absent or "on" allows all, "off" none, a list its ids (case-insensitive). */
export function allowListAllows(list: ItPolicyAllowList | undefined, ...ids: (string | undefined)[]): boolean {
  if (list === undefined || list === "on") return true;
  if (list === "off") return false;
  const set = new Set(list.map((x) => x.toLowerCase()));
  return ids.some((id) => id !== undefined && set.has(id.toLowerCase()));
}

/** Phones and other remote clients (9.7). */
export const policyAllowsRemote = (p: ItPolicy): boolean => p.remoteClients !== "off";
/** The LAN listener: needs remote clients too. */
export const policyAllowsLan = (p: ItPolicy): boolean => policyAllowsRemote(p) && p.lanListener !== "off";
/** Publishing Harness agents over A2A (9.8). */
export const policyAllowsA2aPublish = (p: ItPolicy): boolean => p.a2aPublish !== "off";
/** The web connector (Connections → Desktop remote). Not tied to remoteClients: they are different doors. */
export const policyAllowsWebConnector = (p: ItPolicy): boolean => p.webConnector !== "off";
/** Scheduled checks (J.3.4 #1). Default on [ASSUMPTION: IT may want it off by default; ask the owner]. */
export const policyAllowsSchedules = (p: ItPolicy): boolean => p.schedules !== "off";
export const policyAllowsCli = (p: ItPolicy): boolean => p.cliAccess !== "off";
export const policyAllowsExtensions = (p: ItPolicy): boolean => p.extensions !== "off";
export const policyAllowsUserTools = (p: ItPolicy): boolean => p.userTools !== "off";
export const policyAllowsDesktopControl = (p: ItPolicy): boolean => p.desktopControl !== "off";
export const policyAllowsCodeMode = (p: ItPolicy): boolean => p.codeMode !== "off";
export const policyAllowsCloudFallback = (p: ItPolicy): boolean => p.cloudFallback !== "off" && p.cloudProviders !== "off";
export const policyAllowsAgent = (p: ItPolicy, agentId: string): boolean => agentId === "native" || allowListAllows(p.externalAgents, agentId);
export const policyAllowsCatalogEntry = (p: ItPolicy, id: string): boolean => allowListAllows(p.mcpCatalog, id);
/** A cloud account by its kind ("anthropic", "bedrock", …) or its id. */
export const policyAllowsCloudAccount = (p: ItPolicy, account: { id: string; kind: string }): boolean => allowListAllows(p.cloudProviders, account.kind, account.id);

/** Team sync: allowed at all, and publishing allowed. */
export const policyAllowsTeamSync = (p: ItPolicy): boolean => p.teamSync !== "off";
export const policyAllowsTeamPublish = (p: ItPolicy): boolean => p.teamSync !== "off" && p.teamSync !== "follow";

/** Posting cards to a Microsoft Teams channel through a webhook (notify.teams.*). */
export const policyAllowsTeamsPosts = (p: ItPolicy): boolean => p.teamsPosts !== "off";

/** Posting to Teams without a click (a schedule's or project's own switch, off by default, still decides): neither teamsAutoPost nor teamsPosts is "off". */
export const policyAllowsTeamsAutoPost = (p: ItPolicy): boolean => p.teamsAutoPost !== "off" && p.teamsPosts !== "off";

/** Questions from a Teams channel (outgoing webhook, roadmap TM05): neither teamsInbound nor teamsPosts is "off". A project still needs its saved key. */
export const policyAllowsTeamsInbound = (p: ItPolicy): boolean => p.teamsInbound !== "off" && p.teamsPosts !== "off";

/** Agent teams and plans with a team (agentTeams.ts, planner.ts). Default on. */
export const policyAllowsAgentTeams = (p: ItPolicy): boolean => p.agentTeams !== "off";
/** How many members of a team may work at once: the team's own setting, capped by the policy. */
export const policyTeamMaxParallel = (p: ItPolicy, teamMaxParallel: number): number => Math.max(1, Math.min(teamMaxParallel, p.agentTeamMaxParallel ?? teamMaxParallel));

/** Knowledge pack updates (BK20): checking and downloading allowed; applying by itself allowed. */
export const policyAllowsPackUpdates = (p: ItPolicy): boolean => p.packUpdates !== "off";
export const policyAllowsPackAutoApply = (p: ItPolicy): boolean => p.packUpdates === "auto";
/** The free local model may be offered and downloaded (LM03, LM17). */
export const policyAllowsLocalModel = (p: ItPolicy): boolean => p.localModel !== "off";
/** This model pack may be installed (LM17). */
export const policyAllowsModelPack = (p: ItPolicy, packId: string): boolean => policyAllowsLocalModel(p) && allowListAllows(p.modelPacks, packId);
/** Packs may be downloaded from the Internet (else only imported from a share). */
export const policyAllowsPackDownload = (p: ItPolicy): boolean => policyAllowsLocalModel(p) && p.modelPackSource !== "share";

/** The project assistant (AB.9): on unless the policy says "off". */
export const policyAllowsAssistant = (p: ItPolicy): boolean => p.assistant !== "off";
/** One of the assistant's sources, by its family id (`outlook`, `teams`, `zalo`, `mcp` …). */
export const policyAllowsAssistantSource = (p: ItPolicy, family: string): boolean => policyAllowsAssistant(p) && allowListAllows(p.assistantSources, family);
/** Sending source text to a cloud model, with the user's consent. */
export const policyAllowsAssistantCloud = (p: ItPolicy): boolean => policyAllowsAssistant(p) && p.assistantCloud !== "off";
/** Web Push to paired phones (counts only). */
export const policyAllowsAssistantPush = (p: ItPolicy): boolean => policyAllowsAssistant(p) && p.assistantPush !== "off";

/** The update channels the policy allows, or none when updates are off. */
export function policyUpdateChannels(p: ItPolicy): ("stable" | "beta")[] {
  if (p.updates === "off") return [];
  if (p.updates === "stable" || p.updates === "beta") return [p.updates];
  return ["stable", "beta"];
}

