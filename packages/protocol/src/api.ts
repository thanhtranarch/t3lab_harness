/**
 * UI <-> Core WebSocket API (docs/architecture.md section 3.3).
 * Requests are JSON-RPC style: { id, method, params } -> { id, result } | { id, error }.
 * The Core also pushes { type: "event", event } for subscribed conversations.
 */
import { z } from "zod";
import { CLOUD_PROVIDER_KINDS, CloudCredentialRefSchema, CloudProviderSettingsSchema, type CloudProviderConnection } from "./cloudProviders.js";
import type { AgentCheck, AgentDescriptor } from "./agents.js";
import { ROUTE_TAGS, type RouteDecision, type RoutingEval, type RoutingTable } from "./routing.js";
import { ExtensionInputSchema, type Extension, type ExtensionTestResult, type ParsedSnippet } from "./extensions.js";
import { PriceTableSchema, type PriceTable } from "./pricing.js";
import type { Scorecard } from "./scorecard.js";
import type { HarnessEstimate } from "./harnessBundle.js";
import type { AgentProfile, EvalCase, EvalRun, ImproveProposal, PerfStats, ProfileVersion } from "./improve.js";
import type { UsageSummary } from "./usage.js";
import type { BusEvent } from "./events.js";
import { INBOX_LIMITS, type InboxList } from "./inbox.js";
import type { ChangeItemContent, ChangeSet, ChangeSetOverlapInfo, ChangeSetSettings } from "./changesets.js";
import { GuardSettingsSchema, type GuardSettings } from "./guards.js";
import { UiSettingsSchema, type UiSettings } from "./ui.js";
import type { ProjectDiscovery } from "./welcome.js";
import type { HealthResult, ModelInfo, ProviderKind } from "./provider.js";
import type { DrawingFile, DrawingSet, OcrStatus } from "./drawings.js";
import type { McpCatalogItem, McpCatalogSources } from "./mcpCatalog.js";
import { HOST_APP_IDS, type HostAppCheck, type HostAppStatus } from "./hostApps.js";
import { HOST_ADDIN_IDS, type HostAddinResult, type HostAddinLatest, type HostAddinStatus } from "./hostAddins.js";
import { SkillInputSchema, type Skill, type SkillProposal } from "./skills.js";
import { LearningSettingsSchema, type LearningSettings, type TrainingExportResult } from "./learning.js";
import type { KnowledgeBase, KnowledgeChunkPage, KnowledgeFile, KnowledgeHit, KnowledgeNetworkInfo, KnowledgeRetrieval, KnowledgeTables, LocalModelStatus, VectorMap, VectorProbe } from "./knowledge.js";
import { QueueSetSchema, type QueueInfo } from "./queue.js";
import { ContextSettingsSchema, MAX_MEMORY_CHARS, MEMORY_KINDS, MEMORY_STATUSES, type ContextSettings, type ContextSnapshot, type Memory, type MemoryConsolidation } from "./memory.js";
import type { LocalServerScan, ServerWhere } from "./servers.js";
import { AttachmentRefSchema, MAX_ATTACHMENTS, MENTION_KINDS, OfficeUploadSchema, PdfUploadSchema, type AttachmentRef, type MentionSuggestion, type ResolvedAttachment } from "./composer.js";
import { DEVICE_SCOPES, type Device, type DeviceAuditEntry, type DeviceScope, type PairingCode, type RemoteStatus } from "./devices.js";
import { DENY_REASON_MAX, type ActiveRun, type PermissionRequestedPayload, type ToolInfo, type ToolServerInfo } from "./tools.js";
import { HUB2_DEFAULTS, HubSettingsSchema, MULTI_AGENTS_MAX, MULTI_AGENTS_MIN, MULTI_MODES, MultiAgentSchema, ModelChoiceSchema, PipelineInputSchema, PipelineStepSchema, type HubSettings, type Pipeline } from "./hub2.js";
import type { QuestionAskedPayload } from "./hub.js";
import { KEYCHAIN_NAME } from "./webShell.js";
import type { MemoryProposedPayload } from "./hub2.js";
import { ConsentRespondSchema, FallbackLocalOnlySchema, FallbackSetSchema, type ConsentRequestedPayload, type FallbackEntry, type FallbackSettings } from "./fallback.js";
import { ProcessAgentConfigSchema, type ProcessAgentConfig } from "./processAgent.js";
import { AgentPresetSchema, type AgentPreset, type AgentPresetTestResult } from "./agentPresets.js";
import { A2A_ID_RE, A2aAuthSchema, type A2aCardTest } from "./a2a.js";
import { A2aPublishRequestSchemas, type A2aPublishResults } from "./a2aPublish.js";
import { WebConnectorRequestSchemas, type WebConnectorResults, type WebPendingRequest } from "./webConnector.js";
import { BatchOptionsSchema, BatchSaveSchema, BatchTaskSchema, type BatchRun } from "./revit.js";
import { ApsRequestSchemas, type ApsResults } from "./aps.js";
import { MicrosoftRequestSchemas, type MicrosoftPairRequest, type MicrosoftResults } from "./microsoft.js";
import { ChatgptRequestSchemas, type ChatgptResults } from "./chatgptPlan.js";
import { ScanTableRequestSchemas, type ScanTableResults } from "./scanTables.js";
import { PageReaderRequestSchemas, type PageReaderResults } from "./pageReader.js";
import { UserToolRequestSchemas, type UserToolResults } from "./userTools.js";
import { ClashRequestSchemas, type ClashResults } from "./clash.js";
import { AuditRequestSchemas, type AuditResults } from "./audit.js";
import { OpsRequestSchemas, type OpsResults } from "./ops.js";
import { ConnSettingsRequestSchemas, type ConnSettingsResults } from "./connSettings.js";
import { DesktopControlRequestSchemas, type DesktopControlResults } from "./desktopControl.js";
import { RamGuardRequestSchemas, type RamGuardResults } from "./ramGuard.js";
import { LocalModelRequestSchemas, type LocalModelResults } from "./localModel.js";
import { ModelSlotsRequestSchemas, type ModelSlotsResults } from "./modelSlots.js";
import { ArtifactRequestSchemas, type ArtifactResults } from "./artifacts.js";
import { ScheduleRequestSchemas, type QuestionRespondResult, type ScheduleResults } from "./schedules.js";
import { McpHealthRequestSchemas, type McpHealthResults } from "./mcpHealth.js";
import { AgentInstallRequestSchemas, type AgentInstallResults } from "./agentInstall.js";
import { ProjectMenuRequestSchemas, type ProjectMenuResults } from "./projectMenu.js";
import { ProjectFileRequestSchemas, type ProjectFileResults } from "./projectFile.js";
import { CliPathRequestSchemas, type CliPathResults } from "./cliPath.js";
import { DisciplinesRequestSchemas, type DisciplinesResults } from "./disciplines.js";
import { NotifyRequestSchemas, type NotifyResults } from "./teamsCard.js";
import { TeamsInboundRequestSchemas, type TeamsInboundResults } from "./teamsInbound.js";
import { SkillVersionRequestSchemas, type SkillVersionResults } from "./skillVersions.js";
import { PermissionModeSchema, PermissionRuleInputSchema, type PermissionPolicy, type PermissionRule, type PermissionSettings, type ToolPermissionRow } from "./permissions.js";
import { ChecksSchema, type CheckDef } from "./checks.js";
import { ReportSourceSchema, type ReportFile } from "./issueReport.js";
import { MAX_IMAGE_BASE64, MAX_IMAGES } from "./limits.js";
import type { ItPolicyState } from "./itPolicy.js";
import { FEATURE_IDS, type FeaturesState } from "./features.js";
import { AutoModelSettingsSchema, type AutoModelSettings, type AutoModelStats, type LearnedRow } from "./autoModel.js";
import { ProxySettingsSchema, type NetworkState, type NetworkTestResult } from "./network.js";
import { TeamSettingsSchema, type TeamState } from "./team.js";
import { SetPersonSchema, type TeamRolesState } from "./roles.js";
import type { PacksState } from "./packs.js";
import type { HealthModelHistory } from "./modelHealth.js";
import { ClientRequestIdSchema } from "./idempotency.js";
import { AgentTeamsRequestSchemas, type AgentTeamsResults, type ConversationTeam, type TeamChatStatus } from "./agentTeams.js";
import { PlannerRequestSchemas, type PlannerProposedPayload, type PlannerResults } from "./planner.js";
import { RecipeRequestSchemas, type RecipeResults } from "./recipes.js";
import { AssistantRequestSchemas, type AssistantChange, type AssistantResults } from "./assistant.js";

/** Images a user message may carry (a marked drawing region, a screenshot). */

/** What agents.ask and agents.result give back. */
export interface AgentAskResult {
  conversationId: string;
  runId: string;
  status: "finished" | "failed" | "cancelled" | "running";
  /** The agent's last answer in this run (empty while running). */
  text: string;
  /** Why it failed, when it did. */
  error?: string;
}

/** Cloud providers added by API key in Connections (Claude, OpenAI, Gemini); the env name is also their keychain entry. */
/** Apps that "Connect" adds T3Lab Harness to as an MCP server (Connections → AI services → Other apps). */
export const MCP_CLIENT_IDS = ["claude-desktop", "claude-code", "codex", "antigravity", "gemini-cli", "cursor", "vscode", "cline", "windsurf", "copilot-cli", "opencode", "kiro", "amazon-q", "lm-studio"] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];
export const MCP_CLIENTS: readonly { id: McpClientId; name: string }[] = [
  { id: "claude-desktop", name: "Claude Desktop" },
  { id: "claude-code", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "antigravity", name: "Antigravity" },
  { id: "gemini-cli", name: "Gemini CLI" },
  { id: "cursor", name: "Cursor" },
  { id: "vscode", name: "VS Code (Copilot)" },
  { id: "cline", name: "Cline" },
  { id: "windsurf", name: "Windsurf" },
  { id: "copilot-cli", name: "GitHub Copilot CLI" },
  { id: "opencode", name: "OpenCode" },
  { id: "kiro", name: "Kiro" },
  { id: "amazon-q", name: "Amazon Q Developer CLI" },
  { id: "lm-studio", name: "LM Studio" },
];
export interface McpClientInfo {
  id: McpClientId;
  name: string;
  /** The app itself is installed on this PC (its program was found, not only a config folder). */
  found: boolean;
  /** Installed, and its MCP config has the t3lab server. */
  connected: boolean;
  /** Not installed, but its config still has a t3lab entry (left from an earlier Connect): Disconnect removes it. */
  leftover?: boolean;
  configPath: string;
  /** The config could not be read (for example not valid JSON). */
  error?: string;
}

