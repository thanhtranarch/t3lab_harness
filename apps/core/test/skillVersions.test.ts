/**
 * Refine a skill while in use (roadmap/q-local-model.md Q.7.1, LM24): the version store, applying a
 * patch, roll back, a read-only skill shared from the team, and that nothing is applied without the
 * user (a correction only yields a proposal; skills.save with its id is the user's click).
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SKILL_REFINE_LABEL, refineRunKey, type Actor, type AuditListRow, type ServerMessage, type Skill, type SkillProposal, type SkillProposedPayload, type SkillRefineCandidate, type SkillVersion } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { SkillProposals } from "../src/skills/proposals.js";
import { skillsUsedInRun } from "../src/skills/refine.js";
import { SkillStore } from "../src/skills/skills.js";
import { SHARED_SKILL_MESSAGE, SkillVersions } from "../src/skills/versions.js";
import { skillsAdapter } from "../src/team/adapters.js";
import { TeamSync } from "../src/team/sync.js";
import { ToolHost } from "../src/tools/host.js";

const AGENT: Actor = { kind: "agent", id: "native", label: "Assistant" };
const FILE = "---\nname: \"Door tags\"\ndescription: \"Tags doors\"\n---\n\n1. Query the doors of the active view.\n2. Tag each door with its Mark.\n";

function setup() {
  const userDir = mkdtempSync(join(tmpdir(), "t3-skv-"));
  writeFileSync(join(userDir, "door-tags.md"), FILE);
  const db = openDatabase(":memory:");
  const skills = new SkillStore({ userDir, projectFolder: () => null });
  const proposals = new SkillProposals(db, skills, { projectFolder: () => null, userSkills: true });
  const versions = new SkillVersions(db, skills);
  let n = 0;
  const propose = (old: string, next: string) => proposals.propose({ action: "patch", slug: "door-tags", patch: { old, new: next }, projectId: null, agentLabel: "Assistant", from: AGENT, runKey: `run-${++n}` });
  const file = () => readFileSync(join(userDir, "door-tags.md"), "utf8");
  return { userDir, skills, proposals, versions, propose, file };
}

describe("skill versions (LM24)", () => {
  it("an applied patch keeps the text before it as version 1 and is version 2; roll back restores version 1 as version 3", () => {
    const { skills, versions, propose, file, proposals } = setup();
    expect(versions.list("user:door-tags")).toEqual([]);
    const p = propose("with its Mark.", "with its Mark and level.");
    // A proposal writes nothing.
    expect(file()).toBe(FILE);
    const saved = versions.applyPatch(p, p.skill);
    proposals.applied(p.id, saved.id);
    expect(file()).toContain("with its Mark and level.");
    const list = versions.list("user:door-tags");
    expect(list.map((v) => [v.version, v.action])).toEqual([[2, "patch"], [1, "original"]]);
    expect(list[1]!.text).toBe(FILE);
    expect(list[0]).toMatchObject({ proposalId: p.id, by: "You", skillId: "user:door-tags", projectId: null });

    const back = versions.rollback("user:door-tags", 1);
    expect(back).toMatchObject({ version: 3, action: "rollback", restoredFrom: 1 });
    expect(file()).not.toContain("and level");
    expect(skills.get("user:door-tags").body).toBe("1. Query the doors of the active view.\n2. Tag each door with its Mark.");
    // Restoring the text it has now is refused; an unknown version is not found.
    expect(() => versions.rollback("user:door-tags", 3)).toThrow(/is the text the skill has now/);
    expect(() => versions.rollback("user:door-tags", 9)).toThrow(/No version 9/);
    // Version 2 can come back again: nothing is lost.
    expect(versions.rollback("user:door-tags", 2)).toMatchObject({ version: 4, restoredFrom: 2 });
    expect(file()).toContain("and level");
  });

  it("an edit made by hand since the last version is kept as a version before the next patch", () => {
    const { skills, versions, propose } = setup();
    const p = propose("with its Mark.", "with its Mark (instance).");
    versions.applyPatch(p, p.skill);
    skills.save({ source: "user", slug: "door-tags", name: "Door tags", description: "Tags doors", body: "1. Query the doors.\n2. Tag each door with its Mark (instance)." });
    const p2 = propose("Query the doors.", "Query the doors of the open view.");
    versions.applyPatch(p2, p2.skill);
    expect(versions.list("user:door-tags").map((v) => v.action)).toEqual(["patch", "edit", "patch", "original"]);
    expect(() => versions.rollback("built-in:check-sheet-naming", 1)).toThrow();
  });

  it("a skill shared from the team is read-only: Apply is refused, Save as my copy writes <slug>-mine, roll back is refused", () => {
    const { skills, versions, propose, file, userDir } = setup();
    skills.teamReadOnly = (slug) => slug === "door-tags";
    expect(skills.get("user:door-tags").team).toBe(true);
    const p = propose("with its Mark.", "with its Mark and level.");
    expect(p.shared).toBe(true);
    expect(() => versions.applyPatch(p, p.skill)).toThrow(SHARED_SKILL_MESSAGE);
    const copy = versions.applyPatch(p, p.skill, { asCopy: true });
    expect(copy).toMatchObject({ id: "user:door-tags-mine", slug: "door-tags-mine" });
    expect(readFileSync(join(userDir, "door-tags-mine.md"), "utf8")).toContain("with its Mark and level.");
    // The shared skill is unchanged and has no versions; the copy starts its own history.
    expect(file()).toBe(FILE);
    expect(versions.list("user:door-tags")).toEqual([]);
    expect(versions.list("user:door-tags-mine").map((v) => v.action)).toEqual(["copy"]);
    expect(() => versions.rollback("user:door-tags", 1)).toThrow(SHARED_SKILL_MESSAGE);
    // A second copy takes the next free name.
    const p2 = propose("with its Mark.", "with its Mark only.");
    expect(versions.applyPatch(p2, p2.skill, { asCopy: true }).slug).toBe("door-tags-mine-2");
  });

  it("a skill synced from the team folder is read-only on a follower's PC and on another publisher's PC, not on its author's", async () => {
    const folder = mkdtempSync(join(tmpdir(), "t3-skv-team-"));
    const pc = (name: string, role: "publish" | "follow") => {
      const skills = new SkillStore({ userDir: join(mkdtempSync(join(tmpdir(), `t3-skv-${name}-`)), "skills"), projectFolder: () => null });
      const team = new TeamSync({ file: null, conflictsDir: null, adapters: [skillsAdapter(skills)], policy: () => ({}), me: { user: name, machine: `PC-${name}` } });
      team.setSettings({ enabled: true, folder, role, kinds: { skill: true, checks: false, knowledge: false, prices: false, extension: false }, projects: [], intervalMinutes: 10 });
      team.stop();
      skills.teamReadOnly = (slug) => team.readOnly("skill", slug);
      return { skills, team };
    };
    const lead = pc("lan", "publish");
    const member = pc("minh", "follow");
    const other = pc("an", "publish");
    lead.skills.save({ source: "user", slug: "door-tags", name: "Door tags", body: "1. Tag the doors." });
    await lead.team.sync();
    await member.team.sync();
    await other.team.sync();
    expect(member.skills.get("user:door-tags").team).toBe(true);
    expect(other.skills.get("user:door-tags").team).toBe(true);
    expect(lead.skills.get("user:door-tags").team).toBeUndefined();
    // Sync off: the skill is the user's own again.
    member.team.setSettings({ ...member.team.settings, enabled: false });
    expect(member.skills.get("user:door-tags").team).toBeUndefined();
  });

  it("finds the skills a run used: skill attachments and skills.use calls", () => {
    const ev = (type: string, payload: unknown) => ({ type, payload }) as never;
    expect(skillsUsedInRun([
      ev("message.created", { role: "user", messageId: "m", text: "x", attachments: [{ kind: "text", format: "text", name: "Door tags", text: "…", origin: "skill", skill: { id: "user:door-tags", source: "user", args: {} } }] }),
      ev("tool.call", { callId: "c", toolId: "skills__use", server: "skills", name: "use", args: { name: "$Sheet-Check" }, risk: "read" }),
      ev("tool.call", { callId: "d", toolId: "files__read", server: "files", name: "read", args: { name: "nope" }, risk: "read" }),
    ])).toEqual(["door-tags", "sheet-check"]);
  });
});

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: unknown }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined, ms = 20_000): Promise<T> {
  for (let t = 0; t < ms; t += 20) {
    const v = f();
    if (v) return v;
    await sleep(20);
  }
  throw new Error("timed out waiting");
}

describe("refining a skill after a correction (LM24)", () => {
  it("a correction after a run that used a skill offers a fix; the chat's model proposes a patch; nothing is applied until the user applies it; patches and roll backs are audited", async () => {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
    const skillsDir = mkdtempSync(join(tmpdir(), "t3-skv-core-"));
    mkdirSync(skillsDir, { recursive: true });
    writeFileSync(join(skillsDir, "door-tags.md"), FILE);
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools: new ToolHost(), skillsDir });
    const c = core;
    const ui = connect(c.port, "ui-token");
    await ui.open;
    const conv = (await ui.call("conversation.create", {})) as { id: string };
    const send = async (text: string, attachments?: unknown[]) => {
      const r = (await ui.call("chat.send", { conversationId: conv.id, text, accountId: "mock", model: "mock-echo", ...(attachments ? { attachments } : {}) })) as { runId: string };
      await until(() => c.store.runEvents(r.runId).find((e) => e.type === "run.finished" || e.type === "run.failed"), 30_000);
      return r.runId;
    };

    const used = await send("Tag the doors on level 2", [{ kind: "skill", id: "user:door-tags" }]);
    // Not a correction: nothing to offer.
    expect(await ui.call("skills.refineCandidate", { conversationId: conv.id })).toBeNull();
    await send("No, tag them on level 3 instead");
    const cand = (await ui.call("skills.refineCandidate", { conversationId: conv.id })) as SkillRefineCandidate;
    expect(cand).toMatchObject({ runId: used, skillId: "user:door-tags", slug: "door-tags", name: "Door tags", shared: false });
    expect(cand.proposal).toBeUndefined();
    // The CLI token may not ask for a fix.
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("skills.refine", { conversationId: conv.id, messageId: cand.messageId, skillId: cand.skillId })).rejects.toThrow(/forbidden|unknown/);
    cli.ws.close();

    const p = (await ui.call("skills.refine", { conversationId: conv.id, messageId: cand.messageId, skillId: cand.skillId })) as SkillProposal;
    expect(p).toMatchObject({ action: "patch", slug: "door-tags", status: "proposed", agentLabel: SKILL_REFINE_LABEL, baseId: "user:door-tags" });
    expect(p.after).toContain("Note from a correction: No, tag them on level 3 instead");
    // Only a proposal: shown in the chat with its diff, the skill file untouched, no version yet.
    const ev = c.store.events(conv.id).find((e) => e.type === "skill.proposed")!;
    expect((ev.payload as SkillProposedPayload).proposal.id).toBe(p.id);
    expect(c.skillProposals.forRun(refineRunKey(cand.messageId))?.id).toBe(p.id);
    expect(readFileSync(join(skillsDir, "door-tags.md"), "utf8")).toBe(FILE);
    expect(await ui.call("skills.versions", { id: "user:door-tags" })).toEqual([]);
    // Asking again gives the same proposal; the candidate now names it.
    expect(((await ui.call("skills.refine", { conversationId: conv.id, messageId: cand.messageId, skillId: cand.skillId })) as SkillProposal).id).toBe(p.id);
    expect(((await ui.call("skills.refineCandidate", { conversationId: conv.id })) as SkillRefineCandidate).proposal).toEqual({ id: p.id, status: "proposed" });

    // The user's click: skills.save with the proposal's id.
    const saved = (await ui.call("skills.save", { skill: p.skill, proposalId: p.id })) as Skill;
    expect(saved.id).toBe("user:door-tags");
    expect(readFileSync(join(skillsDir, "door-tags.md"), "utf8")).toContain("Note from a correction");
    const vs = (await ui.call("skills.versions", { id: "user:door-tags" })) as SkillVersion[];
    expect(vs.map((v) => [v.version, v.action])).toEqual([[2, "patch"], [1, "original"]]);
    expect(vs[0]!.conversationId).toBe(conv.id);

    const back = (await ui.call("skills.rollback", { id: "user:door-tags", version: 1 })) as SkillVersion;
    expect(back).toMatchObject({ version: 3, action: "rollback", restoredFrom: 1 });
    expect(readFileSync(join(skillsDir, "door-tags.md"), "utf8")).not.toContain("Note from a correction");

    const audit = (await ui.call("audit.list", { since: new Date(Date.now() - 3600_000).toISOString() })) as { rows: AuditListRow[] };
    const rows = audit.rows.filter((r) => r.action === "skill_patched" || r.action === "skill_rolled_back");
    expect(rows.map((r) => [r.action, r.target, r.who.kind])).toEqual([["skill_patched", "user:door-tags", "user"], ["skill_rolled_back", "user:door-tags", "user"]]);
    expect(rows[0]!.detail).toMatch(/^version 2: offline mock refinement/);
    expect(rows[1]!.detail).toBe("restored version 1 as version 3");
    expect(rows[0]!.conversationId).toBe(conv.id);

    // A later message that is not a correction ends the offer.
    await send("Thanks, that is fine");
    expect(await ui.call("skills.refineCandidate", { conversationId: conv.id })).toBeNull();
    await expect(ui.call("skills.refine", { conversationId: conv.id, messageId: cand.messageId, skillId: cand.skillId })).rejects.toThrow(/moved on/);
  }, 60_000);
});
