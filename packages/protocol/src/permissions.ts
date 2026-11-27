/**
 * Tool permissions (docs/architecture.md 9.3): risk classes, stored rules and modes. The
 * decision is a pure function, so the Core decides with it and Settings shows the same
 * "why was this allowed / asked" for every tool.
 */
import { z } from "zod";
import { RISK_LABEL, TOOL_RISKS, type ToolRisk } from "./tools.js";

export type PermissionEffect = "allow" | "ask" | "deny";
export type RuleScope = "global" | "project" | "chat";

/**
 * A stored rule. It matches a call when every part it sets matches: the tool (an id such as
 * `files__write`, or a glob such as `revit__*`), the risk class, and the argument pattern.
 */
export interface PermissionRule {
  id: string;
  effect: PermissionEffect;
  scope: RuleScope;
  /** For scope "project". */
  projectId?: string;
  /** For scope "chat". */
  conversationId?: string;
  /** Tool id or glob over tool ids. Missing: any tool (then `risk` says which). */
  tool?: string;
  /** Risk class the rule is for. Missing: any class. */
  risk?: ToolRisk;
  /** The named argument (a dotted path such as `path` or `category`) must match the glob. */
  arg?: { name: string; pattern: string };
  /** "user": made in Settings. "prompt": from an approval card (Allow for this chat / in this project). */
  source: "user" | "prompt";
  note?: string;
  createdAt: string;
}

/**
 * Modes per conversation (9.3), with a default for new chats.
 * ask: reads run, everything else asks (the default).
 * read-only: only reads run; every other call is denied.
 * auto-writes: "Auto-approve writes in project" (expert): `write` tools run without asking when the
 * chat has a project folder; destructive, execute and network still ask.
 */
export type PermissionMode = "ask" | "read-only" | "auto-writes";
export const PERMISSION_MODES: readonly PermissionMode[] = ["read-only", "ask", "auto-writes"];
export const MODE_LABEL: Record<PermissionMode, string> = {
  ask: "Ask",
  "read-only": "Read-only",
  "auto-writes": "Auto-approve writes in project",
};
export const MODE_HINT: Record<PermissionMode, string> = {
  ask: "Reads run. Every other tool asks first.",
  "read-only": "Only tools that read run. Every write, command and network call is denied.",
  "auto-writes": "Expert. Writes inside the project run without asking; destructive, execute and network tools still ask.",
};

/**
 * IT policy (v2, 12.2): a company file that can cap the modes. Only the hook exists now: the Core
 * reads `maxMode` from `policy.json` in the data folder if the file is there, and no mode can be
 * looser than it.
 */
export interface PermissionPolicy {
  maxMode?: PermissionMode;
  /** Where it came from, for Settings. */
  source?: string;
}

/** Strictness order: read-only < ask < auto-writes. */
const MODE_RANK: Record<PermissionMode, number> = { "read-only": 0, ask: 1, "auto-writes": 2 };

/** The stricter of a mode and the policy's cap. */
export function capMode(mode: PermissionMode, policy?: PermissionPolicy): PermissionMode {
  const max = policy?.maxMode;
  return max && MODE_RANK[mode] > MODE_RANK[max] ? max : mode;
}

export interface PermissionSettings {
  /** Default mode for chats that have none of their own. */
  mode: PermissionMode;
  /** Mode chosen in a chat. */
  chatModes: Record<string, PermissionMode>;
  rules: PermissionRule[];
}

export const DEFAULT_PERMISSION_SETTINGS: PermissionSettings = { mode: "ask", chatModes: {}, rules: [] };

/** One call as the decision sees it. */
export interface PermissionCall {
  toolId: string;
  /** `server.name` also matches rules written that way. */
  server?: string;
  name?: string;
  risk: ToolRisk;
  args?: unknown;
  conversationId?: string;
  projectId?: string | null;
  /** The chat has a project folder (auto-writes needs one). */
  inProject?: boolean;
  /** Only proposes: the change waits in a change set (5.8). */
  staged?: boolean;
  /** Asks the user itself or only proposes (Hub tools). */
  selfApproval?: boolean;
}

export interface PermissionVerdict {
  decision: PermissionEffect;
  reason: string;
  ruleId?: string;
  /** What decided it. guard: the destructive guard turned a rule's allow into ask. */
  source: "rule" | "mode" | "default" | "guard";
}

