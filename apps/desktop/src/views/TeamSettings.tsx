import { useFeature } from "../core/features";
import { TEAM_ITEM_KINDS, toTeamKey, type ItPolicyState, type Project, type TeamAuthor, type TeamItemKind, type TeamItemStatus, type TeamSettings, type TeamState } from "@t3lab/protocol";
import { ScanFlags } from "./LearningParts";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { formatDateTime, useT, type MessageKey } from "../i18n";
import { PolicyNote } from "./PolicyNote";
import { usePolicy } from "../core/policy";
import { Info } from "./Sections";
import { FolderField } from "./FolderField";
import { DOT, Dot } from "./Dots";
import { reloadRoles, useRoleLock } from "../core/roles";
import { LockText, RoleChip } from "./RoleChip";
import { TeamPeople } from "./TeamPeople";

const KIND_LABEL: Record<TeamItemKind, MessageKey> = {
  skill: "team.kindSkill",
  checks: "team.kindChecks",
  knowledge: "team.kindKnowledge",
  prices: "team.kindPrices",
  extension: "team.kindExtension",
};
const KIND_HINT: Record<TeamItemKind, MessageKey> = {
  skill: "team.kindSkillHint",
  checks: "team.kindChecksHint",
  knowledge: "team.kindKnowledgeHint",
  prices: "team.kindPricesHint",
  extension: "team.kindExtensionHint",
};
const STATUS_LABEL: Record<TeamItemStatus, MessageKey> = {
  synced: "team.statusSynced",
  "changed-here": "team.statusChangedHere",
  "here-only": "team.statusHereOnly",
  "team-only": "team.statusTeamOnly",
  offered: "team.statusOffered",
  "not-from-lead": "team.statusNotFromLead",
};

const who = (a: TeamAuthor) => `${a.user} @ ${a.machine}`;

/**
 * Settings → Team (v2, docs/architecture.md "Team sync"): share skills, project checks, knowledge-base
 * settings, model prices and extensions with the office through a shared folder. No server, no account.
 */
