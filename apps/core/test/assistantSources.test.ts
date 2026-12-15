import { rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { questionKey, type ChangeSet, type ChangeSetEventPayload, type QuestionChoice, type ScheduleInput, type ScheduleWho } from "@t3lab/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scanProjectFolder, skipName } from "../src/assistant/folderSource.js";
import { AssistantService } from "../src/assistant/service.js";
import { put, setup, tempFolder } from "./assistantHelpers.js";

const T0 = Date.parse("2026-12-10T08:00:00.000Z");
const who: ScheduleWho = { kind: "user", id: "user", label: "You" };
const choices: QuestionChoice[] = [
  { id: "fix", label: "Open a chat to fix", followUp: "Fix it" },
  { id: "ok", label: "Not a problem" },
];

let dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});
const folder = () => {
  const d = tempFolder();
  dirs.push(d);
  return d;
};

function issueDraft(title: string, over: Record<string, unknown> = {}) {
  return { title, description: "", status: "open" as const, priority: "normal" as const, labels: [], elements: [], source: { kind: "manual" }, createdBy: "You", ...over };
}

describe("assistant: project folder source (BA05)", () => {
  it("the first scan records the folder without signals; a changed sheet PDF then gives one signal, once", async () => {
    const root = folder();
    put(root, "04_MEP/FP/FP-12-101 Sprinkler layout.pdf", "v1", T0);
    put(root, "02_ARC/A-03-201 Kitchen plan.pdf", "v1", T0);
    put(root, "notes.txt", "not a project file", T0);
    const { service, store, project } = setup({ folder: root });

    const first = await service.scan();
    expect(first).toEqual({ projects: 1, signals: 0, cards: 0, baselines: 1 });
    expect(store.filesSeen(project.id).size).toBe(2);

    const abs = put(root, "04_MEP/FP/FP-12-101 Sprinkler layout.pdf", "v2 longer", T0 + 60_000);
    const second = await service.scan();
    expect(second).toMatchObject({ projects: 1, signals: 1, cards: 1, baselines: 0 });
    const [card] = service.cards(project.id).cards;
    const full = service.card(card!.id)!;
    expect(full.signals).toHaveLength(1);
    expect(full.signals[0]).toMatchObject({
      source: "folder",
      kind: "change",
      title: "Sheet PDF changed: FP-12-101 Sprinkler layout.pdf",
      link: abs,
      refs: { filePath: "04_MEP/FP/FP-12-101 Sprinkler layout.pdf" },
      time: new Date(T0 + 60_000).toISOString(),
    });
    // Sorted by the naming rule: L12 and fire protection.
    expect(full.signals[0]!.zoneGuess[0]).toMatchObject({ value: "t-l12" });
    expect(full.signals[0]!.disciplineGuess[0]).toMatchObject({ value: "mep-fp" });
    expect(card).toMatchObject({ kind: "update", read: false, title: "Sheet PDF changed: FP-12-101 Sprinkler layout.pdf" });

    // The same version again: nothing.
    expect(await service.scan()).toMatchObject({ signals: 0, cards: 0 });
    // A new version of the same file: one more signal, on the same card (same file).
    put(root, "04_MEP/FP/FP-12-101 Sprinkler layout.pdf", "v3", T0 + 120_000);
    expect(await service.scan()).toMatchObject({ signals: 1, cards: 1 });
    expect(service.cards(project.id).cards).toHaveLength(1);
    expect(service.card(card!.id)!.card.timeline).toHaveLength(2);
  });

  it("a new file gives a signal; a removed file is forgotten; hidden, lock, backup and Harness files are never read", async () => {
    const root = folder();
    put(root, "a.pdf", "x", T0);
    const { service, store, project } = setup({ folder: root });
    await service.scan();
    put(root, "03_STR/S-B1-101 Foundation plan.pdf", "new", T0 + 1000);
    put(root, "~$Door schedule.xlsx", "lock", T0 + 1000);
    put(root, "Models/HTL_ARC.0001.rvt", "backup", T0 + 1000);
    put(root, ".t3lab/project.json", "{}", T0 + 1000);
    put(root, "_t3lab-copies/a.pdf", "copy", T0 + 1000);
    put(root, ".git/x.pdf", "x", T0 + 1000);
    unlinkSync(join(root, "a.pdf"));
    const r = await service.scan();
    expect(r.signals).toBe(1);
    const sig = service.card(service.cards(project.id).cards[0]!.id)!.signals[0]!;
    expect(sig.title).toBe("Sheet PDF added: S-B1-101 Foundation plan.pdf");
    expect(sig.zoneGuess[0]?.value).toBe("b-b1");
    expect([...store.filesSeen(project.id).keys()]).toEqual(["03_STR/S-B1-101 Foundation plan.pdf"]);
    for (const n of ["~$x.docx", "a.0001.rvt", ".t3lab", "_t3lab-copies", "node_modules", "Revit_temp"]) expect(skipName(n), n).toBe(true);
    expect(skipName("04_MEP")).toBe(false);
  });

  it("caps the signals of one scan and reports the rest next time; a moved project folder starts a new baseline", async () => {
    const root = folder();
    const { service, store, project, chats } = setup({ folder: root });
    await service.scan();
    for (let i = 0; i < 5; i++) put(root, `S-0${i}-100.pdf`, "x", T0 + i * 1000);
    const a = await scanProjectFolder(store, project.id, root, { maxSignals: 3 });
    expect(a.changes.map((c) => c.path)).toEqual(["S-04-100.pdf", "S-03-100.pdf", "S-02-100.pdf"]);
    expect(a.truncated).toBe(true);
    const b = await scanProjectFolder(store, project.id, root, { maxSignals: 3 });
    expect(b.changes.map((c) => c.path)).toEqual(["S-01-100.pdf", "S-00-100.pdf"]);
    expect((await scanProjectFolder(store, project.id, root)).changes).toEqual([]);

    const other = folder();
    put(other, "x.pdf", "x", T0);
    chats.updateProject(project.id, { rootFolder: other });
    const c = await scanProjectFolder(store, project.id, other);
    expect(c).toMatchObject({ baseline: true, changes: [] });
  });
});

