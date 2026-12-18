/**
 * PDF drawing sets (docs/architecture.md section 11, screen 21).
 * Coordinates are PDF points on the page as shown: rotation applied,
 * origin at the top left, y down. The Core and the viewer use the same space.
 */

export interface SheetBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a sheet number came from, best first. */
export type SheetSource = "page-label" | "bookmark" | "title-block" | "vision" | "none";

export interface DrawingSheet {
  /** 1-based page number in the PDF. */
  page: number;
  number?: string;
  name?: string;
  revision?: string;
  source: SheetSource;
  /** Where the page text comes from: the PDF text layer, OCR, the page reader model ("vision"), or none yet (a scan). */
  text: "layer" | "ocr" | "vision" | "none";
  /** The page reader model whose answer filled this sheet's text or title block fields (pageReader.ts). */
  visionModel?: string;
  /** Page size in points, as shown. */
  width: number;
  height: number;
}

export interface DrawingFile {
  /** Relative to the project folder, with forward slashes. */
  path: string;
  size: number;
  modified: string;
}

export interface DrawingSet {
  path: string;
  pages: number;
  sheets: DrawingSheet[];
}

/** A place in a drawing set that a tool result or answer points to. */
export interface DrawingRef {
  path: string;
  page: number;
  box?: SheetBox;
  /** Short text for the button, e.g. "A-101". */
  label?: string;
}

/** An image the user attaches to a chat message (for example a marked sheet region). */
export interface ImageAttachment {
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  /** Base64 without the data: prefix. */
  data: string;
  /** Shown under the image and sent to the model as text, e.g. "A-101, page 3, region". */
  label?: string;
}

/** State of the OCR engine (the Python knowledge worker, installed on request). */
export interface OcrStatus {
  state: "unavailable" | "not-installed" | "installing" | "ready" | "running";
  detail?: string;
  /** Last lines of the install log, while installing. */
  log?: string[];
  error?: string;
  /** Optional package groups of the worker, each installed only when the user turns it on. */
  extras?: WorkerExtra[];
}

export type WorkerExtraId = "formats" | "umap" | "llm";

/** An optional part of the knowledge worker (pyproject.toml extras, sizes from extras.json). */
export interface WorkerExtra {
  id: WorkerExtraId;
  label: string;
  /** Main packages, e.g. ["ezdxf", "ifcopenshell", "pdfplumber"]. */
  packages: string[];
  /** Download for this PC's platform, in bytes (from the lock file). */
  download?: number;
  /** Disk used once installed, in MB (measured on Linux). */
  diskMb?: number;
  installed: boolean;
}

/** HTTP route that serves a PDF of the project folder to the viewer (Bearer token, Range supported). */
export const DRAWING_FILE_ROUTE = "/drawings/file";
