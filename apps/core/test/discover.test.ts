/**
 * "Find local servers" (owner's yes of 2026-12-11 to question 28): a fake fetch stands for the
 * servers on this PC; no real port is opened and no real model id is named.
 */
import { DEVICE_NEVER_METHODS, LOCAL_SERVER_PORTS, type ProviderAccount } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { connectedAccount, findLocalServers } from "../src/providers/discover.js";

const GB = 1024 ** 3;

function fakeFetch(routes: Record<string, unknown>) {
  const seen: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seen.push(`${init?.method ?? "GET"} ${url}`);
    const u = new URL(url);
    const body = routes[`${u.port}${u.pathname}`];
    if (body === undefined) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    if (body === 404) return new Response("not found", { status: 404 });
    return Response.json(body);
  }) as unknown as typeof fetch;
  return { fetchImpl, seen };
}

const OLLAMA_ACCOUNT: ProviderAccount = { id: "ollama", kind: "ollama", label: "Ollama (this PC)", credential: "local", baseUrl: "http://127.0.0.1:11434/v1", where: "this-pc" };

describe("findLocalServers", () => {
  it("finds Ollama, LM Studio, llama.cpp and vLLM with their models, loaded state, context and VRAM", async () => {
    const { fetchImpl, seen } = fakeFetch({
      "11434/api/version": { version: "0.13.0" },
      "11434/api/tags": { models: [{ name: "small:latest", size: 2 * GB }, { name: "big:70b", size: 40 * GB }] },
      "11434/api/ps": { models: [{ name: "small", model: "small", size_vram: 3 * GB, context_length: 4096 }] },
      "1234/api/v1/models": { models: [
        { type: "llm", key: "maker/chat", size_bytes: 5 * GB, max_context_length: 131072, loaded_instances: [{ id: "maker/chat", config: { context_length: 8192 } }] },
        { type: "llm", key: "maker/other", max_context_length: 32768, loaded_instances: [] },
        { type: "embedding", key: "maker/embed", loaded_instances: [] },
      ] },
      "8080/v1/models": { data: [{ id: "served.gguf", owned_by: "llamacpp", meta: { n_ctx_train: 32768 } }] },
      "8000/v1/models": { data: [{ id: "org/model", owned_by: "vllm", max_model_len: 16384 }] },
    });
    const r = await findLocalServers({ accounts: [OLLAMA_ACCOUNT], fetchImpl, now: () => new Date("2026-12-11T00:00:00Z") });
    expect(r.servers).toEqual([
      { kind: "ollama", port: 11434, baseUrl: "http://127.0.0.1:11434/v1", version: "0.13.0", accountId: "ollama", models: [
        { id: "small:latest", loaded: true, contextLength: 4096, vramBytes: 3 * GB, sizeBytes: 2 * GB },
        { id: "big:70b", loaded: false, sizeBytes: 40 * GB },
      ] },
      { kind: "lm-studio", port: 1234, baseUrl: "http://127.0.0.1:1234/v1", models: [
        { id: "maker/chat", loaded: true, contextLength: 8192, sizeBytes: 5 * GB },
        { id: "maker/other", loaded: false, contextLength: 32768 },
      ] },
      { kind: "llama.cpp", port: 8080, baseUrl: "http://127.0.0.1:8080/v1", models: [{ id: "served.gguf", loaded: true, contextLength: 32768 }] },
      { kind: "vllm", port: 8000, baseUrl: "http://127.0.0.1:8000/v1", models: [{ id: "org/model", loaded: true, contextLength: 16384 }] },
    ]);
    expect(r.checked.every((c) => c.found)).toBe(true);
    expect(r.at).toBe("2026-12-11T00:00:00.000Z");
    // Only GET, only 127.0.0.1, only the four default ports.
    expect(seen.every((s) => /^GET http:\/\/127\.0\.0\.1:(11434|1234|8080|8000)\//.test(s))).toBe(true);
  });

  it("reports every port it looked at when nothing answers", async () => {
    const { fetchImpl } = fakeFetch({});
    const r = await findLocalServers({ accounts: [], fetchImpl });
    expect(r.servers).toEqual([]);
    expect(r.checked).toEqual(LOCAL_SERVER_PORTS.map((p) => ({ ...p, found: false })));
  });

  it("a web page on 8080 or 8000 that lists no models is not a model server", async () => {
    const { fetchImpl } = fakeFetch({ "8080/v1/models": 404, "8000/v1/models": { hello: "world" } });
    expect((await findLocalServers({ accounts: [], fetchImpl })).servers).toEqual([]);
  });

  it("an older LM Studio without /api/v1 is found by its /v1/models list", async () => {
    const { fetchImpl } = fakeFetch({ "1234/api/v1/models": 404, "1234/v1/models": { data: [{ id: "maker/chat", owned_by: "organization_owner" }] } });
    expect((await findLocalServers({ accounts: [], fetchImpl })).servers).toMatchObject([{ kind: "openai-compatible", port: 1234, models: [{ id: "maker/chat", loaded: true }] }]);
  });

  it("matches a connected account by port on this PC, by 127.0.0.1 or localhost", () => {
    const acc = (id: string, baseUrl: string): ProviderAccount => ({ id, kind: "openai-compatible", label: id, credential: "none", baseUrl, where: "this-pc" });
    expect(connectedAccount([acc("a", "http://localhost:1234/v1")], 1234)).toBe("a");
    expect(connectedAccount([acc("b", "http://192.168.1.5:1234/v1")], 1234)).toBeUndefined();
    expect(connectedAccount([acc("c", "http://127.0.0.1:8081/v1")], 8080)).toBeUndefined();
  });

  it("is for the person at the desktop: never the CLI or a paired device", () => {
    expect(USER_ONLY_METHODS.has("provider.findLocalServers")).toBe(true);
    expect(CLI_METHODS.has("provider.findLocalServers")).toBe(false);
    expect(DEVICE_NEVER_METHODS).toContain("provider.findLocalServers");
  });
});
