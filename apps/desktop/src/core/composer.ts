/**
 * Composer keys (roadmap step 17): `/` commands and `@` mentions. Pure functions,
 * so they are easy to test; ChatView runs the commands.
 */
import {
  KNOWLEDGE_TEXT_EXTENSIONS,
  MAX_IMAGE_BASE64,
  MAX_OFFICE_UPLOAD_BYTES,
  MAX_PDF_UPLOAD_BYTES,
  MAX_TEXT_UPLOAD_BYTES,
  knowledgeCitation,
  officeFormat,
  skillTrigger,
  type AttachmentRef,
  type DrawingRef,
  type KnowledgeHit,
  type AgentMentionSuggestion,
  type AttachableMention,
  type MentionKind,
  type MentionSuggestion,
  type MessageAttachment,
  type TeamMemberStatus,
  type TeamMentionSuggestion,
  type Skill,
} from "@t3lab/protocol";
import { t, type MessageKey } from "../i18n";


/** One `/` command. The list is data: add a row here and a case in ChatView's runCommand. */
export interface SlashCommand {
  name: string;
  /** Shown after the name, e.g. "<query>". */
  arg?: string;
  /** The command does nothing useful without its argument. */
  needsArg?: boolean;
  /** The description, translated; the command keyword stays the same in every language. */
  summary: MessageKey;
  /** Shown only when Settings → Labs is on (roadmap B.4.3). */
  labs?: boolean;
  /** The menu group (CX07, W.2.4): Chat, Agents, Work. */
  group: CommandGroup;
  /** An older name kept working (`/parallel` for `/compare`, `/team` for `/lead`): shown only when typed. */
  aliasOf?: string;
}

export type CommandGroup = "chat" | "agents" | "work";
export const COMMAND_GROUP_LABEL = { chat: "lanes.groupChat", agents: "lanes.groupAgents", work: "lanes.groupWork" } as const satisfies Record<CommandGroup, MessageKey>;

/** In menu order: Chat, Agents, Work (W.2.4). No Vietnamese aliases (QCX8). */
export const COMMANDS: readonly SlashCommand[] = [
  { name: "new", summary: "composer.cmdNew", group: "chat" },
  { name: "search", arg: "<query>", needsArg: true, summary: "composer.cmdSearch", group: "chat" },
  { name: "attach", summary: "composer.cmdAttach", group: "chat" },
  { name: "remember", arg: "<text>", summary: "composer.cmdRemember", group: "chat" },
  { name: "context", summary: "composer.cmdContext", group: "chat" },
  { name: "stop", summary: "composer.cmdStop", group: "chat" },
  { name: "help", summary: "composer.cmdHelp", group: "chat" },
  { name: "each", arg: "<task>", summary: "lanes.cmdEach", group: "agents" },
  { name: "compare", arg: "<task>", summary: "lanes.cmdCompare", group: "agents" },
  { name: "lead", arg: "[team]", summary: "lanes.cmdLead", group: "agents" },
  { name: "pipeline", arg: "<task>", summary: "composer.cmdPipeline", group: "agents" },
  { name: "handoff", summary: "composer.cmdHandoff", group: "agents" },
  { name: "group", arg: "<task>", summary: "composer.cmdGroup", labs: true, group: "agents" },
  { name: "parallel", arg: "<task>", summary: "composer.cmdParallel", group: "agents", aliasOf: "compare" },
  { name: "team", arg: "<name>", summary: "tchat.cmdTeam", group: "agents", aliasOf: "lead" },
  { name: "recipe", summary: "composer.cmdRecipe", group: "work" },
  { name: "plan", arg: "[goal]", summary: "tchat.planCmd", group: "work" },
  { name: "task", arg: "<text>", needsArg: true, summary: "composer.cmdTask", group: "work" },
];

const BIM_COMMANDS = COMMANDS.filter((c) => !c.labs);

/**
 * The commands the composer offers: without the Labs ones (group chat) while Labs is off, and without
 * those of a feature that is off (`off`: their names, from Settings → Features).
 */
export const commandsFor = (labs: boolean, off?: ReadonlySet<string>): readonly SlashCommand[] => {
  const list = labs ? COMMANDS : BIM_COMMANDS;
  return off?.size ? list.filter((c) => !off.has(commandName(c)) && !off.has(c.name)) : list;
};

