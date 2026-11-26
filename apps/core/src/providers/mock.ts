import { NO_CAPS, type ChatRequest, type HealthResult, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";

/**
 * Offline provider for development and tests. It answers by restating the
 * last user message, streamed in small chunks, so the whole pipeline can run
 * without keys or network.
 */
export class MockAdapter implements ProviderAdapter {
  readonly kind = "mock" as const;

  constructor(private readonly opts: { chunkDelayMs?: number } = {}) {}

  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "mock-echo", displayName: "Mock (offline echo)", contextWindow: 32_000, maxOutput: 4_000, caps: { ...NO_CAPS }, source: "user" }];
  }

  async healthCheck(): Promise<HealthResult> {
    return { ok: true, detail: "Built in, works offline", latencyMs: 0 };
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    const last = [...req.messages].reverse().find((m) => m.role === "user");
    const said = last?.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim() ?? "";
    const reply = `You said: "${said}". This is the offline mock provider. Add an API key or start Ollama to talk to a real model.`;
    yield { type: "start", responseId: `mock_${Date.now()}` };
    const words = reply.split(/(?<= )/);
    for (const w of words) {
      if (req.signal?.aborted) {
        yield { type: "finish", reason: "error" };
        return;
      }
      if (this.opts.chunkDelayMs) await new Promise((r) => setTimeout(r, this.opts.chunkDelayMs));
      yield { type: "text_delta", text: w };
    }
    yield { type: "usage", inputTokens: Math.ceil(said.length / 4), outputTokens: Math.ceil(reply.length / 4) };
    yield { type: "finish", reason: "stop" };
  }
}