export function TeamSettings() {
  const t = useT();
  const core = useCore();
  const policy = usePolicy();
  const [state, setState] = useState<TeamState>();
  const [draft, setDraft] = useState<TeamSettings>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();

  const take = useCallback((s: TeamState) => {
    setState(s);
    setDraft(s.settings);
  }, []);
  // Also when the switch changed on the Features page: this page stays mounted.
  const switchedOn = useFeature("teamSync")?.on;
  useEffect(() => {
    core.call("team.get", {}).then(take).catch((e: Error) => setStatus({ ok: false, text: e.message }));
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core, take, switchedOn]);

  if (!state || !draft) return status ? <p className="hint err" role="alert">{status.text}</p> : <p className="t3-faint hint">{t("common.loading")}</p>;

  const act = async (fn: () => Promise<TeamState>, ok?: string) => {
    setBusy(true);
    setStatus(undefined);
    try {
      take(await fn());
      // Another folder or team sync on or off: other roles.
      void reloadRoles(core);
      if (ok) setStatus({ ok: true, text: ok });
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <TeamSettingsView
      state={state} draft={draft} projects={projects} busy={busy} status={status} policy={policy}
      onDraft={(patch) => {
        setDraft({ ...draft, ...patch });
        setStatus(undefined);
      }}
      onSave={() => void act(() => core.call("team.set", { settings: draft }), t("team.saved"))}
      onSync={() => void act(() => core.call("team.sync", {}))}
      onConflict={(id, action, acceptFlagged) => void act(() => core.call("team.conflict", { id, action, ...(acceptFlagged ? { acceptFlagged } : {}) }))}
      onAdd={(id) => void act(() => core.call("team.addExtension", { id }))}
    />
  );
}

export interface TeamSettingsViewProps {
  state: TeamState;
  draft: TeamSettings;
  projects: Pick<Project, "id" | "name">[];
  busy: boolean;
  status?: { ok: boolean; text: string } | undefined;
  policy?: ItPolicyState | undefined;
  onDraft: (patch: Partial<TeamSettings>) => void;
  onSave: () => void;
  onSync: () => void;
  onConflict: (id: string, action: "use" | "dismiss", acceptFlagged?: boolean) => void;
  onAdd: (id: string) => void;
}

export function TeamSettingsView({ state, draft, projects, busy, status, policy, onDraft: set, onSave, onSync, onConflict, onAdd }: TeamSettingsViewProps) {
  const t = useT();
  const off = state.policy.off;
  const publishLock = useRoleLock("publish");
  const addLock = useRoleLock("addListedConnector");
  const changed = JSON.stringify(draft) !== JSON.stringify(state.settings);
  const linked = (id: string) => draft.projects.find((p) => p.projectId === id);
  const link = (p: Pick<Project, "id" | "name">, on: boolean) => set({ projects: on ? [...draft.projects, { projectId: p.id, key: toTeamKey(p.name) }] : draft.projects.filter((x) => x.projectId !== p.id) });
  const last = state.lastSync;

  return (
    <div className="team">
      <PolicyNote state={policy} show={off || state.policy.followOnly || !!state.policy.folder}>
        {off ? t("team.policyOff") : [state.policy.followOnly ? t("team.policyFollow") : "", state.policy.folder ? t("team.policyFolder", { folder: state.policy.folder }) : ""].filter(Boolean).join(" ")}
      </PolicyNote>

      <div className="team-row">
        <button type="button" className="t3-switch" role="switch" aria-checked={draft.enabled} aria-label={t("team.enable")} disabled={off} onClick={() => set({ enabled: !draft.enabled })} />
        <span>{t("team.enable")}</span>
      </div>

      <label className="t3-field team-folder">
        <span className="t3-label">{t("team.folder")}<Info text={t("team.folderHint")} /></span>
        <FolderField value={state.policy.folder ?? draft.folder} disabled={off || !!state.policy.folder} placeholder={"\\\\server\\bim\\T3Lab team"} onChange={(folder) => set({ folder })} />
      </label>

      <fieldset className="team-role" disabled={off}>
        <legend className="t3-label">{t("team.role")}</legend>
        <label><input type="radio" name="team-role" checked={state.policy.followOnly || !!publishLock || draft.role === "follow"} onChange={() => set({ role: "follow" })} /> {t("team.roleFollow")}<Info text={t("team.roleFollowHint")} /></label>
        <label><input type="radio" name="team-role" checked={!state.policy.followOnly && !publishLock && draft.role === "publish"} disabled={state.policy.followOnly || !!publishLock} onChange={() => set({ role: "publish" })} /> {t("team.rolePublish")}<Info text={t("team.rolePublishHint")} /></label>
        <LockText lock={publishLock} />
      </fieldset>

      <fieldset className="team-kinds" disabled={off}>
        <legend className="t3-label">{t("team.items")}</legend>
        {TEAM_ITEM_KINDS.map((k) => (
          <label key={k}><input type="checkbox" checked={draft.kinds[k]} onChange={(e) => set({ kinds: { ...draft.kinds, [k]: e.target.checked } })} /> {t(KIND_LABEL[k])}<Info text={t(KIND_HINT[k])} /></label>
        ))}
        <p className="t3-faint hint">{t("team.neverShared")}</p>
      </fieldset>

      {(state.policy.followOnly || draft.role === "follow") ? (
        <div className="team-row">
          <button type="button" className="t3-switch" role="switch" aria-checked={draft.shareLearning} aria-label={t("team.shareLearning")} disabled={off} onClick={() => set({ shareLearning: !draft.shareLearning })} />
          <span>{t("team.shareLearning")}<Info text={t("team.shareLearningHint")} /></span>
        </div>
      ) : state.learning?.waiting ? (
        <p className="t3-faint hint">{t("team.learningWaiting", { n: state.learning.waiting })}</p>
      ) : null}

      {(draft.kinds.checks || draft.kinds.knowledge) && (
        <fieldset className="team-kinds" disabled={off}>
          <legend className="t3-label">{t("team.projects")}<Info text={t("team.projectsHint")} /></legend>
          {projects.map((p) => {
            const l = linked(p.id);
            return (
              <label key={p.id} className="team-project">
                <input type="checkbox" checked={!!l} onChange={(e) => link(p, e.target.checked)} /> {p.name}
                {l && <input className="t3-input t3-data" aria-label={t("team.projectKey", { name: p.name })} value={l.key} onChange={(e) => set({ projects: draft.projects.map((x) => (x.projectId === p.id ? { ...x, key: e.target.value.toLowerCase() } : x)) })} />}
              </label>
            );
          })}
        </fieldset>
      )}

      <label className="t3-field">
        <span className="t3-label">{t("team.interval")}</span>
        <span className="guard-num">
          <input className="t3-input t3-data" type="number" min={1} max={1440} value={draft.intervalMinutes} disabled={off} onChange={(e) => set({ intervalMinutes: Math.min(1440, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
          <span className="t3-faint">min</span>
        </span>
      </label>

      <div className="team-row">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={off || !changed || busy} onClick={onSave}>{t("common.save")}</button>
        <button className="t3-btn t3-btn--sm" disabled={off || changed || busy || !state.settings.enabled} onClick={onSync}>{busy ? t("team.syncing") : t("team.syncNow")}</button>
        {status && <span className={status.ok ? "t3-faint" : "hint err"} role={status.ok ? undefined : "alert"}>{status.text}</span>}
      </div>
      <p className="t3-faint hint">{t("team.me", { who: who(state.me) })} <RoleChip /></p>

      <TeamPeople />

      <h3 className="t3-label subsection">{t("team.lastSync")}</h3>
      {!last ? (
        <p className="t3-faint">{t("team.notYet")}</p>
      ) : last.skipped ? (
        <p className="hint warn">{formatDateTime(last.at)}<Dot />{last.skipped}</p>
      ) : (
        <p className="t3-muted">{t("team.lastSyncLine", { at: formatDateTime(last.at), pulled: last.pulled, pushed: last.pushed, conflicts: last.conflicts })}</p>
      )}
      {last && last.problems.length > 0 && (
        <ul className="team-problems" aria-label={t("team.problems")}>
          {last.problems.map((p) => <li key={p.file}><span className="t3-data">{p.file}</span> <span className="hint err">{p.message}</span></li>)}
        </ul>
      )}

      {state.conflicts.length > 0 && (
        <>
          <h3 className="t3-label subsection">{t("team.conflicts")}<Info text={t("team.conflictsHint")} /></h3>
          <table className="t3-table">
            <thead><tr><th>{t("team.item")}</th><th>{t("team.kept")}</th><th>{t("team.won")}</th><th /></tr></thead>
            <tbody>
              {state.conflicts.map((c) => (
                <tr key={c.id}>
                  <td>{c.label} <span className="t3-tag">{t(KIND_LABEL[c.kind])}</span>{c.held && <div className="team-held"><span className="t3-status t3-status--warn">{t("learn.held")}</span><p className="t3-faint hint">{t("learn.heldHint")}</p><ScanFlags flags={c.flags ?? []} /></div>}</td>
                  <td>{c.copyOf === "mine" ? t("team.copyMine") : t("team.copyTheirs")} <span className="t3-faint">{who(c.copyBy)}{c.copyAt ? `${DOT}${formatDateTime(c.copyAt)}` : ""}</span>{c.file && <div className="t3-data t3-faint">{c.file}</div>}</td>
                  <td className="t3-faint">{who(c.winnerBy)}{c.winnerAt ? `${DOT}${formatDateTime(c.winnerAt)}` : ""}</td>
                  <td className="row-actions">
                    {c.held
                      ? <button className="t3-btn t3-btn--sm t3-btn--danger" disabled={busy} onClick={() => onConflict(c.id, "use", true)}>{t("learn.acceptAnyway")}</button>
                      : state.role === "publish" && c.kind !== "extension" && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onConflict(c.id, "use")}>{t("team.useThis")}</button>}
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onConflict(c.id, "dismiss")}>{t("team.dismiss")}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {state.offered.length > 0 && (
        <>
          <h3 className="t3-label subsection">{t("team.offered")}<Info text={t("team.offeredHint")} /></h3>
          <table className="t3-table">
            <tbody>
              {state.offered.map((x) => (
                <tr key={x.id}>
                  <td>{x.label} {x.installed && <span className="t3-tag">{t("team.installedDiffers")}</span>}</td>
                  <td className="t3-data">{x.url ?? [x.command, ...x.args].join(" ")}</td>
                  <td className="t3-faint">{x.envNames.length + x.headerNames.length ? t("team.secretsToFill", { list: [...x.envNames, ...x.headerNames].join(", ") }) : ""}</td>
                  <td className="t3-faint">{who(x.by)}<Dot />{formatDateTime(x.at)}</td>
                  <td className="row-actions"><LockText lock={addLock} /> <button className="t3-btn t3-btn--sm" disabled={busy || !!addLock} onClick={() => onAdd(x.id)}>{t("common.add")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h3 className="t3-label subsection">{t("team.itemList")}</h3>
      {state.items.length === 0 ? (
        <p className="t3-faint">{t("team.noItems")}</p>
      ) : (
        <table className="t3-table">
          <thead><tr><th>{t("team.item")}</th><th>{t("team.kind")}</th><th>{t("team.status")}</th><th className="n">{t("team.version")}</th><th>{t("team.changedBy")}</th></tr></thead>
          <tbody>
            {state.items.map((i) => (
              <tr key={`${i.kind}/${i.key}`}>
                <td>{i.label} <span className="t3-data t3-faint">{i.key}</span></td>
                <td>{t(KIND_LABEL[i.kind])}</td>
                <td><span className={`t3-status ${i.status === "synced" ? "t3-status--ok" : i.status === "changed-here" ? "t3-status--warn" : "t3-status--ring"}`}>{t(STATUS_LABEL[i.status])}</span></td>
                <td className="n t3-data">{i.version ?? "—"}</td>
                <td className="t3-faint">{i.by ? `${who(i.by)}${DOT}${i.at ? formatDateTime(i.at) : ""}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
