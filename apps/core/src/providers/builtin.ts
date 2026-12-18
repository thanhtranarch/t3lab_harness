/**
 * The built-in local model (roadmap/q-local-model.md Q.4.1, LM15): no extra app to install.
 *
 * The knowledge worker's Python (installed by `uv`, per user, no admin) runs
 * `t3lab_knowledge.llm_server`, a loopback OpenAI-compatible server over ONNX Runtime GenAI. This
 * file starts it on the first request, hands it a random token, and wraps it as an ordinary
 * OpenAI-compatible account "Built-in (this PC)", so Auto model, the cascade, the queue and the RAM
 * guard work unchanged. The models are the folders of the installed model packs (LM16): no model id
 * is in this code.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import type { ChatRequest, FoundServer, HealthResult, ModelInfo, ProviderAccount, ProviderAdapter, StreamEvent } from "@t3lab/protocol";
import { childEnv } from "../security/childEnv.js";
import { errorEvent } from "./errors.js";
import { OpenAICompatibleAdapter } from "./openaiCompatible.js";

export const BUILTIN_ACCOUNT_ID = "builtin";
export const BUILTIN_LABEL = "Built-in (this PC)";

export function builtinAccount(): ProviderAccount {
  return { id: BUILTIN_ACCOUNT_ID, kind: "openai-compatible", label: BUILTIN_LABEL, credential: "local", where: "this-pc" };
}

export interface BuiltinRuntimeOptions {
  /** Folder with one sub-folder per model pack (<data>/local-model/packs). */
  modelsDir: string;
  /** The worker's Python and the module arguments; undefined while the runtime part is not installed. */
  command: () => { program: string; args: string[] } | undefined;
  /** Stop the server after this long without a request (the server unloads the model itself earlier). */
  idleMs?: number;
  startTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type BuiltinState = "not-installed" | "stopped" | "starting" | "running";

/** The server process: started on demand, one at a time, stopped when idle or when the Core stops. */
export class BuiltinRuntime {
  private proc: ChildProcess | undefined;
  private starting: Promise<{ baseUrl: string; token: string }> | undefined;
  private current: { baseUrl: string; token: string } | undefined;
  private idle: NodeJS.Timeout | undefined;
  private lastError: string | undefined;

  constructor(private readonly opts: BuiltinRuntimeOptions) {}

  installed(): boolean {
    return !!this.opts.command();
  }

  state(): BuiltinState {
    if (!this.installed()) return "not-installed";
    if (this.current) return "running";
    return this.starting ? "starting" : "stopped";
  }

  error(): string | undefined {
    return this.lastError;
  }

  /** The address while the server runs (for "Find local servers"). */
  running(): { baseUrl: string } | undefined {
    return this.current ? { baseUrl: this.current.baseUrl } : undefined;
  }

