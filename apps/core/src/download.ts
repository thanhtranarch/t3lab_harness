/**
 * Shared verified file download: streams to `<target>.part`, checks SHA-256 and size, then renames.
 * Used by the built-in embedding model (localEmbed.ts, one request) and by model packs (providers/packs.ts,
 * chunked HTTP range requests that resume a `.part` file left by a broken download).
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, renameSync, rmSync, statSync } from "node:fs";

export interface DownloadOptions {
  url: string;
  target: string;
  sha256: string;
  size: number;
  /** Name used in error messages. */
  label: string;
  fetchImpl?: typeof fetch;
  /** Range requests of this many bytes; resumes an existing `.part`. Without it: one plain request. */
  chunkSize?: number;
  signal?: AbortSignal;
  /** Called for every piece received (counts bytes, not including bytes resumed from disk). */
  onBytes?: (n: number) => void;
  /** Awaited after each piece and before each chunk request: bandwidth limit, pause on a metered network (throw to stop). */
  gate?: (n: number) => Promise<void> | void;
}

async function hashFile(path: string, hash: ReturnType<typeof createHash>): Promise<void> {
  for await (const buf of createReadStream(path)) hash.update(buf as Buffer);
}

export async function downloadVerified(o: DownloadOptions): Promise<void> {
  const f = o.fetchImpl ?? globalThis.fetch;
  const part = `${o.target}.part`;
  const ranged = o.chunkSize !== undefined && o.chunkSize > 0;
  let hash = createHash("sha256");
  let n = 0;
  if (ranged && existsSync(part)) {
    const have = statSync(part).size;
    if (have <= o.size) {
      await hashFile(part, hash);
      n = have;
    } else {
      rmSync(part, { force: true });
    }
  }
  const out = createWriteStream(part, { flags: n > 0 ? "a" : "w" });
  const write = async (value: Uint8Array): Promise<void> => {
    if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()));
  };
  let again = false;
  try {
    do {
      await o.gate?.(0);
      const headers: Record<string, string> = {};
      if (ranged) headers.Range = `bytes=${n}-${Math.min(n + o.chunkSize! - 1, o.size - 1)}`;
      const res = await f(o.url, { redirect: "follow", headers, signal: o.signal ?? AbortSignal.timeout(30 * 60_000) });
      if (!res.ok || !res.body) throw new Error(`Download of ${o.label} failed: ${res.status} ${res.statusText}`);
      if (ranged && res.status === 200 && n > 0) {
        // The server ignored Range and sent the whole file: start over without ranges.
        await res.body.cancel();
        again = true;
        break;
      }
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > o.size) throw new Error(`${o.label} is larger than expected`);
        hash.update(value);
        o.onBytes?.(value.length);
        await write(value);
        await o.gate?.(value.length);
      }
      if (!ranged) break;
    } while (n < o.size);
  } finally {
    await new Promise<void>((r) => out.end(r));
  }
  if (again) {
    rmSync(part, { force: true });
    return downloadVerified({ ...o, chunkSize: undefined, fetchImpl: f });
  }
  const sha = hash.digest("hex");
  if (sha !== o.sha256 || n !== o.size) {
    rmSync(part, { force: true });
    throw new Error(`${o.label} does not match its pinned SHA-256 (got ${sha.slice(0, 12)}…). Nothing was kept.`);
  }
  renameSync(part, o.target);
}
