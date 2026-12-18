/**
 * Knowledge bases (docs/architecture.md sections 7.1 and 8, screen 9).
 * Step 10 ("Knowledge 1"): PDFs with a text layer and text files, keyword search
 * with SQLite FTS5. Step 11 ("Knowledge 2"): optional embeddings per knowledge base
 * and hybrid search (keyword + vector, reciprocal rank fusion).
 */
import type { DrawingRef, SheetBox } from "./drawings.js";
import type { ProviderKind } from "./provider.js";
import type { ServerWhere } from "./servers.js";

/** File types a knowledge base reads. PDFs use their text layer (and OCR text the Drawings view has read). */
export const KNOWLEDGE_TEXT_EXTENSIONS = [".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".xml", ".yaml", ".yml", ".ini", ".log", ".rst"] as const;

/** Word and Excel files, read in the Core (no Python needed). */
export const KNOWLEDGE_OFFICE_EXTENSIONS = [".docx", ".xlsx"] as const;

/**
 * DXF drawings and IFC models, read by the knowledge worker when the user turned on
 * "CAD/IFC formats" (Connections, Knowledge worker). DWG is not read: export DXF.
 */
export const KNOWLEDGE_CAD_EXTENSIONS = [".dxf", ".ifc"] as const;

/** web: a page fetched by URL when the user pressed Add (or Refresh); its path is the URL. */
export type KnowledgeDocKind = "pdf" | "text" | "docx" | "xlsx" | "web" | "dxf" | "ifc";

/**
 * queued: waits for the background job; parsing: being read; indexed: keyword searchable;
 * embedding: waiting for or getting vectors; embedded: every chunk has a vector; error: see `error`.
 */
export type KnowledgeDocStatus = "queued" | "parsing" | "indexed" | "embedding" | "embedded" | "error";

/** Saved per knowledge base, so results can be reproduced (8.2). */
export interface ChunkSettings {
  /** A chunk is cut before it grows past this (about 4 characters per token). */
  maxTokens: number;
  /** At a paragraph end, a chunk this large is closed. */
  targetTokens: number;
  /** Share of a chunk repeated at the start of the next one when a long section is cut. */
  overlap: number;
}

export const DEFAULT_CHUNKING: ChunkSettings = { maxTokens: 800, targetTokens: 600, overlap: 0.12 };

export interface KnowledgeDocument {
  id: string;
  kbId: string;
  /** Relative to the project folder, with forward slashes. */
  path: string;
  /** Title read from the document (first heading or the file name). */
  title?: string;
  kind: KnowledgeDocKind;
  status: KnowledgeDocStatus;
  /** PDF pages; null for text files. */
  pages: number | null;
  chunks: number;
  /** PDF pages without text (scans that were not read with OCR yet). */
  scannedPages: number;
  size: number;
  error?: string;
  indexedAt: string | null;
  /** Chunks with a vector from the knowledge base's embedding model. */
  embedded: number;
  /** Last embedding error; the document stays keyword searchable. */
  embedError?: string;
  /** Web pages: the address and when it was fetched (ISO time). */
  url?: string;
  fetchedAt?: string;
  /** PDFs: tables found in the text layer (stored as markdown chunks). */
  tables?: number;
  /** While a DXF, IFC or PDF is read by the worker: how far it is. */
  progress?: KnowledgeProgress;
}

export interface KnowledgeProgress {
  stage: string;
  done: number;
  total: number;
}

/** The embedding model of a knowledge base (2.6). Changing it means embedding every chunk again. */
export interface KnowledgeEmbedding {
  /** Provider account, e.g. "ollama", "openai" or a custom server id. */
  accountId: string;
  /** Model id as the provider lists it. Never a built-in default. */
  model: string;
  /** Vector length, known after the first batch. */
  dims: number | null;
  /** Where chunk text and queries are sent. "cloud" means they leave this PC and the office. */
  where: ServerWhere;
  /** Account label at the time it was chosen, e.g. "Ollama (this PC)". */
  label: string;
}

export interface KnowledgeBase {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
  /** Files and folders added, relative to the project folder. Folders are read again on re-index. */
  sources: string[];
  chunking: ChunkSettings;
  /** null: keyword search only. */
  embedding: KnowledgeEmbedding | null;
  /** Rerank, score floors, query rewrite and the grounded default (Knowledge 3). */
  settings: KnowledgeSettings;
  documents: KnowledgeDocument[];
}

/** A chat model or rerank model of a provider account, as the user picked it. Never a built-in default. */
export interface KnowledgeModelRef {
  accountId: string;
  model: string;
  /** Account label when it was chosen. */
  label: string;
  /** Where passages and the query go. */
  where: ServerWhere;
}

/** Search settings of one knowledge base (docs/architecture.md 8.3). */
export interface KnowledgeSettings {
  rerank: {
    /**
     * off: fused order. model: a rerank model (`/rerank` endpoint). llm: the helper chat model scores passages.
     * builtin: the reranker of an installed "rerank" model pack, run by the knowledge worker on this PC (LM20).
     */
    mode: "off" | "model" | "llm" | "builtin";
    /** The rerank model for mode "model". */
    model: KnowledgeModelRef | null;
    /** Passages at the top of the fused list that are reranked. */
    topN: number;
    /** Reranked passages below this relevance (0..1) are dropped. */
    minScore: number;
  };
  /** Chat model for LLM rerank and the LLM query rewrite, run at background priority. */
  helper: KnowledgeModelRef | null;
  /** Without rerank: a hit found only by meaning is dropped when its similarity is below this share of the best one. 0 turns it off. */
  vectorCutoff: number;
  rewrite: {
    /** Expand abbreviations from the glossary (PCCC → phòng cháy chữa cháy) and add a variant without diacritics. */
    glossary: boolean;
    /** Ask the helper chat model for one more search query. */
    llm: boolean;
  };
  /** New chats of the project start with "Answer only from sources" on. */
  groundedDefault: boolean;
}

export const DEFAULT_KNOWLEDGE_SETTINGS: KnowledgeSettings = {
  rerank: { mode: "off", model: null, topN: 20, minScore: 0.2 },
  helper: null,
  vectorCutoff: 0.75,
  rewrite: { glossary: true, llm: true },
  groundedDefault: false,
};

/** Fills settings stored by an older version with the defaults. */
export function knowledgeSettings(s: Partial<KnowledgeSettings> | null | undefined): KnowledgeSettings {
  const d = DEFAULT_KNOWLEDGE_SETTINGS;
  return {
    rerank: { ...d.rerank, ...(s?.rerank ?? {}) },
    helper: s?.helper ?? null,
    vectorCutoff: typeof s?.vectorCutoff === "number" ? s.vectorCutoff : d.vectorCutoff,
    rewrite: { ...d.rewrite, ...(s?.rewrite ?? {}) },
    groundedDefault: s?.groundedDefault ?? d.groundedDefault,
  };
}

/** One search result: a chunk, with where it is and the matched words. */
export interface KnowledgeHit {
  /** Row id of the chunk (as in the chunk table). */
  chunkId: number;
  kbId: string;
  kbName: string;
  documentId: string;
  path: string;
  /** Document title (the file name without extension, or the first heading of a Markdown file). */
  title: string;
  /** PDF page (1-based). */
  page?: number;
  /** First line of the chunk in a text file (1-based). */
  line?: number;
  /** Section path, e.g. "3 Fire safety > 3.2 Walls". */
  heading?: string;
  /** A short part of the chunk around the match. */
  snippet: string;
  /** [start, end) of matched words in `snippet`. */
  marks: [number, number][];
  /** The chunk text. */
  text: string;
  /** Keyword hits: bm25 rank, lower is better. Hybrid search: fused score, higher is better. */
  score: number;
  /** Which search found it. Keyword-only bases always say "keyword". */
  match?: "keyword" | "vector" | "both";
  /** Cosine similarity to the query, for chunks the vector search found. */
  similarity?: number;
  /** Box of the matched lines on the page (PDF points, as DrawingRef). */
  box?: SheetBox;
  /** Opens the page in the sheet viewer; PDFs only. */
  ref?: DrawingRef;
  /** Document kind (older hits have none: pdf or text). */
  kind?: KnowledgeDocKind;
  /** XLSX: the cell range, "Sheet1!A12:F30". DXF: "layout A1, layer A-ANNO". IFC: "IfcWall 2O2Fr$t4X7Zf8NOew3FLOH" or "Level 1, IfcWall". */
  range?: string;
  /** Web pages: the address. */
  url?: string;
  /** Relevance from the reranker, 0..1. */
  rerankScore?: number;
  /** The model that reranked this hit. */
  rerankedBy?: string;
}

/**
 * A passage the agent may cite as [n] in its answer. Numbers are stable within one run:
 * the same chunk keeps its number when a later search finds it again.
 */
export interface KnowledgeCitation {
  n: number;
  chunkId: number;
  kbId: string;
  documentId: string;
  path: string;
  title: string;
  kind: KnowledgeDocKind;
  page?: number;
  line?: number;
  heading?: string;
  range?: string;
  url?: string;
  /** The passage given to the model. */
  text: string;
  /** Opens the PDF page with the passage highlighted. */
  ref?: DrawingRef;
  rerankedBy?: string;
  rerankScore?: number;
}

/** What knowledge.search returned in one call, kept in its tool.result event. */
export interface KnowledgeToolResult {
  /** The search queries that ran: the question first, then rewrites. */
  queries: string[];
  citations: KnowledgeCitation[];
  rerankedBy?: string;
  /** Hits left out by the score floor or the similarity cutoff. */
  dropped: number;
}

/** The full retrieval pipeline (8.3): rewrite, hybrid search per query, fusion, rerank, score floors. */
export interface KnowledgeRetrieval {
  hits: KnowledgeHit[];
  queries: string[];
  /** Name of the reranker, when one ran. */
  rerankedBy?: string;
  dropped: { belowScore: number; belowCutoff: number };
  /** True when vectors took part. */
  hybrid: boolean;
  notes: string[];
}

/** Account id of the built-in local embedding model (multilingual-e5-small in the Python worker). */
export const LOCAL_EMBEDDING_ACCOUNT = "builtin";

/** The built-in local embedding model: downloaded on the user's Install click, then it runs on this PC. */
export interface LocalModelStatus {
  /** unavailable: the knowledge worker cannot run here. */
  state: "unavailable" | "not-installed" | "downloading" | "installed";
  /** e.g. "multilingual-e5-small". A pinned file download, not a provider model id. */
  model: string;
  /** Hugging Face repository and pinned commit. */
  repo: string;
  revision: string;
  /** Total download size in bytes. */
  bytes: number;
  /** Downloaded so far, while downloading. */
  done?: number;
  /** The knowledge worker (Python) must be installed too: Connections, OCR engine. */
  workerReady: boolean;
  detail?: string;
  error?: string;
}

/** Web pages of knowledge bases, for Settings → Network calls. */
export interface KnowledgeNetworkInfo {
  pages: { url: string; kbName: string; fetchedAt?: string }[];
  localModel: { host: string; installed: boolean };
}

export const looksLikeRerankModel = (id: string): boolean => /rerank/i.test(id);

/** A file or folder in the project folder that can be added to a knowledge base. */
export interface KnowledgeFile {
  path: string;
  kind: KnowledgeDocKind | "folder";
  size?: number;
}

/** One row of the chunk table (8.4). */
export interface KnowledgeChunk {
  id: number;
  ordinal: number;
  page: number | null;
  line: number | null;
  /** XLSX cell range, DXF layout and layer, IFC storey and class, PDF "table 2". */
  range?: string;
  heading: string;
  tokens: number;
  embedded: boolean;
  text: string;
}

export interface KnowledgeChunkPage {
  /** Rows that match the filters. */
  total: number;
  offset: number;
  chunks: KnowledgeChunk[];
}

/** Name hints for embedding models. A suggestion in the model picker only: any listed model can be chosen. */
export const looksLikeEmbeddingModel = (id: string): boolean => /embed|bge|\be5\b|e5-|gte|minilm|mpnet|nomic|arctic|jina|sentence|retriev/i.test(id);

/** Provider kinds with an embeddings endpoint. Anthropic has none (2.6). */
export const EMBEDDING_PROVIDER_KINDS: readonly ProviderKind[] = ["openai", "openai-compatible", "ollama", "gemini"];

/** A table found in a PDF's text layer (v1 formats). Cells as read, header first. */
export interface KnowledgeTable {
  page: number;
  /** 1-based within the page. */
  index: number;
  /** PDF points of the page as shown (as DrawingRef). */
  box: SheetBox;
  rows: string[][];
  truncated?: boolean;
}

export interface KnowledgeTables {
  documentId: string;
  path: string;
  tables: KnowledgeTable[];
  /** Pages without a text layer: their tables are not read (OCR boxes are not enough to find cells). */
  scanned: number[];
}

/** 2D map of a base's vectors (8.4): PCA by default, UMAP when that extra is installed. */
export type VectorMapMethod = "pca" | "umap";

export interface VectorMapPoint {
  chunkId: number;
  documentId: string;
  x: number;
  y: number;
  /** k-means cluster on the vectors (for colour). */
  cluster: number;
  page?: number;
  /** Text files: first line of the chunk. */
  line?: number;
  range?: string;
  heading: string;
  /** The first 200 characters, for the hover card. */
  preview: string;
}

export interface VectorMap {
  kbId: string;
  method: VectorMapMethod;
  /** Hash of the vector set: the map is cached under it. */
  key: string;
  /** Model the vectors came from. */
  model: string;
  points: VectorMapPoint[];
  documents: { id: string; path: string; kind: KnowledgeDocKind; chunks: number; vectors: number }[];
  clusters: number;
  /** PCA: share of the variance on each axis. */
  explained?: number[];
  hints: {
    /** Chunk pairs with cosine above 0.98. */
    duplicates: { a: number; b: number; similarity: number }[];
    /** Chunks far from all their neighbours. */
    outliers: number[];
    /** Documents with chunks but no vectors (model not run yet, or an embedding error). */
    noVectors: { documentId: string; path: string; chunks: number; vectors: number }[];
  };
  /** More vectors than the map shows: a sample was drawn. */
  sampled?: { shown: number; total: number };
  cached: boolean;
  /** Where the map was computed: the knowledge worker (numpy, UMAP) or the Core (TypeScript PCA, no worker needed). */
  engine?: "worker" | "core";
  /** The set was too large for the Core to look for duplicates and outliers; the worker finds them. */
  hintsSkipped?: boolean;
  ms: number;
}

/** A query placed on the map: its point, its nearest chunks and what hybrid search returns. */
export interface VectorProbe {
  query: string;
  method: VectorMapMethod;
  key: string;
  x: number;
  y: number;
  /** Nearest chunks by cosine similarity, best first. */
  neighbours: { chunkId: number; rank: number; similarity: number }[];
  /** Hybrid search hits (keyword + meaning, fused), best first. */
  hybrid: { chunkId: number; rank: number; score: number; match: "keyword" | "vector" | "both"; similarity?: number }[];
  note?: string;
}
