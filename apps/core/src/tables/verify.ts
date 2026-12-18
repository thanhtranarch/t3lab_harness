/**
 * Stage 2 of scanned tables (docs/architecture.md 8.1 "Scanned tables"): the request to a vision
 * model, the strict check of its JSON answer, and the merge rules.
 *
 * Merge: where the model and OCR agree, the cell's confidence goes up. Where they disagree, the
 * model's text wins, the cell is marked "AI-corrected" and the OCR text is kept in `alt`. An
 * answer that is not valid JSON of the schema changes nothing: the draft is kept, with a note.
 * Cells the user edited are never changed by the model.
 */
import { scanTableConfidence, scanTableRows, type ChatRequest, type JsonSchema, type ProviderKind, type ScanCell, type ScanTable, type ScanVerifyInfo } from "@t3lab/protocol";
import { z } from "zod";
import { markdownTable } from "../knowledge/formats.js";

/** Confidence of a cell the model corrected (the model is trusted, but it was a disagreement). */
export const AI_CORRECTED_CONF = 0.85;

/** Raised confidence when model and OCR read the same text: most of the remaining doubt goes. */
export const agreedConf = (c: number) => Math.round((1 - (1 - c) * 0.3) * 1000) / 1000;

const AnswerCell = z.object({
  r: z.number().int().min(0),
  c: z.number().int().min(0),
  rs: z.number().int().min(1).default(1),
  cs: z.number().int().min(1).default(1),
  text: z.string().max(4000),
  changed: z.boolean().default(false),
  reason: z.string().max(500).optional(),
});
export const VerifyAnswerSchema = z.object({
  rows: z.number().int().min(1).max(2000),
  cols: z.number().int().min(1).max(200),
  cells: z.array(AnswerCell).max(20_000),
  notes: z.string().max(2000).optional(),
});
export type VerifyAnswer = z.infer<typeof VerifyAnswerSchema>;

/** The JSON schema the model is asked to follow (also sent as text: not every API takes a schema). */
export const VERIFY_JSON_SCHEMA = {
  type: "object",
  required: ["rows", "cols", "cells"],
  additionalProperties: false,
  properties: {
    rows: { type: "integer", minimum: 1 },
    cols: { type: "integer", minimum: 1 },
    cells: {
      type: "array",
      items: {
        type: "object",
        required: ["r", "c", "rs", "cs", "text", "changed"],
        additionalProperties: false,
        properties: {
          r: { type: "integer", minimum: 0, description: "row of the top-left slot, from 0" },
          c: { type: "integer", minimum: 0, description: "column of the top-left slot, from 0" },
          rs: { type: "integer", minimum: 1, description: "rows the cell spans" },
          cs: { type: "integer", minimum: 1, description: "columns the cell spans" },
          text: { type: "string", description: "the text exactly as printed in the image" },
          changed: { type: "boolean", description: "true when this text differs from the draft" },
          reason: { type: "string", description: "why it changed, in a few words" },
        },
      },
    },
    notes: { type: "string" },
  },
} as const;

const SYSTEM = [
  "You check a table that OCR read from a scanned drawing or document page.",
  "You get the image of the table and the OCR draft. Compare every cell of the draft with the image and correct the text where the OCR is wrong.",
  "Rules: copy text exactly as printed (keep Vietnamese diacritics, units, symbols such as x, ×, ², and number formats like 16,2); keep the draft's grid (r, c, rs, cs) unless the image clearly shows other rows, columns or merged cells; give every cell of the grid, empty ones with \"\"; set changed to true and give a short reason for every cell whose text you change; do not guess text you cannot see: keep the draft's text then.",
  `Answer with one JSON object only, no prose and no code fence, following this JSON schema: ${JSON.stringify(VERIFY_JSON_SCHEMA)}`,
].join("\n");

/** The draft as the model sees it: Markdown for reading, JSON cells for answering. */
export function verifyRequest(t: ScanTable, image: { mediaType: string; data: string }, model: string, maxOutputTokens: number): ChatRequest {
  const rows = scanTableRows(t);
  const cells = t.cells.map((c) => ({ r: c.r, c: c.c, rs: c.rs, cs: c.cs, text: c.text }));
  const text = [
    `OCR draft: ${t.rows} rows x ${t.cols} columns, ${t.headerRows} header row${t.headerRows === 1 ? "" : "s"}${t.rotated ? ", scanned sideways (the image is as on the page)" : ""}.`,
    "Markdown (a merged cell's text is in its top-left slot):",
    rows.length ? markdownTable(rows) : "(empty)",
    "Cells as JSON:",
    JSON.stringify({ rows: t.rows, cols: t.cols, cells }),
  ].join("\n");
  return {
    model,
    maxOutputTokens,
    // Constrained output where the server can (LM21); the schema stays in the text for the others.
    responseSchema: { name: "table_rows", schema: VERIFY_JSON_SCHEMA as unknown as JsonSchema },
    messages: [
      { role: "system", parts: [{ type: "text", text: SYSTEM }] },
      { role: "user", parts: [{ type: "text", text }, { type: "image", mediaType: image.mediaType, data: image.data }] },
    ],
  };
}

