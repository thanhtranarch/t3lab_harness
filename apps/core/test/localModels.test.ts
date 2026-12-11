/**
 * What local servers report besides GET /v1/models (owner's yes of 2026-12-11 to questions 26 and
 * 27): the context Ollama or LM Studio has a model loaded with, and whether the model can call
 * tools or read images. Fake servers only; no real model id is named.
 */
import { ModelPoolSchema, UNKNOWN_WINDOW, unfitReason } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { AutoModelService } from "../src/agents/autoModel.js";
import { lmStudioModels, ollamaLoaded, ollamaShowDetail, OpenAICompatibleAdapter, withLocalDetail, toOpenAIModelInfo } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";

type Route = (body: unknown) => unknown;

/** A fake server: JSON per path; any other path answers 404. Records every request. */
function server(routes: Record<string, Route>) {
  const seen: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    seen.push(`${init?.method ?? "GET"} ${path}`);
    const route = routes[path];
    if (!route) return new Response("not found", { status: 404 });
    const out = route(init?.body ? JSON.parse(String(init.body)) : undefined);
    if (out instanceof Error) throw out;
    return Response.json(out);
  }) as unknown as typeof fetch;
  return { fetchImpl, seen };
}

const OLLAMA_LIST = { data: [{ id: "tool-model:latest" }, { id: "chat-only:7b" }, { id: "eyes:latest" }] };
const SHOW: Record<string, unknown> = {
  "tool-model:latest": { capabilities: ["completion", "tools"], parameters: "temperature 0.7\nnum_ctx 16384", model_info: { "general.architecture": "fakearch", "fakearch.context_length": 131072 } },
  "chat-only:7b": { capabilities: ["completion"], parameters: "stop \"<|end|>\"", model_info: { "general.architecture": "other", "other.context_length": 32768 } },
  "eyes:latest": { capabilities: ["completion", "vision", "tools", "thinking"] },
};

function ollama(o: { loaded?: { name: string; context_length: number }[]; show?: Record<string, unknown> | "fail"; ps?: "fail" } = {}) {
  return server({
    "/v1/models": () => OLLAMA_LIST,
    "/api/ps": () => (o.ps === "fail" ? new Error("socket hang up") : { models: (o.loaded ?? []).map((m) => ({ ...m, model: m.name, size_vram: 1 })) }),
    "/api/show": (b) => (o.show === "fail" ? new Error("socket hang up") : (o.show ?? SHOW)[(b as { model: string }).model] ?? {}),
  });
}

describe("Ollama: /api/show and /api/ps", () => {
  it("reads capabilities, the Modelfile's num_ctx and the trained length", () => {
    expect(ollamaShowDetail(SHOW["tool-model:latest"])).toEqual({ listed: true, tools: true, vision: false, reasoning: false, configured: 16384, train: 131072 });
    expect(ollamaShowDetail(SHOW["eyes:latest"])).toEqual({ listed: true, tools: true, vision: true, reasoning: true });
    // An older server without `capabilities` says nothing about tools: the guess stays.
    expect(ollamaShowDetail({ parameters: "num_ctx 2048" })).toEqual({ configured: 2048 });
    expect(ollamaShowDetail("not json")).toEqual({});
  });

  it("matches loaded models by name, with or without :latest", () => {
    const m = ollamaLoaded({ models: [{ name: "a", model: "a", context_length: 4096 }, { name: "b:7b", context_length: 8192 }, { name: "c" }] });
    expect([...m]).toEqual([["a:latest", 4096], ["b:7b", 8192]]);
  });

  it("listModels: the loaded context over num_ctx, the server's tool and image support over the guess", async () => {
    const { fetchImpl, seen } = ollama({ loaded: [{ name: "tool-model", context_length: 8192 }] });
    const models = await new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:11434/v1", fetchImpl }).listModels();
    const by = new Map(models.map((m) => [m.id, m]));
    expect(by.get("tool-model:latest")).toMatchObject({ contextWindow: 8192, windowFrom: "loaded", trainWindow: 131072, capsFrom: "server", caps: { tools: true, vision: false } });
    // Not loaded: no window from the server (the Core assumes UNKNOWN_WINDOW.ollama), and no tools.
    expect(by.get("chat-only:7b")).toMatchObject({ trainWindow: 32768, capsFrom: "server", caps: { tools: false, vision: false } });
    expect(by.get("chat-only:7b")!.contextWindow).toBeUndefined();
    expect(by.get("eyes:latest")).toMatchObject({ capsFrom: "server", caps: { tools: true, vision: true, reasoning: true }, inputModalities: ["text", "image"] });
    expect(seen.filter((s) => s === "POST /api/show")).toHaveLength(3);
    expect(seen.filter((s) => s === "GET /api/ps")).toHaveLength(1);
  });

  it("num_ctx from the Modelfile is the window when the model is not loaded", async () => {
    const { fetchImpl } = ollama();
    const models = await new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:11434/v1", fetchImpl }).listModels();
    expect(models.find((m) => m.id === "tool-model:latest")).toMatchObject({ contextWindow: 16384, windowFrom: "api" });
  });

  it("answers from /api/show are reused; /api/ps is asked again", async () => {
    const { fetchImpl, seen } = ollama();
    const a = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:11434/v1", fetchImpl });
    await a.listModels();
    await a.listModels();
    expect(seen.filter((s) => s === "POST /api/show")).toHaveLength(3);
  });

  it("when the native endpoints fail, the plain list stands, marked as a guess", async () => {
    const { fetchImpl } = ollama({ show: "fail", ps: "fail" });
    const models = await new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:11434/v1", fetchImpl }).listModels();
    expect(models.map((m) => m.id)).toEqual(OLLAMA_LIST.data.map((m) => m.id));
    for (const m of models) expect(m).toMatchObject({ capsFrom: "default", caps: { tools: true } });
  });

  it("loadedWindow reads /api/ps now", async () => {
    const { fetchImpl } = ollama({ loaded: [{ name: "eyes", context_length: 32768 }] });
    const a = new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:11434/v1", fetchImpl });
    expect(await a.loadedWindow("eyes:latest")).toBe(32768);
    expect(await a.loadedWindow("chat-only:7b")).toBeUndefined();
  });

  it("assumes 4,096 tokens when nothing is reported, Ollama's default under 24 GiB of VRAM", () => {
    expect(UNKNOWN_WINDOW.ollama).toBe(4_096);
  });
});

