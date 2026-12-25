import { CloudProviders } from "./providers/cloudProviders.js";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { McpClients } from "./clients/mcpClients.js";
import { tmpdir, homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_PORTS, CORE_PORT_FIRST, capByRole, DEFAULT_RAM_GUARD, isLocalWhere, smallModelProfile, policyAllowsAssistant, policyAllowsAssistantCloud, policyAllowsAssistantSource, AGENT_CLI_GUIDE, CLI_DISCOVERY_FILE, HOST_ADDIN_IDS, HOST_ADDINS, HOST_APP_IDS, WEB_SETTINGS_FILE, agentLanguageInstruction, webMode, type HostAddinId, type HostAppId, CHATGPT_API_BASE, CHATGPT_PLAN_ACCOUNT_ID, CHATGPT_PLAN_KILL_ID, CHATGPT_PLAN_KIND, CHATGPT_UNATTENDED_MESSAGE, type ProviderAccount, MULTI_AGENTS_MAX, NATIVE_AGENT_ID, POLICY_OFF_MESSAGE, USER_TOOL_SERVER, policyTeamMaxParallel, type AgentPreset, type ItPolicy, type ItPolicyState, policyAllowsAssistantPush, FEATURE_OFF_MESSAGE, featureById, type FeatureId, policyAllowsFeature } from "@t3lab/protocol";
import { SecretMasker } from "./security/masker.js";
import { processSecrets } from "./security/secrets.js";
import { RamGuard, ollamaOps } from "./providers/ramGuard.js";
import { SlotManager } from "./providers/slots.js";
import { EventBus } from "./bus/bus.js";
import { Store } from "./bus/store.js";
import { ArtifactService } from "./artifacts/service.js";
import { ArtifactStore } from "./artifacts/store.js";
import { ArtifactsServer } from "./tools/artifacts.js";
import type { CoreConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { GuardStore } from "./orchestrator/guards.js";
import { Runner, SendError, webChatTitle } from "./orchestrator/runner.js";
import { RunScheduler } from "./orchestrator/scheduler.js";
import { ChatQueue, queueDispatcher } from "./orchestrator/chatQueue.js";
import { OpsStore } from "./orchestrator/opsStore.js";
import { ProviderRegistry, isPlanKind, type SecretSource } from "./providers/registry.js";
import { ChatgptAuth, type ChatgptAuthOptions } from "./providers/chatgptAuth.js";
import { ChatgptPlanAdapter } from "./providers/chatgptPlan.js";
import { CustomServers } from "./providers/servers.js";
import { startServer, type RunningServer } from "./api/server.js";
import { createMcpHealthService } from "./api/mcpHealthRpc.js";
import { ScheduleStore } from "./schedules/store.js";
import { ScheduleService, agentRefusal, modelStateFrom, probeHost } from "./schedules/service.js";
import { scheduleExecutor } from "./schedules/executor.js";
import { AgentInstallService } from "./agents/install.js";
import { agentOwnTools } from "./agents/ownToolsConfig.js";
import { openSignInTerminal } from "./agents/signInTerminal.js";
import { CliPathService } from "./clients/cliPath.js";
import { loadMcpConfig } from "./tools/config.js";
import { FilesServer } from "./tools/files.js";
import { ExcelServer } from "./tools/excel.js";
import { PdfServer } from "./tools/pdf.js";
import { SkillsToolServer } from "./tools/skillsTool.js";
import { ToolHost } from "./tools/host.js";
import { McpStdioServer, type McpServerConfig } from "./tools/mcp.js";
import { McpCatalog } from "./tools/mcpCatalog.js";
import { HostClient } from "./hosts/client.js";
import { HostToolServer } from "./hosts/tools.js";
import { HostApps, hostAppServers } from "./hosts/apps.js";
import { bridgeFactory } from "./hosts/bridgeProcess.js";
import { loadHostDescriptor } from "./hosts/descriptor.js";
import { HostLiveContext } from "./hosts/liveContext.js";
import { HostAddinInstaller, type HostInstallerOptions } from "./hosts/install.js";
import { revitReader } from "./knowledge/revitExport.js";
import { SkillStore } from "./skills/skills.js";
import { DrawingIndex } from "./drawings/index.js";
import { DrawingsServer } from "./tools/drawings.js";
import { KnowledgeWorker } from "./worker/knowledge.js";
import { BUILTIN_ACCOUNT_ID, BuiltinAdapter, BuiltinRuntime, builtinAccount } from "./providers/builtin.js";
import { LocalModelService } from "./providers/localModel.js";
import { PackManager } from "./providers/packs.js";
import { BuiltinReranker } from "./knowledge/builtinRerank.js";
import { KnowledgeService } from "./knowledge/service.js";
import { LocalModels } from "./knowledge/localEmbed.js";
import { KnowledgeServer } from "./tools/knowledge.js";
import { Formats } from "./knowledge/formats.js";
import { VectorMaps } from "./knowledge/vectorMap.js";
import { BlobStore } from "./composer/blobs.js";
import { DxfServer, IfcServer, TablesServer } from "./tools/formats.js";
import { DesktopControl, type DesktopControlOptions } from "./desktop/control.js";
import { DesktopControlServer } from "./tools/desktopControl.js";
import { IdsServer } from "./tools/ids.js";
import { ScanTables } from "./tables/scan.js";
import { PageReader } from "./drawings/vision.js";
import { ImproveService } from "./improve/service.js";
import { RouterService, routingFile } from "./routing/service.js";
import { AutoModelService } from "./agents/autoModel.js";
import { ExtensionStore } from "./tools/extensions.js";
import { UserToolStore } from "./tools/userTools.js";
import { PriceStore } from "./pricing/store.js";
import { AcpAgent } from "./agents/acp.js";
import { loadAgentsConfig, type AcpAgentConfig } from "./agents/config.js";
import { KNOWN_AGENTS } from "./agents/known.js";
import { AgentStateStore } from "./agents/state.js";
import { AgentRegistry } from "./agents/runtime.js";
import { PermissionEngine } from "./tools/permissions.js";
import { ChecksStore } from "./checks/checks.js";
import { RulePackStore } from "./rules/run.js";
import { PackService } from "./packs/service.js";
import { RulesToolServer } from "./tools/rules.js";
import { NamingToolServer } from "./tools/naming.js";
import { cdeLockFor } from "./rules/naming.js";
import { HealthStore } from "./rules/health.js";
import { ReportService } from "./reports/reports.js";
import { TeamsNotifier } from "./notify/teams.js";
import { TeamsAutoPoster } from "./notify/autoPost.js";
import { TeamsInbound } from "./notify/inbound.js";
import { teamsTurn } from "./notify/teamsTurn.js";
import { ChangeSets } from "./changesets/changesets.js";
import { BatchService } from "./batch/batch.js";
import { MemoryStore } from "./context/memories.js";
import { ContextEngine, ContextSettingsStore } from "./context/engine.js";
import { UiSettingsStore } from "./ui/settings.js";
import { ProjectFileLoader } from "./projects/projectFile.js";
import { ProjectMenu, ProjectScriptStore, type ProgramCheck, type Spawner } from "./projects/menu.js";
import { Composer } from "./composer/attachments.js";
import { DeviceStore } from "./remote/devices.js";
import { RemoteSettingsStore, type Exec } from "./remote/settings.js";
import { Hub } from "./hub/hub.js";
import { startHubListener, type HubListener } from "./hub/listener.js";
import { HubToolServer } from "./hub/tools.js";
import { HubSettingsStore, PipelineStore } from "./hub/store.js";
import { hubModelChoices } from "./hub/models.js";
import { ApsAuth, type ApsAuthOptions } from "./aps/auth.js";
import { ApsData } from "./aps/dm.js";
import { memorySink, shellSecretSink } from "./aps/secretSink.js";
import { loadWebShellAccess } from "./webShell/access.js";
import { keychainRelay, shellCommand } from "./webShell/relay.js";
import { WebCodePairing } from "./webShell/codePair.js";
import { ClashService } from "./clash/service.js";
import { IssueStore } from "./issues/store.js";
import { ApsToolServer } from "./tools/aps.js";
import { ClashToolServer } from "./tools/clash.js";
import { IssuesToolServer } from "./tools/issues.js";
import { ProjectTasksToolServer } from "./tools/projectTasks.js";
import { ConsentBroker, FallbackStore } from "./providers/fallback.js";
import { ProcessAgentStore, ProcessJsonAgent } from "./agents/process.js";
import { AgentPresetStore, PresetAgent } from "./agents/presets.js";
import { DisciplineStore } from "./disciplines/store.js";
import { AgentTeamStore } from "./agentTeams/store.js";
import { AgentTeamService } from "./agentTeams/service.js";
import { AgentTeamRuns } from "./agentTeams/runs.js";
import { TeamStatusService } from "./agentTeams/status.js";
import { PlannerError, PlannerService } from "./planner/service.js";
import { PlannerStore } from "./planner/store.js";
import { A2aAgent, A2aAgentStore, forgettable } from "./agents/a2a.js";
import { FeatureAudit, FeatureStore } from "./features/store.js";
import { FeatureSwitches } from "./features/switches.js";
import { OrgPolicy, loadItPolicy, userPolicyPath } from "./policy/policy.js";
import { PolicyWatcher } from "./policy/watch.js";
import { NetworkService, networkFile } from "./net/service.js";
import type { SecretSink } from "./aps/secretSink.js";
import { A2aPublishStore, A2aTaskHost } from "./agents/a2aPublish.js";
import { WebConnectorService } from "./web/service.js";
import { WebGrantStore } from "./web/grants.js";
import type { SelfTestFetch } from "./web/address.js";
import type { RangesFetch } from "./web/ranges.js";
import { TeamLearning } from "./team/learning.js";
import { TeamSync } from "./team/sync.js";
import { TeamRoles } from "./team/roles.js";
import { checksAdapter, extensionInput, extensionsAdapter, knowledgeAdapter, pricesAdapter, skillsAdapter, type Links } from "./team/adapters.js";
import { RecipeSuggester } from "./recipes/repeat.js";
import { recipeExamples } from "./recipes/fewShot.js";
import { TrainingExporter } from "./improve/trainingExport.js";
import { LearningReview, LearningSettingsStore } from "./improve/learning.js";
import { SkillProposals } from "./skills/proposals.js";
import { SkillVersions } from "./skills/versions.js";
import { SkillRefiner } from "./skills/refine.js";
import { AssistantStore } from "./assistant/store.js";
import { AssistantService } from "./assistant/service.js";
import { MicrosoftAuth, type MicrosoftAuthOptions } from "./microsoft/auth.js";
import { MicrosoftPairing, type MicrosoftPairingOptions } from "./microsoft/pairing.js";
import { GraphClient, type GraphClientOptions } from "./assistant/msGraph/graph.js";
import { OutlookSource } from "./assistant/msGraph/outlook.js";
import type { RevitZoneReader } from "./assistant/proposeZones.js";

export const VERSION = "0.2.1-beta.4";

export interface Core {
  /** Desktop control: the setting and the session (desktop/control.ts). */
  desktopControl: DesktopControl;
  port: number;
  /** The web shell's id and token, for the Shell's pairing link (start.ts prints them on the READY line). */
  webShell: { id: string; token: string };
  /** The server, for the LAN listener and the phone routes. */
  server: RunningServer;
  devices: DeviceStore;
  token: string;
  cliToken: string;
  /** Masks every secret the Core has read in event payloads (P2). */
  masker: SecretMasker;
  /** The agent router (P1). */
  router: RouterService;
  /** Auto model: pools, learning and stats. */
  autoModel: AutoModelService;
  /** MCP servers added in the app (Connections → MCP servers). */
  extensions: ExtensionStore;
  /** HTTP and script tools made in Builder. */
  userTools: UserToolStore;
  store: Store;
  /** The event bus every Core event goes through. */
  bus: EventBus;
  providers: ProviderRegistry;
  tools: ToolHost;
  runner: Runner;
  hub: Hub;
  /** Schedules, their runs and durable questions (T34): the one store ask_later and the RPCs share. */
  schedules: ScheduleStore;
  /** Port of the Hub listener (5.4). */
  hubPort: number;
  /** Fallback lists and stored project consents (4.5). */
  fallback: FallbackStore;
  /** The IT policy in force (docs/it-deployment.md). policy.update() applies a new one live. */
  policy: OrgPolicy;
  /** The feature switches (FT02): what is on, the user's changes and onChange for what must stop or start. */
  features: FeatureSwitches;
  /** Settings → Network: proxy and TLS (docs/architecture.md 10.4). */
  network: NetworkService;
  /** Teams webhook URLs and posts (notify.teams.*). */
  teams: TeamsNotifier;
  /** Reads the policy files again when they change (undefined for an in-memory Core or a policy given by a test). */
  policyWatcher?: PolicyWatcher;
  /** Tables on scanned pages (8.1). */
  scanTables: ScanTables;
  /** Team sync through a shared folder (v2). */
  team: TeamSync;
  /** Vision OCR of whole pages and title blocks with the page reader model (2.7, 8.1). */
  pageReader: PageReader;
  /** Agents published over A2A (9.8). */
  a2aPublish: { store: A2aPublishStore; host: A2aTaskHost };
  /** The web connector (Connections → Desktop remote): the listener, sign-ins and connections (roadmap F). */
  webConnector: WebConnectorService;
  /** Skill proposals of agents and the learning review (11). */
  skillProposals: SkillProposals;
  /** Skill versions and roll back (LM24). */
  skillVersions: SkillVersions;
  /** Scheduled checks: the 60 s timer and Run now (roadmap/j-scheduled-checks.md J.3.3); the store is `schedules`. */
  scheduleService: ScheduleService;
  /** The post-run learning review (7.6), off by default. */
  learning: LearningReview;
  /** Artifacts of the chats (roadmap/e-artifacts.md). */
  artifacts: ArtifactService;
  /** "Plan with a team" sessions and the plan driver (N03a). */
  planner: PlannerService;
  /** The BIM project assistant: signals, cards, the timed folder scan (roadmap AB, BA05–BA07). */
  assistant: AssistantService;
  /** Microsoft 365 sign-in (BA12), the Outlook source (BA13) and phone pairing with the account (BA45). */
  microsoft: { auth: MicrosoftAuth; pairing: MicrosoftPairing; outlook: OutlookSource };
  close(): Promise<void>;
}

export interface CoreOptions {
  db?: ":memory:";
  /** Tests: a folder for report and audit exports (memory-only tests keep nothing on disk otherwise). */
  exportsDir?: string;
  /** Tests: the home folder whose app configs "Connect" writes, and the folder of t3lab.mjs. */
  mcpHome?: string;
  mcpCliDir?: string;
  providers?: ProviderRegistry;
  secrets?: SecretSource;
  tools?: ToolHost;
  drawings?: DrawingIndex;
  knowledge?: KnowledgeWorker;
  /** External agents; tests pass their own. Otherwise read from agents.json (not with db ":memory:"). */
  agents?: AgentRegistry;
  maxSteps?: number;
  /** Environment of the built-in MCP catalogue (APPDATA, PATH, platform); tests pass a fake one. */
  catalog?: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; file?: string | null };
  /**
   * The external Revit and AutoCAD add-ins (6.7): tests move the port ranges (a fake add-in), the
   * token file and the installer's environment, fetch and runner.
   */
  hosts?: { appData?: string | undefined; ports?: Partial<Record<HostAddinId | HostAppId, { min: number; max: number }>>; tokenFile?: string | null; installer?: Partial<Omit<HostInstallerOptions, "scan" | "allowed">> };
  /** Phone routes (9.7): tests pass a fake tailscale runner and environment. */
  remote?: { exec?: Exec; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform };
  /** The web connector: tests move its port (0 = any free one) and pass a fake `fetch` for the self-test and for the address list. */
  webConnector?: { port?: number; fetch?: SelfTestFetch; rangesFetch?: RangesFetch };
  /** Tests: shows a web pairing code instead of the Shell (webShell/codePair.ts). */
  webPairShow?: (code: string) => boolean;
  /** "Find my projects" (project.discover): tests pass a fake home, environment and platform. */
  discover?: { home?: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform };
  /** Add the Hub tools to tools the test passed (they are always added to the built-in tools). */
  hubTools?: boolean;
  /** `t3lab hub` for external agents; null for none. Default: the CLI found by loadConfig. */
  hubRelay?: { command: string; args: string[] } | null;
  /** Hub limits (tests). */
  hub?: { maxDepth?: number; askTimeoutMs?: number };
  /** APS (v1): tests pass a fake base URL, a fake browser opener and their own secret sink. */
  aps?: Partial<Pick<ApsAuthOptions, "baseUrl" | "openUrl" | "secrets" | "fetch" | "timeoutMs">> & { viewerBase?: string };
  /** "Sign in with ChatGPT" (T50): tests pass a client id (undefined: off), a fake issuer and API, a fake browser opener and their own secret sink. */
  chatgpt?: Partial<Pick<ChatgptAuthOptions, "clientId" | "issuer" | "fetch" | "openUrl" | "secrets" | "timeoutMs">> & { apiBase?: string };
  /** Add the APS and clash tools to tools the test passed (they are always added to the built-in tools). */
  apsTools?: boolean;
  /** Package installs of the MCP catalogue: tests pass a stub uv / npm and a runtimes folder. */
  catalogRuntimes?: { dir?: string | null; uv?: string; npmCli?: string; catalogDir?: string | null; keys?: import("node:crypto").KeyObject[] };
  /** Add the artifacts tools to tools the test passed (they are always added to the built-in tools). */
  artifactTools?: boolean;
  /** Add the Builder tools to tools the test passed (they are always added to the built-in tools). */
  userTools?: boolean;
  /** Desktop control (tests): a fake helper, the platform and shorter times. The tools are always added to the built-in tools. */
  desktopControl?: Partial<Omit<DesktopControlOptions, "allowed" | "cancelRun">>;
  /** Project menu (tests): the platform, environment, program check and spawner, so no real program starts. */
  projectMenu?: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; found?: ProgramCheck; spawn?: Spawner; folderExists?: (path: string) => boolean; log?: (line: string) => void; file?: string | null };
  /** User skills folder (tests); default <data>/skills. */
  skillsDir?: string | null;
  /** The IT policy (tests). Otherwise read from cfg.policyFile, then <data>/policy.json; an in-memory Core reads no file. */
  policy?: ItPolicy | ItPolicyState;
  /** Team sync (tests): who this PC writes as "changed by". */
  teamAuthor?: { user: string; machine: string };
  /** Watching the policy files (tests: shorter times, or false for none). Default: on when the policy is read from files. */
  policyWatch?: { debounceMs?: number; pollMs?: number } | false;
  /** Settings → Network (tests): network.json (null: memory), the keychain, the Windows proxy reader, and whether to set the process-wide dispatcher. */
  network?: { file?: string | null; secrets?: SecretSink; readWindowsProxy?: () => Promise<string | undefined>; platform?: NodeJS.Platform; global?: boolean };
  /** Teams posts (tests): teams.json (null: memory), the fetch to use, the clock, and where URLs saved earlier are read. */
  teams?: { file?: string | null; fetch?: typeof fetch; now?: () => number; secrets?: SecretSource; sink?: SecretSink; log?: (line: string) => void };
  /** The assistant's timed scan of project folders (tests): off with `timer: false`; on by default except for an in-memory Core. */
  assistant?: { timer?: boolean; scanEveryMs?: number; firstScanAfterMs?: number };
  /** Microsoft 365 (tests): a fake authority and Graph, a fake browser opener, their own secret sink, the Graph retry wait and the pairing poll wait. */
  microsoft?: Partial<Pick<MicrosoftAuthOptions, "authority" | "openUrl" | "secrets" | "fetch" | "timeoutMs" | "now">> & { graphBase?: string; sleep?: GraphClientOptions["sleep"]; pairWaitMs?: MicrosoftPairingOptions["waitMs"] };
}

