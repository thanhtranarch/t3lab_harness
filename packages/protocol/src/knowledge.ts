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

export type KnowledgeDocKind = "pdf" | "text";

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
  documents: KnowledgeDocument[];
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
}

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
