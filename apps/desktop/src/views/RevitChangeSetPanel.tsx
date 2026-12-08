import { revitDocumentName, type ChangeSet, type RevitChangeItem } from "@t3lab/protocol";
import { useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { ApplyToCopy, CheckResults, ExportButtons, SET_STATE } from "./IssueExport";
import type { MessageKey } from "../i18n";
import { useT, t } from "../i18n";

const STATUS: Record<RevitChangeItem["status"], [string, MessageKey]> = {
  pending: ["t3-status--warn", "cs.staged"],
  applied: ["t3-status--ok", "cs.applied"],
  copied: ["t3-status--ok", "cs.inCopy"],
  conflict: ["t3-status--warn", "cs.conflictRevit"],
  failed: ["t3-status--err", "common.failed"],
  discarded: ["t3-status--ring", "cs.notApplied"],
};

function rowState(i: RevitChangeItem): [string, string] {
  if (i.status === "pending" && i.excluded) return ["t3-status--ring", t("cs.leftOut")];
  const [cls, key] = STATUS[i.status];
  return [cls, t(key)];
}

/** Why Revit refused the preview token (stale_preview `reason`); another code is shown as it is. */
const STALE_REASON: Record<string, MessageKey> = {
  model_changed: "cs.staleModelChanged",
  arguments_changed: "cs.staleArgumentsChanged",
  expired: "cs.staleExpired",
  already_used: "cs.staleAlreadyUsed",
  unknown_token: "cs.staleUnknownToken",
  other_document: "cs.staleOtherDocument",
  other_tool: "cs.staleOtherTool",
};

export function staleReason(reason: string): string {
  const key = STALE_REASON[reason];
  return key ? t(key) : t("cs.staleOther", { reason });
}

/** A value as Revit shows it; an empty value is shown as a dash. */
const show = (v: string | null) => (v === null || v === "" ? "—" : v);

/** The field column of a row: a parameter name, or what happens to the element (preview rows). */
function fieldLabel(i: RevitChangeItem): string {
  return i.change === "created" ? t("cs.createdElement") : i.change === "deleted" ? t("cs.deletedElement") : i.change === "modified" ? t("cs.modifiedElement") : i.parameter;
}

/**
 * Revit change set review (screen 19, docs/architecture.md 5.8): one row per element and
 * parameter from the add-in's dry run, with before → after and Revit warnings. Nothing is
 * in the model until Apply, which makes one item in Revit's Undo list.
 *
 * A set made from a preview of the external add-in (changeSet.preview) is applied whole with its
 * token: no row can be left out, Apply is off when Revit would roll it back (the reasons are listed),
 * and after stale_preview (with Revit's reason) "Preview again" runs the dry run again and replaces the rows.
 */
export function RevitChangeSetPanel({ changeSet, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const rows = changeSet.items.filter((i): i is RevitChangeItem => i.kind === "revit");
  const sum = changeSummary(changeSet);
  const open = changeSet.state === "open";
  const doc = changeSet.document;
  const where = doc ? `${revitDocumentName(doc)}${doc.version ? ` (Revit ${doc.version})` : ""}` : "Revit";
  const pendingElements = new Set(rows.filter((i) => i.status === "pending" && !i.excluded).map((i) => i.elementId)).size;
  const applied = rows.filter((i) => i.status === "applied").length;
  const preview = changeSet.preview;
  const blocked = !!preview && (!preview.canApply || !!preview.stale);

  const act = async (f: () => Promise<unknown>) => {
    setError(undefined);
    setNote(undefined);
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
  const toCopy = (folder?: string) => act(() => core.call("changeset.applyToCopy", { changeSetId: changeSet.id, ...(folder ? { folder } : {}) }));
  const exclude = (i: RevitChangeItem, excluded: boolean) => act(() => core.call("changeset.exclude", { changeSetId: changeSet.id, itemId: i.id, excluded }));
  const repreview = () => act(() => core.call("changeset.repreview", { changeSetId: changeSet.id }));
  const select = (itemIds?: string[]) =>
    act(async () => {
      const r = await core.call("changeset.select", { changeSetId: changeSet.id, ...(itemIds ? { itemIds } : {}) });
      setNote(`${t("cs.selected", { elements: t("run.elements", { count: r.selected }) })}${r.missing.length ? ` ${t("cs.notFound", { ids: r.missing.join(", ") })}` : ""}`);
    });

  return (
    <section className="review review--revit" aria-label={doc ? t("cs.revitReviewFor", { name: revitDocumentName(doc) }) : t("cs.revitReview")}>
      <div className="review-head">
        <span className="t3-label">{t("cs.revitChanges")}</span>
        {doc && <span className="t3-data" title={doc.path || doc.title}>{revitDocumentName(doc)}</span>}
        <span className="t3-tag">{t(SET_STATE[changeSet.state])}</span>
        <span className="t3-faint t3-data">{t("run.changes", { count: rows.length })} · {t("run.elements", { count: sum.elements })}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("cs.closeReview")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>

      <p className="t3-muted hint review-note">
        <span className="t3-data">{where}</span>
        {open && ` · ${preview ? t("cs.previewNothingYet", { tool: preview.tool }) : t("cs.revitNothingYet")}`}
        {changeSet.state === "applied" && (applied
          ? ` · ${preview ? t("cs.previewApplied", { tool: preview.tool }) : t("cs.revitApplied", { changes: t("run.changes", { count: applied }), name: changeSet.undoName ? ` "${changeSet.undoName}"` : "" })}`
          : ` · ${t("cs.nothingApplied")}`)}
        {changeSet.note && ` ${changeSet.note}`}
      </p>
      {preview && open && <p className="t3-faint hint review-note">{t("cs.previewWhole")}</p>}
      {preview && preview.changesTotal > rows.length && <p className="t3-faint hint review-note">{t("cs.previewShown", { shown: rows.length, total: preview.changesTotal })}</p>}
      {preview?.stale && open && (
        <p className="hint warn review-note" role="status">
          {t("cs.previewStale")}
          {preview.staleReason && <> {t("cs.staleWhy", { reason: staleReason(preview.staleReason) })}</>}
        </p>
      )}
      {preview && preview.errors.length > 0 && (
        <div className="review-note" role={open && !preview.canApply ? "alert" : undefined}>
          <span className={`hint ${open && !preview.canApply ? "err" : "warn"}`}>{open && !preview.canApply ? t("cs.previewCannotApply") : t("cs.previewErrors")}</span>
          <ul className="hint">
            {preview.errors.map((e, k) => (
              <li key={k}><span className="t3-data">{e.elementId ?? t("cs.wholeCall")}{e.field ? ` · ${e.field}` : ""}</span> {e.message}</li>
            ))}
          </ul>
        </div>
      )}
      {preview && preview.warnings.length > 0 && (
        <div className="review-note">
          <span className="hint warn">{t("cs.previewWarnings")}</span>
          <ul className="hint">
            {preview.warnings.map((w, k) => (
              <li key={k}>{w.message}{w.elementIds.length ? <span className="t3-data t3-faint"> · {w.elementIds.join(", ")}</span> : null}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="review-diff rv-wrap">
        <table className="t3-table rv-table" aria-label={t("cs.revitChanges")}>
          <thead>
            <tr>
              <th aria-label={t("cs.includeCol")} />
              <th className="n">{t("cs.element")}</th>
              <th>{t("cs.category")}</th>
              <th>{t("common.name")}</th>
              <th>{t("cs.parameter")}</th>
              <th>{t("cs.beforeAfter")}</th>
              <th>{t("summary.state")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const [cls, label] = rowState(i);
              return (
                <tr key={i.id} className={i.excluded ? "rv-out" : undefined}>
                  <td>
                    {open && i.status === "pending" && !preview && (
                      <input type="checkbox" className="review-check" aria-label={t("cs.includeOf", { field: i.parameter, id: i.elementId })} checked={!i.excluded} disabled={busy} onChange={(e) => void exclude(i, !e.target.checked)} />
                    )}
                  </td>
                  <td className="n">
                    <button className="rv-id t3-data" title={t("cs.selectInRevit")} disabled={busy} onClick={() => void select([i.id])}>{i.elementId}</button>
                  </td>
                  <td>{i.category ?? ""}</td>
                  <td className="rv-name" title={i.elementName ?? undefined}>{i.elementName ?? ""}</td>
                  <td>{fieldLabel(i)}</td>
                  <td className="t3-data rv-val">
                    {i.change === "created" || i.change === "deleted" ? <span className="rv-after">{fieldLabel(i)}</span> : <><span className="rv-before">{show(i.before)}</span> → <span className="rv-after">{show(i.after)}</span></>}
                  </td>
                  <td>
                    <span className={`t3-status ${cls}`}>{label}</span>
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

      {changeSet.checks && <div className="review-note"><CheckResults checks={changeSet.checks} /></div>}

      {note && <p className="t3-muted hint review-err" role="status">{note}</p>}
      {error && <p className="hint err review-err" role="alert">{error}</p>}
      <div className="perm-actions review-actions">
        {open && preview?.stale && (
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => void repreview()}>{t("cs.previewAgain")}</button>
        )}
        {open && (
          <button className={`t3-btn t3-btn--sm${preview?.stale ? "" : " t3-btn--primary"}`} disabled={busy || sum.pending === 0 || blocked} title={blocked && !preview?.stale ? t("cs.previewCannotApply") : undefined} onClick={() => void apply()}>
            {t("cs.applyRevit", { changes: t("run.changes", { count: sum.pending }), elements: t("run.elements", { count: pendingElements }) })}
          </button>
        )}
        {open && preview && !preview.stale && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void repreview()}>{t("cs.previewAgain")}</button>}
        {open && sum.pending > 0 && !core.isDevice && !preview && <ApplyToCopy target="revit" defaultHint={`<project>/_t3lab-copies/${changeSet.id}/${doc ? revitDocumentName(doc) : "model.rvt"}`} busy={busy} onApply={(f) => void toCopy(f)} />}
        <button className="t3-btn t3-btn--sm" disabled={busy || !rows.length} onClick={() => void select()}>{t("cs.selectInRevit")}</button>
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void discard()}>{t("common.discard")}</button>}
      </div>
      <div className="review-actions review-export">
        <ExportButtons source={{ kind: "changeset", id: changeSet.id }} />
      </div>
    </section>
  );
}
