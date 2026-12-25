/** FT11: a project's off list in .t3lab/project.json turns the assistant or schedules off for that project only. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseProjectFile, serializeProjectFile } from "@t3lab/protocol";
import { ScheduleService } from "../src/schedules/service.js";
import { put, setup, tempFolder } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const projectFile = (folder: string, disable: string[]) => {
  mkdirSync(join(folder, ".t3lab"), { recursive: true });
  writeFileSync(join(folder, ".t3lab", "project.json"), JSON.stringify({ version: 1, features: { disable } }));
};
const mail = (projectId: string, id: string) => ({
  input: { projectId, source: "outlook" as const, externalId: id, time: "2026-12-14T08:00:00.000Z", title: "L12 sprinkler", excerpt: "Can you re-route the sprinkler main at L12?", kind: "request" as const },
  hints: {},
});

describe("the off list in the project file", () => {
  it("keeps the list, and an unknown id gives a note, not an error", () => {
    const r = parseProjectFile(JSON.stringify({ features: { disable: ["assistant", "teleport", "batch"] } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file.features?.disable).toEqual(["assistant", "teleport", "batch"]);
    expect(r.warnings).toHaveLength(2);
    expect(r.warnings[0]).toContain('"teleport"');
    expect(JSON.parse(serializeProjectFile(r.file)).features).toEqual({ disable: ["assistant", "teleport", "batch"] });
  });
});

describe("the assistant of two projects", () => {
  it("a scan reads only the project that has it on; the global switch is unchanged", async () => {
    const off = tempFolder();
    const on = tempFolder();
    projectFile(off, ["assistant", "teleport"]);
    const { service, chats, project } = setup({ folder: off });
    const other = chats.createProject("Tower", "", on);
    await service.scan();
    put(off, "A.txt", "Please check L12", Date.parse("2026-12-14T09:01:00Z"));
    put(on, "B.txt", "Please check L12", Date.parse("2026-12-14T09:01:00Z"));
    const r = await service.scan();
    expect(r.projects).toBe(1);
    expect(service.ingest([mail(project.id, "m1")]).signals).toBe(0);
    expect(service.ingest([mail(other.id, "m2")]).signals).toBe(1);
    expect(() => service.cards(project.id)).toThrow("Turned off for this project.");
    expect(service.cards(null).cards.every((c) => c.projectId === other.id)).toBe(true);
    expect(service.cards(other.id).cards.length).toBeGreaterThan(0);
    expect(service.isOn()).toBe(true);
    expect(service.settings().enabled).toBe(true);
  });

  it("a part or a source off stays inside that project", () => {
    const folder = tempFolder();
    const { service, project } = setup({ folder });
    service.ingest([mail(project.id, "m1")]);
    projectFile(folder, ["assistant.ask", "assistant.source.outlook"]);
    expect(() => service.ask(project.id, "what is late?")).toThrow("Turned off for this project.");
    expect(service.ingest([mail(project.id, "m2")]).signals).toBe(0);
    expect(service.sources(project.id)).toMatchObject([{ family: "outlook", off: true }]);
    expect(service.cards(project.id).cards).toHaveLength(1);
  });
});

describe("schedules", () => {
  it("do not tick or run for a project that turned them off", async () => {
    const folder = tempFolder();
    const { chats, schedules, project, bus, clock, now } = setup({ folder });
    const other = chats.createProject("Tower", "", tempFolder());
    const make = (projectId: string) =>
      schedules.save(
        { projectId, title: "Nightly", enabled: true, when: { kind: "every", hours: 1 }, target: { kind: "folder" }, checks: "all", limits: { maxTokens: 200_000, maxMinutes: 30, maxQuestionsPerRun: 10 }, catchUp: "once" },
        { kind: "user", id: "me", label: "Me" } as never,
      );
    const held = make(project.id);
    const free = make(other.id);
    projectFile(folder, ["schedules"]);
    const service = new ScheduleService({ store: schedules, chats, bus, policyAllows: () => true, agentRefusal: () => undefined, projectFolder: (id) => chats.getProject(id)?.rootFolder ?? null, now, log: () => {} });
    expect(service.enabledCount()).toBe(1);
    clock.t = Date.parse("2026-12-14T10:01:00Z");
    await service.tick();
    expect(schedules.lastRun(held.id)).toBeFalsy();
    expect(schedules.lastRun(free.id)).toBeTruthy();
    await expect(service.runNow(held.id)).rejects.toThrow("Turned off for this project.");
    await service.stop();
  });
});
