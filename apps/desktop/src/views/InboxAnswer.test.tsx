import type { AssistantInboxItem, BusEvent, QuestionAskedPayload } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import { inboxCounts, inboxItems } from "../core/inbox";
import { InboxContext, type InboxState } from "../core/inboxState";
import { takeTodayCard } from "../core/todayFocus";
import { InboxList, InboxView, type InboxListProps } from "./InboxView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => {};
const ask = (options?: string[]): BusEvent<QuestionAskedPayload> => ({
  id: "e_q1", seq: 1, ts: "2026-12-08T09:30:00Z", conversationId: "c1", runId: "run_1", type: "question.asked", from: { kind: "agent", id: "native", label: "Assistant" },
  payload: { questionId: "q1", question: "Which level?", ...(options ? { options } : {}), agentLabel: "Assistant", expiresAt: "2026-12-08T11:00:00Z" } as QuestionAskedPayload,
});

function list(options: string[] | undefined, answerAsk: InboxListProps["answerAsk"]) {
  const items = inboxItems({ approvals: [], asks: [ask(options)], questions: [], runs: [] }, new Date("2026-12-08T10:00:00Z"));
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <InboxList items={items} counts={inboxCounts(items)} chats={new Map()} projects={[]} loaded approve={noop} answerAsk={answerAsk}
        answerQuestion={async () => ({ ok: true }) as never} markSeen={noop} open={noop} openSchedules={noop} />,
    );
  });
  const input = () => r.root.findByType("input");
  const type = (value: string) => act(() => input().props.onChange({ target: { value } }));
  const key = async (over: Record<string, unknown> = {}) => {
    await act(async () => input().props.onKeyDown({ key: "Enter", keyCode: 13, nativeEvent: { isComposing: false }, preventDefault: noop, ...over }));
  };
  const answerButton = () => r.root.findAllByType("button").find((b) => b.props.children === "Answer")!;
  return { r, type, key, answerButton };
}

describe("Inbox: a typed answer to an agent's question (FS02)", () => {
  it("has a text line with and without options; Enter sends the trimmed text", async () => {
    for (const options of [undefined, ["Level 1", "Level 2"]]) {
      const answer = vi.fn(async () => {});
      const { type, key } = list(options, answer);
      type("  Tầng 3  ");
      await key();
      expect(answer.mock.calls).toEqual([["q1", "Tầng 3"]]);
    }
  });

  it("sends nothing by itself, when empty, or while an IME composes", async () => {
    const answer = vi.fn(async () => {});
    const { type, key, answerButton } = list(["Level 1"], answer);
    await key();
    type("   ");
    await key();
    expect(answerButton().props.disabled).toBe(true);
    type("Tang");
    await key({ nativeEvent: { isComposing: true } });
    await key({ keyCode: 229 });
    await key({ key: "a" });
    expect(answer).not.toHaveBeenCalled();
    await act(async () => answerButton().props.onClick());
    expect(answer.mock.calls).toEqual([["q1", "Tang"]]);
  });

  it("does not send again while busy", async () => {
    const answer = vi.fn(() => new Promise<void>(() => {}));
    const { type, key } = list(undefined, answer);
    type("yes");
    await key();
    await key();
    expect(answer).toHaveBeenCalledTimes(1);
  });
});

describe("Inbox: Open in Today (FS02)", () => {
  it("hands the card to Today, switches the project and shows Today; nothing is decided", () => {
    const card = { id: "card_9", kind: "task", state: "proposed", title: "Confirm the ceiling", projectId: "p2", signalIds: [], timeline: [], resources: [] } as unknown as AssistantInboxItem["card"];
    const app = { projectId: "p1", projects: [], setProjectId: vi.fn(), setView: vi.fn(), openChatAt: noop } as unknown as AppState;
    const cardAct = vi.fn();
    const inbox = { items: [], counts: inboxCounts([]), cards: [{ card, projectId: "p2", why: "decision" }], phones: [], chats: new Map(), loaded: true, cardAct } as unknown as InboxState;
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<AppStateContext.Provider value={app}><InboxContext.Provider value={inbox}><InboxView /></InboxContext.Provider></AppStateContext.Provider>);
    });
    act(() => r.root.findAllByType("button").find((b) => b.props.children === "Open in Today")!.props.onClick());
    expect(app.setProjectId).toHaveBeenCalledWith("p2");
    expect(app.setView).toHaveBeenCalledWith("today");
    expect(takeTodayCard()).toBe("card_9");
    expect(cardAct).not.toHaveBeenCalled();
  });
});
