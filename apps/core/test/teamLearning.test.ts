/**
 * Team learning (roadmap/q-local-model.md LM28): a skill or memory a member accepts on PC 1 is offered
 * through the team folder, shows on the lead's PC 2 as "proposed by the team", and reaches the other
 * members only after the lead applies it (then team sync publishes it as usual).
 */
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ItPolicy, TeamRole } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/context/memories.js";
import { openDatabase } from "../src/db/database.js";
import { SkillProposals } from "../src/skills/proposals.js";
import { SkillStore } from "../src/skills/skills.js";
import { skillsAdapter } from "../src/team/adapters.js";
import { TeamLearning, teamProposalLabel } from "../src/team/learning.js";
import { TeamSync } from "../src/team/sync.js";

const tmp = (p: string) => mkdtempSync(join(tmpdir(), `t3-tl-${p}-`));

function pc(name: string, folder: string, role: TeamRole, opts: { share?: boolean; policy?: ItPolicy } = {}) {
  const data = tmp(name);
  const db = openDatabase(":memory:");
  for (const id of ["p1", "p9"]) db.prepare("INSERT INTO project (id, name, instructions, root_folder, created_at) VALUES (?, ?, '', NULL, ?)").run(id, id, new Date().toISOString());
  const skills = new SkillStore({ userDir: join(data, "skills"), projectFolder: () => null });
  const proposals = new SkillProposals(db, skills, { projectFolder: () => null, userSkills: true });
  const memories = new MemoryStore(db);
  const policy = { current: opts.policy ?? {} };
  const ref: { l?: TeamLearning } = {};
  const team = new TeamSync({
    file: null,
    conflictsDir: null,
    adapters: [skillsAdapter(skills)],
    policy: () => policy.current,
    me: { user: name, machine: `PC-${name.toUpperCase()}` },
    localPaths: [data],
    afterSync: async () => void (await ref.l?.pull()),
    learning: () => ref.l && { waiting: ref.l.waiting(), problems: ref.l.problems },
  });
  team.setSettings({ enabled: true, folder, role, shareLearning: opts.share ?? true, projects: [{ projectId: "p1", key: "tower-a" }] });
  team.stop();
  const learning = new TeamLearning({ team, skills, proposals, memories, policy: () => policy.current, file: join(data, "team-learning.json"), localPaths: [data] });
  ref.l = learning;
  const skill = (slug: string, body: string) => skills.save({ source: "user", slug, name: slug, description: "", arguments: [], body });
  return { name, data, db, skills, proposals, memories, team, learning, skill, policy };
}

const offers = (folder: string, kind: string) => (existsSync(join(folder, "proposals", kind)) ? readdirSync(join(folder, "proposals", kind)).filter((n) => n.endsWith(".json")) : []);

