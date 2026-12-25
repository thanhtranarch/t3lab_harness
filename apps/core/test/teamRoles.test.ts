/**
 * Roles in a team (roadmap/aj-roles.md, RL02 to RL05): the person in team items, roles/roles.json in the
 * team folder, followers that take items only from a Lead or Owner, and the role ceiling in the Core.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POLICY_OFF_MESSAGE, resolveFeature, type AgentDescriptor, type ExtensionInput, type FeatureId, type FeaturesState, type ItPolicy, type Method, type ServerMessage, type TeamAccount, type TeamRole, type TeamRolesState, type TeamState } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AgentRegistry, type AgentRuntime } from "../src/agents/runtime.js";
import { checkRole } from "../src/api/roleGate.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SkillStore } from "../src/skills/skills.js";
import { skillsAdapter } from "../src/team/adapters.js";
import { TeamRoles } from "../src/team/roles.js";
import { TeamSync } from "../src/team/sync.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { startFakeMicrosoft, type FakeMicrosoft } from "./fakeMicrosoft.js";

const tmp = (p: string) => mkdtempSync(join(tmpdir(), `t3-roles-${p}-`));
const person = (name: string): TeamAccount => ({ username: `${name}@company.com`, objectId: `oid-${name}` });
const ROLES = { version: 1, owners: ["owner@company.com"], teams: { mep: { leads: ["lead@company.com"] } }, viewers: ["viewer@company.com"] };
const writeRoles = (folder: string, v: unknown = ROLES) => {
  mkdirSync(join(folder, "roles"), { recursive: true });
  writeFileSync(join(folder, "roles", "roles.json"), typeof v === "string" ? v : JSON.stringify(v));
};
const envelope = (folder: string, key: string) => JSON.parse(readFileSync(join(folder, "items", "skill", `${key}.json`), "utf8"));

function pc(name: string, folder: string, role: TeamRole, account?: TeamAccount, policy: ItPolicy = {}) {
  const data = tmp(name);
  const skills = new SkillStore({ userDir: join(data, "skills"), projectFolder: () => null });
  const me = { account };
  const ref: { team?: TeamSync } = {};
  const roles = new TeamRoles({ folder: () => ref.team?.activeFolder(), account: () => me.account });
  const team = new TeamSync({ file: join(data, "team-sync.json"), conflictsDir: join(data, "c"), adapters: [skillsAdapter(skills)], policy: () => policy, me: { user: name, machine: `PC-${name}` }, account: () => me.account, roles });
  ref.team = team;
  team.setSettings({ enabled: true, folder, role });
  team.stop();
  const skill = (slug: string, body: string) => skills.save({ source: "user", slug, name: slug, description: "", arguments: [], body });
  const bodyOf = (slug: string) => skills.list().find((s) => s.id === `user:${slug}`)?.body;
  const status = (key: string) => team.state().items.find((i) => i.key === key)?.status;
  return { me, roles, team, skills, skill, bodyOf, status };
}

describe("the person in team items (RL02)", () => {
  it("writes the account when signed in, and nothing more when not", async () => {
    const folder = tmp("folder");
    const lan = pc("lan", folder, "publish", person("lead"));
    lan.skill("a", "One.");
    await lan.team.sync();
    expect(envelope(folder, "a").by).toEqual({ user: "lan", machine: "PC-lan", account: person("lead") });
    expect(lan.team.state().me.account).toEqual(person("lead"));
    lan.me.account = undefined;
    lan.skill("b", "Two.");
    await lan.team.sync();
    expect(envelope(folder, "b").by).toEqual({ user: "lan", machine: "PC-lan" });
    // No roles file: a follower takes both, signed in or not, as before.
    const minh = pc("minh", folder, "follow");
    expect(await minh.team.sync()).toMatchObject({ pulled: 2, problems: [] });
  });
});

describe("the roles file in the team folder (RL03)", () => {
  it("says who I am and why; a missing or broken file makes everyone a Member and limits nothing", async () => {
    const folder = tmp("folder");
    const p = pc("lan", folder, "follow", person("viewer"));
    await p.roles.refresh();
    expect(p.roles.state()).toEqual({ role: "member", teams: [], why: "no-file", inForce: false, account: person("viewer") });
    expect(p.roles.allows("editRoles")).toBe(true);
    let changes = 0;
    p.roles.onChange(() => changes++);
    writeRoles(folder);
    await p.roles.refresh();
    await p.roles.refresh();
    expect(changes).toBe(1);
    expect(p.roles.state()).toMatchObject({ role: "viewer", why: "viewer", inForce: true, file: join(folder, "roles", "roles.json") });
    p.me.account = undefined;
    expect(p.roles.state()).toMatchObject({ role: "member", why: "signed-out" });
    p.me.account = person("viewer");
    writeRoles(folder, { ...ROLES, tests: [{ who: "viewer@company.com", is: "lead" }] });
    await p.roles.refresh();
    expect(p.roles.state()).toMatchObject({ role: "member", why: "bad-file", inForce: false, note: expect.stringContaining("a test in the file failed") });
    expect(p.roles.allows("apply")).toBe(true);
    writeRoles(folder);
    await p.roles.refresh();
    p.team.setSettings({ ...p.team.settings, enabled: false });
    await p.roles.refresh();
    expect(p.roles.inForce).toBe(false);
  });
});

describe("followers take items only from a Lead or Owner (RL04)", () => {
  it("lists a Member's item as not from a lead and does not apply it", async () => {
    const folder = tmp("folder");
    // An older app on a Member's PC (it knows no roles) writes to the folder; so does a Lead.
    const member = pc("minh", folder, "publish", person("member"));
    member.skill("from-member", "Mine.");
    await member.team.sync();
    const lead = pc("lan", folder, "publish", person("lead"));
    lead.skill("from-lead", "Ours.");
    await lead.team.sync();
    writeRoles(folder);
    const f = pc("hoa", folder, "follow", person("hoa"));
    const r = await f.team.sync();
    expect(r).toMatchObject({ pulled: 1, conflicts: 0, problems: [{ file: "items/skill/from-member.json", message: "Not used: not from a lead." }] });
    expect(f.bodyOf("from-lead")).toBe("Ours.");
    expect(f.bodyOf("from-member")).toBeUndefined();
    expect(f.status("from-member")).toBe("not-from-lead");
    // The person's own skill with that name stays as it is, sync after sync, and is not read-only.
    f.skill("from-member", "My own text.");
    expect(await f.team.sync()).toMatchObject({ pulled: 0, conflicts: 0 });
    expect(f.bodyOf("from-member")).toBe("My own text.");
    expect(f.team.readOnly("skill", "from-member")).toBe(false);
  });

  it("a Lead's own older items get the account at the next sync, so followers take them", async () => {
    const folder = tmp("folder");
    const lead = pc("lan", folder, "publish");
    lead.skill("a", "One.");
    await lead.team.sync();
    writeRoles(folder);
    const f = pc("hoa", folder, "follow", person("hoa"));
    expect((await f.team.sync()).pulled).toBe(0);
    lead.me.account = person("lead");
    expect((await lead.team.sync()).pushed).toBe(1);
    expect(envelope(folder, "a")).toMatchObject({ version: 2, by: { account: person("lead") } });
    expect((await lead.team.sync()).pushed).toBe(0);
    expect(await f.team.sync()).toMatchObject({ pulled: 1, problems: [] });
  });

  it("a Member set to Publish only follows; the IT policy still wins for a Lead", async () => {
    const folder = tmp("folder");
    const boss = pc("boss", folder, "publish", person("owner"));
    await boss.team.sync();
    writeRoles(folder);
    const member = pc("minh", folder, "publish", person("member"));
    member.skill("x", "Mine.");
    expect((await member.team.sync()).pushed).toBe(0);
    expect(member.team.role()).toBe("follow");
    expect(existsSync(join(folder, "items", "skill", "x.json"))).toBe(false);
    const lead = pc("lan", folder, "publish", person("lead"), { teamSync: "follow" });
    lead.skill("y", "Mine.");
    expect((await lead.team.sync()).pushed).toBe(0);
  });
});

/* ── The ceiling (RL05) ── */

