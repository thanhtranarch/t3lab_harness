// Issues as tasks: the task fields (assignee, discipline, due date), IssueStore.update / remove,
// the issues.update and issues.remove RPCs, and the fields in the CSV and BCF exports.
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, ISSUE_CSV_COLUMNS, ISSUE_EXPORT_IDS_MAX, IssuePatchSchema, RequestSchemas, isIssueDueDate, issuesCsv, projectIssueRows,
  type Issue, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { IssueStore } from "../src/issues/store.js";
import { ReportService } from "../src/reports/reports.js";
import { readZip, writeZip } from "../src/reports/zip.js";
import { ToolHost } from "../src/tools/host.js";

const FIX = fileURLToPath(new URL("./fixtures/clash/", import.meta.url));

type Draft = Omit<Issue, "id" | "createdAt" | "projectId">;
const draft = (title: string, more: Partial<Draft> = {}): Draft => ({
  title, description: "Hard clash 120 mm", status: "open", priority: "normal", labels: ["Clash"],
  elements: [{ guid: "2GQr2XAwz2MuCrN8ARBKq7", elementId: 5, file: "MEP.rvt" }], source: { kind: "manual" }, createdBy: "You", ...more,
});

describe("due dates and the patch schema", () => {
  it("accepts real days only", () => {
    expect(isIssueDueDate("2026-12-31")).toBe(true);
    expect(isIssueDueDate("2028-02-29")).toBe(true);
    for (const bad of ["2026-02-30", "2026-13-01", "2026-1-1", "31/12/2026", "2026-12-31T00:00:00Z", ""]) expect(isIssueDueDate(bad), bad).toBe(false);
  });

  it("refuses unknown fields, a long assignee and a bad discipline id", () => {
    expect(IssuePatchSchema.safeParse({ projectId: "x" }).success).toBe(false);
    expect(IssuePatchSchema.safeParse({ assignee: "a".repeat(121) }).success).toBe(false);
    expect(IssuePatchSchema.safeParse({ assignee: "a".repeat(120) }).success).toBe(true);
    expect(IssuePatchSchema.safeParse({ discipline: "MEP" }).success).toBe(false);
    expect(IssuePatchSchema.safeParse({ discipline: "mep" }).success).toBe(true);
    expect(IssuePatchSchema.safeParse({ status: "done" }).success).toBe(false);
    expect(IssuePatchSchema.safeParse({ title: "  " }).success).toBe(false);
    expect(IssuePatchSchema.safeParse({ dueDate: null, assignee: null, discipline: "" }).success).toBe(true);
  });
});

