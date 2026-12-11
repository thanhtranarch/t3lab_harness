/**
 * Tool permissions (docs/architecture.md 9.3): risk classes, stored rules and modes. The
 * decision is a pure function, so the Core decides with it and Settings shows the same
 * "why was this allowed / asked" for every tool.
 */
import { z } from "zod";
import { RISK_LABEL, TOOL_RISKS, type ToolRisk } from "./tools.js";
import type { WeakModelSetting } from "./weakModels.js";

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
  /** An approval-card rule stops counting at this time (PROMPT_RULE_DAYS after it was made). Rules made in Settings have none. */
  expiresAt?: string;
  /**
   * An approval-card rule for a Revit / AutoCAD add-in tool: the add-in version(s) running when it was
   * made. A new add-in can change what the tool does, so the rule stops counting when this changes.
   */
  addinVersion?: string;
  /** Set by the Core when it lists the rules (never stored): why the rule does not count now. */
  off?: RuleOff;
}

/** Why a stored rule does not count now: past its expiresAt, or the add-in it was made for changed (or is not running). */
export type RuleOff = "expired" | "addin_changed" | "addin_unknown";

/** Days an approval-card rule ("Allow for this chat", "Always allow in this project") counts (question 24). */
export const PROMPT_RULE_DAYS = 30;

/** When an approval-card rule made at `made` (ms) stops counting. */
export function promptRuleExpiry(made: number): string {
  return new Date(made + PROMPT_RULE_DAYS * 86_400_000).toISOString();
}

/**
 * Why the rule does not count now, or undefined when it does. `addinVersionOf` gives the version(s)
 * of the add-in a tool belongs to now (undefined when that add-in is not running): a rule that
 * recorded an add-in version counts only while the same version runs.
 */
export function ruleOff(rule: PermissionRule, now: number, addinVersionOf?: (tool: string) => string | undefined): RuleOff | undefined {
  if (rule.expiresAt && Date.parse(rule.expiresAt) <= now) return "expired";
  if (rule.addinVersion !== undefined && rule.tool) {
    const current = addinVersionOf?.(rule.tool);
    if (current === undefined) return "addin_unknown";
    if (current !== rule.addinVersion) return "addin_changed";
  }
  return undefined;
}

/**
 * Modes per conversation (9.3): a chat's own mode, else its project's default, else the default
 * for every chat (Ask unless the user changed it).
 * ask: reads run, everything else asks (the default).
 * read-only: only reads run; every other call is denied.
 * auto-approve: "Auto-approve": every call runs without asking, for every agent (the Assistant,
 * presets, external agents such as Codex and Claude Code, the t3lab CLI), with no count limit (owner
 * decision, 2026-12), except the hard list (hardListReason, owner decision 2026-12-11): deletes, Sync
 * with Central, saving over a model file and Purge are decided as in Ask. A deny rule the user wrote
 * still stops a call. The IT policy can turn the mode off. Remote A2A callers keep their own publish
 * mode (remoteCallVerdict).
 * Never call it just "Auto": that word names the model choice (Auto model, Auto pool, the router).
 */
export type PermissionMode = "ask" | "read-only" | "auto-approve";
export const PERMISSION_MODES: readonly PermissionMode[] = ["read-only", "ask", "auto-approve"];
export const MODE_LABEL: Record<PermissionMode, string> = {
  ask: "Ask",
  "read-only": "Read-only",
  "auto-approve": "Auto-approve",
};
export const MODE_HINT: Record<PermissionMode, string> = {
  ask: "Reads run. Every other tool asks first.",
  "read-only": "Only tools that read run. Every write, command and network call is denied.",
  "auto-approve": "Every tool of every agent runs without asking: writes, commands, the network. Deletes, Sync with Central, saving over a model file, Purge and tools of an untrusted MCP server still ask. Your deny rules still stop a call.",
};

/** Old mode ids still read in permissions.json and policy.json: "auto-writes" was Auto-approve before 2026-12. */
export const LEGACY_MODE_ALIASES: Readonly<Record<string, PermissionMode>> = { "auto-writes": "auto-approve" };

/** A mode id from a file or a request, with the old aliases; undefined when it is not a mode. */
export function parsePermissionMode(v: unknown): PermissionMode | undefined {
  if (typeof v !== "string") return undefined;
  const m = LEGACY_MODE_ALIASES[v] ?? v;
  return (PERMISSION_MODES as readonly string[]).includes(m) ? (m as PermissionMode) : undefined;
}

