/**
 * Knowledge bases (docs/architecture.md sections 7.1 and 8, screen 9).
 * Step 10 ("Knowledge 1"): PDFs with a text layer and text files, keyword search
 * with SQLite FTS5. Embeddings come in step 11.
 */
import type { DrawingRef, SheetBox } from "./drawings.js";

/** File types a knowledge base reads. PDFs use their text layer (and OCR text the Drawings view has read). */
export const KNOWLEDGE_TEXT_EXTENSIONS = [".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".xml", ".yaml", ".yml", ".ini", ".log", ".rst"] as const;

export type KnowledgeDocKind = "pdf" | "text";

/** queued: waits for the background job; parsing: being read; indexed: searchable; error: see `error`. */
export type KnowledgeDocStatus = "queued" | "parsing" | "indexed" | "error";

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
}

export interface KnowledgeBase {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
  /** Files and folders added, relative to the project folder. Folders are read again on re-index. */
  sources: string[];
  chunking: ChunkSettings;
  documents: KnowledgeDocument[];
}

/** One search result: a chunk, with where it is and the matched words. */
export interface KnowledgeHit {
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
  /** bm25 rank, lower is better. */
  score: number;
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
