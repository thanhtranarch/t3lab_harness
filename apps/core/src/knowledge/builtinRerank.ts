/**
 * Built-in reranker (roadmap/q-local-model.md LM20): an installed model pack of kind "rerank" is run by the
 * knowledge worker (apps/knowledge-py rerank.py, onnxruntime on the CPU). No outside server. Which packs exist
 * comes from the pack list; nothing is downloaded here, and no model is named in code.
 */
import type { KnowledgeWorker } from "../worker/knowledge.js";
import { MODEL_PASSAGE_CHARS } from "./rerank.js";

/** An installed rerank pack and its folder. */
export interface RerankPack {
  id: string;
  title: string;
  folder: string;
}

export interface BuiltinRerankerOptions {
  worker: Pick<KnowledgeWorker, "request">;
  /** Installed rerank packs the IT policy allows, in pack-list order. */
  packs: () => RerankPack[];
}

export class BuiltinReranker {
  constructor(private readonly o: BuiltinRerankerOptions) {}

  /** The pack that reranks: the first installed one. */
  pack(): RerankPack | undefined {
    return this.o.packs()[0];
  }

  /** Scores in 0..1 for each passage, in order, and the pack that gave them. */
  async rerank(query: string, passages: string[], signal?: AbortSignal): Promise<{ scores: number[]; by: string }> {
    const pack = this.pack();
    if (!pack) throw new Error("No rerank pack is installed. Install one in Settings, Local model");
    if (!passages.length) return { scores: [], by: pack.title };
    const r = await this.o.worker.request<{ scores: unknown }>("rerank", { model_dir: pack.folder, query, passages: passages.map((p) => p.slice(0, MODEL_PASSAGE_CHARS)) }, signal);
    const s = r.scores;
    if (!Array.isArray(s) || s.length !== passages.length || !s.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1)) {
      throw new Error(`The built-in reranker gave ${Array.isArray(s) ? s.length : 0} scores for ${passages.length} passages`);
    }
    return { scores: s as number[], by: pack.title };
  }
}
