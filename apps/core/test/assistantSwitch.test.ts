/** FT03: the assistant off is really off — its RPCs, timers, running scan and chat tool — and nothing stored is lost. */
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { AssistantRequestSchemas, FEATURE_OFF_MESSAGE, featureById, POLICY_OFF_MESSAGE, type ItPolicy } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import { startCore, type Core } from "../src/app.js";
import { ASSISTANT_SCAN_EVERY_MS } from "../src/assistant/service.js";
import { loadConfig } from "../src/config.js";
import { ToolHost } from "../src/tools/host.js";
import { put, setup, tempFolder } from "./assistantHelpers.js";

const STAYS_ON = featureById("assistant").staysOn;
const REFUSED = Object.keys(AssistantRequestSchemas).filter((m) => !STAYS_ON.includes(m));
const MIN = 60_000;
const DAY = 86_400_000;

let core: Core | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await core?.close();
  core = undefined;
});

const mail = (projectId: string, id: string) => ({
  input: { projectId, source: "outlook" as const, externalId: id, time: "2026-12-14T08:00:00.000Z", title: "L12 sprinkler", excerpt: "Can you re-route the sprinkler main at L12?", kind: "request" as const },
  hints: {},
});
/** The timers are faked too (setup() fakes the date only). */
const fakeTimers = () => {
  const now = Date.now();
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now });
};

describe("the RPCs while the assistant is off", () => {
  it("refuses every method outside staysOn, also a card link; on again, every card is back", async () => {
    const { service, project, db } = setup();
    service.ingest([mail(project.id, "m1")]);
    const id = service.cards(project.id).cards[0]!.id;
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM assistant_card").get() as { n: number }).n;
    const before = { n: count(), cards: service.cards(project.id) };
    const call = (m: string, p: Record<string, unknown> = {}) => assistantRpc({ assistant: service }, m, p);

    await call("assistant.settings.set", { enabled: false });
    expect(REFUSED).toEqual(expect.arrayContaining(["assistant.card", "assistant.cards", "assistant.zoneMap", "assistant.brief.get", "assistant.phone.today", "assistant.inbox", "assistant.outlook.get", "assistant.zones.get"]));
    for (const m of REFUSED) await expect(call(m, { id, projectId: project.id }), m).rejects.toMatchObject({ code: "forbidden", message: FEATURE_OFF_MESSAGE });
    expect(await call("assistant.settings.get")).toMatchObject({ enabled: false });
    expect(await call("assistant.sources", { projectId: project.id })).toMatchObject([{ family: "outlook", signals: 1 }]);
    expect(count()).toBe(before.n);

    await call("assistant.settings.set", { enabled: true });
    expect(await call("assistant.cards", { projectId: project.id })).toEqual(before.cards);
    expect(await call("assistant.card", { id })).toMatchObject({ card: { id } });
    expect(count()).toBe(before.n);
  });

  it("names the policy when the policy turned it off", async () => {
    const { service } = setup({ policy: { assistant: () => false, source: () => false, cloud: () => false } });
    await expect(assistantRpc({ assistant: service }, "assistant.card", { id: "x" })).rejects.toMatchObject({ code: "forbidden", message: POLICY_OFF_MESSAGE });
  });

  it("notes a switch in its own settings once, and no other setting", async () => {
    const auditSwitch = vi.fn();
    const { service } = setup({ extra: { auditSwitch } });
    const set = (p: Record<string, unknown>) => assistantRpc({ assistant: service }, "assistant.settings.set", p);
    await set({ retentionDays: 30 });
    await set({ enabled: true });
    expect(auditSwitch).not.toHaveBeenCalled();
    await set({ enabled: false });
    await set({ enabled: true });
    expect(auditSwitch.mock.calls).toEqual([[true, false], [false, true]]);
  });
});

