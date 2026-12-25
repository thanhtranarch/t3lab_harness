/**
 * Feature switches (roadmap/al-tasks-assistant-switches.md AL.3): the one list of functions a person can
 * turn on or off, and the one rule that says whether a function is on. The Core asks it before a method
 * runs; the UI asks it for what to show. Nothing here stores a switch.
 *
 * The first layer that says "off" wins, and no lower layer can turn it on again:
 * IT policy > role (and the Owner's team-wide list) > parent feature > project > the user's switch > default.
 *
 * A role is a team rule, not security: only the machine-wide policy file is a real lock.
 */
import {
  POLICY_OFF_MESSAGE, policyAllowsAgentTeams, policyAllowsAssistant, policyAllowsAssistantPush, policyAllowsAssistantSource, policyAllowsCli, policyAllowsCodeMode,
  policyAllowsDesktopControl, policyAllowsLocalModel, policyAllowsRemote, policyAllowsSchedules, policyAllowsTeamsPosts, policyAllowsTeamSync, policyAllowsUserTools,
  policyAllowsWebConnector, type ItPolicy,
} from "./itPolicy.js";
import type { PersonRole } from "./roles.js";

export const FEATURE_GROUPS = ["assistant", "sources", "automation", "agents", "connect", "models", "advanced"] as const;
export type FeatureGroup = (typeof FEATURE_GROUPS)[number];

export interface FeatureDef {
  id: string;
  group: FeatureGroup;
  /** On when nobody decided: what the app does today. */
  defaultOn: boolean;
  /** The answer of the feature's own policy field. Absent: the policy turns it off through `features` (FT10). */
  policy?: (p: ItPolicy) => boolean;
  /** The lowest role that may have it on; absent = everyone. [ASSUMPTION] QFT1 is not answered. */
  minRole?: PersonRole;
  /** The parent: off when the parent is off. */
  needs?: string;
  /** May be turned off for one project. */
  projectScoped: boolean;
  /** Where the user's switch is kept: the Core's features.json, or the feature's own setting ("own": never copied). */
  store: "features" | "own";
  /** RPC methods refused while it is off: a prefix when it ends with ".", else one method. */
  methods: readonly string[];
  /**
   * Of those, the ones that answer while it is off: its settings, reading the list, stopping and
   * deleting. A feature that is off by default and has its own setting keeps its whole group: it is
   * set up before it is turned on, and its service refuses the rest itself.
   */
  staysOn: readonly string[];
  /** Views of the desktop rail. */
  views: readonly string[];
  /** Section ids in Settings. */
  settings: readonly string[];
  /** Section or anchor ids in Connections. */
  panels: readonly string[];
  /** Slash commands of the composer. */
  commands: readonly string[];
  /** Tool servers the agents lose. */
  tools: readonly string[];
}

/** The assistant's source families that have a switch (the ids of the policy's `assistantSources`). */
export const FEATURE_SOURCE_FAMILIES = ["folder", "issue", "check", "changeset", "outlook", "teams", "planner", "acc", "mcp", "excel", "zalo", "whatsapp", "manual", "transcript"] as const;
export type FeatureSourceFamily = (typeof FEATURE_SOURCE_FAMILIES)[number];

type Given<Id extends string> = { id: Id; group: FeatureGroup } & Partial<Omit<FeatureDef, "id" | "group">>;

const def = <const Id extends string>(f: Given<Id>): FeatureDef & { id: Id } => ({
  defaultOn: true, projectScoped: false, store: "features", methods: [], staysOn: [], views: [], settings: [], panels: [], commands: [], tools: [], ...f,
});

/** A part of the assistant. The policy turns it off through its parent. */
const part = <const Id extends string>(id: Id, f: Partial<Omit<FeatureDef, "id" | "group">> = {}) => def({ id, group: "assistant", needs: "assistant", projectScoped: true, ...f });

const SOURCE_METHODS: Partial<Record<FeatureSourceFamily, readonly string[]>> = {
  // assistant.outlook.get / .set hold the settings of all three Microsoft families: they stay with the assistant.
  outlook: ["assistant.outlook.folders"],
  teams: ["assistant.outlook.channels", "assistant.outlook.chats"],
  planner: ["assistant.outlook.taskLists"],
  whatsapp: ["assistant.import"],
  transcript: ["assistant.transcript"],
};

/** A source needs its switch, the policy and its own project setting. No minRole: a role that may not change a source still reads it. */
const source = (family: FeatureSourceFamily) =>
  def({
    id: `assistant.source.${family}` as const, group: "sources", needs: "assistant", projectScoped: true,
    policy: (p) => policyAllowsAssistantSource(p, family), methods: SOURCE_METHODS[family] ?? [],
  });

