/**
 * Prompt links (roadmap F04): `t3lab://new?prompt=…&project=…&agent=…&team=…`.
 *
 * A link opens a new chat whose composer holds the prompt as a draft. It never sends, never
 * changes a setting or a permission, and never starts an agent: whoever opens the link reads the
 * draft and presses Send. Everything in a link is untrusted text from a message, a page or a
 * document, so this parser is strict and pure (no I/O): it cuts, cleans and ignores.
 *
 *  - only the host `new` is understood; any other `t3lab://…` is refused;
 *  - `prompt` is cut at PROMPT_MAX_CHARS and cleaned of control and invisible direction characters;
 *  - `project` must be a known project (by id or by name), otherwise it is ignored with a note;
 *  - `agent` is only a hint to show; the composer's agent is left as it is;
 *  - `team` (a team id or name) is only a hint too: the banner offers "Use this team", and only that button
 *    attaches a team. A link never attaches a team, starts a plan or sends (agent teams, NP.1.5);
 *  - every other parameter is ignored, and so is a repeated one (the first counts).
 */
import type { Project } from "@t3lab/protocol";

export const LINK_SCHEME = "t3lab:";
/**
 * The same links for the installed web app (OC15): a web page may register only `web+…` schemes. The
 * browser opens `/app?link=<the link>` (webManifest in scripts/build-web.mjs).
 */
export const webAppLink = (link: string): string => `web+${link}`;

/** The link in the page's address (`?link=…`), with a web app link turned back into a `t3lab://` one. */
export function linkFromSearch(search: string): string | undefined {
  return new URLSearchParams(search).get("link")?.replace(/^web\+(?=t3lab:)/i, "") || undefined;
}

/** The page's address without the link, so a reload does not open it again. */
export function withoutLink(loc: { pathname: string; search: string; hash: string }): string {
  const q = new URLSearchParams(loc.search);
  q.delete("link");
  return loc.pathname + (q.size ? `?${q}` : "") + loc.hash;
}

/** Longer links are refused unread. */
export const LINK_MAX_CHARS = 16_000;
/** The prompt is cut here (about two pages of text). */
export const PROMPT_MAX_CHARS = 4000;

export type LinkNote =
  | { code: "prompt-truncated"; limit: number }
  | { code: "project-unknown"; value: string }
  | { code: "project-ambiguous"; value: string }
  | { code: "agent-invalid" }
  | { code: "team-unknown"; value: string }
  | { code: "team-ambiguous"; value: string };

export type LinkRefusal = "not-a-link" | "unknown-action" | "too-long" | "empty-prompt" | "malformed";

export interface PromptLink {
  prompt: string;
  /** A known project's id, when the link named one. */
  projectId?: string;
  /** The agent id the link suggests; shown, never applied. */
  agent?: string;
  /** The team the link suggests, as written (an id or a name); shown with a button, never applied. See resolveLinkTeam. */
  team?: string;
  notes: LinkNote[];
}

export type LinkResult = { ok: true; link: PromptLink } | { ok: false; reason: LinkRefusal };

/**
 * Control characters except tab and newline, and the characters that hide or reorder text
 * (zero-width, bidi overrides and isolates, BOM, line and paragraph separators).
 */
// eslint-disable-next-line no-control-regex
const UNSAFE = new RegExp("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u206F\\uFEFF]", "g");

/** Text from a link made safe for a composer: CRLF to LF, unsafe characters removed, ends trimmed. */
export function cleanPrompt(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(UNSAFE, "").trim();
}

const AGENT_ID = /^[A-Za-z0-9][\w.-]{0,63}$/;

/** `text` cut to `max` characters, not in the middle of a surrogate pair. */
function cutAt(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end).trimEnd();
}

/** The project a link names: its id, or its name without regard to case. Ambiguous names are not guessed. */
function findProject(value: string, projects: readonly Pick<Project, "id" | "name">[]): { id: string } | "unknown" | "ambiguous" {
  const byId = projects.find((p) => p.id === value);
  if (byId) return { id: byId.id };
  const lower = value.toLowerCase();
  const byName = projects.filter((p) => p.name.trim().toLowerCase() === lower);
  if (byName.length === 1) return { id: byName[0]!.id };
  return byName.length > 1 ? "ambiguous" : "unknown";
}

