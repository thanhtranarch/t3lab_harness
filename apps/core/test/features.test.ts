/** Feature switches in the Core (FT02, roadmap/al-tasks-assistant-switches.md AL.3): the gate, the stores, the audit and the push. */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FEATURE_OFF_MESSAGE, FEATURES, featureOfMethod, POLICY_OFF_MESSAGE, RequestSchemas,
  type AuditListRow, type Feature, type FeatureId, type FeaturesState, type ItPolicy, type Method, type ServerMessage,
} from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { FeatureAudit, FeatureStore } from "../src/features/store.js";
import { FeatureSwitches, type FeatureChange } from "../src/features/switches.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";

const METHODS = Object.keys(RequestSchemas) as Method[];
const hits = (p: string, m: string) => (p.endsWith(".") ? m.startsWith(p) : m === p);
const staysOn = (f: Feature) => METHODS.filter((m) => featureOfMethod(m) === f.id && f.staysOn.some((p) => hits(p, m)));
const refused = (f: Feature) => METHODS.filter((m) => featureOfMethod(m) === f.id && !f.staysOn.some((p) => hits(p, m)));
/** A call with no params is refused by its schema: it proves the gate let it through and runs nothing. */
const needsParams = (m: Method) => !RequestSchemas[m].safeParse({}).success;

const tmp = () => mkdtempSync(join(tmpdir(), "t3-features-"));
let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot(o: { policy?: ItPolicy; dataDir?: string } = {}) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: o.dataDir ?? ":memory:", cliAccess: false },
    { ...(o.dataDir ? {} : { db: ":memory:" as const }), providers, tools, policy: o.policy ?? {}, assistant: { timer: false }, remote: { env: { T3_LAN_HOST: "127.0.0.2", PATH: "" } } },
  );
  return core;
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  let next = 1;
  /** The result, or `{ code, message }` of the error. */
  const raw = async (method: string, params: unknown = {}): Promise<{ result?: unknown; error?: { code: string; message: string } }> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 1000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) return m as never;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`no answer to ${method}`);
  };
  const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
    const r = await raw(method, params);
    if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
    return r.result as T;
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("unexpected-response", (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  return { ws, inbox, raw, call, open };
}

async function ui(c: Core) {
  const s = connect(`ws://127.0.0.1:${c.port}/ws?token=ui-token`);
  await s.open;
  return s;
}

function post(port: number, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port, path, method: "POST", headers: { "content-type": "application/json", ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += String(d)));
      res.on("end", () => resolve(JSON.parse(text) as Record<string, string>));
    });
    r.on("error", reject);
    r.end(JSON.stringify(body));
  });
}

async function phone(c: Core, desk: Awaited<ReturnType<typeof ui>>) {
  const { code } = await desk.call<{ code: string }>("devices.pairStart");
  const { token } = await post(c.port, "/api/pair", { code, name: "Test phone" });
  const { ticket } = await post(c.port, "/api/ticket", {}, { authorization: `Bearer ${token}` });
  const s = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
  await s.open;
  return s;
}

const row = (s: FeaturesState, id: FeatureId) => s.features.find((f) => f.id === id)!;
const FEATURE_ERROR = { code: "forbidden", message: FEATURE_OFF_MESSAGE };

/** Every row of every table but the switches' own trail and the assistant's settings (its switch is kept there). */
function rows(dataDir: string): Record<string, unknown[]> {
  const db = new DatabaseSync(join(dataDir, "harness.db"), { readOnly: true });
  try {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as { name: string }[]).map((t) => t.name);
    return Object.fromEntries(tables.filter((t) => t !== "feature_audit" && t !== "assistant_setting" && t !== "sqlite_sequence").map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all()]));
  } finally {
    db.close();
  }
}

