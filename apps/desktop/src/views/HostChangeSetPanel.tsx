import { revitDocumentName, type ChangeSet, type HostChangeItem } from "@t3lab/protocol";
import { useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { ExportButtons, SET_STATE } from "./IssueExport";
import { hostNames } from "./hostNames";
import { useT, type MessageKey } from "../i18n";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const STATUS: Record<HostChangeItem["status"], [string, MessageKey]> = {
  pending: ["t3-status--warn", "cs.staged"],
  applied: ["t3-status--ok", "cs.applied"],
  conflict: ["t3-status--warn", "cs.conflictHost"],
  failed: ["t3-status--err", "common.failed"],
  discarded: ["t3-status--ring", "cs.notApplied"],
};

/** A value as the host shows it; an empty value is shown as a dash. */
const show = (v: string | null) => (v === null || v === "" ? "—" : v);

/** A read-back value (any JSON) as text. */
const shown = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "string" ? v : JSON.stringify(v));

/**
 * Change set review for a host preview of AutoCAD, SketchUp, Archicad or Tekla Structures (Appendix K,
 * K.5 item 5): one row per object and field from the host's dry run, with before and after. The panel
 * names the program and its own word for what changes (element, object, entity), says whether the
 * preview was run and rolled back (executed) or worked out without running (computed), and after
 * Apply shows the host's undo name and its read-back check, with the rows that did not land as Failed.
 *
 * As for Revit, a preview is applied whole with its token: no row can be left out, Apply is off when
 * the host would roll it back, and after stale_preview "Preview again" replaces the rows.
 */