/**
 * IT policy (v2, docs/it-deployment.md): `maxMode` caps the modes, and `autoApprove: "off"` caps
 * them at Ask (Auto-approve cannot be chosen). No mode is looser than the cap.
 */
export interface PermissionPolicy {
  maxMode?: PermissionMode;
  /** "off": Auto-approve is not allowed (the cap is Ask). */
  autoApprove?: "on" | "off";
  /** Where it came from, for Settings. */
  source?: string;
}

/** Strictness order: read-only < ask < auto-approve. */
const MODE_RANK: Record<PermissionMode, number> = { "read-only": 0, ask: 1, "auto-approve": 2 };

/** The loosest mode the policy allows. */
export function policyMaxMode(policy?: PermissionPolicy): PermissionMode {
  let max: PermissionMode = policy?.maxMode ?? "auto-approve";
  if (policy?.autoApprove === "off" && MODE_RANK[max] > MODE_RANK.ask) max = "ask";
  return max;
}

/** The stricter of a mode and the policy's cap. */
export function capMode(mode: PermissionMode, policy?: PermissionPolicy): PermissionMode {
  const max = policyMaxMode(policy);
  return MODE_RANK[mode] > MODE_RANK[max] ? max : mode;
}

export interface PermissionSettings {
  /** Default mode for chats that have none of their own and whose project has no default. */
  mode: PermissionMode;
  /** Mode chosen in a chat (the composer's mode chip). */
  chatModes: Record<string, PermissionMode>;
  /** A project's default for its chats (Settings → Permissions). */
  projectModes: Record<string, PermissionMode>;
  rules: PermissionRule[];
  /**
   * Writes from a weak model (question 29): a model whose eval score is below this always previews and
   * asks, Auto-approve included. Missing: off (the threshold is the user's to set).
   */
  weakModels?: WeakModelSetting;
}

export const DEFAULT_PERMISSION_SETTINGS: PermissionSettings = { mode: "ask", chatModes: {}, projectModes: {}, rules: [] };

/** A chat's mode before the policy cap: its own, else its project's default, else the default. */
export function resolveMode(settings: Pick<PermissionSettings, "mode" | "chatModes"> & { projectModes?: Record<string, PermissionMode> }, conversationId?: string, projectId?: string | null): PermissionMode {
  return (conversationId && settings.chatModes[conversationId]) || (projectId && settings.projectModes?.[projectId]) || settings.mode;
}

/**
 * Who makes a call. assistant: the Assistant or an agent preset (the default). external: an
 * external agent (Codex, Claude Code, ACP, process or A2A agents we call). remote: a remote A2A
 * caller's run (its publish mode applies, remoteCallVerdict). cli: the `t3lab` CLI. Auto-approve is
 * the same for every kind of caller but `remote`.
 */
export type PermissionAgent = "assistant" | "external" | "remote" | "cli";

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
  /**
   * Every file the call writes is inside the project folder (the Core resolves the target paths).
   * Not "the chat has a folder": a write to a path outside it is not in the project.
   */
  inProject?: boolean;
  /** Only proposes: the change waits in a change set (5.8). */
  staged?: boolean;
  /** Asks the user itself or only proposes (Hub tools). */
  selfApproval?: boolean;
  /** Who calls. Missing: the Assistant (Settings explains the Assistant's view). */
  agent?: PermissionAgent;
  /** The call writes this protected path (.git, mcp.json, a .rvt …): denied in every mode. */
  protectedPath?: string;
  /** A Revit / AutoCAD add-in tool: changes the open document, or works on files (open, save, export …). */
  hostScope?: "document" | "file";
  /** An MCP tool whose server gave no annotations: class write by default, and it always asks. */
  unannotated?: boolean;
  /** A tool of an MCP server the user marked untrusted: it always asks, whatever its annotations say. */
  untrusted?: boolean;
  /** An external agent's request: its ACP tool kind (edit, move, other …), or "fs_write" for fs/write_text_file. */
  acpKind?: string;
  /** The tool writes text files and the Core keeps an undo snapshot of each one (files.write). */
  undoable?: boolean;
  /** The run has read outside content (PDF, web, an MCP result, Revit / AutoCAD text): network and execute ask even with a rule. */
  tainted?: boolean;
  /** The calling model scored below the eval threshold (weakModelReason): its writes always ask, Auto-approve included. */
  weakModel?: string;
}

