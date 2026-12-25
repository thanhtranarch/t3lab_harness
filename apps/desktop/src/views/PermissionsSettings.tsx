import {
  capMode, describeRule, EFFECT_LABEL, MODE_HINT, MODE_LABEL, policyLocksMode, policyMaxMode, RISK_LABEL, ROUTE_TAGS, SCOPE_LABEL, TOOL_RISKS, USER_PERMISSION_MODES,
  type RouteTag, type WeakModelSetting, type PermissionEffect, type PermissionPolicy, type UserPermissionMode, type PermissionRule, type PermissionRuleInput, type Project, type RuleScope, type ToolPermissionRow, type ToolRisk,
} from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useAppState } from "../core/appState";
import { usePolicy } from "../core/policy";
import { PolicyNote } from "./PolicyNote";
import type { MessageKey } from "../i18n";
import { effectLabel, modeHint, modeLabel, riskLabel, ruleScopeLabel } from "../i18n/labels";
import { formatDate, useT } from "../i18n";
import { Info } from "./Sections";
import { DOT, Dot } from "./Dots";

const DECISION: Record<PermissionEffect, [string, MessageKey]> = {
  allow: ["t3-status--ok", "perm.runs"],
  ask: ["t3-status--warn", "perm.asks"],
  deny: ["t3-status--ring", "chat.permDenied"],
};

export interface PermissionsViewProps {
  mode: UserPermissionMode;
  /** Each project's default mode for its chats (a chat's own mode still wins). */
  projectModes?: Record<string, UserPermissionMode>;
  policy: PermissionPolicy;
  file?: string;
  rules: PermissionRule[];
  tools: ToolPermissionRow[];
  projects: Pick<Project, "id" | "name">[];
  /** Project the tool list is evaluated for ("" = no project). */
  projectId: string;
  error?: string;
  onProject: (id: string) => void;
  onMode: (m: UserPermissionMode) => void;
  /** A project's default mode; null: the default. */
  onProjectMode?: (projectId: string, m: UserPermissionMode | null) => void;
  onSave: (rule: PermissionRuleInput, id?: string) => void;
  onDelete: (id: string) => void;
}

interface Draft {
  effect: PermissionEffect;
  scope: RuleScope;
  projectId: string;
  conversationId?: string;
  tool: string;
  risk: ToolRisk | "";
  argName: string;
  argPattern: string;
  note: string;
}

const emptyDraft = (projectId: string): Draft => ({ effect: "allow", scope: "global", projectId, tool: "", risk: "", argName: "", argPattern: "", note: "" });

const draftOf = (r: PermissionRule): Draft => ({
  effect: r.effect, scope: r.scope, projectId: r.projectId ?? "", ...(r.conversationId ? { conversationId: r.conversationId } : {}),
  tool: r.tool ?? "", risk: r.risk ?? "", argName: r.arg?.name ?? "", argPattern: r.arg?.pattern ?? "", note: r.note ?? "",
});

export function inputOf(d: Draft): PermissionRuleInput {
  return {
    effect: d.effect,
    scope: d.scope,
    ...(d.scope === "project" ? { projectId: d.projectId } : {}),
    ...(d.scope === "chat" && d.conversationId ? { conversationId: d.conversationId } : {}),
    ...(d.tool.trim() ? { tool: d.tool.trim() } : {}),
    ...(d.risk ? { risk: d.risk } : {}),
    ...(d.argName.trim() && d.argPattern.trim() ? { arg: { name: d.argName.trim(), pattern: d.argPattern.trim() } } : {}),
    ...(d.note.trim() ? { note: d.note.trim() } : {}),
  };
}

