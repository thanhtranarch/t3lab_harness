/**
 * The built-in local embedding model (docs/architecture.md 2.6, Knowledge 3):
 * multilingual-e5-small as ONNX, run by the Python knowledge worker with onnxruntime and
 * SentencePiece. No model server is needed.
 *
 * The files are a pinned download, not a provider model id: the official Hugging Face
 * repository at one commit, each file checked against its SHA-256. They are downloaded only
 * when the user presses Install, into <data>/models/<model>/<revision>/.
 * We use the int8-quantized graph (118 MB instead of 470 MB): on our check its vectors have a
 * cosine of 0.994 or more to the float32 graph's, and it is about twice as fast on a CPU.
 */
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_EMBEDDING_ACCOUNT, type LocalModelStatus } from "@t3lab/protocol";
import type { KnowledgeWorker } from "../worker/knowledge.js";

export interface LocalModelFile {
  path: string;
  sha256: string;
  size: number;
}

export interface LocalModelManifest {
  model: string;
  repo: string;
  /** Commit of the Hugging Face repository. */
  revision: string;
  licence: string;
  host: string;
  onnx: string;
  spm: string;
  dims: number;
  files: LocalModelFile[];
}

/** Checked on 2026-11-27 against https://huggingface.co/api/models/intfloat/multilingual-e5-small (MIT licence). */
export const E5_SMALL: LocalModelManifest = {
  model: "multilingual-e5-small",
  repo: "intfloat/multilingual-e5-small",
  revision: "614241f622f53c4eeff9890bdc4f31cfecc418b3",
  licence: "MIT",
  host: "huggingface.co",
  onnx: "model_qint8_avx512_vnni.onnx",
  spm: "sentencepiece.bpe.model",
  dims: 384,
  files: [
    { path: "onnx/model_qint8_avx512_vnni.onnx", sha256: "dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88", size: 118_346_824 },
    { path: "onnx/sentencepiece.bpe.model", sha256: "cfc8146abe2a0488e9e2a0c56de7952f7c11ab059eca145a0a727afce0db2865", size: 5_069_051 },
  ],
};

export const LOCAL_LABEL = "On this PC (built-in)";

export interface LocalModelsOptions {
  /** <data>/models */
  dir: string;
  worker: Pick<KnowledgeWorker, "status" | "request">;
  manifest?: LocalModelManifest;
  /** Tests: a local fixture server instead of huggingface.co. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

const fileName = (p: string) => p.split("/").pop()!;

export class LocalModels {
  readonly manifest: LocalModelManifest;
  private downloading: Promise<LocalModelStatus> | undefined;
  private done = 0;
  private error: string | undefined;

  constructor(private readonly opts: LocalModelsOptions) {
    this.manifest = opts.manifest ?? E5_SMALL;
  }

  get accountId(): string {
    return LOCAL_EMBEDDING_ACCOUNT;
  }

  /** Where the files are, once installed. */
  get folder(): string {
    return join(this.opts.dir, this.manifest.model, this.manifest.revision);
  }

  private installed(): boolean {
    return this.manifest.files.every((f) => {
      const p = join(this.folder, fileName(f.path));
      return existsSync(p) && statSync(p).size === f.size;
    });
  }

  private workerReady(): boolean {
    const s = this.opts.worker.status().state;
    return s === "ready" || s === "running";
  }

  status(): LocalModelStatus {
    const m = this.manifest;
    const bytes = m.files.reduce((n, f) => n + f.size, 0);
    const base = { model: m.model, repo: m.repo, revision: m.revision, bytes, workerReady: this.workerReady() };
    const ws = this.opts.worker.status();
    if (ws.state === "unavailable") return { ...base, state: "unavailable", detail: ws.detail ?? "The knowledge worker cannot run here." };
    if (this.downloading) return { ...base, state: "downloading", done: this.done };
    if (this.installed()) return { ...base, state: "installed", ...(this.workerReady() ? {} : { detail: "Install the knowledge worker (Connections, OCR engine) to run it." }) };
    return { ...base, state: "not-installed", ...(this.error ? { error: this.error } : {}) };
  }

  /** Downloads the pinned files (the user's Install click). Each is checked against its SHA-256 before it is kept. */
  install(): Promise<LocalModelStatus> {
    if (this.downloading) return Promise.resolve(this.status());
    if (this.installed()) return Promise.resolve(this.status());
    this.error = undefined;
    this.done = 0;
    const f = this.opts.fetchImpl ?? globalThis.fetch;
    const base = this.opts.baseUrl ?? `https://${this.manifest.host}`;
    this.downloading = (async () => {
      mkdirSync(this.folder, { recursive: true });
      for (const file of this.manifest.files) {
        const target = join(this.folder, fileName(file.path));
        if (existsSync(target) && statSync(target).size === file.size) {
          this.done += file.size;
          continue;
        }
        // From an offline pack (<data>/offline/knowledge/models/<model>/<revision>/): copied, after the same hash check.
        const offline = join(this.opts.dir, "..", "offline", "knowledge", "models", this.manifest.model, this.manifest.revision, fileName(file.path));
        if (existsSync(offline) && statSync(offline).size === file.size) {
          const buf = readFileSync(offline);
          if (createHash("sha256").update(buf).digest("hex") === file.sha256) {
            writeFileSync(`${target}.part`, buf);
            renameSync(`${target}.part`, target);
            this.done += file.size;
            continue;
          }
        }
        const url = `${base}/${this.manifest.repo}/resolve/${this.manifest.revision}/${file.path}`;
        const res = await f(url, { redirect: "follow", signal: AbortSignal.timeout(30 * 60_000) });
        if (!res.ok || !res.body) throw new Error(`Download of ${fileName(file.path)} failed: ${res.status} ${res.statusText}`);
        const part = `${target}.part`;
        const out = createWriteStream(part);
        const hash = createHash("sha256");
        let n = 0;
        try {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            n += value.length;
            if (n > file.size) throw new Error(`${fileName(file.path)} is larger than expected`);
            hash.update(value);
            this.done += value.length;
            if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()));
          }
        } finally {
          await new Promise<void>((r) => out.end(r));
        }
        const sha = hash.digest("hex");
        if (sha !== file.sha256 || n !== file.size) {
          rmSync(part, { force: true });
          throw new Error(`${fileName(file.path)} does not match its pinned SHA-256 (got ${sha.slice(0, 12)}…). Nothing was kept.`);
        }
        renameSync(part, target);
      }
    })()
      .catch((err: unknown) => {
        this.error = err instanceof Error ? err.message : String(err);
      })
      .then(() => {
        this.downloading = undefined;
        return this.status();
      });
    return Promise.resolve(this.status());
  }

  /** Resolves when a running download ended (tests). */
  async settled(): Promise<LocalModelStatus> {
    if (this.downloading) await this.downloading;
    return this.status();
  }

  /** Vectors for texts; e5 needs "query: " or "passage: " in front, which the worker adds. */
  async embed(texts: string[], kind: "query" | "passage", signal?: AbortSignal): Promise<number[][]> {
    if (!this.installed()) throw new Error(`${this.manifest.model} is not installed. Press Install in the knowledge base's embedding settings.`);
    if (!texts.length) return [];
    const r = await this.opts.worker.request<{ vectors: number[][] }>("embed", { model_dir: this.folder, onnx: this.manifest.onnx, spm: this.manifest.spm, texts, kind }, signal);
    return r.vectors;
  }
}