describe("IssueStore.update and remove", () => {
  it("changes only the given fields and stamps updatedAt", () => {
    const s = new IssueStore(null);
    const [a, b] = s.add("p1", [draft("Duct vs beam"), draft("Pipe vs wall")]);
    const u = s.update("p1", a!.id, { status: "in_progress", assignee: "  Lê Văn A ", discipline: "mep", dueDate: "2026-12-31" })!;
    expect(u).toEqual({ ...a, status: "in_progress", assignee: "Lê Văn A", discipline: "mep", dueDate: "2026-12-31", updatedAt: expect.any(String) });
    expect(Date.parse(u.updatedAt!)).not.toBeNaN();
    // Another field later: the earlier ones stay.
    const u2 = s.update("p1", a!.id, { priority: "high", labels: ["Clash", "MEP", "Clash"] })!;
    expect(u2).toMatchObject({ status: "in_progress", assignee: "Lê Văn A", discipline: "mep", dueDate: "2026-12-31", priority: "high", labels: ["Clash", "MEP"] });
    // The other issue is untouched.
    expect(s.list("p1").find((i) => i.id === b!.id)).toEqual(b);
    // null and "" clear the optional fields.
    const u3 = s.update("p1", a!.id, { assignee: null, dueDate: "", discipline: null, title: "Duct vs beam (L2)", description: "" })!;
    expect(u3).not.toHaveProperty("assignee");
    expect(u3).not.toHaveProperty("dueDate");
    expect(u3).not.toHaveProperty("discipline");
    expect(u3).toMatchObject({ title: "Duct vs beam (L2)", description: "" });
  });

  it("refuses a bad date and leaves the issue as it was; unknown ids give undefined / false", () => {
    const s = new IssueStore(null);
    const [a] = s.add("p1", [draft("Duct vs beam")]);
    expect(() => s.update("p1", a!.id, { dueDate: "2026-02-30" })).toThrow(/YYYY-MM-DD/);
    expect(s.list("p1")).toEqual([a]);
    expect(s.update("p1", "iss_NOPE", { status: "closed" })).toBeUndefined();
    expect(s.update("p2", a!.id, { status: "closed" })).toBeUndefined();
    expect(s.remove("p1", "iss_NOPE")).toBe(false);
    expect(s.remove("p1", a!.id)).toBe(true);
    expect(s.list("p1")).toEqual([]);
  });

  it("loads an issue file written before the task fields, and keeps changes on disk", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "t3-iss-")), "issues");
    mkdirSync(dir);
    const old = {
      id: "iss_01OLD", projectId: "p1", title: "Duct vs beam", description: "", status: "open", priority: "normal", labels: [],
      elements: [{ elementId: 5 }], source: { kind: "clash", clashSetId: "s1", clashId: "c1", test: "MEP vs STR" }, createdAt: "2026-11-20T10:00:00.000Z", createdBy: "You",
    };
    writeFileSync(join(dir, "p1.json"), JSON.stringify({ version: 1, issues: [old] }));
    const s = new IssueStore(dir);
    expect(s.list("p1")).toEqual([old]);
    expect(projectIssueRows(s.list("p1"))[0]).not.toHaveProperty("assignee");
    s.update("p1", "iss_01OLD", { assignee: "B", dueDate: "2027-01-15" });
    expect(new IssueStore(dir).list("p1")).toEqual([{ ...old, assignee: "B", dueDate: "2027-01-15", updatedAt: expect.any(String) }]);
    expect(new IssueStore(dir).remove("p1", "iss_01OLD")).toBe(true);
    expect(new IssueStore(dir).list("p1")).toEqual([]);
  });
});

