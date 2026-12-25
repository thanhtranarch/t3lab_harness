/**
 * Team learning (roadmap/q-local-model.md LM28). What one member learned helps the others, but only
 * after a lead's review:
 *
 *   1. A member (Follow) accepts a skill proposal or a memory proposal. With "Offer what I accept to
 *      the team" on, the accepted item is written to <team folder>/proposals/<kind>/<id>.json. The id
 *      ends with who offered it, so two members never write the same file.
 *   2. On a lead's PC (Publish), every sync reads those files. Each new or changed one is checked
 *      (schema, hash, the scanner 9.5 through the proposal lists) and lands in the lead's own lists:
 *      a skill as a skill proposal "Team · <user> (<PC>)", a memory as a proposed memory.
 *   3. The lead applies or rejects it there. An applied skill is a user skill of the lead, so team
 *      sync publishes it to every member as usual. Once it is resolved, the lead removes the file.
 *
 * Nothing reaches another member without the lead's apply. Secrets, keys and paths of this PC are
 * never offered (whyNotShareable). A member never reads the proposals; a lead never offers its own.
 * Recipes need nothing here: they live in the project folder's .t3lab/recipes, which the team shares.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  MAX_TEAM_ITEM_BYTES,
  TEAM_KEY,
  TEAM_PROPOSAL_DATA_SCHEMAS,
  TEAM_PROPOSAL_KINDS,
  TeamProposalSchema,
  policyAllowsTeamSync,
  toTeamKey,
  type ItPolicy,
  type Memory,
  type Skill,
  type TeamAuthor,
  type TeamOfferResult,
  type TeamProposal,
  type TeamProposalKind,
  type TeamSyncProblem,
} from "@t3lab/protocol";
import type { MemoryStore } from "../context/memories.js";
import type { SkillProposals } from "../skills/proposals.js";
import { formatSkill, type SkillStore } from "../skills/skills.js";
import { teamHash, whyNotShareable, type TeamSync } from "./sync.js";

/** One offer the lead took into its lists. */
interface Imported {
  kind: TeamProposalKind;
  hash: string;
  /** The skill proposal or the memory it became here. */
  localId: string;
  /** Resolved here (applied, rejected or deleted): the file was removed and is not taken again. */
  resolved?: boolean;
}

interface StateFile {
  imported: Record<string, Imported>;
}

export interface TeamLearningOptions {
  team: TeamSync;
  skills: SkillStore;
  proposals: SkillProposals;
  memories?: MemoryStore;
  policy: () => ItPolicy;
  /** team-learning.json in the data folder; null keeps the state in memory. */
  file: string | null;
  isSecret?: (s: string) => boolean;
  localPaths?: string[];
  now?: () => Date;
}

/** The label a skill proposal from the team carries in the lead's lists. */
export const teamProposalLabel = (by: TeamAuthor) => `Team · ${by.user} (${by.machine})`;

const who = (me: TeamAuthor) => toTeamKey(`${me.user}-${me.machine}`).slice(0, 40);

export class TeamLearning {
  private s: StateFile = { imported: {} };
  /** Problems of the last pull, shown in Settings → Team. */
  problems: TeamSyncProblem[] = [];

  constructor(private readonly o: TeamLearningOptions) {
    if (o.file && existsSync(o.file)) {
      try {
        const raw = JSON.parse(readFileSync(o.file, "utf8")) as Partial<StateFile>;
        if (raw.imported && typeof raw.imported === "object") this.s.imported = raw.imported;
      } catch {
        // a broken state file: offers are taken again, the lead's lists drop duplicates by hash below
      }
    }
  }

  private now = () => (this.o.now ?? (() => new Date()))();

  private save(): void {
    if (!this.o.file) return;
    mkdirSync(dirname(this.o.file), { recursive: true });
    writeFileSync(`${this.o.file}.tmp`, JSON.stringify(this.s, null, 1));
    renameSync(`${this.o.file}.tmp`, this.o.file);
  }

  /** Why this PC does not offer now, or undefined when it does. */
  private whyNotOffer(): string | undefined {
    const t = this.o.team;
    if (!policyAllowsTeamSync(this.o.policy())) return "Team sync is turned off by your IT policy.";
    if (!t.settings.enabled) return "Team sync is off.";
    if (!t.settings.shareLearning) return "Offering to the team is off (Settings → Team).";
    if (!t.mayOffer()) return "Member only";
    if (t.role() === "publish") return "A lead's own skills are shared by team sync directly.";
    if (!t.folder()) return "Choose a team folder first.";
    return undefined;
  }

