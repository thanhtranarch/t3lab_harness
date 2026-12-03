import { describe, expect, it } from "vitest";
import { warmTarget } from "./ChatView";

describe("Picking an agent keeps the chat on screen", () => {
  it("warms an external agent only for the chat already open, and never makes a chat", () => {
    const codex = { kind: "acp" as const, status: "ready" as const };
    expect(warmTarget(codex, "conv_1")).toBe("conv_1");
    // No chat open (the start screen): nothing is warmed and no chat is created or switched to.
    expect(warmTarget(codex, undefined)).toBeUndefined();
    expect(warmTarget({ kind: "native", status: "ready" }, "conv_1")).toBeUndefined();
    expect(warmTarget({ kind: "acp", status: "unavailable" }, "conv_1")).toBeUndefined();
    expect(warmTarget(undefined, "conv_1")).toBeUndefined();
  });
});
