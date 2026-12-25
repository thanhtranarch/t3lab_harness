import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  capMode,
  decidePermission,
  DEFAULT_PERMISSION_SETTINGS,
  offersRemember,
  DEFAULT_PERMISSION_MODE,
  parsePermissionMode,
  parsePolicyMode,
  parseWeakModelSetting,
  policyMaxMode,
  resolveMode,
  PermissionRuleInputSchema,
  promptRuleExpiry,
  ruleOff,
  TOOL_RISKS,
  type PermissionCall,
  type PermissionDecision,
  type PermissionMode,
  type UserPermissionMode,
  type PermissionPolicy,
  type PermissionRule,
  type PermissionRuleInput,
  type PermissionSettings,
  type PermissionVerdict,
  type ToolInfo,
  type ToolRisk,
  type WeakModelSetting,
} from "@t3lab/protocol";
import { ulid } from "ulid";

interface Pending {
  conversationId: string;
  toolId: string;
  projectId?: string | null;
  risk: ToolRisk;
  /** Answered once only (a remote caller's request): no rule is stored from the answer. */
  once?: boolean;
  /** The call asks every time (alwaysAsks): no rule is stored from the answer. */
  alwaysAsk?: boolean;
  resolve: (d: PermissionDecision) => void;
}

/** A rule edit that cannot be saved, shown as is. */
export class PermissionRuleError extends Error {}

export interface PermissionEngineOptions {
  /** permissions.json in the data folder; missing keeps rules in memory (tests). */
  file?: string;
  /** policy.json: the IT policy hook (v2). Read once at start when the file exists. */
  policyFile?: string;
  /** A policy given directly (tests). */
  policy?: PermissionPolicy;
  /**
   * The version(s) of the Revit / AutoCAD add-in a tool id belongs to, as running now; undefined for
   * other tools and when the add-in is not running. Approval-card rules for add-in tools keep it (question 24).
   */
  addinVersion?: (toolId: string) => string | undefined;
  /** The clock (tests). */
  now?: () => number;
}

/**
 * Decides whether a tool call may run (section 9.3): risk classes, stored rules (allow / ask / deny
 * per tool or class, scoped to global, project or chat, with an optional argument pattern) and the
 * mode per chat. Rules and modes are kept in permissions.json; every change is the user's (UI token
 * only). "Allow for this chat" and "Always allow in this project" on an approval card store a rule too.
 */
export class PermissionEngine {
  private data: PermissionSettings = structuredClone(DEFAULT_PERMISSION_SETTINGS);
  private readonly pending = new Map<string, Pending>();
  policy: PermissionPolicy;
  private projectCap?: (policy: PermissionPolicy, projectId: string) => PermissionPolicy;

