import { existsSync, readFileSync } from "node:fs";
import { join, win32 } from "node:path";
import {
  parseItPolicy,
  policyAllowsA2aPublish,
  policyAllowsAgent,
  policyAllowsCatalogEntry,
  policyAllowsCli,
  policyAllowsCloudAccount,
  policyAllowsCloudFallback,
  policyAllowsExtensions, policyAllowsUserTools,
  policyAllowsLan,
  policyAllowsRemote,
  policyManages,
  POLICY_OFF_MESSAGE,
  isLocalWhere,
  type ItPolicy,
  type ItPolicyState,
  type PermissionPolicy,
  type ProviderAccount,
} from "@t3lab/protocol";

/** A call the IT policy does not allow. The server sends it as `forbidden`. */
export class PolicyError extends Error {
  readonly code = "forbidden" as const;
  constructor(message = POLICY_OFF_MESSAGE) {
    super(message);
  }
}

/**
 * The machine-wide policy file (docs/it-deployment.md). T3_POLICY_FILE replaces it (tests and
 * development). Windows: %ProgramData%\T3Lab\policy.json. macOS: /Library/Application Support/T3Lab/policy.json.
 * Linux and others: /etc/t3lab/policy.json.
 */
export function machinePolicyPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (env.T3_POLICY_FILE) return env.T3_POLICY_FILE;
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

/** The policy in force, read once at start, with the checks each feature asks. */
export class OrgPolicy {
  readonly state: ItPolicyState;

  constructor(state?: ItPolicyState | ItPolicy) {
    this.state = !state ? { policy: {}, source: "none", managed: false } : "source" in state ? state : { policy: state, source: "machine", managed: policyManages(state) };
    if (this.state.error) console.error(`[core] The IT policy ${this.state.file ?? ""} is broken, so everything it can turn off is off: ${this.state.error}`);
  }

  get policy(): ItPolicy {
    return this.state.policy;
  }

  /** The permission mode cap for the PermissionEngine (9.3). */
  permissionPolicy(): PermissionPolicy {
    return { ...(this.policy.maxMode ? { maxMode: this.policy.maxMode } : {}), ...(this.state.file ? { source: this.state.file } : {}) };
  }

  remote(): boolean {
    return policyAllowsRemote(this.policy);
  }
  lan(): boolean {
    return policyAllowsLan(this.policy);
  }
  /** Publishing agents over A2A (9.8). */
  a2aPublish(): boolean {
    return policyAllowsA2aPublish(this.policy);
  }
  cli(): boolean {
    return policyAllowsCli(this.policy);
  }
  extensions(): boolean {
    return policyAllowsExtensions(this.policy);
  }
  userTools(): boolean {
    return policyAllowsUserTools(this.policy);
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

  /** Throws PolicyError when `allowed` is false. */
  require(allowed: boolean): void {
    if (!allowed) throw new PolicyError();
  }
}

/** The per-user policy.json in the data folder (the v1 hook, still read when there is no machine file). */
export const userPolicyPath = (dataDir: string): string => join(dataDir, "policy.json");
