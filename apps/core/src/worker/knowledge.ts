/**
 * The Python knowledge worker (docs/architecture.md 2.4, 2.7): OCR for scanned sheets.
 * It is not part of the installer. When the user asks for it, `uv` installs a private
 * Python and the worker's locked packages into the data folder. After that the worker
 * starts on the first request, runs at low priority next to Revit, and stops when idle.
 */
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setPriority } from "node:os";
import { createInterface } from "node:readline";
import type { OcrStatus } from "@t3lab/protocol";

export interface KnowledgeWorkerOptions {
  /** The worker project: pyproject.toml, uv.lock and src/. */
  projectDir: string | undefined;
  /** The uv program, or undefined when none was found. */
  uv: string | undefined;
  /** Python, packages and caches go here (per user, no admin). */
  runtimesDir: string;
  /** Stop the process after this long without requests. */
  idleMs?: number;
  /** Tests run a fake worker instead of the installed one. */
  command?: { program: string; args: string[] };
  platform?: NodeJS.Platform;
}

interface Pending {
  resolve(v: unknown): void;
  reject(e: Error): void;
}

const isWin = (p: NodeJS.Platform) => p === "win32";

export class KnowledgeWorker {
  private proc: ChildProcess | undefined;
  private ready: Promise<void> | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout | undefined;
  private installing: Promise<OcrStatus> | undefined;
  private installLog: string[] = [];
  private lastError: string | undefined;
  private stderrTail: string[] = [];
  private readonly platform: NodeJS.Platform;

  constructor(private readonly opts: KnowledgeWorkerOptions) {
    this.platform = opts.platform ?? process.platform;
  }

  private get venv(): string {
    return join(this.opts.runtimesDir, "knowledge-venv");
  }

  private get python(): string {
    return isWin(this.platform) ? join(this.venv, "Scripts", "python.exe") : join(this.venv, "bin", "python");
  }

  private get marker(): string {
    return join(this.opts.runtimesDir, "knowledge-installed.json");
  }

  /** Hash of the lock file: a new app version with new packages asks for an update. */
  private lockHash(): string | undefined {
    const lock = this.opts.projectDir && join(this.opts.projectDir, "uv.lock");
    return lock && existsSync(lock) ? createHash("sha256").update(readFileSync(lock)).digest("hex") : undefined;
  }

  private installed(): boolean {
    if (this.opts.command) return true;
    try {
      const m = JSON.parse(readFileSync(this.marker, "utf8")) as { lock?: string };
      return existsSync(this.python) && m.lock === this.lockHash();
    } catch {
      return false;
    }
  }

  status(): OcrStatus {
    if (!this.opts.command && (!this.opts.projectDir || !existsSync(join(this.opts.projectDir, "pyproject.toml")))) {
      return { state: "unavailable", detail: "The OCR worker files are missing from this installation." };
    }
    if (!this.opts.command && !this.opts.uv) {
      return { state: "unavailable", detail: "uv was not found. It ships with the installer; in development install uv or set T3_UV." };
    }
    if (this.installing) return { state: "installing", detail: this.installLog.at(-1) ?? "Starting", log: this.installLog.slice(-20) };
    if (!this.installed()) {
      return { state: "not-installed", detail: existsSync(this.marker) ? "An update is needed for this version of the app." : "Not installed yet.", ...(this.lastError ? { error: this.lastError } : {}) };
    }
    return { state: this.proc ? "running" : "ready", ...(this.lastError ? { error: this.lastError } : {}) };
  }

