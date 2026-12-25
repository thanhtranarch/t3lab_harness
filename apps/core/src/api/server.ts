import type { HealthStore } from "../rules/health.js";
import { homedir, hostname } from "node:os";
import { type AgentAskResult, AUTO_AGENT_ID, DESKTOP_CONTROL_SERVER, EMPTY_PRICES, CLOUD_PROVIDER_KINDS, IDEMPOTENT_METHODS, PAGE_STATE_EVENT_TYPES, FEATURE_OFF_MESSAGE, POLICY_OFF_MESSAGE, parseMcpSnippet, type ProjectFile, type ProjectScriptInput, type RouteDecision } from "@t3lab/protocol";
import { McpClientError, type McpClients } from "../clients/mcpClients.js";
import type { RouterService } from "../routing/service.js";
import type { AutoModelService } from "../agents/autoModel.js";
import { ExtensionError, type ExtensionStore } from "../tools/extensions.js";
import { UserToolError, type UserToolStore } from "../tools/userTools.js";
import type { PriceStore } from "../pricing/store.js";
import { buildUsageSummary, USAGE_EVENT_TYPES, usageSince } from "../usage/summary.js";
import { exportRevitModel, revitExportPath, writeRevitExport, type RevitReader } from "../knowledge/revitExport.js";
import { IdempotencyCache, IdempotencyConflict } from "./idempotency.js";
import type { CloudProviders } from "../providers/cloudProviders.js";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";
import {
  DEFAULT_CONTEXT_SETTINGS, DEFAULT_LEARNING_SETTINGS, MEMORY_DEFAULTS, scanRefusal, scanText, DEFAULT_GUARDS, DEFAULT_HUB_SETTINGS, DEVICE_CLOSED_CODE, WEB_API_LEVEL, WEB_PAIR_FINISH_ROUTE, WEB_PAIR_START_ROUTE, DRAWING_FILE_ROUTE, MODEL_FILE_ROUTE, MS_PAIR_POLL_ROUTE, MS_PAIR_START_ROUTE, PAIR_ROUTE, RequestSchemas, TICKET_ROUTE, batchCopyFolder, deviceMayCall,
  presetIdFor, presetModelMode, type AgentPreset, type MessageCreatedPayload, type RunFailedPayload, type ToolCallPayload,
  type BatchRun, type BusEvent, type MemoryProposedPayload, type ContextSettings, type Device, type Method, type PermissionDecision, type ProxySettings, type RpcError, type Results, type RunStartedPayload, type ServerMessage,
} from "@t3lab/protocol";
import { ChecksError, type ChecksStore } from "../checks/checks.js";
import { ReportError, type ReportService } from "../reports/reports.js";
import { WebSocketServer, type WebSocket } from "ws";
import type { DrawingIndex } from "../drawings/index.js";
import type { KnowledgeWorker } from "../worker/knowledge.js";
import { builtinFound, type BuiltinRuntime } from "../providers/builtin.js";
import { KnowledgeError, type KnowledgeService } from "../knowledge/service.js";
import type { VectorMaps } from "../knowledge/vectorMap.js";
import type { ImproveService } from "../improve/service.js";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { GuardStore } from "../orchestrator/guards.js";
import { ChangeSetError, type ChangeSets } from "../changesets/changesets.js";
import { BatchError, type BatchService } from "../batch/batch.js";
import { SendError, type Runner } from "../orchestrator/runner.js";
import { keyProvider, type ProviderRegistry } from "../providers/registry.js";
import { ServerInputError, type CustomServers } from "../providers/servers.js";
import { findLocalServers } from "../providers/discover.js";
import type { ToolHost } from "../tools/host.js";
import { CatalogError, type McpCatalog } from "../tools/mcpCatalog.js";
import { PermissionRuleError, type PermissionEngine } from "../tools/permissions.js";
import { serveDrawingFile } from "./drawingFile.js";
import { ApsError, ClashError, apsRpc, isApsRpc } from "./apsRpc.js";
import { ChatgptError, type ChatgptAuth } from "../providers/chatgptAuth.js";
import { ScanTablesError, isScanTablesRpc, scanTablesDeviceCheck, scanTablesRpc } from "./scanTablesRpc.js";
import type { ScanTables } from "../tables/scan.js";
import { AuditRpcError, auditRpc, isAuditRpc } from "./auditRpc.js";
import { OpsRpcError, isOpsRpc, opsRpc, type OpsService } from "./opsRpc.js";
import { DesktopControlRpcError, desktopControlRpc, isDesktopControlRpc } from "./desktopControlRpc.js";
import { RamGuardRpcError, isRamGuardRpc, ramGuardRpc } from "./ramGuardRpc.js";
import { LocalModelRpcError, isLocalModelRpc, localModelRpc } from "./localModelRpc.js";
import type { LocalModelService } from "../providers/localModel.js";
import { SlotError, type SlotManager } from "../providers/slots.js";
import { ConnSettingsRpcError, connSettingsRpc, isConnSettingsRpc } from "./connSettingsRpc.js";
import { DisciplinesRpcError, disciplinesRpc, isDisciplinesRpc, type DisciplinesService } from "./disciplinesRpc.js";
import { AgentTeamsRpcError, agentTeamsRpc, createTeamChat, isAgentTeamsRpc, type AgentTeamsRpcDeps } from "./agentTeamsRpc.js";
import { PlannerRpcError, isPlannerRpc, plannerRpc } from "./plannerRpc.js";
import { AssistantRpcError, assistantRpc, isAssistantRpc, type AssistantZonesDeps } from "./assistantRpc.js";
import { MicrosoftRpcError, isMicrosoftRpc, microsoftRpc } from "./microsoftRpc.js";
import type { MicrosoftAuth } from "../microsoft/auth.js";
import type { MicrosoftPairing } from "../microsoft/pairing.js";
import type { OutlookSource } from "../assistant/msGraph/outlook.js";
import type { DesktopControl } from "../desktop/control.js";
import type { AssistantService } from "../assistant/service.js";
import type { DisciplineStore } from "../disciplines/store.js";
import type { AgentTeamService } from "../agentTeams/service.js";
import type { TeamStatusService } from "../agentTeams/status.js";
import type { PlannerService } from "../planner/service.js";
import { ArtifactRpcError, artifactsRpc, isArtifactRpc } from "./artifactsRpc.js";
import type { ArtifactService } from "../artifacts/service.js";
import { ArtifactFrameCanary, noteArtifactFrameRequest, serveArtifactFrame } from "../artifacts/framePage.js";
import { NotifyRpcError, isNotifyRpc, notifyRpc, type NotifyService } from "./notifyRpc.js";
import { WebConnectorRpcError, isWebConnectorRpc, webConnectorRpc } from "./webConnectorRpc.js";
import type { WebConnectorService } from "../web/service.js";
import { SchedulesRpcError, answerDurable, isSchedulesRpc, schedulesRpc, whoFromVia, type SchedulesService } from "./schedulesRpc.js";
import { McpHealthRpcError, isMcpHealthRpc, mcpHealthRpc, type McpHealthService } from "./mcpHealthRpc.js";
import { AgentInstallRpcError, agentInstallRpc, isAgentInstallRpc } from "./agentInstallRpc.js";
import type { AgentInstallService } from "../agents/install.js";
import { CliPathError, type CliPathService } from "../clients/cliPath.js";
import { PageReaderError, isPageReaderRpc, pageReaderRpc } from "./pageReaderRpc.js";
import type { PageReader } from "../drawings/vision.js";
import type { ApsAuth } from "../aps/auth.js";
import type { ApsData } from "../aps/dm.js";
import { serveViewerPage } from "../aps/viewerPage.js";
import type { ClashService } from "../clash/service.js";
import type { IssueStore } from "../issues/store.js";
import type { MemoryStore } from "../context/memories.js";
import type { ContextEngine, ContextSettingsStore } from "../context/engine.js";
import type { UiSettingsStore } from "../ui/settings.js";
import { ProjectFileError, type ProjectFileLoader } from "../projects/projectFile.js";
import { ProjectMenuError, type ProjectMenu, type ProjectScriptStore } from "../projects/menu.js";
import { ComposerError, type Composer } from "../composer/attachments.js";
import { discoverProjects } from "../projects/discover.js";
import { PairingError, type DeviceStore } from "../remote/devices.js";
import { forDeviceEvent, viaOf } from "./via.js";
import { RemoteService } from "../remote/service.js";
import type { Exec, RemoteSettingsStore } from "../remote/settings.js";
import { HostInstallError, type HostAddinInstaller } from "../hosts/install.js";
import type { HostApps } from "../hosts/apps.js";
import { SkillError, type SkillStore } from "../skills/skills.js";
import type { SkillProposals } from "../skills/proposals.js";
import type { SkillVersions } from "../skills/versions.js";
import type { SkillRefiner } from "../skills/refine.js";
import type { LearningReview } from "../improve/learning.js";
import type { TrainingExporter } from "../improve/trainingExport.js";
import { consolidate } from "../context/consolidate.js";
import { TeamError, type TeamSync } from "../team/sync.js";
import type { TeamLearning } from "../team/learning.js";
import type { TeamRoles } from "../team/roles.js";
import { checkRole } from "./roleGate.js";
import { PackError } from "../packs/publish.js";
import type { PackService } from "../packs/service.js";
import { SECURITY_HEADERS, classify, originAllowed, safeUrl, serveStatic, type Caller, type Listener } from "./web.js";
import { webShellCorsHeaders, webShellOrigin, webShellTokenOk, type WebShellAccess } from "../webShell/access.js";
import type { KeychainRelay, ShellCommand } from "../webShell/relay.js";
import type { WebCodePairing } from "../webShell/codePair.js";
import type { Hub } from "../hub/hub.js";
import type { HubSettingsStore, PipelineStore } from "../hub/store.js";
import type { FallbackStore } from "../providers/fallback.js";
import { ProcessJsonAgent, type ProcessAgentOptions, type ProcessAgentStore } from "../agents/process.js";
import { PresetAgent, type AgentPresetStore } from "../agents/presets.js";
import { A2aAgent, fetchAgentCard, newA2aConfig, type A2aAgentOptions } from "../agents/a2a.js";
import type { AgentRegistry } from "../agents/runtime.js";
import { OrgPolicy, PolicyError } from "../policy/policy.js";
import { FeatureSwitchError, type FeatureSwitches } from "../features/switches.js";
import { NetworkError, type NetworkService } from "../net/service.js";
import type { A2aPublishStore, A2aTaskHost } from "../agents/a2aPublish.js";
import type { SecretMasker } from "../security/masker.js";
import { handleA2aRoute } from "./a2aRoutes.js";
import { inboxList } from "./inboxRpc.js";
import { RecipeService } from "../recipes/service.js";

export interface ServerDeps {
  host: string;
  port: number;
  token: string;
  /** The web shell (roadmap/ws-web-shell.md): the web token, accepted from its web origins on loopback only. */
  webShell?: WebShellAccess;
  /** The web shell's keychain: names and values go to the Shell (webShell/relay.ts). */
  keychain?: KeychainRelay;
  /** Commands to the Shell ("update now"); false without a Shell. */
  shellCommand?: (cmd: ShellCommand) => boolean;
  /** Pairing the web shell with a code the Shell shows on this PC (webShell/codePair.ts); only with a Shell. */
  webCodes?: WebCodePairing;
  /** Token with the CLI scope (CLI_METHODS only). */
  cliToken?: string;
  version: string;
  dataDir: string;
  mcpConfig?: { path: string; error?: string };
  agentsConfig?: { path: string; error?: string };
  cli?: { enabled: boolean; discoveryFile?: string };
  /** One-click MCP setup in other apps (Connections → AI services → Other apps). */
  mcpClients?: McpClients;
  /** Turns CLI access on and keeps it on after restarts (the apps connect through the CLI). */
  enableCli?: () => void;
  store: Store;
  bus: EventBus;
  runner: Runner;
  providers: ProviderRegistry;
  /** Custom model servers. Account editing is for the UI token only, never in CLI_METHODS. */
  servers?: CustomServers;
  cloudProviders?: CloudProviders;
  tools: ToolHost;
  /** Built-in MCP catalogue. Connect and disconnect are for the UI token only, never in CLI_METHODS. */
  catalog?: McpCatalog;
  permissions: PermissionEngine;
  drawings: DrawingIndex;
  knowledge: KnowledgeWorker;
  /** The built-in local model server (LM15). */
  builtin?: BuiltinRuntime;
  /** The free local model: first-run choice, packs, warm-up (LM03, LM05, LM17). */
  localModel?: LocalModelService;
  /** Model slots (LM19). UI token only. */
  slots?: SlotManager;
  /** Knowledge bases. Changes are for the UI token only, never in CLI_METHODS. */
  kb: KnowledgeService;
  /** Tables on scanned pages (8.1). Settings and runs are USER_ONLY_METHODS; devices list, accept and reject. */
  scanTables?: ScanTables;
  /** Who is doing what, limits, chat queue (ops.*, chatQueue.*). Not wired yet. */
  ops?: OpsService;
  /** Artifacts of the chats: list and get (a device with read too), delete (USER_ONLY). Never in CLI_METHODS. */
  artifacts?: ArtifactService;
  /** The sandbox probe canary (A13); tests pass their own. Left out: a new one. */
  artifactCanary?: ArtifactFrameCanary;
  /** Posting to a Microsoft Teams channel (notify.teams.*). */
  notify?: NotifyService;
  /** Scheduled checks and durable questions (J.3.11). Editing, run now, mute and dismiss are USER_ONLY_METHODS. */
  schedules?: SchedulesService;
  /** MCP server health (mcp.health, mcp.restart). Not wired yet. */
  mcpHealth?: McpHealthService;
  /** Install for known agents (agents.install and its status); USER_ONLY_METHODS. */
  agentInstall?: AgentInstallService;
  /** Opens a terminal that shows an agent's sign-in command (agents.openTerminal). */
  openTerminal?: (step: import("@t3lab/protocol").AgentInstallStep) => boolean;
  /** Opens a page in the system browser (agents.openSignIn); tests pass a fake. */
  openUrl?: (url: string) => boolean;
  /** The `t3lab` CLI on PATH and Add to PATH for the current user (cli.pathStatus, cli.addToPath); USER_ONLY_METHODS. */
  cliPath?: CliPathService;
  /** Vision OCR of pages and title blocks (2.7 step 3). Settings, consent and runs are USER_ONLY_METHODS. */
  pageReader?: PageReader;
  /** Vector map and query probe (8.4). UI token only, never in CLI_METHODS. */
  vectorMaps?: VectorMaps;
  improve: ImproveService;
  guards: GuardStore;
  /** Change sets. Apply, discard, exclude, undo and select are the user's actions: never in CLI_METHODS. */
  changes?: ChangeSets;
  /** Batch runs over closed Revit files. Start and apply are USER_ONLY_METHODS. */
  batches?: BatchService;
  /** Memories. Every change is the user's action: never in CLI_METHODS (7.5). */
  memories?: MemoryStore;
  context?: ContextEngine;
  contextSettings?: ContextSettingsStore;
  /** UI language and the agent's answer language (12.2). UI token only. */
  uiSettings?: UiSettingsStore;
  /** The project menu: open the folder in a program, project scripts. UI token only, never in CLI_METHODS. */
  projectMenu?: { menu: ProjectMenu; scripts: ProjectScriptStore };
  /** The project file (F03). UI token only. */
  projectFile?: ProjectFileLoader;
  /** `@` mentions and attachments (step 17). Its RPCs are for the UI token only, never in CLI_METHODS. */
  composer?: Composer;
  /** Paired devices (9.7). Device tokens may call DEVICE_SCOPE_METHODS of their scopes only. */
  devices?: DeviceStore;
  /** The phone routes: LAN listener and Tailscale. Management is for the UI token only. */
  remote?: { settings: RemoteSettingsStore; exec?: Exec; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform };
  /** Where "Find my projects" looks (project.discover): tests point it at fake history folders. */
  discover?: { home?: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform };
  /** The agent router (P1). */
  router?: RouterService;
  /** Auto model (the owner's request of 2026-11-30): pools, learning, stats. */
  autoModel?: AutoModelService;
  /** MCP servers added in the app. */
  extensions?: ExtensionStore;
  /** HTTP and script tools made in Builder. UI token only. */
  userTools?: UserToolStore;
  /** The user's model prices. */
  prices?: PriceStore;
  /** Read tools of the running Revit add-in, for exporting the open model to knowledge. */
  revitReader?: RevitReader;
  /** One-click install of the external Revit / AutoCAD add-ins (6.7). Its RPCs are USER_ONLY_METHODS: the UI token only. */
  hostAddins?: HostAddinInstaller;
  hostApps?: HostApps;
  /** Skills (`$`). Editing is USER_ONLY; devices with the send scope may list them. */
  skills?: SkillStore;
  /** Agents' skill proposals (11). Listing, applying (skills.save) and rejecting are USER_ONLY. */
  skillProposals?: SkillProposals;
  /** Skill versions and roll back, and refining a skill after a correction (LM24). USER_ONLY. */
  skillVersions?: SkillVersions;
  skillRefiner?: SkillRefiner;
  /** The post-run learning review (7.6). Its settings are USER_ONLY. */
  learning?: LearningReview;
  /** LM11: approved runs and recipes as training JSONL in <data>/training (UI only). */
  training?: TrainingExporter;
  /** The built web app served at `/` (apps/desktop/dist or resources/ui). */
  uiDir?: string;
  /** Ports tried in order for the loopback listener (0 = any free port); default [port]. */
  ports?: number[];
  /** The Hub (5.4). Its switches are for the UI token only; question answers also for a device with the approve scope. Never in CLI_METHODS. */
  hub?: Hub;
  /** Hub 2: saved pipelines and the delegate model. UI token only. */
  pipelines?: PipelineStore;
  hubSettings?: HubSettingsStore;
  /** APS sign-in and Autodesk Docs (v1). Sign-in, sign-out and downloads are UI token only (not in CLI_METHODS or device scopes). */
  aps?: { auth: ApsAuth; data: ApsData; viewerBase?: string };
  /** Clash sets and the issues made from them. */
  clashes?: ClashService;
  issues?: IssueStore;
  /** Fallback lists and project consents (4.5). Editing is for the UI token only; consent cards also for a device with approve. */
  fallback?: FallbackStore;
  /** Process (JSON) agents added in the app (5.5). UI token only. */
  processAgents?: { store: ProcessAgentStore; opts: ProcessAgentOptions; agents: AgentRegistry };
  /** Agent presets made in Builder → Agents (agent-presets.json). UI token only; a device may chat with them. */
  presets?: { store: AgentPresetStore; make: (p: AgentPreset) => PresetAgent; agents: AgentRegistry };
  /** Discipline profiles (disciplines.json). Edits and "make agents" are UI token only; a device with read may list. */
  disciplines?: DisciplineStore;
  /** Agent teams (agent-teams.json, roadmap/n-agent-teams-plan.md N01b). Edits are UI token only; a device with send may list. */
  agentTeams?: AgentTeamService;
  /** The live status of team chats (teamChat.status and the `team` push, N02c). */
  teamStatus?: TeamStatusService;
  /** "Plan with a team" sessions and the plan driver (planner.*, N03a). */
  planner?: PlannerService;
  /** The BIM project assistant: signals, cards and Today's order (assistant.*, roadmap AB). UI token only. */
  assistant?: AssistantService;
  /** Desktop control: the setting, the session and Stop (desktop/control.ts). */
  desktopControl?: DesktopControl;
  /** The assistant's Outlook source settings (assistant.outlook.*, BA13). UI token only. */
  outlook?: OutlookSource;
  /** Propose and save the project's zones, read Revit for them (assistant.zones.*, BA10). UI token only. */
  assistantZones?: AssistantZonesDeps;
  /** Microsoft 365 sign-in (microsoft.*, BA12) and phone pairing with the account (BA45). UI token only; the pairing routes for unpaired phones. */
  microsoft?: { auth: MicrosoftAuth; pairing?: MicrosoftPairing };
  /** Remote A2A agents added in the app (5.2). UI token only. `onSecret` teaches the masker a typed key. */
  a2a?: { opts: A2aAgentOptions; agents: AgentRegistry; onSecret: (value: string) => void };
  /** Checks after each change set (checks.json per project). checks.get also for a device with the read scope; checks.set UI only. */
  checks?: ChecksStore;
  /** Issue report export (CSV / PDF / BCF). Also for a device with the read scope. */
  reports?: ReportService;
  /** The IT policy (docs/it-deployment.md). Default: no policy. */
  policy?: OrgPolicy;
  /** The feature switches (FT02): the gate in handle() and features.*. Without them no switch refuses a call. */
  features?: FeatureSwitches;
  /** Team sync through a shared folder (v2). UI token only. */
  team?: TeamSync;
  /** Roles in the team folder (roles/roles.json): the ceiling on calls, and team.roles. */
  roles?: TeamRoles;
  /** Team learning (LM28): what the user accepts is offered to the team lead. */
  teamLearning?: TeamLearning;
  /** Knowledge packs: sources, per-project on/off, company packs, updates (BK18, BK20). UI token only. */
  packs?: PackService;
  /** Model health history (BK08). UI token only. */
  health?: HealthStore;
  /** Settings → Network: proxy and TLS (docs/architecture.md 10.4). UI token only. */
  network?: NetworkService;
  /** Agents published over A2A (9.8): their routes on these listeners; management is for the UI token only. */
  /** The web connector (Connections → Desktop remote; W07). Its RPCs are USER_ONLY_METHODS. */
  webConnector?: WebConnectorService;
  /** "Sign in with ChatGPT" (T50). Its RPCs are USER_ONLY_METHODS. */
  chatgpt?: ChatgptAuth;
  a2aPublish?: { store: A2aPublishStore; host: A2aTaskHost; masker?: SecretMasker };
}

