import type { AssistantCard, AssistantTaskCard } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { ALL_ZONES } from "../core/today";
import { focusTodayCard } from "../core/todayFocus";
import { CoreContext } from "../core/useCore";
import { todayDemo } from "../demo/today";
import { TaskCard } from "./TaskCard";
import { TodayPage, TodayView, type TodayPageProps } from "./TodayView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const demo = todayDemo(new Date(2026, 11, 15, 10, 0, 0));
const task = demo.cards.find((c) => c.kind === "task") as AssistantTaskCard;
const noop = () => {};
const actions = () => ({ open: noop, start: noop, act: vi.fn(), read: vi.fn(), back: noop, check: noop, openSkills: noop, openChecks: noop });
const label = (b: TestRenderer.ReactTestInstance) => [b.props.children].flat().filter((x) => typeof x === "string").join("").trim();
const buttons = (r: TestRenderer.ReactTestRenderer, text: string) => r.root.findAllByType("button").filter((b) => label(b) === text);
const render = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => { r = TestRenderer.create(el); });
  return r;
};

describe("Today: Accept and Done on the row (FS02)", () => {
  it.each([
    ["proposed", ["Accept"]],
    ["accepted", ["Mark done"]],
    ["in_progress", ["Mark done"]],
    ["done", []],
    ["dismissed", []],
  ] as const)("a %s card offers %j, only on a click", (state, offered) => {
    const a = actions();
    const card = { ...task, state };
    const r = render(<TaskCard card={card} today="2026-12-15" actions={a} />);
    for (const t of ["Accept", "Mark done"] as const) expect(buttons(r, t)).toHaveLength((offered as readonly string[]).includes(t) ? 1 : 0);
    expect(a.act).not.toHaveBeenCalled();
    for (const t of offered) {
      act(() => buttons(r, t)[0]!.props.onClick());
      expect(a.act).toHaveBeenCalledWith(card, t === "Accept" ? "accept" : "done");
    }
  });
});

describe("Today: Mark all read (FS02)", () => {
  const page = (a: TodayPageProps["actions"], over: Partial<TodayPageProps> = {}) => (
    <AppStateContext.Provider value={{} as AppState}>
      <TodayPage hasProject cards={demo.cards} loaded tab="updates" onTab={noop} zone={ALL_ZONES} onZone={noop} hidden={new Set()} onToggle={noop} today="2026-12-15" actions={a} {...over} />
    </AppStateContext.Provider>
  );

  it("marks the unread updates shown, and nothing else", () => {
    const a = actions();
    const r = render(page(a));
    expect(a.read).not.toHaveBeenCalled();
    act(() => buttons(r, "Mark all read")[0]!.props.onClick());
    const updates = demo.cards.filter((c) => c.kind !== "task" && !c.read);
    expect(updates.length).toBeGreaterThan(0);
    expect(a.read.mock.calls.map((c) => [(c[0] as AssistantCard).id, c[1]]).sort()).toEqual(updates.map((c) => [c.id, true]).sort());
    expect(a.act).not.toHaveBeenCalled();
  });

  it("is hidden when nothing is unread, and on the other tabs", () => {
    const read = demo.cards.map((c) => (c.kind === "task" ? c : { ...c, read: true }));
    expect(buttons(render(page(actions(), { cards: read })), "Mark all read")).toHaveLength(0);
    expect(buttons(render(page(actions(), { tab: "tasks" })), "Mark all read")).toHaveLength(0);
  });
});

describe("Today opens the card the Inbox asked for (FS02)", () => {
  const core = {
    call: (method: string) => (method === "assistant.cards" ? Promise.resolve({ cards: demo.cards, unsorted: 0 }) : new Promise(() => {})),
    onAssistant: () => noop,
    onState: () => noop,
    onEvent: () => noop,
  } as unknown as CoreClient;
  const tree = (projectId: string) => (
    <CoreContext.Provider value={core}>
      <AppStateContext.Provider value={{ projectId, projects: [], setView: noop, openTaskDraft: noop, openProjectDialog: noop } as unknown as AppState}>
        <TodayView />
      </AppStateContext.Provider>
    </CoreContext.Provider>
  );
  const open = (r: TestRenderer.ReactTestRenderer) => r.root.findAll((n) => n.type === "h1").map((n) => [n.props.children].flat().join(""));
  const settle = () => act(async () => { await Promise.resolve(); });

  it("before Today mounts", async () => {
    focusTodayCard(task.id);
    const r = render(tree("p1"));
    await settle();
    expect(open(r)).toContain(task.title);
    act(() => r.unmount());
  });

  it("after it mounted, also when the project changes in the same step", async () => {
    const r = render(tree("p1"));
    await settle();
    expect(open(r)).not.toContain(task.title);
    await act(async () => { focusTodayCard(task.id); r.update(tree("p2")); });
    await settle();
    expect(open(r)).toContain(task.title);
    // Back, then another project: the old request does not come back.
    act(() => buttons(r, "Back to Today")[0]!.props.onClick());
    await act(async () => r.update(tree("p3")));
    await settle();
    expect(open(r)).not.toContain(task.title);
    act(() => r.unmount());
  });
});
