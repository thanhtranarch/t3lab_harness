/**
 * PDFs kept for native input (docs/architecture.md 7.3): the bytes of a PDF a model may read
 * as a document block are stored once, by their sha-256, in <data>/blobs (memory only in
 * tests). Messages store the hash only; the context engine reads the bytes when it builds a
 * request for a model that takes PDFs.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const BLOB_ID = /^[a-f0-9]{64}$/;

export class BlobStore {
  private readonly mem = new Map<string, Buffer>();

  constructor(private readonly dir?: string) {}

  put(data: Buffer | Uint8Array): string {
    const buf = Buffer.from(data);
    const id = createHash("sha256").update(buf).digest("hex");
    if (!this.dir) {
      this.mem.set(id, buf);
      return id;
    }
    const file = join(this.dir, `${id}.bin`);
    if (!existsSync(file)) {
      mkdirSync(this.dir, { recursive: true });
      const tmp = `${file}.part`;
      writeFileSync(tmp, buf, { mode: 0o600 });
      renameSync(tmp, file);
    }
    return id;
  }

  get(id: string): Buffer | undefined {
    if (!BLOB_ID.test(id)) return undefined;
    if (!this.dir) return this.mem.get(id);
    try {
      return readFileSync(join(this.dir, `${id}.bin`));
    } catch {
      return undefined;
    }
  }

  has(id: string): boolean {
    return BLOB_ID.test(id) && (this.dir ? existsSync(join(this.dir, `${id}.bin`)) : this.mem.has(id));
  }
}
