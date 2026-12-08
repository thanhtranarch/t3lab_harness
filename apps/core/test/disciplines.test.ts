/**
 * Discipline store, RPC and "make agents" (BIM focus plan, T08): disciplines.json with the four
 * built-in profiles when there is no file, the disciplines.* RPCs, and one agent preset per
 * profile with a model from the account's live list.
 */
import { request } from "node:http";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentPresetSchema, BUILTIN_DISCIPLINES, DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, deviceMayCall, disciplinePresetId,
  type AgentDescriptor, type AgentPreset, type DisciplineProfile, type Method, type ModelInfo, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { DisciplineStore } from "../src/disciplines/store.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

const BUILTIN_IDS = BUILTIN_DISCIPLINES.map((p) => p.id);
const EDIT_METHODS = ["disciplines.save", "disciplines.remove", "disciplines.reset", "disciplines.makeAgents"] as const;

describe("DisciplineStore (disciplines.json)", () => {
  const tmpFile = () => join(mkdtempSync(join(tmpdir(), "t3-disc-")), "disciplines.json");

  it("gives the four built-in profiles when there is no file, and writes none until a change", () => {
    const file = tmpFile();
    const s = new DisciplineStore(file);
    expect(s.list().map((p) => p.id)).toEqual(BUILTIN_IDS);
    expect(s.loadError).toBeUndefined();
    expect(existsSync(file)).toBe(false);
  });

  it("keeps a change after a restart, adds new profiles at the end, and removes", () => {
    const file = tmpFile();
    const s = new DisciplineStore(file);
    const mep = s.get("mep")!;
    s.save({ ...mep, name: "MEP (Hà Nội)", instructions: "Kiểm tra hệ thống ống gió." });
    s.save({ id: "landscape", code: "LAN", name: "Landscape" });
    expect(existsSync(`${file}.tmp`)).toBe(false);
    const again = new DisciplineStore(file);
    expect(again.list().map((p) => p.id)).toEqual([...BUILTIN_IDS, "landscape"]);
    expect(again.get("mep")).toMatchObject({ name: "MEP (Hà Nội)", instructions: "Kiểm tra hệ thống ống gió." });
    // Defaults filled by the schema.
    expect(again.get("landscape")).toMatchObject({ readOnly: true, hosts: ["revit"], skills: [], checks: [] });
    expect(again.remove("landscape")).toBe(true);
    expect(again.remove("landscape")).toBe(false);
    expect(new DisciplineStore(file).list().map((p) => p.id)).toEqual(BUILTIN_IDS);
  });

  it("refuses a bad profile and leaves the list as it was", () => {
    const s = new DisciplineStore(null);
    expect(() => s.save({ id: "Bad Id", code: "X", name: "" })).toThrow();
    expect(s.list().map((p) => p.id)).toEqual(BUILTIN_IDS);
  });

  it("reset brings back the built-in profiles and removes the file", () => {
    const file = tmpFile();
    const s = new DisciplineStore(file);
    s.remove("arc");
    expect(existsSync(file)).toBe(true);
    expect(s.reset().map((p) => p.id)).toEqual(BUILTIN_IDS);
    expect(existsSync(file)).toBe(false);
    expect(new DisciplineStore(file).list().map((p) => p.id)).toEqual(BUILTIN_IDS);
  });

  it("a broken file is reported and the built-in profiles apply", () => {
    const file = tmpFile();
    writeFileSync(file, "{ not json");
    const s = new DisciplineStore(file);
    expect(s.loadError).toMatch(/disciplines\.json was not loaded/);
    expect(s.list().map((p) => p.id)).toEqual(BUILTIN_IDS);
    // The file is left alone until the user changes something.
    expect(readFileSync(file, "utf8")).toBe("{ not json");
  });

  it("hands out copies: changing a listed profile does not change the store", () => {
    const s = new DisciplineStore(null);
    s.list()[0]!.categories.push("Furniture");
    expect(s.get("arc")!.categories).not.toContain("Furniture");
    expect(BUILTIN_DISCIPLINES[0]!.categories).not.toContain("Furniture");
  });
});

