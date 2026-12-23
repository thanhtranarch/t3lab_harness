import { existsSync, readFileSync } from "node:fs";
import { join, win32 } from "node:path";
import {
  parseItPolicy,
  policyAllowsA2aPublish,
  policyAllowsWebConnector,
  policyAllowsAgent,
  policyAllowsCatalogEntry,
  policyAllowsCli,
  policyAllowsCloudAccount,
  policyAllowsCloudFallback,
  policyAllowsExtensions, policyAllowsUserTools, policyAllowsCodeMode, policyAllowsDesktopControl,
  policyAllowsLan,
  policyAllowsRemote,
  policyAllowsTeamsPosts,
  policyAllowsTeamsAutoPost,
  policyAllowsTeamsInbound,
  policyAllowsAgentTeams,
  policyAllowsSchedules,
  policyManages,
  POLICY_OFF_MESSAGE,
  isLocalWhere,
  maskProxyUrl,
  type ItPolicy,
  type ItPolicyState,
  type PermissionPolicy,
  type ProviderAccount,
  type ProxySettings,
} from "@t3lab/protocol";

/** The refusal when a user tries to change an app id or tenant the policy sets. The UI translates it (coreErrors.ts). */
export const POLICY_APP_ID_MESSAGE = "The app for this sign-in is set by your organization.";

/** A call the IT policy does not allow. The server sends it as `forbidden`. */
export class PolicyError extends Error {
  readonly code = "forbidden" as const;
  constructor(message = POLICY_OFF_MESSAGE) {
    super(message);
  }
}

/**
 * The machine-wide policy file (docs/it-deployment.md). T3_POLICY_FILE replaces it in tests and
 * development only: the installed app (the Shell sets T3_PACKAGED=1) ignores it, so a user cannot
 * turn the IT policy off with an environment variable. Windows: %ProgramData%\T3Lab\policy.json.
 * macOS: /Library/Application Support/T3Lab/policy.json. Linux and others: /etc/t3lab/policy.json.
 */
export function machinePolicyPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (env.T3_POLICY_FILE && env.T3_PACKAGED !== "1") return env.T3_POLICY_FILE;
  if (platform === "win32") return win32.join(env.ProgramData || env.PROGRAMDATA || env.ALLUSERSPROFILE || "C:\\ProgramData", "T3Lab", "policy.json");
  if (platform === "darwin") return "/Library/Application Support/T3Lab/policy.json";
  return "/etc/t3lab/policy.json";
}

/** Reads one file: undefined when it is not there. A file that exists but cannot be read is broken (locked). */
function readOne(file: string, source: "machine" | "user"): ItPolicyState | undefined {
  if (!existsSync(file)) return undefined;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    text = `\u0000${err instanceof Error ? err.message : String(err)}`;
  }
  const r = parseItPolicy(text);
  return { policy: r.policy, source, file, ...(r.error ? { error: r.error } : {}), managed: policyManages(r.policy) };
}

/** The machine file when it is there (it wins), else the per-user file in the data folder, else no policy. */
export function loadItPolicy(files: { machine?: string | null; user?: string | null }): ItPolicyState {
  const m = files.machine ? readOne(files.machine, "machine") : undefined;
  if (m) return m;
  const u = files.user ? readOne(files.user, "user") : undefined;
  return u ?? { policy: {}, source: "none", managed: false };
}

/** A policy given as a state or as a bare policy object (tests). */
export function toPolicyState(state?: ItPolicyState | ItPolicy): ItPolicyState {
  return !state ? { policy: {}, source: "none", managed: false } : "source" in state ? state : { policy: state, source: "machine", managed: policyManages(state) };
}

/** The fields whose value differs between two policies (for the log). */
export function changedPolicyFields(a: ItPolicyState, b: ItPolicyState): string[] {
  const keys = new Set([...Object.keys(a.policy), ...Object.keys(b.policy)]) as Set<keyof ItPolicy>;
  const out: string[] = [...keys].filter((k) => JSON.stringify(a.policy[k]) !== JSON.stringify(b.policy[k]));
  if (a.source !== b.source || a.file !== b.file) out.push("(source)");
  if (a.error !== b.error) out.push("(error)");
  return out;
}

/**
 * The policy in force, with the checks each feature asks. Read at start and again whenever a policy
 * file changes (PolicyWatcher): every check reads the current state, and listeners stop what the new
 * policy turns off.
 */
export class OrgPolicy {
  private current: ItPolicyState;
  private readonly listeners = new Set<(next: ItPolicyState, prev: ItPolicyState) => void | Promise<void>>();

  constructor(state?: ItPolicyState | ItPolicy) {
    this.current = toPolicyState(state);
    if (this.current.error) console.error(`[core] The IT policy ${this.current.file ?? ""} is broken, so everything it can turn off is off: ${this.current.error}`);
  }

  get state(): ItPolicyState {
    return this.current;
  }

  /** The state for the UI (`policy.get` and the push): a password in the policy's proxy address shows as ••••. */
  get uiState(): ItPolicyState {
    const proxy = this.current.policy.proxy;
    if (!proxy?.url) return this.current;
    return { ...this.current, policy: { ...this.current.policy, proxy: { ...proxy, url: maskProxyUrl(proxy.url) } } };
  }

