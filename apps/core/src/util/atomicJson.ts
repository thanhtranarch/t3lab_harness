import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const sleepSync = (ms: number) => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // no wait available: retry at once
  }
};

/**
 * Writes JSON through a temp file in the same folder and a rename, so a crash leaves the old
 * file or the new one, never half of it. On Windows the rename can fail with EPERM / EBUSY
 * while an antivirus scanner or an indexer holds the file: it is retried 3 times.
 */
export function writeJsonAtomic(file: string, value: unknown, space: number | undefined = 1): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, space));
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, file);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt < 3 && (code === "EPERM" || code === "EBUSY" || code === "EACCES")) {
        sleepSync(20 * (attempt + 1));
        continue;
      }
      rmSync(tmp, { force: true });
      throw err;
    }
  }
}

/**
 * Reads a JSON file. A missing file gives `fallback`. A file that does not parse is renamed to
 * `<file>.corrupt-<time>` (never overwritten silently), `onCorrupt` is told, and `fallback` is returned.
 */
export function readJsonOr<T>(file: string, fallback: T, onCorrupt?: (movedTo: string | null, err: unknown) => void): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (err) {
    let moved: string | null = `${file}.corrupt-${Date.now()}`;
    try {
      renameSync(file, moved);
    } catch {
      moved = null;
    }
    onCorrupt?.(moved, err);
    return fallback;
  }
}