describe("which calls a role may make: one test per row of the matrix (AJ.5)", () => {
  const ext = (command: string) => ({ id: "e1", label: "E", host: "other", command, args: [], env: {}, headers: {}, readTools: [] }) as ExtensionInput;
  /** The refusal per role, or undefined when the role may. */
  async function refusals(method: Method, q: Record<string, unknown> = {}, scope: "ui" | "device" = "ui", have: ExtensionInput[] = []) {
    const folder = tmp("gate");
    writeRoles(folder);
    const out: Record<string, string | undefined> = {};
    for (const who of ["owner", "lead", "member", "viewer"]) {
      const roles = new TeamRoles({ folder: () => folder, account: () => person(who) });
      await roles.refresh();
      try {
        checkRole({ roles, extensions: () => have, teamRole: () => "follow" }, method, q, scope);
        out[who] = undefined;
      } catch (err) {
        expect(err).toMatchObject({ code: "forbidden" });
        out[who] = (err as Error).message;
      }
    }
    return out;
  }
  const all = { owner: undefined, lead: undefined, member: undefined, viewer: undefined };
  const notViewer = { ...all, viewer: "Member only" };
  const leads = { ...all, member: "Lead only", viewer: "Lead only" };

  it("read: everyone", async () => {
    for (const m of ["conversation.events", "knowledge.search", "drawings.list", "changeset.list"] as Method[]) expect(await refusals(m), m).toEqual(all);
  });
  it("propose: not a Viewer", async () => expect(await refusals("batch.start")).toEqual(notViewer));
  it("apply on the own PC: not a Viewer", async () => {
    for (const m of ["changeset.apply", "changeset.applyToCopy", "changeset.undo", "batch.apply"] as Method[]) expect(await refusals(m), m).toEqual(notViewer);
  });
  it("install an add-in: not a Viewer", async () => expect(await refusals("hostAddins.install")).toEqual(notViewer));
  it("add a connector: a Member from the allowed list only", async () => {
    for (const m of ["mcpCatalog.connect", "mcpCatalog.install", "team.addExtension"] as Method[]) expect(await refusals(m), m).toEqual(notViewer);
    for (const m of ["extensions.save", "extensions.test"] as Method[]) expect(await refusals(m, { extension: ext("other.exe") }, "ui", [ext("mine.exe")]), m).toEqual(leads);
    // The keys of one that is here already.
    expect(await refusals("extensions.save", { extension: { ...ext("mine.exe"), env: { KEY: "x" } } }, "ui", [ext("mine.exe")])).toEqual(all);
  });
  it("edit own skills and checks: not a Viewer", async () => {
    for (const m of ["skills.save", "skills.delete", "checks.set"] as Method[]) expect(await refusals(m), m).toEqual(notViewer);
  });
  it("publish for the team: Lead and Owner", async () => {
    expect(await refusals("packs.publish")).toEqual(leads);
    expect(await refusals("team.set", { settings: { role: "publish" } })).toEqual(leads);
    expect(await refusals("team.set", { settings: { role: "follow" } })).toEqual(all);
  });
  it("read the own mail: everyone", async () => expect(await refusals("assistant.outlook.get")).toEqual(all));
  it("approve from the own phone: not a Viewer, who can still deny", async () => {
    expect(await refusals("permission.respond", { decision: "allow_once" }, "device")).toEqual(notViewer);
    expect(await refusals("consent.respond", { decision: "allow_chat" }, "device")).toEqual(notViewer);
    expect(await refusals("permission.respond", { decision: "deny" }, "device")).toEqual(all);
  });
  it("post to a Teams channel: not a Viewer", async () => expect(await refusals("notify.teams.post")).toEqual(notViewer));
  /* Task cards (FT12). */
  it("read cards: everyone, also mark an update read, refresh, and stop or delete what was read of the own mail", async () => {
    for (const m of ["assistant.cards", "assistant.card", "assistant.ask", "assistant.team", "assistant.calendar", "assistant.week", "assistant.scan", "assistant.phone.today", "assistant.sources.forget"] as Method[]) expect(await refusals(m), m).toEqual(all);
    expect(await refusals("assistant.setState", { id: "c", read: true })).toEqual(all);
    expect(await refusals("assistant.outlook.set", { projectId: "p", settings: { enabled: false } })).toEqual(all);
  });
  it("work on cards: not a Viewer", async () => {
    for (const action of ["accept", "start", "done", "dismiss", "reopen"]) expect(await refusals("assistant.setState", { id: "c", action }), action).toEqual(notViewer);
    for (const m of ["assistant.snooze", "assistant.add", "assistant.order", "assistant.correct", "assistant.ack", "assistant.transcript"] as Method[]) expect(await refusals(m), m).toEqual(notViewer);
    for (const m of ["assistant.phone.act", "assistant.phone.add"] as Method[]) expect(await refusals(m, {}, "device"), m).toEqual(notViewer);
  });
  it("give cards to people: Lead and Owner", async () => {
    for (const m of ["assistant.assign", "assistant.assignPreview", "assistant.assignCreate", "assistant.nudge"] as Method[]) expect(await refusals(m), m).toEqual(leads);
  });
  it("change the assistant's sources and zones: Lead and Owner", async () => {
    expect(await refusals("assistant.outlook.set", { projectId: "p", settings: { enabled: true } })).toEqual(leads);
    for (const m of ["assistant.taskSources.set", "assistant.zones.save"] as Method[]) expect(await refusals(m), m).toEqual(leads);
  });
  it("turn on desktop control or web chats in their own settings: not a Viewer, who can still turn off and look", async () => {
    expect(await refusals("desktop.set", { mode: "dry-run" })).toEqual(notViewer);
    expect(await refusals("webConnector.setEnabled", { enabled: true })).toEqual(notViewer);
    for (const [m, q] of [["desktop.set", { mode: "off" }], ["desktop.get", {}], ["webConnector.status", {}]] as const) expect(await refusals(m, q), m).toEqual(all);
  });
  it("without a roles file nothing is refused", async () => {
    const roles = new TeamRoles({ folder: () => tmp("none"), account: () => person("viewer") });
    await roles.refresh();
    for (const m of ["changeset.apply", "packs.publish", "extensions.save", "assistant.assign", "assistant.add", "assistant.zones.save", "desktop.set", "webConnector.setEnabled"] as Method[]) expect(() => checkRole({ roles, extensions: () => [], teamRole: () => "follow" }, m, { extension: ext("x.exe") }, "ui"), m).not.toThrow();
  });
});

