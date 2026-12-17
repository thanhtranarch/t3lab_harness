import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRef } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { longChatEvents } from "../core/longChat";
import { runStepBlocks } from "../core/steps";
import { foldEvents, orchestrationOfCall, reduceThread, emptyThread } from "../core/thread";
import { MessageList, type MessageListActions, type MessageListProps } from "./MessageList";

/** CX09: long chats stay smooth (content-visibility, one fold per run, find-in-chat still lands). */
const css = readFileSync(fileURLToPath(new URL("../app.css", import.meta.url)), "utf8");
const noop = () => {};
const actions = new Proxy({}, { get: () => () => Promise.resolve() }) as unknown as MessageListActions;

export function listProps(thread: MessageListProps["thread"], over: Partial<MessageListProps> = {}): MessageListProps {
  return {
    thread, current: "long", replay: null, hidden: false, projectId: "p1", project: undefined, toolRows: "all",
    cards: new Map(), runSteps: runStepBlocks(thread, "all"), wallOfRun: new Map(), runTokens: new Map(), leanRuns: new Set(), groundedRuns: new Set(), citeMaps: new Map(), noteAt: new Map(),
    fb: { notes: [], pending: [] } as unknown as MessageListProps["fb"], ending: new Set(), remembering: undefined, historyTarget: undefined, hasOlder: false, olderLoading: false, convTeam: undefined, judges: [],
    openArt: null, artInSlot: false, start: false, greeting: "greet.morning1" as MessageListProps["greeting"], scroller: createRef(), historyMessage: createRef(), actions, ...over,
  };
}

describe("long chats (CX09)", () => {
  it("turns off screen skip layout and paint, with a remembered size so the scroll bar stays steady", () => {
    expect(css).toMatch(/\.msgs > \.turn \{ content-visibility: auto; contain-intrinsic-size: auto 160px; \}/);
  });

  it("folding a page builds the same thread as reducing event by event", () => {
    const events = longChatEvents({ turns: 30 });
    const one = events.reduce(reduceThread, emptyThread);
    const bulk = foldEvents(events);
    expect(JSON.stringify(bulk)).toBe(JSON.stringify(one));
    // The fold writes tool rows in place: nothing it returns is shared with the empty thread or another fold.
    expect(emptyThread.tools).toEqual({});
    expect(foldEvents(events).tools).not.toBe(bulk.tools);
  });

  it("finds the orchestration of a call from an index, also for a later state", () => {
    const base = foldEvents(longChatEvents({ turns: 2 }));
    const started = { id: "o1", seq: 99, ts: "2026-12-01T09:00:00.000Z", conversationId: "long", runId: "run1", type: "pipeline.started", from: { kind: "model", id: "m", label: "m" }, payload: { orchestrationId: "orc1", callId: "c1.0", name: "P", task: "t", steps: [], by: "agent" } } as never;
    expect(orchestrationOfCall(base, "c1.0")).toBeUndefined();
    const next = reduceThread(base, started);
    expect(orchestrationOfCall(next, "c1.0")?.id).toBe("orc1");
  });

  it("find in chat: the message searched for gets the ref ChatView scrolls into view", () => {
    const thread = foldEvents(longChatEvents({ turns: 40 }));
    const historyMessage = createRef<HTMLDivElement>();
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<MessageList {...listProps(thread, { historyTarget: { conversationId: "long", messageId: "a3" }, historyMessage })} />, { createNodeMock: (el) => ({ id: (el.props as { tabIndex?: number }).tabIndex === -1 ? "target" : "other", scrollIntoView: noop, focus: noop }) });
    });
    expect((historyMessage.current as unknown as { id: string }).id).toBe("target");
    act(() => r.unmount());
  });
});