// ---- Over the socket ------------------------------------------------------------------------

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot() {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools });
  return core;
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  let next = 1;
  const call = <T = unknown>(method: string, params: unknown = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve((m as { result: T }).result);
      };
      ws.send(JSON.stringify({ id, method, params }));
      check();
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}

function post(port: number, path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += String(c)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function ui(c: Core) {
  const s = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
  await s.open;
  return s;
}

/** The first model of the mock account's live list: never a model id written in the test. */
async function liveModel(s: Awaited<ReturnType<typeof ui>>): Promise<string> {
  const models = await s.call<ModelInfo[]>("provider.models", { accountId: "mock" });
  expect(models.length).toBeGreaterThan(0);
  return models[0]!.id;
}

describe("disciplines.* RPCs", () => {
  it("list gives the four built-in profiles; save then list keeps the change; remove and reset", async () => {
    const c = await boot();
    const s = await ui(c);
    const list = await s.call<DisciplineProfile[]>("disciplines.list");
    expect(list.map((p) => p.code)).toEqual(["ARC", "CNS", "MEP", "PRE"]);
    const arc = list.find((p) => p.id === "arc")!;
    const saved = await s.call<DisciplineProfile>("disciplines.save", { profile: { ...arc, description: "Cửa, tường và phòng." } });
    expect(saved.description).toBe("Cửa, tường và phòng.");
    expect((await s.call<DisciplineProfile[]>("disciplines.list")).find((p) => p.id === "arc")!.description).toBe("Cửa, tường và phòng.");
    await expect(s.call("disciplines.save", { profile: { ...arc, code: "arc" } })).rejects.toMatchObject({ code: "bad_request" });
    expect(await s.call("disciplines.remove", { id: "prefab" })).toEqual({ ok: true });
    await expect(s.call("disciplines.remove", { id: "prefab" })).rejects.toMatchObject({ code: "not_found" });
    expect((await s.call<DisciplineProfile[]>("disciplines.list")).map((p) => p.id)).toEqual(["arc", "cns", "mep"]);
    const reset = await s.call<DisciplineProfile[]>("disciplines.reset");
    expect(reset.map((p) => p.id)).toEqual(BUILTIN_IDS);
    expect(reset.find((p) => p.id === "arc")!.description).toBe(BUILTIN_DISCIPLINES[0]!.description);
    s.ws.close();
  });

  it("makeAgents makes four read-only presets with their discipline; a second call updates, not duplicates", async () => {
    const c = await boot();
    const s = await ui(c);
    const model = await liveModel(s);
    const made = await s.call<AgentPreset[]>("disciplines.makeAgents", { ids: BUILTIN_IDS, accountId: "mock", model });
    expect(made.map((p) => p.id)).toEqual(BUILTIN_IDS.map(disciplinePresetId));
    for (const [i, p] of made.entries()) {
      expect(AgentPresetSchema.safeParse(p).success).toBe(true);
      expect(p).toMatchObject({ discipline: BUILTIN_IDS[i], modelMode: "fixed", accountId: "mock", model, tools: { readOnly: true } });
      expect(p.instructions).toContain("Revit categories your team owns:");
    }
    // They are agents of the chat now.
    const agents = await s.call<AgentDescriptor[]>("agents.list");
    for (const id of BUILTIN_IDS) expect(agents.find((a) => a.id === disciplinePresetId(id))).toMatchObject({ source: "preset", status: "ready", discipline: id });
    // Other agents carry no discipline (the agent lists group and badge by it).
    expect(agents.filter((a) => a.discipline).map((a) => a.id).sort()).toEqual(BUILTIN_IDS.map(disciplinePresetId).sort());

    // The user tunes one agent in Builder → Agents, then edits the profile and makes the agents again.
    const mepPreset = made.find((p) => p.discipline === "mep")!;
    await s.call("agentPresets.save", { preset: { ...mepPreset, reasoning: "high", maxSteps: 8 } });
    const mep = (await s.call<DisciplineProfile[]>("disciplines.list")).find((p) => p.id === "mep")!;
    await s.call("disciplines.save", { profile: { ...mep, name: "MEP review", readOnly: false } });
    const again = await s.call<AgentPreset[]>("disciplines.makeAgents", { ids: ["mep", "mep"], accountId: "mock", model });
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ id: disciplinePresetId("mep"), name: "MEP review", tools: { readOnly: false }, reasoning: "high", maxSteps: 8 });
    const presets = await s.call<AgentPreset[]>("agentPresets.list");
    expect(presets.filter((p) => p.discipline)).toHaveLength(4);
    expect(presets.filter((p) => p.id === disciplinePresetId("mep"))).toHaveLength(1);
    expect((await s.call<AgentDescriptor[]>("agents.list")).filter((a) => a.id === disciplinePresetId("mep"))).toHaveLength(1);
    s.ws.close();
  });

  it("makeAgents refuses a model that is not in the account's live list, an unknown account and an unknown discipline", async () => {
    const c = await boot();
    const s = await ui(c);
    const model = await liveModel(s);
    await expect(s.call("disciplines.makeAgents", { ids: ["arc"], accountId: "mock", model: "test-model" })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/not in the model list/) });
    await expect(s.call("disciplines.makeAgents", { ids: ["arc"], accountId: "nope", model })).rejects.toMatchObject({ code: "not_found" });
    await expect(s.call("disciplines.makeAgents", { ids: ["arc", "ghost"], accountId: "mock", model })).rejects.toMatchObject({ code: "not_found", message: expect.stringMatching(/ghost/) });
    await expect(s.call("disciplines.makeAgents", { ids: [], accountId: "mock", model })).rejects.toMatchObject({ code: "bad_request" });
    // Nothing was saved by the refused calls.
    expect((await s.call<AgentPreset[]>("agentPresets.list")).filter((p) => p.discipline)).toEqual([]);
    s.ws.close();
  });
});