export const KEY_PROVIDER_KINDS = ["anthropic", "openai", "gemini", "deepseek"] as const;
export type KeyProviderKind = (typeof KEY_PROVIDER_KINDS)[number];
export const KEY_PROVIDERS: Record<KeyProviderKind, { label: string; env: string; keyUrl: string }> = {
  anthropic: { label: "Anthropic Claude", env: "ANTHROPIC_API_KEY", keyUrl: "https://console.anthropic.com/settings/keys" },
  openai: { label: "OpenAI", env: "OPENAI_API_KEY", keyUrl: "https://platform.openai.com/api-keys" },
  gemini: { label: "Gemini API", env: "GEMINI_API_KEY", keyUrl: "https://aistudio.google.com/apikey" },
  deepseek: { label: "DeepSeek", env: "DEEPSEEK_API_KEY", keyUrl: "https://platform.deepseek.com/api_keys" },
};
export const ImageAttachmentSchema = z.object({
  mediaType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  data: z.string().min(1).max(MAX_IMAGE_BASE64).regex(/^[A-Za-z0-9+/]+={0,2}$/, "must be base64"),
  label: z.string().max(300).optional(),
});

export const AgentProfileSchema = z.object({
  accountId: z.string().min(1),
  model: z.string().min(1),
  reasoning: z.enum(["off", "low", "medium", "high"]),
  instructions: z.string().max(20_000),
  toolGuidance: z.record(z.string().regex(/^[\w.-]{1,120}$/), z.string().max(4000)).refine((g) => Object.keys(g).length <= 60, "At most 60 tools").optional(),
  maxSteps: z.number().int().min(1).max(64),
  toolResultChars: z.number().int().min(500).max(200_000),
});

const KnowledgeModelRefSchema = z.object({ accountId: z.string().min(1), model: z.string().min(1).max(300) });

/** Settings of one knowledge base (Knowledge 3). Labels and "where" of the models are filled in by the Core. */
export const KnowledgeSettingsSchema = z.object({
  rerank: z.object({ mode: z.enum(["off", "model", "llm", "builtin"]), model: KnowledgeModelRefSchema.nullable(), topN: z.number().int().min(2).max(50), minScore: z.number().min(0).max(1) }),
  helper: KnowledgeModelRefSchema.nullable(),
  vectorCutoff: z.number().min(0).max(1),
  rewrite: z.object({ glossary: z.boolean(), llm: z.boolean() }),
  groundedDefault: z.boolean(),
});

const RouteTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("native"), accountId: z.string().min(1).max(200), model: z.string().min(1).max(300), label: z.string().max(200).optional(), local: z.boolean().optional() }),
  z.object({ kind: z.literal("agent"), agentId: z.string().min(1).max(100), label: z.string().max(200).optional() }),
]);
const RoutingTableSchema = z.object({
  routes: z.record(z.enum(["naming", "revit", "search", "sheets", "files", "knowledge", "other"]), RouteTargetSchema),
  fallback: RouteTargetSchema.optional(),
});

/** Optional idempotency key: defined in idempotency.ts (so agentTeams.ts and planner.ts can use it), re-exported here. */
export { ClientRequestIdSchema };
/**
 * Methods that take `clientRequestId`. Agent teams (roadmap/n-agent-teams-plan.md NP.1.1): a phone
 * that retries teamChat.attach, teamChat.setLead, planner.accept or planner.control gets the first answer.
 */
export const IDEMPOTENT_METHODS: ReadonlySet<string> = new Set(["chat.send", "changeset.apply", "changeset.undo", "pipeline.run", "parallel.run", "multi.judge", "group.run", "group.say", "batch.start", "teamChat.attach", "teamChat.setLead", "planner.accept", "planner.control", "recipe.run"]);