/** A glob as a RegExp: `**` any characters, `*` any except `/`, `?` one character, `{a,b}` either. Case and slash direction do not matter. */
export function globRegExp(glob: string): RegExp {
  let re = "";
  let depth = 0;
  const g = glob.replace(/\\/g, "/");
  for (let i = 0; i < g.length; i++) {
    const c = g[i]!;
    if (c === "*") {
      if (g[i + 1] === "*") {
        i++;
        if (g[i + 1] === "/") {
          // "**/" is zero or more folders.
          i++;
          re += "(?:.*/)?";
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "{" && g.indexOf("}", i) > i) {
      depth++;
      re += "(?:";
    } else if (c === "}" && depth > 0) {
      depth--;
      re += ")";
    } else if (c === "," && depth > 0) re += "|";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

export function globMatch(glob: string, value: string): boolean {
  return globRegExp(glob).test(value.replace(/\\/g, "/"));
}

const hasWildcard = (s: string) => /[*?]/.test(s);

function argValues(args: unknown, path: string): string[] | undefined {
  let v: unknown = args;
  for (const k of path.split(".")) {
    if (!v || typeof v !== "object") return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return [String(v)];
  if (Array.isArray(v)) {
    const out = v.filter((x) => typeof x === "string" || typeof x === "number").map(String);
    return out.length === v.length && out.length ? out : undefined;
  }
  return undefined;
}

/** True when the rule is about this call (scope, tool, risk and argument). */
export function ruleMatches(rule: PermissionRule, call: PermissionCall): boolean {
  if (rule.scope === "chat" && (!call.conversationId || rule.conversationId !== call.conversationId)) return false;
  if (rule.scope === "project" && (!call.projectId || rule.projectId !== call.projectId)) return false;
  if (rule.risk && rule.risk !== call.risk) return false;
  if (rule.tool) {
    const dotted = call.server && call.name ? `${call.server}.${call.name}` : undefined;
    if (!globMatch(rule.tool, call.toolId) && !(dotted && globMatch(rule.tool, dotted))) return false;
  }
  if (rule.arg) {
    const vals = argValues(call.args, rule.arg.name);
    // An array argument matches only when every value matches (every path, every category).
    if (!vals || !vals.every((v) => globMatch(rule.arg!.pattern, v))) return false;
  }
  return true;
}

/**
 * The destructive guard: an `allow` reaches a destructive tool only from a rule the user made in
 * Settings that names that tool exactly or the class `destructive`. A wildcard, a rule for another
 * class, an "any tool" rule or an approval-card rule never auto-approves it.
 */
export function ruleMayAllowDestructive(rule: PermissionRule): boolean {
  if (rule.source !== "user") return false;
  if (rule.risk === "destructive") return true;
  return !!rule.tool && !hasWildcard(rule.tool);
}

const SCOPE_ORDER: RuleScope[] = ["chat", "project", "global"];
const EFFECT_ORDER: PermissionEffect[] = ["deny", "ask", "allow"];

export const SCOPE_LABEL: Record<RuleScope, string> = { global: "Everywhere", project: "This project", chat: "This chat" };
export const EFFECT_LABEL: Record<PermissionEffect, string> = { allow: "Allow", ask: "Ask", deny: "Deny" };

/** "Allow files__write in this project, path matches docs/**". */
export function describeRule(r: PermissionRule): string {
  const what = r.tool ? r.tool : r.risk ? `${RISK_LABEL[r.risk].toLowerCase()} tools` : "every tool";
  const cls = r.tool && r.risk ? ` (${RISK_LABEL[r.risk].toLowerCase()})` : "";
  const where = r.scope === "global" ? "everywhere" : r.scope === "project" ? "in this project" : "in this chat";
  const arg = r.arg ? `, ${r.arg.name} matches ${r.arg.pattern}` : "";
  return `${EFFECT_LABEL[r.effect]} ${what}${cls} ${where}${arg}`;
}

/**
 * Decides one call. Order:
 * 1. Read-only mode denies every call that is not a read (and not a Hub tool that asks itself).
 * 2. Stored rules: the narrowest scope with a matching rule wins (chat > project > global); within it
 *    deny > ask > allow. The destructive guard turns an allow into ask unless the rule may allow it.
 * 3. Staged and self-approving tools do not ask: they only propose, or ask the user themselves.
 * 4. The mode's default: read runs; write asks (runs in auto-writes with a project folder);
 *    destructive and execute ask every time; network asks.
 */
export function decidePermission(call: PermissionCall, settings: PermissionSettings, policy?: PermissionPolicy): PermissionVerdict {
  const mode = capMode((call.conversationId && settings.chatModes[call.conversationId]) || settings.mode, policy);
  if (mode === "read-only" && call.risk !== "read" && !call.selfApproval) {
    return { decision: "deny", source: "mode", reason: "Read-only mode: only tools that read run in this chat." };
  }
  const matching = settings.rules.filter((r) => ruleMatches(r, call));
  for (const scope of SCOPE_ORDER) {
    const inScope = matching.filter((r) => r.scope === scope);
    if (!inScope.length) continue;
    for (const effect of EFFECT_ORDER) {
      const rule = inScope.find((r) => r.effect === effect);
      if (!rule) continue;
      if (effect === "allow" && call.risk === "destructive" && !ruleMayAllowDestructive(rule)) {
        return { decision: "ask", source: "guard", ruleId: rule.id, reason: `Asks: "${describeRule(rule)}" cannot approve a destructive tool. Only a rule you add in Settings that names this tool or the class destructive can.` };
      }
      // Staged tools only propose: an ask rule does not make them ask (Apply is the approval).
      if (effect !== "deny" && (call.staged || call.selfApproval)) break;
      return { decision: effect, source: "rule", ruleId: rule.id, reason: `Rule: ${describeRule(rule)}.` };
    }
    break;
  }
  if (call.staged) return { decision: "allow", source: "default", reason: "Only proposes: the change waits in the change set until you press Apply." };
  if (call.selfApproval) return { decision: "allow", source: "default", reason: "Hub tool: it asks you itself or only proposes; the tools it leads to are checked on their own." };
  switch (call.risk) {
    case "read":
      return { decision: "allow", source: "default", reason: "Reads run without asking." };
    case "write":
      if (mode === "auto-writes" && call.inProject) return { decision: "allow", source: "mode", reason: "Auto-approve writes in project: writes inside the project folder run without asking." };
      return { decision: "ask", source: "default", reason: "Writes ask first." };
    case "destructive":
      return { decision: "ask", source: "default", reason: "Destructive: asks every time, unless you add an explicit rule for it in Settings." };
    case "execute":
      return { decision: "ask", source: "default", reason: "Runs a command or script: asks every time." };
    default:
      return { decision: "ask", source: "default", reason: "Network: asks, and shows where the data goes." };
  }
}

/** Approval-card choices that may be offered for a risk class: "ask every time" classes get Allow once / Deny only. */
export function offersRemember(risk: ToolRisk): boolean {
  return risk === "write" || risk === "network";
}

/**
 * The risk class of an MCP tool from its annotations (MCP 2025-06-18 ToolAnnotations): readOnlyHint →
 * read; destructiveHint true → destructive; openWorldHint true → network; other annotated tools →
 * write. A tool without annotations gets the conservative default `write` (asks). `override` comes from
 * the user (mcp.json `toolRisk`, or `trustedReadTools`).
 */
export function mcpToolRisk(annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean } | undefined, override?: ToolRisk): ToolRisk {
  if (override) return override;
  if (!annotations) return "write";
  if (annotations.readOnlyHint === true) return "read";
  if (annotations.destructiveHint === true) return "destructive";
  if (annotations.openWorldHint === true) return "network";
  return "write";
}

/** The risk class of an ACP tool call kind (read, edit, delete, move, search, execute, think, fetch, other). */
export function acpKindRisk(kind: string): ToolRisk {
  switch (kind) {
    case "read":
    case "search":
    case "think":
      return "read";
    case "delete":
      return "destructive";
    case "execute":
      return "execute";
    case "fetch":
      return "network";
    default:
      return "write";
  }
}

const RiskSchema = z.enum(TOOL_RISKS as [ToolRisk, ...ToolRisk[]]);
export const PermissionModeSchema = z.enum(["ask", "read-only", "auto-writes"]);

/** A rule as the UI sends it (no id, source or date: the Core sets them). */
export const PermissionRuleInputSchema = z
  .object({
    effect: z.enum(["allow", "ask", "deny"]),
    scope: z.enum(["global", "project", "chat"]),
    projectId: z.string().max(100).optional(),
    conversationId: z.string().max(100).optional(),
    tool: z.string().trim().min(1).max(200).optional(),
    risk: RiskSchema.optional(),
    arg: z.object({ name: z.string().trim().min(1).max(100), pattern: z.string().min(1).max(500) }).optional(),
    note: z.string().max(500).optional(),
  })
  .refine((r) => r.tool || r.risk, { message: "A rule needs a tool or a risk class" })
  .refine((r) => r.scope !== "project" || !!r.projectId, { message: "A project rule needs a project" })
  .refine((r) => r.scope !== "chat" || !!r.conversationId, { message: "A chat rule needs a chat" });
export type PermissionRuleInput = z.infer<typeof PermissionRuleInputSchema>;

/** One tool as Settings → Permissions shows it: its class and what would happen now, with why. */
export interface ToolPermissionRow {
  toolId: string;
  server: string;
  name: string;
  title?: string;
  risk: ToolRisk;
  staged?: boolean;
  verdict: PermissionVerdict;
}