  /** Offers an accepted user skill to the lead. Project skills travel with the project folder. */
  async offerSkill(skill: Skill): Promise<TeamOfferResult> {
    const why = this.whyNotOffer();
    if (why) return { offered: false, reason: why };
    if (skill.source !== "user") return { offered: false, reason: "Only your own skills are offered; a project skill travels with the project folder." };
    const data = { slug: skill.slug, name: skill.name, description: skill.description, arguments: skill.arguments, ...(skill.agent ? { agent: skill.agent } : {}), body: skill.body };
    return this.write("skill", `${skill.slug}.${who(this.o.team.me)}`, skill.name, data);
  }

  /** Offers an accepted memory. A memory of a project goes only when that project is linked to the team. */
  async offerMemory(memory: Memory): Promise<TeamOfferResult> {
    const why = this.whyNotOffer();
    if (why) return { offered: false, reason: why };
    if (memory.status !== "active") return { offered: false, reason: "Only a memory in use is offered." };
    let project: string | undefined;
    if (memory.projectId) {
      project = this.o.team.settings.projects.find((l) => l.projectId === memory.projectId)?.key;
      if (!project) return { offered: false, reason: "This memory's project is not linked to the team." };
    }
    const data = { kind: memory.kind, body: memory.body, ...(project ? { project } : {}) };
    const id = `m-${teamHash(data).slice(0, 12)}.${who(this.o.team.me)}`;
    return this.write("memory", id, memory.body.slice(0, 80), data);
  }