describe("a switch that is off (generated from the registry)", () => {
  it("refuses every method outside staysOn, and lets them through again when it is on; nothing stored changes", { timeout: 60_000 }, async () => {
    const dataDir = tmp();
    const c = await boot({ dataDir });
    const s = await ui(c);
    const project = (await s.call<{ id: string }[]>("project.list"))[0]!;
    await s.call("assistant.add", { projectId: project.id, text: "Check the riser on L03 tomorrow" });
    const cards = await s.call<unknown[]>("assistant.cards", { projectId: project.id });
    const before = rows(dataDir);
    expect(before.assistant_card).toHaveLength(1);
    const defaults = await s.call<FeaturesState>("features.get");

    let audited = 0;
    for (const f of FEATURES.filter((x) => refused(x).length)) {
      // An off-by-default feature goes on first, so that off is a change for each one.
      if (!f.defaultOn) audited += (await s.call("features.set", { id: f.id, on: true }), 1);
      const off = await s.call<FeaturesState>("features.set", { id: f.id, on: false });
      expect(row(off, f.id), f.id).toEqual({ id: f.id, on: false, user: false });
      for (const m of refused(f)) expect((await s.raw(m)).error, `${f.id} off: ${m}`).toEqual(FEATURE_ERROR);
      for (const m of staysOn(f)) expect(c.features.refusal(m), `${f.id} off: ${m}`).toBeUndefined();
      expect((await s.raw("policy.get")).result, f.id).toBeDefined();
      expect(row(await s.call<FeaturesState>("features.get"), f.id).on).toBe(false);

      await s.call("features.set", { id: f.id, on: true });
      audited += 2;
      for (const m of refused(f)) {
        expect(c.features.refusal(m), `${f.id} on: ${m}`).toBeUndefined();
        if (needsParams(m)) expect((await s.raw(m)).error?.code, `${f.id} on: ${m}`).toBe("bad_request");
      }
    }
    expect(rows(dataDir)).toEqual(before);
    expect(await s.call("assistant.cards", { projectId: project.id })).toEqual(cards);
    const now = await s.call<FeaturesState>("features.get");
    expect(now.features.filter((f) => f.on !== row(defaults, f.id).on).map((f) => f.id)).toEqual(["a2a", "groupChat", "router", "vectorMap"]);

    const log = await s.call<{ rows: AuditListRow[] }>("audit.list", { since: "2020-01-01T00:00:00.000Z" });
    const mine = log.rows.filter((r) => r.detail?.startsWith("Feature "));
    expect(mine).toHaveLength(audited);
    expect(mine.find((r) => r.target === "schedules")).toMatchObject({ who: { kind: "user", label: "You" }, result: "ok", detail: "Feature schedules: on → off" });
  });

  it("the parent turned off refuses its parts too, but for the parent's own settings; a part cannot be turned on then", async () => {
    const s = await ui(await boot());
    await s.call("features.set", { id: "assistant", on: false });
    const list = await s.call<FeaturesState>("features.get");
    expect(row(list, "assistant.ask")).toEqual({ id: "assistant.ask", on: false, lockedBy: "parent" });
    for (const m of METHODS.filter((x) => x.startsWith("assistant.") && !staysOn(FEATURES[0]!).includes(x) && !x.startsWith("assistant.push.") && !x.startsWith("assistant.phone."))) {
      expect((await s.raw(m)).error, m).toEqual(FEATURE_ERROR);
    }
    expect((await s.raw("assistant.settings.get")).result).toMatchObject({ enabled: false });
    expect((await s.raw("features.set", { id: "assistant.ask", on: true })).error).toEqual(FEATURE_ERROR);
  });
});

describe("at the defaults", () => {
  it("no method is refused; the Labs features answer until the user decides, then their switch counts", async () => {
    const c = await boot();
    expect(METHODS.filter((m) => c.features.refusal(m))).toEqual([]);
    expect(c.features.on("groupChat")).toBe(false);
    const s = await ui(c);
    expect((await s.raw("group.run")).error?.code).toBe("bad_request");
    await s.call("features.set", { id: "groupChat", on: false });
    expect((await s.raw("group.run")).error).toEqual(FEATURE_ERROR);
    // Off to off is no change: no audit row.
    expect(c.features.auditTrail!.auditBetween("2020", "2999")).toEqual([]);
  });
});

describe("the IT policy over the switches", () => {
  it("locks with the contact, refuses features.set, and a policy change is pushed to the UI", async () => {
    const c = await boot({ policy: { schedules: "off", userTools: "off", contact: "it@example.com" } });
    const s = await ui(c);
    expect(row(await s.call<FeaturesState>("features.get"), "schedules")).toEqual({ id: "schedules", on: false, lockedBy: "policy", contact: "it@example.com" });
    expect((await s.raw("features.set", { id: "schedules", on: true })).error).toEqual({ code: "forbidden", message: POLICY_OFF_MESSAGE });
    expect((await s.raw("userTools.save")).error).toEqual({ code: "forbidden", message: POLICY_OFF_MESSAGE });
    expect((await s.raw("userTools.list")).result).toBeDefined();
    // Schedules and Teams posts keep the answers of the IT guide under the policy: the call reaches the service.
    expect((await s.raw("schedules.runNow")).error?.code).toBe("bad_request");

    const heard: FeatureChange[] = [];
    c.features.onChange((x) => void heard.push(x));
    await c.policy.update({ assistant: "off" });
    expect(heard).toHaveLength(1);
    expect(heard[0]!.changed).toEqual(expect.arrayContaining(["schedules", "assistant", "assistant.ask", "assistant.source.outlook"]));
    await s.call("features.get");
    const pushed = s.inbox.filter((m): m is Extract<ServerMessage, { type: "features" }> => "type" in m && m.type === "features");
    expect(pushed).toHaveLength(1);
    expect(row(pushed[0]!.state, "schedules").on).toBe(true);
    expect(row(pushed[0]!.state, "assistant")).toMatchObject({ on: false, lockedBy: "policy" });
    // The user's own switch is kept under the lock.
    expect(row(pushed[0]!.state, "assistant").user).toBe(true);
  });
});

