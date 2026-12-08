/**
 * Builder → Team (roadmap/n-agent-teams-plan.md NP.1.4, NP.2.1): the teams of the office. A team is
 * one lead and its members, each an agent of agents.list with a role; the team list is at the left,
 * the map of the chosen team at the right (`ListDetail`). The Core keeps the teams in
 * agent-teams.json and validates every save (NP.3.2); this panel edits a draft (core/agentTeamMap.ts)
 * and shows what the Core answers, error texts included. A chat with the team is "Start chat".
 */
import { policyAllowsAgentTeams, type TeamChatStatus, type AgentDescriptor, type AgentPreset, type AgentTeamInfo, type AgentTeamTemplate, type ModelInfo, type ProviderAccount } from "@t3lab/protocol";
import { useContext, useMemo, useState } from "react";
import { emptyTeamDraft, draftOfTeam, memberErrors, newMember, reduceTeam, sameTeam, teamInputOf, teamProblem, type TeamAction, type TeamDraft, type TeamProblem } from "../core/agentTeamMap";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { useCoreData } from "../core/coreData";
import { usePolicy } from "../core/policy";
import { useTeamStatus } from "../core/teamStatus";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { AccountModelFields, Wizard, emptyDraft, useProviderModels } from "./AgentPresetsPanel";
import { AgentTeamMap, cardInfo, type TeamCardInfo } from "./AgentTeamMap";
import { AgentTeamMemberForm } from "./AgentTeamMemberForm";
import { ListDetail, useRememberedSelection, type ListDetailItem } from "./ListDetail";
import { PolicyNote } from "./PolicyNote";
import { SkeletonRows } from "./ViewSkeleton";

type Caller = Pick<CoreClient, "call">;

const NEW_ID = "__new";
const NO_ACCOUNTS: ProviderAccount[] = [];
const NO_AGENTS: AgentDescriptor[] = [];
const PROBLEM: Record<TeamProblem, MessageKey> = { name: "ateam.needName", members: "ateam.needMembers", role: "ateam.needRole" };

/** Saves the draft (agentTeams.save) and returns the team with its live member info. A Core error is thrown as it came. */
export async function saveTeam(core: Caller, d: TeamDraft): Promise<AgentTeamInfo> {
  const problem = teamProblem(d);
  // The same texts the buttons show; the Core's own checks (NP.3.2) come back as errors.
  if (problem) throw new Error(({ name: "Give the team a name.", members: "A team needs a lead and at least one member", role: "Every member needs a role." } as const)[problem]);
  return core.call("agentTeams.save", { team: teamInputOf(d) });
}

/** "Start chat": a new chat of the team (the Core refuses it until team chats are built; its text is shown). */
export async function startTeamChat(core: Caller, teamId: string, projectId?: string): Promise<string> {
  const c = await core.call("conversation.create", { teamId, ...(projectId ? { projectId } : {}) });
  return c.id;
}

/** The team's chats, newest first (the status list is already newest first). */
export const chatsOfTeam = (all: TeamChatStatus[], teamId: string | undefined): TeamChatStatus[] => (teamId ? all.filter((s) => s.teamId === teamId) : []);

/** The chat the map shows: the one picked if it is still there, else the newest. */
export const shownChat = (chats: TeamChatStatus[], pickedId: string | undefined): TeamChatStatus | undefined => chats.find((c) => c.conversationId === pickedId) ?? chats[0];

/** A click on a member's live line: the app opens that chat (the member's own chat, or the team chat for the lead). */
export function openChat(app: Pick<AppState, "openChatAt" | "setView"> | null | undefined, conversationId: string): void {
  app?.openChatAt(conversationId);
  app?.setView("chat");
}

/** The agents the picker offers: the ones not yet in the team, ready first, Google sign-in ones last (disabled). */
export function pickable(agents: AgentDescriptor[], inTeam: string[]): AgentDescriptor[] {
  const rank = (a: AgentDescriptor) => (a.googleLogin ? 2 : a.status === "ready" ? 0 : 1);
  return agents.filter((a) => !inTeam.includes(a.id)).map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map((x) => x.a);
}

