import { describe, expect, it } from "vitest";
import { answer, type DemoFixture } from "./socket";
import fixture from "./fixture.json";

const fx: DemoFixture = {
  calls: {
    "project.list": [{ params: {}, result: [{ id: "p1" }] }],
    "conversation.list": [{ params: { projectId: "p1" }, result: [{ id: "c1" }] }, { params: { projectId: "p2" }, result: [] }],
  },
  events: {},
};

describe("demo socket", () => {
  it("answers a recorded call by its params, ignoring clientRequestId and key order", () => {
    expect(answer(fx, "conversation.list", { projectId: "p2" })).toMatchObject({ result: [] });
    expect(answer(fx, "project.list", { clientRequestId: "x" })).toMatchObject({ result: [{ id: "p1" }] });
  });

  it("lets a read fall back to another recorded answer, never a write", () => {
    expect(answer(fx, "conversation.list", { projectId: "p9" })).toMatchObject({ result: [{ id: "c1" }] });
    expect(answer(fx, "chat.send", { text: "hi" })).toBeUndefined();
  });

  it("ships a fixture without this machine's paths, proxy or names", () => {
    const text = JSON.stringify(fixture);
    for (const bad of ["/tmp/", "/root/", "/home/", "claude-0", "45343", "anthropic.com"]) expect(text, bad).not.toContain(bad);
    expect(((fixture as unknown as DemoFixture).calls["project.list"]![0]!.result as { name: string }[])[0]).toMatchObject({ name: "Riverside Residences" });
  });
});
