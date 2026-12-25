import type { AssistantCard, AssistantTaskCard } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_ZONES, canDo, dueState, filterCards, groupByDue, groupByProject, groupByZone, matchesQuery, matchesQuick, myNames, tabCounts, UNSORTED, zoneIndex, zoneRows } from "../core/today";
import type { KnownIds } from "../core/todayStart";
import { answer } from "../demo/socket";
import { DEMO_PROJECT, todayDemo, withTodayDemo } from "../demo/today";
import { setLanguagePref } from "../i18n";
import { TodayPage, type TodayPageProps } from "./TodayView";

const NOW = new Date(2026, 11, 15, 10, 0, 0);
const TODAY = "2026-12-15";
const demo = todayDemo(NOW);
const zones = withTodayDemo({ calls: {}, events: {} }, NOW).calls["assistant.cards"]![0]!.result as { zones: NonNullable<TodayPageProps["zones"]> };
const known: KnownIds = { skills: [{ id: "built-in:qa-schedule", slug: "qa-schedule", name: "QA a schedule" }], recipes: [], checks: [{ id: "warnings", name: "No new Revit warnings" }] };
const noop = () => {};
const actions = { open: noop, start: noop, act: noop, read: noop, back: noop, check: noop, openSkills: noop, openChecks: noop };

const page = (over: Partial<TodayPageProps> = {}) => renderToStaticMarkup(
  <TodayPage
    hasProject cards={demo.cards} zones={zones.zones} loaded tab="tasks" onTab={noop} zone={ALL_ZONES} onZone={noop}
    hidden={new Set()} onToggle={noop} today={TODAY} known={known} actions={actions} {...over}
  />,
);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const card = (id: string) => demo.cards.find((c) => c.id === id)!;

describe("Today: the model (BA08)", () => {
  const byId = zoneIndex(zones.zones, demo.cards);

  it("splits the cards into Tasks, Updates and Closed", () => {
    expect(tabCounts(demo.cards)).toEqual({ tasks: 5, updates: 2, closed: 2 });
  });

  it("groups by zone in the Core's order (the group of the first card first), the cards with no zone last", () => {
    const tasks = filterCards(demo.cards, { tab: "tasks", zone: ALL_ZONES, hidden: new Set() }, byId);
    expect(groupByZone(tasks, byId, "Unsorted").map((g) => [g.label, g.cards.length])).toEqual([["Tower A / L12", 2], ["Tower A / L10", 1], ["Podium / L3 Amenity", 1], ["Unsorted", 1]]);
  });

  it("filters by a zone and the zones inside it, by Unsorted, and hides discipline groups", () => {
    const f = (zone: string, hidden: string[] = []) => filterCards(demo.cards, { tab: "tasks", zone, hidden: new Set(hidden) }, byId).map((c) => c.id);
    expect(f("tower-a")).toEqual(["card_demo_clash", "card_demo_riser", "card_demo_ceiling"]);
    expect(f("ta-l12")).toEqual(["card_demo_clash", "card_demo_ceiling"]);
    expect(f(UNSORTED)).toEqual(["card_demo_doors"]);
    expect(f(ALL_ZONES, ["mep", "none"])).toEqual(["card_demo_riser", "card_demo_ceiling"]);
  });

  it("counts open cards per zone, the zones inside it included", () => {
    const open = filterCards(demo.cards, { tab: "tasks", zone: ALL_ZONES, hidden: new Set() }, byId);
    expect(zoneRows(byId, open).map((r) => [r.id, r.count])).toEqual([["tower-a", 3], ["ta-l12", 2], ["ta-l10", 1], ["podium", 1], ["po-l3", 1], ["basement", 0], ["b1", 0]]);
  });

  it("says how near a due date is, and which buttons a state allows", () => {
    expect([dueState("2026-12-14", TODAY), dueState(TODAY, TODAY), dueState("2026-12-21", TODAY), dueState("2026-12-22", TODAY)]).toEqual(["overdue", "today", "week", "later"]);
    const t = (state: AssistantTaskCard["state"]) => ({ ...(card("card_demo_clash") as AssistantTaskCard), state });
    expect(canDo(t("proposed"), "accept")).toBe(true);
    expect(canDo(t("in_progress"), "start")).toBe(false);
    expect(canDo(t("done"), "dismiss")).toBe(false);
    expect(canDo(t("dismissed"), "reopen")).toBe(true);
  });
});