  /**
   * Installs Python and the worker packages with uv (downloads from python.org
   * mirrors and PyPI). Runs only when the user asks for it.
   */
  install(): Promise<OcrStatus> {
    if (this.installing) return this.installing;
    const s = this.status();
    if (s.state === "unavailable") return Promise.resolve(s);
    this.installLog = [];
    this.lastError = undefined;
    this.installing = (async () => {
      mkdirSync(this.opts.runtimesDir, { recursive: true });
      await this.stop();
      const env = {
        ...process.env,
        UV_PROJECT_ENVIRONMENT: this.venv,
        UV_PYTHON_INSTALL_DIR: join(this.opts.runtimesDir, "python"),
        UV_CACHE_DIR: join(this.opts.runtimesDir, "uv-cache"),
        // A private Python, so a missing or odd system Python does not matter.
        UV_PYTHON_PREFERENCE: "only-managed",
        UV_NO_PROGRESS: "1",
      };
      const code = await new Promise<number>((resolve) => {
        const p = spawn(this.opts.uv!, ["sync", "--frozen", "--no-dev", "--no-editable", "--project", this.opts.projectDir!], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        const log = (line: string) => {
          const l = line.trim();
          if (l) this.installLog.push(l);
          if (this.installLog.length > 200) this.installLog.splice(0, 100);
        };
        createInterface({ input: p.stdout! }).on("line", log);
        createInterface({ input: p.stderr! }).on("line", log);
        p.on("error", (e) => {
          log(e.message);
          resolve(-1);
        });
        p.on("exit", (c) => resolve(c ?? -1));
      });
      if (code !== 0) {
        this.lastError = `Install failed (uv exit ${code}): ${this.installLog.slice(-3).join(" ")}`;
      } else {
        writeFileSync(this.marker, JSON.stringify({ lock: this.lockHash(), at: new Date().toISOString() }));
      }
    })()
      .catch((e: unknown) => {
        this.lastError = e instanceof Error ? e.message : String(e);
      })
      .then(() => {
        this.installing = undefined;
        return this.status();
      });
    return this.installing;
  }

  /** Removes the installed Python and packages (Settings, "free disk space"). */
  async uninstall(): Promise<OcrStatus> {
    await this.stop();
    rmSync(this.venv, { recursive: true, force: true });
    rmSync(this.marker, { force: true });
    return this.status();
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const s = this.status();
    if (s.state !== "ready" && s.state !== "running") {
      return Promise.reject(new Error(s.state === "not-installed" ? "The knowledge worker (OCR and the built-in embedding model) is not installed. Ask the user to install it in Connections, OCR engine." : s.detail ?? "OCR is not available"));
    }
    const cmd = this.opts.command ?? { program: this.python, args: ["-m", "t3lab_knowledge"] };
    const spawnOpts: SpawnOptions = { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" } };
    const p = spawn(cmd.program, cmd.args, spawnOpts);
    this.proc = p;
    this.stderrTail = [];
    this.ready = new Promise<void>((resolve, reject) => {
      let started = false;
      createInterface({ input: p.stdout! }).on("line", (line) => {
        let msg: { ready?: boolean; id?: number; result?: unknown; error?: { message: string } };
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.ready && !started) {
          started = true;
          // Below normal priority, so Revit stays responsive while a sheet is read.
          try {
            if (p.pid) setPriority(p.pid, 10);
          } catch {
            // not allowed on this system: run at normal priority
          }
          resolve();
          return;
        }
        const w = typeof msg.id === "number" ? this.pending.get(msg.id) : undefined;
        if (!w) return;
        this.pending.delete(msg.id!);
        if (msg.error) w.reject(new Error(msg.error.message));
        else w.resolve(msg.result);
      });
      createInterface({ input: p.stderr! }).on("line", (l) => {
        this.stderrTail.push(l);
        if (this.stderrTail.length > 30) this.stderrTail.shift();
      });
      const fail = (why: string) => {
        const err = new Error(`${why}${this.stderrTail.length ? `: ${this.stderrTail.slice(-3).join(" ")}` : ""}`);
        if (!started) reject(err);
        for (const w of this.pending.values()) w.reject(err);
        this.pending.clear();
        if (this.proc === p) {
          this.proc = undefined;
          this.ready = undefined;
        }
      };
      p.on("error", (e) => {
        this.lastError = e.message;
        fail(`The OCR worker could not start (${e.message})`);
      });
      p.on("exit", (code) => fail(`The OCR worker stopped (exit ${code})`));
    });
    return this.ready;
  }

  /** One request at a time; the worker uses every core for one page. */
  request<T>(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const run = async (): Promise<T> => {
      if (signal?.aborted) throw new Error("Cancelled");
      if (this.idle) clearTimeout(this.idle);
      await this.start();
      const id = this.nextId++;
      try {
        return await new Promise<T>((resolve, reject) => {
          this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
          this.proc!.stdin!.write(`${JSON.stringify({ id, method, params })}\n`);
        });
      } finally {
        this.idle = setTimeout(() => void this.stop(), this.opts.idleMs ?? 180_000);
        this.idle.unref();
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  async stop(): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    const p = this.proc;
    if (!p) return;
    this.proc = undefined;
    this.ready = undefined;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        p.kill();
        resolve();
      }, 3000);
      p.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
      p.stdin?.end(); // the worker exits when stdin closes
    });
  }
}
