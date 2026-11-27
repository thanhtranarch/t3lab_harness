import { readFileSync } from "node:fs";
import type { BusEvent } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { finishedRuns, replayClock, replayDelay, replayEvents, replayReducer, runFamily, startReplay } from "./replay";
import { emptyThread, reduceThread } from "./thread";

const fixture = (name: string): BusEvent[] => JSON.parse(readFileSync(new URL(`../../../../packages/protocol/fixtures/graph/${name}.json`, import.meta.url), "utf8")) as BusEvent[];

describe("replay (5.7)", () => {
  const evs = fixture("parallel");
  const conv = evs[0]!.conversationId;
  const [run] = finishedRuns(evs, conv);

  it("lists the chat's finished root runs and replays one with the runs it started", () => {
    expect(finishedRuns(evs, conv)).toHaveLength(1);
    expect(run!.label).toMatch(/^Run 1: /);
    const fam = runFamily(evs, run!.runId);
    expect(fam.size).toBe(5); // the coordinator, three children, the judge
    const s = startReplay(evs, conv, run!.runId);
    expect(s.cursor).toBe(0);
    expect(s.steps.length).toBe(evs.filter((e) => e.runId && fam.has(e.runId)).length);
    // Steps come from the child chats too, in time order.
    expect(new Set(s.steps.map((e) => e.conversationId)).size).toBeGreaterThan(1);
    expect(s.steps.every((e, i) => i === 0 || e.ts >= s.steps[i - 1]!.ts)).toBe(true);
  });

  it("plays, pauses, steps, seeks and stops at the end", () => {
    let s = startReplay(evs, conv, run!.runId);
    s = replayReducer(s, { type: "play" });
    expect(s.playing).toBe(true);
    s = replayReducer(s, { type: "tick" });
    s = replayReducer(s, { type: "tick" });
    expect(s.cursor).toBe(2);
    s = replayReducer(s, { type: "toggle" });
    expect(s.playing).toBe(false);
    expect(replayReducer(s, { type: "tick" }).cursor).toBe(2); // paused: no tick
    s = replayReducer(s, { type: "step", by: -5 });
    expect(s.cursor).toBe(0);
    s = replayReducer(s, { type: "seek", to: 10_000 });
    expect(s.cursor).toBe(s.steps.length);
    s = replayReducer(replayReducer(s, { type: "seek", to: s.steps.length - 1 }), { type: "play" });
    s = replayReducer(s, { type: "tick" });
    expect(s).toMatchObject({ cursor: s.steps.length, playing: false });
    // Play at the end starts again from the beginning.
    expect(replayReducer(s, { type: "play" })).toMatchObject({ cursor: 0, playing: true });
    const fast = replayReducer(s, { type: "speed", speed: 4 });
    expect(replayDelay({ ...fast, cursor: 1 })).toBeLessThanOrEqual(Math.round(1500 / 4));
    expect(replayDelay({ ...fast, cursor: 1 })).toBeGreaterThanOrEqual(Math.round(80 / 4));
    expect(replayClock({ ...s, cursor: s.steps.length }).at).toBe(replayClock(s).total);
  });

  it("drives the chat to the state at the cursor; read-only, the events are never changed", () => {
    const frozen = JSON.stringify(evs);
    let s = startReplay(evs, conv, run!.runId);
    const chat = (st: typeof s) => replayEvents(st).filter((e) => e.conversationId === conv).reduce(reduceThread, emptyThread);
    expect(chat(s).messages).toHaveLength(0);
    s = replayReducer(s, { type: "seek", to: 2 });
    expect(chat(s).messages[0]).toMatchObject({ role: "user" });
    expect(chat(s).activeRun).toBeDefined();
    s = replayReducer(s, { type: "seek", to: s.steps.length });
    expect(chat(s).activeRun).toBeUndefined();
    expect(chat(s).messages.at(-1)!.text).toMatch(/^Chosen: answer B/);
    expect(JSON.stringify(evs)).toBe(frozen);
  });
});