  private async write(kind: TeamProposalKind, id: string, label: string, data: unknown): Promise<TeamOfferResult> {
    if (!TEAM_KEY.test(id)) return { offered: false, reason: "This item has no name the team folder can use." };
    const parsed = TEAM_PROPOSAL_DATA_SCHEMAS[kind].safeParse(data);
    if (!parsed.success) return { offered: false, reason: parsed.error.issues.map((i) => i.message).join("; ") };
    const env: TeamProposal = { format: 1, kind, id, label: label.slice(0, 300), hash: teamHash(parsed.data), by: this.o.team.author(), at: this.now().toISOString(), data: parsed.data };
    const bad = whyNotShareable(env, { ...(this.o.isSecret ? { isSecret: this.o.isSecret } : {}), ...(this.o.localPaths ? { localPaths: this.o.localPaths } : {}) });
    if (bad) return { offered: false, reason: `Not offered: ${bad}.` };
    const folder = this.o.team.folder();
    try {
      if (!(await stat(folder)).isDirectory()) return { offered: false, reason: `The team folder is not a folder: ${folder}` };
    } catch {
      return { offered: false, reason: `The team folder cannot be reached: ${folder}` };
    }
    const file = join(folder, "proposals", kind, `${id}.json`);
    await mkdir(dirname(file), { recursive: true });
    const tmp = join(dirname(file), `.${randomUUID()}.tmp`);
    try {
      await writeFile(tmp, JSON.stringify(env, null, 1), { flag: "wx" });
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
    return { offered: true, id };
  }

  /** Offers waiting in this lead's lists. */
  waiting(): number {
    return Object.values(this.s.imported).filter((x) => !x.resolved).length;
  }

  /**
   * On a lead's PC, after a sync: takes new and changed offers into the proposal lists and removes
   * the files of those the lead resolved. Does nothing on a member's PC.
   */
  async pull(): Promise<{ imported: number; removed: number }> {
    const out = { imported: 0, removed: 0 };
    const t = this.o.team;
    if (!policyAllowsTeamSync(this.o.policy()) || !t.settings.enabled || t.role() !== "publish" || !t.folder()) return out;
    const problems: TeamSyncProblem[] = [];
    const folder = t.folder();
    for (const kind of TEAM_PROPOSAL_KINDS) {
      if (kind === "memory" && !this.o.memories) continue;
      const dir = join(folder, "proposals", kind);
      let names: string[] = [];
      try {
        names = await readdir(dir);
      } catch {
        continue; // no offers of this kind yet
      }
      const present = new Set<string>();
      for (const name of names.slice(0, 2000)) {
        if (name.startsWith(".")) continue;
        const rel = `proposals/${kind}/${name}`;
        const m = /^(.+)\.json$/.exec(name);
        if (!m || !TEAM_KEY.test(m[1]!)) {
          problems.push({ file: rel, message: "Not used: the name is not an offer's name (a copy made by OneDrive?)." });
          continue;
        }
        const id = m[1]!;
        present.add(`${kind}/${id}`);
        const env = await this.read(join(dir, name), rel, kind, id, problems);
        if (!env) continue;
        if (env.by.user === t.me.user && env.by.machine === t.me.machine) continue;
        const key = `${kind}/${id}`;
        const seen = this.s.imported[key];
        if (seen && seen.hash === env.hash) {
          if (!seen.resolved && this.resolved(seen)) {
            await rm(join(dir, name), { force: true }).catch(() => {});
            seen.resolved = true;
            out.removed++;
          }
          continue;
        }
        try {
          const localId = this.take(env);
          if (localId) {
            this.s.imported[key] = { kind, hash: env.hash, localId };
            out.imported++;
          } else {
            // Nothing to review (the lead has the same already): resolved at once.
            this.s.imported[key] = { kind, hash: env.hash, localId: "", resolved: true };
            await rm(join(dir, name), { force: true }).catch(() => {});
            out.removed++;
          }
        } catch (err) {
          problems.push({ file: rel, message: `Not taken: ${err instanceof Error ? err.message : String(err)}` });
        }
      }
      // An offer whose file is gone (removed by hand, or by another lead) is no longer tracked.
      for (const key of Object.keys(this.s.imported)) if (key.startsWith(`${kind}/`) && !present.has(key)) delete this.s.imported[key];
    }
    this.problems = problems;
    this.save();
    return out;
  }

  private resolved(x: Imported): boolean {
    if (!x.localId) return true;
    if (x.kind === "skill") return this.o.proposals.get(x.localId)?.status !== "proposed";
    return this.o.memories?.get(x.localId)?.status !== "proposed";
  }

  private async read(file: string, rel: string, kind: TeamProposalKind, id: string, problems: TeamSyncProblem[]): Promise<TeamProposal | undefined> {
    const bad = (message: string) => void problems.push({ file: rel, message });
    try {
      if ((await stat(file)).size > MAX_TEAM_ITEM_BYTES) return bad(`Not used: larger than ${MAX_TEAM_ITEM_BYTES / 1024} KB.`);
      const env = TeamProposalSchema.safeParse(JSON.parse((await readFile(file, "utf8")).replace(/^﻿/, "")));
      if (!env.success) return bad(`Not used: ${env.error.issues.map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`).join("; ")}`);
      const e = env.data;
      if (e.kind !== kind || e.id !== id) return bad(`Not used: the file says it is ${e.kind}/${e.id}.`);
      if (teamHash(e.data) !== e.hash) return bad("Not used: the content does not match its hash (half-synced, or edited by hand).");
      const d = TEAM_PROPOSAL_DATA_SCHEMAS[kind].safeParse(e.data);
      if (!d.success) return bad(`Not used: ${d.error.issues.map((i) => `${i.path.join(".") || "(data)"}: ${i.message}`).join("; ")}`);
      return { ...e, data: d.data };
    } catch (err) {
      return bad(`Not read: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Puts one offer into the lead's lists; the id of what it became, or "" when the lead has it already. */
  private take(env: TeamProposal): string {
    const reason = `Accepted on ${env.by.machine} by ${env.by.user} and offered to the team. Apply it to share it with everyone.`;
    if (env.kind === "skill") {
      const d = env.data as { slug: string; name: string; description: string; arguments: Skill["arguments"]; agent?: string; body: string };
      const after = formatSkill({ name: d.name, description: d.description, arguments: d.arguments, ...(d.agent ? { agent: d.agent } : {}), body: d.body });
      const existing = this.o.skills.list().find((s) => s.slug === d.slug && s.source === "user");
      const base = { slug: d.slug, projectId: null, agentLabel: teamProposalLabel(env.by), from: { kind: "system" as const, id: "team", label: "Team" }, runKey: `team:${env.id}:${env.hash.slice(0, 12)}`, reason };
      if (!existing) return this.o.proposals.propose({ ...base, action: "create", content: after }).id;
      const before = this.o.proposals.currentText(existing);
      if (before.trim() === after.trim()) return "";
      return this.o.proposals.propose({ ...base, action: "patch", patch: { old: before, new: after } }).id;
    }
    const d = env.data as { kind: Memory["kind"]; body: string; project?: string };
    const m = this.o.memories!;
    const projectId = d.project ? this.o.team.settings.projects.find((l) => l.key === d.project)?.projectId ?? null : null;
    if (d.project && !projectId) throw new Error(`no project here is linked to the team key ${d.project}`);
    if (m.list(projectId).some((x) => x.body.trim() === d.body.trim() && x.status !== "archived")) return "";
    return m.create({ projectId, kind: d.kind, body: d.body, status: "proposed" }).id;
  }
}