describe("who may call disciplines.*", () => {
  it("scopes: a device with read may list; editing and making agents are the desktop's only", () => {
    expect(DEVICE_SCOPE_METHODS.read).toContain("disciplines.list");
    for (const m of EDIT_METHODS) {
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m as Method), m).toBe(false);
      expect(CLI_METHODS.has(m), m).toBe(false);
    }
    expect(CLI_METHODS.has("disciplines.list")).toBe(false);
  });

  it("a paired device lists the profiles and is refused every change; the CLI token gets nothing", async () => {
    const c = await boot();
    const s = await ui(c);
    const { code } = await s.call<{ code: string }>("devices.pairStart");
    const paired = await post(c.port, "/api/pair", { code, name: "Phone" });
    const { token } = JSON.parse(paired.body) as { token: string };
    const t = await post(c.port, "/api/ticket", undefined, { authorization: `Bearer ${token}` });
    const { ticket } = JSON.parse(t.body) as { ticket: string };
    const dev = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
    await dev.open;
    expect((await dev.call<DisciplineProfile[]>("disciplines.list")).map((p) => p.id)).toEqual(BUILTIN_IDS);
    const params: Record<(typeof EDIT_METHODS)[number], unknown> = {
      "disciplines.save": { profile: BUILTIN_DISCIPLINES[0] },
      "disciplines.remove": { id: "arc" },
      "disciplines.reset": {},
      "disciplines.makeAgents": { ids: ["arc"], accountId: "mock", model: "x" },
    };
    for (const m of EDIT_METHODS) await expect(dev.call(m, params[m]), m).rejects.toMatchObject({ code: "forbidden" });
    const cli = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await cli.open;
    for (const m of ["disciplines.list", ...EDIT_METHODS]) await expect(cli.call(m, {}), m).rejects.toMatchObject({ code: "forbidden" });
    expect((await s.call<DisciplineProfile[]>("disciplines.list")).map((p) => p.id)).toEqual(BUILTIN_IDS);
    dev.ws.close();
    cli.ws.close();
    s.ws.close();
  });
});
