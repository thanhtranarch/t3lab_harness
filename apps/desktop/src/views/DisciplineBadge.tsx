/**
 * The discipline of an agent (BIM focus plan, T15): a small code badge (ARC, CNS, MEP, PRE) in the
 * agent picker, the subagents row and Builder → Disciplines. Neutral tag style (DESIGN.md,
 * `tag-neutral`): the code says the team, no colour of its own.
 */
import { BUILTIN_DISCIPLINES, type DisciplineProfile } from "@t3lab/protocol";

const PRESET_PREFIX = "preset-disc-";

/** The id has the shape of a discipline agent's (disciplinePresetId); the profile may not exist. */
export const looksLikeDisciplineAgent = (agentId: string): boolean => agentId.startsWith(PRESET_PREFIX);

/**
 * The discipline profile id of an agent: its `discipline` (agents.list), else, when only the id is
 * known (a subagent of a run), `preset-disc-<id>` for an id that names a profile (a preset the
 * user named "Disc …" also gets such an id, so the profile must exist).
 */
export function disciplineOfAgent(a: { id: string; discipline?: string | undefined }, profiles?: readonly DisciplineProfile[]): string | undefined {
  if (a.discipline) return a.discipline;
  if (!a.id.startsWith(PRESET_PREFIX)) return undefined;
  const id = a.id.slice(PRESET_PREFIX.length);
  return (profiles ?? BUILTIN_DISCIPLINES).some((p) => p.id === id) ? id : undefined;
}

/**
 * A discipline's code and name: from the profiles (disciplines.list), else the built-in profile
 * with that id, else the id itself in capitals (a profile removed after its agent was made).
 */
export function disciplineInfo(id: string, profiles?: readonly DisciplineProfile[]): { code: string; name: string } {
  const p = profiles?.find((x) => x.id === id) ?? BUILTIN_DISCIPLINES.find((x) => x.id === id);
  return p ? { code: p.code, name: p.name } : { code: id.replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase() || "?", name: id };
}

export function DisciplineBadge({ code, name }: { code: string; name?: string }) {
  return <span className="t3-tag" title={name ?? code}>{code}</span>;
}
