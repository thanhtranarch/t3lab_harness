import type { DrawingRef, KnowledgeHit, ToolServerInfo } from "@t3lab/protocol";
import type { Store } from "../bus/store.js";
import { matchRanges } from "../knowledge/chunk.js";
import type { KnowledgeService } from "../knowledge/service.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "./types.js";

/** Characters of each passage given to the model. */
const PASSAGE_CHARS = 900;

/** "[Spec.pdf, p. 14]" or "[notes.md, line 12]": the citation form the answer should use. */
export function citation(h: Pick<KnowledgeHit, "path" | "page" | "line">): string {
  const name = h.path.split("/").pop() ?? h.path;
  return `[${name}${h.page ? `, p. ${h.page}` : h.line ? `, line ${h.line}` : ""}]`;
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

/** The `knowledge.search` read tool: hybrid (or keyword) search in the project's knowledge bases, with citations. */
export class KnowledgeServer implements ToolServer {
  readonly id = "knowledge";
  readonly label = "Knowledge";
  readonly kind = "builtin" as const;

  constructor(private readonly kb: KnowledgeService, private readonly store: Store) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Search in the project's knowledge bases (specs, codes, BIM execution plans): keyword, plus meaning where a base has embeddings", toolCount: this.listTools().length };
  }

  listTools(): ToolDef[] {
    return [
      {
        name: "search",
        title: "Search knowledge",
        description:
          "Search the project's knowledge bases: specifications, codes and standards, BIM execution plans and other PDFs and text files the user added. " +
          "Keyword search always runs (diacritics and case are ignored: \"phong chay\" finds \"phòng cháy\"); bases with embeddings also search by meaning, so a question in your own words works too. " +
          "Include the exact terms, codes and numbers you look for (e.g. \"QCVN 06\", \"EI 60\", \"wall type W3\"); put a phrase in double quotes. " +
          "Returns passages, best first, each with its document, page and section. Cite facts from them in your answer as [document, p. N].",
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
      },
    ];
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    if (name !== "search") return { text: `Unknown tool: ${name}`, isError: true };
    const a = (args ?? {}) as { query?: string; max?: number; document?: string };
    if (!a.query?.trim()) return { text: "query is required", isError: true };
    const projectId = this.store.getConversation(ctx.conversationId)?.projectId;
    if (!projectId) return { text: "This chat has no project, so there is no knowledge base to search.", isError: true };
    const bases = this.kb.list(projectId);
    if (!bases.length) return { text: "This project has no knowledge base yet. Ask the user to add documents in the Knowledge view.", isError: false };
    const max = Math.min(Math.max(1, Math.floor(a.max ?? 6)), 20);
    const res = await this.kb.searchHybrid(projectId, a.query, { limit: max, ...(a.document ? { path: a.document } : {}), ...(ctx.signal ? { signal: ctx.signal } : {}) });
    const hits = res.hits;
    const ready = new Set(["indexed", "embedding", "embedded"]);
    const docs = bases.reduce((n, b) => n + b.documents.filter((d) => ready.has(d.status)).length, 0);
    const busy = bases.reduce((n, b) => n + b.documents.filter((d) => d.status === "queued" || d.status === "parsing").length, 0);
    const busyNote = (busy ? ` ${busy} document${busy === 1 ? " is" : "s are"} still being read.` : "") + (res.note ? ` ${res.note}` : "");
    if (!hits.length) return { text: `No passages found for "${a.query}" in ${docs} document${docs === 1 ? "" : "s"}.${busyNote} Try other words, a shorter query, or the English or Vietnamese term.`, isError: false };
    const refs: DrawingRef[] = hits.flatMap((h) => (h.ref ? [h.ref] : []));
    const lines = hits.map((h, i) => {
      const where = [citation(h), h.heading ? h.heading : "", h.path.includes("/") ? `(${h.path})` : ""].filter(Boolean).join(" ");
      return `${i + 1}. ${where}\n${passage(h, a.query!, PASSAGE_CHARS)}`;
    });
    const head = `${hits.length} passage${hits.length === 1 ? "" : "s"} for "${a.query}", best first${res.hybrid ? " (keyword and meaning)" : ""}.${busyNote} Cite them as shown, e.g. ${citation(hits[0]!)}.`;
    return { text: [head, ...lines].join("\n\n"), isError: false, ...(refs.length ? { refs } : {}) };
  }
}