const LIST = [
  def({
    id: "assistant", group: "assistant", projectScoped: true, store: "own", policy: policyAllowsAssistant,
    methods: ["assistant."], staysOn: ["assistant.settings.get", "assistant.settings.set", "assistant.sources", "assistant.sources.forget"],
    views: ["today"], settings: ["assistant"], tools: ["tasks"],
  }),
  // brief.get / .set also hold the times and the push switch, so they answer while the brief is off.
  part("assistant.brief", { methods: ["assistant.brief.", "assistant.digest"], staysOn: ["assistant.brief."] }),
  part("assistant.calendar", { methods: ["assistant.calendar"] }),
  part("assistant.team", { methods: ["assistant.team", "assistant.nudge", "assistant.ack"] }),
  // Its switch is the Monday plan and Friday wrap reminders of Settings → Assistant: with both off, Today has no This week.
  part("assistant.week", { store: "own", methods: ["assistant.week", "assistant.week.set"], staysOn: ["assistant.week.set"] }),
  part("assistant.quickAdd", { methods: ["assistant.add", "assistant.assignPreview", "assistant.assignCreate"] }),
  part("assistant.helpers", { methods: ["assistant.context", "assistant.contextEdit", "assistant.whoToAsk", "assistant.answer", "assistant.specs", "assistant.attach"] }),
  part("assistant.ask", { methods: ["assistant.ask"] }),
  part("assistant.updates"),
  part("assistant.closeAtSource"),
  // The chat tool tasks.add, "Make a task" and /task (TK17). It has no method: the tool leaves the list and the assistant refuses.
  part("assistant.chatTasks", { commands: ["task"] }),
  // "Draft reply", "Make issue" and "Make task" on a card (BA48).
  part("assistant.replyDraft", { methods: ["assistant.replyDraft", "assistant.makeIssue", "assistant.makeTask"] }),
  part("assistant.inboxCards", { methods: ["assistant.inbox"] }),
  // The phone lists the cards of every project, so one project cannot turn it (or the push) off.
  part("assistant.phoneToday", { projectScoped: false, methods: ["assistant.phone."] }),
  part("assistant.push", { projectScoped: false, defaultOn: false, store: "own", policy: policyAllowsAssistantPush, methods: ["assistant.push."], staysOn: ["assistant.push."] }),

  ...FEATURE_SOURCE_FAMILIES.map(source),

  def({
    id: "schedules", group: "automation", projectScoped: true, policy: policyAllowsSchedules,
    methods: ["schedules.", "questions."], staysOn: ["schedules.list", "schedules.delete"], views: ["schedules"],
  }),
  def({ id: "learning", group: "automation", defaultOn: false, store: "own", methods: ["learning.", "training."], staysOn: ["learning.", "training."], settings: ["learning"] }),
  def({ id: "batch", group: "automation", methods: ["batch."], staysOn: ["batch.list", "batch.cancel", "batch.discard"], views: ["batch"] }),

  def({
    id: "agentTeams", group: "agents", projectScoped: true, minRole: "member", policy: policyAllowsAgentTeams,
    methods: ["agentTeams.", "teamChat.", "planner."],
    // What the policy leaves open too (NP.4.6): reading, removing, leaving a team and stopping a plan.
    staysOn: ["agentTeams.list", "agentTeams.templates", "agentTeams.remove", "teamChat.status", "teamChat.detach", "planner.get", "planner.list", "planner.control"],
    commands: ["lead", "team", "plan"],
  }),
  def({
    id: "externalAgents", group: "agents", minRole: "member",
    // A list of ids allows some of them: the switch is free and the Core still checks each agent.
    policy: (p) => p.externalAgents !== "off" && !(Array.isArray(p.externalAgents) && p.externalAgents.length === 0),
    methods: ["agents.saveProcess", "agents.removeProcess", "agents.processConfig", "agents.install", "agents.installStatus", "agents.installCancel", "agents.installTools", "agents.openSignIn", "agents.openTerminal"],
    staysOn: ["agents.removeProcess", "agents.installStatus", "agents.installCancel"],
  }),
  def({ id: "desktopControl", group: "agents", defaultOn: false, store: "own", minRole: "member", policy: policyAllowsDesktopControl, methods: ["desktop."], staysOn: ["desktop."], settings: ["desktop-control"], tools: ["desktop_control"] }),
  def({ id: "userTools", group: "agents", minRole: "member", policy: policyAllowsUserTools, methods: ["userTools."], staysOn: ["userTools.list", "userTools.remove"], tools: ["user"] }),
  def({ id: "codeMode", group: "agents", store: "own", policy: policyAllowsCodeMode }),

  def({ id: "webConnector", group: "connect", defaultOn: false, store: "own", minRole: "member", policy: policyAllowsWebConnector, methods: ["webConnector."], staysOn: ["webConnector."], panels: ["web"] }),
  def({ id: "phones", group: "connect", defaultOn: false, store: "own", policy: policyAllowsRemote, methods: ["devices.", "remote."], staysOn: ["devices.", "remote."], settings: ["devices"] }),
  def({ id: "teamSync", group: "connect", defaultOn: false, store: "own", minRole: "member", policy: policyAllowsTeamSync, methods: ["team."], staysOn: ["team."], settings: ["team"] }),
  def({
    id: "teamsPosts", group: "connect", projectScoped: true, policy: policyAllowsTeamsPosts,
    methods: ["notify.teams."], staysOn: ["notify.teams.status", "notify.teams.set", "notify.teams.options", "notify.teams.inbound", "notify.teams.setOutgoing"], panels: ["teams"],
  }),
  def({ id: "cli", group: "connect", defaultOn: false, store: "own", policy: policyAllowsCli, methods: ["cli."], staysOn: ["cli."], panels: ["cli"] }),

  def({
    id: "localModel", group: "models", policy: policyAllowsLocalModel, methods: ["localModel."],
    // The built-in model only: a local server that is already set up still warms and keeps its context size.
    staysOn: ["localModel.state", "localModel.setSettings", "localModel.pausePack", "localModel.removePack", "localModel.ollamaPullStop", "localModel.warm", "localModel.ollamaContext"],
    settings: ["local-model"],
  }),
  def({ id: "knowledgePacks", group: "models", projectScoped: true, methods: ["packs."], staysOn: ["packs.list"], settings: ["packs"] }),
  def({ id: "artifacts", group: "models", projectScoped: true, methods: ["artifact."], staysOn: ["artifact.delete", "artifact.probeCanary"], tools: ["artifacts"] }),
  def({ id: "artifactScripts", group: "models", defaultOn: false, needs: "artifacts" }),

  // The policy's a2aPublish covers publishing only, not the remote agents a person uses, so it does not lock this switch.
  def({
    id: "a2a", group: "advanced", defaultOn: false, methods: ["a2aPublish.", "agents.testA2a", "agents.saveA2a", "agents.setA2aKey", "agents.removeA2a"],
    staysOn: ["a2aPublish.status", "a2aPublish.revokeKey", "a2aPublish.removeAgent", "agents.removeA2a"], panels: ["publish"],
  }),
  def({ id: "groupChat", group: "advanced", defaultOn: false, methods: ["group."], commands: ["group"] }),
  def({ id: "router", group: "advanced", defaultOn: false, methods: ["routing."], staysOn: ["routing.get", "routing.cancel"] }),
  def({ id: "vectorMap", group: "advanced", defaultOn: false, methods: ["knowledge.vectorMap", "knowledge.probe"] }),
];

