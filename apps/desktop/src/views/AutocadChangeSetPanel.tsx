import { revitDocumentName, type AutocadChangeItem, type ChangeSet } from "@t3lab/protocol";
import { useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { ExportButtons, SET_STATE } from "./IssueExport";
import { useT, type MessageKey } from "../i18n";
import { DOT } from "./Dots";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const STATUS: Record<AutocadChangeItem["status"], [string, MessageKey]> = {
  pending: ["t3-status--warn", "cs.staged"],
  applied: ["t3-status--ok", "cs.applied"],
  conflict: ["t3-status--warn", "cs.conflictAutocad"],
  failed: ["t3-status--err", "common.failed"],
  discarded: ["t3-status--ring", "cs.notApplied"],
};

const show = (v: string | null) => (v === null || v === "" ? "—" : v);

/**
 * AutoCAD change set review (screen 19, docs/architecture.md 5.8, 6.7 AutoCAD): one row per
 * attribute or layer from the plug-in's dry run. Nothing is in the drawing until Apply, which
 * makes one undo group in AutoCAD (one U takes it back).
 */
export function AutocadChangeSetPanel({ changeSet, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const lock = useRoleLock("apply");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const rows = changeSet.items.filter((i): i is AutocadChangeItem => i.kind === "autocad");
  const sum = changeSummary(changeSet);
  const open = changeSet.state === "open";
  const doc = changeSet.document;
  const applied = rows.filter((i) => i.status === "applied").length;
  const act = async (f: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="review review--revit" aria-label={doc ? t("cs.acadReviewFor", { name: revitDocumentName(doc) }) : t("cs.acadReview")}>
      <div className="review-head">
        <span className="t3-label">{t("cs.acadChanges")}</span>
        {doc && <span className="t3-data" title={doc.path || doc.title}>{revitDocumentName(doc)}</span>}
        <span className="t3-tag">{t(SET_STATE[changeSet.state])}</span>
        <span className="t3-faint t3-data">{t("run.changes", { count: rows.length })}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("cs.closeReview")} onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <p className="t3-muted hint review-note">
        <span className="t3-data">{doc ? `${revitDocumentName(doc)}${doc.version ? ` (AutoCAD ${doc.version})` : ""}` : "AutoCAD"}</span>
        {open && `${DOT}${t("cs.acadNothingYet")}`}
        {changeSet.state === "applied" && (applied ? `${DOT}${t("cs.acadApplied", { changes: t("run.changes", { count: applied }) })}` : `${DOT}${t("cs.nothingApplied")}`)}
      </p>
      <div className="review-diff rv-wrap">
        <table className="t3-table rv-table" aria-label={t("cs.acadChanges")}>
          <thead>
            <tr><th aria-label={t("cs.includeCol")} /><th>{t("cs.object")}</th><th>{t("common.name")}</th><th>{t("cs.field")}</th><th>{t("cs.beforeAfter")}</th><th>{t("summary.state")}</th></tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const [cls, labelKey] = i.status === "pending" && i.excluded ? ["t3-status--ring", "cs.leftOut" as MessageKey] : STATUS[i.status];
              const label = t(labelKey);
              return (
                <tr key={i.id} className={i.excluded ? "rv-out" : undefined}>
                  <td>{open && i.status === "pending" && <input type="checkbox" className="review-check" aria-label={t("cs.includeOf", { field: i.field, id: i.target })} checked={!i.excluded} disabled={busy} onChange={(e) => void act(() => core.call("changeset.exclude", { changeSetId: changeSet.id, itemId: i.id, excluded: !e.target.checked }))} />}</td>
                  <td>{i.objectType} <span className="t3-data t3-faint">{i.target}</span></td>
                  <td className="rv-name">{i.objectName ?? ""}</td>
                  <td className="t3-data">{i.field}</td>
                  <td className="t3-data rv-val"><span className="rv-before">{show(i.before)}</span> → <span className="rv-after">{show(i.after)}</span></td>
                  <td>
                    <span className={`t3-status ${cls}`}>{label}</span>
                    {i.warnings.map((w, k) => <span key={k} className="hint warn rv-msg">{w}</span>)}
                    {i.message && <span className={`hint rv-msg ${i.status === "failed" ? "err" : "warn"}`}>{i.message}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && <p className="hint err review-err" role="alert">{error}</p>}
      <div className="perm-actions review-actions">
        {open && <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || sum.pending === 0 || !!lock} onClick={() => void act(() => core.call("changeset.apply", { changeSetId: changeSet.id }))}>{t("cs.applyChanges", { changes: t("run.changes", { count: sum.pending }) })}</button>}
        {open && <LockText lock={lock} />}
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void act(() => core.call("changeset.discard", { changeSetId: changeSet.id }))}>{t("common.discard")}</button>}
      </div>
      <div className="review-actions review-export"><ExportButtons source={{ kind: "changeset", id: changeSet.id }} /></div>
    </section>
  );
}
