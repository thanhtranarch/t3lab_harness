import type { BusEvent, Conversation, PermissionDecision, PermissionRequestedPayload } from "@t3lab/protocol";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { inboxItems, type InboxItem } from "../core/inbox";
import { InboxContext, useInboxSource, type InboxState } from "../core/inboxState";
import { gridReducer, type GridSize, type GridState } from "../core/gridState";
import { CoreContext } from "../core/useCore";
import { loadLanguage, setLanguagePref } from "../i18n";
import { ApprovalStrip, approvalsVia, typingHeld } from "./GridPane";
import { ChatPicker, GridBoard } from "./GridView";
import { PermissionCard } from "./PermissionCard";

const fakeCore = { call: () => new Promise(() => {}), watchChat: () => new Promise(() => {}) } as unknown as CoreClient;
const noop = () => {};

const chat = (id: string, title: string): Conversation => ({ id, projectId: "p1", title, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" });
const CHATS = ["c1", "c2", "c3", "c4", "c5", "c6"].map((id, i) => chat(id, `Chat number ${i + 1}`));
const byId = (list: Conversation[] = CHATS) => new Map(list.map((c) => [c.id, c]));
const state = (size: GridSize, panes: (string | null)[], focus = 0): GridState => ({ size, panes: [...panes, ...Array<null>(size - panes.length).fill(null)], focus });

const render = (node: ReactNode, inbox?: Partial<InboxState>) =>
  renderToStaticMarkup(
    <CoreContext.Provider value={fakeCore}>
      <InboxContext.Provider value={{ items: [], counts: { all: 0, approval: 0, question: 0, run: 0 }, chats: new Map(), loaded: true, approve: noop, answerAsk: async () => {}, answerQuestion: async () => ({ ok: true }) as never, markSeen: noop, ...inbox }}>{node}</InboxContext.Provider>
    </CoreContext.Provider>,
  );
const board = (s: GridState, over: Partial<Parameters<typeof GridBoard>[0]> = {}, inbox?: Partial<InboxState>) =>
  render(<GridBoard state={s} width={1400} chats={byId()} dispatch={noop} pick={noop} openInChat={noop} {...over} />, inbox);
const count = (html: string, needle: string) => html.split(needle).length - 1;

const from = { kind: "agent" as const, id: "native", label: "Reviewer" };
/** A request the team chat holds: `conv` is where it is asked, `via` the member chat it is for. */
const request = (id: string, conv: string, via?: string): BusEvent<PermissionRequestedPayload> => ({
  id: `e_${id}`, seq: 1, ts: "2026-12-08T09:00:00Z", conversationId: conv, runId: "run_1", type: "permission.requested", from,
  payload: { requestId: id, callId: `call_${id}`, toolId: "files__write", server: "files", name: "write", args: { path: "notes.txt" }, risk: "write", ...(via ? { via: { agentId: "native", label: "Reviewer", conversationId: via, runId: "run_2" } } : {}) } as PermissionRequestedPayload,
});
const items = (...e: BusEvent<PermissionRequestedPayload>[]): InboxItem[] => inboxItems({ approvals: e, asks: [], questions: [], runs: [] }, new Date("2026-12-08T10:00:00Z"));
const approvals = (list: InboxItem[], chatId: string) => approvalsVia(list, chatId);

describe("GridView: the layouts", () => {
  it("2, 4 and 6 panes in their columns", () => {
    const two = board(state(2, ["c1", "c2"]));
    const four = board(state(4, ["c1", "c2", "c3", "c4"]));
    const six = board(state(6, ["c1", "c2", "c3", "c4", "c5", "c6"]));
    expect([two, four, six].map((h) => count(h, 'class="gp"'))).toEqual([2, 4, 6]);
    expect([two, four, six].map((h) => /data-cols="(\d)"/.exec(h)![1])).toEqual(["2", "2", "3"]);
    expect(count(six, "remote-chat")).toBeGreaterThanOrEqual(6);
  });

  it("the 6 grid is 2 x 3 under 1100 px; under 860 px one pane shows with the switcher", () => {
    const six = state(6, ["c1", "c2", "c3", "c4", "c5", "c6"], 2);
    expect(board(six, { width: 1000 })).toContain('data-cols="2"');
    const narrow = board(six, { width: 700 });
    expect(narrow).toContain('data-cols="1"');
    expect(count(narrow, "gv-chip\"")).toBe(6);
    // Every pane stays mounted (its draft is kept), only the focused one shows.
    expect(count(narrow, 'class="gp"')).toBe(6);
    expect(count(narrow, "hidden=\"\"")).toBe(5);
    expect(board(six, { width: 1400 })).not.toContain("gv-switch");
  });

  it("an empty pane offers to pick a chat", () => {
    const html = board(state(4, ["c1"]));
    expect(count(html, "gp--empty")).toBe(3);
    expect(html).toContain("Empty pane");
    expect(html).toContain("Pick a chat");
  });

  it("each pane names its number, title and actions", () => {
    const html = board(state(2, ["c1", "c2"]));
    expect(html).toContain("Pane 1: Chat number 1");
    expect(html).toContain("Pane 2: Chat number 2");
    expect(count(html, "Open in Chat")).toBeGreaterThanOrEqual(2);
    expect(html).toContain("Change");
  });
});

describe("GridView: focus and typing", () => {
  it("only the focused pane is outlined", () => {
    const html = board(state(4, ["c1", "c2", "c3", "c4"], 2));
    expect(count(html, "data-focused")).toBe(1);
    expect(/data-pane="2" data-focused/.test(html)).toBe(true);
  });

  it("focus keys move the outline: the reducer's focus is the one pane that has it", () => {
    let s = state(4, ["c1", "c2", "c3", "c4"], 0);
    s = gridReducer(s, { type: "focus", index: 3 });
    expect(/data-pane="3" data-focused/.test(board(s))).toBe(true);
    expect(count(board(s), "data-focused")).toBe(1);
  });

  it("typing goes only to the focused pane: a field of any other pane holds the key back", () => {
    const field = { matches: (sel: string) => sel.includes("textarea") };
    const button = { matches: () => false };
    expect(typingHeld(true, field)).toBe(false);
    expect(typingHeld(false, field)).toBe(true);
    expect(typingHeld(false, button)).toBe(false);
    expect(typingHeld(false, null)).toBe(false);
  });
});

describe("GridView: a chat that was deleted", () => {
  it("the pane says it is gone and offers Close; the others still show their chat", () => {
    const html = board(state(2, ["c1", "ghost"]), { chats: byId(CHATS) });
    expect(html).toContain("This chat is gone");
    expect(count(html, 'data-state="gone"')).toBe(1);
    // The pane of the live chat keeps its chat; the gone one has none.
    expect(count(html, 'class="remote-chat"')).toBe(1);
    expect(html).toContain("Close");
  });

  it("while the list has not answered, no pane is called gone", () => {
    expect(board(state(2, ["c1", "ghost"]), { chats: undefined })).not.toContain("This chat is gone");
  });
});

describe("GridView: the approval strip", () => {
  const list = items(request("r_own", "c1"), request("r_via", "team", "c1"), request("r_other", "team", "c2"), request("r_plain", "c9"));

  it("a pane holds the requests whose via.conversationId is its chat, not its own and not other chats'", () => {
    expect(approvals(list, "c1").map((i) => i.event.payload.requestId)).toEqual(["r_via"]);
    expect(approvals(list, "c2").map((i) => i.event.payload.requestId)).toEqual(["r_other"]);
    expect(approvals(list, "c3")).toEqual([]);
  });

  it("shows a card with the member's name and the usual choices; nothing when nothing waits", () => {
    const html = render(<ApprovalStrip items={approvals(list, "c1")} onDecide={noop} />);
    expect(html).toContain("gp-approvals");
    expect(html).toContain("Allow once");
    expect(html).toContain("via Reviewer");
    expect(render(<ApprovalStrip items={[]} onDecide={noop} />)).toBe("");
  });

  it("a pane in the board shows the strip of its own chat only", () => {
    const html = board(state(2, ["c1", "c2"]), {}, { items: list });
    expect(count(html, "gp-approvals")).toBe(2);
    expect(count(html, "Allow once")).toBe(2);
    const onlyC3 = board(state(2, ["c3", "c4"]), {}, { items: list });
    expect(onlyC3).not.toContain("gp-approvals");
  });

  it("answering calls permission.respond with the request and the decision, and the card leaves the list", () => {
    const calls: [string, unknown][] = [];
    const client = { call: (m: string, p: unknown) => (calls.push([m, p]), Promise.resolve({})), watchApprovals: () => new Promise(() => {}), onInbox: () => noop, onState: () => noop, state: "open" } as unknown as CoreClient;
    let approve: InboxState["approve"] = noop;
    // The real inbox source, captured during a render: its `approve` is what the pane's cards call.
    function Capture() {
      approve = useInboxSource(client, undefined, false).approve;
      return null;
    }
    renderToStaticMarkup(<Capture />);

    // The strip's own wiring: the card's onDecide reaches the handler with the request id.
    const decided: [string, PermissionDecision][] = [];
    let strip: ReactElement | null = null;
    function Probe() {
      strip = ApprovalStrip({ items: approvals(list, "c1"), onDecide: (id, d) => (decided.push([id, d]), approve(id, d)) }) as ReactElement;
      return null;
    }
    renderToStaticMarkup(<CoreContext.Provider value={fakeCore}><Probe /></CoreContext.Provider>);
    const cards: ReactElement<{ onDecide: (d: PermissionDecision) => void }>[] = [];
    const walk = (n: ReactNode): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!isValidElement(n)) return;
      const el = n as ReactElement<{ children?: ReactNode; onDecide: (d: PermissionDecision) => void }>;
      if (el.type === PermissionCard) cards.push(el);
      walk(el.props.children);
    };
    walk(strip);
    expect(cards).toHaveLength(1);
    cards[0]!.props.onDecide("allow_once");
    expect(decided).toEqual([["r_via", "allow_once"]]);
    expect(calls).toEqual([["permission.respond", { requestId: "r_via", decision: "allow_once" }]]);
  });
});

