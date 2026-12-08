import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { questionKey, type CheckDef, type ScheduleInput, type ScheduleWho } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { ChecksStore, projectFiles } from "../src/checks/checks.js";
import { openDatabase } from "../src/db/database.js";
import { HostClient } from "../src/hosts/client.js";
import { runChecksStep, scheduledChecks, type ChecksStepDeps } from "../src/schedules/checksStep.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { DRY_RUN_TOOLS, fakeAddin, fakeModel, freePorts, type FakeAddin, type FakeModel } from "./fakeHostAddin.js";

/** The checks step of a scheduled run (roadmap/j-scheduled-checks.md J05): no model, results in the schedule store. */

const who: ScheduleWho = { kind: "user", id: "user", label: "You" };
const TOKEN = "b".repeat(64);
const NAMING: CheckDef = { id: "sheet-names", name: "Sheet numbers", enabled: true, kind: "revit_naming", target: "sheets", field: "number", pattern: "^A-\\d{3}$", scope: "changed" };

let open: FakeAddin[] = [];
afterEach(async () => {
  await Promise.all(open.map((a) => a.close()));
  open = [];
});

const sheets = (numbers: string[]) => Object.fromEntries(numbers.map((n, i) => [3001 + i, { category: "OST_Sheets", name: `Sheet ${i + 1}`, params: { "Sheet Number": n } }]));

async function setup(o: { checks?: CheckDef[]; model?: FakeModel; target?: ScheduleInput["target"]; schedule?: Partial<ScheduleInput>; revit?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "t3-cs-"));
  const db = openDatabase(":memory:");
  const clock = { t: new Date("2026-03-02T02:00:00.000Z").getTime() };
  const store = new ScheduleStore(db, () => new Date(clock.t));
  db.prepare("INSERT INTO project (id, name, created_at) VALUES ('p1', 'P1', 'x')").run();
  const checks = new ChecksStore(null);
  checks.set("p1", o.checks ?? [NAMING]);
  const schedule = store.save(
    {
      projectId: "p1",
      title: "Nightly",
      enabled: true,
      when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
      target: o.target ?? { kind: "model", host: "revit", document: "A.rvt" },
      checks: "all",
      limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 },
      catchUp: "once",
      ...o.schedule,
    },
    who,
  );
  store.setConversation(schedule.id, "c1");
  let addin: FakeAddin | undefined;
  let revit: ChecksStepDeps["revit"];
  if (o.revit !== false) {
    const ports = await freePorts(1);
    addin = await fakeAddin(ports.min, { tools: DRY_RUN_TOOLS, model: o.model ?? fakeModel(), version: "1.2.0", token: TOKEN });
    open.push(addin);
    writeFileSync(join(dir, "auth_token"), TOKEN);
    const client = new HostClient("revit", { ports, tokenFile: join(dir, "auth_token") });
    revit = (name, args) => client.callTool(name, args, { agent: "T3Lab Harness (schedule)" });
  }
  const deps: ChecksStepDeps = { store, checks, projectRoot: () => dir, ...(revit ? { revit } : {}) };
  const run = async () => {
    const r = store.createRun({ scheduleId: schedule.id, dueAt: new Date(clock.t).toISOString(), state: "running" });
    const out = await runChecksStep(deps, { schedule: store.get(schedule.id)!, scheduleRunId: r.id });
    clock.t += 86_400_000;
    return { ...out, run: store.getRun(r.id)! };
  };
  const calls = () => (addin?.calls ?? []).filter((c) => c.method === "tools/call").map((c) => ({ name: c.params!.name as string, args: c.params!.arguments as Record<string, unknown> }));
  const toolCalls = () => calls().map((c) => c.name);
  return { dir, store, schedule, run, clock, toolCalls, calls };
}