export const RequestSchemas = {
  "core.info": z.object({}),
  /** `teamId` (agent teams, N02): the new chat is a team chat of that team, its lead answers (agentTeams.ts). */
  "conversation.create": z.object({ title: z.string().min(1).max(200).optional(), projectId: z.string().optional(), teamId: z.string().min(1).max(100).optional() }),
  "conversation.list": z.object({ projectId: z.string().optional() }),
  "conversation.search": z.object({ projectId: z.string().min(1).max(100), query: z.string().trim().min(1).max(200) }),
  "project.list": z.object({}),
  /** Instructions with scanner findings (9.5) are refused unless `acceptFlagged` (the user's "Save anyway"). */
  "project.create": z.object({ name: z.string().min(1).max(120), instructions: z.string().max(20_000).optional(), rootFolder: z.string().max(1000).optional(), acceptFlagged: z.boolean().optional() }),
  "project.update": z.object({ id: z.string(), name: z.string().min(1).max(120).optional(), instructions: z.string().max(20_000).optional(), rootFolder: z.string().max(1000).nullable().optional(), acceptFlagged: z.boolean().optional() }),
  /** Deletes a project with its knowledge bases and project memories; its chats stay, without a project. The last project cannot be deleted. Files on disk are not touched. */
  "project.delete": z.object({ id: z.string().min(1).max(100) }),
  /** Welcome screen: the folders named in this PC's Claude Code and Codex session history, with their git remotes (welcome.ts). Reads only; adds nothing. */
  "project.discover": z.object({}),
  /**
   * Stored events of a chat, oldest first. Without `limit`: every event after `afterSeq` (old clients, reconnects).
   * With `limit`: the newest `limit` events, or the newest `limit` older than `beforeSeq` (the cursor of an older page).
   * `afterSeq` above 0 is a reconnect: it returns all events after it, `limit` is ignored.
   */
  "conversation.events": z.object({ conversationId: z.string(), afterSeq: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(20_000).optional(), beforeSeq: z.number().int().min(1).optional() }),
  /** Same paging; the replay is pushed as event messages, oldest first. With `limit` and no `beforeSeq`, the first page also carries older state events (PAGE_STATE_EVENT_TYPES). */
  "events.subscribe": z.object({ conversationId: z.string(), afterSeq: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(20_000).optional(), beforeSeq: z.number().int().min(1).optional() }),
  "events.unsubscribe": z.object({ conversationId: z.string() }),
  "chat.send": z.object({
    clientRequestId: ClientRequestIdSchema,
    conversationId: z.string(),
    /** The agent that answers; the native agent when left out. In a team chat only the chat's lead (agentTeams.ts). */
    agentId: z.string().min(1).max(100).optional(),
    /** Team chats: the agent id of the member the message is addressed to with `@`; the lead gives it to them. */
    memberId: z.string().min(1).max(100).optional(),
    /** Provider account and model: required by agents that let the user choose (the native agent). */
    accountId: z.string().optional(),
    model: z.string().min(1).optional(),
    text: z.string().min(1).max(200_000),
    images: z.array(ImageAttachmentSchema).max(MAX_IMAGES).optional(),
    /** `@` mentions and files from disk (step 17). The Core resolves them and refuses paths outside the project folder. */
    attachments: z.array(AttachmentRefSchema).max(MAX_ATTACHMENTS).optional(),
    reasoning: z.enum(["off", "low", "medium", "high"]).optional(),
    /** "Answer only from sources": the native agent searches first and answers from cited passages only; external agents get the rule as text. */
    grounded: z.boolean().optional(),
    /** CLI mode: short plain answers without visual blocks, and fewer tokens per request (lean.ts). */
    lean: z.boolean().optional(),
    /** Auto model (the native agent): the Core picks a model of the Assistant's pool per message; accountId and model are not needed. */
    autoModel: z.boolean().optional(),
    /**
     * Several agents answer this message (CX10): 2 to 4 (the IT policy's agentTeamMaxParallel can
     * lower it) and how they work together. agentId, accountId and model are then not used.
     */
    agents: z.array(MultiAgentSchema).min(MULTI_AGENTS_MIN).max(MULTI_AGENTS_MAX).optional(),
    mode: z.enum(MULTI_MODES).optional(),
  }),
  /** Compare (CX13): keep one answer of a several-agent message (index), or all (null). The others' change sets are discarded. */
  "multi.pick": z.object({ conversationId: z.string(), orchestrationId: z.string().min(1).max(100), index: z.number().int().min(0).max(MULTI_AGENTS_MAX - 1).nullable() }),
  /** Compare (CX13): a judge agent picks one of the answers (only when the user asks: QCX6). */
  "multi.judge": z.object({ clientRequestId: ClientRequestIdSchema, conversationId: z.string(), orchestrationId: z.string().min(1).max(100), judgeId: z.string().min(1).max(100), accountId: z.string().optional(), model: z.string().min(1).optional() }),
  "run.cancel": z.object({ runId: z.string() }),
  /** Runs in progress (the update flow asks before it restarts the app). UI only. */
  "runs.active": z.object({}),
  /** `reason`: with Deny, the user's words to the agent ("only change Mark, not Type"); ignored for the allow answers. */
  "permission.respond": z.object({ requestId: z.string(), decision: z.enum(["allow_once", "allow_conversation", "allow_project", "deny"]), reason: z.string().max(DENY_REASON_MAX * 2).optional() }),
  /** Stored rules, the default mode, chat modes and the IT policy cap (9.3). UI token only, like every permissions.* method. */
  "permissions.get": z.object({}),
  /** The IT policy in force (docs/it-deployment.md): read-only, UI token only. */
  "policy.get": z.object({}),
  /** Every feature switch with its state and what locks it (features.ts); with a project, that project's off list counts too. */
  "features.get": z.object({ projectId: z.string().min(1).max(100).optional() }),
  /** The user's switch of one feature. Refused while the IT policy, a role or the parent feature locks it. UI token only. */
  "features.set": z.object({ id: z.enum(FEATURE_IDS), on: z.boolean() }),
  /** Settings → Network: the proxy and TLS settings, what is in force and whether the IT policy decides. UI token only. */
  "network.get": z.object({}),
  /** Saves the proxy settings and applies them at once. A password left as •••• keeps the saved one. Refused while the IT policy sets the proxy. */
  "network.set": z.object({ settings: ProxySettingsSchema }),
  /** One GET to an http(s) address with the settings in force, to check them (the user's click). */
  "network.test": z.object({ url: z.string().trim().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "Use an http:// or https:// address") }),
  "permissions.addRule": z.object({ rule: PermissionRuleInputSchema }),
  "permissions.updateRule": z.object({ id: z.string().min(1).max(100), rule: PermissionRuleInputSchema }),
  "permissions.deleteRule": z.object({ id: z.string().min(1).max(100) }),
  /** The default mode, a chat's mode (the composer's chip) or a project's default; null clears a chat's or project's own mode. */
  /** Question 29: under this eval score a model's writes always preview and ask, Auto included. null turns it off. */
  "permissions.setWeakModels": z.object({
    setting: z.object({ minAccuracy: z.number().gt(0).max(1), tag: z.enum(ROUTE_TAGS).optional(), unmeasured: z.enum(["trust", "ask"]).optional() }).nullable(),
  }),
  "permissions.setMode": z.object({ mode: PermissionModeSchema.nullable(), conversationId: z.string().max(100).optional(), projectId: z.string().max(100).optional() }).refine((q) => !(q.conversationId && q.projectId), { message: "Give a chat or a project, not both" }),
  /** Every tool with its risk class and what would happen now, with the reason. */
  "permissions.explain": z.object({ conversationId: z.string().max(100).optional(), projectId: z.string().max(100).optional() }),
  /** A project's checks (checks.json). Also for a device with the read scope. */
  "checks.get": z.object({ projectId: z.string().min(1).max(100) }),
  /** Saves a project's checks. UI token only. */
  "checks.set": z.object({ projectId: z.string().min(1).max(100), checks: ChecksSchema }),
  /** Issue report of a change set, a batch or a set's check results as CSV, PDF or BCF 2.1. Also for a device with the read scope. */
  "report.export": z.object({ source: ReportSourceSchema, format: z.enum(["csv", "pdf", "bcf", "xlsx"]) }),
  /** Agents that can answer in a chat: the native agent and, later, external agents. */
  "agents.list": z.object({}),
  /** The per-agent switch. Turning an agent on needs acceptNotice the first time. UI only. */
  "agents.setEnabled": z.object({ id: z.string(), enabled: z.boolean(), acceptNotice: z.boolean().optional() }),
  /** Passive health: finds the program and runs only `--version`. */
  "agents.check": z.object({ id: z.string() }),
  /**
   * Starts an external agent's program and session for a chat in the background, so the first
   * message does not wait for it. Only on a user action (picking the agent, opening its chat);
   * an unused warm session closes after a few minutes. UI only.
   */
  /** A chat's agent session, or with projectId (no chat yet: the new-chat screen) a spare session in the project's folder that its next chat takes. */
  "agents.warm": z.object({ conversationId: z.string().max(100).optional(), projectId: z.string().max(100).optional(), agentId: z.string() }).refine((q) => !q.conversationId !== !q.projectId, { message: "Give a chat or a project" }),
  /** "Can be delegated to" (Hub, 5.4). Agents with a Google sign-in cannot be turned on. UI only. */
  "agents.setDelegatable": z.object({ id: z.string(), delegatable: z.boolean() }),
  /**
   * The user's answer to an agent's ask_user question (`answer`), or to a durable question of a
   * scheduled check (`choiceId`, required there, and an optional `note`). It never answers a
   * permission request. The desktop app, or a paired device with the approve scope.
   */
  "question.respond": z
    .object({ questionId: z.string().min(1).max(100), answer: z.string().min(1).max(20_000).optional(), choiceId: z.string().min(1).max(100).optional(), note: z.string().max(4000).optional() })
    .refine((q) => q.answer !== undefined || q.choiceId !== undefined, { message: "answer or choiceId is required", path: ["answer"] }),
  /** Saved pipelines (pipelines.json; Hub 2). UI, and devices with send. */
  "pipeline.list": z.object({}),
  /** Adds or replaces a pipeline. Every step's agent must exist. UI only. */
  "pipeline.save": z.object({ pipeline: PipelineInputSchema }),
  "pipeline.delete": z.object({ id: z.string() }),
  /**
   * Runs a saved pipeline (pipelineId) or the given steps on a task, in this chat. The user's
   * action: UI, and devices with send. accountId / model: the chat's model, for native steps without their own.
   */
  "pipeline.run": z.object({
    clientRequestId: ClientRequestIdSchema,
    conversationId: z.string(),
    pipelineId: z.string().optional(),
    steps: z.array(PipelineStepSchema).min(1).max(HUB2_DEFAULTS.pipelineMaxSteps).optional(),
    task: z.string().trim().min(1).max(20_000),
    accountId: z.string().optional(),
    model: z.string().min(1).optional(),
  }),
  /** The same task to 2 to 4 agents in parallel, then a judge agent compares the answers. UI, and devices with send. */
  "parallel.run": z.object({
    clientRequestId: ClientRequestIdSchema,
    conversationId: z.string(),
    agentIds: z.array(z.string().min(1).max(100)).min(HUB2_DEFAULTS.parallelMin).max(HUB2_DEFAULTS.parallelMax),
    judgeId: z.string().min(1).max(100),
    task: z.string().trim().min(1).max(20_000),
    rubric: z.string().trim().max(4000).optional(),
    accountId: z.string().optional(),
    model: z.string().min(1).optional(),
    /** Per-agent model for native children (the judge too, by its agent id). */
    models: z.record(z.string(), ModelChoiceSchema).optional(),
  }),
  /**
   * A group chat: 2 to 5 agents share one conversation on a task; the moderator ("round-robin",
   * or an agent id) decides who speaks next, up to maxTurns turns. UI, and devices with send.
   */
  "group.run": z.object({
    clientRequestId: ClientRequestIdSchema,
    conversationId: z.string(),
    agentIds: z.array(z.string().min(1).max(100)).min(HUB2_DEFAULTS.groupMin).max(HUB2_DEFAULTS.groupMax),
    moderator: z.string().min(1).max(100),
    task: z.string().trim().min(1).max(20_000),
    maxTurns: z.number().int().min(1).max(HUB2_DEFAULTS.groupTurnsMax).optional(),
    accountId: z.string().optional(),
    model: z.string().min(1).optional(),
    /** Per-agent model for native participants (the moderator too, by its agent id). */
    models: z.record(z.string(), ModelChoiceSchema).optional(),
  }),
  /**
   * The user writes to the group chat running in this chat (group.said): the message goes into
   * the shared transcript before the next turn. Refused when no group chat runs there. Same
   * callers as group.run (UI, and devices with send).
   */
  "group.say": z.object({
    clientRequestId: ClientRequestIdSchema,
    conversationId: z.string(),
    text: z.string().trim().min(1).max(HUB2_DEFAULTS.groupSayChars),
  }),
  /**
   * Hands the chat to another agent: it continues in the same chat with a budgeted summary.
   * Refused for agents that are off for delegation or sign in with Google (4.3 rule 9). UI, and devices with send.
   */
  "chat.handoff": z.object({
    conversationId: z.string(),
    agentId: z.string().min(1).max(100),
    accountId: z.string().optional(),
    model: z.string().min(1).optional(),
    note: z.string().trim().max(4000).optional(),
  }),
  /** The Hub settings: the delegate model for native children ("same as the parent" when null). UI only. */
  "hub.settings": z.object({}),
  "hub.setSettings": z.object({ settings: HubSettingsSchema }),
  "tools.list": z.object({}),
  /** Runs one tool outside a model turn, for the `t3` CLI. Write tools still ask the user. */
  "tools.call": z.object({
    toolId: z.string().min(1),
    args: z.unknown().default({}),
    projectId: z.string().optional(),
    conversationId: z.string().optional(),
    /** Who is calling, shown in the UI, e.g. "claude-code". */
    client: z.string().max(60).optional(),
  }),
  /** Pushes permission events of every conversation to this client, so approvals show wherever the user is. */
  "approvals.subscribe": z.object({}),
  "tools.servers": z.object({}),
  /** The built-in MCP catalogue with what was found on this PC. Passive: reads files only. UI only. */
  "mcpCatalog.list": z.object({}),
  /** Adds a catalogue server and starts it now; remembered for the next start. UI only. */
  "mcpCatalog.connect": z.object({ id: z.string().min(1).max(100), bridgePath: z.string().min(1).max(1000).optional(), projectId: z.string().min(1).max(100).optional() }),
  /** Installs a package entry (uvx / npx) into the data folder with the commands the item shows. Uses the network. User only. */
  "mcpCatalog.install": z.object({ id: z.string().min(1).max(100) }),
  /** Removes an installed package entry (not while connected). User only. */
  "mcpCatalog.uninstall": z.object({ id: z.string().min(1).max(100) }),
  /** The catalogue files read (built-in and signed ones) and the trusted keys. UI only. */
  "mcpCatalog.sources": z.object({}),
  /** Reads the signed catalogue files again (after IT put a new one in the folder). UI only. */
  "mcpCatalog.reload": z.object({}),
  /** The Revit and AutoCAD add-ins (external repos): pinned release, installed version, running instances, job. Reads only. User only. */
  /**
   * The add-ins: pinned and installed versions (from disk, at once) and, unless `probe` is false,
   * the Revit / AutoCAD windows answering now (a health call per port, up to 2 s each).
   */
  "hostAddins.status": z.object({ probe: z.boolean().optional() }).default({}),
  /** Downloads the pinned release, checks its SHA-256 and contents, and runs its installer (install or update). Uses the network. User only. */
  /**
   * No `release`: the newest GitHub release, checked against GitHub's SHA-256 digest; the fallback in
   * addins.lock.json when GitHub cannot be reached, update checks are off, no digest is published, or
   * IT put the fallback zip in data/hosts/downloads/<tag>/. `"latest"`: the newest release only (no
   * fallback). `"pinned"`: the fallback in addins.lock.json only.
   */
  "hostAddins.install": z.object({ id: z.enum(HOST_ADDIN_IDS), connectClients: z.boolean().optional(), release: z.enum(["pinned", "latest"]).optional() }),
  /** Asks GitHub for each add-in's newest release (api.github.com), at most once an hour unless `force`. Uses the network. User only. */
  "hostAddins.latest": z.object({ force: z.boolean().optional() }).default({}),
  /** Runs the add-in's own check (installer -Check) and asks the running add-ins for `health`. User only. */
  "hostAddins.check": z.object({ id: z.enum(HOST_ADDIN_IDS) }),
  /** Removes the add-in with its own uninstaller. User only. */
  "hostAddins.uninstall": z.object({ id: z.enum(HOST_ADDIN_IDS) }),
  /** SketchUp, Tekla and Archicad: installed (from the host descriptor) and running. User only. */
  "hostApps.status": z.object({ probe: z.boolean().optional() }).default({}),
  /** Asks one of them again: reads its installed descriptor and probes its windows. User only. */
  "hostApps.check": z.object({ id: z.enum(HOST_APP_IDS) }),
  /** Skills for `$`: the project ones, the user ones and the built-in ones. UI, and devices with the send scope. */
  "skills.list": z.object({ projectId: z.string().optional() }),
  /**
   * Creates or replaces a user or project skill file. User only. With `proposalId` it applies an
   * agent's proposal (the skill may be edited first) and records it as applied in its chat; a
   * proposal or an import (`imported`) with scanner findings (9.5) needs `acceptFlagged`. An applied
   * patch proposal is a new skill version (skills.versions) and a row of the audit log.
   */
  "skills.save": z.object({
    skill: SkillInputSchema, createOnly: z.boolean().optional(), proposalId: z.string().min(1).max(100).optional(), imported: z.boolean().optional(), acceptFlagged: z.boolean().optional(),
    /** With a patch proposal: save it as the user's own copy under a new name (a skill shared from the team is read-only here). */
    asCopy: z.boolean().optional(),
  }),
  /** Deletes a user or project skill file (built-in ones cannot be deleted). User only. */
  "skills.delete": z.object({ id: z.string().min(1).max(200), projectId: z.string().optional() }),
  /** Skill proposals of agents that wait for the user (this project's and those without a project), oldest first. User only. */
  "skills.proposals": z.object({ projectId: z.string().optional() }),
  /** Rejects an agent's skill proposal: nothing is written. User only. */
  "skills.rejectProposal": z.object({ id: z.string().min(1).max(100) }),
  /** The post-run learning review (7.6): off by default. User only. */
  "learning.settings": z.object({}),
  "learning.setSettings": z.object({ settings: LearningSettingsSchema }),
  /** LM11: writes approved runs and saved recipes, scrubbed, as chat JSONL in <data>/training. UI only; needs the consent setting. */
  "training.export": z.object({ names: z.array(z.string().max(200)).max(100).optional() }),
  /** Stops a catalogue server and forgets it. UI only. */
  "mcpCatalog.disconnect": z.object({ id: z.string().min(1).max(100) }),
  /** PDF files in the project folder (all subfolders). */
  "drawings.list": z.object({ projectId: z.string() }),
  /** Sheet index of one PDF: number, name and revision per page. Cached until the file changes. */
  "drawings.open": z.object({ projectId: z.string(), path: z.string().min(1).max(1000) }),
  /** Reads the text of scanned pages with OCR, caches it, and returns the updated sheet index. */
  "drawings.ocr": z.object({ projectId: z.string(), path: z.string().min(1).max(1000), pages: z.array(z.number().int().min(1)).min(1).max(50) }),
  /** Knowledge bases of a project, with their documents and status (8, screen 9). */
  "knowledge.list": z.object({ projectId: z.string() }),
  /** PDFs, text files and folders in the project folder that a knowledge base can read. */
  "knowledge.files": z.object({ projectId: z.string() }),
  /** `embedding` is optional: without it the base is keyword-only until a model is chosen. */
  "knowledge.create": z.object({ projectId: z.string(), name: z.string().trim().min(1).max(120), embedding: z.object({ accountId: z.string().min(1), model: z.string().min(1).max(300) }).optional() }),
  /** Models of a provider account for embeddings (the provider's list; names with "embed" etc. are only a hint). Calls the provider. */
  "knowledge.embeddingModels": z.object({ accountId: z.string() }),
  /** Chooses (or with null removes) the embedding model. A different model drops all vectors and embeds every chunk again. UI only. */
  "knowledge.setEmbedding": z.object({ kbId: z.string(), embedding: z.object({ accountId: z.string().min(1), model: z.string().min(1).max(300) }).nullable() }),
  /** Embeds chunks that have no vector yet (after an error, or after a restart). UI only. */
  "knowledge.embed": z.object({ kbId: z.string() }),
  /** Chunk table of one document (8.4), with filters. */
  "knowledge.chunks": z.object({
    kbId: z.string(),
    documentId: z.string(),
    /** Only chunks whose text or heading contains this (diacritics ignored). */
    text: z.string().max(200).optional(),
    page: z.number().int().min(1).optional(),
    embedded: z.boolean().optional(),
    /** One chunk (the vector map's click). */
    chunkId: z.number().int().min(1).optional(),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  /** Adds files or folders of the project folder and reads them in the background. UI only. */
  "knowledge.addSources": z.object({ kbId: z.string(), paths: z.array(z.string().min(1).max(1000)).min(1).max(200) }),
  /** Reads the sources again: new and changed files are indexed, unchanged ones skipped (unless force), gone ones removed. */
  "knowledge.reindex": z.object({ kbId: z.string(), force: z.boolean().optional() }),
  /**
   * Reads the open Revit model (read only) and adds it to a knowledge base as one Markdown file in
   * the project folder (T3Lab/Revit export/<model>.md). Run again to refresh. UI token only.
   */
  "knowledge.importRevit": z.object({ kbId: z.string(), document: z.string().max(1000).optional() }),
  /** Removes one document; it is not read again on re-index. */
  "knowledge.removeDocument": z.object({ kbId: z.string(), documentId: z.string() }),
  "knowledge.delete": z.object({ kbId: z.string() }),
  /**
   * Search over the project's knowledge bases: keyword (FTS5, bm25; diacritics ignored), plus vector
   * search merged by reciprocal rank fusion where a base has vectors. "keyword" skips the vectors.
   */
  "knowledge.search": z.object({ projectId: z.string(), query: z.string().min(1).max(500), kbId: z.string().optional(), limit: z.number().int().min(1).max(50).default(10), mode: z.enum(["hybrid", "keyword"]).default("hybrid") }),
  /**
   * The agent's full pipeline (Knowledge 3): query rewrite, hybrid search per query, fusion, rerank and
   * score floors, per the base's settings. May call the rerank or helper model. UI only.
   */
  "knowledge.retrieve": z.object({ projectId: z.string(), query: z.string().min(1).max(500), kbId: z.string().optional(), limit: z.number().int().min(1).max(50).default(10) }),
  /** Rerank, score floors, query rewrite and grounded default of one base. Calls nothing. UI only. */
  "knowledge.setSettings": z.object({ kbId: z.string(), settings: KnowledgeSettingsSchema }),
  /** Fetches one web page now (robots.txt first, size and time limits) and adds it. The user's Add click; UI only. */
  "knowledge.addUrl": z.object({ kbId: z.string(), url: z.string().min(1).max(2000) }),
  /** Fetches a web page of the base again. The user's Refresh click; UI only. */
  "knowledge.refreshUrl": z.object({ kbId: z.string(), documentId: z.string() }),
  /** The built-in local embedding model (multilingual-e5-small): pinned files, installed or not. Calls nothing. */
  "knowledge.localModel": z.object({}),
  /** Downloads the pinned model files from Hugging Face into the data folder, SHA-256 checked. The user's Install click; UI only. */
  "knowledge.installLocalModel": z.object({}),
  /** Web pages and the model download, for Settings → Network calls. */
  "knowledge.network": z.object({}),
  /** Tables found in a PDF document of a base (v1 formats), as rows of cells. Reads the worker's cache only. */
  "knowledge.tables": z.object({ kbId: z.string(), documentId: z.string() }),
  /**
   * 2D map of the base's vectors (8.4), with quality hints: PCA, or UMAP when that extra is installed.
   * Runs in the knowledge worker on this PC and is cached by the vector set's hash. UI only.
   */
  "knowledge.vectorMap": z.object({ kbId: z.string(), method: z.enum(["pca", "umap"]).default("pca") }),
  /**
   * Query probe (8.4): embeds the query with the base's model (it goes where the model is), places it on
   * the map, and returns its nearest chunks and the hybrid search hits with ranks and scores. UI only.
   */
  "knowledge.probe": z.object({ kbId: z.string(), query: z.string().min(1).max(500), method: z.enum(["pca", "umap"]).default("pca"), k: z.number().int().min(1).max(50).default(10) }),
  "ocr.status": z.object({}),
  /**
   * Downloads and installs the knowledge worker (Python and packages, with uv, from the lock file).
   * `extras` is the full set of optional parts wanted ("formats": DXF, IFC, PDF tables; "umap");
   * one left out is removed. Without `extras` the installed set is kept. UI only.
   */
  "ocr.install": z.object({ extras: z.array(z.enum(["formats", "umap", "llm"])).max(3).optional() }),
  /** The native agent's settings, and every earlier version. */
  "improve.profile": z.object({}),
  "improve.setProfile": z.object({ profile: AgentProfileSchema }),
  /** Goes back to the version before the current one. */
  "improve.undo": z.object({}),
  "improve.cases": z.object({}),
  /** Runs the eval set (or some cases) with a profile; poll improve.evalRun for progress. */
  "improve.runEvals": z.object({ profile: AgentProfileSchema.optional(), caseIds: z.array(z.string()).optional() }),
  "improve.evalRun": z.object({ id: z.string() }),
  /**
   * Tries other settings and proposes the best. With an optimizer model, it reads
   * the failures and writes candidates; without one, it searches the settings.
   */
  "improve.optimize": z.object({ optimizer: z.object({ accountId: z.string(), model: z.string().min(1) }).optional(), candidates: z.number().int().min(1).max(8).default(4) }),
  /** Propose, Probe and Compose for the instructions and tool guidance (roadmap/ac-harness2.md). No writer: the profile's own model. */
  "improve.harness": z.object({ writer: z.object({ accountId: z.string().min(1), model: z.string().min(1) }).optional(), maxTokens: z.number().int().min(10_000).max(100_000_000) }),
  "improve.harnessEstimate": z.object({ writer: z.object({ accountId: z.string().min(1), model: z.string().min(1) }).optional() }),
  /** Runs the hidden check part with the base and with the bundle, `runs` times each. */
  "improve.measureHarness": z.object({ proposalId: z.string(), runs: z.number().int().min(1).max(5).default(3) }),
  "improve.proposal": z.object({ id: z.string() }),
  "improve.proposals": z.object({}),
  "improve.apply": z.object({ proposalId: z.string(), candidate: z.number().int().min(0) }),
  "improve.dismiss": z.object({ proposalId: z.string() }),
  "improve.cancel": z.object({ id: z.string() }),
  /** Speed, tokens and errors from real use, per model and per tool. */
  "perf.stats": z.object({ days: z.number().int().min(1).max(365).default(30) }),
  /** Tokens and calls per model account and runs per external agent, last 5 hours and 7 days (usage.ts). UI only. */
  "usage.summary": z.object({}),
  /** Per skill and recipe: runs, approvals, rejections, undos, errors and eval score (LM25). UI only. */
  "improve.scorecard": z.object({ days: z.number().int().min(1).max(365).default(90) }),
  /** Run guards (the watchdog): the current settings and the defaults. UI only. */
  "guards.get": z.object({}),
  /** Saves all run guard settings at once. UI only. */
  "guards.set": z.object({ settings: GuardSettingsSchema }),
  /* Knowledge packs (cards BK18, BK20): list with a project's on/off, turn one on or off for a project, author a company pack, publish to the Team sync folder, update from a feed. */
  "packs.list": z.object({ projectId: z.string().optional() }),
  "packs.setEnabled": z.object({ projectId: z.string().min(1), id: z.string().min(1), enabled: z.boolean() }),
  "packs.create": z.object({ id: z.string().min(1).max(60), title: z.string().min(1).max(200), version: z.string().min(1).max(20), licence: z.string().min(1).max(200), description: z.string().max(1000).optional(), rules: z.string().max(4_000_000).optional() }),
  "packs.publish": z.object({ id: z.string().min(1).max(60).optional(), dir: z.string().min(1).max(1000).optional() }),
  "packs.updates.set": z.object({ feed: z.string().max(1000), autoApply: z.boolean() }),
  "packs.updates.check": z.object({}),
  "packs.updates.apply": z.object({ id: z.string().min(1).max(60) }),
  "packs.updates.rollback": z.object({ id: z.string().min(1).max(60) }),
  /** Model health history of a project (card BK08): per model, the scores of its runs and the rules that moved. */
  "health.history": z.object({ projectId: z.string().min(1).max(100) }),
  /** Change sets of a conversation (5.8): the open one and earlier ones, newest first. UI only. */
  "changeset.list": z.object({ conversationId: z.string() }),
  /** Both sides of one item, for the diff. UI only. */
  "changeset.content": z.object({ changeSetId: z.string(), itemId: z.string() }),
  /**
   * Writes the staged items that are not excluded. The user's action; UI only, never in CLI_METHODS.
   * Refused with code changeset_overlap when another open set of the project changes the same element
   * or file (T26), unless acceptOverlap is true.
   */
  "changeset.apply": z.object({ changeSetId: z.string(), acceptOverlap: z.boolean().optional(), clientRequestId: ClientRequestIdSchema }),
  /** Where an open set overlaps other open sets of its project (same element or file), with their chats (T26). Reads only. */
  "changeset.overlaps": z.object({ changeSetId: z.string() }),
  /** Drops the staged items. Files an external agent already wrote stay; use undo for those. UI only. */
  "changeset.discard": z.object({ changeSetId: z.string() }),
  /**
   * Leaves staged items out of Apply, or puts them back: one (itemId) or several (itemIds), never both.
   * Several are one step: when one of them cannot be changed, none is. UI only.
   */
  "changeset.exclude": z
    .object({ changeSetId: z.string(), itemId: z.string().optional(), itemIds: z.array(z.string()).min(1).max(20_000).optional(), excluded: z.boolean() })
    .refine((q) => (q.itemId === undefined) !== (q.itemIds === undefined), { message: "Give itemId or itemIds" }),
  /** Restores the file as it was before an external agent wrote it. UI only. */
  "changeset.undo": z.object({ changeSetId: z.string(), itemId: z.string(), clientRequestId: ClientRequestIdSchema }),
  /** Selects the elements of a Revit change set in Revit and zooms to them. Changes only the selection. UI only. */
  "changeset.select": z.object({ changeSetId: z.string(), itemIds: z.array(z.string()).max(2000).optional() }),
  /** Runs the dry run of a Revit preview set again (after stale_preview) and replaces its rows and token. Changes nothing in the model. UI only. */
  "changeset.repreview": z.object({ changeSetId: z.string() }),
  "changeset.settings": z.object({}),
  /** Batch runs over closed .rvt files, newest first (stored in data/batches). UI only. */
  "batch.list": z.object({}),
  "batch.get": z.object({ id: z.string() }),
  /** .rvt files in a folder the user picked (backups such as A.0001.rvt left out). Reads the folder only. UI only. */
  "batch.scan": z.object({ folder: z.string().min(1).max(1000), recursive: z.boolean().default(false) }),
  /**
   * Starts a batch: a proposed one (id), or a new one from files and a task. The user's click, at the PC or on a
   * paired device with send (from a saved or recent configuration only); never the CLI token.
   */
  "batch.start": z.object({
    clientRequestId: ClientRequestIdSchema,
    id: z.string().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    folder: z.string().max(1000).optional(),
    files: z.array(z.string().min(1).max(1000)).max(2000).optional(),
    task: BatchTaskSchema.optional(),
    options: BatchOptionsSchema.partial().optional(),
    /** Bridge session of the Revit window that opens the files, when more than one is connected. */
    session: z.string().optional(),
  }),
  /** Stops after the file being worked on (which is closed without saving). UI only. */
  "batch.cancel": z.object({ id: z.string() }),
  /** Leaves one file of a write batch out of Apply, or puts it back. UI only. */
  "batch.exclude": z.object({ id: z.string(), path: z.string(), excluded: z.boolean() }),
  /** Applies a reviewed write batch: opens each file again, applies its rows, saves a copy (default) or in place. User only. */
  "batch.apply": z.object({ id: z.string(), save: BatchSaveSchema }),
  /** Drops a proposed batch, or the staged rows of a write batch in review. UI only. */
  "batch.discard": z.object({ id: z.string() }),
  /** The report as CSV, also written next to the batch in the data folder. UI only. */
  "batch.csv": z.object({ id: z.string() }),
  /** Pushes { type: "batch" } messages with the whole batch on every change. UI only. */
  "batch.subscribe": z.object({}),
  "changeset.setSettings": z.object({ settings: z.object({ stageWrites: z.boolean() }) }),
  /**
   * Applies the set to a copy and leaves the originals unchanged: files to a copy folder (default
   * <project>/_t3lab-copies/<setId>/), Revit to a saved copy of the model. USER_ONLY_METHODS.
   */
  "changeset.applyToCopy": z.object({ changeSetId: z.string(), folder: z.string().min(1).max(1000).optional() }),
  /** Memories of a project and the global ones (screen 5). UI only. */
  "memory.list": z.object({ projectId: z.string().optional() }),
  /** Adds a memory the user wrote or confirmed ("Remember this"). projectId null: global. UI only. */
  "memory.create": z.object({
    projectId: z.string().nullable(),
    kind: z.enum(MEMORY_KINDS).default("fact"),
    body: z.string().trim().min(1).max(MAX_MEMORY_CHARS),
    status: z.enum(MEMORY_STATUSES).default("active"),
    source: z.object({ conversationId: z.string(), messageId: z.string() }).optional(),
  }),
  /**
   * Edits, accepts (status active), pins or archives a memory. UI; a device with approve may only
   * accept a proposal. Accepting a proposal with scanner findings (9.5) needs `acceptFlagged`.
   */
  "memory.update": z.object({
    id: z.string(),
    projectId: z.string().nullable().optional(),
    kind: z.enum(MEMORY_KINDS).optional(),
    body: z.string().trim().min(1).max(MAX_MEMORY_CHARS).optional(),
    status: z.enum(MEMORY_STATUSES).optional(),
    pinned: z.boolean().optional(),
    acceptFlagged: z.boolean().optional(),
  }),
  "memory.delete": z.object({ id: z.string() }),
  /**
   * "Consolidate": a proposal that merges the project's active memories into fewer, shorter ones
   * (a model from the live list when given or set for the learning review, else near-duplicates
   * folded without a model). Nothing is written. UI only.
   */
  "memory.consolidate": z.object({ projectId: z.string().min(1).max(100), accountId: z.string().max(200).optional(), model: z.string().max(300).optional() }),
  /** Applies a consolidation the user reviewed: adds the merged memories, archives the ones they replace. UI only. */
  "memory.applyConsolidation": z.object({
    projectId: z.string().min(1).max(100),
    merged: z.array(z.object({ kind: z.enum(MEMORY_KINDS), body: z.string().trim().min(1).max(MAX_MEMORY_CHARS), scope: z.enum(["project", "global"]).default("project") })).max(100),
    archive: z.array(z.string().min(1).max(100)).max(500),
    acceptFlagged: z.boolean().optional(),
  }),
  /**
   * What the next request of the native agent would hold, per block (Context Inspector,
   * context meter). Pure estimate: no provider call. UI only.
   */
  "context.inspect": z.object({
    projectId: z.string().optional(), conversationId: z.string().optional(), accountId: z.string().optional(), model: z.string().optional(),
    /** Attachments in the composer, not sent yet: counted as a pending block. */
    attachments: z.array(AttachmentRefSchema).max(MAX_ATTACHMENTS).optional(),
  }),
  /** The `@` picker: project files (same rules and ignore list as the files tool) and knowledge documents. UI only. */
  "composer.suggest": z.object({
    projectId: z.string(),
    query: z.string().max(200).default(""),
    limit: z.number().int().min(1).max(50).default(12),
    /** The groups to fill (agent teams: Agents and Teams after Files and Knowledge). Left out: all. */
    kinds: z.array(z.enum(MENTION_KINDS)).min(1).max(MENTION_KINDS.length).optional(),
  }),
  /**
   * Resolves attachments for the composer chips (name, size, tokens, note) without sending. A PDF from
   * disk comes back as a text attachment holding its text layer; an Excel or Word file from disk
   * (`office`) as one holding its tables or text. UI only.
   */
  "composer.resolve": z.object({
    projectId: z.string().optional(),
    /** The chat and model the attachment is for: its limits come from that model's window (limits.ts). */
    conversationId: z.string().optional(), accountId: z.string().optional(), model: z.string().optional(),
    attachments: z.array(AttachmentRefSchema).max(MAX_ATTACHMENTS).default([]), pdf: PdfUploadSchema.optional(), office: OfficeUploadSchema.optional() }),
  "context.settings": z.object({}),
  /** Compact now: summarise the chat's older turns at once (Context Inspector). Model from the last run when left out. */
  "context.compact": z.object({ conversationId: z.string().max(100), accountId: z.string().max(100).optional(), model: z.string().max(200).optional() }),
  /** UI settings for the user: UI language and the language the native agent answers in. UI token only. */
  "ui.settings": z.object({}),
  /** Saves the UI settings; a partial patch. UI token only, not in CLI_METHODS or the device scopes. */
  "ui.setSettings": z.object({ settings: UiSettingsSchema.partial() }),
  "context.setSettings": z.object({ settings: ContextSettingsSchema }),
  /** The user's model prices (per million tokens): run cost, the cost budget and the router. UI token only. */
  "prices.get": z.object({}),
  "prices.set": z.object({ table: PriceTableSchema }),
  /** Extensions: MCP servers for Revit, AutoCAD and other tools, added in the app. UI token only (they run programs). */
  "extensions.list": z.object({}),
  /** Reads a pasted Claude Desktop / Cursor / VS Code config or a command line. Runs nothing. */
  "extensions.parse": z.object({ text: z.string().max(100_000) }),
  /** Starts the server once, lists its tools and stops it. Nothing is saved. */
  "extensions.test": z.object({ extension: ExtensionInputSchema }),
  /** Saves and starts it; replaces an extension with the same id. */
  "extensions.save": z.object({ extension: ExtensionInputSchema }),
  "extensions.remove": z.object({ id: z.string().min(1).max(40) }),
  "extensions.restart": z.object({ id: z.string().min(1).max(40) }),
  /** Turns a server on (started now) or off (stopped, kept in the list). */
  "extensions.setEnabled": z.object({ id: z.string().min(1).max(40), enabled: z.boolean() }),
  /** An `oauth` URL server: open the browser at its sign-in page; answers when signed in and connected again (or failed). */
  "extensions.signIn": z.object({ id: z.string().min(1).max(40) }),
  /** Forget its tokens; it waits for a new sign-in. */
  "extensions.signOut": z.object({ id: z.string().min(1).max(40) }),
  /** Team sync (v2): the settings, the last sync, the items, conflict copies and offered extensions. UI token only. */
  "team.get": z.object({}),
  /** My role in the team and why (roles/roles.json in the team folder). UI token only. */
  "team.roles": z.object({}),
  /** Changes one person's role in roles/roles.json. Owner only. UI token only. */
  "team.setPerson": SetPersonSchema,
  /** Saves the team settings (the IT policy may turn sync off, force follow or fix the folder). UI token only. */
  "team.set": z.object({ settings: TeamSettingsSchema }),
  /** Pulls (and, for a publisher, pushes) now. UI token only. */
  "team.sync": z.object({}),
  /** A conflict copy: "use" writes it on this PC (a publisher then shares it), "dismiss" deletes the copy. */
  "team.conflict": z.object({ id: z.string().regex(/^[A-Za-z0-9_.-]{1,200}$/), action: z.enum(["use", "dismiss"]), acceptFlagged: z.boolean().optional() }),
  /** Adds an extension the team offers, after the user clicked Add. Secrets (env values, headers) are left empty. */
  "team.addExtension": z.object({ id: z.string().min(1).max(40) }),
  /** Agent router (P1): the routing table and the latest comparison. UI token only. */
  "routing.get": z.object({}),
  /** Runs the BIM eval cases on 1 to 6 targets and proposes a table; returns at once, poll routing.eval. */
  "routing.evaluate": z.object({ targets: z.array(RouteTargetSchema).min(1).max(6), caseIds: z.array(z.string()).max(50).optional() }),
  "routing.eval": z.object({ id: z.string() }),
  "routing.cancel": z.object({ id: z.string() }),
  /** Saves the table the user accepted (the proposal, or edited). */
  "routing.apply": z.object({ table: RoutingTableSchema }),
  /** Auto model: the Assistant's pool, the token savers, escalation and learning settings. UI token only. */
  "autoModel.get": z.object({}),
  "autoModel.set": z.object({ settings: AutoModelSettingsSchema }),
  /** LM08 "Local first": builds the Assistant's Auto pool from the live model lists (local models first, then cloud) and saves it. */
  "autoModel.localFirst": z.object({}),
  /** What Auto runs used and saved, and what real runs taught per tag and model. UI token only. */
  "autoModel.stats": z.object({}),
  /** Thumbs up / down on an answer (null takes the vote back); it teaches the router's per-tag scores. UI token only. */
  "autoModel.feedback": z.object({ runId: z.string().min(1).max(100), vote: z.enum(["up", "down"]).nullable() }),
  /**
   * Draft journal (docs/review-opencode-harnessrouter.md P4): the composer draft is kept in the
   * Core so a crash or a frozen Revit does not lose it. UI token only. `draft: null` clears it.
   */
  "draft.get": z.object({ key: z.string().min(1).max(100) }),
  "draft.save": z.object({ key: z.string().min(1).max(100), draft: z.record(z.string(), z.unknown()).nullable() }),
  /**
   * Inbox (F01): finished subagent runs not yet seen and the chats waiting items are in. After the
   * first call the Core pushes { type: "inbox" } with each subagents.finished event. UI token only.
   */
  "inbox.list": z.object({}),
  /** Marks finished subagent runs (orchestration ids) and plans (InboxPlan.id) as seen: they leave the inbox. UI token only. */
  "inbox.seen": z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(INBOX_LIMITS.seenIds) }),
  "providers.list": z.object({}),
  /** Inference queues of the local accounts (4.5): max concurrent, running, waiting. UI only. */
  "queue.list": z.object({}),
  /** Max concurrent requests of one local account, saved in queue.json. UI only. */
  "queue.set": QueueSetSchema,
  "provider.models": z.object({ accountId: z.string() }),
  "provider.health": z.object({ accountId: z.string() }),
  "provider.cloudSettings": z.object({}),
  "provider.saveCloudSettings": z.object({ settings: CloudProviderSettingsSchema, credentialRef: CloudCredentialRefSchema }),
  "provider.removeCloudSettings": z.object({ kind: z.enum(CLOUD_PROVIDER_KINDS) }),
  /** Adds an OpenAI-compatible server by base URL (4.5). Makes no network call. */
  "provider.addServer": z.object({
    label: z.string().trim().min(1).max(80),
    baseUrl: z.string().min(1).max(500),
    /** Optional key. Kept in the Core's memory only, never written to disk. */
    apiKey: z.string().max(4000).optional(),
    /** Override for a host the Core cannot place, e.g. an office server with a public-looking name. */
    where: z.enum(["lan", "cloud"]).optional(),
  }),
  "provider.removeServer": z.object({ accountId: z.string() }),
  /** Claude, OpenAI or Gemini by API key, added or replaced at once (no restart). The desktop app also keeps the key in the OS keychain. UI token only. */
  "provider.setKey": z.object({ kind: z.enum(KEY_PROVIDER_KINDS), apiKey: z.string().trim().min(8).max(4000) }),
  "provider.removeKey": z.object({ kind: z.enum(KEY_PROVIDER_KINDS) }),
  /**
   * An app outside the Harness (Claude Desktop, Codex, Antigravity through `t3lab mcp`) gives an
   * agent of the Harness a task. It runs in a chat of the Harness, so the user sees it and answers
   * its approvals at the PC. Also for the UI. Waits up to waitMs for the answer.
   */
  "agents.ask": z.object({
    text: z.string().trim().min(1).max(50_000),
    /** An agent id from agents.list; the Assistant when left out. */
    agentId: z.string().min(1).max(100).optional(),
    /** Continue this chat (from an earlier answer); else a new chat in the project. */
    conversationId: z.string().max(100).optional(),
    projectId: z.string().max(100).optional(),
    /** Who asks, shown in the chat title, e.g. "Claude Desktop". */
    client: z.string().trim().min(1).max(60).default("Another app"),
    waitMs: z.number().int().min(0).max(600_000).default(120_000),
  }),
  /** The answer of a run started by agents.ask, when it was still running. */
  "agents.result": z.object({ conversationId: z.string().max(100), runId: z.string().max(100) }),
  "mcpClients.list": z.object({}).default({}),
  "mcpClients.connect": z.object({ id: z.enum(MCP_CLIENT_IDS) }),
  "mcpClients.disconnect": z.object({ id: z.enum(MCP_CLIENT_IDS) }),
  /**
   * Looks for Ollama, LM Studio, llama.cpp and vLLM on this PC at their default ports
   * (LOCAL_SERVER_PORTS): GET requests to 127.0.0.1 only, when the user presses Find. UI only.
   */
  "provider.findLocalServers": z.object({}).default({}),
  /** Calls GET /models on a server that is not added yet. Only when the user presses Test. */
  "provider.testServer": z.object({ baseUrl: z.string().min(1).max(500), apiKey: z.string().max(4000).optional() }),
  /** The calling device: its name and scopes. For device tokens (9.7). */
  "device.self": z.object({}),
  /**
   * The web shell's keychain (roadmap/ws-web-shell.md): the Core hands the name and value to the Shell,
   * which saves them in the OS keychain. The value is never sent back. UI token only.
   */
  "keychain.set": z.object({ name: z.string().regex(KEYCHAIN_NAME), value: z.string().min(1).max(20000) }),
  "keychain.delete": z.object({ name: z.string().regex(KEYCHAIN_NAME) }),
  /** Whether a name is saved: the names the Core got at start, plus those set since, minus those deleted. */
  "keychain.has": z.object({ name: z.string().regex(KEYCHAIN_NAME) }),
  /** Asks the Shell to look for a new version of the app and Core and install it now. UI token only. */
  "shell.updateNow": z.object({}).default({}),
  /** Paired devices (Settings → Devices). UI token only: never for devices or the CLI. */
  "devices.list": z.object({}),
  /** Audit trail of devices: paired, revoked, renamed, scopes, expired and their actions. UI only. */
  "devices.audit": z.object({ limit: z.number().int().min(1).max(500).default(50) }),
  /** Makes a new one-time pairing code (10 minutes, single use); an earlier one stops working. UI only. */
  "devices.pairStart": z.object({}),
  "devices.pairCancel": z.object({}),
  /** Renames a device or changes its scopes. Its open connections close, so new scopes apply at once. UI only. */
  "devices.update": z.object({ id: z.string(), name: z.string().trim().min(1).max(60).optional(), scopes: z.array(z.enum(DEVICE_SCOPES)).max(DEVICE_SCOPES.length).optional() }),
  /** Forgets a device and closes its open connections. UI only. */
  "devices.revoke": z.object({ id: z.string() }),
  /** Routes for phones: the LAN listener and Tailscale. Passive: reads adapters and looks for the tailscale file. UI only. */
  "remote.status": z.object({}),
  /** Turns the LAN listener on or off, on the address the user picked. Only from the user's click. UI only. */
  "remote.setLan": z.object({ enabled: z.boolean(), host: z.string().max(100).optional() }),
  /** Runs `tailscale status` and `tailscale serve` for this PC. Only from the user's click. UI only. */
  "remote.tailscaleServe": z.object({}),
  /** Runs `tailscale serve --https=443 off`. Only from the user's click. UI only. */
  "remote.tailscaleStop": z.object({}),
  /** APS / ACC sign-in, browsing and download, the model viewer (aps.ts). */
  ...ApsRequestSchemas,
  /** Microsoft 365 sign-in (Entra work account) and phone pairing with it (microsoft.ts, BA12, BA45). UI only. */
  ...MicrosoftRequestSchemas,
  /** "Sign in with ChatGPT" (T50, chatgptPlan.ts): off until a client id is configured. UI only. */
  ...ChatgptRequestSchemas,
  /** Builder tools: HTTP and script tools the user makes (userTools.ts). UI token only. */
  ...UserToolRequestSchemas,
  /** Tables on scanned pages: drafts, AI verification, review (scanTables.ts). */
  ...ScanTableRequestSchemas,
  /** Vision OCR of whole pages and title blocks with the page reader model (pageReader.ts). */
  ...PageReaderRequestSchemas,
  /** Clash reports and the issues made from them (clash.ts). */
  ...ClashRequestSchemas,
  /** Fallback lists per model account and the projects' stored cloud consents (4.5). UI only. */
  "fallback.get": z.object({}),
  /** Sets one account's ordered fallback list (accounts and models from the live lists) and queue wait. UI only. */
  "fallback.set": FallbackSetSchema,
  /** Forgets a project's "always" consent for one cloud account (or all of them). UI only. */
  "fallback.forget": z.object({ projectId: z.string().min(1), accountId: z.string().optional() }),
  /** LM08: a project's "local only" switch. */
  "fallback.localOnly": FallbackLocalOnlySchema,
  /** The answer to a "Send this chat to <cloud host>?" card. The UI token, or a device with the approve scope (audited); never the CLI. */
  "consent.respond": ConsentRespondSchema,
  /** Consent cards still open, for a UI or a phone that connects late. The UI token or a device with approve; never the CLI. */
  "consent.pending": z.object({}),
  /** Adds or replaces a "process (JSON)" agent the user configured (process-agents.json). UI only. */
  "agents.saveProcess": z.object({ config: ProcessAgentConfigSchema }),
  /** Removes a process agent the user added in the app. UI only. */
  "agents.removeProcess": z.object({ id: z.string().min(1).max(40) }),
  /** The process agent's saved settings, for the edit form. UI only. */
  "agents.processConfig": z.object({ id: z.string().min(1).max(40) }),
  /** Agent presets made in Builder → Agents (agent-presets.json). UI only. */
  "agentPresets.list": z.object({}),
  /** Adds (no id) or replaces a preset; it is listed by agents.list at once. UI only. */
  "agentPresets.save": z.object({ preset: AgentPresetSchema }),
  /** Removes a preset; its running sessions end. UI only. */
  "agentPresets.remove": z.object({ id: z.string().min(1).max(60) }),
  /**
   * Runs a saved preset once on a sample message in a new chat (of the project, if given) and
   * waits for the answer. Only its read tools are offered (no Hub), so a test never writes. UI only.
   */
  "agentPresets.test": z.object({ id: z.string().min(1).max(60), text: z.string().trim().min(1).max(4000), projectId: z.string().optional() }),
  /** Fetches a remote agent's A2A Agent Card (the user pressed Test). Sends no key and no message. UI only. */
  "agents.testA2a": z.object({ url: z.string().min(1).max(2000) }),
  /** Adds a remote A2A agent: fetches its card again and saves it off (a2a-agents.json). The key stays in memory; the desktop app also puts it in the keychain. UI only. */
  "agents.saveA2a": z.object({ url: z.string().min(1).max(2000), name: z.string().trim().max(80).optional(), auth: A2aAuthSchema.default({ kind: "none" }), apiKey: z.string().max(8000).optional(), timeoutMs: z.number().int().min(5_000).max(3_600_000).optional() }),
  /** Sets (or, with an empty value, clears) a remote agent's key for this run of the Core. UI only. */
  "agents.setA2aKey": z.object({ id: z.string().regex(A2A_ID_RE), apiKey: z.string().max(8000) }),
  /** Removes a remote agent and what it remembered per chat. UI only. */
  "agents.removeA2a": z.object({ id: z.string().regex(A2A_ID_RE) }),
  /** Publishing agents to other machines over A2A: the switch, the agents, caller keys and the audit (a2aPublish.ts). UI only. */
  ...A2aPublishRequestSchemas,
  /** The web connector (Connections → Desktop remote): the switch, the address, sign-ins, connections and the audit (webConnector.ts). UI only. */
  ...WebConnectorRequestSchemas,
  /** Who is doing what, limits and the chat queue (ops.ts). */
  ...OpsRequestSchemas,
  /** Display name of a provider account and the runtime settings of an agent (connSettings.ts). UI only. */
  ...ConnSettingsRequestSchemas,
  /** RAM guard next to Revit: settings, the Shell's memory reports (ramGuard.ts). UI only. */
  ...RamGuardRequestSchemas,
  /** Desktop control: the setting, the session and Stop (desktopControl.ts). UI only. */
  ...DesktopControlRequestSchemas,
  /** The free local model: first-run choice, packs, warm-up, Ollama pull and context (localModel.ts). UI only. */
  ...LocalModelRequestSchemas,
  /** Model slots: one model per function, RAM order (modelSlots.ts, LM19). UI only. */
  ...ModelSlotsRequestSchemas,
  /** Artifacts of a chat: list, read, delete (artifacts.ts). Delete is UI only. */
  ...ArtifactRequestSchemas,
  /** Scheduled checks and their questions (schedules.ts). */
  ...ScheduleRequestSchemas,
  /** MCP server health and restart (mcpHealth.ts). */
  ...McpHealthRequestSchemas,
  /** Installing a known agent's CLI from fixed package names (agentInstall.ts). */
  ...AgentInstallRequestSchemas,
  /** The project menu: open the folder in a program, project scripts (projectMenu.ts). */
  ...ProjectMenuRequestSchemas,
  ...ProjectFileRequestSchemas,
  /** The audit log across chats and its CSV export (audit.ts). UI only. */
  ...AuditRequestSchemas,
  /** The `t3lab` CLI on PATH, and Add to PATH for the current user (cliPath.ts). */
  ...CliPathRequestSchemas,
  /** Discipline profiles and "make agents" (disciplines.ts). */
  ...DisciplinesRequestSchemas,
  /** Posting a report or a run summary to a Microsoft Teams channel through a Workflows webhook (teamsCard.ts). UI only. */
  ...NotifyRequestSchemas,
  /** Questions from a Teams channel through an outgoing webhook: the key per project and the callback URL (teamsInbound.ts). UI only. */
  ...TeamsInboundRequestSchemas,
  /** Agent teams: team definitions (agentTeams.*) and a chat's team (teamChat.*) (agentTeams.ts, roadmap/n-agent-teams-plan.md NP.1.1). */
  ...AgentTeamsRequestSchemas,
  /** "Plan with a team" sessions (planner.ts). */
  ...PlannerRequestSchemas,
  /** Recipes: a Code Mode script saved with inputs and run again without a model (recipes.ts). Save and delete are UI only. */
  ...RecipeRequestSchemas,
  /** Skill versions, roll back and refining a skill after a correction (skillVersions.ts, LM24). User only. */
  ...SkillVersionRequestSchemas,
  /** The BIM project assistant: task cards from the project folder and local sources (assistant.ts, roadmap AB). UI only. */
  ...AssistantRequestSchemas,
} as const;