const LMS = {
  models: [
    { type: "llm", key: "maker/tooly", max_context_length: 131072, capabilities: { vision: false, trained_for_tool_use: true }, loaded_instances: [{ id: "maker/tooly", config: { context_length: 4096 } }] },
    { type: "llm", key: "maker/plain", max_context_length: 32768, capabilities: { vision: true, trained_for_tool_use: false }, loaded_instances: [] },
    { type: "embedding", key: "maker/embed", max_context_length: 2048, loaded_instances: [] },
  ],
};

describe("LM Studio: /api/v1/models", () => {
  it("reads tool use, vision and the loaded context per model", () => {
    const m = lmStudioModels(LMS);
    expect(m.get("maker/tooly")).toEqual({ listed: true, tools: true, vision: false, reasoning: false, loaded: 4096, train: 131072 });
    expect(m.get("maker/plain")).toEqual({ listed: true, tools: false, vision: true, reasoning: false, train: 32768 });
    // Embedding models list no capabilities.
    expect(m.get("maker/embed")).toEqual({ train: 2048 });
  });

  it("a server added by URL on this PC is asked once whether it is LM Studio", async () => {
    const { fetchImpl, seen } = server({ "/v1/models": () => ({ data: [{ id: "maker/tooly" }, { id: "maker/plain" }] }), "/api/v1/models": () => LMS });
    const a = new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: "http://localhost:1234/v1", fetchImpl });
    const models = await a.listModels();
    expect(models.find((m) => m.id === "maker/tooly")).toMatchObject({ contextWindow: 4096, windowFrom: "loaded", caps: { tools: true } });
    expect(models.find((m) => m.id === "maker/plain")).toMatchObject({ caps: { tools: false, vision: true }, capsFrom: "server" });
    expect(await a.loadedWindow("maker/tooly")).toBe(4096);
    expect(seen).toContain("GET /api/v1/models");
  });

  it("another local server (llama.cpp, vLLM) is asked once, then left alone", async () => {
    const { fetchImpl, seen } = server({ "/v1/models": () => ({ data: [{ id: "x", owned_by: "llamacpp", meta: { n_ctx_train: 8192 } }] }) });
    const a = new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: "http://127.0.0.1:8080/v1", fetchImpl });
    expect(await a.listModels()).toMatchObject([{ id: "x", contextWindow: 8192, windowFrom: "train", capsFrom: "default" }]);
    await a.listModels();
    expect(seen.filter((s) => s === "GET /api/v1/models")).toHaveLength(1);
  });

  it("a cloud server is never asked for native endpoints", async () => {
    const { fetchImpl, seen } = server({ "/v1/models": () => ({ data: [{ id: "x" }] }) });
    await new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: "https://gateway.example.com/v1", fetchImpl }).listModels();
    await new OpenAICompatibleAdapter({ kind: "openai", baseUrl: "http://127.0.0.1:9/v1", fetchImpl }).listModels();
    expect(seen).toEqual(["GET /v1/models", "GET /v1/models"]);
  });
});

describe("withLocalDetail", () => {
  it("a model the server says cannot read images loses an image guess", () => {
    const guessed = toOpenAIModelInfo("openai-compatible", { id: "m", type: "vlm", architecture: { input_modalities: ["text", "image"] } });
    expect(withLocalDetail(guessed, { listed: true, tools: true, vision: false })).toMatchObject({ caps: { vision: false }, inputModalities: ["text"], capsFrom: "server" });
    expect(withLocalDetail(guessed, undefined)).toBe(guessed);
  });
});

describe("Auto pool: models the server says cannot call tools", () => {
  it("are left out when the message needs tools", async () => {
    const reg = new ProviderRegistry();
    const { fetchImpl } = ollama();
    reg.add({ id: "local", kind: "ollama", label: "Local", credential: "local", baseUrl: "http://127.0.0.1:11434", where: "this-pc" }, new OpenAICompatibleAdapter({ kind: "ollama", baseUrl: "http://127.0.0.1:11434/v1", fetchImpl }));
    const auto = new AutoModelService({ providers: reg });
    const pool = ModelPoolSchema.parse({ models: [{ accountId: "local", model: "tool-model:latest" }, { accountId: "local", model: "chat-only:7b" }] });
    const cands = await auto.candidates(pool);
    const need = { needsTools: true, needsImages: false, promptTokens: 500 };
    expect(cands.map((c) => [c.model, unfitReason(c, need, pool.require) ?? "ok"])).toEqual([
      ["tool-model:latest", "ok"],
      ["chat-only:7b", "it cannot call tools"],
    ]);
  });
});