describe("the task fields in the exports", () => {
  it("CSV: Assignee, Discipline and Due are the last three columns", () => {
    expect(ISSUE_CSV_COLUMNS.slice(-4)).toEqual(["Description", "Assignee", "Discipline", "Due"]);
    const s = new IssueStore(null);
    const [a] = s.add("p1", [draft("Duct vs beam"), draft("No owner")]);
    s.update("p1", a!.id, { assignee: "Lê Văn A", discipline: "mep", dueDate: "2026-12-31" });
    const r = new ReportService({ dir: null, issues: s }).build({ kind: "issues", id: "p1" });
    const lines = issuesCsv(r).replace(/^﻿/, "").trimEnd().split("\r\n");
    expect(lines[0]!.endsWith(",Description,Assignee,Discipline,Due")).toBe(true);
    expect(lines[1]!.endsWith(",Lê Văn A,mep,2026-12-31")).toBe(true);
    expect(lines[2]!.endsWith(",,,")).toBe(true);
    expect(lines[1]!.split(",")).toHaveLength(ISSUE_CSV_COLUMNS.length);
  });

  it("BCF: DueDate and AssignedTo when set, in the 2.1 order; nothing when not set", () => {
    const s = new IssueStore(null);
    const [a] = s.add("p1", [draft("Duct vs beam"), draft("No owner")]);
    s.update("p1", a!.id, { assignee: "a@x.vn & <B>", dueDate: "2026-12-31" });
    const reports = new ReportService({ dir: null, issues: s });
    const zip = readZip(Buffer.from(reports.export({ kind: "issues", id: "p1" }, "bcf").base64, "base64"));
    const markups = [...zip.entries()].filter(([k]) => k.endsWith("markup.bcf")).map(([, v]) => v.toString("utf8"));
    const withTask = markups.find((m) => m.includes("<Title>Duct vs beam</Title>"))!;
    const without = markups.find((m) => m.includes("<Title>No owner</Title>"))!;
    expect(withTask).toContain("<DueDate>2026-12-31T00:00:00Z</DueDate>");
    expect(withTask).toContain("<AssignedTo>a@x.vn &amp; &lt;B&gt;</AssignedTo>");
    const order = ["<CreationAuthor>", "<DueDate>", "<AssignedTo>", "<Description>"].map((t) => withTask.indexOf(t));
    expect(order.every((x) => x > 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(without).not.toMatch(/<DueDate>|<AssignedTo>/);
  });
});

describe("issues.update and issues.remove RPCs", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  it("are for the desktop only: never for a device or the CLI token", () => {
    for (const m of ["issues.update", "issues.remove", "issues.importBcf"] as const) {
      expect(RequestSchemas[m]).toBeDefined();
      expect(DEVICE_NEVER_METHODS).toContain(m);
      for (const s of ["read", "approve", "send"] as const) expect(DEVICE_SCOPE_METHODS[s]).not.toContain(m);
      expect(CLI_METHODS.has(m)).toBe(false);
    }
  });

  it("updates, refuses a bad date or an unknown issue, and removes", async () => {
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", tools: new ToolHost(), apsTools: true });
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("open", r));
    let id = 0;
    const call = async <T,>(method: string, params: unknown = {}): Promise<T> => {
      const my = ++id;
      ws.send(JSON.stringify({ id: my, method, params }));
      for (let i = 0; i < 300; i++) {
        const m = inbox.find((x) => "id" in x && x.id === my);
        if (m) return "result" in m ? (m.result as T) : Promise.reject(new Error((m as { error: { message: string } }).error.message));
        await new Promise((r) => setTimeout(r, 5));
      }
      throw new Error("timeout");
    };
    const root = mkdtempSync(join(tmpdir(), "t3-issrpc-"));
    copyFileSync(join(FIX, "navisworks-report.xml"), join(root, "clashes.xml"));
    const project = await call<{ id: string }>("project.create", { name: "H", rootFolder: root });
    const set = await call<{ id: string }>("clash.import", { projectId: project.id, path: "clashes.xml" });
    const made = await call<{ created: Issue[] }>("clash.makeIssues", { projectId: project.id, setId: set.id, clashIds: ["ARC vs STR/Clash1", "MEP vs STR/Clash1"] });
    const [a, b] = made.created;

    const u = await call<Issue>("issues.update", { projectId: project.id, id: a!.id, patch: { status: "resolved", assignee: "Lê Văn A", discipline: "mep", dueDate: "2026-12-31" } });
    expect(u).toMatchObject({ id: a!.id, status: "resolved", assignee: "Lê Văn A", discipline: "mep", dueDate: "2026-12-31", title: a!.title, priority: a!.priority });
    await expect(call("issues.update", { projectId: project.id, id: a!.id, patch: { dueDate: "2026-02-30" } })).rejects.toThrow(/dueDate/);
    await expect(call("issues.update", { projectId: project.id, id: a!.id, patch: { owner: "x" } })).rejects.toThrow();
    await expect(call("issues.update", { projectId: project.id, id: "iss_NOPE", patch: { status: "closed" } })).rejects.toThrow(/Issue not found/);
    const list = await call<Issue[]>("issues.list", { projectId: project.id });
    expect(list.find((i) => i.id === a!.id)).toMatchObject({ status: "resolved", dueDate: "2026-12-31" });
    expect(list.find((i) => i.id === b!.id)).toEqual(b);

    expect(await call("issues.remove", { projectId: project.id, id: b!.id })).toEqual({ ok: true });
    await expect(call("issues.remove", { projectId: project.id, id: b!.id })).rejects.toThrow(/Issue not found/);
    expect((await call<Issue[]>("issues.list", { projectId: project.id })).map((i) => i.id)).toEqual([a!.id]);

    // BCF import over the RPC: made once, updated (not copied) the second time, a bad file is a clear error.
    const g = "33333333-3333-4333-8333-333333333333";
    const bcf = writeZip([{ name: `${g}/markup.bcf`, data: `<Markup><Topic Guid="${g}" TopicStatus="Open"><Title>From BCF</Title></Topic></Markup>` }]).toString("base64");
    expect(await call("issues.importBcf", { projectId: project.id, base64: bcf })).toMatchObject({ created: 1, updated: 0, topics: 1 });
    expect(await call("issues.importBcf", { projectId: project.id, base64: bcf })).toMatchObject({ created: 0, unchanged: 1 });
    expect((await call<Issue[]>("issues.list", { projectId: project.id })).filter((i) => i.title === "From BCF")).toHaveLength(1);
    await expect(call("issues.importBcf", { projectId: project.id, base64: Buffer.from("nope").toString("base64") })).rejects.toThrow(/zip/i);
    ws.close();
  });
});