export type FeatureId = (typeof LIST)[number]["id"];
export type Feature = Omit<FeatureDef, "id" | "needs"> & { id: FeatureId; needs?: FeatureId };

/** Every feature, in the order of the Features page. */
export const FEATURES = LIST as readonly Feature[];
export const FEATURE_IDS = FEATURES.map((f) => f.id) as [FeatureId, ...FeatureId[]];

const BY_ID = new Map<string, Feature>(FEATURES.map((f) => [f.id, f]));
export const isFeatureId = (id: string): id is FeatureId => BY_ID.has(id);
export const featureById = (id: FeatureId): Feature => BY_ID.get(id)!;

/** RPC name groups with no switch: chats, settings, safety, sign-in and the parts every other one needs. Never refused by a switch. */
export const NEVER_OFF_GROUPS: readonly string[] = [
  "core", "features", "policy", "permissions", "permission", "audit", "guards", "ramguard", "network", "ui", "keychain", "shell", "device", "ops",
  "conversation", "project", "projectFile", "events", "chat", "chatQueue", "run", "runs", "multi", "pipeline", "parallel", "hub", "question", "approvals", "consent", "fallback", "draft", "inbox", "composer", "context", "memory",
  "agents", "agentPresets", "disciplines", "autoModel", "modelSlots", "provider", "providers", "queue", "usage", "perf", "prices", "improve",
  "tools", "mcp", "mcpCatalog", "mcpClients", "extensions", "hostAddins", "hostApps", "skills", "recipe",
  "changeset", "checks", "report", "issues", "clash", "drawings", "ocr", "tables", "knowledge", "health", "models", "aps", "microsoft", "chatgpt",
];