type Scope = "ui" | "cli" | "device";

/** What an agent holding the CLI token may do: read the catalogue and call tools (which still ask the user). */
export const CLI_METHODS: ReadonlySet<Method> = new Set<Method>(["core.info", "project.list", "tools.list", "tools.servers", "tools.call", "agents.list", "agents.ask", "agents.result"]);

/**
 * Methods only the person at the desktop may call, with the UI token: the Revit / AutoCAD add-in install.
 * Never for the CLI token, and never for any other token scope. Batch start and apply are the
 * user's actions too: the UI token or a paired device (DEVICE_SCOPE_METHODS, with the checks in
 * deviceChecks below); never the CLI token.
 */
export const USER_ONLY_METHODS: ReadonlySet<Method> = new Set<Method>([
  // Installing an agent's CLI runs npm / uv on this PC.
  "agents.install", "agents.installStatus", "agents.installCancel", "agents.installTools",
  // The web shell's keychain and "update now" (roadmap/ws-web-shell.md): the person at the desktop.
  "keychain.set", "keychain.delete", "keychain.has", "shell.updateNow",
  // Opening a browser window and changing the user's PATH happen on this PC: the person at the desktop.
  "agents.openSignIn", "agents.openTerminal", "cli.pathStatus", "cli.addToPath",
  "hostAddins.status", "hostAddins.install", "hostAddins.check", "hostAddins.uninstall", "hostApps.status", "hostApps.check",
  // Stopping every run, run limits and restarting an MCP server: the person at the desktop.
  "ops.setLimits", "ops.cancelAll", "mcp.restart",
  // Deleting a project drops its knowledge bases and memories: the person at the desktop only.
  "project.delete",
  "provider.cloudSettings", "provider.saveCloudSettings", "provider.removeCloudSettings",
  // Fallback lists and stored project consents (4.5) and adding a program to run are the user's decisions at the desktop.
  // The consent card itself (consent.respond / consent.pending) may also be answered by a device with approve (9.7, 2026-11-27).
  "fallback.get", "fallback.set", "fallback.forget", "fallback.localOnly", "agents.saveProcess", "agents.removeProcess", "agents.processConfig",
  // Remote A2A agents send chat text to another host: adding, testing, keys and removing are the person at the desktop.
  "agents.testA2a", "agents.saveA2a", "agents.setA2aKey", "agents.removeA2a",
  // Permission rules and modes (9.3), project checks and "apply to a copy" (v1): the person at the desktop only.
  "permissions.get", "permissions.addRule", "permissions.updateRule", "permissions.deleteRule", "permissions.setMode", "permissions.setWeakModels", "permissions.explain", "checks.set", "changeset.applyToCopy",
  // Installs that download and write programs, and skill edits: the person at the desktop only (never a device or the CLI).
  "mcpCatalog.install", "mcpCatalog.uninstall", "skills.save", "skills.delete",
  // Agents' skill proposals, the learning review and memory consolidation: the person at the desktop.
  "skills.proposals", "skills.rejectProposal", "skills.versions", "skills.rollback", "skills.refineCandidate", "skills.refine", "learning.settings", "learning.setSettings", "training.export", "memory.consolidate", "memory.applyConsolidation",
  // Writes the t3lab server into other apps' MCP config files in the user's home folder.
  "mcpClients.list", "mcpClients.connect", "mcpClients.disconnect",
  "conversation.search",
  // The composer draft journal (P4): the desktop's own draft.
  "draft.get", "draft.save",
  // The Inbox (F01): finished subagent runs and the chats waiting items are in; the desktop's own list.
  "inbox.list", "inbox.seen",
  // The agent router (P1): comparisons run models and agents, the table changes what "auto" does.
  "routing.get", "routing.evaluate", "routing.eval", "routing.cancel", "routing.apply",
  // Auto model: the Assistant's pool, savers, stats and answer votes.
  "autoModel.get", "autoModel.set", "autoModel.localFirst", "autoModel.stats", "autoModel.feedback",
  // Extensions run programs: adding, testing and removing them is the person at the desktop.
  "extensions.list", "extensions.parse", "extensions.test", "extensions.save", "extensions.remove", "extensions.restart", "extensions.setEnabled", "extensions.signIn", "extensions.signOut",
  // Builder tools define programs and network calls: making, testing and keys are the person at the desktop.
  "userTools.list", "userTools.save", "userTools.remove", "userTools.setEnabled", "userTools.setSecret", "userTools.test",
  // Recipes: only the person at the desktop saves or deletes one (an agent never saves a recipe, BH05).
  "recipe.save", "recipe.delete",
  // Model prices change what runs may cost and what the router picks.
  "prices.get", "prices.set",
  // Writes a file into the project folder from the open model.
  "knowledge.importRevit",
  // Scanned tables: the table reader model (and the consent that page images may leave this PC), stage 1 again, stage 2 runs and cell edits' settings.
  "tables.scan.detect", "tables.scan.settings", "tables.scan.setSettings", "tables.scan.readers", "tables.scan.plan", "tables.scan.verify",
  // The page reader model (vision OCR of pages and title blocks): its consent and runs send page images.
  "drawings.vision.settings", "drawings.vision.setSettings", "drawings.vision.plan", "drawings.vision.read",
  // The IT policy in force: read-only, for the Settings notes.
  "policy.get",
  // Feature switches: turning a function on or off is the person at the desktop's (a device with read may list them).
  "features.set",
  // Team sync writes to a shared folder and changes skills, checks and prices here.
  "team.get", "team.roles", "team.setPerson", "team.set", "team.sync", "team.conflict", "team.addExtension",
  // Settings → Network: the proxy, its password and the root certificate are the person at the desktop's.
  "network.get", "network.set", "network.test",
  // "Find local servers" looks at ports on this PC: on a click of the person at the desktop.
  "provider.findLocalServers",
  // Teams posts leave the office: the webhook URL, the preview and every post are the person at the desktop's.
  "notify.teams.status", "notify.teams.set", "notify.teams.options", "notify.teams.preview", "notify.teams.test", "notify.teams.post",
  // Questions from Teams: the outgoing-webhook key is a secret of the person at the desktop.
  "notify.teams.inbound", "notify.teams.setOutgoing",
  // Scheduled checks (J.3.11): schedules are edited and run at the PC; muting or dismissing a question
  // silences or drops a finding, so it is the person at the desktop's. Answering a question with one of
  // its choices (question.respond) is also for a phone with the approve scope.
  "schedules.list", "schedules.get", "schedules.set", "schedules.delete", "schedules.runNow", "schedules.runs", "questions.mute", "questions.dismiss",
  // Agent presets (Builder → Agents): the person at the desktop makes, changes and tests them.
  "agentPresets.list", "agentPresets.save", "agentPresets.remove", "agentPresets.test",
  // Discipline profiles: editing them and making their agents (a device with read may list them).
  "disciplines.save", "disciplines.remove", "disciplines.reset", "disciplines.makeAgents",
  // Publishing agents over A2A (9.8): the switch, the agents, caller keys and the audit.
  "a2aPublish.status", "a2aPublish.setEnabled", "a2aPublish.saveAgent", "a2aPublish.removeAgent", "a2aPublish.createKey", "a2aPublish.revokeKey", "a2aPublish.audit",
  // The web connector: the switch, the address, Allow and Revoke are the person at the desktop's.
  "webConnector.status", "webConnector.setEnabled", "webConnector.setAddress", "webConnector.funnel", "webConnector.test", "webConnector.acceptNew", "webConnector.pending", "webConnector.allow", "webConnector.deny", "webConnector.setTools", "webConnector.setGrantMode", "webConnector.revoke", "webConnector.revokeAll", "webConnector.audit", "webConnector.setIpFilter", "webConnector.refreshIpFilter", "webConnector.clients", "webConnector.createClient", "webConnector.deleteClient",
  // "Sign in with ChatGPT" (T50): the sign-in opens a browser and a loopback listener on this PC, and uses a person's plan.
  "chatgpt.status", "chatgpt.signIn", "chatgpt.cancelSignIn", "chatgpt.signOut",
  // Deleting an artifact empties the text of every version (roadmap/e-artifacts.md 5.8): desktop only.
  // Restoring a version writes a new one as the user: desktop only too, and so does "Open as
  // artifact" on a code block (A16), which creates one as the user. The sandbox probe's canary (A13) too.
  "artifact.delete", "artifact.restore", "artifact.edit", "artifact.create", "artifact.probeCanary",
  // Agent teams (roadmap/n-agent-teams-plan.md NP.1.1, D9): team definitions, templates and taking a chat out of its team are
  // the person at the desktop's. A device may list teams and run them (DEVICE_SCOPE_METHODS).
  "agentTeams.save", "agentTeams.remove", "agentTeams.templates", "agentTeams.fromTemplate", "teamChat.detach",
  // The BIM project assistant (roadmap AB): cards quote colleagues' and clients' words; the desktop only until a phone Today tab exists.
  "assistant.cards", "assistant.card", "assistant.setState", "assistant.correct", "assistant.order", "assistant.scan", "assistant.edit", "assistant.note",
  "assistant.outlook.folders", "assistant.outlook.channels", "assistant.outlook.chats", "assistant.outlook.taskLists", "assistant.outlook.get", "assistant.outlook.set",
  "assistant.zones.get", "assistant.zones.propose", "assistant.zones.save", "assistant.zoneMap",
  "assistant.settings.get", "assistant.settings.set", "assistant.sources", "assistant.sources.forget", "assistant.inbox",
  "assistant.snooze", "assistant.assign", "assistant.people", "assistant.add", "assistant.import", "assistant.transcript", "assistant.calendar", "assistant.taskSources.get", "assistant.taskSources.set", "assistant.taskSources.read", "assistant.ask", "assistant.context", "assistant.contextEdit", "assistant.whoToAsk", "assistant.answer", "assistant.specs", "assistant.attach", "assistant.replyDraft", "assistant.makeIssue", "assistant.makeTask", "assistant.team", "assistant.nudge", "assistant.ack", "assistant.assignPreview", "assistant.assignCreate", "assistant.week", "assistant.week.set", "assistant.brief.get", "assistant.brief.set", "assistant.digest",
  // Desktop control: the setting and Stop are the person's at the PC.
  "desktop.get", "desktop.set", "desktop.stop",
  // Microsoft 365 (BA12, BA45): the sign-in opens a browser and a loopback listener on this PC; Allow for a phone is the person at the PC's.
  "microsoft.status", "microsoft.setClient", "microsoft.signIn", "microsoft.cancelSignIn", "microsoft.signOut", "microsoft.setPhonePairing",
  "devices.microsoftPairPending", "devices.microsoftPairRespond",
]);

/** Saves of things team sync may share: a publisher pushes them soon after (v2). */
const TEAM_CHANGES: ReadonlySet<Method> = new Set<Method>(["skills.save", "skills.delete", "checks.set", "knowledge.setSettings", "prices.set", "extensions.save", "extensions.remove"]);

/** Methods that change the own setting of a feature: the switches are compared after them, so the UI and the listeners hear it. */
const FEATURE_SETTERS: ReadonlySet<Method> = new Set<Method>(["assistant.settings.set", "assistant.week.set", "assistant.brief.set", "learning.setSettings", "desktop.set", "autoModel.set", "webConnector.setEnabled", "remote.setLan", "remote.tailscaleServe", "remote.tailscaleStop", "team.set", "mcpClients.connect"]);

/** Methods that only work while the IT policy allows remote clients (9.7). */
const REMOTE_METHODS: ReadonlySet<Method> = new Set<Method>(["devices.pairStart", "remote.tailscaleServe"]);

/**
 * Events pushed to every client after approvals.subscribe: permission requests, ask_user
 * questions, and memory proposals (a phone with approve accepts, edits or rejects them). The
 * schedule events (schedule.run: started, skipped, ended; schedule.changed) go the same way, so the
 * Schedules view updates without polling; they carry titles and counts only. The planner events
 * (proposed, accepted, state) go the same way, so the phone's Approvals tab and the desktop Inbox
 * learn of plans in any chat (roadmap/n-agent-teams-plan.md NP.1.2).
 */
/** Events pushed to the desktop after inbox.list: finished subagent runs, and plans that wait, finish, fail or pause (N03a). */
const INBOX_EVENTS: ReadonlySet<string> = new Set(["subagents.finished", "planner.proposed", "planner.state"]);
const APPROVAL_EVENTS: ReadonlySet<string> = new Set(["permission.requested", "permission.resolved", "question.asked", "question.answered", "memory.proposed", "memory.write", "memory.rejected", "consent.requested", "consent.resolved", "schedule.run", "schedule.changed", "planner.proposed", "planner.accepted", "planner.state"]);

class RpcFailure extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

/** Constant-time compare so the token cannot be guessed byte by byte. */
/** The agent preset store, or an internal error when this Core has none. */
function presetsOf(d: ServerDeps): NonNullable<ServerDeps["presets"]> {
  if (!d.presets) throw new RpcFailure("internal", "Agent presets are not available");
  return d.presets;
}

/**
 * Saves an agent preset (agentPresets.save, disciplines.makeAgents): every account it names must
 * be connected, and its id must not belong to another kind of agent. `create` lets a caller that
 * owns the id (preset-disc-<id>) add it; otherwise an id must name a saved preset.
 */
