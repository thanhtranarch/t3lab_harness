/**
 * Generative BIM UI blocks (docs/review-opencode-harnessrouter.md P5). An agent may put a fenced
 * block with the language `t3ui` and one JSON object in its answer; the chat draws it as a BIM
 * view with actions instead of text: Revit elements with "Select in Revit", sheets with "Open
 * sheet", a plain table, or numbered steps. A block that does not validate is shown as text,
 * so nothing the agent wrote is lost.
 */
import { z } from "zod";

const Cell = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);

export const UiBlockSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("elements"),
    title: z.string().max(200).optional(),
    /** The Revit document (path, file name or title); the active one when left out. */
    document: z.string().max(500).optional(),
    rows: z.array(z.object({
      id: z.number().int(),
      name: z.string().max(300).optional(),
      category: z.string().max(200).optional(),
      level: z.string().max(200).optional(),
      note: z.string().max(500).optional(),
    })).min(1).max(500),
  }),
  z.object({
    kind: z.literal("sheets"),
    title: z.string().max(200).optional(),
    rows: z.array(z.object({
      number: z.string().max(50),
      title: z.string().max(300).optional(),
      /** The PDF in the project folder and its 1-based page, for "Open sheet". */
      file: z.string().max(1000).optional(),
      page: z.number().int().min(1).optional(),
      note: z.string().max(500).optional(),
    })).min(1).max(500),
  }),
  z.object({
    kind: z.literal("table"),
    title: z.string().max(200).optional(),
    columns: z.array(z.string().max(200)).min(1).max(20),
    rows: z.array(z.array(Cell).max(20)).max(1000),
  }),
  z.object({
    kind: z.literal("steps"),
    title: z.string().max(200).optional(),
    items: z.array(z.string().max(1000)).min(1).max(50),
  }),
]);
export type UiBlock = z.infer<typeof UiBlockSchema>;

export type AnswerPart = { kind: "text"; text: string } | { kind: "block"; block: UiBlock };

export const UI_BLOCK_LANG = "t3ui";
const FENCE = /```t3ui[ \t]*\r?\n([\s\S]*?)\r?\n?```/g;

/** Splits an answer into text and validated blocks. Invalid blocks stay in the text as written. */
export function splitAnswer(text: string): AnswerPart[] {
  if (!text.includes("```" + UI_BLOCK_LANG)) return [{ kind: "text", text }];
  const out: AnswerPart[] = [];
  let last = 0;
  const pushText = (s: string) => {
    if (!s.trim()) return;
    const prev = out.at(-1);
    if (prev?.kind === "text") prev.text += s;
    else out.push({ kind: "text", text: s });
  };
  for (const m of text.matchAll(FENCE)) {
    pushText(text.slice(last, m.index));
    let block: UiBlock | undefined;
    try {
      const r = UiBlockSchema.safeParse(JSON.parse(m[1]!));
      if (r.success) block = r.data;
    } catch {
      /* not JSON: keep as text */
    }
    if (block) out.push({ kind: "block", block });
    else pushText(m[0]);
    last = m.index! + m[0].length;
  }
  pushText(text.slice(last));
  return out.length ? out : [{ kind: "text", text }];
}

/** One line for the native agent's harness instructions when Revit or drawing tools are there. */
export const UI_BLOCKS_INSTRUCTIONS =
  'When you list Revit elements, sheets or a table, you may add one fenced block with the language t3ui and one JSON object, which the app draws with buttons: {"kind":"elements","rows":[{"id":123,"name":"…","category":"…","level":"…"}]}, {"kind":"sheets","rows":[{"number":"A-101","title":"…","file":"Drawings/A.pdf","page":3}]}, {"kind":"table","columns":["…"],"rows":[["…"]]} or {"kind":"steps","items":["…"]}. Use only ids, numbers and files from tool results.';