describe("Today: the view (BA08)", () => {
  afterAll(() => setLanguagePref("en", { remember: false }));

  it("renders the side list (zones with counts, disciplines) and the cards grouped by zone, with Start task and Dismiss", () => {
    const html = page();
    expect(html.startsWith('<div class="vs main-span" data-view="today" data-variant="side"')).toBe(true);
    const tx = text(html);
    for (const s of ["All zones", "Tower A", "L3 Amenity", "Unsorted", "Discipline", "MEP-FP", "STR", "No discipline"]) expect(tx).toContain(s);
    expect(html.match(/<h2 class="today-group-head">/g)).toHaveLength(4);
    expect(html.match(/class="today-card"/g)).toHaveLength(5);
    // Every open task has Start task; the first reason of "Why here" is on the card.
    expect(html.match(/<i class="codicon codicon-play"[^>]*><\/i> Start task/g)).toHaveLength(5);
    expect(tx).toContain("Why: Due Thursday (coordination meeting)");
    expect(tx).toContain("Overdue, due");
    expect(html).toContain('data-due="overdue"');
    // The tab row: Tasks, Updates, Closed with their counts.
    expect(tx).toMatch(/Tasks 5 Updates 2 Closed 2/);
    // No middle dot or arrow used as a separator (DESIGN.md).
    expect(tx).not.toMatch(/ · | → /);
  });

  it("shows updates with Mark read, closed cards with Reopen and the dismiss reason", () => {
    expect(text(page({ tab: "updates" }))).toContain("Mark read");
    const closed = text(page({ tab: "closed" }));
    expect(closed).toContain("Reopen");
    expect(closed).toContain("Dismissed: Duplicate");
    expect(closed).not.toContain("Start task");
  });

  it("says what is missing when there is nothing to show", () => {
    expect(text(page({ hasProject: false, cards: [] }))).toContain("Pick a project to see its tasks.");
    expect(text(page({ cards: [] }))).toContain("No open tasks here.");
    expect(text(page({ error: "Core stopped" }))).toContain("Could not read the cards: Core stopped");
  });

  it("the detail: why here, steps with allow-listed links (an unknown id is plain text), timeline, and the buttons of the state", () => {
    const html = page({ selected: { card: card("card_demo_clash"), signals: demo.signals.get("card_demo_clash")! } });
    const tx = text(html);
    expect(html).toMatch(/<h1 class="vs-title t3-display"[^>]*>Resolve clash: sprinkler main vs transfer beam on L12<\/h1>/);
    for (const s of ["Why here", "Blocks the high-priority issue", "Suggested steps", "Decisions and updates", "6 new clashes on L12", "Back to Today"]) expect(tx).toContain(s);
    // Known check: its name, a tag and a way to open it; unknown skill: only plain text, no tag, no button.
    expect(tx).toContain("Rule check No new Revit warnings");
    expect(html).toContain('title="Open the project&#x27;s checks"');
    expect(html).toMatch(/<span class="today-step-link t3-faint" data-known="false">revizto-clash-plan is not in this project<\/span>/);
    expect(html).not.toMatch(/<span class="t3-tag">Skill<\/span> <span>revizto/);
    // One primary button in the view: Start task.
    expect(html.match(/t3-btn--primary/g)).toHaveLength(1);
    expect(tx).toContain("Dismiss");
    expect(tx).toContain("Accept");
    expect(tx).toContain("Sorted by rule");
  });

  it("renders in Vietnamese with the glossary's words (model, not mô hình)", async () => {
    await setLanguagePref("vi", { remember: false });
    const list = text(page());
    for (const s of ["Hôm nay", "Mọi khu vực", "Chưa phân loại", "Bộ môn", "Bắt đầu việc", "Công việc", "Cập nhật", "Đã đóng"]) expect(list).toContain(s);
    const detail = text(page({ selected: { card: card("card_demo_clash"), signals: [] } }));
    for (const s of ["Vì sao ở đây", "Các bước gợi ý", "Quyết định và cập nhật", "Về Hôm nay", "Kiểm tra quy tắc"]) expect(detail).toContain(s);
    expect(`${list} ${detail}`).not.toMatch(/mô hình/i);
    await setLanguagePref("en", { remember: false });
  });
});

describe("Today in the demo", () => {
  const fx = withTodayDemo({ calls: {}, events: {} }, NOW);

  it("answers assistant.cards and assistant.card for the sample project; a state change gets the demo's refusal", () => {
    const cards = answer(fx, "assistant.cards", { projectId: DEMO_PROJECT, closed: true })?.result as { cards: AssistantCard[]; zones: unknown[] };
    expect(cards.cards.length).toBe(9);
    expect(cards.zones.length).toBeGreaterThan(3);
    expect(answer(fx, "assistant.card", { id: "card_demo_clash" })?.result).toMatchObject({ card: { id: "card_demo_clash" } });
    expect(answer(fx, "assistant.setState", { id: "card_demo_clash", action: "accept" })).toBeUndefined();
  });

  beforeAll(() => setLanguagePref("en", { remember: false }));
});

