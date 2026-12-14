import { describe, expect, it } from "vitest";
import type { IssueReport, IssueRow } from "./issueReport.js";
import type { RunSummary } from "./runSummary.js";
import { ADAPTIVE_CARD_CONTENT_TYPE, TEAMS_CARD_MAX_BYTES, approvalDeepLink, approvalWaitingCard, scheduleDeepLink, scheduleRunCard, cardText, issueReportCard, runSummaryCard, teamsMessageBytes, teamsMessageText, type AdaptiveElement, type TeamsMessage } from "./teamsCard.js";

const row = (n: number, patch: Partial<IssueRow> = {}): IssueRow => ({
  key: `i${n}`, title: `Duct clashes with beam ${n}`, description: "x", status: n % 3 ? "Open" : "Closed", type: "Issue", elementId: 1000 + n,
  ...(n % 2 ? { discipline: "mep", assignee: "Lan", dueDate: "2026-12-20" } : {}), ...patch,
});
const report = (issues: IssueRow[], title = "Project issues"): IssueReport => ({
  id: "r1", title, source: { kind: "issues", id: "p1" }, createdAt: "2026-12-07T08:00:00Z", author: "T3Lab Harness", issues,
});
const rowsOf = (m: TeamsMessage) => m.attachments[0]!.content.body.filter((e) => e.type === "Container");
/** Every string anywhere in the message. */
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

describe("issueReportCard", () => {
  it("wraps an Adaptive Card in the Workflows webhook message envelope", () => {
    const m = issueReportCard(report([row(1)]));
    expect(m.type).toBe("message");
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0]).toMatchObject({ contentType: ADAPTIVE_CARD_CONTENT_TYPE, contentUrl: null, content: { type: "AdaptiveCard", version: "1.4" } });
  });

  it("30 issues give 10 rows and \"and 20 more\"", () => {
    const m = issueReportCard(report(Array.from({ length: 30 }, (_, i) => row(i + 1))), { title: "Coordination", projectName: "Tower A" });
    expect(rowsOf(m)).toHaveLength(10);
    const text = teamsMessageText(m);
    expect(text).toContain("and 20 more");
    expect(text).toContain("Coordination");
    expect(text).toContain("Tower A, 30 issues, 2026-12-07");
    expect(text).toContain("Owner: Lan");
    expect(text).toContain("Due: 2026-12-20");
  });

  it("counts by status and by discipline", () => {
    const m = issueReportCard(report([row(1), row(2), row(3)]), { disciplineLabel: (id) => id.toUpperCase() });
    const facts = m.attachments[0]!.content.body.filter((e): e is Extract<AdaptiveElement, { type: "FactSet" }> => e.type === "FactSet");
    expect(facts[0]!.facts).toEqual([{ title: "Open", value: "2" }, { title: "Closed", value: "1" }]);
    expect(facts[1]!.facts).toEqual([{ title: "MEP", value: "2" }, { title: "(none)", value: "1" }]);
  });

  it("stays under 24 KB with 500 issues by dropping rows", () => {
    const long = "Ống gió va chạm dầm tại trục C-4, tầng 3 — kiểm tra lại cao độ ".repeat(10);
    const m = issueReportCard(report(Array.from({ length: 500 }, (_, i) => row(i + 1, { title: long, more: Array.from({ length: 60 }, (_, k) => ({ elementId: 50_000 + k })) }))), { maxRows: 500 });
    expect(teamsMessageBytes(m)).toBeLessThanOrEqual(TEAMS_CARD_MAX_BYTES);
    expect(rowsOf(m).length).toBeGreaterThan(0);
    expect(rowsOf(m).length).toBeLessThan(500);
    expect(teamsMessageText(m)).toMatch(/and \d+ more/);
  });

  it("lists at most 20 element ids per row", () => {
    const m = issueReportCard(report([row(1, { more: Array.from({ length: 30 }, (_, k) => ({ elementId: 2000 + k })) })]));
    const meta = teamsMessageText(m).split("\n").find((l) => l.includes("Elements:"))!;
    expect(meta.split("Elements: ")[1]!.split(" +")[0]!.split(", ")).toHaveLength(20);
    expect(meta).toContain("+11");
  });

  it("keeps Vietnamese text and has Vietnamese labels", () => {
    const m = issueReportCard(report([row(1, { title: "Ống gió va chạm dầm", assignee: "Nguyễn Văn Ánh" })], "Vấn đề dự án"), { lang: "vi" });
    const text = teamsMessageText(m);
    expect(text).toContain("Vấn đề dự án");
    expect(text).toContain("1. Ống gió va chạm dầm");
    expect(text).toContain("Người phụ trách: Nguyễn Văn Ánh");
    expect(text).toContain("Theo trạng thái");
  });

  it("no value looks like a path with a drive letter or a UNC path", () => {
    const m = issueReportCard(report([
      row(1, { title: "Missing link C:\\Projects\\Tower\\Links\\MEP.rvt", where: "D:/BIM/Tower.rvt" }),
      row(2, { title: "Bad file \\\\server\\bim\\shared\\A.dwg and /home/lan/models/B.ifc", assignee: "E:\\x\\y" }),
    ]));
    for (const s of strings(m)) {
      expect(s).not.toMatch(/(?<![A-Za-z])[A-Za-z]:[\\/]/);
      expect(s).not.toMatch(/\\\\/);
      expect(s).not.toContain("/home/lan");
    }
    const text = teamsMessageText(m);
    expect(text).toContain("Missing link MEP.rvt");
    expect(text).toContain("Bad file A.dwg and B.ifc");
  });

  it("an empty report says so", () => {
    expect(teamsMessageText(issueReportCard(report([])))).toContain("No issues.");
  });
});

