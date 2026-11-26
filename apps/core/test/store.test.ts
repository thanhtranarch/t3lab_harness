import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";

const sys = { kind: "system" as const, id: "test" };

describe("Store", () => {
  it("gives each conversation its own increasing seq", () => {
    const s = new Store(openDatabase(":memory:"));
    const a = s.createConversation("A");
    const b = s.createConversation("B");
    const e1 = s.append({ conversationId: a.id, type: "run.started", from: sys, payload: {} });
    const e2 = s.append({ conversationId: a.id, type: "run.finished", from: sys, payload: {} });
    const e3 = s.append({ conversationId: b.id, type: "run.started", from: sys, payload: {} });
    expect([e1.seq, e2.seq, e3.seq]).toEqual([1, 2, 1]);
    expect(s.events(a.id, 1).map((e) => e.type)).toEqual(["run.finished"]);
  });

  it("round-trips payload, actors and meta", () => {
    const s = new Store(openDatabase(":memory:"));
    const c = s.createConversation();
    s.append({ conversationId: c.id, runId: "run_1", type: "tool.call", from: sys, to: { kind: "tool", id: "mcp:revit/get" }, payload: { args: { level: "L3" } }, meta: { tokensIn: 5 } });
    const [e] = s.events(c.id);
    expect(e).toMatchObject({ runId: "run_1", to: { id: "mcp:revit/get" }, payload: { args: { level: "L3" } }, meta: { tokensIn: 5 } });
  });
});

describe("EventBus", () => {
  it("stores normal events but not streaming deltas", () => {
    const s = new Store(openDatabase(":memory:"));
    const bus = new EventBus(s);
    const c = s.createConversation();
    const seen: string[] = [];
    const off = bus.subscribe(c.id, (e) => seen.push(`${e.type}@${e.seq}`));
    bus.publish({ conversationId: c.id, type: "run.started", from: sys, payload: {} });
    bus.publish({ conversationId: c.id, type: "message.delta", from: sys, payload: { text: "hi" } });
    off();
    bus.publish({ conversationId: c.id, type: "run.finished", from: sys, payload: {} });
    expect(seen).toEqual(["run.started@1", "message.delta@1"]);
    expect(s.events(c.id).map((e) => e.type)).toEqual(["run.started", "run.finished"]);
  });
});
