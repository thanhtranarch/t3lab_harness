/** FT07 and FT08: one switch per source family and per part of the assistant. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { DEFAULT_OUTLOOK_SETTINGS, FEATURE_OFF_MESSAGE, POLICY_OFF_MESSAGE, type FeatureId, type ServerMessage } from "@t3lab/protocol";
import { startCore, type Core } from "../src/app.js";
import { OutlookSource } from "../src/assistant/msGraph/outlook.js";
import { loadConfig } from "../src/config.js";
import { put, setup, tempFolder } from "./assistantHelpers.js";

let core: Core | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await core?.close();
  core = undefined;
});

const T0 = Date.parse("2026-12-10T08:00:00.000Z");

/** The switches as a set of what is off. */
const switches = (service: ReturnType<typeof setup>["service"]) => {
  const off = new Set<FeatureId>();
  service.useSwitches((id) => !off.has(id));
  return off;
};

describe("assistant sources (FT07)", () => {
  it("folder off: a scan makes no new signal and the old ones stay; on: the change is read", async () => {
    const root = tempFolder();
    put(root, "a.pdf", "v1", T0);
    const { service, project } = setup({ folder: root });
    const off = switches(service);
    await service.scan();
    put(root, "a.pdf", "v2 longer", T0 + 60_000);
    expect(await service.scan()).toMatchObject({ signals: 1 });

    off.add("assistant.source.folder");
    put(root, "b.pdf", "new", T0 + 120_000);
    expect(await service.scan()).toMatchObject({ signals: 0, cards: 0 });
    expect(service.sources(project.id)).toMatchObject([{ family: "folder", signals: 1, allowed: true, off: true }]);

    off.clear();
    expect(await service.scan()).toMatchObject({ signals: 1 });
    expect(service.sources(project.id)).toEqual([expect.objectContaining({ family: "folder", signals: 2, allowed: true })]);
    expect(service.sources(project.id)[0]).not.toHaveProperty("off");
  });

  it("adding by hand, a shared chat and a transcript are refused while their source is off; the policy keeps its own text", () => {
    const { service, project } = setup();
    const off = switches(service);
    off.add("assistant.source.zalo").add("assistant.source.whatsapp").add("assistant.source.transcript");
    for (const source of ["zalo-shared", "whatsapp-shared"] as const) expect(() => service.add(project.id, "Please check L12", source)).toThrow(FEATURE_OFF_MESSAGE);
    expect(() => service.importTranscript(project.id, "a.vtt", Buffer.from("x"))).toThrow(FEATURE_OFF_MESSAGE);
    expect(service.add(project.id, "Please check L12").signals).toBe(1);

    const locked = setup({ policy: { assistant: () => true, source: (f) => f !== "manual", cloud: () => true } });
    expect(() => locked.service.add(locked.project.id, "Please check L12")).toThrow(POLICY_OFF_MESSAGE);
  });

  it("a Microsoft family that is off is not asked for", async () => {
    const { db, project, chats } = setup();
    const get = vi.fn(async () => { throw new Error("read"); });
    const source = new OutlookSource({
      db, projects: { get: (id) => chats.getProject(id) }, graph: { get } as never,
      auth: { signedInAccount: () => ({ username: "a@b.c" }), hasScopes: () => true } as never,
    });
    source.set(project.id, { ...DEFAULT_OUTLOOK_SETTINGS, enabled: true, folders: [{ id: "f", name: "Inbox" }], calendar: true, chats: [{ id: "c", name: "Chat" }], taskLists: [{ kind: "todo", id: "t", name: "Tasks" }] });
    expect(await source.drafts(project.id, undefined, () => false)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    // The project's own setting is untouched.
    expect(source.settings(project.id)).toMatchObject({ folders: [{ id: "f" }], calendar: true });
  });
});

describe("assistant parts through the Core (FT08)", () => {
  async function ui() {
    core = await startCore(
      { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", dataDir: ":memory:", cliAccess: false },
      { db: ":memory:", policy: {}, assistant: { timer: false } },
    );
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("open", r));
    let next = 1;
    return async (method: string, params: unknown = {}) => {
      const id = next++;
      ws.send(JSON.stringify({ id, method, params }));
      return vi.waitFor(() => {
        const m = inbox.find((x) => "id" in x && x.id === id) as { result?: unknown; error?: { code: string; message: string } } | undefined;
        if (!m) throw new Error(`no answer to ${method}`);
        return m;
      });
    };
  }
  const refused = { error: { code: "forbidden", message: FEATURE_OFF_MESSAGE } };

  it("a part or source that is off is refused; This week's switch is the one of Settings → Assistant", async () => {
    const call = await ui();
    const root = mkdtempSync(join(tmpdir(), "t3-parts-"));
    const projectId = ((await call("project.create", { name: "Hotel", rootFolder: root })).result as { id: string }).id;
    const off = (id: FeatureId, on = false) => call("features.set", { id, on });

    await off("assistant.team");
    expect(await call("assistant.team", { projectId })).toMatchObject(refused);

    await off("assistant.source.manual");
    expect(await call("assistant.add", { projectId, text: "Check L12" })).toMatchObject(refused);

    await off("assistant.quickAdd");
    expect(await call("assistant.phone.add", { projectId, text: "Check L12" })).toMatchObject(refused);

    await off("assistant.week");
    expect(await call("assistant.week", { projectId })).toMatchObject(refused);
    expect((await call("assistant.week.set")).result).toMatchObject({ plan: { on: false }, wrap: { on: false } });
    const { plan } = (await call("assistant.week.set")).result as { plan: { day: number; time: string } };
    await call("assistant.week.set", { plan: { ...plan, on: true } });
    expect(((await call("features.get")).result as { features: { id: string; on: boolean }[] }).features.find((f) => f.id === "assistant.week")?.on).toBe(true);
    expect((await call("assistant.week", { projectId })).result).toBeDefined();
  });
});

describe("ask about cards (FT08)", () => {
  it("the chat's tasks tool does not answer while the part is off", async () => {
    const { ProjectTasksToolServer } = await import("../src/tools/projectTasks.js");
    const { service, project } = setup({});
    const off = switches(service);
    const tool = new ProjectTasksToolServer(service, () => project.id);
    const ask = () => tool.call("ask", { question: "what is overdue?" }, { conversationId: "c" } as never);
    expect((await ask()).isError).toBe(false);
    off.add("assistant.ask");
    expect(await ask()).toMatchObject({ isError: true, text: expect.stringContaining("turned off") });
    off.clear();
    expect((await ask()).isError).toBe(false);
  });
});

describe("the week reminders (FT08)", () => {
  it("are not made while a policy or a role holds This week off over the saved settings", async () => {
    const { service, clock } = setup({ start: "2026-12-14T09:00:00.000Z" });
    const off = switches(service);
    const now = new Date(2026, 11, 14, 12, 0);
    service.setWeekSettings({ plan: { day: now.getDay(), time: "11:30", on: true } });
    clock.t = now.getTime();
    off.add("assistant.week");
    await service.tickBrief();
    expect(service.weekReady().plan).toBe(false);
    off.clear();
    await service.tickBrief();
    expect(service.weekReady().plan).toBe(true);
  });
});

describe("the morning brief (FT08)", () => {
  it("is not made while its part is off", async () => {
    const { service, project, clock } = setup({ start: "2026-12-14T09:00:00.000Z" });
    const off = switches(service);
    service.ingest([{ input: { projectId: project.id, source: "manual", externalId: "m", time: "2026-12-14T08:00:00.000Z", title: "Check L12", excerpt: "Please check L12", kind: "request" }, hints: {} }]);
    service.setBriefSettings({ time: "11:30", days: [0, 1, 2, 3, 4, 5, 6] });
    clock.t = new Date(2026, 11, 14, 12, 0).getTime();
    off.add("assistant.brief");
    expect(await service.tickBrief()).toBeUndefined();
    off.clear();
    expect(await service.tickBrief()).toBeDefined();
  });
});