export type Method = keyof typeof RequestSchemas;
export type Params<M extends Method> = z.input<(typeof RequestSchemas)[M]>;

export interface Project {
  id: string;
  name: string;
  /** Always sent to the model as the system prompt for this project's chats. */
  instructions: string;
  /** Folder the built-in Files tool may read. */
  rootFolder: string | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  projectId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Agent teams: the chat's role in a team (a team chat's lead, a member's chat, a planning chat). Unset: an ordinary chat. */
  team?: ConversationTeam;
}

export interface ConversationSearchHit {
  conversationId: string;
  title: string;
  messageId: string;
  snippet: string;
}

export interface ProviderAccount {
  id: string;
  kind: ProviderKind;
  label: string;
  /**
   * Where the key or login comes from, shown in the UI. Never the secret itself.
   * "session": typed in the UI and kept in the Core's memory until it stops.
   */
  credential: "env" | "keychain" | "none" | "local" | "session";
  /** The server address, for model servers. Shown in Settings → Network calls. */
  baseUrl?: string;
  /** Where the model runs. "this-pc" and "lan" are local; "cloud" leaves the office. */
  where?: ServerWhere;
  /** Added by the user (provider.addServer), so it can be removed. */
  custom?: boolean;
  /** For custom servers: the environment variable the Core reads the key from at start. */
  keyRef?: string;
}

