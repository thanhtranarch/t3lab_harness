import type { Issue } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import {
  boardColumns, filterIssues, filterOptions, formOf, formPatch, formProblem, IssueFormCard, IssuesBoardView, isOverdue, localDay, NO_FILTERS, NO_OWNER, selectInRevit, updateIssue,
  type IssuesBoardViewProps,
} from "./IssuesBoard";

const issue = (id: string, p: Partial<Issue> = {}): Issue => ({
  id, projectId: "p1", title: `Issue ${id}`, description: "", status: "open", priority: "normal", labels: [], elements: [], source: { kind: "manual" },
  createdAt: `2026-12-0${id.length}T08:00:00.000Z`, createdBy: "You", ...p,
});
const issues: Issue[] = [
  issue("a", { discipline: "arc", assignee: "Lan", dueDate: "2026-12-01", elements: [{ elementId: 11 }, { elementId: 12 }] }),
  issue("b", { status: "in_progress", discipline: "mep", assignee: "Minh", source: { kind: "agent", conversationId: "c1" } }),
  issue("c", { status: "resolved", discipline: "arc", dueDate: "2026-11-01" }),
  issue("d", { status: "closed", source: { kind: "clash", clashSetId: "s1", clashId: "T/C1", test: "T" }, elements: [{ elementId: 7 }, { guid: "2O2Fr$t4X7Zf8NOew3FLOH" }] }),
  issue("e", { discipline: "arc", dueDate: "2026-12-20", priority: "critical" }),
];
const TODAY = "2026-12-07";
const noop = () => {};
const view = (p: Partial<IssuesBoardViewProps> = {}) => renderToStaticMarkup(<IssuesBoardView issues={issues} filters={NO_FILTERS} today={TODAY} onFilters={noop} onOpen={noop} onStatus={noop} {...p} />);
/** The HTML of one column. */
const column = (html: string, status: string) => html.split(`data-status="${status}"`)[1]!.split("</section>")[0]!;

