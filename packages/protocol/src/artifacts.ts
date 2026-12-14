/**
 * Artifacts (roadmap/e-artifacts.md): one standalone piece of content an agent makes in a chat,
 * shown in a panel next to it, with versions. This file is the shared contract: types, limits,
 * the replace patch, event payloads, frame messages and the RPC schemas.
 *
 * This file must not import api.ts (api.ts will spread these schemas, as it does for ops.ts).
 */
import { z } from "zod";
import { FAMILY_SPEC_MAX_BYTES, parseFamilySpec } from "./familySpec.js";

// ---- Types and limits (E.2.2, E.2.3) -----------------------------------------------------

export const ARTIFACT_TYPES = ["markdown", "code", "csv", "svg", "mermaid", "html", "family"] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];
export const ArtifactTypeSchema = z.enum(ARTIFACT_TYPES);

/**
 * Types drawn in the sandboxed frame. `code` and `csv` are text nodes in the app; `family` (a
 * family spec, familySpec.ts) is a form and two drawings the app makes from the spec.
 */
export const ARTIFACT_FRAME_TYPES = ["markdown", "svg", "mermaid", "html"] as const;
export type ArtifactFrameType = (typeof ARTIFACT_FRAME_TYPES)[number];

/** Text of one version, in bytes of UTF-8. */
export const ARTIFACT_MAX_BYTES = 256 * 1024;
/** Text of one `mermaid` version, in bytes of UTF-8. */
export const ARTIFACT_MAX_BYTES_MERMAID = 32 * 1024;
/** Title: characters, one line. */
export const ARTIFACT_TITLE_MAX = 120;
/** Versions kept per artifact; the oldest are dropped, numbers never reused. */
export const ARTIFACT_MAX_VERSIONS = 50;
/** Artifacts per chat. */
export const ARTIFACTS_PER_CHAT = 200;
/** `csv` shown in the UI. */
export const ARTIFACT_CSV_MAX_ROWS = 5000;
export const ARTIFACT_CSV_MAX_COLS = 50;
/** The only URL schemes an image in an artifact may use (frame CSP). */
export const ARTIFACT_IMAGE_SCHEMES = ["data:", "blob:"] as const;

/** The Core route of the frame shell (E.5.2). */
export const ARTIFACT_FRAME_ROUTE = "/artifact-frame";
/**
 * The canary of the sandbox probe (A13): the probe's attacks aim here. The Core counts every
 * request under it (and every other stray request under the frame route); the count must stay 0.
 */
export const ARTIFACT_FRAME_CANARY_ROUTE = "/artifact-frame/canary";

/** Byte limit for a type. */
export function artifactMaxBytes(type: ArtifactType): number {
  return type === "mermaid" ? ARTIFACT_MAX_BYTES_MERMAID : type === "family" ? FAMILY_SPEC_MAX_BYTES : ARTIFACT_MAX_BYTES;
}

/** UTF-8 byte length of a text. */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Null when the text fits the type's limit, else an error to show. The text of a `family`
 * artifact must also be a valid family spec (t3lab.familyspec/1).
 */
export function checkArtifactText(type: ArtifactType, text: string): string | null {
  const max = artifactMaxBytes(type);
  const bytes = utf8Bytes(text);
  if (bytes > max) return `The text is ${bytes} bytes; a ${type} artifact may hold at most ${max} bytes.`;
  if (type === "family") {
    const r = parseFamilySpec(text);
    if (!r.ok) return `The text is not a valid family spec: ${r.errors.slice(0, 5).join(" ")}`;
  }
  return null;
}

// ---- Schemas -----------------------------------------------------------------------------

export const ArtifactIdSchema = z.string().regex(/^art_[0-9A-Za-z]{26}$/, "must be art_ followed by a ULID");

export const ArtifactTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(ARTIFACT_TITLE_MAX)
  .refine((t) => !/[\r\n]/.test(t), "must be one line");

/** Text of any type, up to the largest limit. The service also checks the type's own limit. */
export const ArtifactTextSchema = z
  .string()
  .refine((t) => utf8Bytes(t) <= ARTIFACT_MAX_BYTES, `must be at most ${ARTIFACT_MAX_BYTES} bytes of UTF-8`);

