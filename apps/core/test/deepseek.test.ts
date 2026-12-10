import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { ProviderRegistry } from "../src/providers/registry.js";

describe("DeepSeek account", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is added from DEEPSEEK_API_KEY as an OpenAI-compatible cloud account and makes no request until asked", () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const cfg = loadConfig({ T3_DATA_DIR: "/tmp/t3-deepseek-test", T3_CORE_PORT: "0" });
    const r = ProviderRegistry.fromConfig(cfg, { get: (n) => (n === "DEEPSEEK_API_KEY" ? "k" : undefined) });
    expect(r.list()).toContainEqual({ id: "deepseek", kind: "openai-compatible", label: "DeepSeek", credential: "env", baseUrl: "https://api.deepseek.com", where: "cloud" });
    expect(spy).not.toHaveBeenCalled();
    expect(ProviderRegistry.fromConfig(cfg, { get: () => undefined }).get("deepseek")).toBeUndefined();
  });

  it("lists its models from the API with the key, never a fixed list", async () => {
    const spy = vi.fn(async () => new Response(JSON.stringify({ object: "list", data: [{ id: "model-a", object: "model", owned_by: "deepseek" }] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", spy);
    const cfg = loadConfig({ T3_DATA_DIR: "/tmp/t3-deepseek-test", T3_CORE_PORT: "0" });
    const r = ProviderRegistry.fromConfig(cfg, { get: (n) => (n === "DEEPSEEK_API_KEY" ? "k" : undefined) });
    const models = await r.get("deepseek")!.listModels();
    expect(models.map((m) => m.id)).toContain("model-a");
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe("https://api.deepseek.com/models");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
  });
});
