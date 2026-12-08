/**
 * Builder → Team: the form of one member (roadmap/n-agent-teams-plan.md NP.2.1 step 3): role,
 * brief, a model (the Assistant only, from the provider's live list), and optional limits on tools
 * and knowledge bases. The limits are the agent wizard's own steps (`ToolsStep`, `KnowledgeStep`),
 * reused as they are. `AgentTeamMemberFields` is the form on props; `AgentTeamMemberForm` loads
 * what it needs.
 */
import { AGENT_TEAM_LIMITS, type AgentDescriptor, type AgentTeamMember, type KnowledgeBase, type ModelInfo, type Project, type ProviderAccount, type ToolInfo, type ToolServerInfo } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import type { TeamAction } from "../core/agentTeamMap";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { AccountModelFields, KnowledgeStep, ToolsStep, emptyDraft, useProviderModels } from "./AgentPresetsPanel";

type Patch = Extract<TeamAction, { type: "update" }>["patch"];

const ALL_TOOLS = { mode: "all" as const, servers: [] as string[], tools: [] as string[], readOnly: false };
const ALL_KNOWLEDGE = { mode: "all" as const, kbIds: [] as string[] };

export interface MemberFieldsProps {
  member: AgentTeamMember;
  agent: AgentDescriptor | undefined;
  accounts: ProviderAccount[];
  /** The account the model picker shows (kept by the form while the user has not picked a model yet). */
  accountId: string;
  models: ModelInfo[] | undefined;
  modelsError?: string;
  tools: ToolInfo[];
  servers: ToolServerInfo[];
  projects: Project[];
  kbProjectId: string;
  bases: KnowledgeBase[] | undefined;
  readOnly?: boolean;
  onChange: (patch: Patch) => void;
  onAccount: (accountId: string) => void;
  onKbProject: (id: string) => void;
}

/** The member's fields, on props only (no calls). */
export function AgentTeamMemberFields({ member, agent, accounts, accountId, models, modelsError, tools, servers, projects, kbProjectId, bases, readOnly, onChange, onAccount, onKbProject }: MemberFieldsProps) {
  const t = useT();
  // The wizard's steps edit a preset draft; only its `tools` or `knowledge` part is read and written here.
  const toolsDraft = { ...emptyDraft(), tools: member.tools ?? ALL_TOOLS };
  const knowledgeDraft = { ...emptyDraft(), knowledge: member.knowledge ?? ALL_KNOWLEDGE };
  return (
    <fieldset className="ateam-fields" disabled={readOnly}>
      <label className="t3-field">
        <span className="t3-label">{t("ateam.role")}</span>
        <input className="t3-input" required maxLength={AGENT_TEAM_LIMITS.roleChars} value={member.role} placeholder={t("ateam.rolePh")} aria-invalid={!member.role.trim()} onChange={(e) => onChange({ role: e.target.value })} />
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("ateam.brief")}</span>
        <textarea className="t3-textarea" rows={3} maxLength={AGENT_TEAM_LIMITS.briefChars} value={member.brief} placeholder={t("ateam.briefPh")} onChange={(e) => onChange({ brief: e.target.value })} />
      </label>
      {agent?.caps.choosesModel && (
        <div className="ateam-model">
          <div className="preset-row ateam-model-row">
            <AccountModelFields accountId={accountId} model={member.model?.accountId === accountId ? member.model.model : ""} accounts={accounts} models={models} {...(modelsError ? { modelsError } : {})}
              onAccount={onAccount} onModel={(model) => onChange({ model: model && accountId ? { accountId, model } : null })} />
          </div>
          <p className="t3-faint hint">{member.model ? t("ateam.modelNote") : `${t("ateam.modelNone")}. ${t("ateam.modelNote")}`}</p>
        </div>
      )}
      <div className="ateam-narrow">
        <label className="ateam-narrow-head">
          <input type="checkbox" checked={!!member.tools} onChange={(e) => onChange({ tools: e.target.checked ? ALL_TOOLS : null })} /> {t("ateam.narrowTools")}
        </label>
        {member.tools && <ToolsStep draft={toolsDraft} set={(p) => p.tools && onChange({ tools: p.tools })} tools={tools} servers={servers} />}
      </div>
      <div className="ateam-narrow">
        <label className="ateam-narrow-head">
          <input type="checkbox" checked={!!member.knowledge} onChange={(e) => onChange({ knowledge: e.target.checked ? ALL_KNOWLEDGE : null })} /> {t("ateam.narrowKnowledge")}
        </label>
        {member.knowledge && <KnowledgeStep draft={knowledgeDraft} set={(p) => p.knowledge && onChange({ knowledge: p.knowledge })} projects={projects} projectId={kbProjectId} onProject={onKbProject} bases={bases} />}
      </div>
    </fieldset>
  );
}

/** The side form of the member whose card is open: loads the tools, projects, knowledge bases and the model list. */
export function AgentTeamMemberForm({ member, agent, accounts, readOnly, onChange }: { member: AgentTeamMember; agent: AgentDescriptor | undefined; accounts: ProviderAccount[]; readOnly?: boolean; onChange: (patch: Patch) => void }) {
  const core = useCore();
  const app = useAppState();
  const [accountId, setAccountId] = useState(member.model?.accountId ?? "");
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [servers, setServers] = useState<ToolServerInfo[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [kbProject, setKbProject] = useState(app.projectId || "");
  const [bases, setBases] = useState<KnowledgeBase[]>();
  const wantsModel = !!agent?.caps.choosesModel;
  const { models, error: modelsError } = useProviderModels(accountId, wantsModel);
  // Another member opens in the same form: its own account.
  useEffect(() => setAccountId(member.model?.accountId ?? ""), [member.agentId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    core.call("tools.list", {}).then(setTools).catch(() => {});
    core.call("tools.servers", {}).then(setServers).catch(() => {});
    core.call("project.list", {}).then((ps) => { setProjects(ps); setKbProject((cur) => cur || ps[0]?.id || ""); }).catch(() => {});
  }, [core]);
  useEffect(() => {
    setBases(undefined);
    if (!kbProject || !member.knowledge) return;
    let current = true;
    core.call("knowledge.list", { projectId: kbProject }).then((b) => { if (current) setBases(b); }, () => { if (current) setBases([]); });
    return () => { current = false; };
  }, [core, kbProject, !!member.knowledge]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AgentTeamMemberFields member={member} agent={agent} accounts={accounts} accountId={accountId} models={models} {...(modelsError ? { modelsError } : {})} tools={tools} servers={servers}
      projects={projects} kbProjectId={kbProject} bases={bases} {...(readOnly ? { readOnly } : {})} onChange={onChange}
      onAccount={(id) => { setAccountId(id); onChange({ model: null }); }} onKbProject={setKbProject} />
  );
}
