import { revitDocumentName, type ChangeSet, type RevitChangeItem } from "@t3lab/protocol";
import { useState } from "react";
import { changeSummary } from "../core/thread";
import { useCore } from "../core/useCore";
import { ApplyToCopy, CheckResults, ExportButtons, SET_STATE } from "./IssueExport";

const STATUS: Record<RevitChangeItem["status"], [string, string]> = {
  pending: ["t3-status--warn", "Staged"],
  applied: ["t3-status--ok", "Applied"],
  copied: ["t3-status--ok", "In the copy"],
  conflict: ["t3-status--warn", "Skipped: changed in Revit"],
  failed: ["t3-status--err", "Failed"],
  discarded: ["t3-status--ring", "Not applied"],
};

function rowState(i: RevitChangeItem): [string, string] {
  if (i.status === "pending" && i.excluded) return ["t3-status--ring", "Left out"];
  return STATUS[i.status];
}

/** A value as Revit shows it; an empty value is shown as a dash. */
const show = (v: string | null) => (v === null || v === "" ? "—" : v);

/**
 * Revit change set review (screen 19, docs/architecture.md 5.8): one row per element and
 * parameter from the add-in's dry run, with before → after and Revit warnings. Nothing is
 * in the model until Apply, which makes one item in Revit's Undo list.
 */
export function RevitChangeSetPanel({ changeSet, onClose }: { changeSet: ChangeSet; onClose: () => void }) {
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
  const select = (itemIds?: string[]) =>
    act(async () => {
      const r = await core.call("changeset.select", { changeSetId: changeSet.id, ...(itemIds ? { itemIds } : {}) });
      setNote(`Selected ${r.selected} ${r.selected === 1 ? "element" : "elements"} in Revit.${r.missing.length ? ` Not found: ${r.missing.join(", ")}.` : ""}`);
    });

  return (
    <section className="review review--revit" aria-label={`Revit change set review${doc ? ` for ${revitDocumentName(doc)}` : ""}`}>
      <div className="review-head">
        <span className="t3-label">Revit changes</span>
        {doc && <span className="t3-data" title={doc.path || doc.title}>{revitDocumentName(doc)}</span>}
        <span className="t3-tag">{SET_STATE[changeSet.state]}</span>
        <span className="t3-faint t3-data">{rows.length} {rows.length === 1 ? "change" : "changes"} · {sum.elements} {sum.elements === 1 ? "element" : "elements"}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title="Close review" onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>

      <p className="t3-muted hint review-note">
        <span className="t3-data">{where}</span>
        {open && " · Nothing below is in the model yet. A dry run checked each row and was rolled back. Apply makes one item in Revit's Undo list."}
        {changeSet.state === "applied" && (applied
          ? ` · Applied ${applied} ${applied === 1 ? "change" : "changes"} as one undo item${changeSet.undoName ? ` "${changeSet.undoName}"` : ""} in this document. You can undo it in Revit.`
          : " · Nothing was applied.")}
        {changeSet.note && ` ${changeSet.note}`}
      </p>

      <div className="review-diff rv-wrap">
        <table className="t3-table rv-table" aria-label="Revit changes">
          <thead>
            <tr>
              <th aria-label="Include" />
              <th className="n">Element</th>
              <th>Category</th>
              <th>Name</th>
              <th>Parameter</th>
              <th>Before → after</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const [cls, label] = rowState(i);
              return (
                <tr key={i.id} className={i.excluded ? "rv-out" : undefined}>
                  <td>
                    {open && i.status === "pending" && (
                      <input type="checkbox" className="review-check" aria-label={`Include ${i.parameter} of ${i.elementId}`} checked={!i.excluded} disabled={busy} onChange={(e) => void exclude(i, !e.target.checked)} />
                    )}
                  </td>
                  <td className="n">
                    <button className="rv-id t3-data" title="Select in Revit" disabled={busy} onClick={() => void select([i.id])}>{i.elementId}</button>
                  </td>
                  <td>{i.category ?? ""}</td>
                  <td className="rv-name" title={i.elementName ?? undefined}>{i.elementName ?? ""}</td>
                  <td>{i.parameter}</td>
                  <td className="t3-data rv-val">
                    <span className="rv-before">{show(i.before)}</span> → <span className="rv-after">{show(i.after)}</span>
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
        {open && (
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || sum.pending === 0} onClick={() => void apply()}>
            Apply {sum.pending} {sum.pending === 1 ? "change" : "changes"} to {pendingElements} {pendingElements === 1 ? "element" : "elements"}
          </button>
        )}
        {open && sum.pending > 0 && !core.isDevice && <ApplyToCopy target="revit" defaultHint={`<project>/_t3lab-copies/${changeSet.id}/${doc ? revitDocumentName(doc) : "model.rvt"}`} busy={busy} onApply={(f) => void toCopy(f)} />}
        <button className="t3-btn t3-btn--sm" disabled={busy || !rows.length} onClick={() => void select()}>Select in Revit</button>
        {open && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void discard()}>Discard</button>}
      </div>
      <div className="review-actions review-export">
        <ExportButtons source={{ kind: "changeset", id: changeSet.id }} />
      </div>
    </section>
  );
}
