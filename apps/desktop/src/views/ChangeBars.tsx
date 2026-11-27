import { revitDocumentName, type ChangeSet } from "@t3lab/protocol";
import { changeSummary } from "../core/thread";

/** Elements with a row still waiting for Apply. */
const pendingElements = (cs: ChangeSet) => new Set(cs.items.flatMap((i) => (i.kind === "revit" && i.status === "pending" && !i.excluded ? [i.elementId] : []))).size;

/**
 * The change bars above the composer (5.8): one for the chat's file set and one per Revit
 * document, e.g. "3 changes to 2 elements in A.rvt" and "5 changes to 4 elements in B.rvt".
 * Each opens its own review panel.
 */
export function ChangeBars({ sets, reviewing, onReview }: { sets: ChangeSet[]; reviewing: string | null; onReview: (changeSetId: string) => void }) {
  return (
    <>
      {sets.map((cs) => {
        const sum = changeSummary(cs);
        const on = reviewing === cs.id;
        const els = pendingElements(cs);
        return (
          <div key={cs.id} className="change-bar" role="status" aria-label={cs.document ? `Revit changes in ${revitDocumentName(cs.document)}` : "File changes"}>
            <i className={`codicon ${cs.target === "revit" ? "codicon-symbol-structure" : "codicon-diff"}`} aria-hidden="true" />
            {cs.target === "autocad" ? (
              <>
                <span><b>{sum.pending} AutoCAD {sum.pending === 1 ? "change" : "changes"}</b> in <span className="t3-data">{cs.document ? revitDocumentName(cs.document) : "AutoCAD"}</span></span>
                <span className="t3-faint hint">Staged, not in the drawing yet</span>
              </>
            ) : cs.target === "revit" ? (
              <>
                <span>
                  <b>{sum.pending} {sum.pending === 1 ? "change" : "changes"}</b> to {els} {els === 1 ? "element" : "elements"} in{" "}
                  <span className="t3-data" title={`${cs.document?.path || cs.document?.title || ""}${cs.document?.version ? ` (Revit ${cs.document.version})` : ""}`}>{cs.document ? revitDocumentName(cs.document) : "Revit"}</span>
                </span>
                <span className="t3-faint hint">Staged, not in the model yet</span>
              </>
            ) : (
              <>
                <span>
                  <b>{sum.files} {sum.files === 1 ? "file" : "files"} changed</b>{" "}
                  <span className="t3-data t3-faint">+{sum.added} −{sum.removed}</span>
                </span>
                <span className="t3-faint hint">{sum.pending > 0 ? "Staged, not in the project folder yet" : "Already written by the agent. You can undo it"}</span>
              </>
            )}
            <span className="grow" />
            <button className="t3-btn t3-btn--sm" aria-pressed={on} onClick={() => onReview(cs.id)}>{on ? "Hide review" : "Review"}</button>
          </div>
        );
      })}
    </>
  );
}