/** The name a command runs as: an alias runs its command. */
export const commandName = (c: SlashCommand): string => c.aliasOf ?? c.name;

export type Trigger =
  | { kind: "slash"; query: string; start: number; end: number }
  | { kind: "mention"; query: string; start: number; end: number }
  | { kind: "skill"; query: string; start: number; end: number };

/**
 * What the text before the caret opens: `/name` at the very start of the message
 * (no space typed yet), or `@query` at the start of a word. Nothing otherwise.
 */
export function detectTrigger(text: string, caret: number): Trigger | undefined {
  const before = text.slice(0, caret);
  const slash = /^\/([\w-]*)$/.exec(before);
  if (slash) return { kind: "slash", query: slash[1]!.toLowerCase(), start: 0, end: caret };
  // `$name` at the start of a word: skills (a $ inside a word, as in US$5, opens nothing).
  const skill = skillTrigger(text, caret);
  if (skill) return { kind: "skill", ...skill };
  const at = /(^|\s)@([^\s@]*)$/.exec(before);
  if (at) {
    const start = caret - at[2]!.length - 1;
    return { kind: "mention", query: at[2]!, start, end: caret };
  }
  return undefined;
}

/** Commands whose name starts with the query, then those that contain it. */
export function filterCommands(query: string, list: readonly SlashCommand[] = COMMANDS): SlashCommand[] {
  const q = query.toLowerCase();
  // Aliases stay out of the list until their own name is typed (`/par` offers /parallel).
  const shown = list.filter((c) => !c.aliasOf || (q.length >= 2 && c.name.startsWith(q)));
  return [...shown.filter((c) => c.name.startsWith(q)), ...shown.filter((c) => !c.name.startsWith(q) && c.name.includes(q))];
}

/** Skills whose name or slug starts with the query, then those that contain it (name, slug or description). */
export function filterSkills(query: string, list: readonly Skill[]): Skill[] {
  const q = query.toLowerCase();
  const starts = (s: Skill) => s.slug.startsWith(q) || s.name.toLowerCase().startsWith(q);
  const has = (s: Skill) => `${s.slug} ${s.name} ${s.description}`.toLowerCase().includes(q);
  return [...list.filter(starts), ...list.filter((s) => !starts(s) && has(s))].slice(0, 20);
}

/**
 * A message that starts with `/name` where name is a skill (as in Claude Code): the skill and the rest
 * of the message. Commands come first: a skill never hides a built-in command of the same name.
 */
export function slashSkill(text: string, skills: readonly Skill[], commands: readonly SlashCommand[] = COMMANDS): { skill: Skill; rest: string } | undefined {
  const m = /^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m || commands.some((c) => c.name === m[1]!.toLowerCase())) return undefined;
  const skill = skills.find((s) => s.slug === m[1]!.toLowerCase());
  return skill ? { skill, rest: (m[2] ?? "").trim() } : undefined;
}

/** The values a skill gets when picked: each argument's default (the form lets the user change them). */
export function skillArgs(s: Skill, given: Record<string, string> = {}): Record<string, string> {
  return Object.fromEntries(s.arguments.map((a) => [a.name, given[a.name] ?? a.default ?? ""]));
}

/** Required arguments still empty. */
export function missingArgs(s: Skill, args: Record<string, string>): string[] {
  return s.arguments.filter((a) => a.required && !args[a.name]?.trim()).map((a) => a.name);
}

/** What a picked skill attaches: its id and the arguments (only non-empty ones, so defaults apply). */
export function skillRef(s: Skill, args: Record<string, string>): AttachmentRef {
  return { kind: "skill", id: s.id, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== "")) };
}

/** A message that is a command: `/name` or `/name argument`, with a known name. */
export function parseCommand(text: string, list: readonly SlashCommand[] = COMMANDS): { command: SlashCommand; arg: string } | undefined {
  const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return undefined;
  const command = list.find((c) => c.name === m[1]!.toLowerCase());
  return command ? { command, arg: (m[2] ?? "").trim() } : undefined;
}

/** The text after a pick: the trigger is replaced (a command name and a space, or `@name `). */
export function applyPick(text: string, t: Trigger, insert: string): { text: string; caret: number } {
  const next = `${text.slice(0, t.start)}${insert}${text.slice(t.end)}`;
  return { text: next, caret: t.start + insert.length };
}