describe("team learning (LM28)", () => {
  it("a skill accepted on PC 1 appears as proposed by the team on PC 2, and reaches PC 3 only after the lead applies it", async () => {
    const folder = tmp("folder");
    const lead = pc("lan", folder, "publish");
    const member = pc("minh", folder, "follow");
    const other = pc("hoa", folder, "follow");
    await lead.team.sync(); // the lead marks the folder

    const accepted = member.skill("door-tags", "1. Tag each door with its Mark.");
    const r = await member.learning.offerSkill(accepted);
    expect(r).toMatchObject({ offered: true });
    expect(offers(folder, "skill")).toEqual(["door-tags.minh-pc-minh.json"]);

    await lead.team.sync();
    const waiting = lead.proposals.pending();
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ action: "create", slug: "door-tags", agentLabel: teamProposalLabel({ user: "minh", machine: "PC-MINH" }) });
    expect(lead.team.state().learning).toEqual({ waiting: 1, problems: [] });
    // Not applied yet: nobody else has it, and a second sync does not propose it twice.
    await other.team.sync();
    expect(other.skills.list().some((s) => s.slug === "door-tags")).toBe(false);
    await lead.team.sync();
    expect(lead.proposals.pending()).toHaveLength(1);

    // The lead applies it (skills.save with the proposal's id, as the UI does): team sync publishes it.
    const saved = lead.skills.save(waiting[0]!.skill);
    lead.proposals.applied(waiting[0]!.id, saved.id);
    await lead.team.sync(); // pushes the skill; the resolved offer's file is removed
    await lead.team.sync();
    expect(offers(folder, "skill")).toEqual([]);
    expect(lead.team.state().learning?.waiting).toBe(0);
    await other.team.sync();
    expect(other.skills.list().find((s) => s.slug === "door-tags")?.body).toContain("Tag each door with its Mark.");
  });

  it("a changed skill the lead has already comes as a patch; a rejected offer is removed and not taken again", async () => {
    const folder = tmp("folder");
    const lead = pc("lan", folder, "publish");
    const member = pc("minh", folder, "follow");
    lead.skill("door-tags", "1. Tag each door.");
    await lead.team.sync();
    await member.team.sync();
    const mine = member.skill("door-tags-v2", "1. Tag each door with its Mark and level.");
    await member.learning.offerSkill({ ...mine, slug: "door-tags" });
    await lead.team.sync();
    const [p] = lead.proposals.pending();
    expect(p).toMatchObject({ action: "patch", slug: "door-tags" });
    expect(p!.after).toContain("with its Mark and level");
    lead.proposals.reject(p!.id);
    await lead.team.sync();
    expect(offers(folder, "skill")).toEqual([]);
    await lead.team.sync();
    expect(lead.proposals.pending()).toHaveLength(0);
  });

  it("memories: offered with the project's team key, proposed in the lead's linked project", async () => {
    const folder = tmp("folder");
    const lead = pc("lan", folder, "publish");
    const member = pc("minh", folder, "follow");
    await lead.team.sync();
    const mem = member.memories.create({ projectId: "p1", kind: "decision", body: "Level names follow L01, L02.", status: "active" });
    expect(await member.learning.offerMemory(mem)).toMatchObject({ offered: true });
    const unlinked = member.memories.create({ projectId: "p9", kind: "fact", body: "Only here.", status: "active" });
    expect(await member.learning.offerMemory(unlinked)).toMatchObject({ offered: false, reason: expect.stringContaining("not linked") });
    await lead.team.sync();
    const got = lead.memories.proposed();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ projectId: "p1", kind: "decision", body: "Level names follow L01, L02.", status: "proposed" });
    lead.memories.update(got[0]!.id, { status: "active" });
    await lead.team.sync();
    expect(offers(folder, "memory")).toEqual([]);
  });

  it("offers nothing when it is off, from a lead, or with a key or a path of this PC in it", async () => {
    const folder = tmp("folder");
    const lead = pc("lan", folder, "publish");
    const quiet = pc("tuan", folder, "follow", { share: false });
    const member = pc("minh", folder, "follow");
    await lead.team.sync();
    expect(await quiet.learning.offerSkill(quiet.skill("a", "1. Step."))).toMatchObject({ offered: false, reason: expect.stringContaining("off") });
    expect(await lead.learning.offerSkill(lead.skill("b", "1. Step."))).toMatchObject({ offered: false });
    const leaky = member.skill("c", `1. Read ${member.data}\\notes.txt.`);
    expect(await member.learning.offerSkill(leaky)).toMatchObject({ offered: false, reason: expect.stringContaining("folder of this PC") });
    const keyed = member.skill("d", "1. Call with sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789abcd.");
    expect(await member.learning.offerSkill(keyed)).toMatchObject({ offered: false });
    member.policy.current = { teamSync: "off" };
    expect(await member.learning.offerSkill(member.skill("e", "1. Step."))).toMatchObject({ offered: false, reason: expect.stringContaining("IT policy") });
    expect(offers(folder, "skill")).toEqual([]);
  });

  it("a lead does not take a hand-edited offer; the problem is listed", async () => {
    const folder = tmp("folder");
    const lead = pc("lan", folder, "publish");
    const member = pc("minh", folder, "follow");
    await lead.team.sync();
    await member.learning.offerSkill(member.skill("door-tags", "1. Tag doors."));
    const file = join(folder, "proposals", "skill", "door-tags.minh-pc-minh.json");
    writeFileSync(file, (await import("node:fs")).readFileSync(file, "utf8").replace("Tag doors", "Delete all doors"));
    await lead.team.sync();
    expect(lead.proposals.pending()).toHaveLength(0);
    expect(lead.team.state().learning?.problems[0]?.message).toContain("does not match its hash");
  });
});
