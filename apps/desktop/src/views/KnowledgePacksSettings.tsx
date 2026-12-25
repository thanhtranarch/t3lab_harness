import type { ItPolicyState, KnowledgePackInfo, PackLayer, PacksState, Project } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { usePolicy } from "../core/policy";
import { formatDateTime, useT, type MessageKey } from "../i18n";
import { FolderField } from "./FolderField";
import { PolicyNote } from "./PolicyNote";
import { Info } from "./Sections";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const SOURCE: Record<PackLayer, MessageKey> = { builtin: "kpacks.srcBuiltin", team: "kpacks.srcTeam", project: "kpacks.srcProject" };

/** Where a pack came from, as the page words it. */
function sourceOf(p: KnowledgePackInfo): MessageKey {
  return p.updated ? "kpacks.srcUpdated" : SOURCE[p.layer];
}

export interface NewPackInput {
  id: string;
  title: string;
  version: string;
  licence: string;
  description?: string;
  rules?: string;
}

/** A company pack made in the app: the fields, and optionally one rule file pasted as JSON. */
function NewPack({ busy, onCreate }: { busy: boolean; onCreate: (p: NewPackInput) => void }) {
  const t = useT();
  const lock = useRoleLock("editOwnSkills");
  const [f, setF] = useState({ id: "", title: "", version: "1.0.0", licence: "Company internal", description: "", rules: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const ready = /^[a-z0-9][a-z0-9-]{0,59}$/.test(f.id) && !!f.title.trim() && /^\d+\.\d+\.\d+$/.test(f.version) && !!f.licence.trim();
  return (
    <details className="kpacks-new">
      <summary>{t("kpacks.newTitle")}</summary>
      <div className="kpacks-form">
        <label className="t3-field"><span className="t3-label">{t("kpacks.fId")}</span><input className="t3-input t3-data" aria-label={t("kpacks.fId")} value={f.id} onChange={set("id")} /></label>
        <label className="t3-field"><span className="t3-label">{t("kpacks.fTitle")}</span><input className="t3-input" aria-label={t("kpacks.fTitle")} value={f.title} onChange={set("title")} /></label>
        <label className="t3-field"><span className="t3-label">{t("kpacks.fVersion")}</span><input className="t3-input t3-data" aria-label={t("kpacks.fVersion")} value={f.version} onChange={set("version")} /></label>
        <label className="t3-field"><span className="t3-label">{t("kpacks.fLicence")}</span><input className="t3-input" aria-label={t("kpacks.fLicence")} value={f.licence} onChange={set("licence")} /></label>
        <label className="t3-field"><span className="t3-label">{t("kpacks.fDescription")}</span><input className="t3-input" aria-label={t("kpacks.fDescription")} value={f.description} onChange={set("description")} /></label>
        <label className="t3-field"><span className="t3-label">{t("kpacks.fRules")}<Info text={t("kpacks.fRulesHint")} /></span><textarea className="t3-input t3-data" rows={4} aria-label={t("kpacks.fRules")} value={f.rules} onChange={set("rules")} /></label>
        <div><button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !ready || !!lock} onClick={() => onCreate({ id: f.id, title: f.title.trim(), version: f.version, licence: f.licence.trim(), ...(f.description.trim() ? { description: f.description.trim() } : {}), ...(f.rules.trim() ? { rules: f.rules } : {}) })}>{t("kpacks.create")}</button> <LockText lock={lock} /></div>
      </div>
    </details>
  );
}

export interface KnowledgePacksViewProps {
  state: PacksState;
  projects: Pick<Project, "id" | "name">[];
  projectId: string;
  busy: boolean;
  status?: { ok: boolean; text: string } | undefined;
  policy?: ItPolicyState | undefined;
  feedDraft: string;
  autoDraft: boolean;
  folderDraft?: string;
  onProject: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  onCreate: (p: NewPackInput) => void;
  onPublish: (target: { id?: string; dir?: string }) => void;
  onFolder?: (dir: string) => void;
  onFeed: (feed: string, autoApply: boolean) => void;
  onSaveFeed: () => void;
  onCheck: () => void;
  onApply: (id: string) => void;
  onRollback: (id: string) => void;
}

/** Settings → Knowledge packs (cards BK18, BK20): the packs from each source, per project on/off, company packs, updates. */
export function KnowledgePacksView(p: KnowledgePacksViewProps) {
  const t = useT();
  const publishLock = useRoleLock("publish");
  const { state, busy } = p;
  const u = state.updates;
  const off = u.policy === "off";
  const reviewText = (k: KnowledgePackInfo) =>
    k.review && k.review.state !== "draft" ? t(k.review.state === "published" ? "kpacks.reviewPublished" : "kpacks.reviewReviewed", { who: k.review.by ?? "", day: k.review.on ?? "" }) : t("kpacks.reviewDraft");
  const publisher = (k: KnowledgePackInfo) => (k.publishedBy ? t("kpacks.publishedBy", { who: `${k.publishedBy.user} @ ${k.publishedBy.machine}`, when: k.publishedAt ? formatDateTime(k.publishedAt) : "" }) : "");
  return (
    <div className="kpacks">
      <PolicyNote state={p.policy} show={off || u.pinned}>
        {[off ? t("kpacks.policyOff") : "", u.pinned ? t("kpacks.policyPinned", { feed: u.feed }) : ""].filter(Boolean).join(" ")}
      </PolicyNote>

      <label className="t3-field kpacks-project">
        <span className="t3-label">{t("kpacks.project")}</span>
        <select className="t3-input" aria-label={t("kpacks.project")} value={p.projectId} onChange={(e) => p.onProject(e.target.value)}>
          <option value="">{t("kpacks.noProject")}</option>
          {p.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <span className="t3-faint hint">{p.projectId ? t("kpacks.projectHint") : t("kpacks.pickProject")}</span>
      </label>

      {state.packs.length === 0 ? <p className="t3-faint hint">{t("kpacks.none")}</p> : (
        <table className="t3-table kpacks-table">
          <thead><tr><th>{t("kpacks.colPack")}</th><th>{t("kpacks.colVersion")}</th><th>{t("kpacks.colSource")}</th><th>{t("kpacks.colLicence")}</th><th>{t("kpacks.colOn")}</th></tr></thead>
          <tbody>
            {state.packs.map((k) => (
              <tr key={k.id}>
                <td>
                  <strong>{k.title}</strong> <span className="t3-data t3-faint">{k.id}</span>
                  {k.description && <div className="t3-muted hint">{k.description}</div>}
                  {publisher(k) && <div className="t3-faint hint">{publisher(k)}</div>}
                  {k.layer === "team" && <div className="t3-faint hint">{t("kpacks.readOnly")}</div>}
                  {k.overrides.length > 0 && <div className="t3-faint hint">{t("kpacks.replaces", { versions: k.overrides.map((o) => `${t(SOURCE[o.layer])} ${o.version}`).join(", ") })}</div>}
                  <div className="t3-faint hint" data-review={k.review?.state ?? "draft"}>{reviewText(k)}</div>
                  {k.freshness?.stale && <div className="hint warn" role="status">{t("kpacks.stale", { day: k.freshness.dueOn ?? k.freshness.staleSources[0]?.dueOn ?? "" })}</div>}
                  {(k.freshness?.unconfirmed.length ?? 0) > 0 && <div className="t3-faint hint">{t("kpacks.unconfirmed", { list: k.freshness!.unconfirmed.map((x) => x.title).join("; ") })}</div>}
                  {k.problems.map((m) => <div key={m} className="hint warn">{m}</div>)}
                </td>
                <td className="t3-data">{k.version}</td>
                <td>{t(sourceOf(k))}</td>
                <td>{k.licence}</td>
                <td>
                  <button type="button" className="t3-switch" role="switch" aria-checked={!k.disabled} aria-label={t("kpacks.enableFor", { pack: k.title })} disabled={!p.projectId || busy} onClick={() => p.onToggle(k.id, !!k.disabled)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3 className="t3-title section">{t("kpacks.companyTitle")}<Info text={t("kpacks.companyLead")} /></h3>
      {state.publishBlocked && <p className="hint warn">{state.publishBlocked}</p>}
      {state.drafts.length > 0 && (
        <table className="t3-table">
          <thead><tr><th>{t("kpacks.colPack")}</th><th>{t("kpacks.colVersion")}</th><th>{t("kpacks.colTeam")}</th><th /></tr></thead>
          <tbody>
            {state.drafts.map((d) => (
              <tr key={d.id}>
                <td><strong>{d.title}</strong> <span className="t3-data t3-faint">{d.id}</span></td>
                <td className="t3-data">{d.version}</td>
                <td className="t3-data">{d.published ?? t("kpacks.notPublished")}</td>
                <td><button className="t3-btn t3-btn--sm" disabled={busy || !state.canPublish || !!publishLock} title={publishLock ? t(publishLock) : undefined} onClick={() => p.onPublish({ id: d.id })}>{t("kpacks.publish")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <NewPack busy={busy} onCreate={p.onCreate} />
      <label className="t3-field">
        <span className="t3-label">{t("kpacks.fromFolder")}<Info text={t("kpacks.fromFolderHint")} /></span>
        <FolderField value={p.folderDraft ?? ""} placeholder={"C:\\BIM\\packs\\company"} disabled={!state.canPublish} onChange={(v) => p.onFolder?.(v)} />
      </label>
      <div><button className="t3-btn t3-btn--sm" disabled={busy || !state.canPublish || !p.folderDraft || !!publishLock} onClick={() => p.onPublish({ dir: p.folderDraft! })}>{t("kpacks.publishFolder")}</button> <LockText lock={publishLock} /></div>

      <h3 className="t3-title section">{t("kpacks.updatesTitle")}<Info text={t("kpacks.updatesLead")} /></h3>
      <label className="t3-field">
        <span className="t3-label">{t("kpacks.feed")}<Info text={t("kpacks.feedHint")} /></span>
        <input className="t3-input t3-data" aria-label={t("kpacks.feed")} value={p.feedDraft} disabled={off || u.pinned} placeholder="https://packs.example.com/feed.json" onChange={(e) => p.onFeed(e.target.value, p.autoDraft)} />
      </label>
      <div className="team-row">
        <button type="button" className="t3-switch" role="switch" aria-checked={p.autoDraft && u.policy === "auto"} aria-label={t("kpacks.auto")} disabled={off || u.policy !== "auto"} onClick={() => p.onFeed(p.feedDraft, !p.autoDraft)} />
        <span>{t("kpacks.auto")}</span>
        <span className="t3-faint hint">{u.policy === "auto" ? t("kpacks.autoAllowed") : t("kpacks.autoNeedsPolicy")}</span>
      </div>
      <div className="team-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={off || u.pinned || busy} onClick={p.onSaveFeed}>{t("common.save")}</button>
        <button className="t3-btn t3-btn--sm" disabled={off || busy || !u.feed} onClick={p.onCheck}>{t("kpacks.check")}</button>
      </div>
      {u.checkedAt && !u.error && <p className="t3-muted hint">{t("kpacks.checked", { when: formatDateTime(u.checkedAt) })} {u.signed ? t("kpacks.signed") : t("kpacks.hashOnly")}</p>}
      {u.error && <p className="hint err" role="alert">{u.error}</p>}
      {u.checkedAt && !u.error && u.offers.length === 0 && <p className="t3-faint hint">{t("kpacks.upToDate")}</p>}
      {u.offers.length > 0 && (
        <table className="t3-table">
          <thead><tr><th>{t("kpacks.colPack")}</th><th>{t("kpacks.colInstalled")}</th><th>{t("kpacks.colAvailable")}</th><th /></tr></thead>
          <tbody>
            {u.offers.map((o) => (
              <tr key={o.id}>
                <td><strong>{o.title}</strong> <span className="t3-data t3-faint">{o.id}</span>{o.licence && <span className="t3-faint"> · {o.licence}</span>}</td>
                <td className="t3-data">{o.current ?? t("kpacks.notInstalled")}</td>
                <td className="t3-data">{o.available}</td>
                <td><button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || off} onClick={() => p.onApply(o.id)}>{t("kpacks.update")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {u.rollback.length > 0 && (
        <ul className="kpacks-rollback">
          {u.rollback.map((r) => (
            <li key={r.id}>
              <span className="t3-data">{r.id}</span> <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy || off} onClick={() => p.onRollback(r.id)}>{t("kpacks.rollback", { version: r.version })}</button>
            </li>
          ))}
        </ul>
      )}
      {p.status && <p className={`hint ${p.status.ok ? "" : "err"}`} role={p.status.ok ? "status" : "alert"}>{p.status.text}</p>}
    </div>
  );
}

export function KnowledgePacksSettings() {
  const t = useT();
  const core = useCore();
  const policy = usePolicy();
  const [state, setState] = useState<PacksState>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [feed, setFeed] = useState("");
  const [auto, setAuto] = useState(false);
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();

  const take = useCallback((s: PacksState) => {
    setState(s);
    setFeed(s.updates.feed);
    setAuto(s.updates.autoApply);
  }, []);
  useEffect(() => {
    core.call("packs.list", projectId ? { projectId } : {}).then(take).catch((e: Error) => setStatus({ ok: false, text: e.message }));
  }, [core, take, projectId]);
  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);

  if (!state) return status ? <p className="hint err" role="alert">{status.text}</p> : <p className="t3-faint hint">{t("common.loading")}</p>;

  const act = async (fn: () => Promise<PacksState>, ok?: string) => {
    setBusy(true);
    setStatus(undefined);
    try {
      const s = await fn();
      take(s);
      if (ok) setStatus({ ok: true, text: ok });
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <KnowledgePacksView
      state={state} projects={projects} projectId={projectId} busy={busy} status={status} policy={policy} feedDraft={feed} autoDraft={auto} folderDraft={folder}
      onProject={setProjectId}
      onToggle={(id, enabled) => void act(() => core.call("packs.setEnabled", { projectId, id, enabled }))}
      onCreate={(pack) => void act(() => core.call("packs.create", pack), t("kpacks.created"))}
      onPublish={(target) => void act(() => core.call("packs.publish", target), t("kpacks.published"))}
      onFolder={setFolder}
      onFeed={(f, a) => {
        setFeed(f);
        setAuto(a);
      }}
      onSaveFeed={() => void act(() => core.call("packs.updates.set", { feed, autoApply: auto }), t("kpacks.saved"))}
      onCheck={() => void act(() => core.call("packs.updates.check", {}))}
      onApply={(id) => void act(() => core.call("packs.updates.apply", { id }), t("kpacks.applied"))}
      onRollback={(id) => void act(() => core.call("packs.updates.rollback", { id }), t("kpacks.rolledBack"))}
    />
  );
}