/** Reads a `t3lab://new?…` link. Never throws. */
export function parsePromptLink(raw: string, projects: Pick<Project, "id" | "name">[]): LinkResult {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text.toLowerCase().startsWith(`${LINK_SCHEME}//`)) return { ok: false, reason: "not-a-link" };
  if (text.length > LINK_MAX_CHARS) return { ok: false, reason: "too-long" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  // `t3lab://new?…` and `t3lab://new/?…` (Windows adds the slash); anything else is another action.
  if (url.hostname.toLowerCase() !== "new" || (url.pathname !== "" && url.pathname !== "/") || url.username || url.password) {
    return { ok: false, reason: "unknown-action" };
  }
  const notes: LinkNote[] = [];
  // The first value of a repeated parameter counts.
  let prompt = cleanPrompt(url.searchParams.get("prompt") ?? "");
  if (!prompt) return { ok: false, reason: "empty-prompt" };
  if (prompt.length > PROMPT_MAX_CHARS) {
    prompt = cutAt(prompt, PROMPT_MAX_CHARS);
    notes.push({ code: "prompt-truncated", limit: PROMPT_MAX_CHARS });
  }
  const link: PromptLink = { prompt, notes };

  const project = cleanPrompt(url.searchParams.get("project") ?? "").slice(0, 200);
  if (project) {
    const found = findProject(project, projects);
    if (typeof found === "object") link.projectId = found.id;
    else notes.push({ code: found === "ambiguous" ? "project-ambiguous" : "project-unknown", value: project });
  }
  const agent = url.searchParams.get("agent")?.trim();
  if (agent) {
    if (AGENT_ID.test(agent)) link.agent = agent;
    else notes.push({ code: "agent-invalid" });
  }
  const team = cleanPrompt(url.searchParams.get("team") ?? "").slice(0, 200);
  if (team) link.team = team;
  return { ok: true, link };
}

/**
 * The saved team a link's `team` hint names: its id, or its name without regard to case. An unknown or
 * ambiguous name is not guessed: the note says so and the banner offers nothing.
 */
export function resolveLinkTeam(value: string, teams: readonly { id: string; name: string }[]): { team: { id: string; name: string } } | { note: LinkNote } {
  const found = findProject(value, teams);
  if (typeof found === "object") return { team: teams.find((x) => x.id === found.id)! };
  return { note: { code: found === "ambiguous" ? "team-ambiguous" : "team-unknown", value } };
}

/** The draft text after a link: the link's prompt, below any text already waiting in the new-chat draft (never replacing it). */
export function draftWithLink(existing: string, prompt: string): string {
  return existing.trim() ? `${existing.trimEnd()}\n\n${prompt}` : prompt;
}

/**
 * A link for a draft, to paste in a message or a document. The prompt is cut to PROMPT_MAX_CHARS,
 * and further when its encoded form would pass LINK_MAX_CHARS; `cut` says so.
 */
export function makePromptLink(o: { prompt: string; /** A project's name (or id): names travel better between installs. */ project?: string; agent?: string; /** A team's name (or id): only a hint to the one who opens the link. */ team?: string }): { url: string; cut: boolean } | undefined {
  const full = cleanPrompt(o.prompt);
  if (!full) return undefined;
  const extra = [
    ...(o.project ? [`project=${encodeURIComponent(o.project)}`] : []),
    ...(o.agent && AGENT_ID.test(o.agent) ? [`agent=${encodeURIComponent(o.agent)}`] : []),
    ...(o.team?.trim() ? [`team=${encodeURIComponent(o.team.trim().slice(0, 200))}`] : []),
  ];
  let prompt = cutAt(full, PROMPT_MAX_CHARS);
  const build = () => `${LINK_SCHEME}//new?${[`prompt=${encodeURIComponent(prompt)}`, ...extra].join("&")}`;
  let url = build();
  while (url.length > LINK_MAX_CHARS && prompt.length > 1) {
    prompt = cutAt(prompt, Math.floor(prompt.length * 0.8));
    url = build();
  }
  return { url, cut: prompt.length < full.length };
}