/** The rule form: add a rule, or edit one. */
function RuleForm({ draft, setDraft, projects, tools, editing, onSave, onCancel }: { draft: Draft; setDraft: (d: Draft) => void; projects: PermissionsViewProps["projects"]; tools: ToolPermissionRow[]; editing: boolean; onSave: () => void; onCancel: () => void }) {
  const t = useT();
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const destructiveAllow = draft.effect === "allow" && (draft.risk === "destructive" || tools.some((x) => x.toolId === draft.tool && x.risk === "destructive"));
  return (
    <div className="rule-form" aria-label={editing ? t("perm.editRule") : t("perm.addRule")}>
      <label className="t3-field">
        <span className="t3-label">{t("perm.effect")}</span>
        <select className="t3-select" value={draft.effect} onChange={(e) => set({ effect: e.target.value as PermissionEffect })}>
          {(["allow", "ask", "deny"] as const).map((x) => <option key={x} value={x}>{effectLabel(x)}</option>)}
        </select>
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("imp.tool")}</span>
        <input className="t3-input t3-data" list="perm-tools" value={draft.tool} placeholder="files__write, revit__* or empty for a class" onChange={(e) => set({ tool: e.target.value })} />
        <datalist id="perm-tools">{tools.map((x) => <option key={x.toolId} value={x.toolId} />)}</datalist>
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("perm.riskClass")}</span>
        <select className="t3-select" value={draft.risk} onChange={(e) => set({ risk: e.target.value as ToolRisk | "" })}>
          <option value="">{t("perm.any")}</option>
          {TOOL_RISKS.map((r) => <option key={r} value={r}>{riskLabel(r)}</option>)}
        </select>
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("emb.where")}</span>
        <select className="t3-select" value={draft.scope} disabled={draft.scope === "chat"} onChange={(e) => set({ scope: e.target.value as RuleScope })}>
          <option value="global">{ruleScopeLabel("global")}</option>
          <option value="project">{t("perm.inProject")}</option>
          {draft.scope === "chat" && <option value="chat">{ruleScopeLabel("chat")}</option>}
        </select>
      </label>
      {draft.scope === "project" && (
        <label className="t3-field">
          <span className="t3-label">{t("chat.project")}</span>
          <select className="t3-select" value={draft.projectId} onChange={(e) => set({ projectId: e.target.value })}>
            <option value="">{t("ks.choose")}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <label className="t3-field">
        <span className="t3-label">{t("perm.argument")}</span>
        <input className="t3-input t3-data" value={draft.argName} placeholder={t("perm.argPh")} onChange={(e) => set({ argName: e.target.value })} />
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("perm.matches")}</span>
        <input className="t3-input t3-data" value={draft.argPattern} placeholder={t("perm.patPh")} onChange={(e) => set({ argPattern: e.target.value })} />
      </label>
      <p className="t3-faint hint rule-hint">
        {t("perm.ruleHint")}
        {destructiveAllow ? ` ${t("perm.destructiveWarn")}` : ""}
      </p>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={(!draft.tool.trim() && !draft.risk) || (draft.scope === "project" && !draft.projectId)} onClick={onSave}>{editing ? t("perm.saveRule") : t("perm.addRule")}</button>
        {editing && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>}
      </div>
    </div>
  );
}

/**
 * Settings → Permissions (9.3): the mode, the stored rules (list, add, edit, delete) and, for every
 * tool, its risk class and what happens now with the reason. Rules are only edited here, at the PC.
 */