/** mcp.json and catalogue servers in the shape ACP's session/new takes. */
/** False for a server whose tool filter or trust setting only the Harness can keep (it must not be handed to an agent to start itself). */
export function directForAgents(m: McpServerConfig): boolean {
  return !m.trust && !m.includeTools?.length && !m.excludeTools?.length;
}

export function toAcpMcp(servers: McpServerConfig[]) {
  return servers.map((m) => ({ name: m.id, command: m.command, args: m.args ?? [], env: Object.entries(m.env ?? {}).map(([name, value]) => ({ name, value })) }));
}

/**
 * The version(s) of the Revit / AutoCAD add-in a tool id (or glob such as `revit__*`) belongs to, as
 * running now: every supported instance's version, sorted and joined (all Revit versions may run at
 * once). Undefined for other tools, and when no add-in of that app is running.
 */
export function addinVersionOf(tools: ToolHost, toolId: string): string | undefined {
  const sep = toolId.indexOf("__");
  if (sep <= 0) return undefined;
  const server = tools.get(toolId.slice(0, sep));
  if (!(server instanceof HostToolServer)) return undefined;
  const versions = [...new Set(server.running().filter((i) => i.supported).map((i) => i.version || "unknown"))].sort();
  return versions.length ? versions.join(", ") : undefined;
}