describe("the timers", () => {
  it("off stops the scan and the brief and keeps the retention clean-up; on starts them again", async () => {
    const { service, project, issues, store } = setup();
    fakeTimers();
    service.ingest([mail(project.id, "m1")]);
    const reads = vi.spyOn(issues, "list");
    const brief = vi.spyOn(service, "tickBrief");
    service.start();
    await vi.advanceTimersByTimeAsync(ASSISTANT_SCAN_EVERY_MS + MIN);
    expect(reads).toHaveBeenCalled();
    expect(brief).toHaveBeenCalled();

    service.setSettings({ enabled: false });
    reads.mockClear();
    brief.mockClear();
    const excerpt = () => store.signalsOfFamily(project.id, "outlook")[0]!.signal.excerpt ?? "";
    expect(excerpt()).not.toBe("");
    vi.setSystemTime(Date.now() + 91 * DAY);
    await vi.advanceTimersByTimeAsync(2 * ASSISTANT_SCAN_EVERY_MS);
    expect([reads.mock.calls.length, brief.mock.calls.length]).toEqual([0, 0]);
    expect(excerpt()).toBe("");

    service.setSettings({ enabled: true });
    await vi.advanceTimersByTimeAsync(ASSISTANT_SCAN_EVERY_MS + MIN);
    expect(reads).toHaveBeenCalled();
    expect(brief).toHaveBeenCalled();

    await service.stop();
    expect(vi.getTimerCount()).toBe(0);
    // A switch after stop() starts nothing.
    service.setSettings({ enabled: false });
    service.setSettings({ enabled: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("started while off, only the clean-up runs; the policy turning it on starts the reading", async () => {
    let allowed = false;
    const { service, issues } = setup({ policy: { assistant: () => allowed, source: () => allowed, cloud: () => false } });
    fakeTimers();
    const reads = vi.spyOn(issues, "list");
    const expire = vi.spyOn(service, "expire");
    service.start();
    await vi.advanceTimersByTimeAsync(ASSISTANT_SCAN_EVERY_MS);
    expect(reads).not.toHaveBeenCalled();
    expect(expire).toHaveBeenCalled();
    allowed = true;
    service.applySwitch();
    await vi.advanceTimersByTimeAsync(ASSISTANT_SCAN_EVERY_MS);
    expect(reads).toHaveBeenCalled();
    await service.stop();
  });

  it("turned off in the middle of a scan: the scan ends, and a file it had noted is not lost", async () => {
    const folder = tempFolder();
    let off = false;
    const { service, project, issues } = setup({ folder });
    await service.scan(project.id);
    put(folder, "M-12-101.pdf", "x", Date.parse("2026-12-14T08:00:00.000Z"));
    const list = issues.list.bind(issues);
    // The issues are read after the folder: the user turns the assistant off just then.
    vi.spyOn(issues, "list").mockImplementation((id) => {
      if (!off) service.setSettings({ enabled: false });
      off = true;
      return list(id);
    });
    await service.scan();
    expect(service.isOn()).toBe(false);
    expect(await service.scan()).toMatchObject({ projects: 0 });
    service.setSettings({ enabled: true });
    expect(service.cards(project.id).cards.map((c) => c.title).join()).toContain("M-12-101");
  });
});

describe("in the Core", () => {
  const boot = async (policy: ItPolicy = {}) =>
    (core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", policy, tools: new ToolHost(), apsTools: true, assistant: { timer: false } }));
  const tasks = (c: Core) => c.tools.list().filter((t) => t.server === "tasks").map((t) => t.id);
  const audited = (c: Core) => c.features.auditTrail!.auditBetween("2000", "2999").map((e) => [e.featureId, e.from, e.to]);

  async function call(c: Core, method: string, params: unknown): Promise<unknown> {
    const ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
    await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
    try {
      return await new Promise((resolve) => {
        ws.on("message", (d) => {
          const m = JSON.parse(String(d)) as { id?: number; result?: unknown; error?: unknown };
          if (m.id === 1) resolve(m.error ?? m.result);
        });
        ws.send(JSON.stringify({ id: 1, method, params }));
      });
    } finally {
      ws.close();
    }
  }

  it("the agents lose the tasks tool and get it back, by either switch, with one audit row each", async () => {
    const c = await boot();
    expect(tasks(c)).toEqual(["tasks__ask", "tasks__add"]);
    await c.features.set("assistant", false);
    expect(tasks(c)).toEqual([]);
    await c.features.set("assistant", true);
    expect(tasks(c)).toEqual(["tasks__ask", "tasks__add"]);
    await call(c, "assistant.settings.set", { enabled: false });
    expect(tasks(c)).toEqual([]);
    expect(await call(c, "assistant.card", { id: "x" })).toEqual({ code: "forbidden", message: FEATURE_OFF_MESSAGE });
    await call(c, "assistant.settings.set", { enabled: true });
    expect(tasks(c)).toEqual(["tasks__ask", "tasks__add"]);
    const off = ["assistant", true, false];
    const on = ["assistant", false, true];
    expect(audited(c)).toEqual([off, on, off, on]);
  });

  it("the IT policy takes the tool away at start and while running", async () => {
    const c = await boot({ assistant: "off" });
    expect(tasks(c)).toEqual([]);
    await c.policy.update({});
    expect(tasks(c)).toEqual(["tasks__ask", "tasks__add"]);
    await c.policy.update({ assistant: "off" });
    expect(tasks(c)).toEqual([]);
  });

  it("the assistant never counts in what keeps the app in the tray", async () => {
    const c = await boot();
    const health = async () => (await (await fetch(`http://127.0.0.1:${c.port}/health?runs=1`)).json()) as Record<string, unknown>;
    expect(await health()).toMatchObject({ activeRuns: 0, schedules: 0 });
    await c.features.set("assistant", false);
    expect(await health()).toMatchObject({ activeRuns: 0, schedules: 0 });
  });
});