describe("GridView: the chat picker", () => {
  it("Add chat lists the chats that are not open; Change lists the others and marks the open ones", () => {
    const s = state(4, ["c1", "c2"]);
    const add = render(<ChatPicker chats={CHATS} state={s} target={undefined} onPick={noop} onClose={noop} />);
    expect(add).not.toContain("Chat number 1<");
    expect(add).toContain("Chat number 3");
    const change = render(<ChatPicker chats={CHATS} state={s} target={0} onPick={noop} onClose={noop} />);
    expect(change).not.toContain("Chat number 1<");
    expect(change).toContain("Chat number 2");
    expect(change).toContain("In pane 2");
  });

  it("says why it is empty", () => {
    expect(render(<ChatPicker chats={[]} state={state(2, [])} target={undefined} onPick={noop} onClose={noop} />)).toContain("This project has no chats yet.");
    expect(render(<ChatPicker chats={CHATS.slice(0, 2)} state={state(2, ["c1", "c2"])} target={undefined} onPick={noop} onClose={noop} />)).toContain("Every chat is already open in a pane.");
  });
});

describe("GridView: Vietnamese", () => {
  it("the strings come from the grid section in both languages", async () => {
    await loadLanguage("vi");
    await setLanguagePref("vi", { remember: false });
    const html = board(state(4, ["c1"]));
    expect(html).toContain("Ô trống");
    expect(html).toContain("Chọn một chat");
    await setLanguagePref("en", { remember: false });
  });
});