const matches = (pattern: string, method: string) => (pattern.endsWith(".") ? method.startsWith(pattern) : method === pattern);
const listed = (patterns: readonly string[], method: string) => patterns.some((p) => matches(p, method));

/** The feature a method belongs to (the longest match, so a part wins over its parent); undefined: the method has no switch. */
export function featureOfMethod(method: string): FeatureId | undefined {
  let best: { id: FeatureId; length: number } | undefined;
  for (const f of FEATURES) for (const p of f.methods) if (matches(p, method) && p.length > (best?.length ?? 0)) best = { id: f.id, length: p.length };
  return best?.id;
}

/** What decides a feature. A layer that is left out does not limit. */
export interface FeatureContext {
  policy: ItPolicy;
  /** The person's role; undefined when no roles file is in force. */
  role?: PersonRole;
  /** The Owner's team-wide off list (FT12). Ids this version does not know are ignored, as in `project`. */
  team?: readonly string[];
  /** The project's off list (FT11); counts only for `projectScoped` features. */
  project?: readonly string[];
  /** The user's switches, from features.json and the features' own settings; an absent one is not decided. */
  user?: Partial<Record<FeatureId, boolean>>;
}

export type FeatureLock = "policy" | "role" | "parent" | "project";
export interface FeatureState {
  on: boolean;
  /** Why the user's switch cannot turn it on. Absent when the user (or the default) decides. */
  lockedBy?: FeatureLock;
  /** With "policy": whom to ask, when the policy says so. */
  contact?: string;
  /** With "role": the lowest role that may have it; absent when the Owner turned it off for the team. */
  minRole?: PersonRole;
}

/** The IT policy's answer for one feature: its own field, else its entry in `features` (FT10). */
export function policyAllowsFeature(id: FeatureId, p: ItPolicy): boolean {
  return (featureById(id).policy?.(p) ?? true) && (p.features as Record<string, string> | undefined)?.[id] !== "off";
}

/** Where a policy lock keeps less than `staysOn`: no service behind learning asks the policy, so only reading its settings answers. */
const POLICY_STAYS: Partial<Record<FeatureId, readonly string[]>> = { learning: ["learning.settings"] };

const RANK: Record<PersonRole, number> = { viewer: 0, member: 1, lead: 2, owner: 3 };

export function resolveFeature(id: FeatureId, c: FeatureContext): FeatureState {
  const f = featureById(id);
  if (!policyAllowsFeature(id, c.policy)) return { on: false, lockedBy: "policy", ...(c.policy.contact ? { contact: c.policy.contact } : {}) };
  if (f.minRole && c.role && RANK[c.role] < RANK[f.minRole]) return { on: false, lockedBy: "role", minRole: f.minRole };
  if (c.team?.includes(id)) return { on: false, lockedBy: "role" };
  if (f.needs && !resolveFeature(f.needs, c).on) return { on: false, lockedBy: "parent" };
  if (f.projectScoped && c.project?.includes(id)) return { on: false, lockedBy: "project" };
  return { on: c.user?.[id] ?? f.defaultOn };
}

/**
 * The feature that refuses a method now, with its state; undefined when the method may run. A part that
 * is off because of its parent is judged by the parent's `staysOn`.
 */
export function featureRefusing(method: string, stateOf: (id: FeatureId) => FeatureState): { id: FeatureId; state: FeatureState } | undefined {
  let id = featureOfMethod(method);
  while (id) {
    const state = stateOf(id);
    if (state.on) return undefined;
    const f = featureById(id);
    if (state.lockedBy !== "parent") return listed((state.lockedBy === "policy" ? POLICY_STAYS[id] : undefined) ?? f.staysOn, method) ? undefined : { id, state };
    id = f.needs;
  }
  return undefined;
}

/** The error text for a feature the user turned off (the UI translates it, as POLICY_OFF_MESSAGE). */
export const FEATURE_OFF_MESSAGE = "Turned off in Settings → Features.";

/** Why a feature is off, for the Core's `forbidden` error. */
export function featureOffMessage(state: FeatureState): string {
  if (state.lockedBy === "policy") return POLICY_OFF_MESSAGE;
  if (state.lockedBy === "role") return state.minRole ? `${state.minRole[0]!.toUpperCase()}${state.minRole.slice(1)} only` : "Turned off for the team by its Owner.";
  if (state.lockedBy === "project") return "Turned off for this project.";
  return FEATURE_OFF_MESSAGE;
}

/** One row of `features.get`. `user`: the user's own switch, when decided, also while a lock hides it. */
export interface FeatureRow extends FeatureState {
  id: FeatureId;
  user?: boolean;
}

/** `features.get` and `features.set`: every feature, in the order of FEATURES. */
export interface FeaturesState {
  features: FeatureRow[];
}