describe("Issues board", () => {
  it("puts each issue in the column of its status; soonest due day first", () => {
    const cols = boardColumns(issues, NO_FILTERS);
    expect(Object.fromEntries(Object.entries(cols).map(([s, xs]) => [s, xs.map((i) => i.id)]))).toEqual({ open: ["a", "e"], in_progress: ["b"], resolved: ["c"], closed: ["d"] });
    const html = view();
    expect(column(html, "open")).toContain('data-issue="a"');
    expect(column(html, "open")).toContain('data-issue="e"');
    expect(column(html, "in_progress")).toContain('data-issue="b"');
    expect(column(html, "resolved")).toContain('data-issue="c"');
    expect(column(html, "closed")).toContain('data-issue="d"');
    expect(column(html, "closed")).not.toContain('data-issue="a"');
    // Column heads with counts, in the order work moves.
    expect([...html.matchAll(/<h2 class="ib-col-head"><span class="t3-label">([^<]+)<\/span> <span class="t3-data t3-faint">(\d+)</g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(["Open 2", "In progress 1", "Resolved 1", "Closed 1"]);
  });

  it("a card shows title, discipline badge, owner, due date (red when past), element count and a status select", () => {
    const a = column(view(), "open").split('data-issue="e"')[0]!;
    expect(a).toContain(">Issue a</button>");
    expect(a).toContain('<span class="t3-tag ib-disc">arc</span>');
    expect(a).toContain('<span class="ib-owner">Lan</span>');
    expect(a).toContain('class="t3-data ib-due ib-late" title="Past its due date">Due 2026-12-01');
    expect(a).toContain("2 elements");
    expect(a).toContain('aria-label="Status of Issue a"');
    expect(column(view(), "open").split('data-issue="e"')[1]).toContain('class="t3-data ib-due">Due 2026-12-20');
    // Resolved work is not late any more; no owner says so.
    expect(isOverdue(issues[2]!, TODAY)).toBe(false);
    expect(column(view(), "resolved")).toContain("No owner");
    expect(localDay(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("filters by discipline, owner and source", () => {
    expect(filterIssues(issues, { ...NO_FILTERS, discipline: "arc" }).map((i) => i.id)).toEqual(["a", "c", "e"]);
    expect(filterIssues(issues, { ...NO_FILTERS, owner: "Minh" }).map((i) => i.id)).toEqual(["b"]);
    expect(filterIssues(issues, { ...NO_FILTERS, owner: NO_OWNER }).map((i) => i.id)).toEqual(["c", "d", "e"]);
    expect(filterIssues(issues, { ...NO_FILTERS, source: "clash" }).map((i) => i.id)).toEqual(["d"]);
    expect(filterIssues(issues, { discipline: "arc", owner: NO_OWNER, source: "manual" }).map((i) => i.id)).toEqual(["c", "e"]);
    expect(filterOptions(issues)).toEqual({ disciplines: ["arc", "mep"], owners: ["Lan", "Minh"], sources: ["agent", "clash", "manual"], unowned: true });
    const html = view({ filters: { ...NO_FILTERS, discipline: "mep" } });
    expect(html).not.toContain('data-issue="a"');
    expect(column(html, "in_progress")).toContain('data-issue="b"');
    expect(html).toContain("1 of 5");
    expect(html).toContain('<option value="mep" selected="">MEP</option>');
    expect(view({ filters: { ...NO_FILTERS, discipline: "str" } })).toContain("No issue matches the filters.");
  });

  it("a status change calls issues.update with only the status", async () => {
    const calls: [string, unknown][] = [];
    const core = { call: async (m: string, p: unknown) => (calls.push([m, p]), { ...issues[0]!, status: "in_progress" }) } as unknown as CoreClient;
    const next = await updateIssue(core, "p1", "a", { status: "in_progress" });
    expect(calls).toEqual([["issues.update", { projectId: "p1", id: "a", patch: { status: "in_progress" } }]]);
    expect(next.status).toBe("in_progress");
  });

  it("the side form sends only what changed and checks discipline and due date", () => {
    const a = issues[0]!;
    expect(formPatch(a, formOf(a))).toBeUndefined();
    expect(formPatch(a, { ...formOf(a), assignee: " ", discipline: " MEP ", dueDate: "2026-12-24", priority: "high" })).toEqual({ assignee: null, discipline: "mep", dueDate: "2026-12-24", priority: "high" });
    expect(formPatch(a, { ...formOf(a), title: "  Door too narrow ", dueDate: "" })).toEqual({ title: "Door too narrow", dueDate: null });
    expect(formProblem({ ...formOf(a), title: " " })).toBe("issues.needTitle");
    expect(formProblem({ ...formOf(a), discipline: "Arch team" })).toBe("issues.badDiscipline");
    expect(formProblem({ ...formOf(a), dueDate: "2026-02-30" })).toBe("issues.badDue");
    expect(formProblem(formOf(a))).toBeUndefined();
    const html = renderToStaticMarkup(<IssueFormCard issue={a} onSave={noop} onSelect={noop} onClose={noop} />);
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain("Select 2 in Revit");
    expect(html).toContain("Made by You");
    // Nothing changed yet: Save is off.
    expect(html).toMatch(/<button class="t3-btn t3-btn--sm t3-btn--primary" disabled="">Save changes<\/button>/);
    expect(renderToStaticMarkup(<IssueFormCard issue={issues[2]!} onSave={noop} onSelect={noop} onClose={noop} />)).toContain('title="This issue has no Revit ElementId"');
  });

  it("Select in Revit: a clash issue uses the Clashes call, another sends its ElementIds", async () => {
    const calls: [string, unknown][] = [];
    const core = {
      call: async (m: string, p: unknown) => {
        calls.push([m, p]);
        return m === "clash.showInRevit" ? { selected: 1, missing: [], noIds: 1 } : { text: "{}", isError: false, durationMs: 1, conversationId: "c" };
      },
    } as unknown as CoreClient;
    expect(await selectInRevit(core, "p1", issues[3]!)).toEqual({ text: expect.stringContaining("1 element"), error: false });
    expect(await selectInRevit(core, "p1", issues[0]!)).toEqual({ text: expect.stringContaining("2 elements"), error: false });
    expect(calls).toEqual([
      ["clash.showInRevit", { projectId: "p1", setId: "s1", clashId: "T/C1", side: "both" }],
      ["tools.call", { toolId: "revit__set_selection", args: { element_ids: [11, 12], zoom: true }, projectId: "p1", client: "issues" }],
    ]);
  });

  it("says when the list loads and when the project has no issues", () => {
    expect(view({ issues: undefined })).toContain("Reading the issues");
    expect(view({ issues: [] })).toContain("No issues in this project yet.");
  });
});
