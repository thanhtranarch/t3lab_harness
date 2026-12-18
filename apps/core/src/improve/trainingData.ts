/**
 * LM10: approved runs as training examples for the local model. Three rules, in code:
 * 1. Nothing is built unless the user turned on "use my approved runs to improve the local model"
 *    (`LearningSettings.improveLocalModel`, off by default).
 * 2. Every text goes through `scrubText` first: file paths (Windows, UNC, POSIX), e-mail addresses,
 *    GUIDs and element ids, the names and project names the user gave, and the usual name fields
 *    of tool results.
 * 3. `previewTrainingData` shows exactly what would be written, with counts, before `toJsonl`.
 * Nothing here sends data anywhere: the export is a JSONL file the user can read.
 */
import {
  SCRUB_KINDS,
  SCRUB_PLACEHOLDER,
  type ApprovedRun,
  type ApprovedRunMessage,
  type LearningSettings,
  type ScrubCounts,
  type ScrubKind,
  type ScrubOptions,
  type TrainingExample,
  type TrainingPreview,
} from "@t3lab/protocol";

export const emptyCounts = (): ScrubCounts => ({ path: 0, email: 0, guid: 0, id: 0, name: 0, project: 0 });

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const FILE_EXT = "[A-Za-z0-9]{1,5}";
const PATH_CHARS = `[^\\s"'<>|*?,;()\\[\\]{}]`;

