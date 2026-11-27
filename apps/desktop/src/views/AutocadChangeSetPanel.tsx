import { revitDocumentName, type AutocadChangeItem, type ChangeSet } from "@t3lab/protocol";
import { useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { ExportButtons, SET_STATE } from "./IssueExport";

const STATUS: Record<AutocadChangeItem["status"], [string, string]> = {
  pending: ["t3-status--warn", "Staged"],
  applied: ["t3-status--ok", "Applied"],
  conflict: ["t3-status--warn", "Skipped: changed in AutoCAD"],
  failed: ["t3-status--err", "Failed"],
  discarded: ["t3-status--ring", "Not applied"],
};

const show = (v: string | null) => (v === null || v === "" ? "—" : v);

/**
 * AutoCAD change set review (screen 19, docs/architecture.md 5.8, 6.7 AutoCAD): one row per
 * attribute or layer from the plug-in's dry run. Nothing is in the drawing until Apply, which
 * makes one undo group in AutoCAD (one U takes it back).
 */
export function AutocadChangeSetPanel({ changeSet, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
  const core = useCore();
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
    <section className="review review--revit" aria-label={`AutoCAD change set review${doc ? ` for ${revitDocumentName(doc)}` : ""}`}>
      <div className="review-head">
        <span className="t3-label">AutoCAD changes</span>
        {doc && <span className="t3-data" title={doc.path || doc.title}>{revitDocumentName(doc)}</span>}
        <span className="t3-tag">{SET_STATE[changeSet.state]}</span>
        <span className="t3-faint t3-data">{rows.length} {rows.length === 1 ? "change" : "changes"}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title="Close review" onClick={onClose}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <p className="t3-muted hint review-note">
        <span className="t3-data">{doc ? `${revitDocumentName(doc)}${doc.version ? ` (AutoCAD ${doc.version})` : ""}` : "AutoCAD"}</span>
        {open && " · Nothing below is in the drawing yet. A dry run checked each row and was aborted. Apply makes one undo group in AutoCAD."}
        {changeSet.state === "applied" && (applied ? ` · Applied ${applied} ${applied === 1 ? "change" : "changes"} as one undo group. Type U in AutoCAD to undo it.` : " · Nothing was applied.")}
      </p>
      <div className="review-diff rv-wrap">
        <table className="t3-table rv-table" aria-label="AutoCAD changes">
          <thead>
            <tr><th aria-label="Include" /><th>Object</th><th>Name</th><th>Field</th><th>Before → after</th><th>State</th></tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const [cls, label] = i.status === "pending" && i.excluded ? ["t3-status--ring", "Left out"] : STATUS[i.status];
              return (
                <tr key={i.id} className={i.excluded ? "rv-out" : undefined}>
                  <td>{open && i.status === "pending" && <input type="checkbox" className="review-check" aria-label={`Include ${i.field} of ${i.target}`} checked={!i.excluded} disabled={busy} onChange={(e) => void act(() => core.call("changeset.exclude", { changeSetId: changeSet.id, itemId: i.id, excluded: !e.target.checked }))} />}</td>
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
        {open && <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || sum.pending === 0} onClick={() => void act(() => core.call("changeset.apply", { changeSetId: changeSet.id }))}>Apply {sum.pending} {sum.pending === 1 ? "change" : "changes"}</button>}
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void act(() => core.call("changeset.discard", { changeSetId: changeSet.id }))}>Discard</button>}
      </div>
      <div className="review-actions review-export"><ExportButtons source={{ kind: "changeset", id: changeSet.id }} /></div>
    </section>
  );
}