describe("checks step of a scheduled run", () => {
  it("naming rule fails on 3 sheets → one question with the 3 ids; same failure → seen 2; fixed → withdrawn", async () => {
    const model = fakeModel(sheets(["A-101", "X1", "A-102", "bad", "A 103"]));
    const s = await setup({ model });

    const first = await s.run();
    expect(first.counts).toEqual({ passed: 0, failed: 1, errors: 0 });
    expect(first.run.checks).toEqual({ passed: 0, failed: 1, errors: 0 });
    expect(first.filed).toHaveLength(1);
    const q = s.store.getQuestion(first.filed[0]!)!;
    expect(q.objects).toEqual({ host: "revit", document: "A.rvt", ids: [3002, 3004, 3005] });
    expect(q.seen).toBe(1);
    expect(q.source).toMatchObject({ scheduleId: s.schedule.id, scheduleRunId: first.run.id, conversationId: "c1", checkId: "sheet-names" });
    expect(q.text.split("\n")[0]).toBe("Sheet numbers: 3 of 5 fail in A.rvt.");
    expect(q.text).toContain('- Sheet 2 [3002]: Sheet number "X1" does not match ^A-\\d{3}$');
    expect(q.choices.map((c) => c.id)).toEqual(["fix", "mute", "ok"]);
    expect(q.choices[0]!.followUp).toMatch(/Fix the "Sheet numbers" failures in A.rvt.*stage the changes for my review/);
    expect(q.choices[1]!.mute).toEqual({ days: 7 });
    expect(q.choices[2]!.followUp).toBeUndefined();
    expect(first.run.questions).toEqual([q.id]);
    expect(q.key).toBe(questionKey({ scheduleId: s.schedule.id, checkId: "sheet-names", host: "revit", document: "A.rvt" }));
    // Only reads, pinned to the schedule's document.
    expect(new Set(s.toolCalls())).toEqual(new Set(["query_elements"]));
    expect(s.calls()[0]!.args).toMatchObject({ categories: ["OST_Sheets"], fields: ["Sheet Number"], revit_document: "A.rvt" });

    const second = await s.run();
    expect(second.filed).toEqual([]);
    expect(second.seen).toEqual([q.id]);
    expect(s.store.getQuestion(q.id)!.seen).toBe(2);
    expect(s.store.listQuestions({ state: "open" })).toHaveLength(1);

    // One sheet fixed: the same question, now with 2 ids.
    model.elements.get(3002)!.params["Sheet Number"] = "A-104";
    const third = await s.run();
    expect(third.seen).toEqual([q.id]);
    expect(s.store.getQuestion(q.id)).toMatchObject({ seen: 3, objects: { ids: [3004, 3005] } });

    for (const id of [3004, 3005]) model.elements.get(id)!.params["Sheet Number"] = `A-${id - 2800}`;
    const fixed = await s.run();
    expect(fixed.counts).toEqual({ passed: 1, failed: 0, errors: 0 });
    expect(fixed.withdrawn).toEqual([q.id]);
    expect(s.store.getQuestion(q.id)!.state).toBe("withdrawn");
    expect(s.store.listQuestions({ state: "open" })).toHaveLength(0);
  });

  it("the question cap counts new questions; a muted key files nothing", async () => {
    const model = fakeModel({ ...sheets(["X1"]), 1001: { category: "Walls", name: "W", params: { Mark: null } } });
    const params: CheckDef = { id: "marks", name: "Marks filled", enabled: true, kind: "revit_parameters", categories: ["Walls"], parameters: ["Mark"], scope: "changed" };
    const s = await setup({ model, checks: [NAMING, params], schedule: { limits: { maxTokens: 1000, maxMinutes: 5, maxQuestionsPerRun: 1 } } });

    const first = await s.run();
    expect(first.counts.failed).toBe(2);
    expect(first.filed).toHaveLength(1);
    expect(first.capped).toEqual(["marks"]);
    const q = s.store.getQuestion(first.filed[0]!)!;
    expect(q.source.checkId).toBe("sheet-names");

    // Muted: the naming check files nothing, so the cap leaves room for the other one.
    s.store.answer(q.id, "mute", who);
    const second = await s.run();
    expect(second.muted).toEqual(["sheet-names"]);
    expect(second.filed).toHaveLength(1);
    expect(s.store.getQuestion(second.filed[0]!)!.source.checkId).toBe("marks");
    expect(s.store.getQuestion(second.filed[0]!)!.objects?.ids).toEqual([1001]);
  });

  it("Revit not available: Revit checks are skipped, nothing is filed or withdrawn", async () => {
    const s = await setup({ revit: false });
    const r = await s.run();
    expect(r.results).toEqual([expect.objectContaining({ checkId: "sheet-names", status: "skipped", message: "Revit is not available here." })]);
    expect(r.counts).toEqual({ passed: 0, failed: 0, errors: 0 });
    expect(r.filed).toEqual([]);
  });

  it("an add-in error is an error, not a pass: the open question stays open", async () => {
    const model = fakeModel(sheets(["X1"]));
    const s = await setup({ model });
    const first = await s.run();
    const id = first.filed[0]!;
    await Promise.all(open.map((a) => a.close()));
    open = [];
    const second = await s.run();
    expect(second.counts).toEqual({ passed: 0, failed: 0, errors: 1 });
    expect(second.withdrawn).toEqual([]);
    expect(s.store.getQuestion(id)!.state).toBe("open");
  });

  it("warning growth is skipped on a schedule (no before / after)", async () => {
    const s = await setup({ checks: [{ id: "w", name: "Warnings", enabled: true, kind: "revit_warnings", maxNew: 0 }] });
    const r = await s.run();
    expect(r.results).toEqual([expect.objectContaining({ checkId: "w", status: "skipped" })]);
    expect(s.toolCalls()).toEqual([]);
  });

  it("folder target: file checks over the whole project folder, Revit checks not run; fixed file → withdrawn", async () => {
    const files: CheckDef[] = [
      { id: "json", name: "JSON files parse", enabled: true, kind: "json_parse", glob: "**/*.json" },
      { id: "md", name: "Markdown links work", enabled: true, kind: "markdown_links", glob: "**/*.md" },
      { id: "yaml", name: "YAML files parse", enabled: false, kind: "yaml_parse", glob: "**/*.yml" },
      NAMING,
    ];
    const s = await setup({ checks: files, target: { kind: "folder" }, revit: false });
    mkdirSync(join(s.dir, "data", "deep"), { recursive: true });
    mkdirSync(join(s.dir, "node_modules", "x"), { recursive: true });
    mkdirSync(join(s.dir, ".git"), { recursive: true });
    writeFileSync(join(s.dir, "data", "deep", "bad.json"), "{ nope");
    writeFileSync(join(s.dir, "data", "ok.json"), "{}");
    writeFileSync(join(s.dir, "node_modules", "x", "bad.json"), "{");
    writeFileSync(join(s.dir, ".git", "bad.json"), "{");
    writeFileSync(join(s.dir, "bad.yml"), "a: [");
    writeFileSync(join(s.dir, "readme.md"), "[ok](data/ok.json)");

    const first = await s.run();
    expect(first.results.map((r) => [r.checkId, r.status])).toEqual([
      ["json", "failed"],
      ["md", "passed"],
    ]);
    const q = s.store.getQuestion(first.filed[0]!)!;
    expect(q.text.split("\n")[0]).toBe("JSON files parse: 1 of 2 fail in the project folder.");
    expect(q.text).toContain("- data/deep/bad.json:");
    expect(q.objects).toBeUndefined();
    expect(q.key).toBe(questionKey({ scheduleId: s.schedule.id, checkId: "json", host: "folder" }));

    writeFileSync(join(s.dir, "data", "deep", "bad.json"), "[]");
    const second = await s.run();
    expect(second.withdrawn).toEqual([q.id]);
  });

  it("only the enabled checks the schedule lists run, with scope document; 'none' runs nothing", () => {
    const store = new ChecksStore(null);
    const json: CheckDef = { id: "json", name: "JSON", enabled: true, kind: "json_parse", glob: "**/*.json" };
    const off: CheckDef = { id: "off", name: "Off", enabled: false, kind: "json_parse", glob: "**/*.json" };
    store.set("p1", [NAMING, json, off]);
    const base = { projectId: "p1" } as Parameters<typeof scheduledChecks>[0];
    expect(scheduledChecks({ ...base, checks: ["json", "off"] }, store).map((c) => c.id)).toEqual(["json"]);
    expect(scheduledChecks({ ...base, checks: "none" }, store)).toEqual([]);
    expect(scheduledChecks({ ...base, checks: "all" }, store)).toEqual([{ ...NAMING, scope: "document" }, json]);
  });

  it("projectFiles skips hidden folders and node_modules and keeps '/' separators", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-pf-"));
    mkdirSync(join(dir, "a", "b"), { recursive: true });
    mkdirSync(join(dir, ".t3lab"), { recursive: true });
    writeFileSync(join(dir, "a", "b", "x.json"), "{}");
    writeFileSync(join(dir, "a", "y.txt"), "");
    writeFileSync(join(dir, ".t3lab", "z.json"), "{}");
    expect(await projectFiles(dir, ["**/*.json"])).toEqual({ paths: ["a/b/x.json"], truncated: false });
  });
});