async function savePreset(d: ServerDeps, given: AgentPreset | Omit<AgentPreset, "id"> & { id?: string }, opts: { create?: boolean } = {}) {
  const ps = presetsOf(d);
  for (const accountId of presetModelMode(given) === "auto" ? (given.pool?.models ?? []).map((m) => m.accountId) : [given.accountId ?? ""]) {
    if (!d.providers.account(accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${accountId}`);
  }
  if (given.id && !opts.create && !ps.store.get(given.id)) throw new RpcFailure("not_found", `Unknown agent preset: ${given.id}`);
  const id = given.id ?? presetIdFor(given.name, (x) => !!ps.agents.get(x) || !!ps.store.get(x));
  const have = ps.agents.get(id);
  if (have && !(have instanceof PresetAgent)) throw new RpcFailure("bad_request", `The id "${id}" is already used by another agent`);
  // Running chats with the old settings end; the next message starts with the new ones.
  if (have) await d.runner.closeSessions(id);
  const preset = ps.store.save({ ...given, id });
  ps.agents.remove(id);
  const agent = ps.make(preset);
  ps.agents.add(agent);
  return { preset, agent: d.hub?.describe(ps.agents.describe(agent.descriptor)) ?? ps.agents.describe(agent.descriptor) };
}

/** The model ids of an account's live list; undefined when there is no such account. */
async function liveModels(d: ServerDeps, accountId: string): Promise<string[] | undefined> {
  const a = d.providers.get(accountId);
  if (!a || !d.providers.account(accountId)) return undefined;
  const models = await a.listModels();
  d.context?.rememberModels(accountId, models);
  return models.map((m) => m.id);
}

/** The discipline RPCs' view of this Core: the profiles, live model lists and the preset store. */
function disciplinesOf(d: ServerDeps): DisciplinesService | undefined {
  if (!d.disciplines) return undefined;
  return {
    store: d.disciplines,
    models: (accountId) => liveModels(d, accountId),
    getPreset: (id) => d.presets?.store.get(id),
    savePreset: async (p) => (await savePreset(d, p, { create: true })).preset,
  };
}

function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function tokenFrom(req: IncomingMessage): string {
  const url = safeUrl(req);
  const auth = req.headers.authorization;
  return url?.searchParams.get("token") ?? (auth?.startsWith("Bearer ") ? auth.slice(7) : "");
}

export interface RunningServer {
  port: number;
  /** The LAN listener, when on. */
  lan(): { host: string; port: number } | undefined;
  remote?: RemoteService;
  /**
   * After an IT policy change: cuts what is now off (device sockets, the LAN listener, CLI
   * connections), restores the LAN listener when it is allowed again, and tells the desktop UI.
   */
  applyPolicy(): Promise<void>;
  close(): Promise<void>;
}

const MAX_BODY = 4096;

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
        resolve(v && typeof v === "object" ? (v as Record<string, unknown>) : {});
      } catch {
        reject(new Error("bad json"));
      }
    });
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { ...SECURITY_HEADERS, "cross-origin-resource-policy": "same-origin", "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
}

function refuse(socket: Duplex, status: string): void {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/** The caller's address for rate limits; through tailscale serve, the forwarded one. */
function addressOf(req: IncomingMessage, caller: Extract<Caller, { ok: true }>): string {
  const fwd = req.headers["x-forwarded-for"];
  if (caller.route === "tailscale" && typeof fwd === "string") return fwd.split(",")[0]!.trim();
  return req.socket.remoteAddress ?? "?";
}

/** Device calls that are written to the audit trail. */
const AUDITED: ReadonlySet<Method> = new Set<Method>([
  "chat.send", "run.cancel", "permission.respond", "question.respond", "changeset.apply", "changeset.discard", "changeset.exclude", "changeset.undo", "changeset.select", "changeset.repreview", "conversation.create",
  "pipeline.run", "parallel.run", "multi.pick", "multi.judge", "group.run", "group.say", "chat.handoff", "batch.start", "batch.cancel", "batch.exclude", "batch.apply", "batch.discard", "memory.update", "memory.delete",
  "consent.respond", "recipe.run",
]);

/** A provider account as a device sees it: no server address or key reference (they can hold secrets). */
const forDevice = <T extends { baseUrl?: string; keyRef?: string }>(a: T): Omit<T, "baseUrl" | "keyRef"> => {
  const { baseUrl: _b, keyRef: _k, ...rest } = a;
  return rest;
};

/** Local API: WebSocket JSON-RPC + a small HTTP health route, bound to 127.0.0.1 only (section 9.2). */
export async function startServer(d: ServerDeps): Promise<RunningServer> {
  /** clientRequestId results, shared by every connection (P3). */
  const idempotency = new IdempotencyCache();
  /** Recipes (BH03–BH05): kept in each project's folder; run without a model. */
  const recipes = new RecipeService(d.store, d.runner, d.tools);
  /** Stray requests under the artifact frame route; read by artifact.probeCanary (A13). */
  const artifactCanary = d.artifactCanary ?? new ArtifactFrameCanary();
  const policy = d.policy ?? new OrgPolicy();
  // The assistant's timers and RPCs ask the switches of its parts and sources (FT07, FT08).
  if (d.features) d.assistant?.useSwitches((id) => d.features!.on(id));
  const loopback: Listener = { kind: "loopback", host: d.host, port: d.port };
  let lan: { listener: Listener; http: Server; conns: Set<Socket> } | undefined;
  /** Open sockets per device, so revoking a device cuts it off at once. */
  const deviceSockets = new Map<string, Set<WebSocket>>();
  /** The desktop UI's sockets (policy changes are pushed to them) and the CLI's (cut when cliAccess turns off). */
  const uiSockets = new Set<WebSocket>();
  const cliSockets = new Set<WebSocket>();
  let remote: RemoteService | undefined;
  if (d.devices) {
    d.devices.onCut = (id) => {
      for (const ws of deviceSockets.get(id) ?? []) ws.close(DEVICE_CLOSED_CODE, "This device was revoked or changed");
    };
  }

  const onRequest = (l: Listener) => (req: IncomingMessage, res: ServerResponse) => {
    // The sandbox probe's canary (A13): stray requests under the frame route, before any refusal.
    noteArtifactFrameRequest(artifactCanary, req.method, req.url);
    const caller = classify(req, l, remote?.tailscaleHost());
    if (!caller.ok) {
      json(res, 421, { error: "This address is not allowed" });
      return;
    }
    // The web shell on https://harness.t3lab.space reaches this Core on loopback: CORS for its
    // origin only, and the answer to Chrome's private network preflight.
    const webOrigin = caller.remote ? undefined : webShellOrigin(d.webShell, req.headers.origin);
    if (webOrigin) {
      for (const [k, v] of Object.entries(webShellCorsHeaders(webOrigin))) res.setHeader(k, v);
      if (req.method === "OPTIONS") {
        res.writeHead(204).end();
        return;
      }
    }
    const path = safeUrl(req)?.pathname;
    if (path === undefined) return json(res, 400, { error: "Bad request" });
    if (path === "/health") {
      // ?runs=1: how many runs are going, a number only (no token here), for the Shell's
      // "keep running while runs go" on window close.
      // `schedules`: enabled schedules (J.3.8): the Shell keeps the app in the tray while any is on.
      const runs = safeUrl(req)?.searchParams.get("runs") === "1" ? { activeRuns: d.runner.activeRuns().length, ...(d.schedules ? { schedules: d.schedules.service?.enabledCount() ?? 0 } : {}) } : {};
      // webApi and webId: the web shell checks it found its own Core and that the Core is new enough.
      // webPair: this Core can pair the page with a code shown on this PC (WEB_PAIR_START_ROUTE).
      const web = d.webShell ? { webApi: WEB_API_LEVEL, webId: d.webShell.id, ...(d.webCodes ? { webPair: 1 } : {}) } : {};
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ ok: true, version: d.version, ...web, ...runs }));
      return;
    }
    if (path === WEB_PAIR_START_ROUTE || path === WEB_PAIR_FINISH_ROUTE) {
      // Code pairing for the web shell: its page on its own origin, on loopback, only.
      if (req.method !== "POST") return json(res, 405, { error: "POST only" });
      if (!webOrigin || !d.webShell || !d.webCodes) return json(res, 403, { error: "Not available" });
      const access = d.webShell;
      const codes = d.webCodes;
      if (path === WEB_PAIR_START_ROUTE) {
        const r = codes.start();
        return r.ok ? json(res, 200, { expiresInMs: r.expiresInMs }) : json(res, 503, { error: r.error });
      }
      void readJson(req).then((body) => {
        const r = codes.finish(String(body.code ?? ""));
        if (r.ok) json(res, 200, { id: access.id, token: access.token });
        else json(res, 403, { error: r.error });
      }).catch(() => {
        if (!res.headersSent) json(res, 400, { error: "Bad request" });
      });
      return;
    }
    // Published A2A agents (9.8): their own keys; the UI, CLI and device tokens open nothing there.
    if (d.a2aPublish && handleA2aRoute(req, res, caller, {
      publish: d.a2aPublish.store, host: d.a2aPublish.host, version: d.version, allowed: () => policy.a2aPublish() && (d.features?.active("a2a") ?? true),
      address: (r) => addressOf(r, caller),
      base: (c) => (c.route === "tailscale" && remote?.tailscaleHost() ? `https://${remote.tailscaleHost()}` : `http://${c.host}`),
      ...(d.a2aPublish.masker ? { masker: d.a2aPublish.masker } : {}),
    })) return;
    if ((path === MS_PAIR_START_ROUTE || path === MS_PAIR_POLL_ROUTE) && d.devices) {
      // Pairing with the PC's Microsoft account (BA45): the same checks as a pairing code.
      if (req.method !== "POST") return json(res, 405, { error: "POST only" });
      if (!policy.remote()) return json(res, 403, { error: POLICY_OFF_MESSAGE });
      if (!originAllowed(req, caller)) return json(res, 403, { error: "Cross-site request refused" });
      void microsoftPairRoute(path, req, res, caller).catch(() => {
        if (!res.headersSent) json(res, 400, { error: "Bad request" });
      });
      return;
    }
    if ((path === PAIR_ROUTE || path === TICKET_ROUTE) && d.devices) {
      if (req.method !== "POST") return json(res, 405, { error: "POST only" });
      if (!policy.remote()) return json(res, 403, { error: POLICY_OFF_MESSAGE });
      if (!originAllowed(req, caller)) return json(res, 403, { error: "Cross-site request refused" });
      void deviceRoute(path, req, res, caller).catch(() => {
        if (!res.headersSent) json(res, 400, { error: "Bad request" });
      });
      return;
    }
    if (path === DRAWING_FILE_ROUTE) {
      // The UI token on loopback, or a paired device with send (a cited sheet). The CLI token is
      // for tool calls, which have their own checks; the UI token never works off loopback.
      void serveDrawingFile(req, res, {
        authorized: (r) => {
          if (!caller.remote && (sameToken(tokenFrom(r), d.token) || webShellTokenOk(d.webShell, tokenFrom(r), r.headers.origin))) return true;
          if (!policy.remote()) return false;
          const auth = r.headers.authorization;
          const dev = auth?.startsWith("Bearer ") && d.devices ? d.devices.authenticate(auth.slice(7), caller.route) : undefined;
          return !!dev && deviceMayCall(dev.scopes, "drawings.open");
        },
        rootFolder: (id) => {
          const p = d.store.getProject(id);
          return p ? p.rootFolder : undefined;
        },
      }).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    if (path === MODEL_FILE_ROUTE && !caller.remote) {
      // IFC models for the in-app viewer: the UI token on loopback only.
      void serveDrawingFile(req, res, {
        authorized: (r) => sameToken(tokenFrom(r), d.token) || webShellTokenOk(d.webShell, tokenFrom(r), r.headers.origin),
        rootFolder: (id) => {
          const p = d.store.getProject(id);
          return p ? p.rootFolder : undefined;
        },
        accept: { test: (p) => p.toLowerCase().endsWith(".ifc"), contentType: "application/x-step", label: "IFC" },
      }).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    // The artifact frame shell (roadmap/e-artifacts.md 5.3): static, no token, for local and remote
    // callers. It never reads the query string and never returns artifact text. The origin in its
    // script-src is the one the caller reached (the Host header was checked by classify above);
    // through tailscale serve that is the https name of this PC, not the loopback Host.
    if (serveArtifactFrame(req, res, { origin: caller.route === "tailscale" && remote?.tailscaleHost() ? `https://${remote.tailscaleHost()}` : `http://${caller.host}` })) return;
    // The Autodesk Viewer frame (its own CSP with Autodesk's hosts); loopback only.
    if (!caller.remote && d.aps && serveViewerPage(req, res, d.aps.viewerBase)) return;
    if (serveStatic(req, res, d.uiDir, caller.host)) return;
    res.writeHead(404, SECURITY_HEADERS).end();
  };

  /** POST /api/pair { code, name } → { token, device }; POST /api/ticket (Bearer device token) → { ticket, device }. */
  const deviceRoute = async (path: string, req: IncomingMessage, res: ServerResponse, caller: Extract<Caller, { ok: true }>) => {
    const devices = d.devices!;
    if (path === PAIR_ROUTE) {
      const body = await readJson(req);
      try {
        const r = devices.pair(String(body.code ?? ""), String(body.name ?? ""), addressOf(req, caller), caller.route);
        json(res, 200, { token: r.token, device: r.device });
      } catch (err) {
        if (err instanceof PairingError) json(res, err.status, { error: err.message });
        else throw err;
      }
      return;
    }
    const auth = req.headers.authorization;
    const device = auth?.startsWith("Bearer ") ? devices.authenticate(auth.slice(7), caller.route) : undefined;
    if (!device) return json(res, 401, { error: "This device is not paired, or it was revoked. Pair it again." });
    json(res, 200, { ticket: devices.issueTicket(device.id), device });
  };

  /** POST MS_PAIR_START_ROUTE { name } → MicrosoftPairStart; POST MS_PAIR_POLL_ROUTE { pairId } → MicrosoftPairPoll. */
  const microsoftPairRoute = async (path: string, req: IncomingMessage, res: ServerResponse, caller: Extract<Caller, { ok: true }>) => {
    const pairing = d.microsoft?.pairing;
    const body = await readJson(req);
    // The pairing page asks whether to offer the button: no code is asked for and nothing is counted.
    if (path === MS_PAIR_START_ROUTE && body.probe === true) return json(res, 200, { offered: !!pairing?.enabled() });
    if (!pairing) return json(res, 403, { error: "Pairing with a Microsoft account is not available on this PC. Use the pairing code." });
    if (path === MS_PAIR_START_ROUTE) {
      try {
        json(res, 200, await pairing.start(String(body.name ?? ""), addressOf(req, caller), caller.route));
      } catch (err) {
        if (err instanceof PairingError) json(res, err.status, { error: err.message });
        else throw err;
      }
      return;
    }
    const pairId = typeof body.pairId === "string" ? body.pairId.slice(0, 100) : "";
    json(res, 200, pairing.poll(pairId));
  };

  // Big enough for a message with MAX_IMAGES images and MAX_ATTACHMENTS text attachments.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 48 * 1024 * 1024 });

  const onUpgrade = (l: Listener) => (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    noteArtifactFrameRequest(artifactCanary, req.method, req.url, true);
    const caller = classify(req, l, remote?.tailscaleHost());
    if (!caller.ok) return refuse(socket, "421 Misdirected Request");
    const webOrigin = caller.remote ? undefined : webShellOrigin(d.webShell, req.headers.origin);
    if (!webOrigin && !originAllowed(req, caller)) return refuse(socket, "403 Forbidden");
    const url = safeUrl(req);
    if (!url) return refuse(socket, "400 Bad Request");
    const ticket = url.searchParams.get("ticket");
    let scope: Scope | undefined;
    let device: Device | undefined;
    if (ticket && d.devices) {
      if (!policy.remote()) return refuse(socket, "403 Forbidden");
      device = d.devices.redeemTicket(ticket);
      if (device) scope = "device";
    } else if (!caller.remote) {
      // The UI and CLI tokens work on loopback only: never on the LAN listener or through a tunnel.
      const given = tokenFrom(req);
      // The web token: the web shell's page on its own origin (checked in webShellTokenOk), same rights as the UI token.
      scope = sameToken(given, d.token) || webShellTokenOk(d.webShell, given, req.headers.origin) ? "ui" : d.cliToken && sameToken(given, d.cliToken) ? "cli" : undefined;
      // A web page may use the web or UI token, never the CLI token.
      if (scope === "cli" && webOrigin) scope = undefined;
      // cliAccess "off": the CLI token opens nothing.
      if (scope === "cli" && !policy.cli()) return refuse(socket, "403 Forbidden");
    }
    if (url.pathname !== "/ws" || !scope) return refuse(socket, "401 Unauthorized");
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, scope, device));
  };

  wss.on("error", (err) => console.error("[core] websocket server error:", err));

  wss.on("connection", (ws: WebSocket, scope: Scope, device?: Device) => {
    // A socket error (a reset, a bad frame) closes that socket; it never reaches the process.
    ws.on("error", (err) => {
      console.error("[core] websocket error:", err.message);
      ws.terminate();
    });
    if (device) {
      let set = deviceSockets.get(device.id);
      if (!set) deviceSockets.set(device.id, (set = new Set()));
      set.add(ws);
    }
    if (scope === "ui") uiSockets.add(ws);
    if (scope === "cli") cliSockets.add(ws);
    const subs = new Map<string, () => void>();
    let approvalsOff: (() => void) | undefined;
    let inboxOff: (() => void) | undefined;
    let batchesOff: (() => void) | undefined;
    let teamOff: (() => void) | undefined;
    let assistantOff: (() => void) | undefined;
    // CLI tool calls still waiting for approval end (as denied) when their connection closes.
    const life = new AbortController();
    const send = (m: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    };
    send({ type: "hello", version: d.version });

    /** The device as it is now: scopes can change and the device can be revoked while connected. */
    const deviceNow = () => {
      const now = device && d.devices?.get(device.id);
      if (!now) {
        ws.close(DEVICE_CLOSED_CODE, "This device was revoked");
        throw new RpcFailure("unauthorized", "This device was revoked");
      }
      return now;
    };
    const devices = () => {
      if (!d.devices) throw new RpcFailure("internal", "Devices are not available");
      return d.devices;
    };
    const remoteSvc = () => {
      if (!remote) throw new RpcFailure("internal", "Remote access is not available");
      return remote;
    };
    const pub = () => {
      if (!d.a2aPublish) throw new RpcFailure("internal", "Publishing agents is not available");
      return d.a2aPublish;
    };
    /** What Connections → AI services → Agents → Publish shows: settings, keys and where callers reach the agents. */
    const publishStatus = (): Results["a2aPublish.status"] => {
      const p = pub();
      const l = lanControl.running();
      const ts = remote?.tailscaleHost();
      return {
        settings: p.store.settings(),
        allowed: policy.a2aPublish(),
        keys: p.store.keys(),
        endpoints: [
          { where: "this-pc", base: `http://127.0.0.1:${loopback.port}` },
          ...(l ? [{ where: "lan" as const, base: `http://${l.host}:${l.port}` }] : []),
          ...(ts ? [{ where: "tailscale" as const, base: `https://${ts}` }] : []),
        ],
        running: p.host.running(),
      };
    };

    /**
     * Per-call checks for a device on top of its scope's allow-list (9.7, "a phone may run everything"):
     * memory changes only on proposals; a batch only from a saved or recent configuration, and its
     * copies only into the batch's default folder; `@` mentions only in a project folder; no PDF uploads.
     */
    /** Project instructions go into every request of the project: the scanner (9.5) first; flagged text needs "Save anyway". */
    const instructionsOk = (text: string | undefined, accept: boolean | undefined) => {
      if (!text) return;
      const flags = scanText(text).findings;
      if (flags.length && !accept) throw new RpcFailure("bad_request", scanRefusal(flags, "the project instructions"));
    };
    const deviceChecks = async (method: Method, q: Record<string, unknown>) => {
      const scanRefusal = scanTablesDeviceCheck(method, q);
      if (scanRefusal) throw new RpcFailure("forbidden", scanRefusal);
      switch (method) {
        case "memory.update":
        case "memory.delete": {
          const mem = d.memories?.get(String(q.id));
          if (!mem) throw new RpcFailure("not_found", "Memory not found");
          // Active memories are edited at the PC: a device only answers an agent's proposal.
          if (mem.status !== "proposed") throw new RpcFailure("forbidden", "Memories are edited at the PC. A phone may accept, edit or reject a proposal only.");
          if (method === "memory.update") {
            if (q.status !== "active") throw new RpcFailure("forbidden", "A phone may accept a proposal (status active) or reject it, nothing else.");
            if (q.projectId !== undefined && q.projectId !== null && q.projectId !== mem.projectId) throw new RpcFailure("forbidden", "A proposal stays in its own project, or becomes global.");
          }
          return;
        }
        case "batch.start": {
          if (!d.batches) return;
          const recent = d.batches.list();
          const files = (q.files as string[] | undefined) ?? [];
          if (q.id) {
            const b = recent.find((x) => x.id === q.id);
            if (b && files.some((f) => !b.files.some((x) => x.path === f))) throw new RpcFailure("forbidden", "A phone runs a proposed batch on its own files only.");
            return;
          }
          // A new batch from a phone repeats a saved or recent one: every file and the folder must come from one.
          const known = new Set(recent.flatMap((b) => b.files.map((f) => f.path)));
          if (!files.length || files.some((f) => !known.has(f))) throw new RpcFailure("forbidden", "A phone starts a batch from a saved or recent one. Pick new files at the PC.");
          if (q.folder && !recent.some((b) => b.folder === q.folder)) throw new RpcFailure("forbidden", "A phone starts a batch from a saved or recent one. Pick new folders at the PC.");
          return;
        }
        case "batch.apply": {
          const save = q.save as { mode: string; folder?: string } | undefined;
          if (save?.mode !== "copy" || !d.batches) return;
          let b: BatchRun;
          try {
            b = d.batches.get(String(q.id));
          } catch {
            return; // the call itself says it is not found
          }
          const want = batchCopyFolder(b);
          if (save.folder !== want) throw new RpcFailure("forbidden", `A phone saves copies to the batch's default folder only (${want}). Choose another folder at the PC.`);
          return;
        }
        case "composer.resolve":
          if (q.pdf || q.office) throw new RpcFailure("forbidden", "Files from this phone are not attached. Put the file in the project folder and mention it with @.");
          return;
        case "composer.suggest":
          if (!d.store.getProject(String(q.projectId))?.rootFolder) throw new RpcFailure("bad_request", "The chat's project has no folder.");
          return;
      }
    };

    /**
     * A phone picks the agent and model with the send scope. Without one it continues with the chat's last agent and model; in a new chat
     * it uses the agent profile's default, else what the desktop chat would pick first (an account
     * with a key, else the offline mock, else the first) and that provider's first listed model.
     */
    const fillFromLastRun = async (q: { conversationId: string; agentId?: string; accountId?: string; model?: string }) => {
      if (q.agentId || (q.accountId && q.model)) return;
      // A team chat: its lead answers whatever ran last (a lead change); only the Assistant needs a model.
      const team = d.store.getConversation(q.conversationId)?.team;
      const teamAgent = team?.role === "lead" ? team.leadAgentId : team?.role === "member" ? team.memberAgentId : undefined;
      if (teamAgent && teamAgent !== "native") return;
      const last = d.store.events(q.conversationId, 0, ["run.started"]).map((e) => e.payload as RunStartedPayload).filter((x) => !x.coordinator).at(-1);
      if (last?.agentId && last.agentId !== "native" && !teamAgent) return void (q.agentId = last.agentId);
      if (last?.accountId && last.model && d.providers.get(last.accountId)) return void Object.assign(q, { accountId: last.accountId, model: last.model });
      const prof = d.improve.profile().current?.profile;
      if (prof && d.providers.get(prof.accountId)) return void Object.assign(q, { accountId: prof.accountId, model: prof.model });
      const accounts = d.providers.list();
      const pick = accounts.find((a) => a.credential === "env" || a.credential === "keychain") ?? accounts.find((a) => a.kind === "mock") ?? accounts[0];
      const model = pick ? (await d.providers.get(pick.id)?.listModels().catch(() => []))?.[0]?.id : undefined;
      if (!pick || !model) throw new RpcFailure("bad_request", "No model is set up. Choose one in a chat on the PC first.");
      Object.assign(q, { accountId: pick.id, model });
    };

    /** What agentTeams.* and teamChat.* work with (agentTeamsRpc.ts). */
    const teamDeps = (): AgentTeamsRpcDeps => ({
      ...(d.agentTeams ? { service: d.agentTeams } : {}),
      template: { models: (id) => liveModels(d, id), getPreset: (id) => d.presets?.store.get(id), hasAgent: (id) => !!d.runner.agents.get(id), savePreset: async (x) => (await savePreset(d, x, { create: true })).preset },
      allowed: () => policy.agentTeams(),
      // conversation.create with a team is not behind the gate; the policy's own "off" is `allowed`.
      ...(d.features && policy.agentTeams() && !d.features.on("agentTeams") ? { off: FEATURE_OFF_MESSAGE } : {}),
      device: scope === "device",
      ...(d.teamStatus ? { chat: { store: d.store, bus: d.bus, status: d.teamStatus, busy: (id) => d.runner.busy(id), closeSession: (id, agent) => d.runner.closeSession(id, agent), ...(d.planner ? { planRunning: (sid: string) => d.planner!.planRunning(sid) } : {}), ...(d.context ? { handoff: (id, o) => d.context!.handoff(id, { ...o, changeSets: d.changes?.openSets(id) ?? [] }) } : {}) } } : {}),
    });

    /** Where a run of agents.ask is, and the agent's last answer in it. */
    const askResult = (conversationId: string, runId: string): AgentAskResult => {
      const events = d.store.events(conversationId).filter((e) => e.runId === runId);
      const end = events.find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
      const answer = events.filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant" && (e.payload as MessageCreatedPayload).text.trim()).at(-1);
      const status = !end ? "running" : end.type === "run.finished" ? "finished" : end.type === "run.failed" ? "failed" : "cancelled";
      const error = end?.type === "run.failed" ? (end.payload as { message?: string }).message : undefined;
      return { conversationId, runId, status, text: answer ? (answer.payload as MessageCreatedPayload).text : "", ...(error ? { error } : {}) };
    };

    /** memory.proposed events whose memory still waits, so a phone that connects late sees them. */
    const waitingProposals = (): BusEvent<MemoryProposedPayload>[] => {
      const out: BusEvent<MemoryProposedPayload>[] = [];
      for (const m of d.memories?.proposed() ?? []) {
        if (!m.source || !d.store.getConversation(m.source.conversationId)) continue;
        const e = d.store.events(m.source.conversationId, 0, ["memory.proposed"]).find((x) => (x.payload as MemoryProposedPayload).memory.id === m.id);
        if (e) out.push({ ...(e as BusEvent<MemoryProposedPayload>), payload: { ...(e.payload as MemoryProposedPayload), memory: m } });
      }
      return out;
    };

    /** An event as this socket may see it: a paired device never gets the PC's Windows user or name (T25). */
    /**
     * What a replay sends. No `limit` (an old client) or a reconnect (`afterSeq` > 0): every event after `afterSeq`.
     * With `limit`: the newest page, or the page before `beforeSeq` (O02).
     */
    const replayEvents = (q: { conversationId: string; afterSeq: number; limit?: number; beforeSeq?: number }) => {
      if (!q.limit || q.afterSeq > 0) return { events: d.store.events(q.conversationId, q.afterSeq), hasMore: false };
      return d.store.eventsPage(q.conversationId, { limit: q.limit, ...(q.beforeSeq ? { beforeSeq: q.beforeSeq } : {}), pinTypes: PAGE_STATE_EVENT_TYPES });
    };
    const outEvent = <E extends BusEvent>(e: E): E => (scope === "device" ? forDeviceEvent(e) : e);
    /** `via` for an event a person causes with this call: the device when the call came with a device token. */
    const viaNow = () => viaOf(scope === "device" ? (({ id, name }) => ({ id, name }))(deviceNow()!) : undefined);

    /** The project of a change set (the roles gate, RL07); undefined for an unknown one, which its method refuses. */
    const projectOfChangeSet = (id: string): string | null | undefined => {
      try {
        const set = d.changes?.get(id);
        return set ? d.store.getConversation(set.conversationId)?.projectId : undefined;
      } catch {
        return undefined;
      }
    };

    /** The project of a task card (the roles gate, FT12); undefined when the assistant does not show it. */
    const projectOfCard = (id: string): string | null | undefined => {
      try {
        return d.assistant?.card(id)?.card.projectId;
      } catch {
        return undefined;
      }
    };

    const handle = async (method: Method, raw: unknown): Promise<unknown> => {
      if (scope === "cli" && !CLI_METHODS.has(method)) throw new RpcFailure("forbidden", `The CLI token cannot call ${method}`);
      const me = scope === "device" ? deviceNow() : undefined;
      if (me && !deviceMayCall(me.scopes, method)) throw new RpcFailure("forbidden", `This device may not call ${method}. Change its access in Settings → Devices on the PC.`);
      if (USER_ONLY_METHODS.has(method) && scope !== "ui") throw new RpcFailure("forbidden", `Only the desktop app can call ${method}`);
      if (REMOTE_METHODS.has(method) && !policy.remote()) throw new RpcFailure("forbidden", POLICY_OFF_MESSAGE);
      // Feature switches (AL.3.3): a function that is off answers nothing but what its `staysOn` names.
      const off = d.features?.refusal(method);
      if (off) throw new RpcFailure("forbidden", off);
      const schema = RequestSchemas[method];
      const parsed = schema.safeParse(raw ?? {});
      if (!parsed.success) throw new RpcFailure("bad_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      const p = parsed.data as Record<string, never>;
      if (me) await deviceChecks(method, p as unknown as Record<string, unknown>);
      if (me && method === "chat.send") await fillFromLastRun(p as unknown as { conversationId: string; agentId?: string; accountId?: string; model?: string });
      // chat.send reads its params again; a device's gets the model filled in above.
      const exec = () => run(method, p, me && method === "chat.send" ? p : raw);
      const key = IDEMPOTENT_METHODS.has(method) ? (p as unknown as { clientRequestId?: string }).clientRequestId : undefined;
      let result: unknown;
      try {
        if (d.roles) checkRole({ roles: d.roles, extensions: () => d.extensions?.list() ?? [], teamRole: () => d.team?.settings.role, projectOfChangeSet, projectOfCard, projectPeople: (id) => d.projectFile?.settings(id)?.people }, method, p as unknown as Record<string, unknown>, scope);
        result = key ? await idempotency.run(me ? `device:${me.id}` : scope, method, key, p, exec) : await exec();
      } catch (err) {
        if (err instanceof PolicyError) throw new RpcFailure("forbidden", err.message);
        if (err instanceof IdempotencyConflict) throw new RpcFailure("bad_request", err.message);
        throw err;
      }
      if (TEAM_CHANGES.has(method)) d.team?.changed();
      if (FEATURE_SETTERS.has(method)) await d.features?.refresh();
      if (me && AUDITED.has(method)) devices().audit(me, "device.action", auditDetail(method, p as unknown as Record<string, unknown>));
      return result;
    };

    const run = async (method: Method, p: Record<string, never>, raw: unknown): Promise<unknown> => {
      if (method.startsWith("chatgpt.")) {
        // "Sign in with ChatGPT" (T50). Off until a client id is configured: status answers, the rest is refused by ChatgptAuth.
        const auth = d.chatgpt;
        if (!auth) throw new RpcFailure("internal", "Sign in with ChatGPT is not available");
        try {
          switch (method) {
            case "chatgpt.status":
              return auth.status() satisfies Results["chatgpt.status"];
            case "chatgpt.signIn": {
              const q = RequestSchemas["chatgpt.signIn"].parse(raw);
              return (await auth.signIn(q)) satisfies Results["chatgpt.signIn"];
            }
            case "chatgpt.cancelSignIn":
              return auth.cancelSignIn() satisfies Results["chatgpt.cancelSignIn"];
            case "chatgpt.signOut":
              return (await auth.signOut()) satisfies Results["chatgpt.signOut"];
          }
        } catch (err) {
          if (err instanceof ChatgptError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isApsRpc(method)) {
        try {
          return await apsRpc({ store: d.store, tools: d.tools, ...(d.aps ? { aps: d.aps } : {}), ...(d.clashes ? { clashes: d.clashes } : {}), ...(d.issues ? { issues: d.issues } : {}) }, method, raw, life.signal);
        } catch (err) {
          if (err instanceof ApsError || err instanceof ClashError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isScanTablesRpc(method)) {
        try {
          return await scanTablesRpc({ store: d.store, ...(d.scanTables ? { scanTables: d.scanTables } : {}) }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof ScanTablesError) throw new RpcFailure(err.code === "consent_required" ? "forbidden" : err.code, err.message);
          throw err;
        }
      }
      if (isLocalModelRpc(method)) {
        try {
          return await localModelRpc(d.localModel, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof LocalModelRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (method === "modelSlots.get" || method === "modelSlots.set") {
        if (!d.slots) throw new RpcFailure("internal", "Model slots are not available");
        if (method === "modelSlots.set") {
          const q = RequestSchemas["modelSlots.set"].parse(raw);
          try {
            d.slots.set(q.slot, q.config);
          } catch (err) {
            throw new RpcFailure(err instanceof SlotError ? err.code === "not_found" ? "not_found" : "bad_request" : "internal", err instanceof Error ? err.message : String(err));
          }
        }
        return { slots: await d.slots.views() };
      }
      if (isDesktopControlRpc(method)) {
        try {
          return desktopControlRpc(d.desktopControl, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof DesktopControlRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isRamGuardRpc(method)) {
        try {
          return await ramGuardRpc(d.providers.guard, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof RamGuardRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isConnSettingsRpc(method)) {
        // Setting a program or variables needs the agent to be allowed by the IT policy (as turning it on does); clearing stays allowed.
        if (method === "agents.setRuntime") {
          const q = p as unknown as { id: string; program?: string; env?: Record<string, string> };
          if (q.program?.trim() || Object.keys(q.env ?? {}).length) policy.require(policy.agent(q.id));
        }
        try {
          return connSettingsRpc({ providers: d.providers, agents: d.runner.agents }, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof ConnSettingsRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isAuditRpc(method)) {
        try {
          return auditRpc({ store: d.store, ...(d.devices ? { devices: d.devices } : {}), ...(d.reports ? { reports: d.reports } : {}), ...(d.skillVersions ? { skillVersions: d.skillVersions } : {}), profiles: d.improve.profiles, ...(d.assistant ? { assistantAudit: d.assistant.auditTrail } : {}), ...(d.webConnector ? { web: d.webConnector } : {}), ...(d.a2aPublish ? { a2a: d.a2aPublish.store } : {}), ...(d.features?.auditTrail ? { features: d.features.auditTrail } : {}), ...(d.roles ? { team: () => d.roles!.state() } : {}) }, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof AuditRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isSchedulesRpc(method)) {
        try {
          const via = viaNow();
          return await schedulesRpc({ ...(d.schedules ? { schedules: d.schedules } : {}) }, { who: whoFromVia(via), via }, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof SchedulesRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isOpsRpc(method)) {
        try {
          return await opsRpc({ ...(d.ops ? { ops: d.ops } : {}) }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof OpsRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isDisciplinesRpc(method)) {
        try {
          const disciplines = disciplinesOf(d);
          return await disciplinesRpc({ ...(disciplines ? { disciplines } : {}) }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof DisciplinesRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isAgentTeamsRpc(method) || isPlannerRpc(method)) {
        // Agent teams and planner sessions (roadmap/n-agent-teams-plan.md NP.1.1): their own files.
        try {
          // A socket that asks for team status gets every change pushed from now on (NP.1.1).
          if (method === "teamChat.status" && d.teamStatus) teamOff ??= d.teamStatus.watch((status) => send({ type: "team", status }));
          return await (isPlannerRpc(method) ? plannerRpc({ ...(d.planner ? { service: d.planner } : {}), allowed: () => policy.agentTeams(), device: scope === "device" }, method, p as unknown as Record<string, unknown>, life.signal) : agentTeamsRpc(teamDeps(), method, p as unknown as Record<string, unknown>, life.signal));
        } catch (err) {
          if (err instanceof AgentTeamsRpcError || err instanceof PlannerRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isMicrosoftRpc(method)) {
        try {
          return await microsoftRpc({ ...(d.microsoft ? { auth: d.microsoft.auth, ...(d.microsoft.pairing ? { pairing: d.microsoft.pairing } : {}) } : {}) }, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof MicrosoftRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isAssistantRpc(method)) {
        try {
          // A socket that reads the cards gets the `assistant` push (card ids only) from now on.
          if (method === "assistant.cards" && d.assistant) assistantOff ??= d.assistant.watch((change) => send({ type: "assistant", change }));
          return await assistantRpc({ ...(d.assistant ? { assistant: d.assistant } : {}), ...(d.outlook ? { outlook: d.outlook } : {}), ...(d.assistantZones ? { zones: d.assistantZones } : {}), ...(scope === "device" ? { deviceId: deviceNow().id } : {}) }, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof AssistantRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isArtifactRpc(method)) {
        try {
          return await artifactsRpc({ ...(d.artifacts ? { artifacts: d.artifacts } : {}), canary: artifactCanary }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof ArtifactRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isNotifyRpc(method)) {
        try {
          return await notifyRpc({ ...(d.notify ? { notify: d.notify } : {}) }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof NotifyRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isWebConnectorRpc(method)) {
        try {
          return await webConnectorRpc({ ...(d.webConnector ? { webConnector: d.webConnector } : {}) }, method, p as unknown as Record<string, unknown>);
        } catch (err) {
          if (err instanceof WebConnectorRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isMcpHealthRpc(method)) {
        try {
          return await mcpHealthRpc({ ...(d.mcpHealth ? { mcpHealth: d.mcpHealth } : {}) }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof McpHealthRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (isAgentInstallRpc(method)) {
        try {
          return await agentInstallRpc({ ...(d.agentInstall ? { agentInstall: d.agentInstall } : {}), agents: d.runner.agents, ...(d.openUrl ? { openUrl: d.openUrl } : {}), ...(d.openTerminal ? { openTerminal: d.openTerminal } : {}) }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof AgentInstallRpcError) throw new RpcFailure(err.code, err.message);
          throw err;
        }
      }
      if (method === "cli.pathStatus" || method === "cli.addToPath") {
        if (!d.cliPath) throw new RpcFailure("internal", "not available");
        try {
          return method === "cli.pathStatus" ? await d.cliPath.status() : await d.cliPath.addToPath();
        } catch (err) {
          if (err instanceof CliPathError) throw new RpcFailure(err.code, err.message);
          throw new RpcFailure("internal", `Could not change PATH: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (isPageReaderRpc(method)) {
        try {
          return await pageReaderRpc({ store: d.store, ...(d.pageReader ? { pageReader: d.pageReader } : {}) }, method, p as unknown as Record<string, unknown>, life.signal);
        } catch (err) {
          if (err instanceof PageReaderError) throw new RpcFailure(err.code === "consent_required" ? "forbidden" : err.code, err.message);
          throw err;
        }
      }
      switch (method) {
        case "policy.get":
          return policy.uiState;
        case "features.get":
          if (!d.features) throw new RpcFailure("internal", "Feature switches are not available");
          return d.features.state() satisfies Results["features.get"];
        case "features.set": {
          if (!d.features) throw new RpcFailure("internal", "Feature switches are not available");
          const q = RequestSchemas["features.set"].parse(raw);
          try {
            return (await d.features.set(q.id, q.on)) satisfies Results["features.set"];
          } catch (err) {
            if (err instanceof FeatureSwitchError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "team.roles":
          if (!d.roles) throw new RpcFailure("internal", "Team roles are not available");
          await d.roles.refresh();
          return d.roles.state();
        case "team.setPerson":
          if (!d.roles) throw new RpcFailure("internal", "Team roles are not available");
          try {
            await d.roles.setPerson(RequestSchemas["team.setPerson"].parse(raw));
          } catch (e) {
            if (e instanceof PolicyError) throw new RpcFailure("forbidden", e.message);
            throw e;
          }
          return d.roles.state();
        case "team.get":
        case "team.set":
        case "team.sync":
        case "team.conflict":
        case "team.addExtension": {
          if (!d.team) throw new RpcFailure("internal", "Team sync is not available");
          try {
            if (method === "team.get") return d.team.state();
            if (method === "team.set") {
              d.team.setSettings(RequestSchemas["team.set"].parse(raw).settings);
              // Another folder, or team sync on or off: other roles.
              await d.roles?.refresh();
              return d.team.state();
            }
            if (method === "team.sync") {
              await d.team.sync();
              return d.team.state();
            }
            if (method === "team.conflict") {
              const q = RequestSchemas["team.conflict"].parse(raw);
              return d.team.resolveConflict(q.id, q.action, q.acceptFlagged ?? false);
            }
            policy.require(policy.extensions());
            return await d.team.addExtension(RequestSchemas["team.addExtension"].parse(raw).id);
          } catch (err) {
            if (err instanceof TeamError) throw new RpcFailure(err.code, err.message);
              throw err;
            }
          }
        case "network.get":
        case "network.set":
        case "network.test": {
          if (!d.network) throw new RpcFailure("internal", "Network settings are not available");
          try {
            if (method === "network.get") return d.network.state();
            if (method === "network.set") return await d.network.set((p as unknown as { settings: ProxySettings }).settings);
            return await d.network.test((p as unknown as { url: string }).url);
          } catch (err) {
            if (err instanceof NetworkError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "core.info":
          return {
            version: d.version, hostName: hostname(), dataDir: d.dataDir, mcpConfigPath: d.mcpConfig?.path ?? "", ...(d.mcpConfig?.error ? { mcpConfigError: d.mcpConfig.error } : {}),
            agentsConfigPath: d.agentsConfig?.path ?? "", ...(d.agentsConfig?.error ? { agentsConfigError: d.agentsConfig.error } : {}),
            ...(d.servers?.file ? { accountsPath: d.servers.file } : {}), ...(d.servers?.loadError ? { accountsError: d.servers.loadError } : {}),
            cli: d.cli ?? { enabled: false },
          };
        case "conversation.create": {
          const q = p as unknown as { title?: string; projectId?: string };
          if (q.projectId && !d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
          const teamId = (p as { teamId?: string }).teamId;
          if (teamId) {
            try {
              return createTeamChat(teamDeps(), { ...(q.title ? { title: q.title } : {}), projectId: q.projectId ?? null, teamId });
            } catch (err) {
              if (err instanceof AgentTeamsRpcError) throw new RpcFailure(err.code, err.message);
              throw err;
            }
          }
          return d.store.createConversation(q.title, q.projectId ?? null);
        }
        case "conversation.list":
          return d.store.listConversations((p as unknown as { projectId?: string }).projectId);
        case "conversation.search": {
          const q = RequestSchemas["conversation.search"].parse(p);
          return d.store.searchConversations(q.projectId, q.query);
        }
        case "project.list":
          return d.store.listProjects();
        case "project.discover":
          return discoverProjects({ home: d.discover?.home ?? homedir(), env: d.discover?.env ?? process.env, platform: d.discover?.platform ?? process.platform, projects: d.store.listProjects() });
        case "project.create": {
          const q = p as unknown as { name: string; instructions?: string; rootFolder?: string; acceptFlagged?: boolean };
          instructionsOk(q.instructions, q.acceptFlagged);
          return d.store.createProject(q.name, q.instructions ?? "", q.rootFolder ?? null);
        }
        case "project.update": {
          const q = p as unknown as { id: string; name?: string; instructions?: string; rootFolder?: string | null; acceptFlagged?: boolean };
          const { id, acceptFlagged, ...patch } = q;
          // Only new text is checked: instructions saved before stay as they are.
          if (patch.instructions !== undefined && patch.instructions !== d.store.getProject(id)?.instructions) instructionsOk(patch.instructions, acceptFlagged);
          const updated = d.store.updateProject(id, patch);
          if (!updated) throw new RpcFailure("not_found", "Project not found");
          return updated;
        }
        case "project.delete": {
          const { id } = RequestSchemas["project.delete"].parse(p);
          if (!d.store.getProject(id)) throw new RpcFailure("not_found", "Project not found");
          if (d.store.listProjects().length <= 1) throw new RpcFailure("bad_request", "The last project cannot be deleted");
          // Knowledge bases first, so their documents, chunks and vectors are dropped the way knowledge.delete does it.
          for (const b of d.kb.list(id)) d.kb.delete(b.id);
          d.store.deleteProject(id);
          d.projectMenu?.scripts.dropProject(id);
          return { ok: true as const };
        }
        case "conversation.events": {
          const q = p as unknown as { conversationId: string; afterSeq: number; limit?: number; beforeSeq?: number };
          return replayEvents(q).events.map(outEvent);
        }
        case "events.subscribe": {
          const q = p as unknown as { conversationId: string; afterSeq: number; limit?: number; beforeSeq?: number };
          if (!d.store.getConversation(q.conversationId)) throw new RpcFailure("not_found", "Conversation not found");
          subs.get(q.conversationId)?.();
          // Replay stored events first, then stream live ones; the UI dedupes by seq.
          const replay = replayEvents(q);
          for (const event of replay.events) send({ type: "event", event: outEvent(event) });
          subs.set(q.conversationId, d.bus.subscribe(q.conversationId, (event: BusEvent) => send({ type: "event", event: outEvent(event) })));
          return { ok: true, replayed: replay.events.length, ...(q.limit ? { hasMore: replay.hasMore, ...(replay.beforeSeq ? { beforeSeq: replay.beforeSeq } : {}) } : {}) };
        }
        case "events.unsubscribe": {
          const q = p as unknown as { conversationId: string };
          subs.get(q.conversationId)?.();
          subs.delete(q.conversationId);
          return { ok: true };
        }
        case "chat.send": {
          const { attachments: refs, ...q } = RequestSchemas["chat.send"].parse(raw);
          if (q.accountId && !d.providers.get(q.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${q.accountId}`);
          const conv = d.store.getConversation(q.conversationId);
          if (!conv) throw new RpcFailure("not_found", "Conversation not found");
          // Agent router (P1): "auto" picks a target from the routing table; without a route the chat's own model answers.
          let route: RouteDecision | undefined;
          // In a team chat the lead always answers: "auto" is not routed (QN6).
          if (q.agentId === AUTO_AGENT_ID && conv.team) delete q.agentId;
          else if (q.agentId === AUTO_AGENT_ID) {
            // The router switched off: its table stays and is not asked.
            route = (d.features?.active("router") ?? true) ? d.router?.route(q.text, q.grounded) : undefined;
            delete q.agentId;
            if (route?.target.kind === "agent") q.agentId = route.target.agentId;
            else if (route?.target.kind === "native") Object.assign(q, { accountId: route.target.accountId, model: route.target.model });
            // A route names its own target; Auto model is for the chat's own Assistant.
            if (route) delete q.autoModel;
          }
          // Mentions are resolved and checked here, in the Core: a path outside the project folder is refused.
          let attachments: Awaited<ReturnType<Composer["resolveAll"]>> | undefined;
          if (refs?.length) {
            if (!d.composer) throw new RpcFailure("internal", "Attachments are not available");
            // The model's window sets how much the attachments may take (limits.ts). The model list is the only call.
            const lim = q.accountId && q.model ? await d.context?.attachmentLimits({ conversationId: conv.id, accountId: q.accountId, model: q.model }, true) : undefined;
            try {
              attachments = await d.composer.resolveAll(conv.projectId, refs, life.signal, lim);
            } catch (err) {
              if (err instanceof ComposerError) throw new RpcFailure(err.code, err.message);
              throw err;
            }
          }
          // Several agents (CX10): one coordinator run, a lane per agent.
          if (q.agents?.length) {
            if (!d.hub) throw new RpcFailure("internal", "The Hub is not available");
            if (attachments?.length || q.images?.length) throw new RpcFailure("bad_request", "Attachments and images go to one agent for now. Send them without the other agents.");
            for (const a of q.agents) if (a.accountId && !d.providers.get(a.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${a.accountId}`);
            try {
              return d.hub.startMulti({ conversationId: q.conversationId, agents: q.agents, ...(q.mode ? { mode: q.mode } : {}), text: q.text, ...(q.accountId && q.model ? { accountId: q.accountId, model: q.model } : {}) });
            } catch (err) {
              if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
              throw err;
            }
          }
          try {
            const { clientRequestId: _key, agents: _agents, mode: _mode, ...sendInput } = q;
            const { runId, messageId } = d.runner.send({ ...(sendInput as Parameters<Runner["send"]>[0]), via: viaNow(), ...(attachments?.length ? { attachments } : {}) });
            return { runId, messageId, ...(route ? { route } : {}) };
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "agents.list": {
          const list = d.runner.agents.list().map((a) => d.hub?.describe(a) ?? a);
          // A device sees what it needs to pick one: never where the program is installed.
          // Nor the program path and environment variables the user set for it (agents.setRuntime).
          return scope !== "ui" ? list.map(({ program: _p, runtime: _r, ...a }) => a) : list;
        }
        case "agents.setDelegatable": {
          if (!d.hub) throw new RpcFailure("internal", "The Hub is not available");
          const q = p as unknown as { id: string; delegatable: boolean };
          try {
            return d.hub.setDelegatable(q.id, q.delegatable);
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "question.respond": {
          // Answers an agent's ask_user question, or a durable question of a scheduled check (with a
          // choice, J.3.7); it can never answer a permission request.
          const q = p as unknown as { questionId: string; answer?: string; choiceId?: string; note?: string };
          if (d.schedules?.schedules.getQuestion(q.questionId)) {
            const via = viaNow();
            try {
              return answerDurable(d.schedules, { who: whoFromVia(via), via }, q.questionId, q.choiceId, q.note);
            } catch (err) {
              if (err instanceof SchedulesRpcError) throw new RpcFailure(err.code, err.message);
              throw err;
            }
          }
          if (q.answer === undefined) return { ok: false };
          return { ok: d.hub?.answer(q.questionId, q.answer) ?? false };
        }
        case "pipeline.list":
          return d.pipelines?.list() ?? [];
        case "pipeline.save": {
          if (!d.pipelines) throw new RpcFailure("internal", "Pipelines are not available");
          const q = RequestSchemas["pipeline.save"].parse(raw).pipeline;
          for (const s of q.steps) {
            if (!d.runner.agents.get(s.agentId)) throw new RpcFailure("not_found", `Unknown agent: ${s.agentId}`);
            if (s.model && !d.providers.get(s.model.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${s.model.accountId}`);
          }
          if (q.id && !d.pipelines.get(q.id)) throw new RpcFailure("not_found", "Pipeline not found");
          return d.pipelines.save(q);
        }
        case "pipeline.delete":
          return { ok: d.pipelines?.delete((p as unknown as { id: string }).id) ?? false };
        case "recipe.list":
        case "recipe.get":
        case "recipe.draft":
        case "recipe.save":
        case "recipe.delete":
        case "recipe.run": {
          try {
            if (method === "recipe.list") return await recipes.list(RequestSchemas["recipe.list"].parse(raw).projectId);
            if (method === "recipe.get") {
              const q = RequestSchemas["recipe.get"].parse(raw);
              return await recipes.get(q.projectId, q.id);
            }
            if (method === "recipe.draft") {
              const q = RequestSchemas["recipe.draft"].parse(raw);
              return recipes.draft(q.conversationId, q.callId);
            }
            if (method === "recipe.save") {
              const q = RequestSchemas["recipe.save"].parse(raw);
              return await recipes.save({ conversationId: q.conversationId, callId: q.callId, title: q.title, params: q.params, ...(q.description !== undefined ? { description: q.description } : {}), ...(q.id ? { id: q.id } : {}), ...(q.replace ? { replace: true } : {}) });
            }
            if (method === "recipe.delete") {
              const q = RequestSchemas["recipe.delete"].parse(raw);
              return { ok: await recipes.delete(q.projectId, q.id) };
            }
            const q = RequestSchemas["recipe.run"].parse(raw);
            return await recipes.run({ conversationId: q.conversationId, id: q.id, inputs: q.inputs, ...(q.clientRequestId ? { clientRequestId: q.clientRequestId } : {}) });
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "pipeline.run":
        case "parallel.run":
        case "group.run":
        case "chat.handoff": {
          if (!d.hub) throw new RpcFailure("internal", "The Hub is not available");
          const q = RequestSchemas[method].parse(raw) as { accountId?: string; models?: Record<string, { accountId: string }> };
          for (const id of [q.accountId, ...Object.values(q.models ?? {}).map((m) => m.accountId)]) if (id && !d.providers.get(id)) throw new RpcFailure("not_found", `Unknown provider account: ${id}`);
          try {
            if (method === "pipeline.run") return d.hub.startPipeline(RequestSchemas["pipeline.run"].parse(raw));
            if (method === "parallel.run") return d.hub.startParallel(RequestSchemas["parallel.run"].parse(raw));
            if (method === "group.run") return d.hub.startGroup(RequestSchemas["group.run"].parse(raw));
            return d.hub.handoffByUser(RequestSchemas["chat.handoff"].parse(raw));
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "multi.pick":
        case "multi.judge": {
          if (!d.hub) throw new RpcFailure("internal", "The Hub is not available");
          try {
            if (method === "multi.pick") {
              const q = RequestSchemas["multi.pick"].parse(raw);
              return await d.hub.pickAnswer(q.conversationId, q.orchestrationId, q.index, { by: "user" });
            }
            const q = RequestSchemas["multi.judge"].parse(raw);
            if (q.accountId && !d.providers.get(q.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${q.accountId}`);
            return d.hub.startJudge(q);
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "group.say": {
          if (!d.hub) throw new RpcFailure("internal", "The Hub is not available");
          try {
            return d.hub.groupSay(RequestSchemas["group.say"].parse(raw));
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "hub.settings":
          return { settings: d.hubSettings?.get() ?? DEFAULT_HUB_SETTINGS, defaults: DEFAULT_HUB_SETTINGS };
        case "hub.setSettings": {
          if (!d.hubSettings) throw new RpcFailure("internal", "Hub settings are not available");
          const s = RequestSchemas["hub.setSettings"].parse(raw).settings;
          if (s.delegateModel && !d.providers.get(s.delegateModel.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${s.delegateModel.accountId}`);
          return d.hubSettings.set(s);
        }
        case "fallback.get": {
          if (!d.fallback) throw new RpcFailure("internal", "Fallback is not available");
          const settings = d.fallback.get();
          const scoped = new Map(d.providers.list().map(({ id }) => [d.providers.consentKey(id), id]));
          const legacyCloudIds = new Set<string>(CLOUD_PROVIDER_KINDS);
          for (const [projectId, keys] of Object.entries(settings.projectConsents)) {
            settings.projectConsents[projectId] = keys.flatMap((key) => {
              const id = scoped.get(key);
              return id ? [id] : key.startsWith("cloud:") || legacyCloudIds.has(key) ? [] : [key];
            });
          }
          return settings;
        }
        case "fallback.set": {
          if (!d.fallback) throw new RpcFailure("internal", "Fallback is not available");
          const q = RequestSchemas["fallback.set"].parse(raw);
          if (!d.providers.account(q.accountId)) throw new RpcFailure("not_found", "Unknown provider account");
          for (const t of q.entry.list) if (!d.providers.account(t.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${t.accountId}`);
          try {
            return d.fallback.set(q.accountId, q.entry);
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "fallback.localOnly": {
          if (!d.fallback) throw new RpcFailure("internal", "Fallback is not available");
          const q = RequestSchemas["fallback.localOnly"].parse(raw);
          if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Unknown project");
          d.fallback.setLocalOnly(q.projectId, q.on);
          return d.fallback.get();
        }
        case "fallback.forget": {
          if (!d.fallback) throw new RpcFailure("internal", "Fallback is not available");
          const q = p as unknown as { projectId: string; accountId?: string };
          d.fallback.forgetProject(q.projectId, q.accountId ? d.providers.consentKey(q.accountId) : undefined);
          return { ok: true };
        }
        case "consent.respond": {
          const q = p as unknown as { consentId: string; decision: "allow_chat" | "allow_project" | "deny" };
          // A phone's answer names the device on the consent.resolved event; the audit row is written in handle().
          return { ok: d.runner.respondConsent(q.consentId, q.decision, scope === "device" ? device?.name : undefined, viaNow()) };
        }
        case "consent.pending":
          return d.runner.pendingConsents();
        case "agents.saveProcess": {
          const pa = d.processAgents;
          if (!pa) throw new RpcFailure("internal", "Process agents are not available");
          const q = RequestSchemas["agents.saveProcess"].parse(raw);
          const cfg = q.config;
          policy.require(policy.agent(cfg.id));
          const have = pa.agents.get(cfg.id);
          if (have && !(have instanceof ProcessJsonAgent && pa.store.get(cfg.id))) throw new RpcFailure("bad_request", `The id "${cfg.id}" is already used by another agent`);
          if (have) await d.runner.closeSessions(cfg.id);
          pa.store.save(cfg);
          pa.agents.remove(cfg.id);
          const agent = new ProcessJsonAgent(cfg, { ...pa.opts, editable: true });
          pa.agents.add(agent);
          return d.hub?.describe(agent.descriptor) ?? agent.descriptor;
        }
        case "agents.removeProcess": {
          const pa = d.processAgents;
          if (!pa) throw new RpcFailure("internal", "Process agents are not available");
          const id = (p as unknown as { id: string }).id;
          if (!pa.store.get(id)) throw new RpcFailure("not_found", "Only process agents added in the app can be removed here");
          await d.runner.closeSessions(id);
          pa.store.remove(id);
          pa.agents.remove(id);
          return { ok: true };
        }
        case "agentPresets.list":
          return presetsOf(d).store.all();
        case "agentPresets.save":
          return savePreset(d, RequestSchemas["agentPresets.save"].parse(raw).preset);
        case "agentPresets.remove": {
          const ps = presetsOf(d);
          const id = (p as unknown as { id: string }).id;
          if (!ps.store.get(id)) throw new RpcFailure("not_found", `Unknown agent preset: ${id}`);
          await d.runner.closeSessions(id);
          ps.store.remove(id);
          ps.agents.remove(id);
          return { ok: true };
        }
        case "agentPresets.test": {
          const ps = presetsOf(d);
          const q = RequestSchemas["agentPresets.test"].parse(raw);
          const preset = ps.store.get(q.id);
          if (!preset) throw new RpcFailure("not_found", `Unknown agent preset: ${q.id}`);
          if (q.projectId && !d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
          const conv = d.store.createConversation(`Test: ${preset.name}`, q.projectId ?? null);
          // Reads only, without the Hub: a test never writes, delegates or waits for an answer from the user.
          let run: ReturnType<Runner["send"]>;
          try {
            run = d.runner.send({ conversationId: conv.id, agentId: preset.id, text: q.text, readOnly: true });
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
          await run.done;
          const evs = d.store.runEvents(run.runId);
          const end = evs.find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
          const answer = evs.filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text).filter(Boolean).at(-1) ?? "";
          const toolsUsed = evs.filter((e) => e.type === "tool.call").map((e) => (e.payload as ToolCallPayload).toolId);
          const status = end?.type === "run.failed" ? "failed" : end?.type === "run.cancelled" ? "cancelled" : "finished";
          return { conversationId: conv.id, runId: run.runId, status, answer, toolsUsed, ...(end?.type === "run.failed" ? { error: (end.payload as RunFailedPayload).message } : {}) };
        }
        case "agents.processConfig": {
          const cfg = d.processAgents?.store.get((p as unknown as { id: string }).id);
          if (!cfg) throw new RpcFailure("not_found", "Unknown process agent");
          return cfg;
        }
        case "agents.testA2a": {
          // The user pressed Test: fetch the card only (no key, no message).
          // IT policy: with external agents off, no remote agent is contacted or added.
          policy.require(policy.someExternalAgent());
          return fetchAgentCard(RequestSchemas["agents.testA2a"].parse(raw).url, d.a2a?.opts.fetch ? { fetch: d.a2a.opts.fetch } : {});
        }
        case "agents.saveA2a": {
          const ra = d.a2a;
          if (!ra) throw new RpcFailure("internal", "Remote agents are not available");
          policy.require(policy.someExternalAgent());
          const q = RequestSchemas["agents.saveA2a"].parse(raw);
          const key = q.apiKey?.trim() || undefined;
          if (key && q.auth.kind === "none") throw new RpcFailure("bad_request", "Choose how the key is sent (bearer token or API key header), or leave the key empty");
          const test = await fetchAgentCard(q.url, ra.opts.fetch ? { fetch: ra.opts.fetch } : {});
          if (!test.ok || !test.endpoint) throw new RpcFailure("bad_request", test.error ?? "The agent card could not be read");
          if (q.auth.kind !== "none" && test.where === "cloud" && test.endpoint.url.startsWith("http:"))
            throw new RpcFailure("bad_request", "The agent's address uses http:// on the internet: a key sent there can be read on the way. Use an https:// address");
          let cfg;
          try {
            cfg = newA2aConfig(test, { name: q.name, auth: q.auth, timeoutMs: q.timeoutMs }, (id) => !!ra.agents.get(id) || !!ra.opts.store.get(id));
            ra.opts.store.add(cfg);
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
          if (key) {
            ra.onSecret(key);
            ra.opts.sessionKeys.set(cfg.id, key);
          }
          const agent = new A2aAgent(cfg, ra.opts);
          ra.agents.add(agent);
          return d.hub?.describe(agent.descriptor) ?? agent.descriptor;
        }
        case "agents.setA2aKey": {
          const ra = d.a2a;
          const q = RequestSchemas["agents.setA2aKey"].parse(raw);
          const agent = ra?.agents.get(q.id);
          if (!ra || !(agent instanceof A2aAgent)) throw new RpcFailure("not_found", "Unknown remote agent");
          const key = q.apiKey.trim();
          if (key) {
            if (agent.cfg.auth.kind === "none") throw new RpcFailure("bad_request", `${agent.cfg.name} was added without a key; remove it and add it again with one`);
            ra.onSecret(key);
          }
          // A cleared or replaced key also drops the one read from the keychain at start (keySet/keyFrom follow).
          agent.setKey(key || undefined);
          return d.hub?.describe(agent.descriptor) ?? agent.descriptor;
        }
        case "agents.removeA2a": {
          const ra = d.a2a;
          const id = RequestSchemas["agents.removeA2a"].parse(raw).id;
          if (!ra || !ra.opts.store.get(id)) throw new RpcFailure("not_found", "Unknown remote agent");
          await d.runner.closeSessions(id);
          ra.opts.store.remove(id);
          const gone = ra.agents.get(id);
          if (gone instanceof A2aAgent) gone.setKey(undefined);
          ra.agents.remove(id);
          ra.opts.sessionKeys.delete(id);
          return { ok: true };
        }
        case "agents.setEnabled":
        case "agents.check": {
          const q = p as unknown as { id: string; enabled: boolean; acceptNotice?: boolean };
          const a = d.runner.agents.get(q.id);
          if (!a) throw new RpcFailure("not_found", `Unknown agent: ${q.id}`);
          if (method === "agents.check") {
            if (!a.check) throw new RpcFailure("bad_request", "This agent has nothing to check");
            return a.check();
          }
          if (!a.setEnabled) throw new RpcFailure("bad_request", "This agent cannot be turned off");
          if (q.enabled) policy.require(policy.agent(q.id));
          try {
            const set = a.setEnabled(q.enabled, q.acceptNotice ?? false);
            const desc = d.hub?.describe(set) ?? set;
            // Turning an agent off ends its running sessions at once (the kill switch).
            if (!q.enabled) await d.runner.closeSessions(q.id);
            return desc;
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "agents.warm": {
          const q = p as unknown as { conversationId?: string; projectId?: string; agentId: string };
          if (!d.runner.agents.get(q.agentId)) throw new RpcFailure("not_found", `Unknown agent: ${q.agentId}`);
          policy.require(policy.agent(q.agentId));
          try {
            return q.conversationId ? await d.runner.warm(q.conversationId, q.agentId) : await d.runner.warmSpare(q.projectId!, q.agentId);
          } catch (err) {
            throw new RpcFailure("not_found", err instanceof Error ? err.message : String(err));
          }
        }
        case "run.cancel":
          return { ok: d.runner.cancel((p as unknown as { runId: string }).runId) };
        case "runs.active":
          return d.runner.activeRuns();
        case "permission.respond": {
          const q = p as unknown as { requestId: string; decision: PermissionDecision; reason?: string };
          // A phone cannot store a project rule (rules are edited at the PC): its "allow in project" is "allow once".
          d.runner.noteApprovalVia(q.requestId, viaNow());
          // Deny with reason: the user's words go to the agent with the refusal.
          if (q.decision === "deny") d.runner.noteDenyReason(q.requestId, q.reason);
          return { ok: d.permissions.respond(q.requestId, q.decision, scope === "device" ? "device" : "ui") };
        }
        case "permissions.get":
        case "permissions.addRule":
        case "permissions.updateRule":
        case "permissions.deleteRule":
        case "permissions.setMode":
        case "permissions.setWeakModels":
        case "permissions.explain": {
          const pe = d.permissions;
          const full = () => ({ ...pe.settings(), policy: pe.policy, ...(pe.file ? { file: pe.file } : {}) });
          try {
            switch (method) {
              case "permissions.get":
                return full();
              case "permissions.addRule":
                return pe.addRule(RequestSchemas["permissions.addRule"].parse(raw).rule, "user");
              case "permissions.updateRule": {
                const q = RequestSchemas["permissions.updateRule"].parse(raw);
                return pe.updateRule(q.id, q.rule);
              }
              case "permissions.deleteRule":
                return { ok: pe.deleteRule((p as unknown as { id: string }).id) };
              case "permissions.setMode": {
                const q = RequestSchemas["permissions.setMode"].parse(raw);
                pe.setMode(q.mode, q.conversationId, q.projectId);
                return full();
              }
              case "permissions.setWeakModels": {
                pe.setWeakModels(RequestSchemas["permissions.setWeakModels"].parse(raw).setting);
                return full();
              }
              default: {
                const q = p as unknown as { conversationId?: string; projectId?: string };
                const conv = q.conversationId ? d.store.getConversation(q.conversationId) : undefined;
                const projectId = q.projectId ?? conv?.projectId ?? null;
                const inProject = !!(projectId && d.store.getProject(projectId)?.rootFolder);
                const stageWrites = d.changes?.settings().stageWrites ?? false;
                return d.tools.list().map((t) => {
                  const staged = !!t.staged && !!d.changes && stageWrites && inProject;
                  // The Assistant's view; a file write is explained for a path inside the project folder.
                  return {
                    toolId: t.id, server: t.server, name: t.name, ...(t.title ? { title: t.title } : {}), risk: t.risk, ...(staged ? { staged: true } : {}),
                    verdict: pe.decide({
                      toolId: t.id, server: t.server, name: t.name, risk: t.risk, ...(q.conversationId ? { conversationId: q.conversationId } : {}), projectId, inProject,
                      ...(staged ? { staged: true } : {}), ...(t.selfApproval ? { selfApproval: true } : {}), ...(t.fileWrite ? { writesFiles: true } : {}), agent: "assistant",
                      ...(t.hostScope ? { hostScope: t.hostScope } : {}), ...(t.unannotated ? { unannotated: true } : {}), ...(t.untrusted ? { untrusted: true } : {}), ...(t.fileWrite?.undo && d.changes ? { undoable: true } : {}),
                    }),
                  };
                });
              }
            }
          } catch (err) {
            if (err instanceof PermissionRuleError) throw new RpcFailure("bad_request", err.message);
            throw err;
          }
        }
        case "checks.get":
        case "checks.set": {
          if (!d.checks) throw new RpcFailure("internal", "Checks are not available");
          const q = p as unknown as { projectId: string; checks: unknown };
          if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
          try {
            return method === "checks.get" ? d.checks.get(q.projectId) : d.checks.set(q.projectId, RequestSchemas["checks.set"].parse(raw).checks);
          } catch (err) {
            if (err instanceof ChecksError) throw new RpcFailure("bad_request", err.message);
            throw err;
          }
        }
        case "report.export": {
          if (!d.reports) throw new RpcFailure("internal", "Reports are not available");
          const q = RequestSchemas["report.export"].parse(raw);
          try {
            return d.reports.export(q.source, q.format);
          } catch (err) {
            if (err instanceof ReportError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "tools.list":
          // Hub tools and desktop control are for agents inside a run; the CLI token gets nothing new (5.4).
          return scope === "cli" ? d.tools.list().filter((t) => t.server !== "hub" && t.server !== DESKTOP_CONTROL_SERVER) : d.tools.list();
        case "tools.call": {
          const q = RequestSchemas["tools.call"].parse(raw);
          try {
            return await d.runner.callTool({ toolId: q.toolId, args: q.args, signal: life.signal, ...(q.projectId ? { projectId: q.projectId } : {}), ...(q.conversationId ? { conversationId: q.conversationId } : {}), ...(q.client ? { client: q.client } : {}), caller: scope });
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "approvals.subscribe": {
          approvalsOff ??= d.bus.subscribeAll((event) => {
            if (APPROVAL_EVENTS.has(event.type)) send({ type: "approval", event: outEvent(event) });
          });
          return { pending: d.runner.pendingApprovals(), questions: d.hub?.pendingQuestionEvents() ?? [], proposals: waitingProposals(), consents: d.runner.pendingConsents(), plans: (d.planner?.waitingProposals() ?? []).map(outEvent) };
        }
        case "tools.servers":
          return d.tools.serverInfo();
        case "mcpCatalog.list":
        case "mcpCatalog.connect":
        case "mcpCatalog.disconnect":
        case "mcpCatalog.install":
        case "mcpCatalog.uninstall":
        case "mcpCatalog.sources":
        case "mcpCatalog.reload": {
          if (!d.catalog) throw new RpcFailure("internal", "The MCP catalogue is not available");
          if (method === "mcpCatalog.list") return d.catalog.list();
          if (method === "mcpCatalog.sources") return d.catalog.sources();
          if (method === "mcpCatalog.reload") {
            d.catalog.loadCatalogs();
            return d.catalog.sources();
          }
          const q = p as unknown as { id: string; bridgePath?: string; projectId?: string };
          if (method === "mcpCatalog.install" || method === "mcpCatalog.connect") policy.require(policy.catalogEntry(q.id));
          try {
            if (method === "mcpCatalog.install") return await d.catalog.install(q.id);
            if (method === "mcpCatalog.uninstall") return await d.catalog.uninstall(q.id);
            if (method === "mcpCatalog.connect") {
              if (q.projectId && !d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
              return await d.catalog.connect(q.id, { ...(q.bridgePath ? { bridgePath: q.bridgePath } : {}), ...(q.projectId ? { projectId: q.projectId } : {}) });
            }
            return await d.catalog.disconnect(q.id);
          } catch (err) {
            if (err instanceof CatalogError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "hostAddins.latest": {
          if (!d.hostAddins) throw new RpcFailure("internal", "The add-in installer is not available");
          return await d.hostAddins.latest(RequestSchemas["hostAddins.latest"].parse(raw ?? {}));
        }
        case "hostAddins.status":
        case "hostAddins.install":
        case "hostAddins.check":
        case "hostAddins.uninstall": {
          const h = d.hostAddins;
          if (!h) throw new RpcFailure("internal", "The add-in installer is not available");
          try {
            if (method === "hostAddins.status") return await h.status(RequestSchemas["hostAddins.status"].parse(raw ?? {}));
            if (method === "hostAddins.install") {
              const q = RequestSchemas["hostAddins.install"].parse(raw);
              return await h.install(q.id, { connectClients: q.connectClients ?? false, ...(q.release ? { release: q.release } : {}) });
            }
            const q = RequestSchemas["hostAddins.check"].parse(raw);
            return method === "hostAddins.check" ? await h.check(q.id) : await h.uninstall(q.id);
          } catch (err) {
            if (err instanceof HostInstallError) throw new RpcFailure(err.code === "forbidden" ? "forbidden" : "bad_request", err.message);
            throw err;
          }
        }
        case "hostApps.status": {
          if (!d.hostApps) throw new RpcFailure("internal", "The design app status is not available");
          return await d.hostApps.status(RequestSchemas["hostApps.status"].parse(raw ?? {}));
        }
        case "hostApps.check": {
          if (!d.hostApps) throw new RpcFailure("internal", "The design app status is not available");
          return await d.hostApps.check(RequestSchemas["hostApps.check"].parse(raw).id);
        }
        case "skills.list":
        case "skills.save":
        case "skills.delete": {
          if (!d.skills) throw new RpcFailure("internal", "Skills are not available");
          const q = p as unknown as { projectId?: string; id?: string; skill?: Parameters<SkillStore["save"]>[0]; createOnly?: boolean; proposalId?: string; imported?: boolean; acceptFlagged?: boolean; asCopy?: boolean };
          try {
            if (method === "skills.list") return d.skills.list(q.projectId);
            if (method === "skills.save") {
              // An agent's proposal or an imported skill: the scanner (9.5) first; flagged text needs "Accept anyway".
              const proposal = q.proposalId ? d.skillProposals?.get(q.proposalId) : undefined;
              if (q.proposalId && !proposal) throw new RpcFailure("not_found", "This skill proposal is gone.");
              if (proposal && proposal.status !== "proposed") throw new RpcFailure("bad_request", `This skill proposal was ${proposal.status} already.`);
              if (proposal || q.imported) {
                const s = q.skill!;
                const flags = scanText([s.name, s.description, ...(s.arguments ?? []).map((a) => `${a.name} ${a.description ?? ""}`), s.body].join("\n")).findings;
                if (flags.length && !q.acceptFlagged) throw new RpcFailure("bad_request", scanRefusal(flags, proposal ? "the proposed skill" : "the imported skill"));
              }
              if (q.asCopy && proposal?.action !== "patch") throw new RpcFailure("bad_request", "Save as my copy is for a proposed change to a skill.");
              // An applied patch is a new skill version (LM24); a skill shared from the team takes it only as a copy.
              const saved = proposal?.action === "patch" && d.skillVersions
                ? d.skillVersions.applyPatch(proposal, q.skill!, { asCopy: q.asCopy === true })
                : d.skills.save(q.skill!, q.createOnly);
              if (proposal) {
                d.skillProposals!.applied(proposal.id, saved.id);
                // A member's accepted skill goes to the lead for review (LM28); never blocks the save.
                if (d.teamLearning) void d.teamLearning.offerSkill(saved).catch(() => {});
              }
              return saved;
            }
            return d.skills.delete(q.id!, q.projectId);
          } catch (err) {
            if (err instanceof SkillError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "skills.proposals":
          return d.skillProposals?.pending(RequestSchemas["skills.proposals"].parse(raw).projectId) ?? [];
        case "skills.versions":
        case "skills.rollback":
        case "skills.refineCandidate":
        case "skills.refine": {
          try {
            if (method === "skills.versions") {
              const q = RequestSchemas["skills.versions"].parse(raw);
              return d.skillVersions?.list(q.id, q.projectId) ?? [];
            }
            if (method === "skills.rollback") {
              if (!d.skillVersions) throw new RpcFailure("internal", "Skill versions are not available");
              const q = RequestSchemas["skills.rollback"].parse(raw);
              return d.skillVersions.rollback(q.id, q.version, q.projectId);
            }
            if (!d.skillRefiner) throw new RpcFailure("internal", "Refining skills is not available");
            if (method === "skills.refineCandidate") return d.skillRefiner.candidate(RequestSchemas["skills.refineCandidate"].parse(raw).conversationId);
            const q = RequestSchemas["skills.refine"].parse(raw);
            return await d.skillRefiner.refine(q.conversationId, q.messageId, q.skillId);
          } catch (err) {
            if (err instanceof SkillError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "skills.rejectProposal": {
          if (!d.skillProposals) throw new RpcFailure("internal", "Skill proposals are not available");
          try {
            return d.skillProposals.reject(RequestSchemas["skills.rejectProposal"].parse(raw).id);
          } catch (err) {
            if (err instanceof SkillError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "learning.settings":
          if (!d.learning) throw new RpcFailure("internal", "The learning review is not available");
          {
            const helper = await d.learning.helperModel();
            return { settings: d.learning.settings(), defaults: DEFAULT_LEARNING_SETTINGS, ...(helper ? { helper } : {}) };
          }
        case "learning.setSettings": {
          if (!d.learning) throw new RpcFailure("internal", "The learning review is not available");
          const q = RequestSchemas["learning.setSettings"].parse(raw);
          if (q.settings.model && !d.providers.account(q.settings.model.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${q.settings.model.accountId}`);
          return d.learning.set(q.settings);
        }
        case "training.export": {
          if (!d.training) throw new RpcFailure("internal", "The training export is not available");
          const q = RequestSchemas["training.export"].parse(raw);
          return await d.training.export(q.names ?? []);
        }
        case "knowledge.list":
        case "knowledge.files":
        case "knowledge.create":
        case "knowledge.addSources":
        case "knowledge.reindex":
        case "knowledge.removeDocument":
        case "knowledge.delete":
        case "knowledge.search":
        case "knowledge.embeddingModels":
        case "knowledge.setEmbedding":
        case "knowledge.embed":
        case "knowledge.chunks":
        case "knowledge.retrieve":
        case "knowledge.setSettings":
        case "knowledge.addUrl":
        case "knowledge.refreshUrl":
        case "knowledge.localModel":
        case "knowledge.installLocalModel":
        case "knowledge.tables":
        case "knowledge.vectorMap":
        case "knowledge.probe":
        case "knowledge.network": {
          const q = p as unknown as {
            projectId: string; kbId: string; name: string; paths: string[]; force?: boolean; documentId: string; query: string; limit: number; mode?: "hybrid" | "keyword";
            accountId: string; embedding?: { accountId: string; model: string } | null; text?: string; page?: number; embedded?: boolean; offset?: number;
            chunkId?: number; method?: "pca" | "umap"; k?: number;
          };
          try {
            switch (method) {
              case "knowledge.list":
                if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
                return d.kb.list(q.projectId);
              case "knowledge.files":
                return await d.kb.files(q.projectId);
              case "knowledge.create":
                return d.kb.create(q.projectId, q.name, undefined, q.embedding ?? undefined);
              case "knowledge.embeddingModels":
                return await d.kb.embeddingModels(q.accountId);
              case "knowledge.setEmbedding":
                return d.kb.setEmbedding(q.kbId, q.embedding ?? null);
              case "knowledge.embed":
                return d.kb.embedMissing(q.kbId);
              case "knowledge.chunks":
                return d.kb.chunks(q.kbId, q.documentId, {
                  ...(q.text ? { text: q.text } : {}), ...(q.page ? { page: q.page } : {}), ...(q.embedded !== undefined ? { embedded: q.embedded } : {}), ...(q.chunkId ? { chunkId: q.chunkId } : {}), offset: q.offset ?? 0, limit: q.limit,
                });
              case "knowledge.addSources":
                return await d.kb.addSources(q.kbId, q.paths);
              case "knowledge.reindex":
                return await d.kb.reindex(q.kbId, q.force ?? false);
              case "knowledge.removeDocument":
                return d.kb.removeDocument(q.kbId, q.documentId);
              case "knowledge.delete":
                return { ok: d.kb.delete(q.kbId) };
              case "knowledge.setSettings":
                return d.kb.setSettings(q.kbId, (p as unknown as { settings: Parameters<KnowledgeService["setSettings"]>[1] }).settings);
              case "knowledge.addUrl":
                return await d.kb.addUrl(q.kbId, (p as unknown as { url: string }).url, life.signal);
              case "knowledge.refreshUrl":
                return await d.kb.refreshUrl(q.kbId, q.documentId, life.signal);
              case "knowledge.localModel":
              case "knowledge.installLocalModel":
                if (!d.kb.local) throw new RpcFailure("not_found", "The built-in embedding model is not available in this installation");
                return method === "knowledge.localModel" ? d.kb.local.status() : await d.kb.local.install();
              case "knowledge.network":
                return d.kb.network();
              case "knowledge.tables":
                return d.kb.tables(q.kbId, q.documentId);
              case "knowledge.vectorMap":
              case "knowledge.probe":
                if (!d.vectorMaps) throw new RpcFailure("not_found", "The vector map is not available in this setup");
                return method === "knowledge.vectorMap" ? await d.vectorMaps.map(q.kbId, q.method ?? "pca", life.signal) : await d.vectorMaps.probe(q.kbId, q.query, q.method ?? "pca", q.k ?? 10, life.signal);
              case "knowledge.retrieve":
                if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
                return await d.kb.retrieve(q.projectId, q.query, { limit: q.limit, signal: life.signal, ...(q.kbId ? { kbId: q.kbId } : {}) });
              default:
                if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
                return (await d.kb.searchHybrid(q.projectId, q.query, { limit: q.limit, mode: q.mode ?? "hybrid", signal: life.signal, ...(q.kbId ? { kbId: q.kbId } : {}) })).hits;
            }
          } catch (err) {
            if (err instanceof KnowledgeError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "ocr.status":
          return d.knowledge.status();
        case "ocr.install":
          return d.knowledge.install((p as { extras?: ("formats" | "umap" | "llm")[] }).extras);
        case "drawings.list":
        case "drawings.open":
        case "drawings.ocr": {
          const q = p as unknown as { projectId: string; path?: string; pages?: number[] };
          const project = d.store.getProject(q.projectId);
          if (!project) throw new RpcFailure("not_found", "Project not found");
          if (!project.rootFolder) throw new RpcFailure("bad_request", "The project has no folder. Set one in the project settings.");
          if (method === "drawings.list") return d.drawings.list(project.rootFolder);
          try {
            if (method === "drawings.ocr") return (await d.drawings.ocr(project.rootFolder, q.path!, q.pages!, life.signal)).set;
            return (await d.drawings.open(project.rootFolder, q.path!)).set;
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "improve.profile":
          return d.improve.profile();
        case "improve.cases":
          return d.improve.cases();
        case "improve.proposals":
          return d.improve.listProposals();
        case "improve.undo":
          return d.improve.profiles.undo();
        case "usage.summary": {
          const now = new Date();
          const agents = new Map(d.runner.agents.list().map((a) => [a.id, a.name]));
          return buildUsageSummary({
            events: d.store.recentEvents(USAGE_EVENT_TYPES, usageSince(now), 500_000),
            now,
            accountLabel: (id) => d.providers.account(id)?.label,
            agentLabel: (id) => agents.get(id),
            prices: d.prices?.get() ?? EMPTY_PRICES,
          });
        }
        case "perf.stats":
          return d.improve.stats((p as unknown as { days: number }).days);
        case "improve.scorecard":
          return d.improve.scorecard((p as unknown as { days: number }).days);
        case "improve.setProfile":
        case "improve.runEvals":
        case "improve.evalRun":
        case "improve.optimize":
        case "improve.harness":
        case "improve.harnessEstimate":
        case "improve.measureHarness":
        case "improve.proposal":
        case "improve.apply":
        case "improve.dismiss":
        case "improve.cancel": {
          const q = p as unknown as { id: string; proposalId: string; candidate: number };
          try {
            switch (method) {
              case "improve.setProfile":
                return d.improve.setProfile(RequestSchemas["improve.setProfile"].parse(raw).profile);
              case "improve.runEvals": {
                const r = RequestSchemas["improve.runEvals"].parse(raw);
                return d.improve.runEvals(r.profile, r.caseIds);
              }
              case "improve.evalRun":
                return d.improve.evalRun(q.id);
              case "improve.optimize":
                return d.improve.optimize(RequestSchemas["improve.optimize"].parse(raw));
              case "improve.harness":
                return d.improve.improveHarness(RequestSchemas["improve.harness"].parse(raw));
              case "improve.harnessEstimate":
                return d.improve.harnessEstimate(RequestSchemas["improve.harnessEstimate"].parse(raw).writer, d.prices?.get());
              case "improve.measureHarness": {
                const r = RequestSchemas["improve.measureHarness"].parse(raw);
                return d.improve.measureHarness(r.proposalId, r.runs);
              }
              case "improve.proposal":
                return d.improve.proposal(q.id);
              case "improve.apply":
                return d.improve.apply(q.proposalId, q.candidate);
              case "improve.dismiss":
                return d.improve.dismiss(q.proposalId);
              default:
                return { ok: d.improve.cancel(q.id) };
            }
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "guards.get":
          return { settings: d.guards.get(), defaults: DEFAULT_GUARDS };
        case "guards.set":
          return d.guards.set(RequestSchemas["guards.set"].parse(raw).settings);
        case "packs.list":
        case "packs.setEnabled":
        case "packs.create":
        case "packs.publish":
        case "packs.updates.set":
        case "packs.updates.check":
        case "packs.updates.apply":
        case "packs.updates.rollback": {
          if (!d.packs) throw new RpcFailure("internal", "Knowledge packs are not available");
          try {
            if (method === "packs.list") return d.packs.state(RequestSchemas["packs.list"].parse(raw).projectId);
            if (method === "packs.setEnabled") {
              const q = RequestSchemas["packs.setEnabled"].parse(raw);
              return d.packs.setEnabled(q.projectId, q.id, q.enabled);
            }
            if (method === "packs.create") return d.packs.create(RequestSchemas["packs.create"].parse(raw));
            if (method === "packs.publish") return d.packs.publish(RequestSchemas["packs.publish"].parse(raw));
            if (method === "packs.updates.set") {
              const q = RequestSchemas["packs.updates.set"].parse(raw);
              return d.packs.setUpdates(q.feed, q.autoApply);
            }
            if (method === "packs.updates.check") return await d.packs.check();
            if (method === "packs.updates.apply") return await d.packs.apply(RequestSchemas["packs.updates.apply"].parse(raw).id);
            return d.packs.rollback(RequestSchemas["packs.updates.rollback"].parse(raw).id);
          } catch (err) {
            if (err instanceof PackError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "health.history":
          return d.health ? d.health.history(RequestSchemas["health.history"].parse(raw).projectId) : [];
        case "changeset.list":
        case "changeset.content":
        case "changeset.apply":
        case "changeset.overlaps":
        case "changeset.discard":
        case "changeset.exclude":
        case "changeset.undo":
        case "changeset.select":
        case "changeset.repreview":
        case "changeset.settings":
        case "changeset.setSettings":
        case "changeset.applyToCopy": {
          if (!d.changes) throw new RpcFailure("internal", "Change sets are not available");
          const q = p as unknown as { conversationId: string; changeSetId: string; itemId: string; itemIds?: string[]; excluded: boolean; settings: { stageWrites: boolean }; folder?: string; acceptOverlap?: boolean };
          try {
            switch (method) {
              case "changeset.list":
                return d.changes.list(q.conversationId);
              case "changeset.content":
                return d.changes.content(q.changeSetId, q.itemId);
              case "changeset.apply":
                return await d.changes.apply(q.changeSetId, { acceptOverlap: q.acceptOverlap === true, via: viaNow() });
              case "changeset.overlaps":
                return d.changes.overlaps(q.changeSetId);
              case "changeset.discard":
                return await d.changes.discard(q.changeSetId, undefined, undefined, viaNow());
              case "changeset.exclude":
                return d.changes.exclude(q.changeSetId, q.itemIds ?? q.itemId, q.excluded);
              case "changeset.undo":
                return await d.changes.undo(q.changeSetId, q.itemId);
              case "changeset.select":
                return await d.changes.select(q.changeSetId, q.itemIds);
              case "changeset.repreview":
                return await d.changes.repreview(q.changeSetId);
              case "changeset.settings":
                return d.changes.settings();
              case "changeset.applyToCopy":
                return await d.changes.applyToCopy(q.changeSetId, q.folder, viaNow());
              default:
                return d.changes.setSettings(q.settings);
            }
          } catch (err) {
            if (err instanceof ChangeSetError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "batch.list":
        case "batch.get":
        case "batch.scan":
        case "batch.start":
        case "batch.cancel":
        case "batch.exclude":
        case "batch.apply":
        case "batch.discard":
        case "batch.csv":
        case "batch.subscribe": {
          const b = d.batches;
          if (!b) throw new RpcFailure("internal", "Batch runs are not available");
          try {
            switch (method) {
              case "batch.list":
                return b.list();
              case "batch.get":
                return b.get((p as unknown as { id: string }).id);
              case "batch.scan": {
                const q = p as unknown as { folder: string; recursive: boolean };
                return b.scan(q.folder, q.recursive);
              }
              case "batch.start":
                return b.start(RequestSchemas["batch.start"].parse(raw));
              case "batch.cancel":
                return b.cancel((p as unknown as { id: string }).id);
              case "batch.exclude": {
                const q = p as unknown as { id: string; path: string; excluded: boolean };
                return b.exclude(q.id, q.path, q.excluded);
              }
              case "batch.apply": {
                const q = RequestSchemas["batch.apply"].parse(raw);
                return b.apply(q.id, q.save);
              }
              case "batch.discard":
                return b.discard((p as unknown as { id: string }).id);
              case "batch.csv":
                return b.csv((p as unknown as { id: string }).id);
              default: {
                if (!batchesOff) {
                  const l = (batch: BatchRun) => send({ type: "batch", batch });
                  b.listeners.add(l);
                  batchesOff = () => b.listeners.delete(l);
                }
                return { ok: true };
              }
            }
          } catch (err) {
            if (err instanceof BatchError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "memory.list":
        case "memory.create":
        case "memory.update":
        case "memory.delete": {
          const m = d.memories;
          if (!m) throw new RpcFailure("internal", "Memories are not available");
          const projectOk = (id: string | null | undefined) => {
            if (id && !d.store.getProject(id)) throw new RpcFailure("not_found", "Project not found");
          };
          if (method === "memory.list") {
            const q = p as unknown as { projectId?: string };
            projectOk(q.projectId);
            return m.list(q.projectId ?? null);
          }
          if (method === "memory.create") {
            const q = RequestSchemas["memory.create"].parse(raw);
            projectOk(q.projectId);
            const mem = m.create(q);
            // A memory saved from a chat message is shown in that chat's events.
            if (q.source && d.store.getConversation(q.source.conversationId)) {
              d.bus.publish({ conversationId: q.source.conversationId, type: "memory.write", from: { kind: "user", id: "user", label: "You" }, to: { kind: "memory", id: mem.id }, payload: { memory: mem } });
            }
            return mem;
          }
          if (method === "memory.update") {
            const { id, acceptFlagged, ...patch } = RequestSchemas["memory.update"].parse(raw);
            projectOk(patch.projectId);
            const before = m.get(id);
            // Accepting an agent's proposal: the scanner (9.5) on the text that becomes active.
            if (before?.status === "proposed" && patch.status === "active") {
              const flags = scanText(patch.body ?? before.body).findings;
              if (flags.length && !acceptFlagged) throw new RpcFailure("bad_request", scanRefusal(flags, "the memory"));
            }
            const mem = m.update(id, patch);
            if (!mem) throw new RpcFailure("not_found", "Memory not found");
            // An agent's proposal (Hub 2) the user accepted: the chat it came from shows it.
            // An accepted memory goes to the lead for review (LM28); never blocks the update.
            if (before?.status === "proposed" && mem.status === "active" && d.teamLearning) void d.teamLearning.offerMemory(mem).catch(() => {});
            if (before?.status === "proposed" && mem.status === "active" && mem.source && d.store.getConversation(mem.source.conversationId)) {
              d.bus.publish({ conversationId: mem.source.conversationId, type: "memory.write", from: { kind: "user", id: "user", label: "You" }, to: { kind: "memory", id: mem.id }, payload: { memory: mem } });
            }
            return mem;
          }
          const gone = m.get((p as unknown as { id: string }).id);
          const deleted = m.delete((p as unknown as { id: string }).id);
          if (deleted && gone?.status === "proposed" && gone.source && d.store.getConversation(gone.source.conversationId)) {
            d.bus.publish({ conversationId: gone.source.conversationId, type: "memory.rejected", from: { kind: "user", id: "user", label: "You" }, to: { kind: "memory", id: gone.id }, payload: { memoryId: gone.id } });
          }
          return { ok: deleted };
        }
        case "memory.consolidate": {
          const q = RequestSchemas["memory.consolidate"].parse(raw);
          if (!d.memories) throw new RpcFailure("internal", "Memories are not available");
          if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
          // The model: the one picked on the Memory screen, else the learning review's; without one, near-duplicates only.
          const set = d.learning?.settings().model;
          const model = q.accountId && q.model ? { accountId: q.accountId, model: q.model } : set ?? undefined;
          if (model && !d.providers.account(model.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${model.accountId}`);
          return await consolidate({
            projectId: q.projectId, memories: d.memories.list(q.projectId), capChars: d.contextSettings?.get().memoryCapChars ?? MEMORY_DEFAULTS.capChars,
            ...(model ? { model, chat: (accountId, req) => d.providers.chat(accountId, req, "background") } : {}),
          });
        }
        case "memory.applyConsolidation": {
          const q = RequestSchemas["memory.applyConsolidation"].parse(raw);
          const m = d.memories;
          if (!m) throw new RpcFailure("internal", "Memories are not available");
          if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
          const archive = q.archive.map((id) => m.get(id));
          if (archive.some((x) => !x || x.projectId !== q.projectId || x.status !== "active")) throw new RpcFailure("bad_request", "Only active memories of this project can be merged. Ask for a new proposal.");
          const flags = q.merged.flatMap((x) => scanText(x.body).findings);
          if (flags.length && !q.acceptFlagged) throw new RpcFailure("bad_request", scanRefusal(flags, "the merged memories"));
          for (const x of q.merged) m.create({ projectId: x.scope === "global" ? null : q.projectId, kind: x.kind, body: x.body, status: "active" });
          for (const id of q.archive) m.update(id, { status: "archived" });
          return { added: q.merged.length, archived: q.archive.length };
        }
        case "context.compact": {
          if (!d.context) throw new RpcFailure("internal", "Context is not available");
          const q = RequestSchemas["context.compact"].parse(raw);
          if (!d.store.getConversation(q.conversationId)) throw new RpcFailure("not_found", "Conversation not found");
          const pick: { conversationId: string; accountId?: string; model?: string } = { ...q };
          if (!pick.accountId || !pick.model) await fillFromLastRun(pick);
          if (!pick.accountId || !pick.model) throw new RpcFailure("bad_request", "Pick a model first: the summary is written by the chat's model.");
          return d.context.compactNow({ conversationId: q.conversationId, accountId: pick.accountId, model: pick.model, signal: life.signal });
        }
        case "context.inspect": {
          if (!d.context) throw new RpcFailure("internal", "Context is not available");
          const { attachments: refs, ...q } = RequestSchemas["context.inspect"].parse(raw);
          const conv = q.conversationId ? d.store.getConversation(q.conversationId) : undefined;
          if (q.conversationId && !conv) throw new RpcFailure("not_found", "Conversation not found");
          // Draft attachments count in the estimate; ones that would be refused at send are left out.
          const lim = refs?.length ? await d.context.attachmentLimits({ ...(q.conversationId ? { conversationId: q.conversationId } : {}), ...(q.projectId ? { projectId: q.projectId } : {}), ...(q.accountId ? { accountId: q.accountId } : {}), ...(q.model ? { model: q.model } : {}) }, false) : undefined;
          const pending = refs?.length && d.composer
            ? (await d.composer.resolveEach(conv ? conv.projectId : (q.projectId ?? null), refs, life.signal, lim)).flatMap((r) => (r.attachment ? [r.attachment] : []))
            : [];
          return d.context.inspect({ ...(q as { projectId?: string; conversationId?: string; accountId?: string; model?: string }), ...(pending.length ? { pending } : {}) });
        }
        case "composer.suggest":
        case "composer.resolve": {
          if (!d.composer) throw new RpcFailure("internal", "Attachments are not available");
          try {
            if (method === "composer.suggest") {
              const q = RequestSchemas["composer.suggest"].parse(raw);
              return await d.composer.suggest(q.projectId, q.query, q.limit, q.kinds);
            }
            const q = RequestSchemas["composer.resolve"].parse(raw);
            if (q.projectId && !d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
            // Limits of the chosen model, from the model list the UI already loaded (no call of its own).
            const lim = q.accountId && q.model && d.providers.get(q.accountId)
              ? await d.context?.attachmentLimits({ ...(q.conversationId && d.store.getConversation(q.conversationId) ? { conversationId: q.conversationId } : {}), ...(q.projectId ? { projectId: q.projectId } : {}), accountId: q.accountId, model: q.model }, false)
              : undefined;
            const attachments = await d.composer.resolveEach(q.projectId ?? null, q.attachments, life.signal, lim);
            const upload = async <T>(run: () => Promise<T>): Promise<T | { error: string }> => {
              try {
                return await run();
              } catch (err) {
                return { error: err instanceof Error ? err.message : String(err) };
              }
            };
            const pdf = q.pdf;
            const office = q.office;
            return {
              attachments,
              ...(pdf ? { pdf: await upload(() => d.composer!.pdfUpload(pdf.name, pdf.data, lim)) } : {}),
              ...(office ? { office: await upload(() => d.composer!.officeUpload(office.name, office.data, lim)) } : {}),
            };
          } catch (err) {
            if (err instanceof ComposerError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "context.settings":
          if (!d.contextSettings) throw new RpcFailure("internal", "Context is not available");
          return { settings: d.contextSettings.get(), defaults: DEFAULT_CONTEXT_SETTINGS };
        case "context.setSettings":
          if (!d.contextSettings) throw new RpcFailure("internal", "Context is not available");
          return d.contextSettings.set((p as unknown as { settings: ContextSettings }).settings);
        case "knowledge.importRevit": {
          const q = RequestSchemas["knowledge.importRevit"].parse(raw);
          if (!d.kb) throw new RpcFailure("internal", "Knowledge is not available");
          let kb;
          try {
            kb = d.kb.get(q.kbId);
          } catch {
            throw new RpcFailure("not_found", "Knowledge base not found");
          }
          const root = d.store.getProject(kb.projectId)?.rootFolder;
          if (!root) throw new RpcFailure("bad_request", "The project has no folder. Set one in the project settings.");
          if (!d.revitReader) throw new RpcFailure("internal", "Revit is not available here.");
          let out;
          try {
            out = await exportRevitModel(d.revitReader, q.document ? { document: q.document } : {});
          } catch (err) {
            throw new RpcFailure("bad_request", `Revit did not answer: ${err instanceof Error ? err.message : String(err)}`);
          }
          const path = revitExportPath(out.title);
          writeRevitExport(root, path, out.markdown);
          await d.kb.addSources(q.kbId, [path]);
          await d.kb.reindex(q.kbId);
          return { path, title: out.title, categories: out.categories, elements: out.elements, truncated: out.truncated };
        }
        case "prices.get":
          if (!d.prices) throw new RpcFailure("internal", "Prices are not available");
          return d.prices.get();
        case "prices.set":
          if (!d.prices) throw new RpcFailure("internal", "Prices are not available");
          return d.prices.set(RequestSchemas["prices.set"].parse(raw).table);
        case "extensions.parse":
          return parseMcpSnippet(RequestSchemas["extensions.parse"].parse(raw).text);
        case "extensions.list":
        case "extensions.test":
        case "extensions.save":
        case "extensions.remove":
        case "extensions.restart":
        case "extensions.setEnabled":
        case "extensions.signIn":
        case "extensions.signOut": {
          if (!d.extensions) throw new RpcFailure("internal", "Extensions are not available");
          if (method === "extensions.test" || method === "extensions.save" || method === "extensions.restart") policy.require(policy.extensions());
          // Turning a server on starts a program: the IT policy decides. Turning it off is always allowed.
          if (method === "extensions.setEnabled" && RequestSchemas["extensions.setEnabled"].parse(raw).enabled) policy.require(policy.extensions());
          try {
            if (method === "extensions.list") return d.extensions.list();
            if (method === "extensions.test") return await d.extensions.test(RequestSchemas["extensions.test"].parse(raw).extension);
            if (method === "extensions.save") return await d.extensions.save(RequestSchemas["extensions.save"].parse(raw).extension);
            if (method === "extensions.restart") return await d.extensions.restart(RequestSchemas["extensions.restart"].parse(raw).id);
            if (method === "extensions.signIn") return await d.extensions.signIn(RequestSchemas["extensions.signIn"].parse(raw).id);
            if (method === "extensions.signOut") return await d.extensions.signOut(RequestSchemas["extensions.signOut"].parse(raw).id);
            if (method === "extensions.setEnabled") {
              const q = RequestSchemas["extensions.setEnabled"].parse(raw);
              return await d.extensions.setEnabled(q.id, q.enabled);
            }
            await d.extensions.remove(RequestSchemas["extensions.remove"].parse(raw).id);
            return { ok: true };
          } catch (err) {
            if (err instanceof ExtensionError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "autoModel.get":
        case "autoModel.set":
        case "autoModel.localFirst":
        case "autoModel.stats":
        case "autoModel.feedback": {
          if (!d.autoModel) throw new RpcFailure("internal", "Auto model is not available");
          if (method === "autoModel.get") return d.autoModel.settings();
          if (method === "autoModel.stats") return d.autoModel.stats();
          if (method === "autoModel.localFirst") {
            try {
              return await d.autoModel.localFirst();
            } catch (err) {
              throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
            }
          }
          if (method === "autoModel.set") {
            const q = RequestSchemas["autoModel.set"].parse(raw);
            for (const m of q.settings.assistant.models) if (!d.providers.account(m.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${m.accountId}`);
            return d.autoModel.set(q.settings);
          }
          const q = RequestSchemas["autoModel.feedback"].parse(raw);
          // A thumbs-down may start the learning review of that run (7.6; off by default, never for external agents).
          void d.learning?.onVote(q.runId, q.vote);
          const ok = d.autoModel.feedback(q.runId, q.vote);
          if (!ok) throw new RpcFailure("not_found", "That answer is not known to Auto (only answers of the built-in Assistant and agent presets can be rated)");
          return { ok, vote: q.vote };
        }
        case "userTools.list":
        case "userTools.save":
        case "userTools.remove":
        case "userTools.setEnabled":
        case "userTools.setSecret":
        case "userTools.test": {
          if (!d.userTools) throw new RpcFailure("internal", "Builder tools are not available");
          // IT policy: "userTools": "off" turns Builder tools off (listing and removing still work).
          if (method !== "userTools.list" && method !== "userTools.remove") policy.require(policy.userTools());
          try {
            if (method === "userTools.list") return d.userTools.list();
            if (method === "userTools.save") {
              const q = RequestSchemas["userTools.save"].parse(raw);
              return d.userTools.save(q.tool, { create: q.create === true });
            }
            if (method === "userTools.setEnabled") {
              const q = RequestSchemas["userTools.setEnabled"].parse(raw);
              return d.userTools.setEnabled(q.id, q.enabled);
            }
            if (method === "userTools.setSecret") {
              const q = RequestSchemas["userTools.setSecret"].parse(raw);
              d.userTools.setSecret(q.id, q.name, q.value);
              return { ok: true };
            }
            if (method === "userTools.test") {
              const q = RequestSchemas["userTools.test"].parse(raw);
              return await d.userTools.test(q.tool, q.input);
            }
            d.userTools.remove(RequestSchemas["userTools.remove"].parse(raw).id);
            return { ok: true };
          } catch (err) {
            if (err instanceof UserToolError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "routing.get":
        case "routing.evaluate":
        case "routing.eval":
        case "routing.cancel":
        case "routing.apply": {
          if (!d.router) throw new RpcFailure("internal", "The agent router is not available");
          try {
            if (method === "routing.get") return d.router.get();
            if (method === "routing.evaluate") {
              const q = RequestSchemas["routing.evaluate"].parse(raw);
              return d.router.evaluate(q.targets, q.caseIds);
            }
            if (method === "routing.eval") return d.router.eval(RequestSchemas["routing.eval"].parse(raw).id);
            if (method === "routing.cancel") return d.router.cancel(RequestSchemas["routing.cancel"].parse(raw).id);
            return d.router.apply(RequestSchemas["routing.apply"].parse(raw).table);
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "inbox.list": {
          RequestSchemas["inbox.list"].parse(raw);
          // Finished subagent runs and plans (N03a) are pushed live from now on; approvals and questions come through approvals.subscribe.
          inboxOff ??= d.bus.subscribeAll((event) => {
            if (INBOX_EVENTS.has(event.type)) send({ type: "inbox", event: outEvent(event) });
          });
          return inboxList({
            ...(d.planner ? { plans: () => d.planner!.inboxPlans() } : {}),
            store: d.store,
            waitingIn: () => [
              ...d.runner.pendingApprovals().map((e) => e.conversationId),
              ...(d.hub?.pendingQuestionEvents() ?? []).map((e) => e.conversationId),
              ...(d.schedules?.schedules.listQuestions({ state: "open" }) ?? []).map((q) => q.source.conversationId),
            ],
          });
        }
        case "inbox.seen":
          d.store.markInboxSeen(RequestSchemas["inbox.seen"].parse(raw).ids);
          return { ok: true };
        case "draft.get":
          return d.store.getDraft(RequestSchemas["draft.get"].parse(raw).key);
        case "draft.save": {
          const q = RequestSchemas["draft.save"].parse(raw);
          d.store.saveDraft(q.key, q.draft);
          return { ok: true };
        }
        case "project.openers":
        case "project.openIn":
        case "project.scripts":
        case "project.saveScript":
        case "project.removeScript":
        case "project.runScript": {
          const pm = d.projectMenu;
          if (!pm) throw new RpcFailure("internal", "The project menu is not available");
          // IT policy: "userTools": "off" turns project scripts off (listing and removing still work).
          if (method === "project.saveScript" || method === "project.runScript") policy.require(policy.userTools());
          try {
            if (method === "project.openers") return pm.menu.openers();
            if (method === "project.openIn") {
              const q = RequestSchemas["project.openIn"].parse(raw);
              return pm.menu.openIn(q.projectId, q.opener);
            }
            const q = RequestSchemas[method].parse(raw) as { projectId: string; id?: string; script?: ProjectScriptInput };
            if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
            if (method === "project.scripts") return pm.scripts.list(q.projectId);
            if (method === "project.saveScript") return pm.scripts.save(q.projectId, q.script!);
            if (method === "project.removeScript") return pm.scripts.remove(q.projectId, q.id!);
            return pm.menu.run(q.projectId, q.id!);
          } catch (err) {
            if (err instanceof ProjectMenuError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "projectFile.get":
        case "projectFile.write": {
          if (!d.projectFile) throw new RpcFailure("internal", "The project file is not available");
          const q = RequestSchemas[method].parse(raw) as { projectId: string; file?: ProjectFile; replaceInvalid?: boolean };
          if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
          try {
            return method === "projectFile.get" ? d.projectFile.state(q.projectId) : d.projectFile.write(q.projectId, q.file!, q.replaceInvalid === true);
          } catch (err) {
            if (err instanceof ProjectFileError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "ui.settings":
          if (!d.uiSettings) throw new RpcFailure("internal", "UI settings are not available");
          return d.uiSettings.get();
        case "ui.setSettings":
          if (!d.uiSettings) throw new RpcFailure("internal", "UI settings are not available");
        {
          const patch = RequestSchemas["ui.setSettings"].parse(raw).settings;
          const saved = d.uiSettings.set(patch);
          // The user's own defaults sit under every project file: open Project settings panels re-read.
          if ("defaultDiscipline" in patch || "defaultAgentPreset" in patch) d.projectFile?.notify(null);
          return saved;
        }
        case "providers.list":
          return scope === "device" ? d.providers.list().map(forDevice) : d.providers.list();
        case "queue.list":
          return d.providers.list().flatMap((a) => (d.providers.queue.has(a.id) ? [d.providers.queue.info(a.id)] : []));
        case "queue.set": {
          const q = RequestSchemas["queue.set"].parse(raw);
          if (!d.providers.account(q.accountId)) throw new RpcFailure("not_found", "Unknown provider account");
          if (!d.providers.queue.has(q.accountId)) throw new RpcFailure("bad_request", "Only model servers on this PC or the office network have a queue");
          return d.providers.queue.setMax(q.accountId, q.maxConcurrent);
        }
        case "provider.models": {
          const id = (p as unknown as { accountId: string }).accountId;
          const a = d.providers.get(id);
          if (!a) throw new RpcFailure("not_found", "Unknown provider account");
          const models = await a.listModels();
          d.context?.rememberModels(id, models);
          return models;
        }
        case "provider.health": {
          const a = d.providers.get((p as unknown as { accountId: string }).accountId);
          if (!a) throw new RpcFailure("not_found", "Unknown provider account");
          return a.healthCheck();
        }
        case "provider.cloudSettings":
          return d.cloudProviders?.list() ?? [];
        case "provider.saveCloudSettings": {
          if (!d.cloudProviders) throw new RpcFailure("internal", "Cloud providers are not available");
          const { settings, credentialRef } = RequestSchemas["provider.saveCloudSettings"].parse(raw);
          policy.require(policy.account({ id: settings.kind, kind: settings.kind, where: "cloud" }));
          d.cloudProviders.save(settings, credentialRef);
          return { ok: true };
        }
        case "provider.removeCloudSettings":
          if (!d.cloudProviders) throw new RpcFailure("internal", "Cloud providers are not available");
          d.cloudProviders.remove(RequestSchemas["provider.removeCloudSettings"].parse(raw).kind);
          return { ok: true };
        case "provider.addServer": {
          if (!d.servers) throw new RpcFailure("internal", "Custom servers are not available");
          const q = RequestSchemas["provider.addServer"].parse(raw);
          try {
            const added = d.servers.add(q);
            // A server on the internet is a cloud provider: the policy may not allow it.
            if (!policy.account(added)) {
              d.servers.remove(added.id);
              throw new PolicyError();
            }
            return added;
          } catch (err) {
            if (err instanceof ServerInputError) throw new RpcFailure("bad_request", err.message);
            throw err;
          }
        }
        case "provider.removeServer": {
          const id = (p as unknown as { accountId: string }).accountId;
          if (!d.providers.account(id)?.custom) throw new RpcFailure("not_found", "Not a model server you added");
          return { ok: d.servers?.remove(id) ?? false };
        }
        case "provider.setKey": {
          const q = RequestSchemas["provider.setKey"].parse(raw);
          // Kept for this run of the Core; the desktop app also saves it in the keychain, so it is back after a restart.
          const { account, adapter } = keyProvider(q.kind, q.apiKey, "session");
          if (!policy.account(account)) throw new PolicyError();
          // A typed key is learned at once, so it never lands in an event, an export or the replay.
          d.a2aPublish?.masker?.add(q.apiKey);
          d.providers.remove(account.id);
          d.providers.add(account, adapter);
          return d.providers.account(account.id) ?? account;
        }
        case "provider.removeKey": {
          const q = RequestSchemas["provider.removeKey"].parse(raw);
          return { ok: d.providers.remove(q.kind) };
        }
        case "agents.ask": {
          const q = RequestSchemas["agents.ask"].parse(raw);
          const agentId = q.agentId && q.agentId !== "native" ? q.agentId : undefined;
          if (agentId && !d.runner.agents.list().some((a) => a.id === agentId)) throw new RpcFailure("not_found", `No agent ${agentId}. Call agents.list for the ids.`);
          // A new chat in the project (named after the app that asks), or the chat of an earlier answer.
          let conversationId = q.conversationId;
          if (conversationId && !d.store.getConversation(conversationId)) throw new RpcFailure("not_found", "Conversation not found");
          if (!conversationId) {
            const projectId = q.projectId ?? d.store.listProjects().find((p) => p.rootFolder)?.id;
            conversationId = d.store.createConversation(`${q.client}: ${q.text.replace(/\s+/g, " ").slice(0, 50)}`, projectId).id;
          }
          const send: { conversationId: string; agentId?: string; accountId?: string; model?: string } = { conversationId, ...(agentId ? { agentId } : {}) };
          await fillFromLastRun(send);
          let started: { runId: string; done: Promise<unknown> };
          try {
            started = d.runner.send({ ...send, text: q.text } as Parameters<Runner["send"]>[0]);
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
          let timeout: NodeJS.Timeout | undefined;
          await Promise.race([started.done.catch(() => {}), new Promise((r) => (timeout = setTimeout(r, q.waitMs)))]);
          clearTimeout(timeout);
          return askResult(conversationId, started.runId);
        }
        case "mcpClients.list":
          return d.mcpClients?.list() ?? [];
        case "mcpClients.connect": {
          const q = RequestSchemas["mcpClients.connect"].parse(raw);
          if (!d.mcpClients) throw new RpcFailure("internal", "Connecting apps is not available");
          if (!policy.cli()) throw new RpcFailure("forbidden", POLICY_OFF_MESSAGE);
          try {
            const info = d.mcpClients.connect(q.id);
            d.enableCli?.();
            return info;
          } catch (err) {
            if (err instanceof McpClientError) throw new RpcFailure("bad_request", err.message);
            throw err;
          }
        }
        case "mcpClients.disconnect": {
          const q = RequestSchemas["mcpClients.disconnect"].parse(raw);
          if (!d.mcpClients) throw new RpcFailure("internal", "Connecting apps is not available");
          try {
            return d.mcpClients.disconnect(q.id);
          } catch (err) {
            if (err instanceof McpClientError) throw new RpcFailure("bad_request", err.message);
            throw err;
          }
        }
        case "agents.result": {
          const q = RequestSchemas["agents.result"].parse(raw);
          if (!d.store.getConversation(q.conversationId)) throw new RpcFailure("not_found", "Conversation not found");
          return askResult(q.conversationId, q.runId);
        }
        case "provider.findLocalServers":
          RequestSchemas["provider.findLocalServers"].parse(raw);
          return findLocalServers({
            accounts: d.providers.list(),
            builtin: async () => {
              if (!d.builtin?.running()) return undefined;
              const models = await d.providers.get("builtin")?.listModels().catch(() => []) ?? [];
              return builtinFound(d.builtin, models.map((m) => ({ id: m.id, loaded: m.windowFrom === "api", ...(m.contextWindow ? { contextLength: m.contextWindow } : {}) })));
            },
          });
        case "provider.testServer": {
          if (!d.servers) throw new RpcFailure("internal", "Custom servers are not available");
          return d.servers.test(RequestSchemas["provider.testServer"].parse(raw));
        }
        case "keychain.set": {
          const q = RequestSchemas["keychain.set"].parse(raw);
          return { saved: d.keychain ? d.keychain.set(q.name, q.value) : false };
        }
        case "keychain.delete": {
          const q = RequestSchemas["keychain.delete"].parse(raw);
          d.keychain?.remove(q.name);
          return { ok: true };
        }
        case "keychain.has": {
          const q = RequestSchemas["keychain.has"].parse(raw);
          return { exists: d.keychain?.has(q.name) ?? false };
        }
        case "shell.updateNow": {
          RequestSchemas["shell.updateNow"].parse(raw);
          return { sent: d.shellCommand ? d.shellCommand("update") : false };
        }
        case "device.self": {
          if (scope !== "device") return null;
          const me = deviceNow();
          return { id: me.id, name: me.name, scopes: me.scopes };
        }
        case "devices.list":
          return devices().list();
        case "devices.audit":
          return devices().auditTrail((p as unknown as { limit: number }).limit);
        case "devices.pairStart":
          return devices().startPairing();
        case "devices.pairCancel":
          devices().cancelPairing();
          return { ok: true };
        case "devices.update": {
          const q = RequestSchemas["devices.update"].parse(raw);
          const dev = devices().update(q.id, { ...(q.name !== undefined ? { name: q.name } : {}), ...(q.scopes ? { scopes: q.scopes } : {}) });
          if (!dev) throw new RpcFailure("not_found", "Device not found");
          return dev;
        }
        case "devices.revoke":
          return { ok: devices().revoke((p as unknown as { id: string }).id) };
        case "remote.status":
          return remoteSvc().status();
        case "remote.setLan": {
          const q = p as unknown as { enabled: boolean; host?: string };
          if (q.enabled) policy.require(policy.lan());
          return remoteSvc().setLan(q.enabled, q.host);
        }
        case "a2aPublish.status":
          return publishStatus();
        case "a2aPublish.setEnabled": {
          const q = RequestSchemas["a2aPublish.setEnabled"].parse(raw);
          if (q.enabled) policy.require(policy.a2aPublish());
          pub().store.setEnabled(q.enabled);
          if (!q.enabled) pub().host.stopWhere(() => true);
          return publishStatus();
        }
        case "a2aPublish.saveAgent": {
          const a = RequestSchemas["a2aPublish.saveAgent"].parse(raw).agent;
          if (!d.providers.get(a.accountId)) throw new RpcFailure("bad_request", `Unknown model account: ${a.accountId}`);
          if (a.projectId && !d.store.getProject(a.projectId)) throw new RpcFailure("bad_request", "Unknown project");
          try {
            pub().store.saveAgent(a);
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
          if (!a.enabled) pub().host.stopWhere((t) => t.agentId === a.id);
          return publishStatus();
        }
        case "a2aPublish.removeAgent": {
          const id = RequestSchemas["a2aPublish.removeAgent"].parse(raw).id;
          pub().host.stopWhere((t) => t.agentId === id);
          pub().store.removeAgent(id);
          return publishStatus();
        }
        case "a2aPublish.createKey": {
          const q = RequestSchemas["a2aPublish.createKey"].parse(raw);
          const r = pub().store.createKey(q);
          // The key is shown once; the masker learns it so it never lands in an event.
          d.a2aPublish?.masker?.add(r.key);
          return r;
        }
        case "a2aPublish.revokeKey": {
          const id = RequestSchemas["a2aPublish.revokeKey"].parse(raw).id;
          const ok = pub().store.revokeKey(id);
          pub().host.stopWhere((t) => t.keyId === id);
          return { ok };
        }
        case "a2aPublish.audit":
          return pub().store.auditTrail(RequestSchemas["a2aPublish.audit"].parse(raw).limit);
        case "remote.tailscaleServe":
          return remoteSvc().tailscaleServe();
        case "remote.tailscaleStop":
          return remoteSvc().tailscaleStop();
      }
    };

    ws.on("message", async (data) => {
      let msg: { id?: unknown; method?: unknown; params?: unknown };
      try {
        const parsed: unknown = JSON.parse(String(data));
        // null, a number, a string or an array is not a request.
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
        msg = parsed as typeof msg;
      } catch {
        return;
      }
      if (typeof msg.id !== "number") return;
      const id = msg.id;
      if (typeof msg.method !== "string" || !(msg.method in RequestSchemas)) {
        send({ id, error: { code: "unknown_method", message: `Unknown method: ${String(msg.method)}` } });
        return;
      }
      try {
        send({ id, result: await handle(msg.method as Method, msg.params) });
      } catch (err) {
        const e: RpcError = err instanceof RpcFailure ? { code: err.code, message: err.message } : { code: "internal", message: err instanceof Error ? err.message : String(err) };
        send({ id, error: e });
      }
    });

    ws.on("close", () => {
      if (device) deviceSockets.get(device.id)?.delete(ws);
      uiSockets.delete(ws);
      cliSockets.delete(ws);
      for (const off of subs.values()) off();
      subs.clear();
      approvalsOff?.();
      inboxOff?.();
      batchesOff?.();
      teamOff?.();
      assistantOff?.();
      life.abort();
    });
  });

  const listen = (srv: Server, port: number, host: string) =>
    new Promise<void>((resolve, reject) => {
      const fail = (err: Error) => reject(err);
      srv.once("error", fail);
      srv.listen(port, host, () => {
        srv.off("error", fail);
        resolve();
      });
    });
  const make = (l: Listener) => {
    const handleRequest = onRequest(l);
    const handleUpgrade = onUpgrade(l);
    // A throw in a listener would end the whole Core: answer 500, or drop the socket, and go on.
    const srv = createServer((req, res) => {
      try {
        handleRequest(req, res);
      } catch (err) {
        console.error("[core] request failed:", err);
        try {
          if (!res.headersSent) json(res, 500, { error: "Internal error" });
          else res.end();
        } catch {
          res.destroy();
        }
      }
    });
    srv.on("upgrade", (req, socket, head) => {
      try {
        handleUpgrade(req, socket, head);
      } catch (err) {
        console.error("[core] upgrade failed:", err);
        socket.destroy();
      }
    });
    // Connections of a stopped listener are cut with it.
    const conns = new Set<Socket>();
    srv.on("connection", (c: Socket) => {
      conns.add(c);
      c.on("close", () => conns.delete(c));
    });
    return { srv, conns };
  };
  const closeServer = (srv: Server, conns: Set<Socket>) =>
    new Promise<void>((resolve) => {
      for (const c of conns) c.destroy();
      srv.close(() => resolve());
    });

  const main = make(loopback);
  // A fixed preferred port keeps the installed web app and `tailscale serve` working after a restart.
  const tries = d.ports?.length ? d.ports : [d.port];
  for (let i = 0; ; i++) {
    try {
      await listen(main.srv, tries[i]!, d.host);
      break;
    } catch (err) {
      if ((err as { code?: string }).code !== "EADDRINUSE" || i === tries.length - 1) throw err;
    }
  }
  loopback.port = (main.srv.address() as AddressInfo).port;

  const lanControl = {
    async start(host: string, port: number) {
      await lanControl.stop();
      const l: Listener = { kind: "lan", host, port };
      const m = make(l);
      await listen(m.srv, port, host);
      l.port = (m.srv.address() as AddressInfo).port;
      lan = { listener: l, http: m.srv, conns: m.conns };
    },
    async stop() {
      if (!lan) return;
      const { http, conns } = lan;
      lan = undefined;
      // Device sockets that came in over the LAN are cut with it.
      await closeServer(http, conns);
    },
    running: () => (lan ? { host: lan.listener.host, port: lan.listener.port } : undefined),
  };
  if (d.devices && d.remote) {
    remote = new RemoteService({
      settings: d.remote.settings, devices: d.devices, loopbackPort: () => loopback.port, lan: lanControl,
      ...(d.remote.exec ? { exec: d.remote.exec } : {}), ...(d.remote.env ? { env: d.remote.env } : {}), ...(d.remote.platform ? { platform: d.remote.platform } : {}),
    });
    // The policy may have turned the LAN listener off since the user turned it on: it stays off.
    if (policy.lan()) await remote.restore();
  }

  const applyPolicy = async () => {
    if (!policy.remote()) {
      // Phones and other devices: cut every open socket; their tokens are refused from now on.
      for (const set of deviceSockets.values()) for (const ws of set) ws.close(DEVICE_CLOSED_CODE, POLICY_OFF_MESSAGE);
    }
    if (!policy.lan()) await lanControl.stop();
    // Allowed again: the LAN listener comes back when the user had it on (as at start).
    else if (remote && !lanControl.running()) await remote.restore();
    if (!policy.cli()) for (const ws of cliSockets) ws.close(1008, POLICY_OFF_MESSAGE);
    // Publishing over A2A turned off: running tasks of remote callers stop; every route refuses from now on.
    if (!policy.a2aPublish() && d.a2aPublish) d.a2aPublish.host.stopWhere(() => true);
    const m: ServerMessage = { type: "policy", state: policy.uiState };
    for (const ws of uiSockets) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };

  // A feature switch or its lock changed: pushed to the desktop app.
  const featuresOff = d.features?.onChange(({ state }) => {
    const m: ServerMessage = { type: "features", state };
    for (const ws of uiSockets) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  });

  // Web connector: a sign-in that waits for Allow (or one that stopped waiting) is pushed to the desktop app.
  const webPendingOff = d.webConnector?.onPendingChange((pending) => {
    const m: ServerMessage = { type: "webConnector", pending };
    for (const ws of uiSockets) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  });

  // Phones that proved the PC's Microsoft account and wait for Allow (BA45): pushed to the desktop app.
  const microsoftPairOff = d.microsoft?.pairing ? d.microsoft.pairing.watch((pending) => {
    const m: ServerMessage = { type: "microsoftPair", pending };
    for (const ws of uiSockets) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  }) : undefined;

  // The project file (F03): a change on disk is pushed to the desktop UI, which re-reads projectFile.get (panel and new-chat defaults).
  const projectFileOff = d.projectFile?.subscribe((projectId) => {
    const m: ServerMessage = { type: "projectFile", projectId };
    for (const ws of uiSockets) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  });

  return {
    port: loopback.port,
    lan: lanControl.running,
    ...(remote ? { remote } : {}),
    applyPolicy,
    close: async () => {
      featuresOff?.();
      webPendingOff?.();
      microsoftPairOff?.();
      projectFileOff?.();
      for (const c of wss.clients) c.terminate();
      wss.close();
      await lanControl.stop();
      await closeServer(main.srv, main.conns);
    },
  };
}

/** A short note for the audit trail: ids and the decision, never the prompt text. */
function auditDetail(method: Method, p: Record<string, unknown>): Record<string, unknown> {
  const pick = (...keys: string[]) => Object.fromEntries(keys.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
  switch (method) {
    case "chat.send":
      return { method, ...pick("conversationId", "agentId", "accountId", "model", "mode"), ...(Array.isArray(p.agents) ? { agents: (p.agents as { agentId: string }[]).map((a) => a.agentId) } : {}), chars: typeof p.text === "string" ? p.text.length : 0 };
    case "multi.pick":
      return { method, ...pick("conversationId", "orchestrationId", "index") };
    case "multi.judge":
      return { method, ...pick("conversationId", "orchestrationId", "judgeId") };
    case "permission.respond":
      // The reason is the user's own text: only its length is kept, like a prompt.
      return { method, ...pick("requestId", "decision"), ...(typeof p.reason === "string" && p.reason.trim() ? { reasonChars: p.reason.trim().length } : {}) };
    case "question.respond":
      return { method, ...pick("questionId", "choiceId"), chars: typeof p.answer === "string" ? p.answer.length : 0 };
    case "consent.respond":
      return { method, ...pick("consentId", "decision") };
    case "run.cancel":
      return { method, ...pick("runId") };
    case "conversation.create":
      return { method, ...pick("projectId") };
    case "pipeline.run":
    case "parallel.run":
    case "group.run":
      return { method, ...pick("conversationId", "pipelineId", "agentIds", "judgeId", "moderator", "maxTurns", "accountId", "model"), chars: typeof p.task === "string" ? p.task.length : 0 };
    case "chat.handoff":
      return { method, ...pick("conversationId", "agentId") };
    case "recipe.run":
      return { method, ...pick("conversationId", "id") };
    case "group.say":
      return { method, ...pick("conversationId"), chars: typeof p.text === "string" ? p.text.length : 0 };
    case "batch.start":
      return { method, ...pick("id"), ...(Array.isArray(p.files) ? { files: p.files.length } : {}) };
    case "batch.apply":
      return { method, ...pick("id"), save: (p.save as { mode?: string } | undefined)?.mode };
    case "batch.cancel":
    case "batch.discard":
    case "batch.exclude":
      return { method, ...pick("id", "path", "excluded") };
    case "memory.update":
      return { method, ...pick("id", "status", "acceptFlagged"), edited: p.body !== undefined };
    case "memory.delete":
      return { method, ...pick("id") };
    default:
      return { method, ...pick("changeSetId", "itemId", "itemIds", "excluded") };
  }
}
