/**
 * Helpers for the ACP replay fixtures recorded from real agents (test/fixtures/acp-recordings).
 * A recording is AcpAgent's T3_ACP_RECORD format: one JSON object per line,
 * { dir: "out" (client → agent) | "in" (agent → client), at: epoch ms, line: the raw JSON-RPC text }.
 */

export interface RecordedLine {
  dir: "in" | "out";
  at: number;
  line: string;
}

export interface Scrub {
  home: string;
  tmp: string;
  project: string;
  user: string;
  host: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every spelling of a path: as is, with / instead of \, and case-insensitive (Windows). */
function pathPattern(p: string): RegExp {
  const parts = p.split(/[\\/]+/).filter(Boolean).map(escape);
  const lead = /^[\\/]/.test(p) ? "[\\\\/]+" : "";
  return new RegExp(lead + parts.join("[\\\\/]+"), "gi");
}

/** Replaces this PC's folders, user and machine names with placeholders, in every string of every message. */
export function scrubRecording(text: string, s: Scrub): string {
  // Longest first: the project folder is inside tmp, which may be inside home.
  const rules: [RegExp, string][] = [
    [pathPattern(s.project), "<project>"],
    [pathPattern(s.tmp), "<tmp>"],
    [pathPattern(s.home), "<home>"],
  ];
  // Account e-mail (auth status updates; Claude also names the organisation after it).
  rules.push([/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "user@example.com"]);
  if (s.user.length >= 3) rules.push([new RegExp(`\\b${escape(s.user)}\\b`, "gi"), "<user>"]);
  if (s.host.length >= 3) rules.push([new RegExp(`\\b${escape(s.host)}\\b`, "gi"), "<host>"]);
  const clean = (v: unknown): unknown => {
    if (typeof v === "string") return rules.reduce((acc, [re, to]) => acc.replace(re, to), v);
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)]));
    return v;
  };
  const t0 = parseRecording(text)[0]?.at ?? 0;
  return parseRecording(text)
    .map((r) => {
      let line: string;
      try {
        line = JSON.stringify(clean(trimCommands(JSON.parse(r.line))));
      } catch {
        line = clean(r.line) as string;
      }
      // Times relative to the first message: the order and gaps stay, the date does not.
      return JSON.stringify({ dir: r.dir, at: r.at - t0, line });
    })
    .join("\n")
    .concat("\n");
}

/** How many slash commands of available_commands_update a fixture keeps. */
const KEEP_COMMANDS = 3;

/**
 * The agent's command list also names the user's own skills, plugins and connectors: keep the
 * first few plain built-in names (no "$skill", no "plugin:command") and how many there were.
 */
function trimCommands(msg: unknown): unknown {
  const m = msg as { params?: { update?: { sessionUpdate?: string; availableCommands?: { name?: string }[] } } };
  const u = m?.params?.update;
  if (u?.sessionUpdate !== "available_commands_update" || !Array.isArray(u.availableCommands)) return msg;
  const all = u.availableCommands;
  const kept = all.filter((c) => typeof c.name === "string" && /^[a-z][a-z-]*$/.test(c.name)).slice(0, KEEP_COMMANDS);
  return { ...m, params: { ...m.params, update: { ...u, availableCommands: kept, _recordedCommandCount: all.length } } };
}

export function parseRecording(text: string): RecordedLine[] {
  return text
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as RecordedLine);
}

/** The JSON-RPC messages of a recording, parsed (lines that are not JSON are left out). */
export function messages(text: string): { dir: "in" | "out"; msg: Record<string, unknown> }[] {
  const out: { dir: "in" | "out"; msg: Record<string, unknown> }[] = [];
  for (const r of parseRecording(text)) {
    try {
      out.push({ dir: r.dir, msg: JSON.parse(r.line) as Record<string, unknown> });
    } catch {
      // stderr noise or a partial line: not a message
    }
  }
  return out;
}
