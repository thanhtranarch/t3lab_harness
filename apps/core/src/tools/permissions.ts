import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  capMode,
  decidePermission,
  DEFAULT_PERMISSION_SETTINGS,
  offersRemember,
  PermissionModeSchema,
  PermissionRuleInputSchema,
  TOOL_RISKS,
  type PermissionCall,
  type PermissionDecision,
  type PermissionMode,
  type PermissionPolicy,
  type PermissionRule,
  type PermissionRuleInput,
  type PermissionSettings,
  type PermissionVerdict,
  type ToolInfo,
  type ToolRisk,
} from "@t3lab/protocol";
import { ulid } from "ulid";

interface Pending {
  conversationId: string;
  toolId: string;
  projectId?: string | null;
  risk: ToolRisk;
  /** Answered once only (a remote caller's request): no rule is stored from the answer. */
  once?: boolean;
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

  constructor(private readonly o: PermissionEngineOptions = {}) {
    this.policy = o.policy ?? readPolicy(o.policyFile);
    if (o.file && existsSync(o.file)) {
      try {
        this.data = parseSettings(JSON.parse(readFileSync(o.file, "utf8")));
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

  settings(): PermissionSettings {
    return structuredClone(this.data);
  }

  rules(): PermissionRule[] {
    return structuredClone(this.data.rules);
  }

  /** The chat's mode after the policy cap. */
  mode(conversationId?: string): PermissionMode {
    return capMode((conversationId && this.data.chatModes[conversationId]) || this.data.mode, this.policy);
  }

  decide(call: PermissionCall): PermissionVerdict {
    return decidePermission(call, this.data, this.policy);
  }

  /** Kept for callers that only need yes / no: true unless the call would run without asking. */
  needsAsk(conversationId: string, tool: ToolInfo, extra: Partial<PermissionCall> = {}): boolean {
    return this.decide({ toolId: tool.id, server: tool.server, name: tool.name, risk: tool.risk, conversationId, ...(tool.staged ? { staged: true } : {}), ...(tool.selfApproval ? { selfApproval: true } : {}), ...extra }).decision !== "allow";
  }

  addRule(input: PermissionRuleInput, source: PermissionRule["source"] = "user"): PermissionRule {
    const r = this.check(input);
    const rule: PermissionRule = { id: `rule_${ulid()}`, ...r, source, createdAt: new Date().toISOString() };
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

  /** The default mode, or a chat's own mode (null clears it). A mode looser than the policy is refused. */
  setMode(mode: PermissionMode | null, conversationId?: string): PermissionSettings {
    if (mode && capMode(mode, this.policy) !== mode) throw new PermissionRuleError(`The IT policy allows at most "${this.policy.maxMode}".`);
    if (conversationId) {
      if (mode) this.data.chatModes[conversationId] = mode;
      else delete this.data.chatModes[conversationId];
    } else {
      if (!mode) throw new PermissionRuleError("The default mode cannot be empty.");
      this.data.mode = mode;
    }
    this.save();
    return this.settings();
  }

  /** Creates a request; the returned promise settles when the user answers or the run is cancelled. */
  ask(conversationId: string, toolId: string, signal?: AbortSignal, info: { projectId?: string | null; risk?: ToolRisk; once?: boolean } = {}): { requestId: string; decision: Promise<PermissionDecision> } {
    const requestId = `perm_${ulid()}`;
    const decision = new Promise<PermissionDecision>((resolve) => {
      this.pending.set(requestId, { conversationId, toolId, projectId: info.projectId ?? null, risk: info.risk ?? "write", ...(info.once ? { once: true } : {}), resolve });
      signal?.addEventListener("abort", () => this.respond(requestId, "deny"), { once: true });
    });
    return { requestId, decision };
  }

  /**
   * The user's answer. "Allow for this chat" and "Always allow in this project" store a rule for the
   * tool, except for classes that ask every time (destructive, execute): those count as Allow once.
   * `from` "device": a phone cannot store a project rule (only the desktop edits rules); it counts as Allow once.
   */
  respond(requestId: string, decision: PermissionDecision, from: "ui" | "device" = "ui"): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    this.pending.delete(requestId);
    let d = decision;
    if ((d === "allow_conversation" || d === "allow_project") && (!offersRemember(p.risk) || p.once)) d = "allow_once";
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

/** Reads permissions.json leniently: a broken rule is dropped, not fatal. */
function parseSettings(raw: unknown): PermissionSettings {
  const o = (raw ?? {}) as Partial<PermissionSettings>;
  const mode = PermissionModeSchema.safeParse(o.mode);
  const chatModes: Record<string, PermissionMode> = {};
  for (const [k, v] of Object.entries(o.chatModes ?? {})) if (PermissionModeSchema.safeParse(v).success) chatModes[k] = v as PermissionMode;
  const rules: PermissionRule[] = [];
  for (const r of Array.isArray(o.rules) ? o.rules : []) {
    if (!r || typeof r !== "object" || typeof r.id !== "string") continue;
    if (!["allow", "ask", "deny"].includes(r.effect) || !["global", "project", "chat"].includes(r.scope)) continue;
    if (r.risk && !TOOL_RISKS.includes(r.risk)) continue;
    if (!r.tool && !r.risk) continue;
    rules.push({ ...r, source: r.source === "prompt" ? "prompt" : "user" });
  }
  return { mode: mode.success ? mode.data : "ask", chatModes, rules };
}

function readPolicy(file?: string): PermissionPolicy {
  if (!file || !existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { maxMode?: unknown };
    const m = PermissionModeSchema.safeParse(raw.maxMode);
    return m.success ? { maxMode: m.data, source: file } : { source: file };
  } catch {
    // A broken policy file is the strictest policy: Read-only.
    return { maxMode: "read-only", source: file };
  }
}