export const ArtifactLanguageSchema = z.string().min(1).max(40).regex(/^[A-Za-z0-9+#._-]+$/);

const VersionSchema = z.number().int().min(1);

export const ArtifactSchema = z.object({
  id: ArtifactIdSchema,
  conversationId: z.string().min(1),
  projectId: z.string().min(1).optional(),
  title: z.string(),
  type: ArtifactTypeSchema,
  language: z.string().optional(),
  latestVersion: VersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Set when deleted: the versions' text is gone, the events stay. */
  deletedAt: z.string().optional(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const ArtifactAuthorSchema = z.object({
  kind: z.enum(["user", "agent", "model", "tool", "knowledge", "memory", "system"]),
  id: z.string(),
  label: z.string().optional(),
});

export const ArtifactVersionInfoSchema = z.object({
  version: VersionSchema,
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.string(),
  runId: z.string().optional(),
  eventId: z.string().optional(),
  author: ArtifactAuthorSchema,
});
export type ArtifactVersionInfo = z.infer<typeof ArtifactVersionInfoSchema>;

// ---- Tool arguments (E.3.1) --------------------------------------------------------------

export const ArtifactCreateArgsSchema = z
  .object({
    title: ArtifactTitleSchema,
    type: ArtifactTypeSchema,
    text: ArtifactTextSchema,
    language: ArtifactLanguageSchema.optional(),
  })
  .superRefine((a, ctx) => {
    const err = checkArtifactText(a.type, a.text);
    if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["text"], message: err });
  });
export type ArtifactCreateArgs = z.infer<typeof ArtifactCreateArgsSchema>;

export const ArtifactReplaceEditSchema = z.object({ old: z.string().min(1), new: z.string() });
export type ArtifactReplaceEdit = z.infer<typeof ArtifactReplaceEditSchema>;

export const ArtifactUpdateArgsSchema = z
  .object({
    id: ArtifactIdSchema,
    text: ArtifactTextSchema.optional(),
    replace: z.array(ArtifactReplaceEditSchema).min(1).max(100).optional(),
    title: ArtifactTitleSchema.optional(),
    baseVersion: VersionSchema.optional(),
  })
  .refine((a) => (a.text === undefined) !== (a.replace === undefined), "give either text or replace, not both");
export type ArtifactUpdateArgs = z.infer<typeof ArtifactUpdateArgsSchema>;

export const ArtifactReadArgsSchema = z.object({ id: ArtifactIdSchema, version: VersionSchema.optional() });
export type ArtifactReadArgs = z.infer<typeof ArtifactReadArgsSchema>;

export const ArtifactListArgsSchema = z.object({});

/** `artifacts.export` (E.4.4): a version of an artifact of this chat as a file in the project folder. */
export const ArtifactExportArgsSchema = z.object({
  id: ArtifactIdSchema,
  /** Relative to the project folder. A `.pdf` path renders a `markdown` artifact as PDF. */
  path: z.string().trim().min(1).max(500),
  version: VersionSchema.optional(),
});
export type ArtifactExportArgs = z.infer<typeof ArtifactExportArgsSchema>;

// ---- Replace patch -----------------------------------------------------------------------

export type ApplyReplaceResult =
  | { ok: true; text: string }
  | { ok: false; index: number; matches: number; error: string };

/**
 * Applies the edits in order, each to the text the earlier ones left. Each `old` must occur
 * exactly once (overlapping occurrences count). On any failure nothing is applied and the error
 * names the entry.
 */
export function applyReplace(text: string, edits: readonly ArtifactReplaceEdit[]): ApplyReplaceResult {
  let out = text;
  for (const [i, { old, new: rep }] of edits.entries()) {
    const first = old.length === 0 ? -1 : out.indexOf(old);
    const matches = first < 0 ? 0 : out.indexOf(old, first + 1) < 0 ? 1 : 2;
    if (matches !== 1) {
      const what = matches === 0 ? "was not found" : "occurs more than once";
      return { ok: false, index: i, matches, error: `replace[${i}]: the old text ${what}; it must occur exactly once. Nothing was changed.` };
    }
    out = out.slice(0, first) + rep + out.slice(first + old.length);
  }
  return { ok: true, text: out };
}

// ---- Events (E.4.2) ----------------------------------------------------------------------

/** Payload of `artifact.created`, `artifact.updated` and `artifact.deleted`. No text. */
export const ArtifactEventPayloadSchema = z.object({
  artifactId: ArtifactIdSchema,
  title: z.string(),
  type: ArtifactTypeSchema,
  version: VersionSchema,
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ArtifactEventPayload = z.infer<typeof ArtifactEventPayloadSchema>;

// ---- Frame messages (E.5.4) --------------------------------------------------------------

/** App → shell. */
export const ArtifactFrameRenderSchema = z.object({
  t3art: z.literal(1),
  kind: z.literal("render"),
  type: z.enum(ARTIFACT_FRAME_TYPES),
  html: z.string(),
  scripts: z.boolean(),
  theme: z.record(z.string(), z.string()),
});
export type ArtifactFrameRender = z.infer<typeof ArtifactFrameRenderSchema>;

/** Shell → app. The app clamps `height` and shows `text` as text only. */
export const ArtifactShellMessageSchema = z.object({
  t3art: z.literal(1),
  kind: z.enum(["ready", "beat", "size", "error"]),
  height: z.number().finite().min(0).optional(),
  text: z.string().max(2000).optional(),
});
export type ArtifactShellMessage = z.infer<typeof ArtifactShellMessageSchema>;

// ---- RPC (pattern of ops.ts; spread into api.ts by A07) ----------------------------------

export const ArtifactRequestSchemas = {
  /** The artifacts of one chat, deleted ones included. */
  "artifact.list": z.object({ conversationId: z.string().min(1).max(100) }),
  /** One artifact, its version list and the text of one version (the latest when left out). */
  "artifact.get": z.object({ id: ArtifactIdSchema, version: VersionSchema.optional() }),
  /** Sets deletedAt and empties the text of every version. Desktop only. */
  "artifact.delete": z.object({ id: ArtifactIdSchema }),
  /** A new version with the text of an older one (E.4.1: "Restore v2"). The person at the PC only. */
  "artifact.restore": z.object({ id: ArtifactIdSchema, version: VersionSchema }),
  /**
   * A new version written by the user in the app (the form of a `family` artifact). It fails when
   * `baseVersion` is no longer the latest. The person at the PC only; agents use their tools.
   */
  "artifact.edit": z.object({ id: ArtifactIdSchema, text: ArtifactTextSchema, baseVersion: VersionSchema }),
  /**
   * "Open as artifact" on a code block of a chat (A16): a new artifact written by the user. The
   * person at the PC only; agents use their tools. The service checks the type's limit and keys.
   */
  "artifact.create": z.object({
    conversationId: z.string().min(1).max(100),
    title: ArtifactTitleSchema,
    type: ArtifactTypeSchema,
    text: ArtifactTextSchema,
    language: ArtifactLanguageSchema.optional(),
  }),
  /** A `markdown` version as a PDF file (E.4.4, A17), for the UI to save as a download. Reads only. */
  "artifact.exportPdf": z.object({ id: ArtifactIdSchema, version: VersionSchema.optional() }),
  /** What the canary of the frame route saw since the Core started (A13). The person at the PC only. */
  "artifact.probeCanary": z.object({}),
};

export interface ArtifactResults {
  "artifact.list": Artifact[];
  /** text is empty when the artifact is deleted. */
  "artifact.get": { artifact: Artifact; versions: ArtifactVersionInfo[]; version: number; text: string };
  "artifact.delete": Artifact;
  /** The artifact after the write and the new version. */
  "artifact.restore": { artifact: Artifact; version: ArtifactVersionInfo };
  "artifact.edit": { artifact: Artifact; version: ArtifactVersionInfo };
  /** The new artifact and its v1. */
  "artifact.create": { artifact: Artifact; version: ArtifactVersionInfo };
  "artifact.exportPdf": ArtifactPdfFile;
  /** `hits` counts every stray request; `paths` are the newest (path only, no query, at most 100). */
  "artifact.probeCanary": { hits: number; paths: string[] };
}

// ---- "Open as artifact" on a fenced code block (A16) ---------------------------------------

/** The fence languages that may become an artifact, and the type each becomes. */
const FENCE_TYPES: Record<string, Exclude<ArtifactType, "code">> = {
  html: "html", htm: "html", xhtml: "html",
  svg: "svg",
  mermaid: "mermaid", mmd: "mermaid",
  markdown: "markdown", md: "markdown",
  csv: "csv",
};

/**
 * The artifact type a fenced block of an answer becomes with "Open as artifact": html, svg,
 * mermaid, markdown or csv (by the fence's language, any case). Any other block gets none.
 */
export function fenceArtifactType(lang: string): Exclude<ArtifactType, "code"> | undefined {
  const key = lang.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(FENCE_TYPES, key) ? FENCE_TYPES[key] : undefined;
}

const decodeEntities = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/**
 * A title the block names itself: the first `# heading` of Markdown, the `<title>` of HTML or
 * SVG, the `title` line of a Mermaid diagram. One line, at most ARTIFACT_TITLE_MAX characters;
 * undefined when the block names none (the UI then uses "<Type> from the chat").
 */
export function fenceArtifactTitle(type: ArtifactType, text: string): string | undefined {
  let found: string | undefined;
  if (type === "markdown") found = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(text)?.[1];
  else if (type === "html" || type === "svg") {
    const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1];
    found = m === undefined ? undefined : decodeEntities(m.replace(/<[^>]*>/g, ""));
  } else if (type === "mermaid") found = /^[ \t]*title[ \t]*:?[ \t]+(.+)$/m.exec(text)?.[1];
  const one = found?.replace(/\s+/g, " ").trim();
  return one ? one.slice(0, ARTIFACT_TITLE_MAX).trim() : undefined;
}

/** The answer of artifact.exportPdf: the bytes (base64) and a safe file name. */
export interface ArtifactPdfFile {
  name: string;
  mime: "application/pdf";
  size: number;
  pages: number;
  version: number;
  base64: string;
}

// ---- File names (E.4.4) ------------------------------------------------------------------

const TYPE_EXT: Record<Exclude<ArtifactType, "code">, string> = { markdown: "md", csv: "csv", svg: "svg", mermaid: "mmd", html: "html", family: "json" };

const LANGUAGE_EXT: Record<string, string> = {
  python: "py", py: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts", tsx: "tsx", jsx: "jsx",
  csharp: "cs", "c#": "cs", cs: "cs", c: "c", cpp: "cpp", "c++": "cpp", java: "java", go: "go", rust: "rs", rs: "rs",
  ruby: "rb", php: "php", shell: "sh", bash: "sh", sh: "sh", powershell: "ps1", ps1: "ps1", sql: "sql", json: "json",
  yaml: "yaml", yml: "yml", xml: "xml", css: "css", html: "html", lisp: "lsp", autolisp: "lsp", vb: "vb", vbnet: "vb",
  dynamo: "dyn", kotlin: "kt", swift: "swift", lua: "lua", r: "r", toml: "toml", ini: "ini", markdown: "md", md: "md",
};

/**
 * `html` with a `<meta http-equiv="Content-Security-Policy">` as the first element of its `<head>`
 * (a head is added when the page has none), for a saved or exported page (E.4.4).
 */
export function htmlWithMetaCsp(html: string, csp: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">`;
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length);
  const root = /<html(?:\s[^>]*)?>/i.exec(html);
  if (root) return html.slice(0, root.index + root[0].length) + `<head>${meta}</head>` + html.slice(root.index + root[0].length);
  return `<!doctype html><html><head>${meta}</head><body>${html}</body></html>`;
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A safe file name for Save: ASCII letters, digits, `-` and `_`, then the type's extension. */
export function artifactFileName(title: string, type: ArtifactType, language?: string): string {
  let base = title
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 80)
    .replace(/[-_]+$/, "");
  if (!base) base = "artifact";
  if (WINDOWS_RESERVED.test(base)) base += "_";
  const ext = type === "code" ? (language && LANGUAGE_EXT[language.toLowerCase()]) || "txt" : TYPE_EXT[type];
  return `${base}.${ext}`;
}