  private touch(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.stop(), this.opts.idleMs ?? 30 * 60_000);
    this.idle.unref();
  }

  /** Starts the server if needed and returns its address and token. */
  async ensure(): Promise<{ baseUrl: string; token: string }> {
    this.touch();
    if (this.current) return this.current;
    if (this.starting) return this.starting;
    const cmd = this.opts.command();
    if (!cmd) throw new Error("The built-in local model is not installed. Turn on \"Built-in local chat model runtime\" in Connections, Knowledge worker.");
    const token = randomBytes(24).toString("hex");
    this.starting = new Promise<{ baseUrl: string; token: string }>((resolve, reject) => {
      const p = spawn(cmd.program, [...cmd.args, "--models-dir", this.opts.modelsDir], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        // No keys of the app or the user; the server's own token by name.
        env: childEnv(process.env, { T3_LLM_TOKEN: token, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" }),
      });
      this.proc = p;
      const tail: string[] = [];
      let done = false;
      const timer = setTimeout(() => fail("no answer in time"), this.opts.startTimeoutMs ?? 60_000);
      const fail = (why: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.lastError = `The built-in model server did not start (${why})${tail.length ? `: ${tail.slice(-3).join(" ")}` : ""}`;
        p.kill();
        reject(new Error(this.lastError));
      };
      createInterface({ input: p.stdout! }).on("line", (line) => {
        if (done) return;
        try {
          const msg = JSON.parse(line) as { ready?: boolean; port?: number };
          if (msg.ready && typeof msg.port === "number") {
            done = true;
            clearTimeout(timer);
            this.lastError = undefined;
            this.current = { baseUrl: `http://127.0.0.1:${msg.port}/v1`, token };
            resolve(this.current);
          }
        } catch {
          // not the ready line
        }
      });
      createInterface({ input: p.stderr! }).on("line", (l) => {
        tail.push(l);
        if (tail.length > 20) tail.shift();
      });
      p.on("error", (e) => fail(e.message));
      p.on("exit", (code) => {
        if (this.proc === p) {
          this.proc = undefined;
          this.current = undefined;
        }
        fail(`exit ${code}`);
      });
    }).finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  /** POST to the server's own endpoints (/v1/load, /v1/unload). */
  async post(path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    const { baseUrl, token } = await this.ensure();
    const res = await (this.opts.fetchImpl ?? globalThis.fetch)(`${baseUrl.replace(/\/v1$/, "")}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(10 * 60_000),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!res.ok) throw new Error(data.error?.message ?? `${path} failed (${res.status})`);
    return data;
  }

  async stop(): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    const p = this.proc;
    this.proc = undefined;
    this.current = undefined;
    if (!p || p.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        p.kill();
        resolve();
      }, 3000);
      p.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
      p.stdin?.end(); // the server ends when stdin closes
    });
  }
}

/** The account's adapter: starts the server when needed, then speaks OpenAI-compatible to it. */
export class BuiltinAdapter implements ProviderAdapter {
  readonly kind = "openai-compatible" as const;
  private inner: { key: string; adapter: OpenAICompatibleAdapter } | undefined;

  constructor(readonly runtime: BuiltinRuntime, private readonly fetchImpl?: typeof fetch) {}

  private async adapter(): Promise<OpenAICompatibleAdapter> {
    const { baseUrl, token } = await this.runtime.ensure();
    const key = `${baseUrl}|${token}`;
    if (this.inner?.key !== key) this.inner = { key, adapter: new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl, apiKey: token, ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) }) };
    return this.inner.adapter;
  }

  async listModels(): Promise<ModelInfo[]> {
    if (!this.runtime.installed()) return [];
    const list = await (await this.adapter()).listModels();
    // The server lists only what it can run; it says so for tools and JSON schema output.
    return list.map((m) => ({ ...m, caps: { ...m.caps, tools: true, jsonSchemaOutput: true }, capsFrom: "server" as const }));
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    let a: OpenAICompatibleAdapter;
    try {
      a = await this.adapter();
    } catch (err) {
      yield errorEvent("builtin_unavailable", err instanceof Error ? err.message : String(err), false);
      return;
    }
    yield* a.chat(req);
  }

  async healthCheck(): Promise<HealthResult> {
    if (!this.runtime.installed()) return { ok: false, detail: "Not installed: turn on the built-in local model in Connections, Knowledge worker." };
    try {
      return await (await this.adapter()).healthCheck();
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  async loadedWindow(model: string): Promise<number | undefined> {
    if (!this.runtime.running()) return undefined;
    const list = await (await this.adapter()).listModels().catch(() => []);
    const m = list.find((x) => x.id === model);
    return m?.windowFrom === "api" || m?.windowFrom === "loaded" ? m.contextWindow : undefined;
  }
}

/** The built-in server as "Find local servers" shows it, while it runs. */
export function builtinFound(runtime: BuiltinRuntime, models: { id: string; loaded: boolean; contextLength?: number }[]): FoundServer | undefined {
  const r = runtime.running();
  if (!r) return undefined;
  const port = Number(new URL(r.baseUrl).port);
  return { kind: "built-in", port, baseUrl: r.baseUrl, models, accountId: BUILTIN_ACCOUNT_ID };
}