export function HostChangeSetPanel({ changeSet, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const lock = useRoleLock("apply");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const host = hostNames(changeSet.target);
  const app = host.app;
  const rows = changeSet.items.filter((i): i is HostChangeItem => i.kind === "host");
  const sum = changeSummary(changeSet);
  const open = changeSet.state === "open";
  const doc = changeSet.document;
  const docWord = t(host.doc);
  const objects = t(host.noun);
  const preview = changeSet.preview;
  const computed = preview?.fidelity === "computed";
  const blocked = !!preview && (!preview.canApply || !!preview.stale);
  const pendingObjects = new Set(rows.filter((i) => i.status === "pending" && !i.excluded).map((i) => i.objectId)).size;
  const objectCount = new Set(rows.map((i) => i.objectId)).size;
  const applied = rows.filter((i) => i.status === "applied" || i.status === "failed").length;
  const verify = preview?.verify;
  const undoName = changeSet.undoName ?? preview?.undoName;
  const tool = preview?.tool ?? "";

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
  const apply = () => act(() => core.call("changeset.apply", { changeSetId: changeSet.id }));
  const discard = () => act(() => core.call("changeset.discard", { changeSetId: changeSet.id }));
  const repreview = () => act(() => core.call("changeset.repreview", { changeSetId: changeSet.id }));

  const fieldLabel = (i: HostChangeItem) =>
    i.change === "created" ? t("cs.createdObject") : i.change === "deleted" ? t("cs.deletedElement") : i.change === "modified" ? t("cs.modifiedElement") : i.parameter;

  return (
    <section className="review review--revit review--host" aria-label={doc ? t("cs.hostReviewFor", { app, name: revitDocumentName(doc) }) : t("cs.hostReview", { app })}>
      <div className="review-head">
        <span className="t3-label">{t("cs.hostChanges", { app })}</span>
        {doc && <span className="t3-data" title={`${doc.path || doc.title}${doc.version ? ` (${app} ${doc.version})` : ""}${preview?.via === "mcp" && preview.server ? `\n${t("cs.viaMcp", { server: preview.server })}` : ""}`}>{revitDocumentName(doc)}</span>}
        <span className="t3-tag">{t(SET_STATE[changeSet.state])}</span>
        {preview && (
          <span className="t3-tag" title={t(computed ? "cs.fidelityComputedTitle" : "cs.fidelityExecutedTitle", { app })}>
            {t(computed ? "cs.fidelityComputed" : "cs.fidelityExecuted")}
          </span>
        )}
        <span className="t3-faint t3-data">{t("run.changes", { count: rows.length })}, {t(host.count, { count: objectCount })}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("cs.closeReview")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>

      <p className="t3-muted hint review-note">
        {open && preview && t(computed ? "cs.hostComputedNothingYet" : "cs.hostNothingYet", { app, tool, doc: docWord })}
        {changeSet.state === "applied" && (applied ? t("cs.hostApplied", { app, tool }) : t("cs.nothingApplied"))}
        {changeSet.state === "discarded" && t("cs.nothingApplied")}
      </p>
      {changeSet.state === "applied" && applied > 0 && (
        <p className="hint review-note" role="status">
          {undoName ? t.rich("cs.hostUndoName", { app, name: <span className="t3-data">{undoName}</span> }) : t("cs.hostUndo", { app })}
        </p>
      )}
      {changeSet.note && <p className="t3-muted hint review-note">{changeSet.note}</p>}
      {changeSet.autoApplied && <p className="t3-muted hint review-note" role="status">{t("cs.autoApplied")}</p>}
      {computed && open && <p className="hint warn review-note">{t("cs.hostComputedNote", { app })}</p>}
      {preview && open && host.fingerprint && <p className="t3-faint hint review-note">{t("cs.hostFingerprint", { app, objects, doc: docWord })}</p>}
      {preview && open && <p className="t3-faint hint review-note">{t("cs.hostWhole", { objects })}</p>}
      {preview && preview.changesTotal > rows.length && <p className="t3-faint hint review-note">{t("cs.previewShown", { shown: rows.length, total: preview.changesTotal })}</p>}
      {preview?.stale && open && <p className="hint warn review-note" role="status">{t("cs.previewStale")}</p>}

      {changeSet.state === "applied" && preview && (
        <div className="review-note" role={verify?.outcome === "partial" ? "alert" : "status"}>
          {verify?.outcome === "verified" ? (
            <span className="hint">{t("cs.verifyOk", { count: verify.checked })}</span>
          ) : verify?.outcome === "partial" ? (
            <>
              <span className="hint err">{t("cs.verifyPartial", { app, doc: docWord, checked: verify.checked, bad: verify.mismatched.length || Math.max(0, verify.checked - verify.matched) })}</span>
              {verify.mismatched.length > 0 && (
                <ul className="hint">
                  {verify.mismatched.map((m, k) => (
                    <li key={k}><span className="t3-data">{m.id}, {m.field}:</span> {t("cs.verifyRow", { expected: shown(m.expected), actual: shown(m.actual) })}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <span className="hint warn">{t("cs.verifyNone", { app, doc: docWord })}</span>
          )}
        </div>
      )}

      {preview && preview.errors.length > 0 && (
        <div className="review-note" role={open && !preview.canApply ? "alert" : undefined}>
          <span className={`hint ${open && !preview.canApply ? "err" : "warn"}`}>{open && !preview.canApply ? t("cs.hostCannotApply", { app }) : t("cs.previewErrors")}</span>
          <ul className="hint">
            {preview.errors.map((e, k) => (
              <li key={k}><span className="t3-data">{e.objectId ?? (e.elementId !== null ? String(e.elementId) : t("cs.wholeCall"))}{e.field ? `, ${e.field}` : ""}</span> {e.message}</li>
            ))}
          </ul>
        </div>
      )}
      {preview && preview.warnings.length > 0 && (
        <div className="review-note">
          <span className="hint warn">{t("cs.hostWarnings", { app })}</span>
          <ul className="hint">
            {preview.warnings.map((w, k) => {
              const ids = w.objectIds?.length ? w.objectIds : w.elementIds.map(String);
              return <li key={k}>{w.message}{ids.length ? <span className="t3-data t3-faint"> ({ids.join(", ")})</span> : null}</li>;
            })}
          </ul>
        </div>
      )}

      <div className="review-diff rv-wrap">
        <table className="t3-table rv-table" aria-label={t("cs.hostChanges", { app })}>
          <thead>
            <tr>
              <th>{t(host.column)}</th>
              <th>{t("cs.category")}</th>
              <th>{t("common.name")}</th>
              <th>{t("cs.field")}</th>
              <th>{t("cs.beforeAfter")}</th>
              <th>{t("summary.state")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const [cls, key] = STATUS[i.status];
              return (
                <tr key={i.id} className={i.status === "discarded" ? "rv-out" : undefined}>
                  <td className="t3-data" title={i.uniqueId}>{i.objectId}</td>
                  <td>{i.category ?? ""}</td>
                  <td className="rv-name" title={i.elementName ?? undefined}>{i.elementName ?? ""}</td>
                  <td>{fieldLabel(i)}</td>
                  <td className="t3-data rv-val">
                    {i.change === "created" || i.change === "deleted" ? (
                      <span className="rv-after">{fieldLabel(i)}</span>
                    ) : (
                      <><span className="rv-before">{show(i.before)}</span> → <span className="rv-after">{show(i.after)}{i.unit ? ` ${i.unit}` : ""}</span></>
                    )}
                  </td>
                  <td>
                    <span className={`t3-status ${cls}`}>{t(key, { app })}</span>
                    {i.warnings.map((w, k) => (
                      <span key={k} className="hint warn rv-msg">{w}</span>
                    ))}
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
        {open && preview?.stale && (
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => void repreview()}>{t("cs.previewAgain")}</button>
        )}
        {open && (
          <button
            className={`t3-btn t3-btn--sm${preview?.stale ? "" : " t3-btn--primary"}`}
            disabled={busy || sum.pending === 0 || blocked || !preview || !!lock}
            title={blocked && !preview?.stale ? t("cs.hostCannotApply", { app }) : undefined}
            onClick={() => void apply()}
          >
            {t("cs.applyHost", { changes: t("run.changes", { count: sum.pending }), objects: t(host.count, { count: pendingObjects }) })}
          </button>
        )}
        {open && <LockText lock={lock} />}
        {open && preview && !preview.stale && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void repreview()}>{t("cs.previewAgain")}</button>}
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void discard()}>{t("common.discard")}</button>}
      </div>
      <div className="review-actions review-export">
        <ExportButtons source={{ kind: "changeset", id: changeSet.id }} />
      </div>
    </section>
  );
}