describe("assistant: local sources (BA05)", () => {
  it("a new issue gives one signal, once; a change to it adds a line to the same card", async () => {
    const { service, issues, project, clock } = setup();
    await service.scan(); // baseline: nothing yet
    const [issue] = issues.add(project.id, [issueDraft("Sprinkler main vs transfer beam", { location: { level: "L12" }, discipline: "mep-fp", dueDate: "2026-12-18" })]);
    expect(await service.scan()).toMatchObject({ signals: 1, cards: 1 });
    expect(await service.scan()).toMatchObject({ signals: 0, cards: 0 });
    const [card] = service.cards(project.id).cards;
    expect(card).toMatchObject({ kind: "task", state: "proposed", title: "Resolve issue: Sprinkler main vs transfer beam", links: { issueId: issue!.id } });
    expect(card!.kind === "task" && card!.due).toMatchObject({ date: "2026-12-18", from: "issue due date" });
    expect(card!.zone?.value).toBe("t-l12");
    expect(card!.discipline).toMatchObject({ value: "mep-fp", reason: "issue discipline 'mep-fp'" });

    clock.t += 3_600_000;
    issues.update(project.id, issue!.id, { status: "in_progress" });
    expect(await service.scan()).toMatchObject({ signals: 1, cards: 1 });
    const again = service.card(card!.id)!;
    expect(again.signals.map((s) => s.kind)).toEqual(["request", "change"]);
    expect(again.card.timeline).toHaveLength(2);
  });

  it("the first read of a project turns only open items into signals: old history is not replayed", async () => {
    const { service, issues, project } = setup();
    issues.add(project.id, [issueDraft("Open one"), issueDraft("Closed one", { status: "closed" })]);
    const r = await service.scan();
    expect(r.signals).toBe(1);
    expect(service.cards(project.id).cards.map((c) => c.title)).toEqual(["Resolve issue: Open one"]);
  });

  it("scheduled runs with failing checks and their questions become signals; an answer is a decision on the same card", async () => {
    const { service, schedules, project, clock } = setup();
    await service.scan();
    const input: ScheduleInput = {
      projectId: project.id,
      title: "Night naming",
      enabled: true,
      when: { kind: "daily", time: "02:00", days: [1, 2, 3, 4, 5] },
      target: { kind: "model", host: "revit" },
      checks: "all",
      limits: { maxTokens: 1000, maxMinutes: 10, maxQuestionsPerRun: 10 },
      catchUp: "once",
    };
    const s = schedules.save(input, who);
    const run = schedules.createRun({ scheduleId: s.id, dueAt: "2026-12-14T02:00:00.000Z", state: "running" });
    schedules.updateRun(run.id, { state: "done", checks: { passed: 8, failed: 2, errors: 0 }, endedAt: "2026-12-14T02:05:00.000Z" });
    const filed = schedules.fileQuestion({ scheduleId: s.id, scheduleRunId: run.id, conversationId: "c1", key: questionKey({ scheduleId: s.id, text: "Rename 2 sheets on L12?", ids: [501, 502] }), text: "Rename 2 sheets on L12?", choices, objects: { host: "revit", ids: [501, 502] } });
    expect(filed.status).toBe("created");

    const r = await service.scan();
    expect(r.signals).toBe(2);
    const cards = service.cards(project.id).cards;
    expect(cards.map((c) => c.title).sort()).toEqual(["Answer: Rename 2 sheets on L12?", "Fix failing checks: Night naming"]);
    const fix = cards.find((c) => c.title.startsWith("Fix"))!;
    expect(fix.kind === "task" && fix.evidence).toEqual([{ label: "Night naming: 2 failed", failing: true }]);

    clock.t += 60_000;
    const q = filed.status === "created" ? filed.question : undefined;
    schedules.answer(q!.id, "ok", who);
    expect(await service.scan()).toMatchObject({ signals: 1, cards: 1 });
    const answered = service.cards(project.id).cards.find((c) => c.title.startsWith("Answer"))!;
    expect(answered.timeline.map((t) => t.kind)).toEqual(["decision", "question"]);
  });

  it("an applied change set (bus event) gives one signal in the chat's project", () => {
    const { service, bus, chats, project, store } = setup();
    const conv = chats.createConversation("Fix L12 sprinklers", project.id);
    const cs: ChangeSet = {
      id: "cs_1",
      conversationId: conv.id,
      target: "revit",
      state: "applied",
      document: { title: "HTL_MEP" },
      items: [
        { id: "i1", kind: "revit", mode: "staged", status: "applied", excluded: false, from: { kind: "agent", id: "a" }, elementId: 101, category: "Pipes", elementName: null, parameter: "Offset", before: "1", after: "2", updatedAt: "x" } as unknown as ChangeSet["items"][number],
      ],
      createdAt: "2026-12-14T08:00:00.000Z",
      updatedAt: "2026-12-14T08:30:00.000Z",
    };
    const ev = { conversationId: conv.id, type: "changeset.applied" as const, from: { kind: "user" as const, id: "u" }, payload: { changeSet: cs } satisfies ChangeSetEventPayload };
    bus.publish(ev);
    bus.publish(ev); // the same set again: nothing new
    expect(store.countSignals(project.id)).toBe(1);
    const [card] = service.cards(project.id).cards;
    expect(card).toMatchObject({ kind: "update", title: "Change set applied: 1 change in HTL_MEP" });
    const sig = service.card(card!.id)!.signals[0]!;
    expect(sig).toMatchObject({ source: "changeset", externalId: "cs_1", refs: { elementIds: ["101"] }, excerpt: 'From the chat "Fix L12 sprinklers"' });
  });

  it("signals are stored once across a restart of the Core (a new service on the same database)", async () => {
    const root = folder();
    put(root, "A-01-100 Lobby.pdf", "v1", T0);
    const s = setup({ folder: root });
    await s.service.scan();
    put(root, "A-01-100 Lobby.pdf", "v2", T0 + 5000);
    s.issues.add(s.project.id, [issueDraft("Lobby ceiling")]);
    expect((await s.service.scan()).signals).toBe(2);
    await s.service.stop();
    const again = new AssistantService({ store: s.store, projects: { get: (id) => s.chats.getProject(id), list: () => s.chats.listProjects() }, issues: s.issues, zones: () => s.zones, now: s.now });
    expect((await again.scan()).signals).toBe(0);
  });
});
