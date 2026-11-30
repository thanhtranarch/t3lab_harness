import { knowledgeCitation, knowledgeDocName, type DrawingRef, type KnowledgeCitation, type KnowledgeHit, type ToolServerInfo } from "@t3lab/protocol";
import type { Store } from "../bus/store.js";
import { matchRanges } from "../knowledge/chunk.js";
import type { KnowledgeService } from "../knowledge/service.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

/** Characters of each passage given to the model. */
const PASSAGE_CHARS = 900;
/** Runs whose citation numbers are kept in memory (a run is short; older ones are dropped). */
const MAX_RUNS = 300;

/** "[Spec.pdf, p. 14]" or "[notes.md, line 12]": where a passage is. */
export function citation(h: Pick<KnowledgeHit, "path" | "page" | "line" | "range">): string {
  return knowledgeCitation(h);
}

/** The part of a chunk around its first match, at most `max` characters. */
function passage(h: KnowledgeHit, query: string, max: number): string {
  const t = h.text.trim();
  if (t.length <= max) return t;
  const at = matchRanges(t, query)[0]?.[0] ?? 0;
  const start = Math.max(0, Math.min(at - Math.floor(max / 4), t.length - max));
  const end = start + max;
  return `${start > 0 ? "…" : ""}${t.slice(start, end).trim()}${end < t.length ? "…" : ""}`;
}

/** The search tool, also offered by the Hub as knowledge_search (5.4). */
export const KNOWLEDGE_SEARCH_DEF: ToolDef = {
  name: "search",
  title: "Search knowledge",
  description:
    "Search the project's knowledge bases: specifications, codes and standards, BIM execution plans and other PDFs, Word and Excel files, text files and web pages the user added. " +
    "Keyword search always runs (diacritics and case are ignored: \"phong chay\" finds \"phòng cháy\"); bases with embeddings also search by meaning, so a question in your own words works too. " +
    "Abbreviations such as PCCC, TCVN and QCVN are expanded for you. " +
    "Include the exact terms, codes and numbers you look for (e.g. \"QCVN 06\", \"EI 60\", \"wall type W3\"); put a phrase in double quotes. " +
    "Returns numbered passages [1], [2]…, best first, each with its document, page or cell range and section. Cite a fact in your answer with its marker right after the sentence, e.g. \"… 2.6 m [1].\" Use only markers from the results.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Words to find" },
      max: { type: "integer", minimum: 1, maximum: 20, description: "Most passages to return, default 6" },
      document: { type: "string", description: "Only documents whose path contains this text" },
    },
    required: ["query"],
    additionalProperties: false,
  },
  risk: "read",
};

/**
 * The `knowledge.search` read tool: the retrieval pipeline of the project's knowledge bases
 * (query rewrite, hybrid search, rerank, score floors), with numbered passages [1], [2]…
 * Numbers are stable within one run, so the answer can cite them; the numbered passages go
 * into the tool.result event (`knowledge`), so the chat and the run summary keep them.
 * The input is unchanged since step 10 (the Hub reuses this tool as `knowledge_search`).
 */
export class KnowledgeServer implements ToolServer {
  readonly id = "knowledge";
  readonly label = "Knowledge";
  readonly kind = "builtin" as const;
  /** runId → citation number of each chunk, and the next free number. */
  private readonly runs = new Map<string, { next: number; byChunk: Map<number, number> }>();
  private loose = 0;