describe("roles in the Core", () => {
  let core: Core | undefined;
  let fake: FakeMicrosoft | undefined;
  afterEach(async () => {
    await core?.close();
    await fake?.close();
    core = fake = undefined;
  });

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
    return { call, open };
  }

  /** An external agent that records the access its session gets. */
  function pencil(access: string[]): AgentRuntime {
    return {
      descriptor: { id: "codex", name: "Codex", kind: "acp", caps: { choosesModel: false, tools: false, images: false, reasoning: false }, status: "ready", enabled: true, source: "config" } as AgentDescriptor,
      setEnabled() {
        return this.descriptor;
      },
      async start() {
        return { prompt: async () => ({ finishReason: "stop" }), setAccess: async (a: string) => void access.push(a), close: async () => {} };
      },
    } as AgentRuntime;
  }

  /** A Core signed in as viewer@company.com, whose project folder is the team folder. */
  async function boot(policy: ItPolicy = {}) {
    fake = await startFakeMicrosoft();
    fake.account = { ...fake.account, oid: "oid-viewer", upn: "viewer@company.com" };
    const tools = new ToolHost();
    tools.add(new FilesServer());
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    const access: string[] = [];
    const agents = new AgentRegistry();
    agents.add(pencil(access));
    core = await startCore({ ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:", cliAccess: true }, {
      db: ":memory:", tools, providers, agents, policy, teamAuthor: { user: "lan", machine: "PC" }, assistant: { timer: false },
      microsoft: { authority: fake.authority, graphBase: fake.graph, openUrl: () => true },
    });
    const ui = connect(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
    const cli = connect(`ws://127.0.0.1:${core.port}/ws?token=cli-token`);
    await Promise.all([ui.open, cli.open]);
    const folder = tmp("core");
    const project = await ui.call<{ id: string }>("project.create", { name: "P", rootFolder: folder });
    const signIn = async () => {
      await ui.call("microsoft.setClient", { clientId: fake!.clientId });
      const { authorizeUrl } = await ui.call<{ authorizeUrl: string }>("microsoft.signIn", { open: false });
      const back = new URL((await fetch(authorizeUrl, { redirect: "manual" })).headers.get("location")!);
      await new Promise<void>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port: back.port, path: back.pathname + back.search, headers: { host: `localhost:${back.port}` } }, (res) => res.resume().on("end", () => resolve()));
        req.on("error", reject).end();
      });
    };
    const teamOn = (role: TeamRole = "follow") => ui.call<TeamState>("team.set", { settings: { enabled: true, folder, role } });
    const write = (path: string) => cli.call<{ text: string; isError: boolean }>("tools.call", { toolId: "files__write", args: { path, text: "x" }, projectId: project.id });
    const ask = async () => {
      const c = await ui.call<{ id: string }>("conversation.create", { title: "t", projectId: project.id });
      await ui.call("chat.send", { conversationId: c.id, agentId: "codex", text: "hi" });
      await expect.poll(() => access.length, { timeout: 5000 }).toBeGreaterThan(0);
      return access.splice(0);
    };
    return { ui, cli, folder, project, signIn, teamOn, write, ask };
  }

  it("team.roles: UI token only; follows the sign-in and the file", async () => {
    const { ui, cli, folder, signIn, teamOn } = await boot();
    await expect(cli.call("team.roles")).rejects.toMatchObject({ code: "forbidden" });
    expect(await ui.call("team.roles")).toEqual({ role: "member", teams: [], why: "no-file", inForce: false });
    writeRoles(folder);
    await teamOn();
    expect(await ui.call("team.roles")).toMatchObject({ role: "member", why: "signed-out", inForce: true });
    await signIn();
    expect(await ui.call("team.roles")).toMatchObject({ role: "viewer", why: "viewer", account: { username: "viewer@company.com", objectId: "oid-viewer" } });
    writeRoles(folder, "{ half");
    expect(await ui.call<TeamRolesState>("team.roles")).toMatchObject({ role: "member", why: "bad-file", inForce: false, note: expect.stringContaining("not valid JSON") });
  });

  it("a Viewer's PC only reads, its agents too; the pencil agent keeps a Lead's full access; going back needs no restart", async () => {
    const { ui, folder, signIn, teamOn, write, ask } = await boot();
    await signIn();
    await teamOn();
    expect(await ask()).toEqual(["full"]);
    expect(await write("a.txt")).toMatchObject({ isError: false });
    writeRoles(folder);
    await ui.call("team.roles");
    const r = await write("b.txt");
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining("Member only") });
    expect(existsSync(join(folder, "b.txt"))).toBe(false);
    // External agents need a Member (FT12); a Viewer's cap on them is tested with a project's viewer below.
    expect(core!.features.on("externalAgents")).toBe(false);
    await expect(ui.call("changeset.apply", { changeSetId: "none" })).rejects.toMatchObject({ code: "forbidden", message: "Member only" });
    await expect(ui.call("permissions.setMode", { mode: "auto" })).rejects.toThrow("Member only");
    // The same person as a Lead: today's behaviour, but an agent never writes the roles file.
    writeRoles(folder, { ...ROLES, viewers: [], teams: { mep: { leads: ["oid-viewer"] } } });
    expect(await ui.call("team.roles")).toMatchObject({ role: "lead", teams: ["mep"] });
    expect(await ask()).toEqual(["full"]);
    expect((await write("c.txt")).isError).toBe(false);
    expect(await write("roles/roles.json")).toMatchObject({ isError: true, text: expect.stringContaining("Owner only") });
    rmSync(join(folder, "roles"), { recursive: true });
    expect(await ui.call("team.roles")).toMatchObject({ why: "no-file", inForce: false });
    // No file yet: an agent still cannot make one, or it would name its person the Owner.
    expect(await write("roles/roles.json")).toMatchObject({ isError: true, text: expect.stringContaining("Owner only") });
    expect(existsSync(join(folder, "roles", "roles.json"))).toBe(false);
    expect((await write("d.txt")).isError).toBe(false);
  });

  it("a project's viewer only reads in that project, and no agent writes the project file, in Auto neither (RL07)", async () => {
    const { ui, folder, signIn, teamOn, write, ask } = await boot();
    await signIn();
    writeRoles(folder, { ...ROLES, viewers: [] });
    await teamOn();
    await ui.call("team.roles");
    await ui.call("permissions.setMode", { mode: "auto" });
    expect(await write("a.txt")).toMatchObject({ isError: false });
    expect(await write(".t3lab/project.json")).toMatchObject({ isError: true, text: expect.stringContaining("Protected path") });
    expect(existsSync(join(folder, ".t3lab", "project.json"))).toBe(false);
    mkdirSync(join(folder, ".t3lab"), { recursive: true });
    writeFileSync(join(folder, ".t3lab", "project.json"), JSON.stringify({ people: { viewers: ["viewer@company.com"] } }));
    expect(await write("b.txt")).toMatchObject({ isError: true, text: expect.stringContaining("Member only") });
    expect(existsSync(join(folder, "b.txt"))).toBe(false);
    expect(await ask()).toEqual(["ask"]);
  });

  it("a Viewer reads cards only and has no desktop control; a Lead assigns and may turn it on; a project narrows a Lead (FT12)", async () => {
    const { ui, folder, project, signIn, teamOn } = await boot();
    await signIn();
    await teamOn();
    const { cardIds } = await ui.call<{ cardIds: string[] }>("assistant.add", { projectId: project.id, text: "Check the riser on L03 tomorrow" });
    const id = cardIds[0]!;
    const memberOnly = { code: "forbidden", message: "Member only" };
    const row = async (f: FeatureId) => (await ui.call<FeaturesState>("features.get")).features.find((r) => r.id === f)!;
    writeRoles(folder);
    await ui.call("team.roles");
    await expect(ui.call("assistant.assign", { id, name: "Minh" })).rejects.toMatchObject({ code: "forbidden", message: "Lead only" });
    await expect(ui.call("assistant.setState", { id, action: "accept" })).rejects.toMatchObject(memberOnly);
    expect(await ui.call("assistant.card", { id })).toMatchObject({ card: { id } });
    expect(await row("desktopControl")).toMatchObject({ on: false, lockedBy: "role", minRole: "member" });
    await expect(ui.call("features.set", { id: "desktopControl", on: true })).rejects.toMatchObject(memberOnly);
    await expect(ui.call("desktop.set", { mode: "live" })).rejects.toMatchObject(memberOnly);
    await expect(ui.call("userTools.save", {})).rejects.toMatchObject(memberOnly);
    // Team sync carries the roles file, so its row tells the truth: on, and no lock.
    expect(await row("teamSync")).toEqual({ id: "teamSync", on: true, user: true });

    writeRoles(folder, { ...ROLES, viewers: [], teams: { mep: { leads: ["viewer@company.com"] } } });
    await ui.call("team.roles");
    expect(await ui.call("assistant.assign", { id, name: "Minh" })).toBeDefined();
    await ui.call("features.set", { id: "desktopControl", on: true });
    expect(await row("desktopControl")).toEqual({ id: "desktopControl", on: true, user: true });

    mkdirSync(join(folder, ".t3lab"), { recursive: true });
    writeFileSync(join(folder, ".t3lab", "project.json"), JSON.stringify({ people: { viewers: ["viewer@company.com"] } }));
    await expect(ui.call("assistant.setState", { id, action: "accept" })).rejects.toMatchObject(memberOnly);
    await expect(ui.call("assistant.add", { projectId: project.id, text: "Another one" })).rejects.toMatchObject(memberOnly);
  });

  it("the Owner's off list holds for the whole team, the Owner too, and lifts with the file (FT12)", async () => {
    const { ui, folder, project, signIn, teamOn } = await boot();
    await signIn();
    await ui.call("features.set", { id: "desktopControl", on: true });
    const off = { code: "forbidden", message: "Turned off for the team by its Owner." };
    const row = async (f: FeatureId) => (await ui.call<FeaturesState>("features.get")).features.find((r) => r.id === f)!;
    writeRoles(folder, { ...ROLES, viewers: [], owners: ["viewer@company.com"], features: { disable: ["assistant", "schedules", "desktopControl", "teamSync", "phones", "someday"] } });
    await teamOn();
    expect(await ui.call("team.roles")).toMatchObject({ role: "owner", inForce: true });
    expect(await row("schedules")).toEqual({ id: "schedules", on: false, lockedBy: "role" });
    await expect(ui.call("schedules.runNow", {})).rejects.toMatchObject(off);
    await expect(ui.call("features.set", { id: "schedules", on: true })).rejects.toMatchObject(off);
    await expect(ui.call("assistant.cards", { projectId: project.id })).rejects.toMatchObject(off);
    expect(core!.assistant.isOn()).toBe(false);
    expect(core!.desktopControl.effective()).toBe("off");
    // Kept by their own settings, which this list does not hold: not shown as off while they run.
    expect(await row("teamSync")).toEqual({ id: "teamSync", on: true, user: true });
    expect((await row("phones")).lockedBy).toBeUndefined();
    rmSync(join(folder, "roles"), { recursive: true });
    await ui.call("team.roles");
    expect(await ui.call("assistant.cards", { projectId: project.id })).toBeDefined();
    expect(core!.assistant.isOn()).toBe(true);
    expect(await row("desktopControl")).toEqual({ id: "desktopControl", on: true, user: true });
  });

  it("a feature the IT policy turned off stays the policy's, for the Owner too (FT12)", async () => {
    const { ui, folder, signIn, teamOn } = await boot({ desktopControl: "off" });
    await signIn();
    writeRoles(folder, { ...ROLES, viewers: [], owners: ["viewer@company.com"], features: { disable: ["desktopControl"] } });
    await teamOn();
    await expect(ui.call("features.set", { id: "desktopControl", on: true })).rejects.toMatchObject({ code: "forbidden", message: POLICY_OFF_MESSAGE });
    expect(resolveFeature("desktopControl", { policy: { desktopControl: "off" }, role: "owner", team: ["desktopControl"], user: { desktopControl: true } }).lockedBy).toBe("policy");
  });

  it("a Member cannot turn Publish on or add a connector off the list, and an agent's token cannot do either", async () => {
    const { ui, cli, folder, teamOn } = await boot();
    writeRoles(folder);
    await teamOn();
    await expect(teamOn("publish")).rejects.toMatchObject({ code: "forbidden", message: "Lead only" });
    const extension = { id: "x", label: "X", host: "other", command: "x.exe" };
    await expect(ui.call("extensions.save", { extension })).rejects.toMatchObject({ code: "forbidden", message: "Lead only" });
    for (const [m, q] of [["team.set", { settings: {} }], ["extensions.save", { extension }], ["mcpCatalog.connect", { id: "x" }], ["hostAddins.install", { id: "revit" }], ["skills.save", {}], ["packs.publish", {}], ["changeset.apply", { changeSetId: "x" }], ["permission.respond", {}], ["notify.teams.post", {}]] as const)
      await expect(cli.call(m, q), m).rejects.toMatchObject({ code: "forbidden" });
  });

  it("the IT policy wins over a role: a Lead stays capped", async () => {
    const { ui, cli, folder, signIn, teamOn, write } = await boot({ maxMode: "read-only", teamSync: "follow" });
    await signIn();
    writeRoles(folder, { ...ROLES, viewers: [], owners: ["viewer@company.com"] });
    const s = await teamOn("publish");
    expect(s.role).toBe("follow");
    expect(await ui.call("team.roles")).toMatchObject({ role: "owner", inForce: true });
    expect(await write("a.txt")).toMatchObject({ isError: true, text: expect.stringContaining("your organization's policy") });
    void cli;
  });
});

