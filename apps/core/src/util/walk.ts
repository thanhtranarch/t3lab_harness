/**
 * One folder walker and one file hash for the places that list a project folder.
 *
 * walkDir reads each folder with readdir({ withFileTypes: true }) and calls `stat` only when
 * the caller asks for it (entry.stat()), so a walk that filters by name costs one readdir per
 * folder, not one stat per entry. SHA-256 reads a file whole up to 16 MB and by stream above.
 */
import { createHash } from "node:crypto";
import { closeSync, createReadStream, fstatSync, openSync, readSync, type Stats } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { join, sep } from "node:path";

export interface WalkEntry {
  readonly name: string;
  /** Path as join(parent, name). */
  readonly path: string;
  /** The root folder is 0 and its children are 1. A folder is read only when its own depth is within maxDepth. */
  readonly depth: number;
  readonly kind: "file" | "dir";
  /** stat of the path (size, mtime), made on the first call; undefined when it fails. */
  stat(): Promise<Stats | undefined>;
}

class Entry implements WalkEntry {
  private cached: Promise<Stats | undefined> | undefined;
  constructor(readonly name: string, readonly path: string, readonly depth: number, public kind: "file" | "dir") {}
  stat(): Promise<Stats | undefined> {
    return (this.cached ??= stat(this.path).catch(() => undefined));
  }
}

export interface WalkOptions {
  /** Folders deeper than this are not read (the root is 0). Default: no limit. */
  maxDepth?: number;
  /** Names to leave out, with everything under them. Default: hidden names (".x") and node_modules. */
  ignore?: (name: string) => boolean;
  /** Visit the entries of each folder in this order (readdir order when omitted). */
  sort?: (a: string, b: string) => number;
  /**
   * Symlinks and junctions are skipped by default (as Dirent.isFile and isDirectory do). With true
   * each is resolved with one stat and reported as what it points to; broken ones are skipped.
   */
  followSymlinks?: boolean;
  signal?: AbortSignal;
}

/** "skip": do not read this folder. "stop": end the walk. */
export type WalkAction = "skip" | "stop" | void;

export const ignoreHiddenAndModules = (name: string): boolean => name.startsWith(".") || name === "node_modules";

/**
 * Files and folders under `root` (the root itself is not reported), a folder before its content.
 * Unreadable folders are left out silently. Only files and folders are reported.
 */
export async function walkDir(root: string, onEntry: (e: WalkEntry) => Promise<WalkAction> | WalkAction, o: WalkOptions = {}): Promise<void> {
  const ignore = o.ignore ?? ignoreHiddenAndModules;
  const maxDepth = o.maxDepth ?? Infinity;
  let stopped = false;
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (stopped || depth > maxDepth || o.signal?.aborted) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (o.sort) entries.sort((a, b) => o.sort!(a.name, b.name));
    const prefix = dir.endsWith(sep) ? dir : dir + sep;
    for (const d of entries) {
      if (ignore(d.name)) continue;
      let kind: "file" | "dir";
      let e: Entry | undefined;
      if (d.isDirectory()) kind = "dir";
      else if (d.isFile()) kind = "file";
      else if (o.followSymlinks && d.isSymbolicLink()) {
        e = new Entry(d.name, prefix + d.name, depth + 1, "file");
        const s = await e.stat();
        if (s?.isDirectory()) kind = "dir";
        else if (s?.isFile()) kind = "file";
        else continue;
      } else continue;
      e ??= new Entry(d.name, prefix + d.name, depth + 1, kind);
      e.kind = kind;
      let action = onEntry(e);
      if (typeof action === "object" && action !== null) action = await action; // only a promise needs a wait
      if (action === "stop") {
        stopped = true;
        return;
      }
      if (kind === "dir" && action !== "skip") {
        await visit(e.path, depth + 1);
        if (stopped) return;
      }
    }
  };
  await visit(join(root), 0);
}

/** Files up to this size are read with sync calls: a warm 1 MB read is well under a millisecond, and 10,000 small files hash 2.5x faster than with async open/read/close. */
const SMALL_FILE = 1024 * 1024;
/** The sync read has no await, so one buffer serves every call and 10,000 files allocate nothing. */
const scratch = Buffer.allocUnsafe(SMALL_FILE);

/** Files up to this size are read whole; larger ones are hashed by stream. */
export const HASH_STREAM_ABOVE = 16 * 1024 * 1024;

/**
 * SHA-256 of a file (hex). Up to 16 MB one read, which is fastest; above that 1 MB chunks by
 * stream, so a 400 MB file is never in memory. The digest is the same either way.
 */
export async function sha256File(file: string): Promise<string> {
  const fd = openSync(file, "r");
  try {
    const n = fstatSync(fd).size;
    if (n <= SMALL_FILE) {
      const buf = scratch;
      let at = 0;
      while (at < n) {
        const got = readSync(fd, buf, at, n - at, at);
        if (got === 0) break;
        at += got;
      }
      return createHash("sha256").update(buf.subarray(0, at)).digest("hex");
    }
  } finally {
    closeSync(fd);
  }
  const fh = await open(file, "r");
  try {
    const n = (await fh.stat()).size;
    const h = createHash("sha256");
    if (n <= HASH_STREAM_ABOVE) {
      const buf = Buffer.allocUnsafe(n);
      let at = 0;
      while (at < n) {
        const { bytesRead } = await fh.read(buf, at, n - at, at);
        if (bytesRead === 0) break;
        at += bytesRead;
      }
      return h.update(buf.subarray(0, at)).digest("hex");
    }
    for await (const chunk of fh.createReadStream({ highWaterMark: 1024 * 1024, autoClose: false })) h.update(chunk as Buffer);
    return h.digest("hex");
  } finally {
    await fh.close();
  }
}

/** SHA-256 by stream whatever the size (the reference the tests compare with). */
export async function sha256Stream(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) h.update(chunk as Buffer);
  return h.digest("hex");
}
