/**
 * agentTeams.fromTemplate (roadmap/n-agent-teams-plan.md NP.2.1): one agent preset per template
 * member on the account and model the user picked (a model of the account's live list, never a
 * list in the code), then the team. Presets are checked first and saved second, so a refusal saves
 * nothing. It can run twice: the presets are updated (they keep what the user changed except name,
 * instructions and model) and the team is saved again under the next free id.
 */
import { AGENT_TEAM_TEMPLATES, AgentPresetSchema, type AgentPreset, type AgentTeamInfo, type AgentTeamInput, type AgentTeamTemplate } from "@t3lab/protocol";
import { AgentTeamError, type AgentTeamService } from "./service.js";

export interface TemplateDeps {
  service: AgentTeamService;
  /** The model ids of the account's live list; undefined when there is no such account. */
  models(accountId: string): Promise<string[] | undefined>;
  /** A saved agent preset. */
  getPreset(id: string): AgentPreset | undefined;
  /** Any agent of this id is registered (a preset, or another kind). */
  hasAgent(id: string): boolean;
  /** Saves (adds or updates) a preset with its id: the checks of agentPresets.save, `create` allowed. */
  savePreset(preset: AgentPreset): Promise<AgentPreset>;
}

/** The preset ids of a template: `preset-team-bim-coordinator`, `-clash`, `-naming` … */
const PRESET_PREFIX: Record<string, string> = { "bim-coordination": "preset-team-bim" };
export const templatePresetId = (templateId: string, key: string): string => `${PRESET_PREFIX[templateId] ?? `preset-team-${templateId}`}-${key}`;

export const findTemplate = (id: string): AgentTeamTemplate | undefined => AGENT_TEAM_TEMPLATES.find((t) => t.id === id);

export async function fromTemplate(d: TemplateDeps, q: { templateId: string; accountId: string; model: string; name?: string | undefined }): Promise<{ team: AgentTeamInfo; presets: AgentPreset[] }> {
  const tpl = findTemplate(q.templateId);
  if (!tpl) throw new AgentTeamError("not_found", "Unknown template");
  const models = await d.models(q.accountId);
  if (!models) throw new AgentTeamError("not_found", `Unknown provider account: ${q.accountId}`);
  if (!models.includes(q.model)) throw new AgentTeamError("bad_request", `The model "${q.model}" is not in the model list of this account. Pick one from the list.`);

  // Check every preset first, save second.
  const made = tpl.members.map((m) => {
    const id = templatePresetId(tpl.id, m.key);
    const have = d.getPreset(id);
    if (!have && d.hasAgent(id)) throw new AgentTeamError("bad_request", `The id "${id}" is already used by another agent`);
    const { updatedAt: _u, ...kept } = have ?? ({} as Partial<AgentPreset>);
    const fresh = { name: m.name, description: m.description, modelMode: "fixed" as const, accountId: q.accountId, model: q.model, instructions: m.instructions };
    const parsed = AgentPresetSchema.safeParse({ ...(have ? kept : { tools: m.tools }), ...fresh });
    if (!parsed.success) throw new AgentTeamError("bad_request", `${m.name}: ${parsed.error.issues[0]?.message ?? "invalid agent"}`);
    return { member: m, preset: { ...parsed.data, id } as AgentPreset };
  });

  const presets: AgentPreset[] = [];
  for (const { preset } of made) presets.push(await d.savePreset(preset));

  const lead = made.find((x) => x.member.lead) ?? made[0]!;
  const input: AgentTeamInput = {
    name: q.name ?? tpl.name,
    description: tpl.description,
    leadAgentId: lead.preset.id,
    members: made.map(({ member, preset }) => ({ agentId: preset.id, role: member.role, brief: member.description })),
  };
  const team = d.service.save(input, { origin: "template", templateId: tpl.id, idHint: tpl.id });
  return { team, presets };
}
