/**
 * Reranking (docs/architecture.md 8.3, Knowledge 3). After keyword + vector fusion, the top
 * passages are scored again against the question:
 *  - with a rerank model on a `/rerank` endpoint (llama.cpp server, vLLM, Jina, Cohere v2, TEI), or
 *  - with a chat model the user picked, in one batched prompt with strict JSON output, at
 *    background priority, with short passages only.
 * Scores are 0..1, higher is better.
 */
import type { ChatMessage, KnowledgeModelRef } from "@t3lab/protocol";
import type { ProviderRegistry } from "../providers/registry.js";

/** Characters of each passage sent to an LLM reranker (cheap: short passages only). */
export const LLM_PASSAGE_CHARS = 360;
/** Characters of each passage sent to a rerank model. */
export const MODEL_PASSAGE_CHARS = 2000;

/** A logit-style score (llama.cpp returns raw scores) mapped into 0..1. Scores already in 0..1 stay. */
export function normalizeScores(scores: number[]): number[] {
  if (scores.every((s) => s >= 0 && s <= 1)) return scores;
  return scores.map((s) => 1 / (1 + Math.exp(-s)));
}

/**
 * Reads the answer of a `/rerank` endpoint. Two shapes:
 * - `{ results: [{ index, relevance_score }] }` (Jina, Cohere v2, vLLM, llama.cpp with `documents`)
 * - `[{ index, score }]` (TEI's native /rerank, llama.cpp with `texts`)
 */
export function parseRerankResponse(body: unknown, n: number): number[] {
  const list = Array.isArray(body) ? body : (body as { results?: unknown })?.results;
  if (!Array.isArray(list)) throw new Error("The rerank answer has no results");
  const out = new Array<number>(n).fill(Number.NaN);
  for (const r of list as { index?: unknown; relevance_score?: unknown; score?: unknown }[]) {
    const i = r.index;
    const s = typeof r.relevance_score === "number" ? r.relevance_score : r.score;
    if (typeof i === "number" && Number.isInteger(i) && i >= 0 && i < n && typeof s === "number" && Number.isFinite(s)) out[i] = s;
  }
  if (out.some((s) => Number.isNaN(s))) throw new Error(`The rerank answer scored ${out.filter((s) => !Number.isNaN(s)).length} of ${n} passages`);
  return normalizeScores(out);
}

const STRICT = `You rank search results. For each numbered passage, rate how well it answers the query, from 0 (unrelated) to 1 (answers it directly).
Reply with JSON only, no other text: {"scores": [s1, s2, ...]} with exactly one number per passage, in the order given.`;

export function llmRerankMessages(query: string, passages: string[]): ChatMessage[] {
  const body = passages.map((p, i) => `[${i + 1}] ${p.replace(/\s+/g, " ").trim().slice(0, LLM_PASSAGE_CHARS)}`).join("\n");
  return [
    { role: "system", parts: [{ type: "text", text: STRICT }] },
    { role: "user", parts: [{ type: "text", text: `Query: ${query}\n\nPassages:\n${body}` }] },
  ];
}

/** Strict: a JSON object with "scores", one number in 0..1 per passage. Anything else is refused. */
export function parseLlmScores(text: string, n: number): number[] {
  const m = /\{[\s\S]*\}/.exec(text.replace(/```(?:json)?/g, ""));
  if (!m) throw new Error("The model did not answer with JSON");
  let v: unknown;
  try {
    v = JSON.parse(m[0]);
  } catch {
    throw new Error("The model's JSON could not be read");
  }
  const s = (v as { scores?: unknown }).scores;
  if (!Array.isArray(s) || s.length !== n) throw new Error(`The model gave ${Array.isArray(s) ? s.length : 0} scores for ${n} passages`);
  if (!s.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1)) throw new Error("The model gave scores outside 0..1");
  return s as number[];
}

/** Collects the text of one chat request (no tools, no streaming to the UI). */
export async function chatText(providers: ProviderRegistry, ref: Pick<KnowledgeModelRef, "accountId" | "model">, messages: ChatMessage[], maxOutputTokens: number, signal?: AbortSignal): Promise<string> {
  let text = "";
  const timeout = AbortSignal.timeout(60_000);
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
  for await (const ev of providers.chat(ref.accountId, { model: ref.model, messages, maxOutputTokens, toolChoice: "none", signal: sig }, "background")) {
    if (ev.type === "text_delta") text += ev.text;
    else if (ev.type === "error") throw new Error(ev.message);
  }
  return text;
}

export async function rerankWithLlm(providers: ProviderRegistry, ref: KnowledgeModelRef, query: string, passages: string[], signal?: AbortSignal): Promise<number[]> {
  if (!passages.length) return [];
  const text = await chatText(providers, ref, llmRerankMessages(query, passages), 40 + passages.length * 8, signal);
  return parseLlmScores(text, passages.length);
}

export async function rerankWithModel(providers: ProviderRegistry, ref: KnowledgeModelRef, query: string, passages: string[], signal?: AbortSignal): Promise<number[]> {
  const adapter = providers.get(ref.accountId);
  if (!adapter?.rerank) throw new Error(`${ref.label} has no rerank endpoint`);
  if (!passages.length) return [];
  return adapter.rerank(ref.model, query, passages.map((p) => p.slice(0, MODEL_PASSAGE_CHARS)), signal);
}