describe("cardText", () => {
  it("keeps web addresses and relative paths, cuts long text", () => {
    expect(cardText("see https://example.com/a/b and notes/a.txt")).toBe("see https://example.com/a/b and notes/a.txt");
    expect(cardText("x".repeat(400))).toHaveLength(300);
  });
});

describe("runSummaryCard", () => {
  const summary = {
    runId: "r1", conversationId: "c1", actor: { kind: "model", id: "mock:m", label: "Assistant" }, status: "failed", endMessage: "Could not open C:\\Work\\A.rvt",
    startedAt: "2026-12-07T08:00:00.000Z", wallMs: 95_000, turns: { count: 2, tokensIn: 1, tokensOut: 1, timeMs: 1 },
    tools: { calls: 7, failed: 1, denied: 0, stopped: 0, timeMs: 1, byTool: [] }, approvals: { asked: 2, allowed: 1, denied: 1, open: 0, waitMs: 0 },
    sources: [], checks: [{ kind: "revit_warnings", before: 12, after: 9 }], timeline: [], delegations: [], questions: { asked: 0, answered: 0, waitMs: 0 },
    orchestrations: [], fallbacks: [], switches: [], autoApproved: [],
  } as unknown as RunSummary;

  it("shows agent, status, time, tools, approvals and warnings", () => {
    const m = runSummaryCard(summary, { chatTitle: "Check level 3" });
    const text = teamsMessageText(m);
    expect(text).toContain("Run summary: Check level 3");
    expect(text).toContain("Agent: Assistant");
    expect(text).toContain("Status: Failed");
    expect(text).toContain("Time: 1 min 35 s");
    expect(text).toContain("Tool calls: 7 (1 failed)");
    expect(text).toContain("Approvals: 2 asked, 1 allowed, 1 denied");
    expect(text).toContain("Revit warnings: 12 → 9");
    expect(text).toContain("Could not open A.rvt");
    expect(m.attachments[0]!.contentType).toBe(ADAPTIVE_CARD_CONTENT_TYPE);
  });

  it("speaks Vietnamese", () => {
    expect(teamsMessageText(runSummaryCard(summary, { chatTitle: "Kiểm tra tầng 3", lang: "vi" }))).toContain("Tóm tắt lượt chạy: Kiểm tra tầng 3");
  });
});

describe("cards sent without a click (TM03, TM04)", () => {
  it("approval waiting: two links, no approve or deny button, no arguments", () => {
    const link = approvalDeepLink("conv 1", "req/9");
    expect(link).toBe("t3lab://approvals?conversation=conv%201&request=req%2F9");
    const m = approvalWaitingCard({ toolName: "delete_elements", server: "t3lab-revit-mcp", risk: "destructive", chatTitle: "Level 3", projectName: "Tower A", deepLink: link, pairUrl: "https://pc.tail1234.ts.net/" });
    const card = m.attachments[0]!.content;
    expect(card.actions).toEqual([
      { type: "Action.OpenUrl", title: "Open in Harness", url: link },
      { type: "Action.OpenUrl", title: "Open on the phone", url: "https://pc.tail1234.ts.net/" },
    ]);
    expect(JSON.stringify(m)).not.toMatch(/Action\.(Submit|Execute)/);
    const text = teamsMessageText(m);
    expect(text).toContain("Approval waiting");
    expect(text).toContain("Tool: t3lab-revit-mcp / delete_elements");
    expect(text).toContain("Risk: destructive");
    expect(teamsMessageBytes(m)).toBeLessThan(TEAMS_CARD_MAX_BYTES);
  });

  it("approval waiting without a phone address has one link, and speaks Vietnamese", () => {
    const m = approvalWaitingCard({ toolName: "set_parameter", deepLink: approvalDeepLink("c", "r"), lang: "vi" });
    expect(m.attachments[0]!.content.actions).toHaveLength(1);
    expect(teamsMessageText(m)).toContain("Có phê duyệt đang chờ");
    expect(m.attachments[0]!.content.actions![0]!.title).toBe("Mở trong Harness");
  });

  it("scheduled run: state, checks, questions and a link; a failed run is marked", () => {
    const ok = scheduleRunCard({ title: "Nightly naming", state: "done", projectName: "Tower A", endedAt: "2026-12-14T02:05:00Z", checks: { passed: 4, failed: 1, errors: 0 }, questions: 2, tokens: 1200, deepLink: scheduleDeepLink("sch_1") });
    const text = teamsMessageText(ok);
    expect(text).toContain("Scheduled check: Nightly naming");
    expect(text).toContain("Status: Finished");
    expect(text).toContain("Checks: 4 passed, 1 failed, 0 errors");
    expect(text).toContain("Questions for you: 2");
    expect(ok.attachments[0]!.content.actions![0]!.url).toBe("t3lab://schedules?schedule=sch_1");
    const bad = scheduleRunCard({ title: "x", state: "failed", questions: 0 });
    expect(JSON.stringify(bad)).toContain("Attention");
    expect(bad.attachments[0]!.content.actions).toBeUndefined();
    expect(teamsMessageText(bad)).toContain("No checks run");
  });
});