describe("who may ask", () => {
  it("a phone reads the switches, never changes one, and is refused a feature that is off", async () => {
    const c = await boot();
    const s = await ui(c);
    const p = await phone(c, s);
    expect(row(await p.call<FeaturesState>("features.get"), "assistant").on).toBe(true);
    expect((await p.raw("features.set", { id: "assistant", on: false })).error?.code).toBe("forbidden");
    expect(c.features.on("assistant")).toBe(true);
    expect((await p.raw("assistant.phone.today")).result).toBeDefined();
    await s.call("features.set", { id: "assistant.phoneToday", on: false });
    expect((await p.raw("assistant.phone.today")).error).toEqual(FEATURE_ERROR);
  });

  it("the CLI token has neither method", async () => {
    const c = await boot();
    const s = connect(`ws://127.0.0.1:${c.port}/ws?token=cli-token`);
    await s.open;
    for (const m of ["features.get", "features.set"]) expect((await s.raw(m, { id: "assistant", on: false })).error?.code, m).toBe("forbidden");
  });
});

describe("where a switch is kept", () => {
  it("features.json holds the user's decisions only, over a restart; an own setting is not copied", async () => {
    const dataDir = tmp();
    let s = await ui(await boot({ dataDir }));
    await s.call("features.set", { id: "batch", on: false });
    await s.call("features.set", { id: "learning", on: true });
    expect(JSON.parse(readFileSync(join(dataDir, "features.json"), "utf8"))).toEqual({ batch: false });
    expect(await s.call("learning.settings")).toMatchObject({ settings: { enabled: true, minToolCalls: 6 } });
    await core!.close();
    s = await ui(await boot({ dataDir }));
    const list = await s.call<FeaturesState>("features.get");
    expect([row(list, "batch").on, row(list, "learning").on]).toEqual([false, true]);
  });

  it("each own setting reads and writes through the registry", async () => {
    const dataDir = tmp();
    const c = await boot({ dataDir });
    const s = await ui(c);
    const set = async (id: FeatureId, on: boolean) => row(await s.call<FeaturesState>("features.set", { id, on }), id).on;
    for (const id of ["assistant.week", "assistant.push", "desktopControl", "codeMode", "phones", "teamSync", "cli"] as const) {
      const was = c.features.on(id);
      expect([await set(id, !was), await set(id, was)], id).toEqual([!was, was]);
    }
    await set("assistant.week", false);
    expect(await s.call("assistant.brief.get")).toMatchObject({ settings: { push: false } });
    expect(c.assistant.weekSettings()).toMatchObject({ plan: { on: false, time: "07:30" }, wrap: { on: false, time: "17:30" } });
    // Never the mode that uses the mouse.
    await set("desktopControl", true);
    expect(await s.call("desktop.get")).toMatchObject({ mode: "dry-run" });
    await set("cli", true);
    expect(existsSync(join(dataDir, "cli-access.on"))).toBe(true);
    await set("cli", false);
    expect([existsSync(join(dataDir, "cli-access.on")), existsSync(join(dataDir, "core.json"))]).toEqual([false, false]);
    // The notice of the web connector is ticked in its own panel.
    expect((await s.raw("features.set", { id: "webConnector", on: true })).error).toMatchObject({ code: "bad_request", message: expect.stringMatching(/notice/) });
  });

  it("a change in the feature's own settings is heard and pushed", async () => {
    const c = await boot();
    const s = await ui(c);
    const heard: FeatureId[][] = [];
    c.features.onChange((x) => void heard.push(x.changed));
    await s.call("assistant.settings.set", { enabled: false });
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain("assistant");
    await s.call("assistant.settings.set", { retentionDays: 30 });
    expect(heard).toHaveLength(1);
    expect(s.inbox.filter((m) => "type" in m && m.type === "features")).toHaveLength(1);
  });
});

describe("FeatureStore and FeatureSwitches alone", () => {
  it("a broken file decides nothing; ids of a newer version are kept", () => {
    const file = join(tmp(), "features.json");
    writeFileSync(file, "{broken");
    expect(new FeatureStore(file).get("batch")).toBeUndefined();
    writeFileSync(file, JSON.stringify({ later: true, batch: "no" }));
    const st = new FeatureStore(file);
    expect(st.get("batch")).toBeUndefined();
    st.set("batch", false);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ later: true, batch: false });
    expect(() => st.set("assistant", false)).toThrow(/own setting/);
  });

  it("a feature this Core does not have is not switched; a listener that fails does not stop the others", async () => {
    const sw = new FeatureSwitches({ store: new FeatureStore(), audit: new FeatureAudit(openDatabase(":memory:")), policy: () => ({}) });
    await expect(sw.set("teamSync", true)).rejects.toMatchObject({ code: "not_found" });
    const heard: FeatureId[][] = [];
    sw.onChange(() => {
      throw new Error("no");
    });
    sw.onChange((c) => void heard.push(c.changed));
    await sw.set("artifacts", false);
    expect(heard).toEqual([["artifacts"]]);
    expect(sw.auditTrail!.auditBetween("2020", "2999")).toMatchObject([{ featureId: "artifacts", from: true, to: false }]);
  });
});
