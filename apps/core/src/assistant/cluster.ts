/**
 * Which card a new signal belongs to (roadmap/ab-bim-assistant.md AB.5 "Cluster and dedupe", card
 * BA07). A signal joins a card when they share a thread, an issue, an element or a file (the exact
 * keys of @t3lab/assistant-core `clusterKeys`), or when the card has the same zone and discipline
 * and a similar title within 7 days. A signal on an existing card becomes a line in its timeline,
 * not a new card. Rules only.
 */
import { clusterKeys, fold, type Card, type Guess, type Signal } from "@t3lab/assistant-core";

export const CLUSTER = {
  /** The fuzzy rule looks this far back from the signal. */
  days: 7,
  /** Two titles are similar from this share of common words (Jaccard). */
  similarity: 0.5,
} as const;

/** Words that say nothing about the topic: the words the sources add, and common English and Vietnamese ones. */
const STOP = new Set([
  "a", "an", "the", "of", "on", "in", "at", "to", "for", "and", "or", "is", "are", "be", "with", "from", "by", "re", "fw", "fwd", "please", "pls",
  "new", "issue", "issues", "updated", "update", "changed", "added", "sheet", "pdf", "file", "question", "answered", "clash", "change", "set", "applied", "changes",
  "va", "cua", "o", "tai", "cho", "la", "cac", "nhung", "voi", "da", "can", "khong", "duoc", "mot", "nay", "do", "ve", "theo", "trong",
]);

/** The topic words of a title (folded, no stop words, no file extensions). */
export function titleWords(title: string): Set<string> {
  const words = fold(title.replace(/\.[A-Za-z0-9]{2,4}\b/g, " ")).split(/[^\p{L}\p{N}]+/u);
  return new Set(words.filter((w) => w.length >= 2 && !STOP.has(w)));
}

/** Common words over all words (0 to 1). */
export function titleSimilarity(a: string, b: string): number {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x.size || !y.size) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / (x.size + y.size - common);
}

export interface ClusterMatch {
  cardId: string;
  /** "key": a shared thread, issue, element or file; "topic": same zone, discipline and a similar title. */
  by: "key" | "topic";
  reason: string;
}

export interface ClusterLookup {
  /** Card ids that hold any of these exact keys, the most recently changed first. */
  cardsByKeys(keys: readonly string[]): string[];
  /** Cards of the project changed since this ISO time. */
  cardsSince(projectId: string | null, since: string): Card[];
}

const top = (gs: readonly Guess[]): Guess | undefined => [...gs].sort((a, b) => b.confidence - a.confidence)[0];

/**
 * The card a signal joins, or undefined for a new card. Exact keys first; then the topic rule, which
 * needs a zone and a discipline on both sides (a guess of nothing never joins).
 */
export function findCluster(signal: Signal, lookup: ClusterLookup): ClusterMatch | undefined {
  const keys = clusterKeys(signal);
  const exact = lookup.cardsByKeys(keys)[0];
  if (exact) return { cardId: exact, by: "key", reason: `shares ${keys.map((k) => k.split(":")[0]).filter((v, i, a) => a.indexOf(v) === i).join(", ")}` };

  const zone = top(signal.zoneGuess)?.value;
  const discipline = top(signal.disciplineGuess)?.value;
  if (!zone || !discipline) return undefined;
  const since = new Date(Date.parse(signal.time) - CLUSTER.days * 86_400_000).toISOString();
  let bestMatch: { card: Card; score: number } | undefined;
  for (const card of lookup.cardsSince(signal.projectId, since)) {
    if (card.zone?.value !== zone || card.discipline?.value !== discipline) continue;
    const score = Math.max(titleSimilarity(signal.title, card.title), ...card.timeline.map((t) => titleSimilarity(signal.title, t.text)));
    if (score >= CLUSTER.similarity && (!bestMatch || score > bestMatch.score)) bestMatch = { card, score };
  }
  if (!bestMatch) return undefined;
  return { cardId: bestMatch.card.id, by: "topic", reason: `same zone and discipline, similar title (${Math.round(bestMatch.score * 100)} %)` };
}