/** "+ Add member": the agents of agents.list. An agent with a Google sign-in is shown, disabled, with the Core's reason. */
export function AddMemberPicker({ agents, inTeam, onPick, onClose }: { agents: AgentDescriptor[]; inTeam: string[]; onPick: (agentId: string) => void; onClose: () => void }) {
  const t = useT();
  const list = pickable(agents, inTeam);
  return (
    <section className="t3-card ateam-dialog" role="dialog" aria-label={t("ateam.pickAgent")} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="ateam-dialog-head">
        <span className="t3-label">{t("ateam.pickAgent")}</span>
        <span className="grow" />
        <button type="button" className="t3-icon-btn" title={t("common.close")} aria-label={t("common.close")} onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      {list.length === 0 ? <p className="t3-muted">{t("ateam.pickAgentNone")}</p> : (
        <ul className="ateam-pick" role="list">
          {list.map((a) => {
            const locked = !!a.googleLogin;
            const why = locked ? (a.delegationLocked ?? t("ateam.googleLocked")) : undefined;
            return (
              <li key={a.id}>
                <button type="button" className="ateam-pick-row" disabled={locked} {...(why ? { title: why } : {})} onClick={() => onPick(a.id)}>
                  <span className="ateam-pick-name">{a.name}</span>
                  {a.vendor && <span className="t3-faint">{a.vendor}</span>}
                  <span className={`t3-status ${a.status === "ready" && !locked ? "t3-status--ok" : "t3-status--warn"}`}>{locked ? t("ateam.problemGoogleLogin") : a.status === "ready" ? t("ateam.agentReady") : t("ateam.agentNotReady")}</span>
                </button>
                {why && <p className="hint t3-faint ateam-pick-why">{why}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** "Remove team" asks first. The presets made for the team stay. */
export function RemoveTeamDialog({ name, chats, busy, onConfirm, onCancel }: { name: string; chats?: number; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const t = useT();
  return (
    <div className="agent-notice agent-notice--row" role="alertdialog" aria-label={t("ateam.removeTeam")} onKeyDown={(e) => { if (e.key === "Escape" && !busy) onCancel(); }}>
      <p>{t("ateam.removeAsk", { name })}</p>
      <p className="t3-muted">{t("ateam.removeKeeps")}</p>
      {chats ? <p className="t3-muted">{t("ateam.removeChats", { count: chats })}</p> : null}
      <div className="perm-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" disabled={busy} onClick={onConfirm}>{t("ateam.removeYes")}</button>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

export interface TemplateDialogProps {
  templates: AgentTeamTemplate[] | undefined;
  templateId: string;
  accounts: ProviderAccount[];
  accountId: string;
  model: string;
  models: ModelInfo[] | undefined;
  modelsError?: string;
  busy?: boolean;
  error?: string;
  onTemplate: (id: string) => void;
  onAccount: (id: string) => void;
  onModel: (model: string) => void;
  onMake: () => void;
  onClose: () => void;
}

/** "From template": one provider account and one model from its live list, then the agents and the team are made (agentTeams.fromTemplate). */
export function TemplateDialog({ templates, templateId, accounts, accountId, model, models, modelsError, busy, error, onTemplate, onAccount, onModel, onMake, onClose }: TemplateDialogProps) {
  const t = useT();
  const template = templates?.find((x) => x.id === templateId) ?? templates?.[0];
  const ok = !!template && !!accountId && !!model;
  return (
    <section className="t3-card ateam-dialog" role="dialog" aria-label={t("ateam.templateTitle")} onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}>
      <div className="ateam-dialog-head">
        <span className="t3-label">{t("ateam.templateTitle")}</span>
        <span className="grow" />
        <button type="button" className="t3-icon-btn" title={t("common.close")} aria-label={t("common.close")} disabled={busy} onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      {!templates ? <SkeletonRows rows={2} /> : !template ? <p className="t3-muted">{t("ateam.templateNone")}</p> : (
        <>
          {templates.length > 1 && (
            <label className="t3-field preset-narrow">
              <span className="t3-label">{t("ateam.templateTemplate")}</span>
              <select className="t3-select" value={template.id} onChange={(e) => onTemplate(e.target.value)}>
                {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          <p><b>{template.name}</b> <span className="t3-muted">{template.description}</span></p>
          <p className="t3-muted">{t("ateam.templateLead")}</p>
          <p className="t3-label">{t("ateam.templateMakes", { count: template.members.length })}</p>
          <ul className="ateam-template-members">
            {template.members.map((m) => (
              <li key={m.key}>
                <b>{m.name}</b>{m.lead ? <span className="t3-tag ateam-lead-tag">{t("ateam.leadTag")}</span> : null}
                <span className="t3-faint"> {m.description}</span>
              </li>
            ))}
          </ul>
          <div className="preset-row ateam-model-row">
            <AccountModelFields accountId={accountId} model={model} accounts={accounts} models={models} {...(modelsError ? { modelsError } : {})} onAccount={onAccount} onModel={onModel} />
          </div>
        </>
      )}
      {modelsError && <p className="hint err" role="alert">{modelsError}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !ok} onClick={onMake}>{busy ? t("ateam.templateMaking") : t("ateam.templateMake")}</button>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

/** The template dialog with its calls: the template list, the account's live model list, the make call. */
function TemplateDialogLoader({ accounts, onMade, onClose }: { accounts: ProviderAccount[]; onMade: (r: { team: AgentTeamInfo; presets: AgentPreset[] }) => void; onClose: () => void }) {
  const core = useCore();
  const templates = useCoreData("agentTeams.templates", {});
  const [templateId, setTemplateId] = useState("");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const live = useProviderModels(accountId);
  const tid = templateId || templates.data?.[0]?.id || "";
  const make = () => {
    setBusy(true);
    setError(undefined);
    core.call("agentTeams.fromTemplate", { templateId: tid, accountId, model }).then(onMade, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return (
    <TemplateDialog templates={templates.data} templateId={tid} accounts={accounts} accountId={accountId} model={model} models={live.models} {...(live.error ? { modelsError: live.error } : {})}
      busy={busy} {...(error ?? templates.error ? { error: error ?? templates.error! } : {})}
      onTemplate={setTemplateId} onAccount={(id) => { setAccountId(id); setModel(""); }} onModel={setModel} onMake={make} onClose={onClose} />
  );
}

export interface EditorProps {
  /** The saved team; none for a new one. */
  info: AgentTeamInfo | undefined;
  agents: AgentDescriptor[];
  accounts: ProviderAccount[];
  managed: boolean;
  /** A line from the last action of the panel (saved, made, removed). */
  flash: string | undefined;
  onSaved: (t: AgentTeamInfo) => void;
  onRemoved: (r: { chats: number }) => void;
  onAgentsChanged: () => void;
}

/** The detail pane: fields, the map, the member form, Save, Start chat, Remove. */
export function TeamEditor({ info, agents, accounts, managed, flash, onSaved, onRemoved, onAgentsChanged }: EditorProps) {
  const t = useT();
  const core = useCore();
  const app = useContext(AppStateContext);
  const initial = useMemo(() => (info ? draftOfTeam(info) : emptyTeamDraft()), [info]);
  const [draft, setDraft] = useState<TeamDraft>(initial);
  const [open, setOpen] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [wizard, setWizard] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeChats, setRemoveChats] = useState<number>();
  const [busy, setBusy] = useState<"save" | "chat" | "remove">();
  const [error, setError] = useState<string>();
  const [memberError, setMemberError] = useState<Record<string, string>>({});
  const [chatPick, setChatPick] = useState<string>();
  const chats = chatsOfTeam(useTeamStatus(), info?.id);
  const shown = shownChat(chats, chatPick);
  const live = shown ? Object.fromEntries(shown.members.map((m) => [m.agentId, m])) : undefined;
  const act = (a: TeamAction) => { setDraft((d) => reduceTeam(d, a)); setError(undefined); setMemberError({}); };

  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const names = useMemo(() => Object.fromEntries(draft.members.map((m) => [m.agentId, byId.get(m.agentId)?.name ?? info?.members.find((x) => x.agentId === m.agentId)?.name ?? m.agentId])), [draft.members, byId, info]);
  const cards: Record<string, TeamCardInfo> = Object.fromEntries(draft.members.map((m) => [m.agentId, cardInfo(t, m.agentId, byId.get(m.agentId), info?.members.find((x) => x.agentId === m.agentId))]));
  const dirty = !sameTeam(draft, initial);
  const problem = teamProblem(draft);
  const member = draft.members.find((m) => m.agentId === open);

  const save = () => {
    setBusy("save");
    setError(undefined);
    setMemberError({});
    saveTeam(core, draft).then(
      (saved) => { setDraft(draftOfTeam(saved)); onSaved(saved); },
      (e: Error) => { setError(e.message); setMemberError(memberErrors(e.message, draft, names)); },
    ).finally(() => setBusy(undefined));
  };
  const startChat = () => {
    if (!draft.id) return;
    setBusy("chat");
    setError(undefined);
    startTeamChat(core, draft.id, app?.projectId || undefined).then(
      (id) => { app?.openChatAt(id); app?.setView("chat"); },
      (e: Error) => setError(e.message),
    ).finally(() => setBusy(undefined));
  };
  const openMemberChat = (id: string) => openChat(app, id);
  const askRemove = () => {
    setRemoving(true);
    setRemoveChats(undefined);
    // How many team chats name it: asked best effort (the answer is there once team chats are built).
    void core.call("teamChat.status", {}).then((s) => setRemoveChats(s.filter((c) => c.teamId === draft.id).length), () => {});
  };
  const remove = () => {
    if (!draft.id) return;
    setBusy("remove");
    core.call("agentTeams.remove", { id: draft.id }).then(
      (r) => onRemoved({ chats: r.chats }),
      (e: Error) => { setError(e.message); setRemoving(false); },
    ).finally(() => setBusy(undefined));
  };

  const readOnly = managed;
  const chatOff = managed || !draft.id || dirty || !!busy;
  return (
    <div className="ateam-editor">
      {info && !info.usable && <p className="hint warn" role="status">{t("ateam.cannotRun", { problem: info.problem ?? "" })}</p>}
      <div className="ateam-fields-row">
        <label className="t3-field">
          <span className="t3-label">{t("ateam.name")}</span>
          <input className="t3-input" maxLength={60} value={draft.name} placeholder={t("ateam.namePh")} disabled={readOnly} onChange={(e) => act({ type: "set", patch: { name: e.target.value } })} />
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("ateam.description")}</span>
          <input className="t3-input" maxLength={300} value={draft.description} placeholder={t("ateam.descriptionPh")} disabled={readOnly} onChange={(e) => act({ type: "set", patch: { description: e.target.value } })} />
        </label>
        <label className="t3-field ateam-parallel">
          <span className="t3-label">{t("ateam.maxParallel")}</span>
          <input className="t3-input t3-data" type="number" min={1} max={6} value={draft.maxParallel} disabled={readOnly} aria-describedby="ateam-parallel-hint"
            onChange={(e) => act({ type: "set", patch: { maxParallel: Math.min(6, Math.max(1, Math.floor(Number(e.target.value)) || 1)) } })} />
        </label>
      </div>
      <p className="t3-faint hint" id="ateam-parallel-hint">{t("ateam.maxParallelHint")}</p>

      <div className="ateam-toolbar">
        <span className="t3-data t3-faint">{t("ateam.membersOf", { count: draft.members.length, max: 12 })}</span>
        <span className="grow" />
        <button type="button" className="t3-btn t3-btn--sm" disabled={readOnly || draft.members.length >= 12} aria-expanded={picking} onClick={() => { setPicking((v) => !v); setWizard(false); }}><i className="codicon codicon-add" aria-hidden="true" /> {t("ateam.addMember")}</button>
        <button type="button" className="t3-btn t3-btn--sm" disabled={readOnly || draft.members.length >= 12} onClick={() => { setWizard(true); setPicking(false); }}>{t("ateam.newAgent")}</button>
      </div>
      {picking && (
        <AddMemberPicker agents={agents} inTeam={draft.members.map((m) => m.agentId)} onClose={() => setPicking(false)}
          onPick={(id) => { act({ type: "add", member: newMember(id, "") }); setOpen(id); setPicking(false); }} />
      )}
      {wizard && (
        <AddedAgentWizard accounts={accounts} onAdded={(p) => { act({ type: "add", member: newMember(p.id!, p.name) }); setOpen(p.id!); onAgentsChanged(); }} onClose={() => setWizard(false)} />
      )}

      {info && chats.length > 1 && (
        <label className="t3-field ateam-chat-pick">
          <span className="t3-label">{t("ateam.livePick")}</span>
          <select className="t3-select" value={shown?.conversationId ?? ""} onChange={(e) => setChatPick(e.target.value)}>
            {chats.map((c) => <option key={c.conversationId} value={c.conversationId}>{c.title}</option>)}
          </select>
        </label>
      )}
      {info && chats.length === 0 && <p className="t3-faint hint ateam-live-hint" role="status">{t("ateam.liveHint")}</p>}
      <div className={`ateam-board${member ? " ateam-board--form" : ""}`}>
        <AgentTeamMap draft={draft} cards={cards} {...(live ? { live } : {})} onOpenChat={openMemberChat} {...(open ? { selected: open } : {})} errors={memberError} readOnly={readOnly}
          onSelect={(id) => setOpen((cur) => (cur === id ? undefined : id))}
          onAction={(a) => { act(a); if (a.type === "remove" && a.agentId === open) setOpen(undefined); }} />
        {member && (
          <aside className="ateam-form t3-card" aria-label={t("ateam.formTitle", { name: names[member.agentId] ?? member.agentId })}>
            <div className="ateam-dialog-head">
              <h3 className="ateam-form-title">{t("ateam.formTitle", { name: names[member.agentId] ?? member.agentId })}</h3>
              <span className="grow" />
              <button type="button" className="t3-icon-btn" title={t("common.close")} aria-label={t("common.close")} onClick={() => setOpen(undefined)}><i className="codicon codicon-close" aria-hidden="true" /></button>
            </div>
            <AgentTeamMemberForm key={member.agentId} member={member} agent={byId.get(member.agentId)} accounts={accounts} readOnly={readOnly} onChange={(patch) => act({ type: "update", agentId: member.agentId, patch })} />
          </aside>
        )}
      </div>
      {!readOnly && draft.members.length > 0 && <p className="t3-faint hint">{t("ateam.keysHint")}</p>}

      {error && <p className="hint err" role="alert">{error}</p>}
      {flash && !error && <p className="t3-faint hint" role="status">{flash}</p>}
      {problem && !readOnly && <p className="t3-faint hint" role="status">{t(PROBLEM[problem])}</p>}
      {removing && <RemoveTeamDialog name={draft.name || info?.name || ""} {...(removeChats !== undefined ? { chats: removeChats } : {})} busy={busy === "remove"} onConfirm={remove} onCancel={() => setRemoving(false)} />}
      <div className="perm-actions ateam-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={readOnly || !!busy || !!problem || (!!draft.id && !dirty)} onClick={save}>{busy === "save" ? t("ateam.saving") : t("ateam.save")}</button>
        {dirty && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!busy} onClick={() => { setDraft(initial); setError(undefined); setMemberError({}); setOpen(undefined); }}>{t("ateam.revert")}</button>}
        <button type="button" className="t3-btn t3-btn--sm" disabled={chatOff} {...(chatOff && !managed ? { title: t("ateam.saveFirst") } : {})} onClick={startChat}>{busy === "chat" ? t("ateam.starting") : t("ateam.startChat")}</button>
        <span className="grow" />
        {dirty && <span className="t3-faint hint">{t("ateam.unsaved")}</span>}
        {draft.id && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={managed || !!busy || removing} onClick={askRemove}>{t("ateam.removeTeam")}</button>}
      </div>
    </div>
  );
}

/** The agent wizard of Builder → Agents inside the team: the agent it saves is added to the team once. */
function AddedAgentWizard({ accounts, onAdded, onClose }: { accounts: ProviderAccount[]; onAdded: (p: AgentPreset) => void; onClose: () => void }) {
  const [added, setAdded] = useState<string>();
  return (
    <Wizard initial={emptyDraft(accounts[0]?.id)} accounts={accounts} onClose={onClose}
      onSaved={(p) => { if (p.id && added !== p.id) { setAdded(p.id); onAdded(p); } }} />
  );
}

export function AgentTeamsPanel() {
  const t = useT();
  const teams = useCoreData("agentTeams.list", {});
  const agentsData = useCoreData("agents.list", {});
  const accounts = useCoreData("providers.list", {}).data ?? NO_ACCOUNTS;
  const policy = usePolicy();
  const managed = !!policy && !policyAllowsAgentTeams(policy.policy);
  const [creating, setCreating] = useState(false);
  const [templating, setTemplating] = useState(false);
  const [flash, setFlash] = useState<string>();
  const list = teams.data;
  const agents = agentsData.data ?? NO_AGENTS;

  const ids = [...(list?.map((x) => x.id) ?? []), ...(creating ? [NEW_ID] : [])];
  const [selected, pick] = useRememberedSelection("agent-teams", ids);
  const select = (id: string) => { setFlash(undefined); pick(id); };
  const refresh = () => teams.refresh();

  const items: ListDetailItem[] = [
    ...(list ?? []).map((x) => ({
      id: x.id,
      title: x.name,
      icon: "organization",
      status: (
        <span className={`t3-status ${x.usable ? "t3-status--ok" : "t3-status--warn"}`}>
          {x.usable ? t("ateam.rowReady") : t("ateam.rowProblem")} · {t("ateam.rowMembers", { count: x.members.length })}{x.origin === "template" ? ` · ${t("ateam.rowTemplate")}` : ""}
        </span>
      ),
    })),
    ...(creating ? [{ id: NEW_ID, title: t("ateam.newTeam"), icon: "organization", status: <span className="t3-status t3-status--ring">{t("ateam.rowUnsaved")}</span> }] : []),
  ];
  const current = selected === NEW_ID ? undefined : list?.find((x) => x.id === selected);

  const buttons = (
    <div className="perm-actions ateam-new">
      <button type="button" className="t3-btn t3-btn--sm" disabled={managed || creating} onClick={() => { setCreating(true); setTemplating(false); select(NEW_ID); }}><i className="codicon codicon-add" aria-hidden="true" /> {t("ateam.newTeam")}</button>
      <button type="button" className="t3-btn t3-btn--sm" disabled={managed} aria-expanded={templating} onClick={() => setTemplating((v) => !v)}>{t("ateam.fromTemplate")}</button>
    </div>
  );

  const onSaved = (saved: AgentTeamInfo) => {
    setCreating(false);
    setFlash(t("ateam.saved"));
    teams.set((prev) => (prev?.some((x) => x.id === saved.id) ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...(prev ?? []), saved]).sort((a, b) => a.name.localeCompare(b.name)));
    pick(saved.id);
    void refresh();
  };
  const onRemoved = (r: { chats: number }) => {
    setFlash(r.chats ? t("ateam.removedChats", { count: r.chats }) : t("ateam.removed"));
    void refresh().then(() => pick(""));
  };

  return (
    <section className="hub2-panel ateam-panel" aria-label={t("ateam.title")}>
      {(teams.error || agentsData.error) && <p className="hint err" role="alert">{teams.error ?? agentsData.error}</p>}
      {managed && <PolicyNote state={policy}>{t("ateam.managed")}</PolicyNote>}
      {templating && !managed && (
        <TemplateDialogLoader accounts={accounts} onClose={() => setTemplating(false)}
          onMade={(r) => {
            setTemplating(false);
            setCreating(false);
            setFlash(t("ateam.saved"));
            teams.set((prev) => [...(prev ?? []).filter((x) => x.id !== r.team.id), r.team].sort((a, b) => a.name.localeCompare(b.name)));
            pick(r.team.id);
            void refresh();
            void agentsData.refresh();
          }} />
      )}
      {!list ? (!teams.error && <SkeletonRows rows={3} />) : items.length === 0 ? (
        <div className="ateam-empty">
          <p className="t3-muted">{t("ateam.none")}</p>
          {buttons}
        </div>
      ) : (
        <ListDetail
          label={t("ateam.listLabel")}
          groups={[{ id: "teams", label: t("ateam.groupSaved"), items }]}
          {...(selected ? { selected } : {})}
          onSelect={select}
          footer={buttons}
          showDetail={selected === NEW_ID}
          detail={
            <TeamEditor key={current?.id ?? NEW_ID} info={current} agents={agents} accounts={accounts} managed={managed} flash={flash}
              onSaved={onSaved} onRemoved={onRemoved} onAgentsChanged={() => void agentsData.refresh()} />
          }
        />
      )}
    </section>
  );
}
