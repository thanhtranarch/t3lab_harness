import { join } from "node:path";
import * as nodeModule from "node:module";

/** Under the data folder, so "clear data" (which deletes the data folder) removes it and a portable copy keeps it next to the exe. */
export const COMPILE_CACHE_DIRNAME = join("cache", "v8");

export function compileCacheDir(dataDir: string): string {
  return join(dataDir, COMPILE_CACHE_DIRNAME);
}

type Enable = (dir?: string) => { status: number; directory?: string };

/**
 * Turns on Node's V8 compile cache so the next start skips parsing and compiling the Core (the bundled
 * main is about 12 MB; roadmap O04). Node keys every entry by the file's content and its own version, so an
 * update never reads a stale entry. Returns the folder, or undefined where the cache is not available
 * (Node before 22.1, T3_NO_COMPILE_CACHE=1, a folder that cannot be written): the Core then starts as before.
 */
export function enableCompileCache(dataDir: string | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!dataDir || env.T3_NO_COMPILE_CACHE === "1") return undefined;
  const enable = (nodeModule as { enableCompileCache?: Enable }).enableCompileCache;
  if (typeof enable !== "function") return undefined;
  try {
    const dir = compileCacheDir(dataDir);
    const r = enable(dir);
    const c = (nodeModule as { constants?: { compileCacheStatus?: { FAILED: number; DISABLED: number } } }).constants?.compileCacheStatus;
    if (!c || r.status === c.FAILED || r.status === c.DISABLED) return undefined;
    return r.directory ?? dir;
  } catch {
    return undefined;
  }
}

/** Writes what was compiled so far, so a hard kill of the Core (the Shell ends it on exit) keeps the cache. */
export function flushCompileCacheSoon(delayMs = 3000): void {
  const flush = (nodeModule as { flushCompileCache?: () => void }).flushCompileCache;
  if (typeof flush !== "function") return;
  setTimeout(() => { try { flush(); } catch { /* the cache is an optimisation only */ } }, delayMs).unref();
}