/** Wires the Core together. Tests pass ":memory:" and their own providers and tools. */
export async function startCore(cfg: CoreConfig, opts: CoreOptions = {}): Promise<Core> {
  // Every key the Shell passed (provider, server, A2A and tool keys, cloud credentials, the APS
  // token, the proxy password) leaves process.env before anything can start a child process;
  // the Core reads them from memory (security/secrets.ts). Children get only what they are given.
  const taken = processSecrets();
  // The IT policy first: it decides what the rest may start (docs/it-deployment.md).
  const policyFiles = opts.policy || opts.db || cfg.dataDir === ":memory:" ? undefined : { machine: cfg.policyFile ?? null, user: userPolicyPath(cfg.dataDir) };
  const policy = new OrgPolicy(opts.policy ?? (policyFiles ? loadItPolicy(policyFiles) : undefined));
  const db = openDatabase(opts.db ?? cfg.dataDir);
  const store = new Store(db);
  if (store.listProjects().length === 0) store.createProject("General", "");
  // Every secret the Core reads is masked in events (docs/review-opencode-harnessrouter.md P2).
  const masker = new SecretMasker();
  masker.add(cfg.token);
  masker.add(cfg.cliToken);
  const bus = new EventBus(store, masker);
  const artifacts = new ArtifactService(new ArtifactStore(db), bus);
  // Proxy and TLS (Settings → Network, or the policy's proxy) before anything can send a request.
  const memoryOnlyNet = !!opts.db || cfg.dataDir === ":memory:";
  const network = new NetworkService({
    file: opts.network?.file !== undefined ? opts.network.file : memoryOnlyNet ? null : networkFile(cfg.dataDir),
    bundleFile: memoryOnlyNet ? null : join(cfg.dataDir, "network", "ca-bundle.pem"),
    secrets: opts.network?.secrets ?? (memoryOnlyNet ? memorySink() : shellSecretSink(process.env, undefined, taken)),
    masker,
    policy: () => policy.proxy(),
    systemEnv: cfg.systemProxy ?? {},
    ...(opts.network?.readWindowsProxy ? { readWindowsProxy: opts.network.readWindowsProxy } : {}),
    ...(opts.network?.platform ? { platform: opts.network.platform } : {}),
    ...(opts.network?.global !== undefined ? { global: opts.network.global } : {}),
  });
  network.load();
  if (network.loadError) console.error(`[core] ${network.loadError}`);
  await network.apply();
  const secrets = masker.wrap(opts.secrets ?? taken);
  // A2A keys can be forgotten when the user clears or replaces a key (agents.setA2aKey).
  const a2aSource = opts.secrets ?? taken;
  const a2aSecrets = forgettable({ get: masker.wrap(a2aSource).get, forget: (n) => (a2aSource as { forget?: (n: string) => void }).forget?.(n) });
  const providers = opts.providers ?? ProviderRegistry.fromConfig(cfg, secrets);
  // Cloud accounts the policy does not allow are never added (cloudProviders).
  providers.setPolicy((a) => policy.account(a));
  // The display names the user gave accounts (provider.rename); memory only for an in-memory Core.
  if (!opts.db && cfg.dataDir !== ":memory:") {
    providers.labels.load(join(cfg.dataDir, "account-names.json"));
    if (providers.labels.loadError) console.error(`[core] ${providers.labels.loadError}`);
  }
  // RAM guard next to Revit (LM06): local models are not loaded when that would starve Revit. Settings persist; an in-memory Core keeps them in memory.
  providers.guard = new RamGuard(
    ollamaOps((id) => providers.account(id)?.baseUrl),
    () => providers.list().filter((a) => a.kind === "ollama" && isLocalWhere(a.where)).map((a) => a.id),
    opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "local-model", "ramguard.json"),
  );
  providers.guard.load();
  const cloudProviders = new CloudProviders(providers, masker.wrap(opts.secrets ?? taken),
    opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "cloud-providers.json"), process.env.T3_SHELL_SECRETS === "1");
  cloudProviders.load();
  // Custom model servers (4.5). Memory only for an in-memory Core, so tests leave no file.
  const servers = new CustomServers(providers, secrets, opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "accounts.json"));
  servers.load();
  if (servers.loadError) console.error(`[core] ${servers.loadError}`);
  // Inference queue settings (4.5): max concurrent requests per local account, in queue.json.
  if (!opts.db && cfg.dataDir !== ":memory:") providers.queue.load(join(cfg.dataDir, "queue.json"));

  const knowledge = opts.knowledge ?? new KnowledgeWorker({ projectDir: cfg.knowledgeDir, uv: cfg.uvPath, runtimesDir: join(cfg.dataDir, "runtimes") });
  // The built-in local model (LM15): the worker's Python serves the installed model packs on 127.0.0.1.
  // Its account is there while the worker has the "llm" part; it starts on the first request.
  const builtin = new BuiltinRuntime({
    modelsDir: join(opts.db ? tmpdir() : cfg.dataDir, opts.db ? `t3-packs-${process.pid}` : join("local-model", "packs")),
    // Tests pass a stand-in worker without it.
    command: () => (typeof knowledge.moduleCommand === "function" ? knowledge.moduleCommand("t3lab_knowledge.llm_server", "llm") : undefined),
  });
  // Feature switches, made further down. Off by the user's (or a role's) switch: what the IT policy turns off
  // keeps the behaviour each part already has for it.
  let featureSwitches: FeatureSwitches | undefined;
  const switchedOff = (id: FeatureId) => !!featureSwitches && !featureSwitches.on(id) && (featureById(id).policy?.(policy.policy) ?? true);
  // What a role or the team's Owner turned off (FT12) stops where the IT policy stops it; the roles are made further down.
  let teamRoles: TeamRoles | undefined;
  const roleOff = (id: FeatureId) => !!teamRoles?.featureOff(id);
  const syncBuiltin = () => {
    const has = !!providers.account(BUILTIN_ACCOUNT_ID) || providers.blocked.has(BUILTIN_ACCOUNT_ID);
    const wanted = builtin.installed() && !switchedOff("localModel");
    if (wanted && !has) providers.add(builtinAccount(), new BuiltinAdapter(builtin));
    else if (!wanted && has) {
      providers.remove(BUILTIN_ACCOUNT_ID);
      void builtin.stop();
    }
  };
  syncBuiltin();
  knowledge.onChange = syncBuiltin;
  let teamSyncRef: { folder(): string } | undefined;
  // Model packs and the person's local model settings (LM03, LM05, LM17) in <data>/local-model.
  let localModelRef: LocalModelService | undefined;
  const modelPacks = new PackManager({
    dir: join(opts.db ? tmpdir() : cfg.dataDir, opts.db ? `t3-packs-${process.pid}` : join("local-model", "packs")),
    isMetered: () => localModelRef?.metered() ?? false,
    maxBytesPerSec: () => (localModelRef?.get().maxKBps ?? 0) * 1024,
  });
  const localModel = new LocalModelService({
    dir: opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "local-model"),
    packs: modelPacks,
    builtin,
    account: (id) => providers.account(id),
    policy: () => policy.policy,
    manifestUrl: cfg.modelPacksUrl,
    teamFolder: () => teamSyncRef?.folder() || undefined,
    switchedOff: () => switchedOff("localModel"),
  });
  localModelRef = localModel;
  localModel.load();
  // LM19: one model per function (router, embed, rerank, helper, ocr, vision, main, speech), loaded in RAM order next to Revit.
  const slots = new SlotManager({
    file: opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "local-model", "model-slots.json"),
    account: (id) => providers.account(id),
    listModels: async (id) => (await providers.get(id)?.listModels().catch(() => undefined))?.map((m) => m.id),
    ops: ollamaOps((id) => providers.account(id)?.baseUrl),
    ram: () => providers.guard?.state() ?? { settings: { ...DEFAULT_RAM_GUARD, enabled: false }, snapshot: null },
    load: async (t, minutes) => {
      const a = providers.account(t.accountId);
      if (a && (a.kind === "ollama" || a.id === "builtin") && isLocalWhere(a.where)) await localModel.warm(t.accountId, t.model, false, minutes);
    },
  });
  slots.load();
  // LM05: after each local request, keep the model loaded for the set time (longer while a chat uses it).
  providers.onLocalDone = (accountId, model, priority) => void localModel.keepLoaded(accountId, model, priority !== "background");
  const drawings = opts.drawings ?? new DrawingIndex({ ocr: knowledge, ...(opts.db ? {} : { ocrDir: join(cfg.dataDir, "ocr"), textDir: join(cfg.dataDir, "pdf-text") }) });
  // The built-in local embedding model (multilingual-e5-small) is run by the same Python worker; its files go to <data>/models.
  const localModels = new LocalModels({ dir: join(opts.db ? tmpdir() : cfg.dataDir, opts.db ? `t3-models-${process.pid}` : "models"), worker: knowledge });
  // DXF, IFC and PDF tables (v1 formats): read by the worker's "formats" extra, cached by file hash in <data>/formats.
  const formats = new Formats({ worker: knowledge, ...(opts.db ? {} : { cacheDir: join(cfg.dataDir, "formats") }) });
  // The built-in reranker (LM20): an installed rerank pack, run by the same worker.
  const builtinRerank = new BuiltinReranker({ worker: knowledge, packs: () => localModel.installedPacks("rerank") });
  // Knowledge pack glossaries (BK07) join the search glossary; the pack registry is made further down.
  const packGlossaryRef: { current?: () => string[] } = {};
  const kb = new KnowledgeService(db, store, drawings, { providers, localModels, formats, builtinRerank, packGlossaries: () => packGlossaryRef.current?.() ?? [], ...(opts.db ? {} : { glossaryFile: join(cfg.dataDir, "knowledge-glossary.json") }) });
  // Tables on scanned pages (8.1): drafts from each OCR'd page, the table reader model, review. JSON by file hash in <data>/scan-tables.
  const scanTables = new ScanTables({
    drawings, worker: knowledge, providers, ...(opts.db ? {} : { dir: join(cfg.dataDir, "scan-tables") }),
    basesWithPath: (projectId, path) => kb.basesWithPath(projectId, path),
    onChanged: (projectId, path) => void kb.refreshPath(projectId, path),
  });
  drawings.onOcrPage = (open, r) => scanTables.ingest(open, r);
  kb.scanTables = scanTables;
  // Vision OCR of pages and title blocks (2.7 step 3): the page reader model, its consent and the cache in <data>/vision-ocr.
  const pageReader = new PageReader({
    drawings, worker: knowledge, providers, ...(opts.db ? {} : { dir: join(cfg.dataDir, "vision-ocr") }),
    // The vision slot's local model is offered as the page reader (LM21).
    visionSlot: async () => (await slots.resolve("vision"))?.target,
    guards: () => guards.get(),
    prices: () => prices.get(),
    onChanged: (projectId, path) => void kb.refreshPath(projectId, path),
  });
  // The vector map and query probe (8.4), cached by the vector set's hash in <data>/vecmap.
  const vectorMaps = new VectorMaps({ db, kb, worker: knowledge, cacheDir: join(opts.db ? tmpdir() : cfg.dataDir, opts.db ? `t3-vecmap-${process.pid}` : "vecmap") });
  let tools = opts.tools;
  // The same mcp.json servers are offered to external agents, which start their own copies.
  let mcpForAgents: McpServerConfig[] = [];
  // The external Revit and AutoCAD add-ins answer on 127.0.0.1 (6.7); one client each.
  const hostClient = (id: HostAddinId) =>
    new HostClient(id, {
      ...(opts.hosts?.ports?.[id] ? { ports: opts.hosts.ports[id]! } : {}),
      ...(opts.hosts?.tokenFile !== undefined ? { tokenFile: opts.hosts.tokenFile } : {}),
      client: { name: "T3Lab Harness", version: VERSION, session: String(process.pid) },
    });
  const hostClients: Record<HostAddinId, HostClient> = { revit: hostClient("revit"), autocad: hostClient("autocad") };
  /** The add-in tool servers this app made (none when the caller gave the tools). */
  const hostServers: Partial<Record<HostAddinId, HostToolServer>> = {};
  const hostAppServerMap: Partial<Record<HostAppId, HostToolServer>> = {};
  const mcpConfig: { path: string; error?: string } = { path: cfg.mcpConfigPath };
  const builtTools = !tools;
  /** mcp.json and extensions.json were read (not while the policy turns extensions off). */
  let extensionsLoaded = false;
  tools ??= new ToolHost();
  // The Hub tools for the native agent (5.4); external agents get them over MCP.
  let hub: Hub | undefined;
  let runnerRef: Runner | undefined;
  if ((builtTools || opts.hubTools) && !tools.has("hub")) tools.add(new HubToolServer(() => hub, () => runnerRef));
  // Desktop control (roadmap/ad-desktop-control.md): off until the user turns it on; the helper is the Shell's exe, as for the script sandbox.
  const desktopControl = new DesktopControl({
    file: opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "desktop-control.json"),
    helper: process.env.T3_SANDBOX_HELPER || undefined,
    ...opts.desktopControl,
    allowed: () => policy.desktopControl() && !roleOff("desktopControl"),
    cancelRun: (runId) => void runnerRef?.cancel(runId),
  });
  desktopControl.load();
  bus.subscribeAll((e) => desktopControl.onEvent(e));
  if (builtTools || opts.desktopControl) tools.add(new DesktopControlServer(desktopControl));
  // Artifacts (roadmap/e-artifacts.md 3.1): the author of a version is the actor of the call's tool.call event.
  // Taken from the agents while Artifacts is switched off (applySwitches); saved artifacts stay.
  const artifactsServer = (builtTools || opts.artifactTools) && !tools.has("artifacts")
    ? new ArtifactsServer(artifacts, (ctx) => (ctx.runId && ctx.callEventId ? store.runEvents(ctx.runId).find((e) => e.id === ctx.callEventId)?.from : undefined))
    : undefined;
  if (artifactsServer) tools.add(artifactsServer);
  // Built-in catalogue (6.2): the user's Connect choices live in mcp-catalog.json, next to mcp.json.
  const catalog = new McpCatalog({
    tools,
    allowed: (id) => policy.catalogEntry(id),
    file: opts.catalog?.file !== undefined ? opts.catalog.file : opts.db ? null : join(cfg.dataDir, "mcp-catalog.json"),
    ...(opts.catalog?.env ? { env: opts.catalog.env } : {}),
    ...(opts.catalog?.platform ? { platform: opts.catalog.platform } : {}),
    mcpJsonIds: () => mcpForAgents.map((m) => m.id),
    // Sign-ins of remote entries: the Shell's keychain, as for URL extensions.
    secrets: opts.db || cfg.dataDir === ":memory:" ? memorySink() : shellSecretSink(process.env, undefined, taken),
    // Package entries (uvx / npx) install into <data>/runtimes/mcp on the user's click; signed
    // catalogue files are read from <data>/catalogs, office keys from <data>/catalog-keys.json.
    runtimesDir: opts.catalogRuntimes?.dir !== undefined ? opts.catalogRuntimes.dir : opts.db ? null : join(cfg.dataDir, "runtimes"),
    catalogDir: opts.catalogRuntimes?.catalogDir !== undefined ? opts.catalogRuntimes.catalogDir : opts.db ? null : join(cfg.dataDir, "catalogs"),
    keysFile: opts.db ? null : join(cfg.dataDir, "catalog-keys.json"),
    ...(opts.catalogRuntimes?.keys ? { keys: opts.catalogRuntimes.keys } : {}),
    ...(opts.catalogRuntimes?.uv ?? cfg.uvPath ? { uv: opts.catalogRuntimes?.uv ?? cfg.uvPath! } : {}),
    ...(opts.catalogRuntimes?.npmCli ? { npmCli: opts.catalogRuntimes.npmCli } : {}),
    projectFolder: (projectId) => store.getProject(projectId)?.rootFolder || null,
  });
  catalog.load();
  if (catalog.loadError) console.error(`[core] ${catalog.loadError}`);
  // APS / ACC (v1): Client ID in aps.json; the refresh token through the Shell's keychain or in memory.
  const memoryOnly = !!opts.db || cfg.dataDir === ":memory:";
  const apsAuth = new ApsAuth({
    file: memoryOnly ? null : join(cfg.dataDir, "aps.json"),
    managedClientId: () => policy.apsClientId(),
    ...(cfg.signInApps?.apsClientId ? { builtInClientId: cfg.signInApps.apsClientId } : {}),
    secrets: opts.aps?.secrets ?? shellSecretSink(process.env, undefined, taken),
    ...(opts.aps?.baseUrl ?? cfg.apsBaseUrl ? { baseUrl: (opts.aps?.baseUrl ?? cfg.apsBaseUrl)! } : {}),
    ...(opts.aps?.openUrl ? { openUrl: opts.aps.openUrl } : {}),
    ...(opts.aps?.fetch ? { fetch: opts.aps.fetch } : {}),
    ...(opts.aps?.timeoutMs ? { timeoutMs: opts.aps.timeoutMs } : {}),
  });
  policy.onChange(() => apsAuth.policyChanged());
  const apsData = new ApsData(apsAuth);
  // "Sign in with ChatGPT" (T50): off until a client id is configured (QX4). The plan account is in
  // the provider list only while it is configured, not killed, allowed by the policy and signed in.
  const planAccount = { id: CHATGPT_PLAN_ACCOUNT_ID, kind: CHATGPT_PLAN_KIND, label: "Your ChatGPT plan", credential: process.env.T3_SHELL_SECRETS === "1" ? "keychain" : "session", baseUrl: opts.chatgpt?.apiBase ?? CHATGPT_API_BASE, where: "cloud" } satisfies ProviderAccount;
  const syncPlanAccount = () => {
    if (chatgptAuth.usable) {
      if (!providers.get(planAccount.id)) providers.add(planAccount, planAdapter);
    } else providers.remove(planAccount.id);
  };
  const chatgptAuth = new ChatgptAuth({
    clientId: opts.chatgpt && "clientId" in opts.chatgpt ? opts.chatgpt.clientId : cfg.chatgptClientId,
    file: memoryOnly ? null : join(cfg.dataDir, "chatgpt-plan.json"),
    secrets: opts.chatgpt?.secrets ?? shellSecretSink(process.env, undefined, taken),
    killed: () => catalog.killSwitched(CHATGPT_PLAN_KILL_ID),
    policyAllows: () => policy.account(planAccount),
    onChange: () => syncPlanAccount(),
    ...(opts.chatgpt?.issuer ? { issuer: opts.chatgpt.issuer } : {}),
    ...(opts.chatgpt?.fetch ? { fetch: opts.chatgpt.fetch } : {}),
    ...(opts.chatgpt?.openUrl ? { openUrl: opts.chatgpt.openUrl } : {}),
    ...(opts.chatgpt?.timeoutMs ? { timeoutMs: opts.chatgpt.timeoutMs } : {}),
  });
  const planAdapter = new ChatgptPlanAdapter({ tokens: chatgptAuth, baseUrl: planAccount.baseUrl, ...(opts.chatgpt?.fetch ? { fetchImpl: opts.chatgpt.fetch } : {}) });
  syncPlanAccount();
  // A signed catalogue file read again may turn the plan off (or on again): the kill switch, 4.3 B rule 4.
  catalog.onReload = () => syncPlanAccount();
  policy.onChange(() => syncPlanAccount());
  const issues = new IssueStore(memoryOnly ? null : join(cfg.dataDir, "issues"));
  const clashes = new ClashService({ dir: memoryOnly ? null : join(cfg.dataDir, "clashes"), issues });
  if ((builtTools || opts.apsTools) && !tools.has("aps")) {
    const projectOfConv = (conversationId: string) => store.getConversation(conversationId)?.projectId ?? null;
    tools.add(new ApsToolServer(apsAuth, apsData));
    tools.add(new ClashToolServer(clashes, projectOfConv));
    tools.add(new IssuesToolServer(issues, projectOfConv));
  }
  // Extensions (MCP servers for Revit, AutoCAD and others added in the app): extensions.json; memory only in tests.
  const extensions = new ExtensionStore({
    tools,
    file: memoryOnly ? null : join(cfg.dataDir, "extensions.json"),
    reservedIds: () => [...mcpForAgents.map((m) => m.id), ...catalog.list().map((c) => c.id)],
    onSecret: (v) => masker.add(v),
    // Sign-ins of URL servers (OAuth, e.g. Revizto): the Shell's keychain as T3_MCP_OAUTH_<ID>, else memory.
    secrets: memoryOnly ? memorySink() : shellSecretSink(process.env, undefined, taken),
  });
  // Builder tools (HTTP and script): user-tools.json; keys from the keychain (via the Shell) or memory, never the file.
  const userTools = new UserToolStore({
    file: memoryOnly ? null : join(cfg.dataDir, "user-tools.json"),
    secrets,
    onSecret: (v) => masker.add(v),
    mask: (v) => masker.maskDeep(v),
    // A tool may not call the Core's own listeners (API, Hub, LAN), known once they listen.
    blockedPorts: () => [corePort, hubListener?.port ?? 0, server?.lan()?.port ?? 0].filter((p) => p > 0),
    uv: cfg.uvPath,
    runtimesDir: memoryOnly ? undefined : join(cfg.dataDir, "runtimes"),
    // Windows: the Shell's exe runs each script in a Job Object (docs/architecture.md 9.4).
    isolation: { helper: process.env.T3_SANDBOX_HELPER || undefined },
  });
  userTools.load();
  if (userTools.loadError) console.error(`[core] Builder tools: ${userTools.loadError}`);
  // IT policy: "userTools": "off" offers no Builder tools to agents.
  if ((builtTools || opts.userTools) && policy.userTools()) userTools.attach(tools);
  if (builtTools) {
    tools.add(new FilesServer());
    tools.add(new PdfServer());
    tools.add(new ExcelServer());
    tools.add(new DrawingsServer(drawings, { reader: pageReader, projectOf: (root) => store.listProjects().find((p) => p.rootFolder === root)?.id }));
    tools.add(new KnowledgeServer(kb, store));
    tools.add(new DxfServer(formats));
    tools.add(new IfcServer(formats));
    // IDS (BK14): read .ids files and check IFC files with them in the knowledge worker; failures become issues.
    tools.add(new IdsServer({
      formats, issues,
      projectOf: (conversationId) => store.getConversation(conversationId)?.projectId ?? null,
      // The pack registry is made further down; this runs only at call time.
      rulePack: (id, projectRoot) => packService.registry.resolve(id, { projectRoot })?.pack,
    }));
    tools.add(new TablesServer(formats, scanTables, (root) => store.listProjects().find((p) => p.rootFolder === root)?.id));
    // The tools of the running Revit / AutoCAD add-ins; the last list is kept for when they are closed.
    for (const id of HOST_ADDIN_IDS) {
      const server = new HostToolServer(hostClients[id], { cacheFile: memoryOnly ? null : join(cfg.dataDir, "hosts", `${id}-tools.json`), pollMs: memoryOnly ? 0 : 15_000 });
      hostServers[id] = server;
      tools.add(server);
    }
    // SketchUp, Tekla and Archicad start from their installed t3lab-host.json (built-in copy when none): the same adapter as the add-ins above.
    // Archicad has no wire: its bridge.py is started over MCP, and only when it is installed.
    const appData = opts.hosts?.appData !== undefined ? opts.hosts.appData : process.env.APPDATA;
    Object.assign(hostAppServerMap, hostAppServers({
      appData,
      warn: (m) => console.error(`[core] ${m}`),
      wire: Object.fromEntries(HOST_APP_IDS.map((id) => [id, {
        ...(opts.hosts?.ports?.[id] ? { ports: opts.hosts.ports[id]! } : {}),
        ...(opts.hosts?.tokenFile !== undefined ? { tokenFile: opts.hosts.tokenFile } : {}),
        client: { name: "T3Lab Harness", version: VERSION, session: String(process.pid) },
      }])),
      ...(appData && (!memoryOnly || opts.hosts?.appData !== undefined) ? { mcp: (env) => bridgeFactory(loadHostDescriptor("archicad", appData).descriptor, { appData, version: VERSION })(env) } : {}),
      server: (id) => ({ cacheFile: memoryOnly ? null : join(cfg.dataDir, "hosts", `${id}-tools.json`), pollMs: memoryOnly ? 0 : 15_000 }),
    }));
    for (const server of Object.values(hostAppServerMap)) tools.add(server);
    // extensions "off" (IT policy): no servers from mcp.json and none added in the app.
    const mcp = policy.extensions() ? loadMcpConfig(cfg.mcpConfigPath) : { servers: [], error: `mcp.json: ${POLICY_OFF_MESSAGE}` };
    mcpForAgents = mcp.servers;
    if (mcp.error) {
      mcpConfig.error = mcp.error;
      console.error(`[core] MCP config not loaded: ${mcp.error}`);
    }
    for (const s of mcp.servers) tools.add(new McpStdioServer(s));
    catalog.addSaved();
    if (policy.extensions()) {
      extensions.load();
      extensionsLoaded = true;
    }
    if (extensions.loadError) console.error(`[core] Extensions not loaded: ${extensions.loadError}`);
    await tools.startAll();
  }

  // Tool permissions (9.3): rules and modes in permissions.json, the IT policy hook in policy.json (memory only in tests).
  // maxMode comes from the IT policy (machine file, else <data>/policy.json; a broken file counts as Read-only).
  const permissions = new PermissionEngine({
    ...(opts.db ? {} : { file: join(cfg.dataDir, "permissions.json") }), policy: policy.permissionPolicy(),
    // Approval-card rules for Revit / AutoCAD add-in tools count only while the same add-in version runs (question 24).
    addinVersion: (toolId) => addinVersionOf(tools, toolId),
  });
  // Checks after each change set (5.8): data/checks/<projectId>.json; memory only in tests.
  const checks = new ChecksStore(opts.db ? null : join(cfg.dataDir, "checks"));
  // Rule packs for checks of kind rule_pack (BK03): data/rules/<pack>.json; memory only in tests.
  // Knowledge packs (BK04): built-in, the Team sync folder's packs/ and the project's .t3lab/packs/; data/rules stays as the fallback.
  // Company packs, per-project on/off and pack updates (BK18, BK20) sit on the same registry; the Team sync folder is read through teamRef (made below).
  const packService = new PackService({
    dataDir: memoryOnly ? null : cfg.dataDir,
    builtin: fileURLToPath(new URL("./knowledge/packs", import.meta.url)),
    team: {
      folder: () => teamRef.current?.folder() ?? "",
      role: () => teamRef.current?.role() ?? "follow",
      enabled: () => teamRef.current?.settings.enabled ?? false,
      get me() {
        return teamRef.current!.me;
      },
    },
    policy: () => policy.policy,
    projectRoot: (id) => store.getProject(id)?.rootFolder ?? null,
    projectIdOf: (root) => {
      const n = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
      return store.listProjects().find((p) => p.rootFolder && n(p.rootFolder) === n(root))?.id;
    },
    fallback: new RulePackStore(opts.db ? null : join(cfg.dataDir, "rules")),
    switchedOff: () => switchedOff("knowledgePacks"),
  });
  const packRegistry = packService.registry;
  // Model health history (BK08): data/health/<projectId>/<model>.jsonl; memory only in tests.
  const health = new HealthStore(memoryOnly ? null : join(cfg.dataDir, "health"));
  packGlossaryRef.current = () => packRegistry.list().flatMap((p) => p.glossary.map((g) => join(p.dir, g)));
  checks.packs = packRegistry;
  // Rule tools (BK05): rules.list / explain / run read; rules.file_issues files the failures (BK09). Runs go to the audit log (BK13).
  if ((builtTools || opts.apsTools) && !tools.has("rules")) {
    tools.add(new RulesToolServer({
      packs: packRegistry,
      issues,
      projectOf: (conversationId) => store.getConversation(conversationId)?.projectId ?? null,
      revit: () => (name, args) => hostClients.revit.callTool(name, args, { agent: "Rules" }),
      overridesFor: (projectId, pack) => {
        // The project's overrides apply to an agent's run even when the check is off after change sets (discipline profiles, BK07).
        const list = checks.get(projectId).checks.filter((x) => x.kind === "rule_pack" && x.pack === pack);
        const c = list.find((x) => x.enabled) ?? list[0];
        return c?.kind === "rule_pack" ? c.overrides : undefined;
      },
      audit: (conversationId, runId, payload) =>
        void bus.publish({ conversationId, ...(runId ? { runId } : {}), from: { kind: "system", id: "rules", label: "Rules" }, type: "rules.run", payload }),
      // The add-in's tools are read at run time: a rule whose tool the add-in lacks (model_health_stats before BK06) is "not checked".
      revitTools: async () => {
        const i = await hostClients.revit.pick();
        return (await hostClients.revit.listTools(i.port)).map((t) => t.name);
      },
      revitDocument: async () => (await hostClients.revit.pick()).activeDocument ?? undefined,
      health,
    }));
  }
  const cli: { enabled: boolean; discoveryFile?: string } = { enabled: false };
  // CLI access turned on from the app ("Connect" in Connections) stays on after a restart.
  const cliOnFile = opts.db || cfg.dataDir === ":memory:" ? undefined : join(cfg.dataDir, "cli-access.on");
  if (cliOnFile && existsSync(cliOnFile)) cfg.cliAccess = true;
  // Other apps start the CLI that ships with this app, with this Core's node, and find this Core by its data folder.
  const mcpClients = new McpClients({
    home: homedir(), env: process.env, platform: process.platform,
    entry: (client) => {
      const cliDir = opts.mcpCliDir ?? cfg.cliDir;
      if (!cliDir || !existsSync(join(cliDir, "t3lab.mjs"))) return undefined;
      return { command: process.execPath, args: [join(cliDir, "t3lab.mjs"), "mcp"], env: { T3_MCP_CLIENT: client, ...(cfg.dataDir !== ":memory:" ? { T3_DATA_DIR: cfg.dataDir } : {}) } };
    },
    // Tests: every app counts as installed in the fake home folder (detection is tested in mcpClients.test.ts).
    ...(opts.mcpHome ? { home: opts.mcpHome, env: {}, platform: "linux" as const, installed: () => true } : {}),
  });
  const improve = new ImproveService(providers, store, opts.db ? {} : { dataDir: cfg.dataDir });
  // External agents: pre-filled known entries and agents.json, one generic ACP client, no code per vendor (5.5).
  const agents = opts.agents ?? new AgentRegistry();
  // externalAgents (IT policy): agents it does not allow are listed as managed and never run.
  agents.setPolicy((id) => policy.agent(id));
  agents.setSwitch(() => switchedOff("externalAgents"));
  // The user's model prices (cost per run, cost budget, router): prices.json; memory only in tests.
  const prices = new PriceStore(opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "prices.json"));
  prices.load();
  if (prices.loadError) console.error(`[core] Prices not loaded: ${prices.loadError}`);
  // Agent router (P1): routing.json; memory only in tests.
  const router = new RouterService({ providers, agents, nativeProfile: improve.nativeSettings, prices: prices.get, file: opts.db || cfg.dataDir === ":memory:" ? null : routingFile(cfg.dataDir) });
  router.load();
  const agentsConfig: { path: string; error?: string } = { path: cfg.agentsConfigPath };
  const loadedAgents: ReturnType<typeof loadAgentsConfig> = opts.agents || opts.db ? { agents: [] } : loadAgentsConfig(cfg.agentsConfigPath);
  if (loadedAgents.error) {
    agentsConfig.error = loadedAgents.error;
    console.error(`[core] agents.json not loaded: ${loadedAgents.error}`);
  }
  let corePort = 0; // known once the server listens
  // What an agent gets on purpose (the `extra` of security/childEnv.ts). The rest of its environment is
  // process.env, which holds no keys after start (processSecrets above), so no provider key reaches it.
  const agentEnv = (): Record<string, string> =>
    // Agents reach the harness tools through the t3lab CLI with the CLI token: it can call tools, never approve them.
    // cliAccess "off" (IT policy): agents get neither the token nor the CLI.
    policy.cli()
      ? {
          T3_CORE_PORT: String(corePort),
          T3_CORE_TOKEN: cfg.cliToken,
          ...(cfg.cliDir ? { PATH: `${cfg.cliDir}${delimiter}${process.env.PATH ?? process.env.Path ?? ""}` } : {}),
        }
      : {};
  // extensions "off" may come later (a policy change): mcp.json and Extensions servers are then not handed on either.
  // A server with a tool filter or marked untrusted is not handed on: the agent would start it itself and see every tool,
  // with no ask from the Harness. The agent still reaches its offered tools through the t3lab CLI, where both are kept.
  const agentMcp = () => toAcpMcp([...(policy.extensions() ? mcpForAgents : []), ...catalog.agentServers(), ...(policy.extensions() ? extensions.agentServers() : [])].filter(directForAgents));
  const agentGuide = () => (cfg.cliDir && policy.cli() ? `T3Lab Harness tools for this project are available through the t3lab command in your shell.\n\n${AGENT_CLI_GUIDE}` : undefined);
  // The per-agent switches; also "Can be delegated to" (5.4). Memory only in tests.
  const state = opts.db ? new AgentStateStore() : new AgentStateStore(join(cfg.dataDir, "agents-state.json"));
  if (!opts.agents && !opts.db) {
    const shared = { clientVersion: VERSION, state, env: agentEnv, mcpServers: agentMcp, guide: agentGuide, ...(cfg.acpRecordDir ? { recordDir: cfg.acpRecordDir } : {}) };
    const fromFile = new Set(loadedAgents.agents.map((a) => a.id));
    for (const k of KNOWN_AGENTS) if (!fromFile.has(k.config.id)) agents.add(new AcpAgent(k.config, { ...shared, meta: k.meta }));
    for (const a of loadedAgents.agents) {
      const known = KNOWN_AGENTS.find((k) => k.config.id === a.id);
      agents.add(new AcpAgent(a, { ...shared, meta: known ? { ...known.meta, source: "config" } : { source: "config" } }));
    }
    // Limited process (JSON) agents (5.5): from agents.json ("type": "process") and those added in the app.
    for (const a of loadedAgents.processAgents ?? []) agents.add(new ProcessJsonAgent(a, { state, env: agentEnv }));
  }
  const processAgents = new ProcessAgentStore(opts.db || cfg.dataDir === ":memory:" ? undefined : join(cfg.dataDir, "process-agents.json"));
  if (processAgents.loadError) console.error(`[core] ${processAgents.loadError}`);
  for (const a of processAgents.all()) if (!agents.get(a.id)) agents.add(new ProcessJsonAgent(a, { state, env: agentEnv, editable: true }));
  const processAgentOpts = { state, env: agentEnv };
  // Remote A2A agents (5.2): a2a-agents.json; keys from the keychain (through the Shell) or typed for this run. Nothing is fetched at start.
  const a2aStore = new A2aAgentStore(opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "a2a-agents.json"));
  if (a2aStore.loadError) console.error(`[core] ${a2aStore.loadError}`);
  const a2aOpts = { store: a2aStore, state, secrets: a2aSecrets, sessionKeys: new Map<string, string>() };
  for (const a of a2aStore.all()) if (!agents.get(a.id)) agents.add(new A2aAgent(a, a2aOpts));

  // Run guard settings (5.6), in guards.json; memory only in tests.
  const guards = new GuardStore(opts.db ? undefined : join(cfg.dataDir, "guards.json"));
  // Change sets (5.8): overlays and snapshots in data/changesets; memory only in tests.
  const changes = new ChangeSets({
    dir: opts.db ? null : join(cfg.dataDir, "changesets"),
    bus,
    rootFor: (conversationId) => {
      const conv = store.getConversation(conversationId);
      return conv?.projectId ? (store.getProject(conv.projectId)?.rootFolder ?? null) : null;
    },
    revit: hostClients.revit,
    autocad: hostClients.autocad,
    // Previews made over MCP (SketchUp, Archicad, Tekla bridges; Archicad's adapter) are applied over the same connection.
    mcp: (serverId) => {
      const s = toolHost.get(serverId);
      return s instanceof McpStdioServer || (s instanceof HostToolServer && s.review.via === "mcp") ? s : undefined;
    },
    // Previews made over a host's wire go back through its tool server's review channel (one path, HA04).
    hosts: (target) => {
      const s = toolHost.get(target);
      return s instanceof HostToolServer && s.review.via === "wire" ? s.review : undefined;
    },
    checks,
    issues,
    projectFor: (conversationId) => store.getConversation(conversationId)?.projectId ?? null,
    projectConversations: (conversationId) => {
      const projectId = store.getConversation(conversationId)?.projectId;
      return projectId ? store.listConversations(projectId).map((c) => c.id) : [conversationId];
    },
    conversationTitle: (conversationId) => store.getConversation(conversationId)?.title,
  });
  // Batch runs over closed Revit files (6.7): reports in data/batches; memory only in tests.
  const batches = new BatchService({ dir: opts.db ? null : join(cfg.dataDir, "batches") });
  // Issue reports (CSV / PDF / BCF) in data/reports; memory only in tests.
  const reports = new ReportService({ dir: opts.exportsDir ?? (opts.db ? null : join(cfg.dataDir, "reports")), changes, batches, issues });
  // Memories and context (7): memories in SQLite, settings in context.json; memory only in tests.
  const memories = new MemoryStore(db);
  const contextSettings = new ContextSettingsStore(opts.db ? undefined : join(cfg.dataDir, "context.json"));
  const toolHost = tools;
  // UI language and the agent's answer language (12.2), in ui.json; memory only in tests.
  const uiSettings = new UiSettingsStore(opts.db ? undefined : join(cfg.dataDir, "ui.json"), () => store.listConversations().length > 0);
  // Teams posts (T23): webhook URLs in the keychain (the Shell hands them back as T3_TEAMS_HOOK_*), project ids in teams.json.
  const teams = new TeamsNotifier({
    file: opts.teams?.file !== undefined ? opts.teams.file : memoryOnly ? null : join(cfg.dataDir, "teams.json"),
    secrets: masker.wrap(opts.teams?.secrets ?? opts.secrets ?? taken),
    onSecret: (v) => masker.add(v),
    allowed: () => policy.teamsPosts(),
    persistence: process.env.T3_SHELL_SECRETS === "1" ? "keychain" : "memory",
    // Outgoing-webhook keys (TM06): the Core saves them through the Shell (T3_TEAMS_OUT_*), the UI never does.
    sink: opts.teams?.sink ?? (memoryOnly ? memorySink() : shellSecretSink(process.env, undefined, taken)),
    inboundAllowed: () => policy.teamsInbound(),
    ...(opts.teams?.fetch ? { fetch: opts.teams.fetch } : {}),
    ...(opts.teams?.now ? { now: opts.teams.now } : {}),
    ...(opts.teams?.log ? { log: opts.teams.log } : {}),
  });
  if (teams.loadError) console.error(`[core] ${teams.loadError}`);
  // Project menu: open the folder in a program, and project scripts in project-scripts.json; memory only in tests.
  const projectScripts = new ProjectScriptStore(opts.projectMenu?.file !== undefined ? (opts.projectMenu.file ?? undefined) : opts.db ? undefined : join(cfg.dataDir, "project-scripts.json"));
  const projectMenu = {
    scripts: projectScripts,
    menu: new ProjectMenu({
      project: (id) => store.getProject(id), scripts: projectScripts,
      ...(opts.projectMenu?.platform ? { platform: opts.projectMenu.platform } : {}), ...(opts.projectMenu?.env ? { env: opts.projectMenu.env } : {}),
      ...(opts.projectMenu?.found ? { found: opts.projectMenu.found } : {}), ...(opts.projectMenu?.spawn ? { spawn: opts.projectMenu.spawn } : {}),
      ...(opts.projectMenu?.folderExists ? { folderExists: opts.projectMenu.folderExists } : {}), ...(opts.projectMenu?.log ? { log: opts.projectMenu.log } : {}),
    }),
  };
  // The project file (F03): <project folder>/.t3lab/project.json, watched; it overlays the user's checks and is shown in the project menu.
  const projectFile = new ProjectFileLoader({
    folderOf: (id) => store.getProject(id)?.rootFolder ?? null,
    userChecks: (id) => { const g = checks.get(id); return { checks: g.checks, defaults: g.defaults }; },
    user: () => { const u = uiSettings.get(); return { discipline: u.defaultDiscipline, agentPreset: u.defaultAgentPreset }; },
    log: (l) => console.error(l),
  });
  checks.overlay = (id, base) => projectFile.checks(id, base);
  // Naming and CDE tools (BK10, BK11): read the project file's template and folder states; they never rename.
  if ((builtTools || opts.apsTools) && !tools.has("naming")) {
    tools.add(new NamingToolServer({
      projectOf: (conversationId) => store.getConversation(conversationId)?.projectId ?? null,
      template: (id) => projectFile.settings(id)?.naming?.containers,
      cde: (id) => projectFile.settings(id)?.cde,
      revit: () => (name, args) => hostClients.revit.callTool(name, args, { agent: "Naming" }),
    }));
  }
  // Fallback server (4.5): lists and "always for this project" in fallback.json; memory only in tests.
  const fallback = new FallbackStore(opts.db || cfg.dataDir === ":memory:" ? undefined : join(cfg.dataDir, "fallback.json"));
  if (fallback.loadError) console.error(`[core] ${fallback.loadError}`);
  fallback.cloudAllowed = policy.cloudFallback();
  const consents = new ConsentBroker();
  // PDFs kept for native input (7.3): <data>/blobs, memory only in tests.
  const blobs = new BlobStore(opts.db || cfg.dataDir === ":memory:" ? undefined : join(cfg.dataDir, "blobs"));
  // Skills (`/name`, `$name` and skills.use): <data>/skills, <project>/.t3lab/skills, Claude Code's
  // .claude/skills (project) and ~/.claude/skills (user), and the built-in examples.
  const skills = new SkillStore({
    userDir: opts.skillsDir !== undefined ? opts.skillsDir : opts.db ? null : join(cfg.dataDir, "skills"),
    claudeUserDir: opts.skillsDir !== undefined || opts.db ? null : join(homedir(), ".claude", "skills"),
    projectFolder: (id) => store.getProject(id)?.rootFolder || null,
  });
  improve.knownItems = () => [...new Set(skills.list().map((x) => x.slug))].map((id) => ({ kind: "skill" as const, id }));
  // The model loads a skill when a request matches it (as in Claude): the index in the context, the body through skills.use.
  // Skill proposals (11): agents propose a new skill or a patch (skills.propose, skill_propose in the Hub); the user applies it.
  const skillProposals = new SkillProposals(db, skills, {
    projectFolder: (id) => store.getProject(id)?.rootFolder || null,
    userSkills: opts.skillsDir !== undefined ? opts.skillsDir !== null : !opts.db,
    bus,
  });
  toolHost.add(new SkillsToolServer(skills, (conversationId) => store.getConversation(conversationId)?.projectId ?? undefined, { proposals: skillProposals, run: (runId) => runnerRef?.run(runId) }));
  const context = new ContextEngine({
    store, bus, memories, providers, settings: () => contextSettings.get(), toolSpecs: () => toolHost.specs(), native: improve.nativeSettings, blobs, skillIndex: (projectId) => skills.index(projectId ?? undefined),
    frequentTools: (projectId) => store.frequentTools(projectId),
    // Memory retrieval (7.3) with the project's own local embedding model, when it has one.
    embed: (projectId, texts, kind, signal) => kb.embedLocal(projectId, texts, kind, signal),
    // What is open in Revit, one line with each message of a run that offers the revit tools (question 22, 2026-12-11).
    ...(hostServers.revit ? { live: revitLive(hostServers.revit) } : {}),
  });
  // Auto model (the owner's request of 2026-11-30): the model per message from a pool, with escalation and learning.
  // LM09: a local model with a small window gets the small-model profile; worked examples from the project's recipes.
  const smallModel = async (accountId: string, model: string) => {
    const a = providers.account(accountId);
    if (!a || a.kind === "mock" || !isLocalWhere(a.where)) return undefined;
    const l = await context.limitsOf(accountId, model, true);
    return smallModelProfile({ local: true, ...(l.window ? { window: l.window } : {}) });
  };
  const fewShot = async (conversationId: string) => {
    const pid = store.getConversation(conversationId)?.projectId;
    return recipeExamples(pid ? store.getProject(pid)?.rootFolder : undefined);
  };
  const autoModel = new AutoModelService({ providers, prices: prices.get, evalScores: () => router.scores(), limits: (a, m) => context.limitsOf(a, m, true), dir: opts.db || cfg.dataDir === ":memory:" ? null : cfg.dataDir });

  const composer = new Composer(store, drawings, kb, Date.now, skills, blobs);
  // Team sync (v2): skills, checks, knowledge-base settings, prices and extensions (offered only)
  // through a shared folder; settings in team-sync.json, conflict copies in team-conflicts (memory only in tests).
  const teamRef: { current?: TeamSync } = {};
  const teamLearningRef: { current?: TeamLearning } = {};
  const links: Links = () => (teamRef.current?.settings.projects ?? []).flatMap((l) => {
    const p = store.getProject(l.projectId);
    return p ? [{ ...l, name: p.name }] : [];
  });
  // Roles in the team folder (roadmap/aj-roles.md): who I am comes from the Microsoft 365 sign-in, made below.
  const microsoftRef: { current?: MicrosoftAuth } = {};
  const teamAccount = () => {
    const a = microsoftRef.current?.signedInAccount();
    return a ? { objectId: a.objectId, ...(a.username ? { username: a.username } : {}) } : undefined;
  };
  const roles = new TeamRoles({ folder: () => teamRef.current?.activeFolder(), account: teamAccount, projectPeople: (id) => projectFile.settings(id)?.people });
  teamRoles = roles;
  // The IT policy first, then the role: it only narrows (a Viewer's PC is read-only).
  const applyPermissionCap = () => permissions.setPolicy(capByRole(policy.permissionPolicy(), roles.mine().role));
  roles.onChange(applyPermissionCap);
  // A project's people narrow that role for its chats (RL07).
  permissions.setProjectCap((p, id) => capByRole(p, roles.mine(id).role));
  const pricesFile = opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "prices.json");
  const team = new TeamSync({
    file: memoryOnly ? null : join(cfg.dataDir, "team-sync.json"),
    conflictsDir: memoryOnly ? null : join(cfg.dataDir, "team-conflicts"),
    adapters: [skillsAdapter(skills), checksAdapter(checks, links), knowledgeAdapter(kb, links), pricesAdapter(prices, pricesFile), extensionsAdapter(extensions)],
    policy: () => policy.policy,
    ...(opts.teamAuthor ? { me: opts.teamAuthor } : {}),
    account: teamAccount,
    roles,
    isSecret: (s) => masker.holds(s), // provider and server keys, extension env values, the Core's own tokens
    localPaths: [homedir(), ...(memoryOnly ? [] : [cfg.dataDir])],
    addExtension: async (d) => {
      policy.require(policy.extensions());
      await extensions.save(extensionInput(d));
    },
    // Team learning (LM28): a lead takes the members' offers into its proposal lists after each sync.
    afterSync: async () => void (await teamLearningRef.current?.pull()),
    learning: () => teamLearningRef.current && { waiting: teamLearningRef.current.waiting(), problems: teamLearningRef.current.problems },
  });
  const teamLearning = new TeamLearning({
    team, skills, proposals: skillProposals, memories, policy: () => policy.policy,
    file: memoryOnly ? null : join(cfg.dataDir, "team-learning.json"),
    isSecret: (s) => masker.holds(s),
    localPaths: [homedir(), ...(memoryOnly ? [] : [cfg.dataDir])],
  });
  teamLearningRef.current = teamLearning;
  teamSyncRef = team;
  teamRef.current = team;
  // A user skill shared from the team folder is read-only here (LM24): its patch is saved as the user's own copy.
  skills.teamReadOnly = (slug) => team.readOnly("skill", slug);
  // Skill versions (applied patches and roll backs) and refining a skill after a correction (LM24).
  const skillVersions = new SkillVersions(db, skills);
  const skillRefiner = new SkillRefiner({ store, skills, proposals: skillProposals, providers });
  if (team.loadError) console.error(`[core] ${team.loadError}`);
  team.start();
  // A team folder that does not answer (a network share) holds the start for a second at most.
  if (team.activeFolder()) await Promise.race([roles.refresh(), new Promise<void>((r) => setTimeout(r, 1000).unref())]);
  roles.start();
  if (!memoryOnly) packService.start();
  // Multi-agent operation (P4): run slots with the limits of ops.json, and the chat message queue
  // (chat-queue.json) the Core sends by itself, whether or not a UI is connected. Memory only in tests.
  const opsStore = new OpsStore(memoryOnly ? null : join(cfg.dataDir, "ops.json"));
  if (opsStore.loadError) console.error(`[core] ${opsStore.loadError}`);
  const scheduler = new RunScheduler(opsStore.getLimits());
  const runner = new Runner(store, bus, providers, tools, permissions, { ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}), nativeSettings: improve.nativeSettings, slowFirstTokenMs: () => localModel.get().slowFirstTokenSec * 1000, smallModel, fewShot, answerLanguage: () => agentLanguageInstruction(uiSettings.get().agentLanguage), codeMode: () => autoModel.settings().codeMode && policy.codeMode() && !roleOff("codeMode"), agents, guards: () => guards.get(), changes, context, fallback: { store: fallback, consents }, prices: prices.get, autoModel: { planner: autoModel, assistantPool: () => autoModel.settings().assistant }, routeScores: () => router.scores(), scheduler, cdeGuard: (projectId, paths) => cdeLockFor(projectFile.settings(projectId)?.cde, paths), rolesFile: () => roles.file() });
  runnerRef = runner;
  const chatQueue = new ChatQueue({
    file: memoryOnly ? null : join(cfg.dataDir, "chat-queue.json"),
    busy: (c) => runner.busy(c),
    exists: (c) => !!store.getConversation(c),
    dispatch: queueDispatcher({
      runner, store,
      route: (text, grounded) => (featureSwitches && !featureSwitches.active("router") ? undefined : router.route(text, grounded)),
      resolveAttachments: async (_c, projectId, refs, pick) => {
        const lim = pick.accountId && pick.model ? await context.attachmentLimits({ conversationId: _c, accountId: pick.accountId, model: pick.model }, true) : undefined;
        return composer.resolveAll(projectId, refs, undefined, lim);
      },
    }),
  });
  if (chatQueue.loadError) console.error(`[core] ${chatQueue.loadError}`);
  runner.onRunEnded((e) => {
    if (!e.parentRunId) chatQueue.runEnded(e.conversationId, e.end);
  });
  const ops = { runner, scheduler, queue: chatQueue, store: opsStore };
  // Post-run learning review (7.6): off by default; settings in learning.json (memory only in tests).
  const learning = new LearningReview({
    store, bus, providers, memories, proposals: skillProposals, skills,
    agentKind: (id) => (id === NATIVE_AGENT_ID ? "native" : agents.get(id)?.descriptor.kind),
    settings: new LearningSettingsStore(memoryOnly ? null : join(cfg.dataDir, "learning.json")),
    allowed: () => policyAllowsFeature("learning", policy.policy),
    // The helper slot (LM19) reviews when no model is set in Settings (LM23).
    helper: async () => (await slots.resolve("helper"))?.target,
  }).start();
  // LM11: the training export (consent in learning.json), written to <data>/training on the user's click.
  const training = new TrainingExporter({
    store, settings: () => learning.settings(), upVoted: () => autoModel.upVoted(),
    recipes: async () => (await Promise.all(store.listProjects().map((p) => recipeExamples(p.rootFolder)))).flat(),
    dir: memoryOnly ? null : join(cfg.dataDir, "training"),
  });
  // "Save as recipe" suggestion after the same tool sequence ran well N times (LM26): only an event.
  const recipeSuggester = new RecipeSuggester({ store, bus, after: () => learning.settings().recipeSuggestAfter }).start();
  // Agent presets (Builder → Agents): agent-presets.json; memory only in tests. Each is a native agent with its own model.
  const presetStore = new AgentPresetStore(opts.db || cfg.dataDir === ":memory:" ? undefined : join(cfg.dataDir, "agent-presets.json"));
  if (presetStore.loadError) console.error(`[core] ${presetStore.loadError}`);
  const makePreset = (p: AgentPreset) => new PresetAgent(p, { providers, tools: () => toolHost.specs(), base: improve.nativeSettings, fallback, planner: autoModel, answerLanguage: () => agentLanguageInstruction(uiSettings.get().agentLanguage), codeMode: () => autoModel.settings().codeMode && policy.codeMode() && !roleOff("codeMode"), localOnly: (id) => fallback.isLocalOnly(store.getConversation(id)?.projectId ?? null), slowFirstTokenMs: () => localModel.get().slowFirstTokenSec * 1000, smallModel, fewShot });
  for (const p of presetStore.all()) if (!agents.get(p.id)) agents.add(makePreset(p));
  // Discipline profiles (BIM focus plan, T08): disciplines.json, else the four built-in ones.
  const disciplines = new DisciplineStore(memoryOnly ? null : join(cfg.dataDir, "disciplines.json"));
  if (disciplines.loadError) console.error(`[core] ${disciplines.loadError}`);
  // Agent teams (N01b): agent-teams.json; a broken file starts empty and is left as it is until the next save.
  const agentTeamStore = new AgentTeamStore(memoryOnly ? undefined : join(cfg.dataDir, "agent-teams.json"));
  if (agentTeamStore.loadError) console.error(`[core] ${agentTeamStore.loadError}`);
  const agentTeams = new AgentTeamService({
    store: agentTeamStore,
    agent: (id) => {
      const a = agents.descriptor(id);
      return a && (hub?.describe(a) ?? a);
    },
    preset: (id) => presetStore.get(id),
    hasAccount: (id) => !!providers.account(id),
    chatsOf: (id) => store.teamChatCount(id),
  });
  // "Plan with a team" (N03a): planner sessions in the database and the plan driver, which sends an
  // accepted plan's steps to the team chat's lead and follows their runs. After a restart a plan
  // that was running is paused (reason restart) and nothing starts by itself.
  const planner = new PlannerService({
    store: new PlannerStore(db),
    chats: store,
    bus,
    runner,
    teams: agentTeams,
    agent: (id) => {
      const a = agents.descriptor(id);
      return a && (hub?.describe(a) ?? a);
    },
    // Agent teams switched off: Resume and the like are refused, the plan stays as it is.
    allowed: () => {
      if (switchedOff("agentTeams")) throw new PlannerError("bad_request", FEATURE_OFF_MESSAGE);
      return policy.agentTeams();
    },
    // plan_propose writes the plan as a markdown artifact in the planner chat (N03b).
    artifacts,
  });
  planner.recover();
  // Agent teams (N02a): a run in a team chat starts from the team, read live at each run start.
  const teamRuns = new AgentTeamRuns({
    team: (id) => agentTeamStore.get(id),
    agent: (id) => {
      const a = agents.descriptor(id);
      return a && (hub?.describe(a) ?? a);
    },
    conversation: (id) => store.getConversation(id),
    allowed: () => {
      if (switchedOff("agentTeams")) throw new SendError("forbidden", FEATURE_OFF_MESSAGE);
      return policy.agentTeams();
    },
    maxParallel: (n) => policyTeamMaxParallel(policy.state.policy, n),
    // A lead change (N02c): its summary goes in front of the new lead's first message, until it has run.
    handoff: (conversationId, leadId) => {
      const changed = store.events(conversationId, 0, ["team.lead_changed"]).at(-1);
      if (!changed || (changed.payload as { toAgentId?: string }).toAgentId !== leadId) return undefined;
      const ran = store.events(conversationId, changed.seq, ["run.started"]).some((e) => !(e.payload as { parent?: unknown }).parent);
      return ran ? undefined : (changed.payload as { summary?: string }).summary;
    },
    planRunning: (sid) => planner.planRunning(sid),
    plannerInstructions: (sid) => planner.instructionsFor(sid),
  });
  runner.setTeams(teamRuns);
  // Team chat status (N02c): what the team bar shows, and the `team` push.
  const describeAgent = (id: string) => {
    const a = agents.descriptor(id);
    return a && (hub?.describe(a) ?? a);
  };
  const teamStatus = new TeamStatusService({
    store,
    bus,
    team: (id) => agentTeamStore.get(id),
    agent: describeAgent,
    runs: () => runner.opsRuns().map((r) => ({ runId: r.runId, conversationId: r.conversationId, agentId: r.agentId, ...(r.parentRunId ? { parentRunId: r.parentRunId } : {}), ...(r.coordinator ? { coordinator: r.coordinator } : {}), queued: r.state === "queued", since: r.since, ...(r.tool ? { tool: { name: r.tool.name } } : {}) })),
    approvals: () => runner.pendingApprovals(),
    questions: () => hub?.pendingQuestionEvents() ?? [],
  });
  // The `@` picker lists agents and teams besides files and knowledge.
  composer.setMentionSource({
    agents: () => agents.list().map((a) => describeAgent(a.id) ?? a).map((a) => ({ kind: "agent" as const, agentId: a.id, name: a.name, ready: a.status === "ready" && !a.managed })),
    teams: () => (policy.agentTeams() && !switchedOff("agentTeams") ? agentTeams.list().map((t) => ({ kind: "team" as const, teamId: t.id, name: t.name, leadName: t.members.find((m) => m.isLead)?.name ?? t.leadAgentId, members: t.members.length, usable: t.usable })) : []),
  });
  // The Hub (5.4): its MCP server on its own loopback port, for external agents' `t3lab hub`.
  let hubListener: HubListener | undefined;
  const relay = opts.hubRelay !== undefined ? (opts.hubRelay ?? undefined) : cfg.hubRelay;
  // Hub 2: saved pipelines and the delegate model, as JSON files in the data folder (memory only in tests).
  const pipelines = new PipelineStore(opts.db ? undefined : join(cfg.dataDir, "pipelines.json"));
  const hubSettings = new HubSettingsStore(opts.db ? undefined : join(cfg.dataDir, "hub.json"));
  // Schedules and their durable questions (T34): ask_later files questions here.
  const scheduleStore = new ScheduleStore(db);
  hub = new Hub({
    store, bus, runner, state, memories, changes, context, pipelines, settings: hubSettings, schedules: scheduleStore,
    onToken: (t) => masker.add(t),
    relay: () => relay,
    port: () => hubListener?.port ?? 0,
    nativeModel: () => {
      const p = improve.nativeSettings();
      return p ? { accountId: p.accountId, model: p.model } : undefined;
    },
    modelChoices: hubModelChoices(providers),
    teams: teamRuns,
    planner,
    // Several agents in one message (CX10): 4, or the IT policy's agentTeamMaxParallel when lower (QCX5).
    maxAgents: () => policyTeamMaxParallel(policy.state.policy, MULTI_AGENTS_MAX),
    fixedModel: (id) => {
      const p = presetStore.get(id);
      return p && p.modelMode !== "auto" && p.accountId && p.model ? { accountId: p.accountId, model: p.model } : undefined;
    },
    isLocal: (id) => {
      const a = providers.account(id);
      return !!a && a.kind !== "mock" && isLocalWhere(a.where);
    },
    ...(opts.hub ?? {}),
  });
  hubListener = await startHubListener(hub, VERSION);
  // Scheduled checks (J.3.3, J.3.4, J.3.8): one timer per Core. The preconditions read the policy,
  // the agents and the Hub's "Can be delegated to", the provider's live model list, the project
  // folder and the running hosts. The run's work is the checks step (J05) and then the agent step
  // (J04); the service records the run's outcome once.
  const hubRef = hub;
  const scheduleAgentRefusal = (id: string) => agentRefusal(id, { descriptor: (x) => agents.get(x)?.descriptor, blocked: (x) => agents.blocked(x), delegatable: (d) => hubRef.delegatable(d) });
  // A plan credential never runs on a schedule (4.3 B rule 6), whether or not it is signed in now.
  const scheduleAccountRefusal = (id: string) => {
    const kind = providers.account(id)?.kind;
    return id === CHATGPT_PLAN_ACCOUNT_ID || (kind && isPlanKind(kind)) ? CHATGPT_UNATTENDED_MESSAGE : undefined;
  };
  // Teams posts without a click (TM03, TM04): only with the policy's teamsAutoPost "on", a webhook URL and the schedule's own switch.
  const teamsAuto = new TeamsAutoPoster({
    teams,
    allowed: () => policy.teamsAutoPost() && roles.allows("postToTeams") && !switchedOff("teamsPosts"),
    projectName: (id) => store.getProject(id)?.name,
    conversation: (id) => store.getConversation(id),
    lang: () => (uiSettings.get().language === "vi" ? "vi" : "en"),
    pairBase: () => {
      const r = remoteSettings.get();
      if (r.tailscale.host) return `https://${r.tailscale.host}/`;
      return r.lan.enabled && r.lan.host ? `http://${r.lan.host}:${r.lan.port}/` : undefined;
    },
  });
  bus.subscribeAll(teamsAuto.onEvent);
  const schedules = new ScheduleService({
    store: scheduleStore,
    chats: store,
    bus,
    policyAllows: () => policy.schedules(),
    switchedOff: () => switchedOff("schedules"),
    agentRefusal: scheduleAgentRefusal,
    accountRefusal: scheduleAccountRefusal,
    modelState: (a) => modelStateFrom(providers, a),
    projectFolder: (id) => store.getProject(id)?.rootFolder ?? null,
    hostState: (host, document) =>
      probeHost({
        scan: (h) => hostClients[h].scan(),
        bridge: (h) => {
          const bridge = tools.get(`t3lab-${h}`);
          return bridge ? { listTools: () => bridge.listTools(), call: (name, args) => bridge.call(name, args, { conversationId: "", rootFolder: null }) } : undefined;
        },
      }, host, document),
    onRunEnded: (schedule, run) => void teamsAuto.scheduleEnded(schedule, run),
    executor: scheduleExecutor({
      runner, store, bus, schedules: scheduleStore, checks,
      projectRoot: (id) => store.getProject(id)?.rootFolder ?? undefined,
      revit: (name, args) => hostClients.revit.callTool(name, args, { lane: "auto", agent: "Schedules" }),
    }),
  }).start();
  // Microsoft 365 (BA12): the company account through the user's Entra app; client id and tenant in microsoft.json,
  // the refresh token through the Shell's keychain (or memory). Nothing calls Microsoft until the user signs in.
  const microsoftAuth = new MicrosoftAuth({
    file: memoryOnly ? null : join(cfg.dataDir, "microsoft.json"),
    managed: () => policy.microsoftApp(),
    ...(cfg.signInApps?.microsoftClientId ? { builtInClientId: cfg.signInApps.microsoftClientId } : {}),
    secrets: opts.microsoft?.secrets ?? shellSecretSink(process.env, undefined, taken),
    ...(opts.microsoft?.authority ? { authority: opts.microsoft.authority } : {}),
    ...(opts.microsoft?.openUrl ? { openUrl: opts.microsoft.openUrl } : {}),
    ...(opts.microsoft?.fetch ? { fetch: opts.microsoft.fetch } : {}),
    ...(opts.microsoft?.timeoutMs ? { timeoutMs: opts.microsoft.timeoutMs } : {}),
    ...(opts.microsoft?.now ? { now: opts.microsoft.now } : {}),
  });
  policy.onChange(() => microsoftAuth.policyChanged());
  microsoftRef.current = microsoftAuth;
  microsoftAuth.watch(applyPermissionCap);
  applyPermissionCap();
  // The Outlook source (BA13): Graph reads only, per project, only while the user turned it on.
  const outlook = new OutlookSource({
    db,
    auth: microsoftAuth,
    graph: new GraphClient({ auth: microsoftAuth, ...(opts.microsoft?.graphBase ? { base: opts.microsoft.graphBase } : {}), ...(opts.microsoft?.sleep ? { sleep: opts.microsoft.sleep } : {}) }),
    projects: { get: (id) => store.getProject(id) },
    log: (l) => console.error(l),
  });
  // The BIM project assistant (roadmap AB, BA05–BA07): signals and cards in SQLite; it reads project folders on a
  // timer and the Core's issues, scheduled runs, questions and applied change sets. Read-only; no model calls.
  const featureAudit = new FeatureAudit(db);
  const assistant = new AssistantService({
    store: new AssistantStore(db),
    projects: { get: (id) => store.getProject(id), list: () => store.listProjects() },
    issues,
    schedules: scheduleStore,
    bus,
    chats: { getConversation: (id) => store.getConversation(id) },
    sheetNaming: (id) => projectFile.settings(id)?.naming?.sheets,
    outlook,
    policy: {
      assistant: () => policyAllowsAssistant(policy.policy) && !roleOff("assistant"),
      source: (family) => policyAllowsAssistantSource(policy.policy, family),
      cloud: () => policyAllowsAssistantCloud(policy.policy),
      push: () => policyAllowsAssistantPush(policy.policy) && !roleOff("assistant.push"),
    },
    auditSwitch: (from, to) => featureAudit.add("assistant", from, to),
    mcpTools: tools,
    accDocs: { signedIn: () => apsAuth.signedIn, contents: (projectId, folderId, hubId) => apsData.contents(projectId, folderId, hubId) },
    // BA16: the helper slot (LM19) sorts what the rules left unsorted; the service asks before a cloud one.
    helper: async () => {
      const t = (await slots.resolve("helper").catch(() => undefined))?.target;
      const a = t ? providers.account(t.accountId) : undefined;
      if (!t || !a || a.kind === "mock") return undefined;
      return {
        local: isLocalWhere(a.where),
        label: t.model,
        complete: async (system: string, user: string, signal: AbortSignal) => {
          let text = "";
          const req = { model: t.model, messages: [{ role: "system" as const, parts: [{ type: "text" as const, text: system }] }, { role: "user" as const, parts: [{ type: "text" as const, text: user }] }], signal };
          for await (const ev of providers.chat(t.accountId, req, "background")) {
            if (signal.aborted) throw new Error("timed out");
            if (ev.type === "text_delta") text += ev.text;
            else if (ev.type === "error") throw new Error(ev.message);
          }
          return text;
        },
      };
    },
    ...(opts.assistant?.scanEveryMs ? { scanEveryMs: opts.assistant.scanEveryMs } : {}),
    ...(opts.assistant?.firstScanAfterMs !== undefined ? { firstScanAfterMs: opts.assistant.firstScanAfterMs } : {}),
    log: (l) => console.error(l),
  });
  if (opts.assistant?.timer ?? !memoryOnly) assistant.start();
  // The chat asks the assistant about task cards (BA34): read-only. Offered only while the assistant is on (FT03).
  const tasksServer = (builtTools || opts.apsTools) && !tools.has("tasks") ? new ProjectTasksToolServer(assistant, (conversationId) => store.getConversation(conversationId)?.projectId ?? null) : undefined;
  const applyAssistantSwitch = async () => {
    assistant.applySwitch();
    if (!tasksServer) return;
    if (!assistant.isOn()) await tools.remove(tasksServer.id);
    else if (!tools.has(tasksServer.id)) tools.add(tasksServer);
  };
  await applyAssistantSwitch();
  // Paired devices (9.7) in SQLite; phone routes in remote.json (memory only in tests).
  // One-click install of the external add-ins (6.7): only on the user's click, the newest GitHub release
  // (checked against GitHub's SHA-256 digest), else the fallback in addins.lock.json. IT policy: the catalogue allow list (mcpCatalog) names them.
  const hostAddins = new HostAddinInstaller({
    dir: memoryOnly ? join(tmpdir(), `t3-hosts-${process.pid}`) : join(cfg.dataDir, "hosts"),
    ...(opts.hosts?.installer ?? {}),
    scan: (id) => hostClients[id].scan(),
    allowed: (id) => policy.catalogEntry(HOST_ADDINS[id].catalogId),
    releaseCheckAllowed: () => policy.policy.updates !== "off",
  });
  // SketchUp, Tekla and Archicad in Connections → Design apps: installed (descriptor), running, Check.
  const hostApps = new HostApps({
    ...(opts.hosts?.appData !== undefined ? { appData: opts.hosts.appData } : {}),
    scan: async (id) => {
      const t = hostAppServerMap[id]?.adapter.transport;
      return t ? t.scan() : [];
    },
  });
  // Agents published over A2A (9.8): a2a-publish.json (off by default), keys and audit in SQLite.
  const a2aPublishStore = new A2aPublishStore(db, opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "a2a-publish.json"));
  if (a2aPublishStore.loadError) console.error(`[core] ${a2aPublishStore.loadError}`);
  const a2aHost = new A2aTaskHost({ publish: a2aPublishStore, store, bus, runner, permissions, masker });
  // The web connector (roadmap F): web-connector.json (off by default), grants and audit in SQLite.
  // Nothing listens until the user turns it on; the IT policy (webConnector) can keep it off.
  // Questions from a Teams channel (TM05): `/teams/outgoing` on the web connector's listener, read-only turns.
  const teamsInbound = new TeamsInbound({
    keys: () => teams.outgoingKeys(),
    // Off: no /teams/outgoing route on the listener.
    allowed: () => policy.teamsInbound() && !switchedOff("teamsPosts"),
    hasUrl: (id) => !!teams.entry(id),
    post: (id, card) => teams.post(id, card),
    turn: teamsTurn({ store, runner, autoReady: () => autoModel.settings().assistant.models.length > 0 }),
    projectName: (id) => store.getProject(id)?.name,
    lang: () => (uiSettings.get().language === "vi" ? "vi" : "en"),
    log: (l) => console.error(masker.mask(l)),
  });
  const webConnector = new WebConnectorService({
    file: opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, WEB_SETTINGS_FILE),
    store: new WebGrantStore(db),
    tools,
    callTool: (i) => runner.callTool(i),
    // Writes (W10): Ask capped by the user's default mode and the IT policy's maxMode; never Auto.
    capMode: (m) => webMode(m, permissions.mode(), permissions.policy),
    canStage: () => true,
    writes: runner.webWrites,
    openChangeSets: (projectId, name) => {
      const conv = store.listConversations(projectId).find((c) => c.title === webChatTitle(name));
      return conv ? changes.openSets(conv.id) : [];
    },
    allowed: () => policy.webConnector() && !roleOff("webConnector"),
    teams: teamsInbound,
    masker,
    project: (id) => store.getProject(id),
    version: VERSION,
    ...(opts.remote?.exec ? { exec: opts.remote.exec } : {}),
    ...(opts.remote?.env ? { env: opts.remote.env } : {}),
    ...(opts.remote?.platform ? { platform: opts.remote.platform } : {}),
    ...(opts.webConnector?.port !== undefined ? { port: opts.webConnector.port } : {}),
    ...(opts.webConnector?.fetch ? { fetch: opts.webConnector.fetch } : {}),
    ...(opts.webConnector?.rangesFetch ? { rangesFetch: opts.webConnector.rangesFetch } : {}),
  });
  if (webConnector.loadError) console.error(`[core] ${webConnector.loadError}`);
  const devices = new DeviceStore(db);
  // Pairing a phone with the PC's Microsoft account (BA45): device code on the Core, Allow on the PC.
  const microsoftPairing = new MicrosoftPairing({ auth: microsoftAuth, devices, log: (l) => console.error(l), ...(opts.microsoft?.pairWaitMs ? { waitMs: opts.microsoft.pairWaitMs } : {}) });
  // The web shell (roadmap/ws-web-shell.md): its id and token stay in the data folder across restarts.
  const webShell = loadWebShellAccess(opts.db || cfg.dataDir === ":memory:" ? null : cfg.dataDir);
  // Code pairing (webShell/codePair.ts): the Shell shows the code on this PC; without a Shell (dev) there is none.
  const toShell = shellCommand(process.env);
  const showPairCode = opts.webPairShow ?? (process.env.T3_SHELL_SECRETS === "1" ? (code: string) => toShell({ cmd: "pairCode", code }) : undefined);
  const webCodes = showPairCode ? new WebCodePairing(showPairCode) : undefined;
  const remoteSettings = new RemoteSettingsStore(opts.db || cfg.dataDir === ":memory:" ? null : join(cfg.dataDir, "remote.json"));
  const ownTools = agentOwnTools(cfg);
  let server: RunningServer | undefined;
  // Feature switches (FT02): the user's in features.json (memory only in tests); a feature that already
  // has a setting keeps it, and is read and changed there.
  const features = new FeatureSwitches({
    store: new FeatureStore(memoryOnly ? null : join(cfg.dataDir, "features.json")),
    audit: featureAudit,
    policy: () => policy.policy,
    role: (id) => roles.featureLayer(id),
    own: {
      assistant: { get: () => assistant.settings().enabled, set: (on) => void assistant.setSettings({ enabled: on }) },
      // The Monday plan and the Friday wrap: on while one of them is.
      "assistant.week": {
        get: () => assistant.weekSettings().plan.on || assistant.weekSettings().wrap.on,
        set: (on) => {
          const w = assistant.weekSettings();
          assistant.setWeekSettings({ plan: { ...w.plan, on }, wrap: { ...w.wrap, on } });
        },
      },
      "assistant.push": { get: () => assistant.briefSettings().push, set: (on) => void assistant.setBriefSettings({ push: on }) },
      learning: { get: () => learning.settings().enabled, set: (on) => void learning.set({ ...learning.settings(), enabled: on }) },
      // On is the mode that only looks; using the mouse and keyboard ("live") stays a choice in its own settings.
      desktopControl: { get: () => desktopControl.state().mode !== "off", set: (on) => void desktopControl.set(on ? "dry-run" : "off") },
      codeMode: { get: () => autoModel.settings().codeMode, set: (on) => void autoModel.set({ ...autoModel.settings(), codeMode: on }) },
      // Turning it on needs its notice ticked, so that is refused here and done in Connections.
      webConnector: { get: () => webConnector.settings().enabled, set: async (on) => void (await webConnector.setEnabled(on, false)) },
      // The routes a phone uses: Wi-Fi / LAN and Tailscale. On starts the Wi-Fi one; off closes both.
      phones: {
        get: () => remoteSettings.get().lan.enabled || !!remoteSettings.get().tailscale.host,
        set: async (on) => {
          const r = server?.remote;
          if (!r) throw new Error("Phone access is not available in this Core");
          const lan = (await r.setLan(on)).lan;
          if (on && !lan.enabled) throw new Error(lan.error ?? "Wi-Fi access could not be turned on");
          if (!on && remoteSettings.get().tailscale.host) await r.tailscaleStop();
        },
      },
      teamSync: {
        get: () => team.settings.enabled,
        set: async (on) => {
          team.setSettings({ ...team.settings, enabled: on });
          await roles.refresh();
        },
      },
      cli: { get: () => cfg.cliAccess, set: (on) => (on ? enableCli() : disableCli()) },
    },
  });
  featureSwitches = features;
  server = await startServer({
    ...(cfg.preferredPort && cfg.port === 0 ? { ports: [...(cfg.preferredPort === CORE_PORT_FIRST ? CORE_PORTS : [cfg.preferredPort]), 0] } : {}),
    webShell, keychain: keychainRelay(process.env, taken.names()), shellCommand: toShell,
    ...(webCodes ? { webCodes } : {}),
    ...(opts.discover ? { discover: opts.discover } : {}),
    devices, remote: { settings: remoteSettings, env: opts.remote?.env ?? process.env, ...(opts.remote?.exec ? { exec: opts.remote.exec } : {}), ...(opts.remote?.platform ? { platform: opts.remote.platform } : {}) },
    ...(cfg.uiDir ? { uiDir: cfg.uiDir } : {}),
    host: cfg.host, port: cfg.port, token: cfg.token, cliToken: cfg.cliToken, version: VERSION, router, autoModel, extensions, userTools, prices, revitReader: revitReader(hostClients.revit), dataDir: cfg.dataDir, mcpConfig, agentsConfig, cli, mcpClients, enableCli: () => enableCli(), store, bus, runner, providers, servers, cloudProviders, tools, catalog, permissions, drawings, knowledge, builtin, localModel, slots, kb, packs: packService, health, scanTables, pageReader, vectorMaps, improve, guards, changes, batches, memories, context, contextSettings, uiSettings, projectMenu, projectFile, composer, hub, hostAddins, hostApps, skills, pipelines, hubSettings,
    policy, features, network, team, roles, teamLearning, skillProposals, skillVersions, skillRefiner, learning, training, mcpHealth: createMcpHealthService(tools),
    notify: { teams, store, reports, lang: () => (uiSettings.get().language === "vi" ? "vi" : "en"), inbound: { allowed: () => policy.teamsInbound(), callback: () => webConnector.teamsCallback() } },
    agentInstall: new AgentInstallService({ target: (id) => agents.get(id)?.installTarget?.(), ...(ownTools ? { own: ownTools } : {}) }),
    openTerminal: (step) => openSignInTerminal(step, ownTools?.binDirs() ?? []),
    cliPath: new CliPathService({ dir: cfg.cliDir, allowed: () => policy.cli() }),
    ...(opts.aps?.openUrl ? { openUrl: opts.aps.openUrl } : {}),
    aps: { auth: apsAuth, data: apsData, ...(opts.aps?.viewerBase ?? cfg.apsViewerBase ? { viewerBase: (opts.aps?.viewerBase ?? cfg.apsViewerBase)! } : {}) }, clashes, issues, fallback, processAgents: { store: processAgents, opts: processAgentOpts, agents }, presets: { store: presetStore, make: makePreset, agents }, disciplines, agentTeams, teamStatus, planner, assistant, outlook, assistantZones: { file: projectFile, folderOf: (id: string) => store.getProject(id)?.rootFolder ?? null, revit: revitZoneReader(hostClients.revit) }, microsoft: { auth: microsoftAuth, pairing: microsoftPairing }, a2a: { opts: a2aOpts, agents, onSecret: (v: string) => masker.add(v) }, checks, reports,
    a2aPublish: { store: a2aPublishStore, host: a2aHost, masker },
    webConnector, desktopControl,
    schedules: { schedules: scheduleStore, store, bus, runner, service: schedules, agentRefusal: scheduleAgentRefusal, accountRefusal: scheduleAccountRefusal },
    chatgpt: chatgptAuth,
    ops, artifacts });
  corePort = server.port;
  // Opens the connector's loopback listener only when the user left it on and the policy allows it.
  await webConnector.sync();
  webConnector.start();

  // Opt-in: let the `t3lab` CLI find this Core. The file holds the token, so it is
  // readable by this user only and removed on exit. Agents the harness starts get
  // T3_CORE_PORT / T3_CORE_TOKEN in their environment instead and need no file.
  let discoveryFile: string | undefined;
  // Also after a policy change: cliAccess "off" removes core.json, "on" again writes it (when T3_CLI_ACCESS asks for it).
  const applyCli = () => {
    const cliOn = cfg.cliAccess && policy.cli();
    if (cliOn && !opts.db && !discoveryFile) {
      mkdirSync(cfg.dataDir, { recursive: true });
      discoveryFile = join(cfg.dataDir, CLI_DISCOVERY_FILE);
      // Written whole or not at all: a CLI reading it at the same moment never sees half a file.
      const tmp = `${discoveryFile}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ port: server.port, token: cfg.cliToken, pid: process.pid }), { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, discoveryFile);
    } else if (!cliOn && discoveryFile) {
      rmSync(discoveryFile, { force: true });
      discoveryFile = undefined;
    }
    cli.enabled = cliOn;
    if (discoveryFile) cli.discoveryFile = discoveryFile;
    else delete cli.discoveryFile;
  };
  const enableCli = () => {
    if (cliOnFile && !existsSync(cliOnFile)) {
      mkdirSync(cfg.dataDir, { recursive: true });
      writeFileSync(cliOnFile, "Turned on from Connections → AI services → Other apps. Delete this file to turn CLI access off.\n");
    }
    cfg.cliAccess = true;
    applyCli();
  };
  const disableCli = () => {
    if (cliOnFile) rmSync(cliOnFile, { force: true });
    cfg.cliAccess = false;
    applyCli();
  };
  if (cfg.cliAccess && !policy.cli()) console.error(`[core] T3_CLI_ACCESS is set, but CLI access is turned off by the IT policy.`);
  applyCli();

  // A policy file that changes while the app runs (docs/it-deployment.md section 5): what it turns
  // off stops now, what it allows again comes back (extensions, catalogue servers, cloud accounts,
  // the LAN listener, core.json), and the desktop UI is told so its notes update.
  policy.onChange(async () => {
    applyPermissionCap();
    const accounts = providers.setPolicy((a) => policy.account(a));
    if (accounts.dropped.length || accounts.restored.length) console.error(`[core] Policy: cloud accounts dropped ${accounts.dropped.join(", ") || "none"}, back ${accounts.restored.join(", ") || "none"}`);
    fallback.cloudAllowed = policy.cloudFallback();
    desktopControl.applyLimits();
    // External agents it does not allow: their sessions end now (running turns are cancelled); they show as managed.
    for (const a of agents.list()) if (agents.blocked(a.id)) await runner.closeSessions(a.id);
    if (builtTools) {
      if (!policy.extensions()) {
        // mcp.json and Extensions servers stop; their settings stay for when the policy allows them again.
        for (const id of [...mcpForAgents.map((m) => m.id), ...extensions.list().map((e) => e.id)]) await tools.remove(id);
        mcpConfig.error = `mcp.json: ${POLICY_OFF_MESSAGE}`;
      } else if (mcpConfig.error === `mcp.json: ${POLICY_OFF_MESSAGE}` || !extensionsLoaded) {
        const mcp = loadMcpConfig(cfg.mcpConfigPath);
        mcpForAgents = mcp.servers;
        if (mcp.error) mcpConfig.error = mcp.error;
        else delete mcpConfig.error;
        const fresh: McpStdioServer[] = [];
        for (const s of mcp.servers) if (!tools.has(s.id)) fresh.push(new McpStdioServer(s));
        for (const s of fresh) tools.add(s);
        const before = new Set(tools.serverInfo().map((s) => s.id));
        extensions.load();
        const added = extensions.list().map((e) => e.id).filter((id) => !before.has(id) && tools.has(id));
        await Promise.all([...fresh, ...added.map((id) => tools.get(id)!)].map((s) => s.start()));
        extensionsLoaded = true;
      }
    }
    // Builder tools: offered again or taken away (userTools); saved tools stay for when the policy allows them again.
    if (builtTools || opts.userTools) {
      if (policy.userTools() && !switchedOff("userTools")) userTools.attach(tools);
      else if (tools.has(USER_TOOL_SERVER)) await tools.remove(USER_TOOL_SERVER);
    }
    // Team sync: the timer stops when the policy turns it off and runs again when it allows it (teamSync, teamFolder).
    team.start();
    void roles.refresh();
    const cat = await catalog.applyPolicy();
    if (cat.stopped.length || cat.started.length) console.error(`[core] Policy: catalogue servers stopped ${cat.stopped.join(", ") || "none"}, started ${cat.started.join(", ") || "none"}`);
    applyCli();
    await network.apply();
    await server.applyPolicy();
    // webConnector "off": the listener closes at once and waiting sign-ins are denied; on again, it opens only if the user's switch is on.
    await webConnector.sync();
  });
  // The locks of the feature switches changed too: their listeners hear it, and the desktop app gets the new list.
  policy.onChange(() => features.refresh());
  // The assistant (FT03): its timers and the agents' `tasks` tool stop and start with its switch and the policy.
  features.onChange(applyAssistantSwitch);
  // The master switches (FT06): background work of a function that is off stops, and starts again with it.
  // Applied whole each time, so a lifted policy lock over a switch that is off is covered too.
  const applySwitches = async () => {
    // Runs going are aborted at once; their end is not waited for.
    void schedules.applySwitch();
    packService.applySwitch();
    void localModel.applySwitch();
    syncBuiltin();
    if (switchedOff("userTools")) await tools.remove(USER_TOOL_SERVER);
    else if ((builtTools || opts.userTools) && policy.userTools()) userTools.attach(tools);
    if (artifactsServer) {
      if (!features.on("artifacts")) await tools.remove(artifactsServer.id);
      else if (!tools.has(artifactsServer.id)) tools.add(artifactsServer);
    }
    // A2A switched off: tasks of remote callers stop, and the publish routes refuse (server.ts).
    if (!features.active("a2a")) a2aHost.stopWhere(() => true);
    if (switchedOff("externalAgents")) for (const a of agents.list()) if (agents.blocked(a.id)) await runner.closeSessions(a.id);
    // A running plan pauses after the step that is going; Resume works once the switch is on.
    if (switchedOff("agentTeams")) for (const s of planner.list({ active: true })) if (s.state === "running") planner.control(s.id, "pause");
  };
  features.onChange(applySwitches);
  await applySwitches();
  // The two that a role holds off inside their own service (FT12): a session ends, the listener closes.
  features.onChange(async () => {
    desktopControl.applyLimits();
    await webConnector.sync();
  });
  // Notes what is on now, so the first change is seen as one.
  await features.refresh();
  // Another roles file, or another person signed in: other locks.
  roles.onChange(() => void features.refresh());
  microsoftAuth.watch(() => void features.refresh());
  const policyWatcher = policyFiles && opts.policyWatch !== false
    ? new PolicyWatcher({ files: policyFiles, onChange: async (s) => void (await policy.update(s)), ...(opts.policyWatch ?? {}) }).start()
    : undefined;

  return {
    port: server.port,
    server,
    devices,
    webShell: { id: webShell.id, token: webShell.token },
    token: cfg.token,
    cliToken: cfg.cliToken,
    masker,
    router,
    autoModel,
    extensions,
    userTools,
    store,
    bus,
    providers,
    tools,
    runner,
    hub,
    schedules: scheduleStore,
    hubPort: hubListener.port,
    fallback,
    scanTables,
    pageReader,
    policy,
    features,
    network,
    teams,
    ...(policyWatcher ? { policyWatcher } : {}),
    desktopControl,
    a2aPublish: { store: a2aPublishStore, host: a2aHost },
    webConnector,
    team,
    skillProposals,
    skillVersions,
    learning,
    artifacts,
    planner,
    scheduleService: schedules,
    assistant,
    microsoft: { auth: microsoftAuth, pairing: microsoftPairing, outlook },
    close: async () => {
      // Every step runs even when one before it throws, so agent processes and tool servers always
      // end. The whole shutdown is given 8 s; after that the Core stops waiting.
      const steps: [string, () => unknown][] = [
        // First: nothing may click any more while the rest shuts down.
        ["desktop control", () => desktopControl.close()],
        ["schedules", () => schedules.stop()],
        ["assistant", () => assistant.stop()],
        ["planner", () => planner.close()],
        ["team", () => (team.stop(), roles.stop())],
        ["knowledge packs", () => packService.stop()],
        ["learning", () => learning.close()],
        ["recipeSuggester", () => recipeSuggester.close()],
        ["policy watcher", () => policyWatcher?.close()],
        ["discovery file", () => discoveryFile && rmSync(discoveryFile, { force: true })],
        ["aps", () => apsAuth.close()],
        ["microsoft", () => (microsoftPairing.close(), microsoftAuth.close())],
        ["chatgpt sign-in", () => chatgptAuth.close()],
        ["a2a", () => a2aHost.stopWhere(() => true)],
        ["web connector", () => webConnector.close()],
        ["server", () => server.close()],
        ["team status", () => teamStatus.close()],
        ["agent sessions", () => runner.closeSessions()],
        ["hub", () => hubListener?.close()],
        ["tools", () => tools.stopAll()],
        ["knowledge worker", () => knowledge.stop()],
        ["built-in model", () => builtin.stop()],
        ["local model", () => localModel.close()],
        ["knowledge base", () => kb.close()],
        ["network", () => network.close()],
        ["database", () => db.close()],
      ];
      const run = async () => {
        for (const [name, step] of steps) {
          try {
            await step();
          } catch (err) {
            console.error(`[core] shutdown: ${name} failed:`, err);
          }
        }
      };
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        run(),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            console.error("[core] shutdown took longer than 8 s; leaving it");
            resolve();
          }, 8000);
          timer.unref();
        }),
      ]);
      clearTimeout(timer);
    },
  };
}

/** Read-only Revit reads for "Propose zones" (BA10): the first running Revit's tool names, then a read on it. */
function revitZoneReader(client: HostClient): RevitZoneReader {
  let port: number | undefined;
  return {
    async tools() {
      const inst = (await client.scan()).find((i) => i.supported && !i.authMissing);
      if (!inst) throw new Error("Revit is not open, or its T3Lab add-in is not running.");
      port = inst.port;
      return (await client.listTools(inst.port)).map((t) => t.name);
    },
    call: (name, args) => client.callTool(name, args, { lane: "person", agent: "Propose zones", timeoutMs: 20_000, ...(port !== undefined ? { port } : {}) }),
  };
}

/** The live Revit line for the context engine: read through the add-in, offered when the run has revit tools. */
function revitLive(server: HostToolServer) {
  const live = new HostLiveContext({ scan: () => server.adapter.transport.scan(), callTool: (name, args, o) => server.adapter.transport.call(name, args, { lane: o?.lane ?? "person", ...(o?.port !== undefined ? { port: o.port } : {}), ...(o?.agent ? { agent: o.agent } : {}), ...(o?.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}) }) }, () => server.listTools().map((t) => t.name));
  const offered = (names: string[], index?: string) => names.some((n) => n.startsWith("revit__")) || !!index?.includes("revit__");
  return { line: () => live.line(), cached: () => live.cached(), offered };
}