  constructor(private readonly kb: KnowledgeService, private readonly store: Store) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Search in the project's knowledge bases (specs, codes, BIM execution plans): keyword, plus meaning where a base has embeddings", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    return [KNOWLEDGE_SEARCH_DEF];
  }

  /** The citation number of a chunk in a run: the same chunk keeps its number. */
  private number(runKey: string, chunkId: number): number {
    let r = this.runs.get(runKey);
    if (!r) {
      r = { next: 1, byChunk: new Map() };
      this.runs.set(runKey, r);
      if (this.runs.size > MAX_RUNS) this.runs.delete(this.runs.keys().next().value!);
    }
    let n = r.byChunk.get(chunkId);
    if (n === undefined) {
      n = r.next++;
      r.byChunk.set(chunkId, n);
    }
    return n;
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (name !== "search") return { text: `Unknown tool: ${name}`, isError: true };
    const a = (args ?? {}) as { query?: string; max?: number; document?: string };
    if (!a.query?.trim()) return { text: "query is required", isError: true };
    const projectId = this.store.getConversation(ctx.conversationId)?.projectId;
    if (!projectId) return { text: "This chat has no project, so there is no knowledge base to search.", isError: true };
    const all = this.kb.list(projectId);
    if (!all.length) return { text: "This project has no knowledge base yet. Ask the user to add documents in the Knowledge view.", isError: false };
    // An agent preset searches only the bases it was given (Builder → Agents).
    const allowed = ctx.knowledgeBases;
    const bases = allowed ? all.filter((b) => allowed.includes(b.id)) : all;
    if (!bases.length) return { text: "You may not search any knowledge base of this project (your agent settings in Builder → Agents name other bases). Tell the user.", isError: false };
    const max = Math.min(Math.max(1, Math.floor(a.max ?? 6)), 20);
    const res = await this.kb.retrieve(projectId, a.query, { limit: max, ...(allowed ? { kbIds: bases.map((b) => b.id) } : {}), ...(a.document ? { path: a.document } : {}), ...(ctx.signal ? { signal: ctx.signal } : {}) });
    const hits = res.hits;
    const ready = new Set(["indexed", "embedding", "embedded"]);
    const docs = bases.reduce((n, b) => n + b.documents.filter((d) => ready.has(d.status)).length, 0);
    const busy = bases.reduce((n, b) => n + b.documents.filter((d) => d.status === "queued" || d.status === "parsing").length, 0);
    const dropped = res.dropped.belowScore + res.dropped.belowCutoff;
    const notes = [
      busy ? `${busy} document${busy === 1 ? " is" : "s are"} still being read.` : "",
      dropped ? `${dropped} weak passage${dropped === 1 ? " was" : "s were"} left out${res.dropped.belowScore ? " (below the rerank score floor)" : " (far below the best match)"}.` : "",
      ...res.notes,
    ].filter(Boolean).join(" ");
    const queriesLine = res.queries.length > 1 ? `Queries: ${res.queries.map((q) => `"${q}"`).join("; ")}.` : "";
    const knowledgeBase = { queries: res.queries, ...(res.rerankedBy ? { rerankedBy: res.rerankedBy } : {}), dropped };
    if (!hits.length) {
      return {
        text: [`No passages found for "${a.query}" in ${docs} document${docs === 1 ? "" : "s"}.`, queriesLine, notes, "Try other words, a shorter query, or the English or Vietnamese term. If nothing is found, say so; do not answer from memory when the user asked for sources."].filter(Boolean).join(" "),
        isError: false,
        knowledge: { ...knowledgeBase, citations: [] },
      };
    }
    // Numbers are per run; a call outside a run (the CLI) numbers its own passages from 1.
    const runKey = ctx.runId ?? `call:${++this.loose}`;
    const citations: KnowledgeCitation[] = hits.map((h) => {
      const text = passage(h, a.query!, PASSAGE_CHARS);
      return {
        n: this.number(runKey, h.chunkId), chunkId: h.chunkId, kbId: h.kbId, documentId: h.documentId, path: h.path, title: h.title, kind: h.kind ?? (h.ref ? "pdf" : "text"), text,
        ...(h.page ? { page: h.page } : {}), ...(h.line ? { line: h.line } : {}), ...(h.heading ? { heading: h.heading } : {}), ...(h.range ? { range: h.range } : {}), ...(h.url ? { url: h.url } : {}),
        ...(h.ref ? { ref: h.ref } : {}), ...(h.rerankedBy ? { rerankedBy: h.rerankedBy } : {}), ...(h.rerankScore !== undefined ? { rerankScore: h.rerankScore } : {}),
      };
    });
    if (!ctx.runId) this.runs.delete(runKey);
    const refs: DrawingRef[] = hits.flatMap((h) => (h.ref ? [h.ref] : []));
    const lines = citations.map((c) => {
      const full = c.kind === "web" ? (c.url ?? c.path) : c.path.includes("/") ? c.path : "";
      const where = `${citation(c).slice(1, -1)}${c.heading ? `, ${c.heading}` : ""}${full ? ` (${full})` : ""}`;
      return `[${c.n}] ${where}${c.rerankScore !== undefined ? ` (relevance ${c.rerankScore.toFixed(2)})` : ""}\n${c.text}`;
    });
    const how = [res.hybrid ? "keyword and meaning" : "", res.rerankedBy ? `reranked by ${res.rerankedBy}` : ""].filter(Boolean).join(", ");
    const head = [
      `${hits.length} passage${hits.length === 1 ? "" : "s"} for "${a.query}", best first${how ? ` (${how})` : ""}.`,
      queriesLine,
      notes,
      `Cite each fact with its marker right after the sentence, e.g. "… [${citations[0]!.n}]." Markers: ${citations.map((c) => `[${c.n}] ${knowledgeDocName(c.path)}`).join(", ")}.`,
    ].filter(Boolean).join(" ");
    return { text: [head, ...lines].join("\n\n"), isError: false, ...(refs.length ? { refs } : {}), knowledge: { ...knowledgeBase, citations } };
  }
}
