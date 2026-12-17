import type { BusEvent } from "@t3lab/protocol";
import { memo } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { runStepBlocks } from "./steps";
import { emptyThread, foldEvents, reduceThread, type ThreadState } from "./thread";
import { eventsPerTurn, longChatEvents } from "./longChat";
import { RunSteps } from "../views/RunSteps";

/**
 * CX01: the chat measured on a long chat (500 turns, 2,000 tool rows). Budgets of roadmap/w-chat-ux.md W.3.
 *
 * These run in Node (no browser, no paint), so each number is script time: the part of the budget the
 * code controls. Every row has `target` (the W.3 budget) and `ceiling` (what the test enforces today).
 * Where the ceiling is above the target, the chat does not meet W.3 yet and CX02 / CX09 close the gap;
 * lower the ceiling to the target when they land. Ceilings are generous (about 3x the numbers measured (script time only)
 * on the Windows laptop, 2026-12-14) so a loaded machine still passes. Timing assertions are skipped
 * when the CI env var is set (shared runners are too noisy); the numbers still print.
 */
const CI = !!process.env.CI;
const rows: string[] = [];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
function measure<T>(runs: number, f: () => T): { ms: number; value: T } {
  const t: number[] = [];
  let value!: T;
  for (let i = 0; i < runs; i++) { const t0 = performance.now(); value = f(); t.push(performance.now() - t0); }
  return { ms: median(t), value };
}
function check(name: string, ms: number, target: number, ceiling: number, unit = "ms") {
  const shown = Math.round(ms * 100) / 100;
  rows.push(`${name}: ${shown} ${unit} (W.3 target ${target}, enforced ${ceiling}${shown > target ? ", over target: CX02/CX09" : ""})`);
  if (!CI) expect(ms, `${name} is ${shown} ${unit}, enforced ceiling ${ceiling} ${unit}`).toBeLessThanOrEqual(ceiling);
}

/** The message list as ChatView draws it for a turn: the text and one RunSteps per run. */
function List({ thread }: { thread: ThreadState }) {
  const blocks = runStepBlocks(thread, "all");
  return (
    <div className="thread">
      {thread.messages.map((m) => blocks.hide.has(m.id) ? null : (
        <div key={m.id} className={`turn turn--${m.role}`}>
          <div className={m.role === "user" ? "u-bubble" : "a-text"}>{m.text}</div>
          {m.runId && blocks.anchor.get(m.runId) === m.id && (
            <RunSteps tools={(blocks.byRun.get(m.runId) ?? []).map((id) => thread.tools[id]!).filter(Boolean)} running={false} mode="all" />
          )}
        </div>
      ))}
    </div>
  );
}
const MemoList = memo(List);

// Builds and folds 500 turns: about 3 s here, over 6 s on a CI runner, past the 5 s default.
describe("Long chat fixture", { timeout: 120_000 }, () => {
  it("is deterministic and has 500 turns and 2,000 tool rows", () => {
    const events = longChatEvents();
    expect(events).toHaveLength(500 * eventsPerTurn(4));
    expect(JSON.stringify(longChatEvents({ turns: 3 }))).toBe(JSON.stringify(longChatEvents({ turns: 3 })));
    const state = foldEvents(events);
    expect(state.messages.filter((m) => m.role === "user")).toHaveLength(500);
    expect(Object.keys(state.tools)).toHaveLength(2000);
    expect(Object.values(state.tools).every((t) => t.status === "done")).toBe(true);
  });
});

describe("Chat speed on a long chat (W.3)", { timeout: 120_000 }, () => {
  const events = longChatEvents();
  const thread = foldEvents(events);

  it("opens: fold the stored events and draw the list", () => {
    // The first page the Core sends is the newest 2,000 events (EVENT_PAGE_SIZE) plus state events.
    const page = events.slice(-2000);
    const fold = measure(3, () => foldEvents(page));
    const draw = measure(3, () => renderToStaticMarkup(<List thread={fold.value} />));
    check("Open, newest 2,000 events: fold + draw (script time)", fold.ms + draw.ms, 300, 1000);
    const all = measure(1, () => foldEvents(events));
    rows.push(`Open, fold of all ${events.length} events: ${Math.round(all.ms)} ms (not budgeted: the Core pages)`);
  });

  it("typing: one key press re-renders the list", () => {
    // Today ChatView owns the text box, so a key press renders the whole list again (W.1 #10).
    const unmemoised = measure(3, () => renderToStaticMarkup(<List thread={thread} />));
    check("Key press, list re-rendered (today), 500 turns", unmemoised.ms, 16, 1800);
    // With the list memoised (CX02) React skips it: same props, no render. A server render has no memo bail-out,
    // so this checks the cheap part that stays: building the props of one frame.
    const props = measure(5, () => runStepBlocks(thread, "all"));
    check("Key press, work left once the list is memoised: stable props (runStepBlocks)", props.ms, 16, 1200);
    expect(MemoList).toBeDefined();
  });

  it("scrolls: what is drawn when a turn comes into view", () => {
    // Node has no layout, so frame rate cannot be measured here. This is the cost of drawing one screen
    // of turns (20) after a scroll step; with content-visibility (CX09) the browser skips the rest.
    const screen: ThreadState = { ...thread, messages: thread.messages.slice(-40) };
    const one = measure(10, () => renderToStaticMarkup(<List thread={screen} />));
    check("Scroll, draw one screen (20 turns)", one.ms, 16, 100);
  });

  it("streams: one batch of text into the newest answer", () => {
    // DL01 batches stream text every 40 ms; each batch is one message.delta through the reducer.
    let state = reduceThread(thread, { id: "z1", seq: 9e6, ts: "2026-12-02T00:00:00.000Z", conversationId: "long", runId: "runS", type: "run.started", from: { kind: "model", id: "m", label: "m" }, payload: { accountId: "mock", model: "m" } } as BusEvent);
    const delta = (i: number): BusEvent => ({ id: `d${i}`, seq: 9e6, ts: "2026-12-02T00:00:00.000Z", conversationId: "long", runId: "runS", type: "message.delta", from: { kind: "model", id: "m", label: "m" }, payload: { messageId: "aS", text: "word ".repeat(8) } });
    const times: number[] = [];
    for (let i = 0; i < 100; i++) { const t0 = performance.now(); state = reduceThread(state, delta(i)); times.push(performance.now() - t0); }
    check("Stream, one batch through the reducer (median of 100), 500 turns loaded", median(times), 4, 12);
  });

  it("prints the numbers", () => {
    console.log(`\nCX01 chat timings${CI ? " (CI: not enforced)" : ""}\n  ${rows.join("\n  ")}`);
  });
});
