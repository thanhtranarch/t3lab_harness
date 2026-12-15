import { describe, expect, it } from "vitest";
import { warmTarget } from "./ChatView";

describe("Picking an agent keeps the chat on screen", () => {
  const codex = { kind: "acp" as const, status: "ready" as const };
  const project = { id: "prj_1", rootFolder: "D:/Jobs/A" };

  it("warms an external agent for the chat already open, and never makes a chat", () => {
    expect(warmTarget(codex, "conv_1", project)).toEqual({ conversationId: "conv_1" });
    expect(warmTarget({ kind: "native", status: "ready" }, "conv_1", project)).toBeUndefined();
    expect(warmTarget({ kind: "acp", status: "unavailable" }, "conv_1", project)).toBeUndefined();
    expect(warmTarget(undefined, "conv_1", project)).toBeUndefined();
  });

  it("on the new-chat screen asks for a spare session in the project's folder instead", () => {
    expect(warmTarget(codex, undefined, project)).toEqual({ projectId: "prj_1" });
    expect(warmTarget({ kind: "process", status: "ready" }, undefined, project)).toEqual({ projectId: "prj_1" });
    // No folder, no project, or an agent whose session belongs to its chat (remote A2A): nothing is warmed.
    expect(warmTarget(codex, undefined, { id: "prj_2", rootFolder: null })).toBeUndefined();
    expect(warmTarget(codex, undefined)).toBeUndefined();
    expect(warmTarget({ kind: "remote", status: "ready" }, undefined, project)).toBeUndefined();
  });
});
