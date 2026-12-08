/**
 * agent-teams.json (roadmap/n-agent-teams-plan.md NP.3.2): `{ teams: AgentTeam[] }` in the data
 * folder. Copies PipelineStore: each entry is parsed with the schema and a broken one is skipped; a
 * broken file starts the store empty and is left as it is until the next save; writes go through a
 * `.tmp` file and a rename; memory only when there is no file (tests).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { AGENT_TEAM_ID_RE, AgentTeamInputSchema, type AgentTeam } from "@t3lab/protocol";
import { z } from "zod";

const MetaSchema = z.object({
  id: z.string().regex(AGENT_TEAM_ID_RE),
  origin: z.enum(["user", "template", "planner"]),
  templateId: z.string().max(64).optional(),
  revision: z.number().int().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export class AgentTeamStore {
  private items: AgentTeam[] = [];
  /** Why the file was not (fully) read, for the log. */
  loadError: string | undefined;

  constructor(private readonly file?: string) {
    if (!file || !existsSync(file)) return;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      this.loadError = `agent-teams.json was not loaded (no teams until the next save): ${err instanceof Error ? err.message : String(err)}`;
      return;
    }
    const list = (raw as { teams?: unknown } | null)?.teams;
    if (!Array.isArray(list)) {
      this.loadError = "agent-teams.json was not loaded (no teams until the next save): no teams list";
      return;
    }
    for (const t of list) {
      const input = AgentTeamInputSchema.safeParse(t);
      const meta = MetaSchema.safeParse(t);
      if (input.success && meta.success && !this.items.some((x) => x.id === meta.data.id)) this.items.push({ ...input.data, ...meta.data });
    }
  }

  list(): AgentTeam[] {
    return this.items.map((t) => structuredClone(t));
  }

  get(id: string): AgentTeam | undefined {
    const t = this.items.find((x) => x.id === id);
    return t && structuredClone(t);
  }

  /** Adds the team, or replaces the one with the same id (it keeps its place). */
  save(team: AgentTeam): AgentTeam {
    const copy = structuredClone(team);
    this.items = this.items.some((x) => x.id === copy.id) ? this.items.map((x) => (x.id === copy.id ? copy : x)) : [...this.items, copy];
    this.write();
    return structuredClone(copy);
  }

  delete(id: string): boolean {
    const n = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length === n) return false;
    this.write();
    return true;
  }

  private write(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ teams: this.items }, null, 1));
    renameSync(tmp, this.file);
    this.loadError = undefined;
  }
}