  constructor(private readonly o: PermissionEngineOptions = {}) {
    this.policy = o.policy ?? readPolicy(o.policyFile);
    if (o.file && existsSync(o.file)) {
      try {
        const { settings, migrated } = parseSettings(JSON.parse(readFileSync(o.file, "utf8")));
        this.data = settings;
        // Old mode ids are written back as the new ones ("auto-approve" as "auto", "ask" as "accept-edits").
        if (migrated) this.save();
      } catch (err) {
        console.error(`[core] ${o.file} not loaded: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  get file(): string | undefined {
    return this.o.file;
  }

  /** A new IT policy cap (the policy file changed). Chats keep their mode; the cap applies at each decision. */
  setPolicy(policy: PermissionPolicy): void {
    this.policy = policy;
  }

  /** A narrower cap inside one project (the project's people, RL07). */
  setProjectCap(cap: (policy: PermissionPolicy, projectId: string) => PermissionPolicy): void {
    this.projectCap = cap;
  }

  /** The cap in force for a call or chat of this project. */
  policyFor(projectId?: string | null): PermissionPolicy {
    return projectId && this.projectCap ? this.projectCap(this.policy, projectId) : this.policy;
  }

  /** The settings; each rule that does not count now says why in `off`. */
  settings(): PermissionSettings {
    return { ...structuredClone(this.data), rules: this.rules() };
  }

  rules(): PermissionRule[] {
    const now = this.now();
    return this.data.rules.map((r) => {
      const off = ruleOff(r, now, this.o.addinVersion);
      return { ...structuredClone(r), ...(off ? { off } : {}) };
    });
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  /** The rules that count now: an approval-card rule past its 30 days, or made for another add-in version, does not. */
  private live(): PermissionSettings {
    const now = this.now();
    return { ...this.data, rules: this.data.rules.filter((r) => !ruleOff(r, now, this.o.addinVersion)) };
  }

  /** The chat's mode (its own, its project's default, the default) after the policy cap. */
  mode(conversationId?: string, projectId?: string | null): PermissionMode {
    return capMode(resolveMode(this.data, conversationId, projectId), this.policyFor(projectId));
  }

  decide(call: PermissionCall): PermissionVerdict {
    return decidePermission(call, this.live(), this.policyFor(call.projectId));
  }

  /** Kept for callers that only need yes / no: true unless the call would run without asking. */
  needsAsk(conversationId: string, tool: ToolInfo, extra: Partial<PermissionCall> = {}): boolean {
    return this.decide({ toolId: tool.id, server: tool.server, name: tool.name, risk: tool.risk, conversationId, ...(tool.staged ? { staged: true } : {}), ...(tool.selfApproval ? { selfApproval: true } : {}), ...extra }).decision !== "allow";
  }

  addRule(input: PermissionRuleInput, source: PermissionRule["source"] = "user"): PermissionRule {
    const r = this.check(input);
    const now = this.now();
    // An approval-card rule counts for 30 days, and for an add-in tool only while the same add-in version runs (question 24).
    const addin = source === "prompt" && r.tool ? this.o.addinVersion?.(r.tool) : undefined;
    const rule: PermissionRule = {
      id: `rule_${ulid()}`, ...r, source, createdAt: new Date(now).toISOString(),
      ...(source === "prompt" ? { expiresAt: promptRuleExpiry(now) } : {}), ...(addin !== undefined ? { addinVersion: addin } : {}),
    };
    // Approval-card rules past their 30 days are dropped when a new one is stored.
    this.data.rules = this.data.rules.filter((x) => ruleOff(x, now) !== "expired");
    this.data.rules.push(rule);
    this.save();
    return structuredClone(rule);
  }

  updateRule(id: string, input: PermissionRuleInput): PermissionRule {
    const i = this.data.rules.findIndex((r) => r.id === id);
    if (i < 0) throw new PermissionRuleError("Rule not found");
    const old = this.data.rules[i]!;
    // Edited in Settings, so it is the user's rule now (the destructive guard counts on it).
    const rule: PermissionRule = { id, ...this.check(input), source: "user", createdAt: old.createdAt };
    this.data.rules[i] = rule;
    this.save();
    return structuredClone(rule);
  }

  deleteRule(id: string): boolean {
    const n = this.data.rules.length;
    this.data.rules = this.data.rules.filter((r) => r.id !== id);
    if (this.data.rules.length === n) return false;
    this.save();
    return true;
  }

  /**
   * The default mode, a chat's own mode or a project's default (null clears a chat's or project's
   * own mode). A mode looser than the policy is refused.
   */
  setMode(mode: UserPermissionMode | null, conversationId?: string, projectId?: string): PermissionSettings {
    const cap = this.policyFor(projectId);
    if (mode && capMode(mode, cap) !== mode) throw new PermissionRuleError(cap.roleCap ? "Member only" : `The IT policy allows at most "${policyMaxMode(cap)}".`);
    if (conversationId) {
      if (mode) this.data.chatModes[conversationId] = mode;
      else delete this.data.chatModes[conversationId];
    } else if (projectId) {
      if (mode) this.data.projectModes[projectId] = mode;
      else delete this.data.projectModes[projectId];
    } else {
      if (!mode) throw new PermissionRuleError("The default mode cannot be empty.");
      this.data.mode = mode;
    }
    this.save();
    return this.settings();
  }

  /**
   * Writes from a weak model (question 29): the eval threshold under which a model's writes always
   * preview and ask, Auto included. null turns it off.
   */
  setWeakModels(setting: (Partial<WeakModelSetting> & { minAccuracy: number }) | null): PermissionSettings {
    if (setting === null) delete this.data.weakModels;
    else {
      const parsed = parseWeakModelSetting(setting);
      if (!parsed) throw new PermissionRuleError("The threshold is a share from 0 to 1 (for example 0.8 for 80%).");
      this.data.weakModels = parsed;
    }
    this.save();
    return this.settings();
  }

  /** Creates a request; the returned promise settles when the user answers or the run is cancelled. */
  ask(conversationId: string, toolId: string, signal?: AbortSignal, info: { projectId?: string | null; risk?: ToolRisk; once?: boolean; alwaysAsk?: boolean } = {}): { requestId: string; decision: Promise<PermissionDecision> } {
    const requestId = `perm_${ulid()}`;
    const decision = new Promise<PermissionDecision>((resolve) => {
      // A run that is already cancelled gets its answer now: an abort event never fires again.
      if (signal?.aborted) return resolve("deny");
      const onAbort = () => void this.respond(requestId, "deny");
      this.pending.set(requestId, {
        conversationId, toolId, projectId: info.projectId ?? null, risk: info.risk ?? "write", ...(info.once ? { once: true } : {}), ...(info.alwaysAsk ? { alwaysAsk: true } : {}),
        resolve: (d) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(d);
        },
      });
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    return { requestId, decision };
  }

  /**
   * The user's answer. "Allow for this chat" and "Always allow in this project" store a rule for the
   * tool, except for calls that ask every time (destructive, execute, network, file-level host tools,
   * MCP tools without annotations, ACP other / move): those count as Allow once.
   * `from` "device": a phone cannot store a project rule (only the desktop edits rules); it counts as Allow once.
   */
  respond(requestId: string, decision: PermissionDecision, from: "ui" | "device" = "ui"): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    this.pending.delete(requestId);
    let d = decision;
    if ((d === "allow_conversation" || d === "allow_project") && (!offersRemember(p.risk, p.alwaysAsk) || p.once)) d = "allow_once";
    if (d === "allow_project" && (from === "device" || !p.projectId)) d = "allow_once";
    if (d === "allow_conversation") this.addRule({ effect: "allow", scope: "chat", conversationId: p.conversationId, tool: p.toolId }, "prompt");
    if (d === "allow_project") this.addRule({ effect: "allow", scope: "project", projectId: p.projectId!, tool: p.toolId }, "prompt");
    p.resolve(d);
    return true;
  }

  private check(input: PermissionRuleInput): Omit<PermissionRule, "id" | "source" | "createdAt"> {
    const parsed = PermissionRuleInputSchema.safeParse(input);
    if (!parsed.success) throw new PermissionRuleError(parsed.error.issues.map((i) => i.message).join("; "));
    const r = parsed.data;
    return {
      effect: r.effect,
      scope: r.scope,
      ...(r.scope === "project" ? { projectId: r.projectId! } : {}),
      ...(r.scope === "chat" ? { conversationId: r.conversationId! } : {}),
      ...(r.tool ? { tool: r.tool } : {}),
      ...(r.risk ? { risk: r.risk } : {}),
      ...(r.arg ? { arg: r.arg } : {}),
      ...(r.note ? { note: r.note } : {}),
    };
  }

  private save(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, ...this.data }, null, 1));
    renameSync(tmp, this.o.file);
  }
}

/**
 * Reads permissions.json leniently: a broken rule or mode is dropped, not fatal. Old mode ids are read
 * as the new ones ("auto-approve" and "auto-writes" as Auto, "ask" and "read-only" as Accept edits);
 * `migrated` says the file should be written again.
 */
export function parseSettings(raw: unknown): { settings: PermissionSettings; migrated: boolean } {
  const o = (raw ?? {}) as Partial<Record<keyof PermissionSettings, unknown>>;
  let migrated = false;
  const one = (v: unknown): UserPermissionMode | undefined => {
    const m = parsePermissionMode(v);
    if (m && m !== v) migrated = true;
    return m;
  };
  const modes = (rec: unknown): Record<string, UserPermissionMode> => {
    const out: Record<string, UserPermissionMode> = {};
    if (rec && typeof rec === "object") for (const [k, v] of Object.entries(rec)) {
      const m = one(v);
      if (m) out[k] = m;
    }
    return out;
  };
  const mode = one(o.mode);
  const chatModes = modes(o.chatModes);
  const projectModes = modes(o.projectModes);
  const rules: PermissionRule[] = [];
  for (const r of Array.isArray(o.rules) ? o.rules : []) {
    if (!r || typeof r !== "object" || typeof r.id !== "string") continue;
    if (!["allow", "ask", "deny"].includes(r.effect) || !["global", "project", "chat"].includes(r.scope)) continue;
    if (r.risk && !TOOL_RISKS.includes(r.risk)) continue;
    if (!r.tool && !r.risk) continue;
    const prompt = r.source === "prompt";
    // An approval-card rule stored before rules expired (question 24) counts 30 days from when it was made.
    const made = Date.parse(r.createdAt);
    const expiresAt = prompt ? (typeof r.expiresAt === "string" && !Number.isNaN(Date.parse(r.expiresAt)) ? r.expiresAt : promptRuleExpiry(Number.isNaN(made) ? Date.now() : made)) : undefined;
    const { off: _off, expiresAt: _e, addinVersion, ...rest } = r;
    rules.push({ ...rest, source: prompt ? "prompt" : "user", ...(expiresAt ? { expiresAt } : {}), ...(prompt && typeof addinVersion === "string" ? { addinVersion } : {}) });
  }
  const weakModels = parseWeakModelSetting(o.weakModels);
  return { settings: { mode: mode ?? DEFAULT_PERMISSION_MODE, chatModes, projectModes, rules, ...(weakModels ? { weakModels } : {}) }, migrated };
}

function readPolicy(file?: string): PermissionPolicy {
  if (!file || !existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { maxMode?: unknown; autoApprove?: unknown };
    // The policy's own levels: its old "ask" and "read-only" stay as strict as they were.
    const m = parsePolicyMode(raw.maxMode);
    return { ...(m ? { maxMode: m } : {}), ...(raw.autoApprove === "off" || raw.autoApprove === "on" ? { autoApprove: raw.autoApprove } : {}), source: file };
  } catch {
    // A broken policy file is the strictest policy: Read-only.
    return { maxMode: "read-only", source: file };
  }
}
