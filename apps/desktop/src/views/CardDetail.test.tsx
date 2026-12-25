/** TK12–TK14: edit a card, set its zone, pin and move it, and add a note, from the views. */
import type { AssistantTaskCard } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { ALL_ZONES, moveChanges, resetChanges, stepProgress } from "../core/today";
import { focusTodayCard } from "../core/todayFocus";
import { CoreContext } from "../core/useCore";
import { todayDemo, withTodayDemo } from "../demo/today";
import { TaskCard } from "./TaskCard";
import { TodayPage, TodayView, type TodayActions, type TodayPageProps } from "./TodayView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 11, 15, 10, 0, 0);
const demo = todayDemo(NOW);
const zones = (withTodayDemo({ calls: {}, events: {} }, NOW).calls["assistant.cards"]![0]!.result as { zones: NonNullable<TodayPageProps["zones"]> }).zones;
const card = demo.cards.find((c) => c.id === "card_demo_clash") as AssistantTaskCard;
const noop = () => {};
const base = () => ({ open: noop, start: noop, act: vi.fn(), read: vi.fn(), back: noop, check: noop, openSkills: noop, openChecks: noop });
const render = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => { r = TestRenderer.create(<AppStateContext.Provider value={{} as AppState}>{el}</AppStateContext.Provider>); });
  return r;
};
const text = (n: TestRenderer.ReactTestInstance): string => n.children.map((c) => (typeof c === "string" ? c : text(c))).join("").trim();
const button = (r: TestRenderer.ReactTestRenderer, name: string) => r.root.findAllByType("button").find((b) => text(b) === name)!;
const detail = (actions: TodayActions, c: AssistantTaskCard = card) =>
  render(<TodayPage hasProject cards={demo.cards} zones={zones} loaded tab="tasks" onTab={noop} zone={ALL_ZONES} onZone={noop} hidden={new Set()} onToggle={noop} today="2026-12-15" selected={{ card: c, signals: [] }} actions={actions} />);

describe("card detail: edit (TK12)", () => {
  it("ticks a step with its checkbox and sets the date from the due tag", () => {
    const edit = vi.fn();
    const r = detail({ ...base(), edit });
    const box = r.root.findAllByType("input").find((i) => i.props.type === "checkbox" && i.props["aria-label"] === card.steps[0]!.text)!;
    act(() => box.props.onChange({ target: { checked: true } }));
    expect(edit).toHaveBeenCalledWith(card, { step: { id: card.steps[0]!.id, done: true } });
    const tag = r.root.findAllByType("button").find((b) => b.props.title === "Due date")!;
    act(() => tag.props.onClick());
    act(() => r.root.findAllByType("input").find((i) => i.props.type === "date")!.props.onChange({ target: { value: "2026-12-30" } }));
    act(() => r.root.findAllByType("form")[0]!.props.onSubmit({ preventDefault: noop }));
    expect(edit).toHaveBeenLastCalledWith(card, { due: "2026-12-30" });
  });

  it("edits the title, and shows 2 / 3 on the row once steps are ticked", () => {
    const edit = vi.fn();
    const r = detail({ ...base(), edit });
    act(() => r.root.findAllByType("button").find((b) => b.props.title === "Edit title")!.props.onClick());
    const input = r.root.findAllByType("input").find((i) => i.props["aria-label"] === "Title")!;
    act(() => input.props.onChange({ target: { value: "New title" } }));
    act(() => r.root.findAllByType("form")[0]!.props.onSubmit({ preventDefault: noop }));
    expect(edit).toHaveBeenCalledWith(card, { title: "New title" });
    const ticked = { ...card, steps: card.steps.map((s, i) => ({ ...s, done: i < 2 })) };
    expect(stepProgress(card)).toBeUndefined();
    const row = render(<TaskCard card={ticked} today="2026-12-15" actions={base()} />);
    expect(text(row.root)).toContain(`2 / ${card.steps.length}`);
  });
});