describe("the project's people in the Core (RL07)", () => {
  const people = (leads: string[] = [], viewers: string[] = []) => ({ leads, viewers, applyNeeds: "self" as const });

  it("narrows the role in that project only, and gates a change of the people", async () => {
    const folder = tmp("folder");
    writeRoles(folder);
    const blocks: Record<string, ReturnType<typeof people>> = { quiet: people([], ["oid-member"]), other: people(["oid-else"]) };
    const roles = new TeamRoles({ folder: () => folder, account: () => person("member"), projectPeople: (id) => blocks[id] });
    await roles.refresh();
    expect([roles.mine("quiet").role, roles.mine("other").role, roles.mine().role]).toEqual(["viewer", "member", "member"]);
    const lead = new TeamRoles({ folder: () => folder, account: () => person("lead"), projectPeople: (id) => blocks[id] });
    await lead.refresh();
    expect([lead.mine("other").role, lead.mine("none").role]).toEqual(["member", "lead"]);
    const gate = (r: TeamRoles, method: Method, q: Record<string, unknown>) =>
      checkRole({ roles: r, extensions: () => [], teamRole: () => "follow", projectOfChangeSet: () => "quiet", projectPeople: (id) => blocks[id] }, method, q, "ui");
    expect(() => gate(roles, "changeset.apply", { changeSetId: "s" })).toThrow("Member only");
    const write = (projectId: string, p?: unknown) => ({ projectId, file: { version: 1, ...(p ? { people: p } : {}) } });
    expect(() => gate(roles, "projectFile.write", write("p"))).not.toThrow();
    expect(() => gate(roles, "projectFile.write", write("other", blocks.other))).not.toThrow();
    // The same people in another spelling is no change of people.
    expect(() => gate(roles, "projectFile.write", write("other", { leads: [" OID-Else "] }))).not.toThrow();
    expect(() => gate(roles, "projectFile.write", write("p", { leads: [], viewers: [] }))).not.toThrow();
    expect(() => gate(roles, "projectFile.write", write("p", people(["oid-member"])))).toThrow("Lead only");
    expect(() => gate(lead, "projectFile.write", write("p", people(["oid-lead"])))).not.toThrow();
    expect(() => gate(lead, "projectFile.write", write("other", people(["oid-lead"])))).toThrow("Lead only");
  });
});

describe("changing a role from the People list (RL10)", () => {
  it("the Owner writes the file; a Lead cannot; no file cannot be changed", async () => {
    const folder = tmp("folder");
    writeRoles(folder);
    const boss = pc("boss", folder, "follow", person("owner"));
    await boss.roles.setPerson({ who: "new@company.com", role: "lead", team: "arc" });
    expect(JSON.parse(readFileSync(join(folder, "roles", "roles.json"), "utf8")).teams.arc.leads).toEqual(["new@company.com"]);
    expect(boss.roles.state().people).toContainEqual({ who: "new@company.com", role: "lead", teams: ["arc"] });
    const lead = pc("lan", folder, "follow", person("lead"));
    await expect(lead.roles.setPerson({ who: "lead@company.com", role: "owner" })).rejects.toThrow("Owner only");
    const none = pc("minh", tmp("empty"), "follow", person("owner"));
    await expect(none.roles.setPerson({ who: "a@company.com", role: "viewer" })).rejects.toThrow("Owner only");
  });
});