/** The text without the first `@name` (and one space after it), when its chip is removed. */
export function removeMention(text: string, name: string): string {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(^|\\s)@${esc}(?=\\s|$) ?`), "$1");
}

/** The keyboard-driven list under the composer. */
export interface MenuState {
  open: boolean;
  index: number;
  count: number;
}
export type MenuAction =
  | { type: "show"; count: number }
  | { type: "hide" }
  | { type: "down" }
  | { type: "up" }
  | { type: "hover"; index: number };

export const closedMenu: MenuState = { open: false, index: 0, count: 0 };

/** Arrow keys wrap around; a new list keeps the highlight when it still fits. */
export function menuReducer(s: MenuState, a: MenuAction): MenuState {
  switch (a.type) {
    case "show":
      return a.count ? { open: true, count: a.count, index: s.open && s.index < a.count ? s.index : 0 } : closedMenu;
    case "hide":
      return closedMenu;
    case "down":
      return s.open ? { ...s, index: (s.index + 1) % s.count } : s;
    case "up":
      return s.open ? { ...s, index: (s.index - 1 + s.count) % s.count } : s;
    case "hover":
      return s.open && a.index >= 0 && a.index < s.count ? { ...s, index: a.index } : s;
  }
}

/** The key a menu takes: arrows move, Enter or Tab pick, Escape closes. Other keys go to the text. */
export function menuKey(key: string): "down" | "up" | "pick" | "close" | undefined {
  if (key === "ArrowDown") return "down";
  if (key === "ArrowUp") return "up";
  if (key === "Enter" || key === "Tab") return "pick";
  if (key === "Escape") return "close";
  return undefined;
}

/** An `@` row that does not attach anything: a member to address, or a team to join (agent teams, N02d). */
export type MentionPick = AttachableMention | AgentMentionSuggestion | TeamMentionSuggestion;

/** The groups to ask the Core for: files and knowledge always; the team's members in a team chat, else the teams. */
export const mentionKinds = (inTeamChat: boolean, agentsEverywhere = false): MentionKind[] => (inTeamChat ? ["file", "knowledge", "agent"] : agentsEverywhere ? ["file", "knowledge", "agent", "team"] : ["file", "knowledge", "team"]);

const GROUP_ORDER: Record<MentionSuggestion["kind"], number> = { file: 0, knowledge: 1, agent: 2, team: 3 };

/**
 * The `@` list as the menu shows it: Files, Knowledge, Agents, Teams, each group in the Core's order.
 * In a team chat only its members are offered (not the lead, who answers anyway), with their role in
 * the team and "not ready" while offline or missing; in another chat only teams (picking one joins it).
 */
export function mentionRows(list: readonly MentionSuggestion[], team?: { leadAgentId: string; members: readonly Pick<TeamMemberStatus, "agentId" | "role" | "state">[] }, agentsEverywhere = false): MentionSuggestion[] {
  const rows = list.flatMap((s): MentionSuggestion[] => {
    // Outside a team chat (CX07) every ready agent is offered: picking it adds its chip to the agent bar.
    if (s.kind === "agent" && !team && agentsEverywhere) return [s];
    if (s.kind === "agent") {
      const m = team?.members.find((x) => x.agentId === s.agentId);
      if (!m || m.agentId === team!.leadAgentId) return [];
      return [{ ...s, role: m.role, ready: m.state !== "offline" && m.state !== "missing" }];
    }
    return s.kind === "team" && team ? [] : [s];
  });
  return rows.map((s, i) => ({ s, i })).sort((a, b) => GROUP_ORDER[a.s.kind] - GROUP_ORDER[b.s.kind] || a.i - b.i).map((x) => x.s);
}

/** What picking an `@` row does. */
export type MentionAction =
  | { type: "attach"; ref: AttachmentRef }
  | { type: "member"; agentId: string; name: string; ready: boolean }
  | { type: "team"; teamId: string; name: string };

export function mentionAction(s: MentionSuggestion): MentionAction {
  if (s.kind === "agent") return { type: "member", agentId: s.agentId, name: s.name, ready: s.ready };
  if (s.kind === "team") return { type: "team", teamId: s.teamId, name: s.name };
  return { type: "attach", ref: mentionRef(s) };
}

/** The agent a message is addressed to: the first `@name` of the text that is a member (chat.send `memberId`). */
export function addressedMember(text: string, members: readonly { agentId: string; name: string }[]): string | undefined {
  for (const m of text.matchAll(/(^|\s)@([^\s@]+)/g)) {
    const found = members.find((x) => x.name.replace(/\s+/g, "-").toLowerCase() === m[2]!.toLowerCase() || x.name.toLowerCase() === m[2]!.toLowerCase());
    if (found) return found.agentId;
  }
  return undefined;
}

/** `/team <name>`: the team a typed name means. An exact name (any case) wins, then a name that starts with it, then one that contains it. */
export function resolveTeam<T extends { id: string; name: string }>(teams: readonly T[], query: string): { team: T } | { error: "none" } | { error: "ambiguous"; matches: T[] } {
  const q = query.trim().toLowerCase();
  if (!q) return { error: "none" };
  const tiers = [teams.filter((x) => x.id === query.trim() || x.name.trim().toLowerCase() === q), teams.filter((x) => x.name.toLowerCase().startsWith(q)), teams.filter((x) => x.name.toLowerCase().includes(q))];
  const hit = tiers.find((tier) => tier.length > 0);
  if (!hit) return { error: "none" };
  return hit.length === 1 ? { team: hit[0]! } : { error: "ambiguous", matches: hit };
}

/** The arguments of the chat tool `tasks.add` (TK17). */
export interface ChatTask {
  title: string;
  details?: string;
  due?: string;
  zone?: string;
}

const plainLine = (s: string) =>
  s.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** A written date of the text (2026-12-30, 30/12/2026) as YYYY-MM-DD; "Friday" is left for the person to set. */
function writtenDate(s: string): string | undefined {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s);
  const dmy = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(s);
  const day = iso ? iso[0] : dmy ? `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}` : undefined;
  const d = day ? new Date(`${day}T00:00:00Z`) : undefined;
  return d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : undefined;
}

/**
 * "Make a task" from an answer or from `/task <text>`: the first line that says something is the title (80
 * characters, as a card's), the rest its details. A date or a zone name written in the title goes with it, so
 * the approval card shows them. Undefined: no words.
 */
export function chatTask(text: string, zones: readonly { id: string; name: string }[] = []): ChatTask | undefined {
  const lines = text.replace(/```[\s\S]*?(?:```|$)/g, "\n").split(/\r?\n/).filter((l) => !/^\s*\|/.test(l)).map(plainLine).filter((l) => /[\p{L}\p{N}]/u.test(l));
  // "Here is what I found:" only leads to the line after it.
  const at = Math.max(0, lines.findIndex((l) => !l.endsWith(":")));
  const first = lines[at];
  if (!first) return undefined;
  const title = cut(first, 80);
  const details = cut([...(title === first ? [] : [first]), ...lines.slice(at + 1)].join("\n"), 500);
  const due = writtenDate(first);
  const words = ` ${first.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, " ")} `;
  const named = zones.filter((z) => words.includes(` ${z.name.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, " ").trim()} `)).sort((a, b) => b.name.length - a.name.length)[0];
  // Two zones with the same name (L12 of two towers): the rules or the person decide.
  const one = named && zones.filter((z) => z.name === named.name).length === 1 ? named : undefined;
  return { title, ...(details ? { details } : {}), ...(due ? { due } : {}), ...(one ? { zone: one.name } : {}) };
}

/** What one `@` suggestion attaches. */
export function mentionRef(s: AttachableMention): AttachmentRef {
  return s.kind === "file" ? { kind: "file", path: s.path } : { kind: "knowledge", documentId: s.documentId };
}

/** Same thing attached twice is one chip. */
export function refKey(r: AttachmentRef): string {
  if (r.kind === "skill") return `skill:${r.id}`;
  return r.kind === "file" ? `file:${r.path.replace(/\\/g, "/")}` : r.kind === "knowledge" ? `kb:${r.documentId}` : `text:${r.origin ?? "upload"}:${r.name}`;
}

/** The text of `/search` hits, with the citations the answer should use. */
export function searchAttachment(query: string, hits: KnowledgeHit[]): AttachmentRef {
  const refs: DrawingRef[] = hits.flatMap((h) => (h.ref ? [h.ref] : []));
  const text = hits.length
    ? [`Passages from the project's knowledge bases for "${query}", best first. Cite them as shown.`, ...hits.map((h, i) => `${i + 1}. ${knowledgeCitation(h)}${h.heading ? ` ${h.heading}` : ""}\n${h.text.trim()}`)].join("\n\n")
    : `No passages were found for "${query}" in the project's knowledge bases.`;
  return { kind: "text", name: `Search: ${query}`.slice(0, 300), origin: "search", text, ...(refs.length ? { refs: refs.slice(0, 50) } : {}) };
}

