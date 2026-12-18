import { LOCAL_SERVER_PORTS, type FoundModel, type FoundServer, type LocalServerKind, type LocalServerScan, type ProviderAccount } from "@t3lab/protocol";

/**
 * "Find local servers" (owner's yes of 2026-12-11 to question 28): looks for Ollama, LM Studio,
 * llama.cpp and vLLM on this PC at their default ports. Runs only when the user presses Find.
 * Only GET requests, only to 127.0.0.1, each with a short timeout; nothing is added by itself.
 *
 * Endpoints, as each server documents them:
 * - Ollama: GET /api/version, /api/tags (installed: name, size), /api/ps (loaded: name,
 *   size_vram, context_length) (docs.ollama.com/api).
 * - LM Studio: GET /api/v1/models (key, size_bytes, max_context_length,
 *   loaded_instances[].config.context_length) (lmstudio.ai/docs/developer/rest).
 * - llama.cpp server and vLLM: GET /v1/models, told apart by `owned_by` ("llamacpp", "vllm");
 *   llama.cpp `meta.n_ctx_train`, vLLM `max_model_len`.
 */

const HOST = "127.0.0.1";
/** A server on this PC answers at once; a port with nothing on it fails at once. */
const PROBE_TIMEOUT_MS = 1_500;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj).filter((x): x is Record<string, unknown> => !!x) : []);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : undefined);

type Get = (path: string) => Promise<unknown>;

function getter(port: number, fetchImpl: typeof fetch): Get {
  return async (path) => {
    try {
      const res = await fetchImpl(`http://${HOST}:${port}${path}`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      return res.ok ? await res.json() : undefined;
    } catch {
      return undefined;
    }
  };
}

/** Ollama treats "name" and "name:latest" as the same model. */
const ollamaName = (n: string) => (n.includes(":") ? n : `${n}:latest`);

async function ollama(get: Get): Promise<Omit<FoundServer, "port" | "baseUrl"> | undefined> {
  const version = obj(await get("/api/version"));
  const tags = obj(await get("/api/tags"));
  if (!version && !tags) return undefined;
  if (!tags && typeof version?.version !== "string") return undefined;
  const ps = obj(await get("/api/ps"));
  const loaded = new Map(arr(ps?.models).flatMap((m) => (typeof m.name === "string" ? [[ollamaName(m.name), m] as const] : [])));
  const models: FoundModel[] = arr(tags?.models).flatMap((m) => {
    const id = str(m.name);
    if (!id) return [];
    const l = loaded.get(ollamaName(id));
    const ctx = num(l?.context_length);
    const vram = num(l?.size_vram);
    const size = num(m.size);
    return [{ id, loaded: !!l, ...(ctx ? { contextLength: ctx } : {}), ...(vram ? { vramBytes: vram } : {}), ...(size ? { sizeBytes: size } : {}) }];
  });
  const v = str(version?.version);
  return { kind: "ollama", ...(v ? { version: v } : {}), models };
}

async function lmStudio(get: Get): Promise<Omit<FoundServer, "port" | "baseUrl"> | undefined> {
  const body = obj(await get("/api/v1/models"));
  if (!body || !Array.isArray(body.models)) return undefined;
  const models: FoundModel[] = arr(body.models).flatMap((m) => {
    const id = str(m.key);
    if (!id || m.type === "embedding") return [];
    const inst = arr(m.loaded_instances)[0];
    const ctx = num(obj(inst?.config)?.context_length) ?? num(m.max_context_length);
    const size = num(m.size_bytes);
    return [{ id, loaded: !!inst, ...(ctx ? { contextLength: ctx } : {}), ...(size ? { sizeBytes: size } : {}) }];
  });
  return { kind: "lm-studio", models };
}

/** llama.cpp server, vLLM or another server that lists models at /v1/models. */
async function openAiList(get: Get): Promise<Omit<FoundServer, "port" | "baseUrl"> | undefined> {
  const body = obj(await get("/v1/models"));
  if (!body || !Array.isArray(body.data)) return undefined;
  const list = arr(body.data).filter((m) => typeof m.id === "string");
  const owner = list.map((m) => m.owned_by).find((o) => typeof o === "string");
  const kind: LocalServerKind = owner === "llamacpp" ? "llama.cpp" : owner === "vllm" ? "vllm" : "openai-compatible";
  const models: FoundModel[] = list.map((m) => {
    const ctx = num(obj(obj(m.memory)?.effective)?.n_ctx) ?? num(m.max_model_len) ?? num(obj(m.meta)?.n_ctx_train);
    // The llama.cpp router lists models it has not loaded yet, with a status.
    const status = obj(m.status)?.value ?? m.status;
    return { id: String(m.id).slice(0, 300), loaded: typeof status === "string" ? status === "loaded" : true, ...(ctx ? { contextLength: ctx } : {}) };
  });
  return { kind, models };
}

/** The account already connected to 127.0.0.1 (or localhost) at this port, if any. */
export function connectedAccount(accounts: readonly ProviderAccount[], port: number): string | undefined {
  for (const a of accounts) {
    if (!a.baseUrl) continue;
    try {
      const u = new URL(a.baseUrl);
      const host = u.hostname.replace(/^\[|\]$/g, "");
      const p = Number(u.port || (u.protocol === "https:" ? 443 : 80));
      if (p === port && (host === "127.0.0.1" || host === "localhost" || host === "::1")) return a.id;
    } catch {
      // Not a URL: not this server.
    }
  }
  return undefined;
}

export async function findLocalServers(o: {
  accounts: readonly ProviderAccount[];
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** The built-in model server (LM15) when it runs; it has no fixed port. */
  builtin?: () => Promise<FoundServer | undefined>;
}): Promise<LocalServerScan> {
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const found = await Promise.all(
    LOCAL_SERVER_PORTS.map(async ({ kind, port }) => {
      const get = getter(port, fetchImpl);
      const hit = kind === "ollama" ? await ollama(get) : kind === "lm-studio" ? ((await lmStudio(get)) ?? (await openAiList(get))) : await openAiList(get);
      if (!hit) return undefined;
      const accountId = connectedAccount(o.accounts, port);
      const server: FoundServer = { ...hit, port, baseUrl: `http://${HOST}:${port}/v1`, ...(accountId ? { accountId } : {}) };
      return server;
    }),
  );
  const own = await o.builtin?.().catch(() => undefined);
  return {
    servers: [...(own ? [own] : []), ...found.filter((s): s is FoundServer => !!s)],
    checked: LOCAL_SERVER_PORTS.map(({ kind, port }, i) => ({ kind, port, found: !!found[i] })),
    at: (o.now?.() ?? new Date()).toISOString(),
  };
}