export interface Results extends ApsResults, MicrosoftResults, ChatgptResults, ClashResults, ScanTableResults, PageReaderResults, UserToolResults, A2aPublishResults, OpsResults, ConnSettingsResults, RamGuardResults, DesktopControlResults, LocalModelResults, ModelSlotsResults, McpHealthResults, AgentInstallResults, ProjectMenuResults, ProjectFileResults, AuditResults, CliPathResults, DisciplinesResults, ArtifactResults, NotifyResults, TeamsInboundResults, WebConnectorResults, ScheduleResults, AgentTeamsResults, PlannerResults, RecipeResults, SkillVersionResults, AssistantResults {
  "core.info": { version: string; hostName: string; dataDir: string; mcpConfigPath: string; mcpConfigError?: string; agentsConfigPath: string; agentsConfigError?: string; accountsPath?: string; accountsError?: string; cli: { enabled: boolean; discoveryFile?: string } };
  "fallback.get": FallbackSettings;
  "fallback.set": FallbackEntry;
  "fallback.forget": { ok: boolean };
  "fallback.localOnly": FallbackSettings;
  "consent.respond": { ok: boolean };
  "consent.pending": BusEvent<ConsentRequestedPayload>[];
  "agents.saveProcess": AgentDescriptor;
  "agents.removeProcess": { ok: boolean };
  "agents.processConfig": ProcessAgentConfig;
  "agentPresets.list": AgentPreset[];
  "agentPresets.save": { preset: AgentPreset; agent: AgentDescriptor };
  "agentPresets.remove": { ok: boolean };
  "agentPresets.test": AgentPresetTestResult;
  "agents.testA2a": A2aCardTest;
  "agents.saveA2a": AgentDescriptor;
  "agents.setA2aKey": AgentDescriptor;
  "agents.removeA2a": { ok: boolean };
  "conversation.create": Conversation;
  "conversation.list": Conversation[];
  "conversation.search": ConversationSearchHit[];
  "project.list": Project[];
  "project.create": Project;
  "project.update": Project;
  "project.delete": { ok: true };
  "project.discover": ProjectDiscovery;
  "conversation.events": BusEvent[];
  /** `hasMore`: older events exist; pass `beforeSeq` as `beforeSeq` of conversation.events for the next page. Only set when the request had `limit`. */
  "events.subscribe": { ok: true; replayed: number; hasMore?: boolean; beforeSeq?: number };
  "events.unsubscribe": { ok: true };
  "chat.send": { runId: string; messageId: string; route?: RouteDecision };
  "multi.pick": { ok: true; choice: number | null; discarded: number };
  "multi.judge": { runId: string; messageId: string };
  "run.cancel": { ok: boolean };
  "runs.active": ActiveRun[];
  "permission.respond": { ok: boolean };
  "permissions.get": PermissionSettings & { policy: PermissionPolicy; file?: string };
  "policy.get": ItPolicyState;
  "features.get": FeaturesState;
  "features.set": FeaturesState;
  "network.get": NetworkState;
  "network.set": NetworkState;
  "network.test": NetworkTestResult;
  "permissions.addRule": PermissionRule;
  "permissions.updateRule": PermissionRule;
  "permissions.deleteRule": { ok: boolean };
  "permissions.setMode": PermissionSettings & { policy: PermissionPolicy; file?: string };
  "permissions.setWeakModels": PermissionSettings & { policy: PermissionPolicy; file?: string };
  "permissions.explain": ToolPermissionRow[];
  "checks.get": { checks: CheckDef[]; file?: string; defaults: boolean };
  "checks.set": { checks: CheckDef[]; file?: string; defaults: boolean };
  "report.export": ReportFile;
  "changeset.applyToCopy": ChangeSet;
  "agents.list": AgentDescriptor[];
  "agents.setEnabled": AgentDescriptor;
  "agents.check": AgentCheck;
  "agents.warm": { started: boolean };
  "agents.setDelegatable": AgentDescriptor;
  "question.respond": QuestionRespondResult;
  "pipeline.list": Pipeline[];
  "pipeline.save": Pipeline;
  "pipeline.delete": { ok: boolean };
  "pipeline.run": { runId: string; messageId: string };
  "parallel.run": { runId: string; messageId: string };
  "group.run": { runId: string; messageId: string };
  "group.say": { messageId: string };
  "chat.handoff": { runId: string; handoffId: string };
  "hub.settings": { settings: HubSettings; defaults: HubSettings };
  "hub.setSettings": HubSettings;
  "tools.list": ToolInfo[];
  "tools.call": { text: string; isError: boolean; durationMs: number; conversationId: string };
  /** pending: permission requests; questions: ask_user questions still open (both from every chat). */
  "approvals.subscribe": { pending: BusEvent<PermissionRequestedPayload>[]; questions: BusEvent<QuestionAskedPayload>[]; /** Memory proposals still waiting, from every chat. */ proposals?: BusEvent<MemoryProposedPayload>[]; /** Cloud fallback consent cards still open (4.5); answered with consent.respond. */ consents?: BusEvent<ConsentRequestedPayload>[]; /** Agent teams (N03): plan proposals waiting for Accept, from every planning chat. */ plans?: BusEvent<PlannerProposedPayload>[] };
  "tools.servers": ToolServerInfo[];
  "mcpCatalog.list": McpCatalogItem[];
  "mcpCatalog.connect": McpCatalogItem;
  "mcpCatalog.disconnect": McpCatalogItem;
  "mcpCatalog.install": McpCatalogItem;
  "mcpCatalog.uninstall": McpCatalogItem;
  "mcpCatalog.sources": McpCatalogSources;
  "mcpCatalog.reload": McpCatalogSources;
  "hostAddins.status": HostAddinStatus[];
  "hostAddins.install": HostAddinResult;
  "hostAddins.latest": HostAddinLatest[];
  "hostAddins.check": HostAddinResult;
  "hostAddins.uninstall": HostAddinResult;
  "hostApps.status": HostAppStatus[];
  "hostApps.check": HostAppCheck;
  "skills.list": Skill[];
  "skills.save": Skill;
  "skills.delete": { ok: true };
  "drawings.list": DrawingFile[];
  "drawings.open": DrawingSet;
  "drawings.ocr": DrawingSet;
  "knowledge.list": KnowledgeBase[];
  "knowledge.files": KnowledgeFile[];
  "knowledge.create": KnowledgeBase;
  "knowledge.addSources": KnowledgeBase;
  "knowledge.reindex": KnowledgeBase;
  "knowledge.removeDocument": KnowledgeBase;
  "knowledge.delete": { ok: boolean };
  "knowledge.search": KnowledgeHit[];
  "knowledge.embeddingModels": ModelInfo[];
  "knowledge.setEmbedding": KnowledgeBase;
  "knowledge.embed": KnowledgeBase;
  "knowledge.chunks": KnowledgeChunkPage;
  "knowledge.retrieve": KnowledgeRetrieval;
  "knowledge.setSettings": KnowledgeBase;
  "knowledge.addUrl": KnowledgeBase;
  "knowledge.refreshUrl": KnowledgeBase;
  "knowledge.localModel": LocalModelStatus;
  "knowledge.installLocalModel": LocalModelStatus;
  "knowledge.network": KnowledgeNetworkInfo;
  "knowledge.tables": KnowledgeTables;
  "knowledge.vectorMap": VectorMap;
  "knowledge.probe": VectorProbe;
  "ocr.status": OcrStatus;
  "ocr.install": OcrStatus;
  "improve.profile": { current: ProfileVersion | null; history: ProfileVersion[] };
  "improve.setProfile": ProfileVersion;
  "improve.undo": ProfileVersion | null;
  "improve.cases": EvalCase[];
  "improve.runEvals": EvalRun;
  "improve.evalRun": EvalRun;
  "improve.optimize": ImproveProposal;
  "improve.harness": ImproveProposal;
  "improve.harnessEstimate": HarnessEstimate;
  "improve.measureHarness": ImproveProposal;
  "improve.proposal": ImproveProposal;
  "improve.proposals": ImproveProposal[];
  "improve.apply": ProfileVersion;
  "improve.dismiss": ImproveProposal;
  "improve.cancel": { ok: boolean };
  "perf.stats": PerfStats;
  "usage.summary": UsageSummary;
  "improve.scorecard": Scorecard;
  "guards.get": { settings: GuardSettings; defaults: GuardSettings };
  "guards.set": GuardSettings;
  "packs.list": PacksState;
  "packs.setEnabled": PacksState;
  "packs.create": PacksState;
  "packs.publish": PacksState;
  "packs.updates.set": PacksState;
  "packs.updates.check": PacksState;
  "packs.updates.apply": PacksState;
  "packs.updates.rollback": PacksState;
  "health.history": HealthModelHistory[];
  "changeset.list": ChangeSet[];
  "changeset.content": ChangeItemContent;
  "changeset.apply": ChangeSet;
  "changeset.overlaps": ChangeSetOverlapInfo[];
  "changeset.discard": ChangeSet;
  "changeset.exclude": ChangeSet;
  "changeset.undo": ChangeSet;
  "changeset.select": { selected: number; missing: number[] };
  "changeset.repreview": ChangeSet;
  "changeset.settings": ChangeSetSettings;
  "batch.list": BatchRun[];
  "batch.get": BatchRun;
  /** windows: the connected Revit windows that can run the batch. */
  "batch.scan": { folder: string; files: { path: string; name: string; size: number }[]; windows: { id: string; version: string; document?: string }[] };
  "batch.start": BatchRun;
  "batch.cancel": BatchRun;
  "batch.exclude": BatchRun;
  "batch.apply": BatchRun;
  "batch.discard": BatchRun;
  "batch.csv": { csv: string; file?: string };
  "batch.subscribe": { ok: true };
  "changeset.setSettings": ChangeSetSettings;
  "memory.list": Memory[];
  "memory.create": Memory;
  "memory.update": Memory;
  "memory.delete": { ok: boolean };
  "memory.consolidate": MemoryConsolidation;
  "memory.applyConsolidation": { added: number; archived: number };
  "skills.proposals": SkillProposal[];
  "skills.rejectProposal": SkillProposal;
  /** helper: the model of the helper slot (LM19) that reviews when no model is set, and whether it runs on this PC or the LAN (LM23). */
  "learning.settings": { settings: LearningSettings; defaults: LearningSettings; helper?: { accountId: string; model: string; local: boolean } };
  "learning.setSettings": LearningSettings;
  "training.export": TrainingExportResult;
  "context.inspect": ContextSnapshot;
  "composer.suggest": MentionSuggestion[];
  "composer.resolve": { attachments: ResolvedAttachment[]; pdf?: ResolvedAttachment & { ref?: AttachmentRef }; office?: ResolvedAttachment & { ref?: AttachmentRef } };
  "context.settings": { settings: ContextSettings; defaults: ContextSettings };
  "context.compact": { compacted: boolean; turns: number; tokensBefore: number; tokensAfter: number; reason?: string };
  "ui.settings": UiSettings;
  "ui.setSettings": UiSettings;
  "knowledge.importRevit": { path: string; title: string; categories: number; elements: number; truncated: boolean };
  "prices.get": PriceTable;
  "prices.set": PriceTable;
  "extensions.list": Extension[];
  "extensions.parse": ParsedSnippet;
  "extensions.test": ExtensionTestResult;
  "extensions.save": Extension;
  "extensions.remove": { ok: true };
  "extensions.restart": Extension;
  "extensions.setEnabled": Extension;
  "extensions.signIn": Extension;
  "extensions.signOut": Extension;
  "team.get": TeamState;
  "team.roles": TeamRolesState;
  "team.setPerson": TeamRolesState;
  "team.set": TeamState;
  "team.sync": TeamState;
  "team.conflict": TeamState;
  "team.addExtension": TeamState;
  "routing.get": { table: RoutingTable; latest?: RoutingEval };
  "routing.evaluate": RoutingEval;
  "routing.eval": RoutingEval;
  "routing.cancel": RoutingEval;
  "routing.apply": RoutingTable;
  "autoModel.get": AutoModelSettings;
  "autoModel.set": AutoModelSettings;
  "autoModel.localFirst": AutoModelSettings;
  "autoModel.stats": { stats: AutoModelStats; learned: LearnedRow[]; evalRows: number };
  "autoModel.feedback": { ok: boolean; vote: "up" | "down" | null };
  "draft.get": { draft: Record<string, unknown>; updatedAt: string } | null;
  "draft.save": { ok: true };
  "inbox.list": InboxList;
  "inbox.seen": { ok: true };
  "context.setSettings": ContextSettings;
  "providers.list": ProviderAccount[];
  "queue.list": QueueInfo[];
  "queue.set": QueueInfo;
  "provider.models": ModelInfo[];
  "provider.health": HealthResult;
  "provider.cloudSettings": CloudProviderConnection[];
  "provider.saveCloudSettings": { ok: true };
  "provider.removeCloudSettings": { ok: true };
  "provider.addServer": ProviderAccount;
  "provider.setKey": ProviderAccount;
  "provider.removeKey": { ok: boolean };
  "agents.ask": AgentAskResult;
  "agents.result": AgentAskResult;
  "mcpClients.list": McpClientInfo[];
  "mcpClients.connect": McpClientInfo;
  "mcpClients.disconnect": McpClientInfo;
  "provider.removeServer": { ok: boolean };
  "provider.testServer": HealthResult;
  "provider.findLocalServers": LocalServerScan;
  "device.self": { id: string; name: string; scopes: DeviceScope[] } | null;
  /** `saved` false: no Shell runs this Core, so the value lives in the Core's memory until it stops. */
  "keychain.set": { saved: boolean };
  "keychain.delete": { ok: boolean };
  "keychain.has": { exists: boolean };
  /** `sent` false: no Shell runs this Core (dev), so there is nothing to update this way. */
  "shell.updateNow": { sent: boolean };
  "devices.list": Device[];
  "devices.audit": DeviceAuditEntry[];
  "devices.pairStart": PairingCode;
  "devices.pairCancel": { ok: true };
  "devices.update": Device;
  "devices.revoke": { ok: boolean };
  "remote.status": RemoteStatus;
  "remote.setLan": RemoteStatus;
  "remote.tailscaleServe": RemoteStatus;
  "remote.tailscaleStop": RemoteStatus;
}

