/**
 * Model pack downloads (LM16). Takes a validated manifest pack and fetches its files into
 * `<dir>/<pack id>/`: chunked HTTP range requests that resume a broken download, SHA-256 per file,
 * one pack at a time, an optional bandwidth limit, pause on a metered network, and a free-disk check
 * before the first byte. The byte work is the shared downloader in ../download.ts (also used by localEmbed.ts).
 */
import { existsSync, mkdirSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { modelPackSize, type ModelPack } from "@t3lab/protocol";
import { downloadVerified } from "../download.js";

/** Read by the built-in model server (apps/knowledge-py llm_engine.py) from the model folder or a folder above it. */
export const RUNTIME_SETTINGS_FILE = "t3lab-runtime.json";

export type PackState = "not-installed" | "partial" | "downloading" | "paused" | "installed";

export interface PackStatus {
  id: string;
  state: PackState;
  /** Bytes on disk for this pack (finished files and partial ones). */
  done: number;
  total: number;
  error?: string;
}

export interface PackManagerOptions {
  /** Folder that holds one sub-folder per pack. */
  dir: string;
  fetchImpl?: typeof fetch;
  /** True on a metered network: downloads pause (resume with install again once it is false or with allowMetered). */
  isMetered?: () => boolean | Promise<boolean>;
  /** Bandwidth limit in bytes per second (or a function read at each download start); 0 or unset is unlimited. */
  maxBytesPerSec?: number | (() => number);
  /** Range request size; default 8 MiB. */
  chunkSize?: number;
  /** Free bytes on the volume of a folder; default reads the file system. */
  freeBytes?: (dir: string) => number | Promise<number>;
}

export class PackPausedError extends Error {
  constructor(why = "Download paused: this network is metered.") {
    super(why);
  }
}

export class InsufficientDiskError extends Error {
  constructor(readonly needed: number, readonly free: number) {
    super(`Not enough free disk space: ${needed} bytes needed, ${free} free.`);
  }
}

export class PackBusyError extends Error {
  constructor(readonly active: string) {
    super(`Another pack (${active}) is downloading; one pack at a time.`);
  }
}

function defaultFree(dir: string): number {
  let d = dir;
  while (!existsSync(d) && dirname(d) !== d) d = dirname(d);
  const s = statfsSync(d);
  return Number(s.bavail) * Number(s.bsize);
}

export class PackManager {
  private active: { id: string; promise: Promise<void> } | undefined;
  private readonly errors = new Map<string, string>();
  private readonly paused = new Set<string>();
  /** Packs the person paused while they downloaded; the next chunk stops. */
  private readonly pauseAsked = new Set<string>();

  constructor(private readonly opts: PackManagerOptions) {}

  /** The folder of a pack (<dir>/<pack id>). */
  folderOf(pack: ModelPack): string {
    return join(this.opts.dir, pack.id);
  }

  private folder(pack: ModelPack): string {
    return this.folderOf(pack);
  }

  /** After the last file: the pack's runtime settings for the built-in server (O18), next to the model. */
  finish(pack: ModelPack): void {
    if (pack.settings) writeFileSync(join(this.folder(pack), RUNTIME_SETTINGS_FILE), JSON.stringify(pack.settings, null, 2));
  }

  private bytesOnDisk(pack: ModelPack): { done: number; complete: boolean } {
    let done = 0;
    let complete = true;
    for (const f of pack.files) {
      const t = join(this.folder(pack), f.path);
      if (existsSync(t) && statSync(t).size === f.size) done += f.size;
      else {
        complete = false;
        if (existsSync(`${t}.part`)) done += statSync(`${t}.part`).size;
      }
    }
    return { done, complete };
  }

  status(pack: ModelPack): PackStatus {
    const { done, complete } = this.bytesOnDisk(pack);
    const total = modelPackSize(pack);
    const err = this.errors.get(pack.id);
    const base = { id: pack.id, done, total, ...(err ? { error: err } : {}) };
    if (this.active?.id === pack.id) return { ...base, state: "downloading" };
    if (complete) return { ...base, state: "installed" };
    if (this.paused.has(pack.id)) return { ...base, state: "paused" };
    return { ...base, state: done > 0 ? "partial" : "not-installed" };
  }

  /**
   * Starts (or resumes) the download of a pack. Rejects at once when another pack runs or the disk is too small;
   * otherwise resolves with the running status and the work continues (await `settled()`).
   */
  async install(pack: ModelPack, opts: { allowMetered?: boolean } = {}): Promise<PackStatus> {
    if (this.active) {
      if (this.active.id === pack.id) return this.status(pack);
      throw new PackBusyError(this.active.id);
    }
    const { done, complete } = this.bytesOnDisk(pack);
    if (complete) return this.status(pack);
    const needed = modelPackSize(pack) - done;
    const dir = this.folder(pack);
    mkdirSync(dir, { recursive: true });
    const free = await (this.opts.freeBytes ?? defaultFree)(dir);
    if (free < needed) throw new InsufficientDiskError(needed, free);
    this.errors.delete(pack.id);
    this.paused.delete(pack.id);
    const throttle = this.throttle();
    this.pauseAsked.delete(pack.id);
    const gate = async (n: number): Promise<void> => {
      if (this.pauseAsked.has(pack.id)) throw new PackPausedError("Download paused.");
      if (!opts.allowMetered && (await this.opts.isMetered?.())) throw new PackPausedError();
      await throttle(n);
    };
    const promise = (async () => {
      for (const f of pack.files) {
        const target = join(dir, f.path);
        if (existsSync(target) && statSync(target).size === f.size) continue;
        mkdirSync(dirname(target), { recursive: true });
        await downloadVerified({
          url: f.url,
          target,
          sha256: f.sha256,
          size: f.size,
          label: f.path,
          fetchImpl: this.opts.fetchImpl,
          chunkSize: this.opts.chunkSize ?? 8 * 1024 * 1024,
          gate,
        });
      }
      this.finish(pack);
    })()
      .catch((err: unknown) => {
        if (err instanceof PackPausedError) this.paused.add(pack.id);
        else this.errors.set(pack.id, err instanceof Error ? err.message : String(err));
      })
      .then(() => {
        this.active = undefined;
      });
    this.active = { id: pack.id, promise };
    return this.status(pack);
  }

  /** Pauses the running download of this pack after the current chunk; install() resumes it. */
  pause(pack: ModelPack): PackStatus {
    if (this.active?.id === pack.id) this.pauseAsked.add(pack.id);
    return this.status(pack);
  }

  /** The pack that is downloading now, if any. */
  activeId(): string | undefined {
    return this.active?.id;
  }

  /** Resolves when the running download ended (tests, shutdown). */
  async settled(): Promise<void> {
    if (this.active) await this.active.promise;
  }

  /** Deletes a pack's folder, partial files included. Refuses while that pack is downloading. */
  remove(pack: ModelPack): PackStatus {
    if (this.active?.id === pack.id) throw new Error(`${pack.id} is downloading; wait for it to stop first.`);
    rmSync(this.folder(pack), { recursive: true, force: true });
    this.errors.delete(pack.id);
    this.paused.delete(pack.id);
    return this.status(pack);
  }

  /** Absolute path of an installed pack file, or undefined when the pack is not complete. */
  filePath(pack: ModelPack, path: string): string | undefined {
    if (!this.bytesOnDisk(pack).complete) return undefined;
    return pack.files.some((f) => f.path === path) ? join(this.folder(pack), path) : undefined;
  }

  private throttle(): (n: number) => Promise<void> {
    const m = this.opts.maxBytesPerSec;
    const rate = (typeof m === "function" ? m() : m) ?? 0;
    if (rate <= 0) return async () => {};
    let next = Date.now();
    return async (n: number) => {
      if (n <= 0) return;
      next = Math.max(next, Date.now()) + (n / rate) * 1000;
      const wait = next - Date.now();
      if (wait > 5) await new Promise((r) => setTimeout(r, wait));
    };
  }
}