export interface PermissionVerdict {
  decision: PermissionEffect;
  reason: string;
  ruleId?: string;
  /** What decided it. guard: a guard turned a rule's allow into ask (destructive, always-ask, outside content). */
  source: "rule" | "mode" | "default" | "guard";
  /** Allowed by Auto-approve (it is listed in the run summary). */
  auto?: boolean;
}

/** Folders and files no agent may write (denied, not asked): agent settings, the Harness's own files. */
export const PROTECTED_DIRS: readonly string[] = [".git", ".claude", ".codex", ".agents"];
export const PROTECTED_FILES: readonly string[] = ["mcp.json", "permissions.json", "policy.json"];
/**
 * Model files are never written by an agent: agents draw and edit in the open Revit / AutoCAD
 * document, not through such files (reading a DXF for data stays allowed).
 */
export const MODEL_FILE_EXTENSIONS: readonly string[] = [".rvt", ".dwg", ".dxf", ".ifc", ".nwd"];

/** Why writing this path is denied, or undefined when it may be written. Either slash; case does not matter. */
export function protectedWritePath(path: string): string | undefined {
  const parts = path.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
  const name = (parts.at(-1) ?? "").toLowerCase();
  const dir = parts.slice(0, -1).find((p) => PROTECTED_DIRS.includes(p.toLowerCase())) ?? (PROTECTED_DIRS.includes(name) ? name : undefined);
  if (dir) return `${dir} holds settings of git or of an agent; agents may not write there.`;
  if (PROTECTED_FILES.includes(name)) return `${name} holds T3Lab or agent settings; only you change it, in the app.`;
  const ext = MODEL_FILE_EXTENSIONS.find((x) => name.endsWith(x));
  if (ext) return `${ext} files are not written by agents: they work in the open Revit or AutoCAD document instead.`;
  return undefined;
}

/** The parts of a call the hard list and the always-ask guard look at. */
export type GuardCall = Pick<PermissionCall, "risk" | "hostScope" | "unannotated" | "untrusted" | "acpKind"> & Partial<Pick<PermissionCall, "toolId" | "name" | "args" | "protectedPath" | "weakModel" | "selfApproval">>;

/** Why a write of a weak model asks (question 29), or undefined: reads, Hub tools that ask themselves and strong models do not. */
export function weakModelWrite(call: GuardCall): string | undefined {
  if (!call.weakModel || call.risk === "read" || call.selfApproval) return undefined;
  return call.weakModel;
}

/** What a weak model's write asks, in one line for the approval card. */
export const WEAK_MODEL_NOTE = "Every write of this model is previewed and asks, also in Auto-approve (Settings → Permissions).";

/** Action values that delete, purge or sync with central (`action` or `mode` argument of a host tool: manage_worksets delete, create_block mode delete …). */
const HARD_ACTION = /^(delete|purge|erase|sync|synchronize|sync_with_central|synchronize_with_central)$/i;
/** Action values that save the model file itself (manage_document save / save_as, manage_components save_as …). */
const SAVE_ACTION = /^(save|save_as|saveas)$/i;
/** Tool names that save the model file or sync it with central (AutoCAD save_document, SketchUp save_model …). */
const SAVE_TOOL = /^(save|save_as|save_document|save_model|save_drawing|sync_with_central|synchronize|synchronize_with_central)$/i;

/** The string value of a top-level argument, or undefined. */
function argString(args: unknown, key: string): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const v = (args as Record<string, unknown>)[key];
  return typeof v === "string" ? v.trim() : undefined;
}

/**
 * The hard list (owner decision 2026-12-11, Monday list question 1): calls that Auto-approve never
 * runs without asking, because Revit's Undo cannot take them back once they reach the model file or
 * the central model. Deletes (the class destructive, or a delete / purge action of any write tool),
 * Sync with Central, saving over a model file (.rvt, .dwg, .skp …) and Purge, and every tool of an MCP server
 * the user marked untrusted (it always asks in Ask too). Returns why, or undefined.
 * The same calls always ask in Ask, so a rule from an approval card cannot let them run there either.
 * Hidden deletes (a join, a script) are caught by the add-in's delete guard, not here; code that
 * declares its deletes (risk=destructive) is on the list.
 */
