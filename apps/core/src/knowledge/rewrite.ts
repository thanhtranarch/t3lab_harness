/**
 * Query rewrite (docs/architecture.md 8.3 step 1, Knowledge 3). A chat question becomes at
 * most 3 search queries: the question itself, then a glossary rewrite (Vietnamese building-code
 * abbreviations expanded or shortened, synonyms), then either a rewrite by the helper chat
 * model (background priority) or a variant without diacritics. All of them are searched and
 * the results fused with reciprocal rank fusion.
 *
 * The glossary is data: glossary.json here, plus the user's knowledge-glossary.json in the
 * data folder (same format), merged.
 */
import { existsSync, readFileSync } from "node:fs";
import type { KnowledgeModelRef } from "@t3lab/protocol";
import { fold } from "../drawings/sheets.js";
import type { ProviderRegistry } from "../providers/registry.js";
import builtin from "./glossary.json" with { type: "json" };
import { foldAligned } from "./chunk.js";
import { chatText } from "./rerank.js";

export const MAX_QUERIES = 3;

export interface Glossary {
  abbreviations: { abbr: string; expansions: string[] }[];
  synonyms: string[][];
}

export const BUILTIN_GLOSSARY: Glossary = { abbreviations: builtin.abbreviations, synonyms: builtin.synonyms };

/** The built-in glossary merged with a user file (missing or broken file: built-in only, with the error). */
export function loadGlossary(file?: string): { glossary: Glossary; error?: string } {
  if (!file || !existsSync(file)) return { glossary: BUILTIN_GLOSSARY };
  try {
    const u = JSON.parse(readFileSync(file, "utf8")) as Partial<Glossary>;
    const abbreviations = [...(Array.isArray(u.abbreviations) ? u.abbreviations.filter((a) => typeof a?.abbr === "string" && Array.isArray(a.expansions)) : []), ...BUILTIN_GLOSSARY.abbreviations];
    const synonyms = [...(Array.isArray(u.synonyms) ? u.synonyms.filter((s) => Array.isArray(s) && s.every((x) => typeof x === "string")) : []), ...BUILTIN_GLOSSARY.synonyms];
    return { glossary: { abbreviations, synonyms } };
  } catch (err) {
    return { glossary: BUILTIN_GLOSSARY, error: `${file}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** The glossary with extra files merged in, in order (knowledge pack glossaries, card BK07). A file that does not read is skipped with its error. */
export function withGlossaryFiles(base: Glossary, files: readonly string[]): { glossary: Glossary; errors: string[] } {
  const abbreviations = [...base.abbreviations];
  const synonyms = [...base.synonyms];
  const errors: string[] = [];
  for (const file of files) {
    try {
      const u = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as Partial<Glossary>;
      const have = new Set(abbreviations.map((a) => a.abbr.toLowerCase()));
      for (const a of Array.isArray(u.abbreviations) ? u.abbreviations : []) {
        if (typeof a?.abbr !== "string" || !Array.isArray(a.expansions) || have.has(a.abbr.toLowerCase())) continue;
        abbreviations.push({ abbr: a.abbr, expansions: a.expansions.filter((x): x is string => typeof x === "string") });
      }
      for (const g of Array.isArray(u.synonyms) ? u.synonyms : []) if (Array.isArray(g) && g.every((x) => typeof x === "string")) synonyms.push(g);
    } catch (err) {
      errors.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { glossary: { abbreviations, synonyms }, errors };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A phrase as a whole-word pattern over folded text. */
const phrase = (p: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(fold(p)).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "gu");

/**
 * Glossary rewrite: each abbreviation in the query is replaced by its first expansion, and an
 * expansion found in the query is replaced by its abbreviation; a synonym phrase is replaced by
 * the next one of its group. Works on folded text (case and diacritics ignored), so the result
 * is folded too; keyword search folds anyway.
 */
export function glossaryRewrite(query: string, g: Glossary): string | undefined {
  let q = query.normalize("NFC");
  const before = q;
  /** Replaces the first whole-word match of `p` (case and diacritics ignored) with `by`. */
  const sub = (p: string, by: string): boolean => {
    const f = foldAligned(q);
    const re = phrase(p);
    const m = re.exec(f);
    if (!m) return false;
    q = q.slice(0, m.index) + by + q.slice(m.index + m[0].length);
    return true;
  };
  for (const a of g.abbreviations) {
    if (sub(a.abbr, a.expansions[0]!)) continue;
    for (const e of a.expansions) if (sub(e, a.abbr)) break;
  }
  for (const group of g.synonyms) {
    if (group.length < 2) continue;
    const f = foldAligned(q);
    const i = group.findIndex((s) => phrase(s).test(f));
    if (i >= 0) sub(group[i]!, group[(i + 1) % group.length]!);
  }
  q = q.replace(/\s+/g, " ").trim();
  return q && q !== before.replace(/\s+/g, " ").trim() ? q : undefined;
}

/** The query without diacritics ("phòng cháy" → "phong chay"), when that differs. */
export function foldedVariant(query: string): string | undefined {
  const f = fold(query).replace(/\s+/g, " ").trim();
  return f && f !== query.toLowerCase().replace(/\s+/g, " ").trim() ? f : undefined;
}

const REWRITE = `You turn a question about building codes, specifications and BIM documents into one short keyword search query.
Keep codes and numbers exactly (QCVN 06:2022, EI 60, A-101). Expand abbreviations (PCCC means phòng cháy chữa cháy). Use the language of the question.
Reply with the query only, on one line, no quotes.`;

export async function llmRewrite(providers: ProviderRegistry, ref: KnowledgeModelRef, question: string, signal?: AbortSignal): Promise<string | undefined> {
  const text = await chatText(providers, ref, [
    { role: "system", parts: [{ type: "text", text: REWRITE }] },
    { role: "user", parts: [{ type: "text", text: question.slice(0, 1000) }] },
  ], 80, signal);
  const line = text.split(/\r?\n/).map((l) => l.trim().replace(/^["'`]|["'`]$/g, "")).find(Boolean);
  return line ? line.slice(0, 300) : undefined;
}

/**
 * Keeps the first of queries that are the same apart from case and punctuation, at most
 * MAX_QUERIES. Diacritics count: "phong chay" is another query than "phòng cháy" for the
 * meaning search (keyword search ignores them either way).
 */
export function dedupeQueries(qs: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of qs) {
    const t = q?.trim();
    if (!t) continue;
    const k = t.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= MAX_QUERIES) break;
  }
  return out;
}

export interface RewriteOptions {
  glossary: boolean;
  /** The helper chat model, when the user turned the LLM rewrite on and picked one. */
  llm?: { providers: ProviderRegistry; ref: KnowledgeModelRef };
  signal?: AbortSignal;
}

/** Up to 3 queries: the question, the glossary rewrite, then the LLM rewrite or the variant without diacritics. */
export async function rewriteQuery(question: string, g: Glossary, opts: RewriteOptions): Promise<{ queries: string[]; notes: string[] }> {
  const notes: string[] = [];
  const q = question.trim();
  const gl = opts.glossary ? glossaryRewrite(q, g) : undefined;
  let third: string | undefined;
  if (opts.llm) {
    try {
      third = await llmRewrite(opts.llm.providers, opts.llm.ref, q, opts.signal);
    } catch (err) {
      notes.push(`Query rewrite with ${opts.llm.ref.model} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const folded = opts.glossary ? foldedVariant(q) : undefined;
  return { queries: dedupeQueries([q, gl, third, folded]), notes };
}
