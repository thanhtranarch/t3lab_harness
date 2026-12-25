/** FT08: a part of Today that is switched off is not there; one quiet line says so. */
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../core/client";
import { ALL_ZONES } from "../core/today";
import { CoreContext } from "../core/useCore";
import { todayDemo } from "../demo/today";
import { TodayTeamWeek } from "./TodayTeam";
import { TodayPage, type TodayPageProps } from "./TodayView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const demo = todayDemo(new Date(2026, 11, 15, 10, 0, 0));
const noop = () => {};
const actions = { open: noop, start: noop, act: noop, read: noop, back: noop, check: noop, openSkills: noop, openChecks: noop };
const brief = { date: "2026-12-15", counts: { needsYou: 2, dueToday: 1, overdue: 1, decisions: 0, followUps: 0, snoozed: 0 }, top: [] };
const page = (over: Partial<TodayPageProps> = {}) => renderToStaticMarkup(
  <TodayPage
    hasProject cards={demo.cards} loaded tab="tasks" onTab={noop} zone={ALL_ZONES} onZone={noop} hidden={new Set()} onToggle={noop} today="2026-12-15" actions={actions}
    brief={brief} onAdd={async () => {}} calendar={[{ date: "2026-12-15", items: [{ kind: "meeting", title: "BIM coordination", cardIds: [] }] }]} {...over}
  />,
);

describe("Today with parts off", () => {
  it("shows every part by default", () => {
    const html = page();
    for (const s of ["today-brief", "today-add", "today-cal", "Updates"]) expect(html).toContain(s);
    expect(html).not.toContain("Off: ");
  });

  it("leaves one line that names the parts, and no Updates tab", () => {
    const html = page({ off: new Set(["brief", "calendar", "quickAdd", "updates"]), tab: "updates" });
    for (const s of ["today-brief", "today-add", "today-cal"]) expect(html).not.toContain(s);
    expect(html).toContain("Off: Updates tab, Morning brief, Quick add, Calendar strip");
    expect(html.match(/Off: /g)).toHaveLength(1);
    // The Updates tab is gone, so the tasks show.
    expect(html).not.toContain("today-tab-count\">2</span></button><button");
    expect(html.match(/today-tab-count/g)).toHaveLength(2);
  });

  it("a project file that turns the assistant off (FT11): one card, no list; a part off there says so without a link", () => {
    const html = page({ projectOff: true });
    expect(html).toContain("The assistant is off for this project.");
    expect(html).toContain("Project settings");
    for (const s of ["today-brief", "today-add", "today-group"]) expect(html).not.toContain(s);
    const part = page({ off: new Set(["calendar"]), offHere: new Set(["calendar"]) });
    expect(part).toContain("Off for this project: Calendar strip");
    expect(part).not.toContain("Off: Calendar");
  });

  it("with Team off there is no Team block and nothing asks for it", async () => {
    const call = vi.fn(async () => new Promise(() => {}));
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <CoreContext.Provider value={{ call } as unknown as CoreClient}><TodayTeamWeek projectId="p" onOpen={noop} teamOn={false} /></CoreContext.Provider>,
      );
    });
    expect(r.root.findAllByProps({ className: "today-team-box t3-card" })).toHaveLength(1);
    expect(call.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["assistant.week"]);
    act(() => r.unmount());
  });
});