describe("card detail: the row's actions and my note (TK14)", () => {
  it("has every action of the row, and adds a note", () => {
    const actions = { ...base(), snooze: vi.fn(), assign: vi.fn(), pin: vi.fn(), move: vi.fn(), note: vi.fn() };
    const r = detail(actions);
    for (const name of ["Snooze", "Assign", "Pin", "Move down", "Dismiss", "Accept", "Start task"]) expect(button(r, name), name).toBeDefined();
    act(() => button(r, "Pin").props.onClick());
    expect(actions.pin).toHaveBeenCalledWith(card, true);
    act(() => r.root.findAllByType("input").find((i) => i.props["aria-label"] === "Note")!.props.onChange({ target: { value: "Call Minh" } }));
    act(() => r.root.findAll((n) => n.type === "form" && String(n.props.className).includes("today-note"))[0]!.props.onSubmit({ preventDefault: noop }));
    expect(actions.note).toHaveBeenCalledWith(card, "Call Minh");
    expect(button(detail(actions, { ...card, state: "accepted" }), "Mark done")).toBeDefined();
  });
});

describe("pin and move (TK13)", () => {
  const tasks = demo.cards.filter((c) => c.kind === "task" && c.state !== "done" && c.state !== "dismissed");
  const group = tasks.filter((c) => c.zone?.value === card.zone!.value);

  it("swaps two cards of a group and numbers only what is needed; reset drops the numbers", () => {
    const [a, b] = group as [AssistantTaskCard, AssistantTaskCard];
    const changes = moveChanges(tasks, tasks, b.id, -1);
    const order = new Map(changes.map((c) => [c.id, c.manualOrder as number]));
    expect(order.get(b.id)).toBeLessThan(order.get(a.id)!);
    expect(moveChanges(tasks, tasks, a.id, -1)).toEqual([]);
    expect(resetChanges([{ ...a, manualOrder: 1 }, b])).toEqual([{ id: a.id, manualOrder: null }]);
  });

  it("picking a zone calls assistant.correct and the card moves group; a pinned card comes first with the pin icon", async () => {
    let cards = demo.cards.map((c) => ({ ...c }));
    const call = vi.fn(async (method: string, p: { id?: string; zoneId?: string | null }) => {
      if (method === "assistant.cards") return { cards, unsorted: 0, zones };
      if (method === "assistant.card") return { card: cards.find((c) => c.id === p.id), signals: [] };
      if (method === "assistant.zones.get") return { zones: { tree: [], disciplines: [], packages: [], milestones: [] }, status: "ok" };
      if (method === "assistant.correct") {
        cards = cards.map((c) => (c.id === p.id ? { ...c, zone: { value: p.zoneId!, confidence: 1, by: "user", reason: "set by you" } } : c));
        return { card: cards.find((c) => c.id === p.id), resorted: 0 };
      }
      return method.startsWith("assistant.") ? null : [];
    });
    const client = { call, onAssistant: () => noop, onState: () => noop, onPolicy: () => noop, onFeatures: () => noop, connectionState: "open" } as unknown as CoreClient;
    focusTodayCard(card.id);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => { r = TestRenderer.create(<CoreContext.Provider value={client}><AppStateContext.Provider value={{ projectId: "p1" } as AppState}><TodayView /></AppStateContext.Provider></CoreContext.Provider>); });
    const select = r.root.findAllByType("select").find((s) => s.props["aria-label"] === "Zone")!;
    expect(select.props.value).toBe(card.zone!.value);
    await act(async () => { select.props.onChange({ target: { value: "po-l3" } }); });
    expect(call).toHaveBeenCalledWith("assistant.correct", { id: card.id, zoneId: "po-l3" });
    await act(async () => { button(r, "Back to Today").props.onClick(); });
    const sectionOf = (title: string) => r.root.findAllByType("section").find((s) => s.findAllByType("button").some((b) => text(b) === title))!.props["aria-label"];
    expect(sectionOf(card.title)).toBe("Podium / L3 Amenity");

    const pinned = render(<TaskCard card={{ ...card, pinned: true }} today="2026-12-15" actions={{ ...base(), pin: noop }} />);
    expect(pinned.root.findAll((n) => n.type === "i" && String(n.props.className).includes("codicon-pinned")).length).toBeGreaterThan(0);
  });
});