describe("Today: filters and search (TK19)", () => {
  const base = card("card_demo_clash") as AssistantTaskCard;
  const make = (o: Partial<AssistantTaskCard>): AssistantTaskCard => {
    const { due: _due, assignee: _assignee, ...rest } = base;
    return { ...rest, ...o };
  };
  const due = (date: string) => ({ due: { date, from: "mail" } });
  const by = (name: string, ack: "sent" | "accepted" = "accepted") => ({ assignee: { name, at: "2026-12-01T00:00:00.000Z", ack } });
  const me = myNames({ user: "lan", account: { username: "Lan.Tran@contoso.com" } });

  it("Mine: assigned to one of my names", () => {
    expect(matchesQuick(make(by("Lan")), "mine", TODAY, me)).toBe(true);
    expect(matchesQuick(make(by("lan.tran")), "mine", TODAY, me)).toBe(true);
    expect(matchesQuick(make(by("Minh")), "mine", TODAY, me)).toBe(false);
    expect(matchesQuick(make({}), "mine", TODAY, me)).toBe(false);
  });

  it("Overdue", () => {
    expect(matchesQuick(make(due("2026-12-14")), "overdue", TODAY)).toBe(true);
    expect(matchesQuick(make(due(TODAY)), "overdue", TODAY)).toBe(false);
  });

  it("Due this week: today and the next six days", () => {
    expect(["2026-12-14", TODAY, "2026-12-21", "2026-12-22"].map((d) => matchesQuick(make(due(d)), "week", TODAY))).toEqual([false, true, true, false]);
  });

  it("Waiting on: given to someone else and not accepted or late", () => {
    expect(matchesQuick(make(by("Minh", "sent")), "waiting", TODAY, me)).toBe(true);
    expect(matchesQuick(make({ ...by("Minh"), ...due("2026-12-01") }), "waiting", TODAY, me)).toBe(true);
    expect(matchesQuick(make(by("Minh")), "waiting", TODAY, me)).toBe(false);
    expect(matchesQuick(make(by("Lan", "sent")), "waiting", TODAY, me)).toBe(false);
  });

  it("Unassigned", () => {
    expect(matchesQuick(make({}), "unassigned", TODAY)).toBe(true);
    expect(matchesQuick(make(by("Minh")), "unassigned", TODAY)).toBe(false);
  });

  it("searches the title and ids, however the id is written, without accents", () => {
    const c = make({ title: "Đổi cửa theo RFI-031" });
    for (const q of ["rfi 31", "RFI031", "doi cua", ""]) expect(matchesQuery(c, q)).toBe(true);
    expect(matchesQuery(c, "RFI-032")).toBe(false);
  });

  it("groups by due date and by project", () => {
    const labels = { overdue: "Overdue", today: "Today", week: "Week", later: "Later", none: "No date" };
    expect(groupByDue([make({}), make(due("2026-12-14"))], TODAY, labels).map((g) => g.label)).toEqual(["Overdue", "No date"]);
    expect(groupByProject([make({ projectId: null }), make({ projectId: "b" }), make({ projectId: "a" })], new Map([["a", "Alpha"]]), "No project").map((g) => g.label)).toEqual(["b", "Alpha", "No project"]);
  });

  it("a card closed at its source says so on the Closed tab, a card the person closed does not (TK15)", () => {
    const at = "2026-12-15T02:00:00.000Z";
    const closed = (id: string, by?: "source") => make({ id, title: id, state: "done", history: [{ at, action: "done", from: "accepted", to: "done", ...(by ? { by } : {}) }] });
    const note = "Closed because its source says it is done. Reopen undoes this.";
    expect(text(page({ cards: [closed("card_by_source", "source")], tab: "closed" }))).toContain(note);
    expect(text(page({ cards: [closed("card_by_me")], tab: "closed" }))).not.toContain(note);
  });

  it("shows the search box and chips, and only the matching cards", () => {
    const html = page({ taskView: { query: "sprinkler", by: "zone" }, onTaskView: noop });
    for (const s of ["Mine", "Overdue", "Due this week", "Waiting on", "Unassigned"]) expect(text(html)).toContain(s);
    expect(html.match(/class="today-card"/g)).toHaveLength(1);
    expect(text(page({ taskView: { query: "zzz", by: "zone" }, onTaskView: noop }))).toContain("No tasks match.");
  });
});

describe("Today: every project (TK18) and the first-run guide (TK20)", () => {
  it("lists the tasks grouped by project, without tabs or zones", () => {
    const html = page({ all: new Map([[DEMO_PROJECT, "Riverside"]]), hasProject: false });
    expect(text(html)).toContain("Riverside");
    expect(html).not.toContain("Pick a project");
    expect(text(html)).not.toContain("All zones");
    expect(html.match(/class="today-card"/g)).toHaveLength(5);
  });

  it("shows a button per step", () => {
    const html = page({ guide: ["zones", "microsoft", "lists", "add"], onGuide: noop, lead: "Tasks from: Folder." });
    for (const s of ["Propose zones", "Connect Microsoft 365", "Pick", "Add the first task", "Tasks from: Folder."]) expect(text(html)).toContain(s);
    expect(html.match(/data-step=/g)).toHaveLength(4);
  });
});
