/**
 * Agent teams, store, service and template (roadmap/n-agent-teams-plan.md N01b): the file round
 * trip, a broken file, each validation error of agentTeams.save, a Google sign-in agent refused, a
 * missing agent tolerated, and the BIM template (five presets and a team, twice).
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_TEAM_LIMITS, AGENT_TEAM_TEMPLATES, type AgentDescriptor, type AgentPreset, type AgentTeamInput } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { AgentTeamError, AgentTeamService, teamIdFor } from "../src/agentTeams/service.js";
import { AgentTeamStore } from "../src/agentTeams/store.js";
import { fromTemplate, templatePresetId } from "../src/agentTeams/template.js";

const desc = (id: string, over: Partial<AgentDescriptor> = {}): AgentDescriptor => ({
  id,
  name: id,
  kind: "acp",
  caps: { choosesModel: false, tools: true, images: false, reasoning: false },
  status: "ready",
  ...over,
});

function setup(file?: string) {
  const agents = new Map<string, AgentDescriptor>([
    ["native", desc("native", { name: "Assistant", kind: "native", caps: { choosesModel: true, tools: true, images: true, reasoning: true } })],
    ["codex", desc("codex", { name: "Codex" })],
    ["claude", desc("claude", { name: "Claude Code" })],
    ["gemini", desc("gemini", { name: "Gemini CLI", googleLogin: true })],
    ["off", desc("off", { name: "Offline agent", status: "unavailable", detail: "Not installed" })],
  ]);
  const presets = new Map<string, AgentPreset>();
  const store = new AgentTeamStore(file);
  const service = new AgentTeamService({ store, agent: (id) => agents.get(id), preset: (id) => presets.get(id), hasAccount: (id) => id === "mock" });
  return { agents, presets, store, service };
}

const two = (over: Partial<AgentTeamInput> = {}): AgentTeamInput => ({
  name: "Review",
  leadAgentId: "native",
  members: [
    { agentId: "native", role: "Lead" },
    { agentId: "codex", role: "Coder", brief: "Writes code." },
  ],
  ...over,
});

const err = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as AgentTeamError;
  }
  throw new Error("did not throw");
};

describe("AgentTeamStore", () => {
  const tmp = () => join(mkdtempSync(join(tmpdir(), "t3-teams-")), "agent-teams.json");

  it("round trip: a saved team is there after a restart, with its revision and members", () => {
    const file = tmp();
    const a = setup(file);
    const saved = a.service.save(two());
    expect(saved).toMatchObject({ id: "team-review", origin: "user", revision: 1, usable: true, maxParallel: AGENT_TEAM_LIMITS.maxParallelDefault });
    const edited = a.service.save({ ...two({ name: "Review 2" }), id: "team-review" });
    expect(edited).toMatchObject({ id: "team-review", revision: 2, createdAt: saved.createdAt });
    const b = setup(file);
    expect(b.service.list().map((t) => [t.id, t.name, t.revision])).toEqual([["team-review", "Review 2", 2]]);
    expect(JSON.parse(readFileSync(file, "utf8")).teams).toHaveLength(1);
    expect(b.service.remove("team-review")).toEqual({ ok: true, chats: 0 });
    expect(b.service.remove("team-review")).toEqual({ ok: false, chats: 0 });
    expect(setup(file).service.list()).toEqual([]);
  });

  it("memory only without a file", () => {
    const a = setup();
    a.service.save(two());
    expect(a.service.list()).toHaveLength(1);
  });

  it("a broken file starts empty and is left as it is until the next save", () => {
    const file = tmp();
    writeFileSync(file, "{ not json");
    const a = setup(file);
    expect(a.store.loadError).toMatch(/agent-teams.json was not loaded/);
    expect(a.service.list()).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe("{ not json");
    a.service.save(two());
    expect(JSON.parse(readFileSync(file, "utf8")).teams).toHaveLength(1);
    expect(a.store.loadError).toBeUndefined();
  });

  it("a broken entry is skipped and the others load; a missing file is no error", () => {
    const file = tmp();
    const a = setup(file);
    expect(a.store.loadError).toBeUndefined();
    a.service.save(two());
    const raw = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ teams: [{ id: "team-bad", name: "Bad" }, ...raw.teams, "nonsense"] }));
    expect(setup(file).service.list().map((t) => t.id)).toEqual(["team-review"]);
  });
});

describe("AgentTeamService.save: validation", () => {
  it("an unknown id is not_found; a new team over the limit is refused", () => {
    const { service } = setup();
    expect(err(() => service.save({ ...two(), id: "team-nope" }))).toMatchObject({ code: "not_found", message: "Team not found" });
    for (let i = 0; i < AGENT_TEAM_LIMITS.teams; i++) service.save(two({ name: `T${i}` }));
    expect(err(() => service.save(two({ name: "One more" })))).toMatchObject({ code: "bad_request", message: "At most 50 teams." });
    // An edit of a saved team is still allowed at the limit.
    expect(service.save({ ...two({ name: "Renamed" }), id: "team-t0" }).revision).toBe(2);
  });

  it("an unknown agent is not_found", () => {
    const { service } = setup();
    expect(err(() => service.save(two({ members: [{ agentId: "native", role: "Lead" }, { agentId: "ghost", role: "X" }] })))).toMatchObject({ code: "not_found", message: "Unknown agent: ghost" });
  });

  it("a Google sign-in agent is refused, as a member or as the lead", () => {
    const { service } = setup();
    const msg = "Gemini CLI signs in with a Google account and cannot be in a team.";
    expect(err(() => service.save(two({ members: [{ agentId: "native", role: "Lead" }, { agentId: "gemini", role: "X" }] })))).toMatchObject({ code: "bad_request", message: msg });
    expect(err(() => service.save(two({ leadAgentId: "gemini", members: [{ agentId: "gemini", role: "Lead" }, { agentId: "native", role: "X" }] })))).toMatchObject({ code: "bad_request", message: msg });
  });

  it("the lead must be a member; an agent can be in a team once", () => {
    const { service } = setup();
    expect(err(() => service.save(two({ leadAgentId: "claude" }))).message).toMatch(/The lead must be one of the members\./);
    expect(err(() => service.save(two({ members: [{ agentId: "native", role: "A" }, { agentId: "native", role: "B" }] }))).message).toMatch(/An agent can be in a team once\./);
    expect(err(() => service.save(two({ members: [{ agentId: "native", role: "A" }] }))).code).toBe("bad_request");
  });

  it("a model only on the Assistant, and its account must exist", () => {
    const { service } = setup();
    const withModel = (agentId: string, accountId: string) => two({ members: [{ agentId: "native", role: "Lead", ...(agentId === "native" ? { model: { accountId, model: "m" } } : {}) }, { agentId: "codex", role: "Coder", ...(agentId === "codex" ? { model: { accountId, model: "m" } } : {}) }] });
    expect(err(() => service.save(withModel("codex", "mock")))).toMatchObject({ code: "bad_request", message: "Codex has its own model; a model can be set only for the Assistant." });
    expect(err(() => service.save(withModel("native", "nope")))).toMatchObject({ code: "not_found", message: "Unknown provider account: nope" });
    const ok = service.save(withModel("native", "mock"));
    expect(ok.members[0]).toMatchObject({ modelLabel: "m", model: { accountId: "mock", model: "m" } });
  });

  it("ids: a slug of the name, then -2, -3 when taken", () => {
    const { service } = setup();
    expect([service.save(two()).id, service.save(two()).id, service.save(two()).id]).toEqual(["team-review", "team-review-2", "team-review-3"]);
    expect(teamIdFor("Đội BIM!!", () => false)).toBe("team-doi-bim");
    expect(teamIdFor("***", () => false)).toBe("team-team");
  });
});

describe("AgentTeamService: live member info", () => {
  it("a missing agent is tolerated and reported; the team is not usable when the lead is missing", () => {
    const a = setup();
    a.service.save(two());
    a.agents.delete("codex");
    const [t] = a.service.list();
    expect(t!.usable).toBe(true);
    expect(t!.members[1]).toMatchObject({ name: "codex", ready: false, problem: "missing", detail: "Missing agent", isLead: false });
    a.agents.delete("native");
    const [u] = a.service.list();
    expect(u).toMatchObject({ usable: false, problem: "The lead native is missing." });
    expect(u!.members[0]).toMatchObject({ problem: "missing", isLead: true });
  });

  it("an unavailable, a managed and a Google sign-in agent are problems; a ready one has none", () => {
    const a = setup();
    a.service.save(two({ members: [{ agentId: "native", role: "Lead" }, { agentId: "off", role: "X" }] }));
    expect(a.service.list()[0]!.members[1]).toMatchObject({ ready: false, problem: "unavailable", detail: "Not installed" });
    a.agents.set("off", desc("off", { name: "Offline agent", status: "unavailable", managed: true, detail: "Turned off by your organization's policy." }));
    expect(a.service.list()[0]!.members[1]!.problem).toBe("policy");
    a.agents.set("off", desc("off", { googleLogin: true }));
    expect(a.service.list()[0]!.members[1]!.problem).toBe("google_login");
    a.agents.set("off", desc("off", { delegatable: false }));
    expect(a.service.list()[0]!.members[1]!.problem).toBe("not_delegatable");
    a.agents.set("off", desc("off"));
    expect(a.service.list()[0]!.members[1]).toMatchObject({ ready: true, kind: "acp" });
    expect(a.service.list()[0]!.members[1]!.problem).toBeUndefined();
  });

  it("an unavailable lead makes the team not usable; the list is sorted by name", () => {
    const a = setup();
    a.service.save(two({ name: "Zed", leadAgentId: "off", members: [{ agentId: "off", role: "Lead" }, { agentId: "native", role: "X" }] }));
    a.service.save(two({ name: "Alpha" }));
    const list = a.service.list();
    expect(list.map((t) => t.name)).toEqual(["Alpha", "Zed"]);
    expect(list[1]).toMatchObject({ usable: false, problem: "The lead Offline agent cannot run: Not installed." });
  });

  it("the model label is the member's model, the preset's fixed model, or Auto", () => {
    const a = setup();
    a.agents.set("preset-a", desc("preset-a", { kind: "native" }));
    a.agents.set("preset-b", desc("preset-b", { kind: "native" }));
    a.presets.set("preset-a", { id: "preset-a", name: "A", description: "", modelMode: "fixed", accountId: "mock", model: "fixed-model", reasoning: "off", instructions: "", tools: { mode: "all", servers: [], tools: [], readOnly: false }, knowledge: { mode: "all", kbIds: [] } });
    a.presets.set("preset-b", { id: "preset-b", name: "B", description: "", modelMode: "auto", reasoning: "off", instructions: "", tools: { mode: "all", servers: [], tools: [], readOnly: false }, knowledge: { mode: "all", kbIds: [] } } as AgentPreset);
    a.service.save(two({ members: [{ agentId: "preset-a", role: "A" }, { agentId: "preset-b", role: "B" }], leadAgentId: "preset-a" }));
    expect(a.service.list()[0]!.members.map((m) => m.modelLabel)).toEqual(["fixed-model", "Auto"]);
  });
});

describe("fromTemplate (BIM coordination)", () => {
  const MODELS = ["m1", "m2"];
  function tpl() {
    const a = setup();
    const saved: AgentPreset[] = [];
    const deps = {
      service: a.service,
      models: async (id: string) => (id === "mock" ? MODELS : undefined),
      getPreset: (id: string) => a.presets.get(id),
      hasAgent: (id: string) => a.agents.has(id),
      savePreset: async (p: AgentPreset) => {
        const full = { ...p, updatedAt: new Date().toISOString() };
        a.presets.set(p.id, full);
        a.agents.set(p.id, desc(p.id, { name: p.name, kind: "native" }));
        saved.push(full);
        return full;
      },
    };
    return { ...a, deps, saved };
  }

  it("makes five presets and a team with the coordinator as lead, on the user's model", async () => {
    const t = tpl();
    const r = await fromTemplate(t.deps, { templateId: "bim-coordination", accountId: "mock", model: "m1" });
    expect(r.presets.map((p) => p.id)).toEqual(["preset-team-bim-coordinator", "preset-team-bim-clash", "preset-team-bim-naming", "preset-team-bim-schedule-qa", "preset-team-bim-spec-reader"]);
    expect(r.presets.every((p) => p.accountId === "mock" && p.model === "m1" && p.modelMode === "fixed")).toBe(true);
    expect(r.presets[1]!.tools.readOnly).toBe(true);
    expect(r.presets[0]!.tools.readOnly).toBe(false);
    expect(r.team).toMatchObject({ id: "team-bim-coordination", name: "BIM coordination", origin: "template", templateId: "bim-coordination", revision: 1, leadAgentId: "preset-team-bim-coordinator", usable: true });
    expect(r.team.members.map((m) => m.role)).toEqual(AGENT_TEAM_TEMPLATES[0]!.members.map((m) => m.role));
    expect(r.team.members.map((m) => m.isLead)).toEqual([true, false, false, false, false]);
    expect(templatePresetId("bim-coordination", "naming")).toBe("preset-team-bim-naming");
  });

  it("can run twice: the presets are updated (kept settings stay, model changes) and a second team is saved", async () => {
    const t = tpl();
    await fromTemplate(t.deps, { templateId: "bim-coordination", accountId: "mock", model: "m1" });
    const mine = t.presets.get("preset-team-bim-clash")!;
    t.presets.set(mine.id, { ...mine, reasoning: "high", maxSteps: 7, tools: { mode: "only", servers: ["revit"], tools: [], readOnly: true } });
    const r = await fromTemplate(t.deps, { templateId: "bim-coordination", accountId: "mock", model: "m2", name: "Second" });
    expect(t.saved).toHaveLength(10);
    expect(t.presets.size).toBe(5);
    const clash = t.presets.get("preset-team-bim-clash")!;
    expect(clash).toMatchObject({ model: "m2", reasoning: "high", maxSteps: 7, tools: { mode: "only", servers: ["revit"] } });
    expect(r.team).toMatchObject({ id: "team-bim-coordination-2", name: "Second" });
    expect(t.service.list().map((x) => x.id).sort()).toEqual(["team-bim-coordination", "team-bim-coordination-2"]);
  });

  it("refuses an unknown template, an unknown account and a model not in the live list; nothing is saved", async () => {
    const t = tpl();
    const code = async (q: { templateId: string; accountId: string; model: string }) => (await fromTemplate(t.deps, q).catch((e) => e)) as AgentTeamError;
    expect(await code({ templateId: "nope", accountId: "mock", model: "m1" })).toMatchObject({ code: "not_found", message: "Unknown template" });
    expect(await code({ templateId: "bim-coordination", accountId: "zzz", model: "m1" })).toMatchObject({ code: "not_found", message: "Unknown provider account: zzz" });
    expect(await code({ templateId: "bim-coordination", accountId: "mock", model: "gpt-nothing" })).toMatchObject({ code: "bad_request", message: 'The model "gpt-nothing" is not in the model list of this account. Pick one from the list.' });
    expect(t.saved).toHaveLength(0);
    expect(t.service.list()).toEqual([]);
  });

  it("a preset id used by another kind of agent refuses the whole template and saves nothing", async () => {
    const t = tpl();
    t.agents.set("preset-team-bim-spec-reader", desc("preset-team-bim-spec-reader", { name: "Something else" }));
    const e = (await fromTemplate(t.deps, { templateId: "bim-coordination", accountId: "mock", model: "m1" }).catch((x) => x)) as AgentTeamError;
    expect(e).toMatchObject({ code: "bad_request", message: 'The id "preset-team-bim-spec-reader" is already used by another agent' });
    expect(t.saved).toHaveLength(0);
    expect(t.service.list()).toEqual([]);
  });
});