export function PermissionsSettingsView(p: PermissionsViewProps) {
  const t = useT();
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(p.projectId));
  const [editing, setEditing] = useState<string>();
  const projectName = (id?: string) => p.projects.find((x) => x.id === id)?.name ?? id ?? "";
  const save = () => {
    p.onSave(inputOf(draft), editing);
    setEditing(undefined);
    setDraft(emptyDraft(p.projectId));
  };
  return (
    <>
      <h2 className="t3-title section">{t("perm.mode")}<Info text={t("perm.modeLead")} /></h2>
      {policyLocksMode(p.policy) && (
        <p className="t3-faint hint" role="note">
          <i className="codicon codicon-lock" aria-hidden="true" /> {p.policy.roleCap ? t("autoApprove.viewerReads", { mode: modeLabel(policyMaxMode(p.policy)) }) : t("autoApprove.locked", { mode: modeLabel(policyMaxMode(p.policy)), source: p.policy.source ?? "policy.json" })}
        </p>
      )}
      <div className="perm-modes" role="radiogroup" aria-label={t("perm.permMode")}>
        {USER_PERMISSION_MODES.map((m) => {
          const capped = capMode(m, p.policy) !== m;
          return (
            <label key={m} className="perm-mode" aria-disabled={capped}>
              <input type="radio" name="perm-mode" checked={p.mode === m} disabled={capped} onChange={() => p.onMode(m)} />
              <span>
                <span className="perm-mode-name">{modeLabel(m)}</span>
                <span className="t3-faint hint">{capped ? (p.policy.roleCap ? t("team.memberOnly") : t("perm.capped", { source: p.policy.source ?? "policy.json" })) : modeHint(m)}</span>
              </span>
            </label>
          );
        })}
      </div>
      {p.policy.maxMode && !p.policy.roleCap && <p className="t3-faint hint">{t("perm.atMost", { mode: modeLabel(p.policy.maxMode) })}</p>}
      {p.policy.autoApprove === "off" && <p className="t3-faint hint">{t("autoApprove.policyOff")}</p>}

      {p.onProjectMode && p.projects.length > 0 && (
        <>
          <h3 className="t3-label section">{t("autoApprove.projectDefault")}<Info text={t("autoApprove.projectDefaultLead")} /></h3>
          <table className="t3-table" aria-label={t("autoApprove.projectDefault")}>
            <tbody>
              {p.projects.map((x) => {
                const own = p.projectModes?.[x.id];
                return (
                  <tr key={x.id}>
                    <td>{x.name}</td>
                    <td>
                      <select className="t3-select" aria-label={t("autoApprove.projectDefault") + ": " + x.name} value={own ?? ""} onChange={(e) => p.onProjectMode!(x.id, (e.target.value || null) as UserPermissionMode | null)}>
                        <option value="">{t("autoApprove.useDefault", { mode: modeLabel(p.mode) })}</option>
                        {USER_PERMISSION_MODES.map((m) => {
                          const capped = capMode(m, p.policy) !== m;
                          return <option key={m} value={m} disabled={capped && own !== m}>{modeLabel(m)}{capped ? ` (${t("autoApprove.capped")})` : ""}</option>;
                        })}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      <h2 className="t3-title section">{t("perm.rules")}</h2>
      {p.rules.length ? (
        <table className="t3-table" aria-label={t("perm.permRules")}>
          <thead>
            <tr>
              <th>{t("perm.effect")}</th>
              <th>{t("perm.toolOrClass")}</th>
              <th>{t("emb.where")}</th>
              <th>{t("perm.argument")}</th>
              <th>{t("perm.made")}</th>
              <th aria-label={t("perm.actions")} />
            </tr>
          </thead>
          <tbody>
            {p.rules.map((r) => (
              <tr key={r.id} title={describeRule(r)}>
                <td><span className="t3-tag">{effectLabel(r.effect)}</span></td>
                <td className="t3-data">{r.tool ?? ""}{r.tool && r.risk ? DOT : ""}{r.risk ? riskLabel(r.risk) : ""}</td>
                <td>{r.scope === "project" ? t("perm.projectN", { name: projectName(r.projectId) }) : r.scope === "chat" ? t("perm.oneChat") : ruleScopeLabel("global")}</td>
                <td className="t3-data">{r.arg ? t("perm.argMatches", { name: r.arg.name, pattern: r.arg.pattern }) : ""}</td>
                <td className="t3-muted">
                  {r.source === "prompt" ? t("perm.approvalCard") : t("app.railSettings")}
                  {r.off === "expired" ? <> <span className="t3-tag">{t("perm.ruleExpired")}</span></> : r.expiresAt ? <><Dot />{t("perm.ruleUntil", { date: formatDate(r.expiresAt) })}</> : null}
                  {r.off === "addin_changed" && <> <span className="t3-tag" title={t("perm.ruleAddinChangedHint", { version: r.addinVersion ?? "" })}>{t("perm.ruleAddinChanged")}</span></>}
                  {r.off === "addin_unknown" && <><Dot />{t("perm.ruleAddinOnly", { version: r.addinVersion ?? "" })}</>}
                </td>
                <td className="perm-actions">
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => (setEditing(r.id), setDraft(draftOf(r)))}>{t("common.edit")}</button>
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => p.onDelete(r.id)}>{t("common.delete")}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="t3-faint hint">{t("perm.noRules")}</p>
      )}
      <RuleForm draft={draft} setDraft={setDraft} projects={p.projects} tools={p.tools} editing={!!editing} onSave={save} onCancel={() => (setEditing(undefined), setDraft(emptyDraft(p.projectId)))} />
      {p.error && <p className="hint err" role="alert">{p.error}</p>}
      {p.file && <p className="t3-faint hint">{t.rich("perm.savedIn", { file: <span className="t3-data">{p.file}</span> })}</p>}

      <h2 className="t3-title section">{t("run.tools")}<Info text={t("perm.toolsLead")} /></h2>
      <div className="perm-tools-head">
        <label className="t3-field perm-project">
          <span className="t3-label">{t("perm.inProjectLabel")}</span>
          <select className="t3-select" value={p.projectId} onChange={(e) => p.onProject(e.target.value)} aria-label={t("perm.evalIn")}>
            <option value="">{t("perm.noProject")}</option>
            {p.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
      </div>
      <ToolGroups tools={p.tools} />
    </>
  );
}

/** The tools grouped by server, closed: one line per server with its counts; open a group, or filter, to see its tools. Why: on hover. */
export function ToolGroups({ tools }: { tools: ToolPermissionRow[] }) {
  const t = useT();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? tools.filter((x) => `${x.toolId} ${x.title ?? ""}`.toLowerCase().includes(needle)) : tools;
  const groups = new Map<string, ToolPermissionRow[]>();
  for (const x of shown) groups.set(x.server, [...(groups.get(x.server) ?? []), x]);
  return (
    <div className="perm-groups">
      <input className="t3-input perm-filter" type="search" value={q} placeholder={t("perm.findTool")} aria-label={t("perm.findTool")} onChange={(e) => setQ(e.target.value)} />
      {[...groups].map(([server, rows]) => {
        const n = (d: PermissionEffect) => rows.filter((x) => x.verdict.decision === d).length;
        return (
          <details key={server} className="perm-group" open={!!needle}>
            <summary>
              <span className="perm-group-name">{server}</span>
              <span className="perm-group-counts">
                {(["allow", "ask", "deny"] as const).map((d) => n(d) > 0 && <span key={d} className={`t3-status ${DECISION[d][0]}`}>{n(d)} {t(DECISION[d][1])}</span>)}
              </span>
            </summary>
            <table className="t3-table" aria-label={server}>
              <tbody>
                {rows.map((x) => {
                  const [cls, labelKey] = DECISION[x.verdict.decision];
                  return (
                    <tr key={x.toolId} title={x.verdict.reason}>
                      <td className="t3-data" title={x.title ?? x.toolId}>{x.name}</td>
                      <td><span className={`t3-tag${x.risk === "read" ? "" : " tag-write"}`}>{riskLabel(x.risk)}</span></td>
                      <td><span className={`t3-status ${cls}`}>{t(labelKey)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </details>
        );
      })}
      {needle && shown.length === 0 && <p className="t3-faint hint">{t("perm.noToolMatch")}</p>}
    </div>
  );
}

/**
 * Writes from a weak model (question 29): under this score on the router's eval cases, a model's writes
 * always preview and ask, Auto included. Off until the user sets the number.
 */
export function WeakModelsSettings({ value, onSave }: { value?: WeakModelSetting; onSave: (s: WeakModelSetting | null) => void }) {
  const t = useT();
  const [pct, setPct] = useState(value ? String(Math.round(value.minAccuracy * 100)) : "");
  const [tag, setTag] = useState<RouteTag>(value?.tag ?? "revit");
  const [unmeasured, setUnmeasured] = useState<WeakModelSetting["unmeasured"]>(value?.unmeasured ?? "trust");
  useEffect(() => {
    setPct(value ? String(Math.round(value.minAccuracy * 100)) : "");
    setTag(value?.tag ?? "revit");
    setUnmeasured(value?.unmeasured ?? "trust");
  }, [value]);
  const n = Number(pct);
  const valid = pct.trim() !== "" && Number.isFinite(n) && n >= 1 && n <= 100;
  return (
    <>
      <h2 className="t3-title section">{t("perm.weakTitle")}</h2>
      <p className="t3-muted hint">{t("perm.weakLead")}</p>
      <div className="rule-form" aria-label={t("perm.weakTitle")}>
        <label className="t3-field">
          <span className="t3-label">{t("perm.weakMin")}</span>
          <input className="t3-input t3-data" type="number" min={1} max={100} step={1} value={pct} placeholder={t("perm.weakOff")} onChange={(e) => setPct(e.target.value)} />
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("perm.weakTag")}</span>
          <select className="t3-select" value={tag} onChange={(e) => setTag(e.target.value as RouteTag)}>
            {ROUTE_TAGS.map((x) => <option key={x} value={x}>{t(`route.tag_${x}` as MessageKey)}</option>)}
          </select>
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("perm.weakUnmeasured")}</span>
          <select className="t3-select" value={unmeasured} onChange={(e) => setUnmeasured(e.target.value as WeakModelSetting["unmeasured"])}>
            <option value="trust">{t("perm.weakTrust")}</option>
            <option value="ask">{t("perm.weakAsk")}</option>
          </select>
        </label>
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!valid} onClick={() => onSave({ minAccuracy: n / 100, tag, unmeasured })}>{t("common.save")}</button>
        {value && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onSave(null)}>{t("perm.weakTurnOff")}</button>}
      </div>
      <p className="t3-faint hint">{value ? t("perm.weakOn", { pct: Math.round(value.minAccuracy * 100) }) : t("perm.weakIsOff")}</p>
    </>
  );
}

/** The page with its data. */
export function PermissionsSettings() {
  const t = useT();
  const core = useCore();
  const [data, setData] = useState<{ mode: UserPermissionMode; projectModes: Record<string, UserPermissionMode>; policy: PermissionPolicy; file?: string; rules: PermissionRule[]; weakModels?: WeakModelSetting }>();
  const [tools, setTools] = useState<ToolPermissionRow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  // Tools are explained in the current project (the project bar) unless another one is picked here.
  const [projectId, setProjectId] = useState(useAppState().projectId);
  const [error, setError] = useState<string>();
  const policy = usePolicy();
  const load = useCallback(async () => {
    try {
      const s = await core.call("permissions.get", {});
      setData({ mode: s.mode, projectModes: s.projectModes ?? {}, policy: s.policy, ...(s.file ? { file: s.file } : {}), rules: s.rules, ...(s.weakModels ? { weakModels: s.weakModels } : {}) });
      setTools(await core.call("permissions.explain", projectId ? { projectId } : {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [core, projectId]);
  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);
  useEffect(() => {
    void load();
  }, [load]);
  const act = (f: () => Promise<unknown>) => {
    setError(undefined);
    f().then(load, (e: Error) => setError(e.message));
  };
  if (!data) return <p className="t3-faint hint">{error ?? t("common.loading")}</p>;
  return (
    <>
    <PolicyNote state={policy} show={(!!data.policy.maxMode && !data.policy.roleCap) || data.policy.autoApprove === "off"}>
      {[data.policy.maxMode && !data.policy.roleCap ? t("policy.lineMaxMode", { mode: modeLabel(data.policy.maxMode) }) : "", data.policy.autoApprove === "off" ? t("autoApprove.policyOff") : ""].filter(Boolean).join(". ") || null}
    </PolicyNote>
    <PermissionsSettingsView
      {...data} tools={tools} projects={projects} projectId={projectId} {...(error ? { error } : {})}
      onProject={setProjectId}
      onMode={(mode) => act(() => core.call("permissions.setMode", { mode }))}
      onProjectMode={(id, mode) => act(() => core.call("permissions.setMode", { mode, projectId: id }))}
      onSave={(rule, id) => act(() => (id ? core.call("permissions.updateRule", { id, rule }) : core.call("permissions.addRule", { rule })))}
      onDelete={(id) => act(() => core.call("permissions.deleteRule", { id }))}
    />
    <WeakModelsSettings {...(data.weakModels ? { value: data.weakModels } : {})} onSave={(setting) => act(() => core.call("permissions.setWeakModels", { setting }))} />
    </>
  );
}