export interface RpcRequest<M extends Method = Method> {
  id: number;
  method: M;
  params: Params<M>;
}

export interface RpcError {
  /** changeset_overlap: changeset.apply refused because another open set changes the same element or file (CHANGESET_OVERLAP). */
  code: "bad_request" | "not_found" | "unauthorized" | "forbidden" | "internal" | "unknown_method" | "changeset_overlap";
  message: string;
}

export type ServerMessage =
  | { id: number; result: unknown }
  | { id: number; error: RpcError }
  | { type: "event"; event: BusEvent }
  /** Permission events of any conversation, after approvals.subscribe. Separate from "event" so per-chat replay is not affected. */
  | { type: "approval"; event: BusEvent }
  /** The IT policy changed on disk and was applied (UI token only; docs/it-deployment.md). */
  | { type: "policy"; state: ItPolicyState }
  /** A feature switch or its lock changed: by the user, a feature's own setting or the IT policy (UI token only). */
  | { type: "features"; state: FeaturesState }
  /** The project file of a project changed on disk (null: the user's own defaults changed, every project). UI token only; re-read projectFile.get. */
  | { type: "projectFile"; projectId: string | null }
  /** A batch run changed (after batch.subscribe). */
  | { type: "batch"; batch: BatchRun }
  /** Web connector sign-ins waiting for Allow changed (UI token only). */
  | { type: "webConnector"; pending: WebPendingRequest[] }
  /** A subagent run ended (subagents.finished), after inbox.list (UI token only). */
  | { type: "inbox"; event: BusEvent }
  /** The whole status of one team chat, after teamChat.status (UI token, device with read); at most one push per chat per 250 ms. */
  | { type: "team"; status: TeamChatStatus }
  /** Assistant cards of a project changed (after assistant.cards; UI token only). Ids only: read the cards again. */
  | { type: "assistant"; change: AssistantChange }
  /** Phones waiting for Allow after a Microsoft account pairing (BA45; UI token only). */
  | { type: "microsoftPair"; pending: MicrosoftPairRequest[] }
  | { type: "hello"; version: string };