/** Ordered: the longer, more specific shapes first so a path is not cut by the e-mail or id rules. */
const PATTERNS: { kind: ScrubKind; re: RegExp; replace?: (m: string, ...g: string[]) => string }[] = [
  // file:///C:/Users/x/a.rvt
  { kind: "path", re: /file:\/\/\/?[^\s"'<>]+/gi },
  // UNC: \\server\share\folder\file.rvt (spaces allowed up to a file extension)
  { kind: "path", re: new RegExp(`\\\\\\\\[^\\\\/\\s"'<>|*?]+(?:[\\\\/][^\\\\/:*?"<>|\\r\\n]*?\\.${FILE_EXT}(?![\\w]))`, "g") },
  { kind: "path", re: new RegExp(`\\\\\\\\[^\\\\/\\s"'<>|*?]+(?:[\\\\/]${PATH_CHARS}+)*`, "g") },
  // Windows drive paths, with spaces up to a file extension, else up to the next space
  { kind: "path", re: new RegExp(`\\b[A-Za-z]:[\\\\/][^:*?"<>|\\r\\n]*?\\.${FILE_EXT}(?![\\w])`, "g") },
  { kind: "path", re: new RegExp(`\\b[A-Za-z]:[\\\\/]${PATH_CHARS}*`, "g") },
  // %APPDATA%\x, ~/x
  { kind: "path", re: new RegExp(`(?:%[A-Za-z_]+%|~)[\\\\/]${PATH_CHARS}+`, "g") },
  // //server/share/dir name/file.ext (UNC with forward slashes; spaces up to the extension)
  { kind: "path", re: new RegExp(`(?<![\\w:/.\\-])//[\\w.\\-]+/[^\\\\:*?"<>|\\r\\n]*?\\.${FILE_EXT}(?![\\w])`, "g") },
  { kind: "path", re: /(?<![\w:/.\-])\/\/[\w.\-]+(?:\/[^\s"'<>|]+)+/g },
  // POSIX: /Users/x/y, /home/x/y.txt, a single /file.ext; not "and/or" or a lone "/"
  { kind: "path", re: /(?<![\w/:.\-])\/(?:[\w.\-@+%~]+\/)+[\w.\-@+%~]*|(?<![\w/:.\-])\/[\w\-@+%~]+\.[A-Za-z0-9]{1,5}\b/g },
  { kind: "email", re: /[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+/g },
  // Revit UniqueId (GUID-8hex) and plain GUIDs
  { kind: "guid", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-[0-9a-f]{8})?\b/gi },
  // IFC GlobalId after its key
  { kind: "guid", re: /(\b(?:global[_ ]?id|ifc[_ ]?guid|guid)["']?\s*[:=]\s*["']?)[0-9A-Za-z_$]{22}\b/gi, replace: (_m, pre) => `${pre}${SCRUB_PLACEHOLDER.guid}` },
  // Name fields of tool results: "projectName": "X", "author": "X", "client": "X"
  { kind: "name", re: /("(?:user|userName|username|author|owner|client|clientName|createdBy|lastEditedBy|checkedBy|designer|company|organization)"\s*:\s*)"[^"]*"/g, replace: (_m, pre) => `${pre}"${SCRUB_PLACEHOLDER.name}"` },
  { kind: "project", re: /("(?:projectName|project_name|projectTitle|projectNumber|projectAddress|building)"\s*:\s*)"[^"]*"/g, replace: (_m, pre) => `${pre}"${SCRUB_PLACEHOLDER.project}"` },
  // Element ids: "elementId": 123456, id: 123456, ElementId 123456, ids [1, 2, 3], handle 2A3F
  { kind: "id", re: /(\b(?:element[_ ]?ids?|ids?|handles?|uniqueid|object[_ ]?ids?)["']?\s*[:=#]?\s*)(\[?\s*[0-9A-Fa-f]{3,}(?:\s*,\s*[0-9A-Fa-f]{3,})*\s*\]?)/gi, replace: (m, pre, list) => (/\d/.test(list) ? `${pre}${SCRUB_PLACEHOLDER.id}` : m) },
  { kind: "id", re: /\[(?:id|ElementId)\s*\d{3,}\]|#\d{6,}\b/gi },
];

/** Replaces private text with placeholders; returns the clean text and how many of each kind it removed. */
export function scrubText(text: string, opts: ScrubOptions = {}, counts: ScrubCounts = emptyCounts()): { text: string; counts: ScrubCounts } {
  let out = text;
  for (const p of PATTERNS) {
    out = out.replace(p.re, (...args) => {
      const m = args[0] as string;
      const groups = args.slice(1, -2) as string[];
      const r = p.replace ? p.replace(m, ...groups) : SCRUB_PLACEHOLDER[p.kind];
      if (r !== m) counts[p.kind]++;
      return r;
    });
  }
  // Patterns first so a whole path goes as one piece (a project name inside it would cut it); then
  // the user's own names and project names wherever they are left.
  const words = (list: string[] | undefined) =>
    [...new Set((list ?? []).map((s) => s.trim()).filter((s) => s.length >= 2))].sort((a, b) => b.length - a.length);
  for (const [kind, list] of [["project", words(opts.projectNames)], ["name", words(opts.names)]] as const) {
    for (const w of list) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(w).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu");
      out = out.replace(re, () => {
        counts[kind]++;
        return SCRUB_PLACEHOLDER[kind];
      });
    }
  }
  return { text: out, counts };
}

/** Left-over private text in an already scrubbed string: used by tests and as a last check before export. */
export function findLeaks(text: string, opts: ScrubOptions = {}): string[] {
  const again = scrubText(text, opts);
  return SCRUB_KINDS.flatMap((k) => (again.counts[k] ? [`${k} x${again.counts[k]}`] : []));
}

const NAME_KEYS = new Set(["user", "username", "author", "owner", "client", "clientname", "createdby", "lasteditedby", "checkedby", "designer", "company", "organization"]);
const PROJECT_KEYS = new Set(["projectname", "project_name", "projecttitle", "projectnumber", "projectaddress", "building"]);
const ID_KEYS = /^(?:element_?ids?|ids?|handles?|unique_?id|object_?ids?)$/i;

/**
 * Tool arguments, scrubbed value by value (LM11): every string as text, name and project fields
 * replaced, element ids under an id key replaced. Keys stay. Throws on data deeper than 20 levels.
 */
export function scrubValue(v: unknown, opts: ScrubOptions = {}, counts: ScrubCounts = emptyCounts(), depth = 0, key = ""): unknown {
  if (depth > 20) throw new Error("too deep");
  const k = key.toLowerCase();
  if (typeof v === "string") {
    if (NAME_KEYS.has(k) && v) return counts.name++, SCRUB_PLACEHOLDER.name;
    if (PROJECT_KEYS.has(k) && v) return counts.project++, SCRUB_PLACEHOLDER.project;
    return scrubText(v, opts, counts).text;
  }
  if (typeof v === "number" && ID_KEYS.test(key) && Number.isInteger(v) && Math.abs(v) >= 100) return counts.id++, SCRUB_PLACEHOLDER.id;
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, opts, counts, depth + 1, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([kk, x]) => [kk, scrubValue(x, opts, counts, depth + 1, kk)]));
  return v;
}

/** The examples for approved runs. Empty unless the user turned the setting on. */
export function buildTrainingExamples(runs: ApprovedRun[], settings: Pick<LearningSettings, "improveLocalModel">, opts: ScrubOptions = {}): TrainingPreview {
  const removed = emptyCounts();
  if (!settings.improveLocalModel) return { enabled: false, examples: [], removed, skipped: 0 };
  const examples: TrainingExample[] = [];
  let skipped = 0;
  for (const run of runs) {
    let broken = false;
    const messages = run.messages
      .map((m) => {
        const out: ApprovedRunMessage = { role: m.role, text: scrubText(m.text, opts, removed).text.trim() };
        if (m.toolCalls?.length) {
          out.toolCalls = m.toolCalls.map((c) => {
            try {
              return { id: c.id, name: c.name, args: scrubValue(c.args ?? {}, opts, removed) };
            } catch {
              broken = true; // too deep or not plain data: the run is left out
              return { id: c.id, name: c.name, args: {} };
            }
          });
        }
        if (m.toolCallId) out.toolCallId = m.toolCallId;
        return out;
      })
      .filter((m) => m.text || m.toolCalls?.length || m.toolCallId);
    if (broken || !messages.some((m) => m.role === "assistant")) {
      skipped++;
      continue;
    }
    // The run id says when and where it was made; the example gets a neutral number instead.
    examples.push({ runId: `run-${examples.length + 1}`, messages });
  }
  return { enabled: true, examples, removed, skipped };
}

/** What the user sees before exporting: the same examples, with the counts of what was removed. */
export const previewTrainingData = buildTrainingExamples;

/**
 * One JSON object per line, for the file the user can read: the chat format most trainers read
 * (`messages` with role and content; an assistant's `tool_calls` with the arguments as JSON text; a
 * tool's `tool_call_id`).
 */
export const toJsonl = (examples: TrainingExample[]): string =>
  examples
    .map((e) =>
      JSON.stringify({
        messages: e.messages.map((m) => ({
          role: m.role,
          content: m.toolCalls?.length && !m.text ? null : m.text,
          ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) } : {}),
          ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
        })),
      }),
    )
    .join("\n") + (examples.length ? "\n" : "");
