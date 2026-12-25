/** TK20 the guide's buttons open the right screens; TK18 opening a card switches the project; TK16 "Open task" on the board. */
import type { Issue } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import { todayDemo } from "../demo/today";
import { CoreContext } from "../core/useCore";
import type { CoreClient } from "../core/client";
import { IssuesBoardView, NO_FILTERS, taskByIssue } from "./IssuesBoard";
import { TodayView } from "./TodayView";

const demo = todayDemo(new Date(2026, 11, 15, 10, 0, 0));
const hash = { hash: "" };
afterEach(() => vi.unstubAllGlobals());

async function today(projectId: string) {
  vi.stubGlobal("location", hash);
  const app = { projectId, projects: [{ id: "p1", name: "One" }], project: undefined, setView: vi.fn(), setProjectId: vi.fn() };
  const results: Record<string, unknown> = {
    "assistant.cards": { cards: demo.cards.filter((c) => c.kind === "update").map((c) => ({ ...c, projectId: "p1" })), unsorted: 0 },
    "assistant.outlook.get": { settings: { enabled: false, folders: [], senderDomains: [], calendar: false }, signedIn: false, missingScopes: [] },
    "assistant.taskSources.get": { mcp: [], acc: [], accSignedIn: false, register: null },
    "projectFile.get": {},
  };
  if (!projectId) results["assistant.cards"] = { cards: [{ ...demo.cards[0]!, projectId: "p1" }], unsorted: 0 };
  const client = { call: async (m: string) => results[m], onAssistant: () => () => {}, onState: () => () => {}, onEvent: () => () => {} } as unknown as CoreClient;
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => { r = TestRenderer.create(<CoreContext.Provider value={client}><AppStateContext.Provider value={app as unknown as AppState}><TodayView /></AppStateContext.Provider></CoreContext.Provider>); });
  return { r, app };
}
const step = (r: TestRenderer.ReactTestRenderer, id: string) => r.root.findByProps({ "data-step": id }).findByType("button");

describe("Today: first run (TK20)", () => {
  it("a project with no zones shows the steps and each button opens its screen", async () => {
    const { r, app } = await today("p1");
    for (const [id, view, at] of [["zones", "models", "zones"], ["microsoft", "connections", "microsoft"], ["lists", "connections", "microsoft"]] as const) {
      hash.hash = "";
      await act(async () => step(r, id).props.onClick());
      expect([app.setView.mock.lastCall?.[0], hash.hash]).toEqual([view, at]);
    }
    expect(step(r, "add")).toBeTruthy();
  });
});

describe("Today with no project (TK18)", () => {
  it("opening a card switches to its project", async () => {
    const { r, app } = await today("");
    await act(async () => r.root.findByProps({ className: "today-card-title" }).props.onClick());
    expect(app.setProjectId).toHaveBeenCalledWith("p1");
  });
});

describe("the issue board (TK16)", () => {
  it("shows Open task on the row of an issue that has a task", () => {
    const tasks = taskByIssue(demo.cards);
    expect(tasks).toEqual({ iss_demo_214: "card_demo_clash" });
    const issue = { id: "iss_demo_214", projectId: "p1", title: "Clash", description: "", status: "open", priority: "high", elements: [], labels: [], source: { kind: "manual" }, createdBy: "x", createdAt: "2026-12-01T00:00:00.000Z" } as Issue;
    const html = renderToStaticMarkup(<IssuesBoardView issues={[issue]} filters={NO_FILTERS} today="2026-12-15" onFilters={() => {}} onOpen={() => {}} onStatus={() => {}} tasks={tasks} onOpenTask={() => {}} />);
    expect(html).toContain("Open task");
  });
});
