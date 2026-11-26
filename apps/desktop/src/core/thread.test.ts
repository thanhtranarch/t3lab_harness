import type { BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { emptyThread, reduceThread } from "./thread";

let seq = 0;
const ev = (type: BusEvent["type"], payload: unknown, extra: Partial<BusEvent> = {}): BusEvent => ({
  id: String(++seq), seq, ts: "", conversationId: "c", type, payload, from: { kind: "system", id: "t" }, ...extra,
});

describe("reduceThread", () => {
  it("builds a streamed reply and finalises it", () => {
    let s = emptyThread;
    s = reduceThread(s, ev("message.created", { messageId: "u1", role: "user", text: "hi" }));
    s = reduceThread(s, ev("run.started", { accountId: "mock", model: "m" }, { runId: "r1" }));
    s = reduceThread(s, ev("reasoning.delta", { messageId: "a1", text: "think" }));
    s = reduceThread(s, ev("message.delta", { messageId: "a1", text: "Hel" }));
    s = reduceThread(s, ev("message.delta", { messageId: "a1", text: "lo" }));
    expect(s.activeRun).toEqual({ runId: "r1", model: "m", messageId: "a1" });
    expect(s.messages[1]).toMatchObject({ text: "Hello", reasoning: "think", streaming: true });
    s = reduceThread(s, ev("message.created", { messageId: "a1", role: "assistant", text: "Hello", model: "m" }, { meta: { tokensOut: 3 } }));
    s = reduceThread(s, ev("run.finished", { finishReason: "stop", inputTokens: 2, outputTokens: 3 }));
    expect(s.activeRun).toBeUndefined();
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1]).toMatchObject({ text: "Hello", reasoning: "think", streaming: false, tokensOut: 3 });
    expect(s.lastUsage).toEqual({ inputTokens: 2, outputTokens: 3 });
  });

  it("keeps the error of a failed run until the next run starts", () => {
    let s = reduceThread(emptyThread, ev("run.failed", { code: "auth", message: "bad key", retryable: false }));
    expect(s.lastError?.code).toBe("auth");
    s = reduceThread(s, ev("run.started", { accountId: "a", model: "m" }, { runId: "r2" }));
    expect(s.lastError).toBeUndefined();
  });
});