/** Strict: one JSON object (a code fence around it is tolerated), every cell inside the grid, no overlaps. */
export function parseVerifyAnswer(raw: string): { ok: true; value: VerifyAnswer } | { ok: false; error: string } {
  let s = raw.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  if (fence) s = fence[1]!.trim();
  let json: unknown;
  try {
    json = JSON.parse(s);
  } catch (err) {
    return { ok: false, error: `not JSON (${err instanceof Error ? err.message.slice(0, 80) : "parse error"})` };
  }
  const p = VerifyAnswerSchema.safeParse(json);
  if (!p.success) return { ok: false, error: `does not follow the schema (${p.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")})` };
  const v = p.data;
  const taken = new Set<string>();
  for (const c of v.cells) {
    if (c.r + c.rs > v.rows || c.c + c.cs > v.cols) return { ok: false, error: `cell ${c.r},${c.c} lies outside the ${v.rows} x ${v.cols} grid` };
    for (let r = c.r; r < c.r + c.rs; r++)
      for (let k = c.c; k < c.c + c.cs; k++) {
        const key = `${r},${k}`;
        if (taken.has(key)) return { ok: false, error: `cells overlap at ${key}` };
        taken.add(key);
      }
  }
  return { ok: true, value: v };
}

const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/** Applies a checked answer to a draft (see the merge rules at the top). */
export function mergeVerify(t: ScanTable, v: VerifyAnswer, info: Omit<ScanVerifyInfo, "ok" | "changed" | "note">): ScanTable {
  const at = new Map(v.cells.map((c) => [`${c.r},${c.c}`, c]));
  const sameGrid = v.rows === t.rows && v.cols === t.cols;
  let changed = 0;
  const one = (d: ScanCell | undefined, m: VerifyAnswer["cells"][number] | undefined, slot: { r: number; c: number; rs: number; cs: number }): ScanCell => {
    const base: ScanCell = d ? { ...d, ...slot } : { ...slot, text: "", conf: 0.5 };
    if (!m || base.changed === "user") return base;
    if (norm(m.text) === norm(base.text)) return { ...base, conf: agreedConf(base.conf), agreed: true };
    changed++;
    return { ...base, text: m.text, alt: base.alt ?? base.text, changed: "ai", reason: m.reason?.trim() || "The model read the image differently", conf: AI_CORRECTED_CONF, agreed: false };
  };
  let cells: ScanCell[];
  let note: string | undefined;
  if (sameGrid) {
    // Same grid: the draft's spans stay; each cell is checked against the model's cell at its slot.
    cells = t.cells.map((d) => one(d, at.get(`${d.r},${d.c}`), { r: d.r, c: d.c, rs: d.rs, cs: d.cs }));
  } else {
    // The model saw another grid: its cells, each compared with the draft cell that covered that slot.
    const cover = (r: number, c: number) => t.cells.find((d) => r >= d.r && r < d.r + d.rs && c >= d.c && c < d.c + d.cs);
    cells = v.cells.map((m) => {
      const d = cover(m.r, m.c);
      const keep = d && d.r === m.r && d.c === m.c ? d : d ? { ...d, box: undefined } : undefined;
      return one(keep ? { ...keep } : undefined, m, { r: m.r, c: m.c, rs: m.rs, cs: m.cs });
    });
    note = `The model saw ${v.rows} x ${v.cols} instead of ${t.rows} x ${t.cols}; its grid is used.`;
  }
  const out: ScanTable = {
    ...t,
    rows: sameGrid ? t.rows : v.rows,
    cols: sameGrid ? t.cols : v.cols,
    cells: cells.map((c) => (c.box === undefined ? (({ box: _b, ...rest }) => rest)(c) : c)),
    method: "ocr+ai",
    verify: { ...info, ok: true, changed, ...(note || v.notes ? { note: [note, v.notes?.trim()].filter(Boolean).join(" ") } : {}) },
  };
  out.confidence = scanTableConfidence(out.cells, t.detection === "borderless");
  return out;
}

/** The draft is kept; the run notes why. */
export function keepDraft(t: ScanTable, info: Omit<ScanVerifyInfo, "ok" | "changed" | "note">, why: string): ScanTable {
  return { ...t, verify: { ...info, ok: false, changed: 0, note: why } };
}

/**
 * Image limits per provider kind: the long side the API reads without scaling down, and the
 * largest upload. Local servers get a modest size (vision models there resize anyway).
 */
export function imageLimits(kind: ProviderKind | undefined): { maxSide: number; maxBytes: number } {
  switch (kind) {
    case "anthropic":
      return { maxSide: 1568, maxBytes: 3_700_000 }; // 5 MB per image, as base64
    case "openai":
      return { maxSide: 2048, maxBytes: 15_000_000 };
    case "gemini":
      return { maxSide: 3072, maxBytes: 15_000_000 };
    default:
      return { maxSide: 1344, maxBytes: 3_000_000 };
  }
}

/** Rough tokens of one table: the image (about w x h / 750, as Anthropic documents), the draft text, and the answer. */
export function estimateTableTokens(t: Pick<ScanTable, "box" | "cells" | "rows" | "cols">, maxSide: number): number {
  const scale = Math.min(200 / 72, maxSide / Math.max(1, t.box.w, t.box.h));
  const img = Math.ceil((t.box.w * scale * t.box.h * scale) / 750);
  const text = t.cells.reduce((s, c) => s + c.text.length, 0);
  const draft = Math.ceil((text * 2 + t.cells.length * 30) / 4);
  const answer = Math.ceil((text + t.cells.length * 60) / 4);
  return img + draft + answer + 900; // + the instructions and schema
}
