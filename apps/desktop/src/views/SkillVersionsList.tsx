/**
 * Skills → Versions (roadmap/q-local-model.md Q.7.1, LM24): the versions of a user or project skill,
 * newest first. Each applied patch is one; "Restore" writes an earlier version back as the next
 * version (roll back), so nothing is lost. A skill shared from the team folder is read-only here:
 * its versions are listed without Restore.
 */
import type { Skill, SkillVersion } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { formatDateTime, useT } from "../i18n";
import { Diff } from "./ChangeSetPanel";
import { useRoleLock } from "../core/roles";

export function SkillVersionsList({ skill, projectId, onRestored }: { skill: Skill; projectId?: string; onRestored?: () => void }) {
  const t = useT();
  const core = useCore();
  const [list, setList] = useState<SkillVersion[]>([]);
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const load = () => void core.call("skills.versions", { id: skill.id, ...(projectId ? { projectId } : {}) }).then(setList, () => setList([]));
  useEffect(() => {
    setOpen(undefined);
    setStatus(undefined);
    load();
  }, [core, skill.id, skill.body, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const restore = (v: SkillVersion) => {
    setBusy(true);
    setStatus(undefined);
    core.call("skills.rollback", { id: skill.id, version: v.version, ...(projectId ? { projectId } : {}) })
      .then((r) => {
        setStatus({ ok: true, text: t("learn.restored", { n: v.version, m: r.version }) });
        load();
        onRestored?.();
      }, (e: Error) => setStatus({ ok: false, text: e.message }))
      .finally(() => setBusy(false));
  };
  return <SkillVersionsView skill={skill} list={list} {...(open ? { open } : {})} busy={busy} {...(status ? { status } : {})} onToggle={(id) => setOpen((x) => (x === id ? undefined : id))} onRestore={restore} />;
}

/** The list: version, how it came about, when, why; Show changes against the current text, and Restore. */
export function SkillVersionsView({ skill, list, open, busy, status, onToggle, onRestore }: {
  skill: Pick<Skill, "team">; list: SkillVersion[]; open?: string; busy: boolean; status?: { ok: boolean; text: string }; onToggle: (id: string) => void; onRestore: (v: SkillVersion) => void;
}) {
  const t = useT();
  const lock = useRoleLock("editOwnSkills");
  const what = (v: SkillVersion) => v.action === "original" ? t("learn.vOriginal") : v.action === "edit" ? t("learn.vEdit") : v.action === "rollback" ? t("learn.vRollback", { n: v.restoredFrom ?? "?" }) : v.action === "copy" ? t("learn.vCopy") : t("learn.vPatch");
  const current = list[0];
  return (
    <section className="skill-versions" aria-label={t("learn.versions")}>
      <span className="t3-label">{t("learn.versions")} {list.length > 0 && <span className="t3-faint t3-data">{list.length}</span>}</span>
      <p className="t3-faint hint">{list.length ? t("learn.versionsLead") : t("learn.noVersions")}</p>
      {skill.team && list.length > 0 && <p className="t3-faint hint">{t("learn.noRollbackShared")}</p>}
      {list.length > 0 && (
        <ul className="skill-versions-list">
          {list.map((v) => (
            <li key={v.id}>
              <div className="skill-version-row">
                <span className="t3-data">{t("learn.version", { n: v.version })}</span>
                <span>{what(v)}</span>
                {v === current && <span className="t3-tag">{t("learn.current")}</span>}
                <span className="t3-faint t3-data">{formatDateTime(v.createdAt)}</span>
                {v.reason && <span className="t3-muted skill-version-reason" title={v.reason}>{v.reason}</span>}
                <span className="grow" />
                {v !== current && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={open === v.id} onClick={() => onToggle(v.id)}>
                    {open === v.id ? t("learn.hideChanges") : t("learn.showChanges")}
                  </button>
                )}
                {v !== current && !skill.team && (
                  <button className="t3-btn t3-btn--sm" disabled={busy || !!lock} title={lock ? t(lock) : undefined} onClick={() => onRestore(v)}><i className="codicon codicon-history" aria-hidden="true" /> {t("learn.restore")}</button>
                )}
              </div>
              {open === v.id && current && <Diff content={{ before: current.text, after: v.text }} />}
            </li>
          ))}
        </ul>
      )}
      {status && <p className={`hint${status.ok ? " t3-faint" : " err"}`} role="status">{status.text}</p>}
    </section>
  );
}