  /** Called after each change, in the order added; awaited one after the other. */
  onChange(listener: (next: ItPolicyState, prev: ItPolicyState) => void | Promise<void>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Puts a new policy in force and runs the listeners. Returns the changed fields (empty: nothing
   * changed, nothing run). A listener that fails is logged; the others still run.
   */
  async update(next: ItPolicyState | ItPolicy): Promise<string[]> {
    const state = toPolicyState(next);
    const prev = this.current;
    const changed = changedPolicyFields(prev, state);
    if (!changed.length) return [];
    this.current = state;
    console.error(`[core] The IT policy changed (${state.file ?? state.source}): ${changed.join(", ")}`);
    if (state.error) console.error(`[core] The IT policy ${state.file ?? ""} is broken, so everything it can turn off is off: ${state.error}`);
    for (const l of [...this.listeners]) {
      try {
        await l(state, prev);
      } catch (err) {
        console.error(`[core] Applying the IT policy change failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return changed;
  }

  get policy(): ItPolicy {
    return this.state.policy;
  }

  /** The permission mode cap for the PermissionEngine (9.3): maxMode, and autoApprove "off" (cap at Accept edits). */
  permissionPolicy(): PermissionPolicy {
    return { ...(this.policy.maxMode ? { maxMode: this.policy.maxMode } : {}), ...(this.policy.autoApprove ? { autoApprove: this.policy.autoApprove } : {}), ...(this.state.file ? { source: this.state.file } : {}) };
  }

  remote(): boolean {
    return policyAllowsRemote(this.policy);
  }
  lan(): boolean {
    return policyAllowsLan(this.policy);
  }
  /** Posting cards to a Microsoft Teams channel (notify.teams.*). */
  teamsPosts(): boolean {
    return policyAllowsTeamsPosts(this.policy);
  }
  /** Publishing agents over A2A (9.8). */
  a2aPublish(): boolean {
    return policyAllowsA2aPublish(this.policy);
  }
  /** The web connector (Connections → Desktop remote; roadmap F.6.3). */
  webConnector(): boolean {
    return policyAllowsWebConnector(this.policy);
  }
  cli(): boolean {
    return policyAllowsCli(this.policy);
  }
  /** Scheduled checks may run (roadmap/j-scheduled-checks.md J.3.4 #1). */
  schedules(): boolean {
    return policyAllowsSchedules(this.policy);
  }
  /** Posting to Teams without a click (teamsAutoPost and teamsPosts are not "off"; the schedule's or project's own switch, off by default, decides). */
  teamsAutoPost(): boolean {
    return policyAllowsTeamsAutoPost(this.policy);
  }
  /** Questions from a Teams channel (teamsInbound and teamsPosts are not "off"). */
  teamsInbound(): boolean {
    return policyAllowsTeamsInbound(this.policy);
  }

  /** Agent teams may be made and used (agentTeams is not "off"). Reading them stays allowed. */
  agentTeams(): boolean {
    return policyAllowsAgentTeams(this.policy);
  }
  extensions(): boolean {
    return policyAllowsExtensions(this.policy);
  }
  userTools(): boolean {
    return policyAllowsUserTools(this.policy);
  }
  /** Agents may see the screen and use the mouse and keyboard (desktopControl is not "off"). */
  desktopControl(): boolean {
    return policyAllowsDesktopControl(this.policy);
  }
  /** CLI mode may run tools from scripts (Code Mode). */
  codeMode(): boolean {
    return policyAllowsCodeMode(this.policy);
  }
  agent(id: string): boolean {
    return policyAllowsAgent(this.policy, id);
  }
  /** externalAgents is not "off": some external agent may run, so new remote agents may be added (an allow-list still decides which run). */
  someExternalAgent(): boolean {
    return this.policy.externalAgents !== "off";
  }
  catalogEntry(id: string): boolean {
    return policyAllowsCatalogEntry(this.policy, id);
  }
  /** Local servers and the offline mock are always allowed; cloud accounts by kind or id. */
  account(a: Pick<ProviderAccount, "id" | "kind" | "where">): boolean {
    if (a.kind === "mock" || isLocalWhere(a.where)) return true;
    return policyAllowsCloudAccount(this.policy, a);
  }
  cloudFallback(): boolean {
    return policyAllowsCloudFallback(this.policy);
  }
  /** The proxy the policy sets (Settings → Network is managed), or undefined. */
  proxy(): ProxySettings | undefined {
    return this.policy.proxy;
  }

  /** The company's Entra app and tenant for the Microsoft 365 sign-in, as far as the policy sets them. */
  microsoftApp(): { clientId: string | undefined; tenant: string | undefined } {
    return { clientId: this.policy.microsoftClientId, tenant: this.policy.microsoftTenant };
  }
  /** The company's APS app for the Autodesk sign-in, when the policy sets it. */
  apsClientId(): string | undefined {
    return this.policy.apsClientId;
  }

  /** Throws PolicyError when `allowed` is false. */
  require(allowed: boolean): void {
    if (!allowed) throw new PolicyError();
  }
}

/** The per-user policy.json in the data folder (the v1 hook, still read when there is no machine file). */
export const userPolicyPath = (dataDir: string): string => join(dataDir, "policy.json");