export type UploadKind = "image" | "pdf" | "office" | "text";

/** MIME types of Excel workbooks (.xlsx) and Word files (.docx); the Core reads them by name too. */
const OFFICE_TYPES = ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];

/** The file picker's filter: images, PDFs, Excel and Word files, and text files. */
export const UPLOAD_ACCEPT = ["image/png", "image/jpeg", "image/webp", "application/pdf", ".pdf", ...OFFICE_TYPES, ".xlsx", ".docx", ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".xml", ".yaml", ".yml", ".ini", ".log", ".rst", ".ifc"].join(",");

/** What a file from disk is, by type and name; undefined for anything we cannot attach. */
export function uploadKind(name: string, type: string): UploadKind | undefined {
  const n = name.toLowerCase();
  if (["image/png", "image/jpeg", "image/webp"].includes(type)) return "image";
  if (type === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  // By name: the Core reads the file by its extension, and a .docm or .xlsm is not read.
  if (officeFormat(n)) return "office";
  if (type.startsWith("text/") || [...KNOWLEDGE_TEXT_EXTENSIONS, ".ifc"].some((e) => n.endsWith(e))) return "text";
  return undefined;
}

export const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

/** Why a file from disk cannot be attached, or undefined if it can. */
export function uploadRefusal(name: string, type: string, size: number): string | undefined {
  const kind = uploadKind(name, type);
  if (!kind) return t("composer.cannotAttach", { name });
  if (kind === "image" && Math.ceil(size / 3) * 4 > MAX_IMAGE_BASE64) return t("composer.imageTooBig", { name, size: fmtBytes(size), max: fmtBytes(Math.floor((MAX_IMAGE_BASE64 / 4) * 3)) });
  if (kind === "pdf" && size > MAX_PDF_UPLOAD_BYTES) return t("composer.pdfTooBig", { name, size: fmtBytes(size), max: fmtBytes(MAX_PDF_UPLOAD_BYTES) });
  if (kind === "office" && size > MAX_OFFICE_UPLOAD_BYTES) return t("composer.officeTooBig", { name, size: fmtBytes(size), max: fmtBytes(MAX_OFFICE_UPLOAD_BYTES) });
  if (kind === "text" && size > MAX_TEXT_UPLOAD_BYTES) return t("composer.textTooBig", { name, size: fmtBytes(size), max: fmtBytes(MAX_TEXT_UPLOAD_BYTES) });
  return undefined;
}

/** Base64 of file bytes, in chunks so a large file does not overflow the call stack. */
export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** An attachment in the composer: what will be sent, and what the Core made of it (or why it refused it). */
export interface DraftAttachment {
  key: string;
  ref: AttachmentRef;
  resolved?: MessageAttachment;
  error?: string;
}

/** The chip's meta line: size and estimated tokens, e.g. "12 KB, about 3.1K tokens". */
export function chipMeta(a: MessageAttachment | undefined, fmtTokens: (n: number) => string): string {
  if (!a) return t("composer.reading");
  const parts = [a.format === "reference" ? t("composer.reference") : "", a.size !== undefined ? fmtBytes(a.size) : "", a.pages ? t("composer.pages", { count: a.pages }) : "", t("composer.aboutTokens", { tokens: fmtTokens(a.tokens) }), a.native ? t("composer.sentPdf") : ""];
  return parts.filter(Boolean).join(", ") + (a.truncated && !a.native ? `, ${t("composer.cut")}` : "");
}

/**
 * The note under a chip when the model's limit cut the file: "Spec.md is about 52K tokens; this
 * model allows about 2K per file, so the model gets the first 2K." Nothing when it fits.
 */
export function limitNote(a: MessageAttachment | undefined, fmtTokens: (n: number) => string): string | undefined {
  if (!a?.truncated || a.native || a.limitTokens === undefined) return undefined;
  const full = a.fullTokens ?? Math.ceil(a.chars / 4);
  return `${t("composer.limitNote", { name: a.name, full: fmtTokens(full), limit: fmtTokens(a.limitTokens), first: fmtTokens(Math.ceil(a.text.length / 4)) })}${a.path ? ` ${t("composer.readRest")}` : ""}.`;
}