export function hardListReason(call: GuardCall): string | undefined {
  if (call.risk === "read") return undefined;
  if (call.untrusted) return "you marked its MCP server untrusted";
  const name = call.name ?? call.toolId?.split("__").at(-1) ?? "";
  // Code that says it deletes (send_code_to_revit risk=destructive; the add-in refuses .Delete without it, question 10).
  if (argString(call.args, "risk")?.toLowerCase() === "destructive") return "the code says it deletes (risk=destructive)";
  if (/^purge/i.test(name)) return "it purges unused content";
  if (/^(delete|erase)_/i.test(name)) return "it deletes";
  if (SAVE_TOOL.test(name)) return /sync/i.test(name) ? "it synchronizes with the central model" : "it saves over the model file";
  for (const key of ["action", "mode"]) {
    const v = argString(call.args, key);
    if (!v) continue;
    if (HARD_ACTION.test(v)) return /sync/i.test(v) ? "it synchronizes with the central model" : /purge/i.test(v) ? "it purges unused content" : "it deletes";
    // Only a tool on documents saves the model file (manage_document save); AutoCAD set_ucs save names a UCS.
    if (key === "action" && SAVE_ACTION.test(v) && (call.hostScope === "file" || /_document$/i.test(name))) return "it saves over the model file";
  }
  if (call.args && typeof call.args === "object" && (call.args as Record<string, unknown>).save === true && argString(call.args, "action") === "close") return "it saves over the model file";
  if (call.protectedPath) {
    const file = call.protectedPath.replace(/\\/g, "/").split("/").at(-1)?.toLowerCase() ?? "";
    if (MODEL_FILE_EXTENSIONS.some((x) => file.endsWith(x))) return "it writes a model file";
  }
  if (call.risk === "destructive") return "it deletes or overwrites";
  return undefined;
}

/** What Auto-approve's hard list asks, in one line for the approval card and Settings. */
export const HARD_LIST_NOTE = "In Auto-approve, deletes, Sync with Central, saving over a model file, Purge and tools of an untrusted MCP server still ask.";

/**
 * Why a call always asks (and a rule from an approval card cannot let it run), or undefined:
 * destructive, execute and network tools, the hard list (deletes, Sync with Central, saving over a
 * model file, Purge), host tools that work on files, MCP tools without annotations and ACP requests
 * of kind other or move.
 */
