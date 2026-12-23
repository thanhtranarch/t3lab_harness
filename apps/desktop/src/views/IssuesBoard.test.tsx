import type { Issue } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import {
  boardColumns, boardExport, BulkBar, bulkNote, bulkPatch, bulkProblem, NO_BULK, tickedIssues, updateIssues, bytesToBase64, externalLink, filterIssues, filterOptions, formOf, formPatch, formProblem, importBcfFile, IssueFormCard, sourceLabel, IssuesBoardView, isOverdue, localDay, NO_FILTERS, NO_OWNER, selectInRevit, updateIssue,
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
    expect(a).toContain('class="ib-due ib-late" title="Past its due date">Due <span class="t3-data">2026-12-01</span>');
    expect(a).toContain("2 elements");
    expect(a).toContain('aria-label="Status of Issue a"');
    expect(column(view(), "open").split('data-issue="e"')[1]).toContain('class="ib-due">Due <span class="t3-data">2026-12-20</span>');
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

describe("export, suggestions and bulk edit", () => {
  it("exports the whole project without filters, and only what is shown when filters hide something", () => {
    expect(boardExport(issues, NO_FILTERS, "p1")).toEqual({ source: { kind: "issues", id: "p1" } });
    expect(boardExport(issues, { ...NO_FILTERS, discipline: "arc" }, "p1")).toEqual({ source: { kind: "issues-some", id: "p1", ids: ["a", "c", "e"] }, narrowed: 3 });
    // Nothing shown, or more than one export takes: no button that would export something else.
    expect(boardExport(issues, { ...NO_FILTERS, discipline: "str" }, "p1")).toEqual({ narrowed: 0 });
    const many = Array.from({ length: 2002 }, (_, n) => issue(`x${n}`, n ? { discipline: "arc" } : {}));
    expect(boardExport(many, { ...NO_FILTERS, discipline: "arc" }, "p1")).toEqual({ narrowed: 2001 });
    // A filter that hides nothing is the whole project.
    expect(boardExport([issues[0]!], { ...NO_FILTERS, discipline: "arc" }, "p1")).toEqual({ source: { kind: "issues", id: "p1" } });
  });

  it("the form suggests the owners and disciplines already in use", () => {
    const html = renderToStaticMarkup(<IssueFormCard issue={issues[0]!} owners={["Lan", "Minh"]} disciplines={["arc", "mep"]} onSave={noop} onSelect={noop} onClose={noop} />);
    const lists = [...html.matchAll(/<datalist id="([^"]+)">(.*?)<\/datalist>/g)];
    expect(lists.map((m) => [...m[2]!.matchAll(/value="([^"]+)"/g)].map((v) => v[1]))).toEqual([["Lan", "Minh"], ["arc", "mep"]]);
    for (const m of lists) expect(html).toContain(`list="${m[1]}"`);
  });

  it("cards can be ticked; ticks a filter hides are counted apart and not changed", () => {
    const html = view({ ticked: ["a"], onTick: noop });
    expect(html).toContain('<input type="checkbox" aria-label="Tick Issue a" checked=""/>');
    expect(html).toContain('<input type="checkbox" aria-label="Tick Issue b"/>');
    const t = tickedIssues(issues, { ...NO_FILTERS, discipline: "arc" }, ["a", "b", "d", "gone"]);
    expect([t.shown.map((i) => i.id), t.hidden]).toEqual([["a"], 2]);
    const bar = renderToStaticMarkup(<BulkBar count={1} hidden={2} owners={[]} disciplines={[]} onApply={noop} onClear={noop} />);
    expect(bar).toContain("Set for 1");
    expect(bar).toContain("2 ticked issues are hidden by the filters and will not change.");
    // Nothing filled in: the button is off.
    expect(bar).toMatch(/<button type="submit" class="t3-btn t3-btn--sm" disabled="">/);
  });

  it("sends only the filled fields and refuses a bad discipline", () => {
    expect(bulkPatch(NO_BULK)).toBeUndefined();
    expect(bulkPatch({ ...NO_BULK, assignee: "  " })).toBeUndefined();
    expect(bulkPatch({ ...NO_BULK, assignee: " Lan ", status: "closed" })).toEqual({ assignee: "Lan", status: "closed" });
    expect(bulkPatch({ ...NO_BULK, discipline: " MEP ", dueDate: "2026-12-31" })).toEqual({ discipline: "mep", dueDate: "2026-12-31" });
    expect(bulkProblem({ ...NO_BULK, discipline: "Arch team" })).toBe("issues.badDiscipline");
  });

  it("updates every ticked issue, goes on after a failure and names what did not change", async () => {
    const calls: [string, unknown][] = [];
    const core = {
      call: async (m: string, p: { id: string }) => {
        calls.push([m, p]);
        if (p.id === "b") throw new Error("Issue not found");
        return issues.find((i) => i.id === p.id);
      },
    } as unknown as CoreClient;
    const r = await updateIssues(core, "p1", issues.slice(0, 3), { assignee: "Lan" });
    expect(calls).toEqual(["a", "b", "c"].map((id) => ["issues.update", { projectId: "p1", id, patch: { assignee: "Lan" } }]));
    expect(r.done.map((i) => i.id)).toEqual(["a", "c"]);
    expect(bulkNote(r)).toEqual({ text: "Changed 2 of 3. Not changed: Issue b (Issue not found)", error: true });
    expect(bulkNote({ done: r.done, failed: [] })).toEqual({ text: "Changed 2 issues.", error: false });
  });
});

describe("Import BCF", () => {
  const result = { version: "3.0", topics: 4, created: 2, updated: 1, unchanged: 0, skipped: 1, snapshotsIgnored: 3, warnings: ["a: unknown status", "b", "c", "d"] };
  const file = (bytes: number[]) => ({ size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer });

  it("sends the file as base64 and tells what happened", async () => {
    const calls: [string, unknown][] = [];
    const core = { call: async (m: string, p: unknown) => (calls.push([m, p]), result) } as unknown as CoreClient;
    const r = await importBcfFile(core, "p1", file([80, 75, 3, 4, 255]));
    expect(calls).toEqual([["issues.importBcf", { projectId: "p1", base64: "UEsDBP8=" }]]);
    expect(r.error).toBe(false);
    expect(r.text).toBe("BCF 3.0: 2 new, 1 updated, 0 unchanged, 1 skipped. 3 snapshot pictures were not kept. a: unknown status b c");
  });

  it("shows the Core's reason when the file is refused, and refuses a file over the limit without reading it", async () => {
    const core = { call: async () => { throw new Error("This is not a BCF file"); } } as unknown as CoreClient;
    expect(await importBcfFile(core, "p1", file([1]))).toEqual({ text: "The BCF file could not be imported: This is not a BCF file", error: true });
    let read = false;
    const big = { size: 26 * 1024 * 1024, arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } };
    const r = await importBcfFile(core, "p1", big);
    expect(r).toEqual({ text: "This file is larger than 25 MB, the most the import reads.", error: true });
    expect(read).toBe(false);
  });

  it("encodes a large buffer without overflowing the stack, and BCF issues are filtered by their source", () => {
    const big = new Uint8Array(300_000).fill(65);
    expect(atob(bytesToBase64(big))).toHaveLength(300_000);
    const bcf = issue("f", { source: { kind: "bcf", topicGuid: "g" } });
    expect(filterOptions([bcf]).sources).toEqual(["bcf"]);
    expect(sourceLabel("bcf")).toBe("BCF file");
  });

  it("labels Revizto issues and links only an https Revizto url", () => {
    const rz = issue("r", { source: { kind: "revizto", externalId: "4711", url: "https://eu.revizto.com/issue/4711" } });
    expect(filterOptions([rz]).sources).toEqual(["revizto"]);
    expect(sourceLabel("revizto")).toBe("Revizto");
    expect(externalLink(rz)).toBe("https://eu.revizto.com/issue/4711");
    expect(externalLink(issue("j", { source: { kind: "revizto", externalId: "1", url: "javascript:alert(1)" } }))).toBeUndefined();
    expect(externalLink(issue("m", { source: { kind: "manual" } }))).toBeUndefined();
  });
});