describe("export of only some issues (report source issues + ids)", () => {
  afterEach(() => vi.useRealTimers());

  it("limits every format to the named issues of this project; no ids is the whole project, as before", () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T08:00:00Z") });
    const s = new IssueStore(null);
    const [a, b, c] = s.add("p1", [draft("Duct vs beam"), draft("Pipe vs wall"), draft("Tray vs slab")]);
    const [other] = s.add("p2", [draft("Another project's issue")]);
    const reports = new ReportService({ dir: null, issues: s });
    const some = { kind: "issues-some" as const, id: "p1", ids: [c!.id, a!.id, other!.id, "iss_gone"] };
    expect(reports.build(some).issues.map((i) => i.title)).toEqual(["Duct vs beam", "Tray vs slab"]);
    for (const format of ["csv", "pdf", "xlsx", "bcf"] as const) {
      expect(reports.export(some, format).issues).toBe(2);
      const whole = reports.export({ kind: "issues", id: "p1" }, format);
      expect(whole.issues).toBe(3);
      expect(reports.export({ kind: "issues-some", id: "p1", ids: [a!.id, b!.id, c!.id] }, format).base64).toBe(whole.base64);
    }
    const csv = Buffer.from(reports.export(some, "csv").base64, "base64").toString("utf8");
    expect(csv).toContain("Tray vs slab");
    expect(csv).not.toContain("Pipe vs wall");
    expect(csv).not.toContain("Another project");
    // A subset keeps each topic's GUID, so an import still finds the same issue.
    const topics = (ids?: string[]) => [...readZip(Buffer.from(reports.export(ids ? { kind: "issues-some", id: "p1", ids } : { kind: "issues", id: "p1" }, "bcf").base64, "base64")).keys()].filter((k) => k.endsWith("markup.bcf"));
    expect(topics([b!.id])).toHaveLength(1);
    expect(topics()).toEqual(expect.arrayContaining(topics([b!.id])));
  });

  it("the request takes 1 to 2000 ids", () => {
    const parse = (ids?: string[]) => RequestSchemas["report.export"].safeParse({ source: ids ? { kind: "issues-some", id: "p1", ids } : { kind: "issues", id: "p1" }, format: "csv" });
    expect(parse().success).toBe(true);
    expect(parse(["a"]).data!.source).toEqual({ kind: "issues-some", id: "p1", ids: ["a"] });
    expect(parse([]).success).toBe(false);
    expect(parse(Array.from({ length: ISSUE_EXPORT_IDS_MAX }, (_, i) => `i${i}`)).success).toBe(true);
    expect(parse(Array.from({ length: ISSUE_EXPORT_IDS_MAX + 1 }, (_, i) => `i${i}`)).success).toBe(false);
  });
});