export function alwaysAsks(call: GuardCall): string | undefined {
  if (call.risk === "destructive") return "it deletes or overwrites";
  if (call.risk === "execute") return "it runs a command, a script or another agent";
  if (call.risk === "network") return "it uses the network";
  if (call.untrusted) return "you marked its MCP server untrusted";
  if (call.risk === "read") return undefined;
  const hard = hardListReason(call) ?? weakModelWrite(call);
  if (hard) return hard;
  if (call.hostScope === "file") return "it works on files (open, save, export …), not only on the open document";
  if (call.unannotated) return "its MCP server does not say what it does (no annotations)";
  if (call.acpKind === "other" || call.acpKind === "move") return `the agent's ${call.acpKind === "move" ? "move" : "unclassified"} action could change anything`;
  return undefined;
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

/** The string values of a named argument (a dotted path): one string, or a list of strings or numbers. */
export function argValues(args: unknown, path: string): string[] | undefined {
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

/**
 * The always-ask guard (alwaysAsks): like the destructive guard, an allow reaches such a call only
 * from a rule the user made in Settings that names the tool exactly, or (execute, network) its class.
 * A rule from an approval card, a wildcard or a rule for the class `write` never lets it run.
 */
export function ruleMayAllow(rule: PermissionRule, call: GuardCall): boolean {
  if (call.risk === "destructive") return ruleMayAllowDestructive(rule);
  if (!alwaysAsks(call)) return true;
  if (rule.source !== "user") return false;
  if (rule.tool && !hasWildcard(rule.tool)) return true;
  return !rule.tool && rule.risk === call.risk && call.risk !== "write";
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
 * 1. The chat's mode (its own, its project's default, the default) after the IT policy cap, the same
 *    for every agent.
 * 2. Read-only mode denies every call that is not a read (and not a Hub tool that asks itself);
 *    Auto-approve runs every call, only a deny rule stops one (autoApproveAll), except the hard list
 *    (hardListReason: deletes, Sync with Central, saving over a model file, Purge), which is decided
 *    as in Ask from step 3 on.
 * 3. A write to a protected path (.git, .claude, mcp.json, a .rvt …) is denied in every mode.
 * 4. Stored rules: the narrowest scope with a matching rule wins (chat > project > global); within it
 *    deny > ask > allow. Guards turn an allow into ask: destructive and the other always-ask calls
 *    need a rule made in Settings that names them; once a run read outside content, network and
 *    execute ask even with a rule (9.5).
 * 5. Staged and self-approving tools do not ask: they only propose, or ask the user themselves. A
 *    staged execute tool (send_code_to_revit) still asks before its code runs for the dry run.
 * 6. Ask's default: read runs; write asks;
 *    destructive and execute ask every time; network asks.
 */
export function decidePermission(call: PermissionCall, settings: PermissionSettings, policy?: PermissionPolicy): PermissionVerdict {
  const chosen = capMode(resolveMode(settings, call.conversationId, call.projectId), policy);
  const mode = chosen;
  if (mode === "read-only" && call.risk !== "read" && !call.selfApproval) {
    return { decision: "deny", source: "mode", reason: "Read-only mode: only tools that read run in this chat." };
  }
  if (mode === "auto-approve") {
    const weak = weakModelWrite(call);
    const hard = hardListReason(call) ?? weak;
    if (!hard) return autoApproveAll(call, settings);
    // As in the rest of Auto-approve, any deny rule the user wrote wins over a narrower allow.
    const deny = denyRule(call, settings);
    if (deny) return deny;
    const v = decideAsAsk(call, settings);
    const note = hard === weak ? WEAK_MODEL_NOTE : HARD_LIST_NOTE;
    if (v.decision !== "ask") return v;
    return { ...v, reason: v.source === "default" ? `Asks: ${hard}. ${note}` : `${v.reason} ${note}` };
  }
  return decideAsAsk(call, settings);
}

/** Steps 3 to 6 of decidePermission: protected paths, stored rules with their guards, proposals, Ask's defaults. */
function decideAsAsk(call: PermissionCall, settings: PermissionSettings): PermissionVerdict {
  if (call.protectedPath && call.risk !== "read") {
    const why = protectedWritePath(call.protectedPath) ?? "it is protected.";
    return { decision: "deny", source: "guard", reason: `Protected path ${call.protectedPath}: ${why}` };
  }
  const always = alwaysAsks(call);
  const matching = settings.rules.filter((r) => ruleMatches(r, call));
  for (const scope of SCOPE_ORDER) {
    const inScope = matching.filter((r) => r.scope === scope);
    if (!inScope.length) continue;
    for (const effect of EFFECT_ORDER) {
      const rule = inScope.find((r) => r.effect === effect);
      if (!rule) continue;
      // Staged tools only propose and Hub tools ask the user themselves: only a deny rule stops them
      // (an ask rule does not make them ask; Apply or their own card is the approval).
      // A staged execute tool (send_code_to_revit) still runs its code for the dry run, so its rules apply as usual.
      if (effect !== "deny" && ((call.staged && call.risk !== "execute") || call.selfApproval)) break;
      // A weak model's write (question 29): no rule approves it; only a staged call's Apply does.
      const weak = effect === "allow" ? weakModelWrite(call) : undefined;
      if (weak) return { decision: "ask", source: "guard", ruleId: rule.id, reason: `Asks: ${weak}. "${describeRule(rule)}" cannot approve it. ${WEAK_MODEL_NOTE}` };
      if (effect === "allow" && call.risk === "destructive" && !ruleMayAllowDestructive(rule)) {
        return { decision: "ask", source: "guard", ruleId: rule.id, reason: `Asks: "${describeRule(rule)}" cannot approve a destructive tool. Only a rule you add in Settings that names this tool or the class destructive can.` };
      }
      if (effect === "allow" && always && !ruleMayAllow(rule, call)) {
        return { decision: "ask", source: "guard", ruleId: rule.id, reason: `Asks every time (${always}): "${describeRule(rule)}" cannot approve it. Only a rule you add in Settings that names this tool can.` };
      }
      if (effect === "allow" && call.tainted && (call.risk === "network" || call.risk === "execute")) {
        return { decision: "ask", source: "guard", ruleId: rule.id, reason: `Asks: this run has read outside content (a PDF, a web page, an MCP result or Revit / AutoCAD text), so ${call.risk === "network" ? "network" : "execute"} tools ask even with "${describeRule(rule)}".` };
      }
      return { decision: effect, source: "rule", ruleId: rule.id, reason: `Rule: ${describeRule(rule)}.` };
    }
    break;
  }
  // Code is run to preview it (question 10): that run is the step to approve, then the change waits for Apply.
  if (call.staged && call.risk === "execute") return { decision: "ask", source: "default", reason: "Runs code to preview it: asks before the dry run, and the change then waits in the change set until you press Apply." };
  if (call.staged) return { decision: "allow", source: "default", reason: "Only proposes: the change waits in the change set until you press Apply." };
  if (call.selfApproval) return { decision: "allow", source: "default", reason: "Hub tool: it asks you itself or only proposes; the tools it leads to are checked on their own." };
  switch (call.risk) {
    case "read":
      return { decision: "allow", source: "default", reason: "Reads run without asking." };
    case "write":
      if (always) return { decision: "ask", source: "default", reason: `Asks every time: ${always}.` };
      return { decision: "ask", source: "default", reason: "Writes ask first." };
    case "destructive":
      return { decision: "ask", source: "default", reason: "Destructive: asks every time, unless you add an explicit rule for it in Settings." };
    case "execute":
      return { decision: "ask", source: "default", reason: "Runs a command or script: asks every time." };
    default:
      return { decision: "ask", source: "default", reason: "Network: asks, and shows where the data goes." };
  }
}

/**
 * Auto-approve (9.3): every call of every agent that is not on the hard list (hardListReason; the
 * caller checks it first) runs, with no guard, protected path, taint rule or limit. Only the narrowest
 * matching deny rule the user wrote stops a call.
 */
export function autoApproveAll(call: PermissionCall, settings: PermissionSettings): PermissionVerdict {
  const deny = denyRule(call, settings);
  if (deny) return deny;
  if (call.risk === "read") return { decision: "allow", source: "default", reason: "Reads run without asking." };
  if (call.staged) return { decision: "allow", source: "default", reason: "Only proposes: the change waits in the change set until you press Apply." };
  if (call.selfApproval) return { decision: "allow", source: "default", reason: "Hub tool: it asks you itself or only proposes; the tools it leads to are checked on their own." };
  return { decision: "allow", source: "mode", auto: true, reason: "Auto-approve: runs without asking." };
}

/** The narrowest matching deny rule the user wrote, as a verdict. */
function denyRule(call: PermissionCall, settings: PermissionSettings): PermissionVerdict | undefined {
  const deny = SCOPE_ORDER.map((scope) => settings.rules.find((r) => r.scope === scope && r.effect === "deny" && ruleMatches(r, call))).find(Boolean);
  return deny ? { decision: "deny", source: "rule", ruleId: deny.id, reason: `Rule: ${describeRule(deny)}.` } : undefined;
}

/**
 * Approval-card choices that may be offered: "Allow for this chat" and "Always allow in this project"
 * only for writes that do not always ask (alwaysAsks); the others get Allow once / Deny only.
 */
export function offersRemember(risk: ToolRisk, alwaysAsk?: boolean): boolean {
  return risk === "write" && !alwaysAsk;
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
/** A mode id; the old "auto-writes" is read as "auto-approve" (permissions.json, policy.json, older UIs). */
export const PermissionModeSchema = z.preprocess((v) => (typeof v === "string" ? (LEGACY_MODE_ALIASES[v] ?? v) : v), z.enum(["ask", "read-only", "auto-approve"]));

/** A chat's mode changed: the user picked it. Stored in the chat. */
export interface PermissionModeChangedPayload {
  mode: PermissionMode;
  previous: PermissionMode;
  /**
   * Always "user" now. "breaker" is only in chats stored before 2026-12, when Auto-approve could
   * turn itself off; it stays in the type so those events still read (the desktop's note for it is P11's).
   */
  by: "user" | "breaker";
  /** Why, in plain words. */
  reason: string;
}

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
