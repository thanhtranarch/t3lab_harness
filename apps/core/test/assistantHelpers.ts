/** Shared setup of the assistant tests: a Core database with a hotel project, the stores the assistant reads, and a clock. */
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { indexZones, parseZones, type ZoneIndex } from "@t3lab/assistant-core";
import { vi } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { IssueStore } from "../src/issues/store.js";
import { ScheduleStore } from "../src/schedules/store.js";
import { AssistantService } from "../src/assistant/service.js";
import { AssistantStore } from "../src/assistant/store.js";
import { HOTEL_SHEET_NAMING, HOTEL_ZONES } from "./fixtures/assistant/hotel.js";

export function hotelZones(): ZoneIndex {
  const p = parseZones(HOTEL_ZONES);
  if (!p.ok) throw new Error(p.errors.join("; "));
  return indexZones(p.zones);
}

export function tempFolder(prefix = "t3-assist-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Writes a file and sets its time (ms), so a scan sees a known version. */
export function put(root: string, rel: string, text: string, mtimeMs: number): string {
  const abs = join(root, ...rel.split("/"));
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
  utimesSync(abs, mtimeMs / 1000, mtimeMs / 1000);
  return abs;
}

/**
 * A Core of one project. The clock is the system clock, faked (the issue store reads `new Date()`):
 * set `clock.t` to move it; call `vi.useRealTimers()` after the test.
 */
export function setup(o: { folder?: string | null; start?: string; policy?: { assistant(): boolean; source(family: string): boolean; cloud(): boolean; push?(): boolean }; extra?: Partial<ConstructorParameters<typeof AssistantService>[0]> } = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(o.start ?? "2026-12-14T09:00:00.000Z"));
  const clock = {
    get t(): number {
      return Date.now();
    },
    set t(v: number) {
      vi.setSystemTime(v);
    },
  };
  const db = openDatabase(":memory:");
  const now = () => new Date();
  const chats = new Store(db);
  const project = chats.createProject("Hotel", "", o.folder ?? null);
  const bus = new EventBus(chats);
  const issues = new IssueStore(null);
  const schedules = new ScheduleStore(db, now);
  const store = new AssistantStore(db, now);
  const zones = hotelZones();
  const service = new AssistantService({
    store,
    projects: { get: (id) => chats.getProject(id), list: () => chats.listProjects() },
    issues,
    schedules,
    bus,
    chats: { getConversation: (id) => chats.getConversation(id) },
    zones: () => zones,
    sheetNaming: () => HOTEL_SHEET_NAMING,
    ...(o.policy ? { policy: o.policy } : {}),
    ...(o.extra ?? {}),
    now,
  });
  return { db, clock, now, chats, project, bus, issues, schedules, store, zones, service };
}
