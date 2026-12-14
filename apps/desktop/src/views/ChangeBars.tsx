import { revitDocumentName, type ChangeSet } from "@t3lab/protocol";
import { changeSummary } from "../core/thread";
import { useT } from "../i18n";
import { hostNames, isHostSet } from "./hostNames";
import { Glyph } from "./T3Icon";

/** Elements with a row still waiting for Apply. */
const pendingElements = (cs: ChangeSet) => new Set(cs.items.flatMap((i) => (i.kind === "revit" && i.status === "pending" && !i.excluded ? [i.elementId] : []))).size;

/** Objects of a host set (AutoCAD, SketchUp, Archicad, Tekla) with a row still waiting for Apply. */
const pendingObjects = (cs: ChangeSet) => new Set(cs.items.flatMap((i) => (i.kind === "host" && i.status === "pending" && !i.excluded ? [i.objectId] : []))).size;

/**
 * The change bars above the composer (5.8): one for the chat's file set and one per Revit
 * document, e.g. "3 changes to 2 elements in A.rvt" and "5 changes to 4 elements in B.rvt".
 * Each opens its own review panel.
 */
export function ChangeBars({ sets, reviewing, onReview }: { sets: ChangeSet[]; reviewing: string | null; onReview: (changeSetId: string) => void }) {
  const t = useT();
  return (
    <>
      {sets.map((cs) => {
        const sum = changeSummary(cs);
        const on = reviewing === cs.id;
        const els = pendingElements(cs);
        const host = isHostSet(cs) ? hostNames(cs.target) : undefined;
        return (
          <div key={cs.id} className="change-bar" role="status" aria-label={host ? t("changeBars.hostIn", { app: host.app, name: cs.document ? revitDocumentName(cs.document) : host.app }) : cs.document ? t("changeBars.revitIn", { name: revitDocumentName(cs.document) }) : cs.target === "issues" ? t("changeBars.issuesIn") : t("changeBars.fileChanges")}>
            <Glyph name={cs.target === "files" ? "diff" : cs.target === "issues" ? "issues" : cs.target === "autocad" ? "host-cad" : `host-${cs.target}`} />
            {host ? (
              <>
                <span>
                  {t.rich("changeBars.host", { changes: <b>{t("run.changes", { count: sum.pending })}</b>, objects: t(host.count, { count: pendingObjects(cs) }), doc: <span className="t3-data" title={cs.document?.path || cs.document?.title || host.app}>{cs.document ? revitDocumentName(cs.document) : host.app}</span> })}
                </span>
                <span className="t3-faint hint">{t("changeBars.notInHost", { app: host.app })}</span>
              </>
            ) : cs.target === "issues" ? (
              <>
                <span><b>{t("changeBars.issuesStaged", { count: sum.pending })}</b></span>
                <span className="t3-faint hint">{t("changeBars.notFiled")}</span>
              </>
            ) : cs.target === "autocad" ? (
              <>
                <span>{t.rich("changeBars.autocad", { changes: <b>{t("changeBars.autocadChanges", { count: sum.pending })}</b>, doc: <span className="t3-data">{cs.document ? revitDocumentName(cs.document) : "AutoCAD"}</span> })}</span>
                <span className="t3-faint hint">{t("changeBars.notInDrawing")}</span>
              </>
            ) : cs.target === "revit" ? (
              <>
                <span>
                  {t.rich("changeBars.revit", { changes: <b>{t("run.changes", { count: sum.pending })}</b>, elements: t("run.elements", { count: els }), doc: <span className="t3-data" title={`${cs.document?.path || cs.document?.title || ""}${cs.document?.version ? ` (Revit ${cs.document.version})` : ""}`}>{cs.document ? revitDocumentName(cs.document) : "Revit"}</span> })}
                </span>
                <span className="t3-faint hint">{t("changeBars.notInModel")}</span>
              </>
            ) : (
              <>
                <span>
                  <b>{t("changeBars.filesChanged", { count: sum.files })}</b>{" "}
                  <span className="t3-data t3-faint">+{sum.added} −{sum.removed}</span>
                </span>
                <span className="t3-faint hint">{sum.pending > 0 ? t("changeBars.notInFolder") : t("changeBars.written")}</span>
              </>
            )}
            <span className="grow" />
            <button className="t3-btn t3-btn--sm" aria-pressed={on} onClick={() => onReview(cs.id)}>{on ? t("changeBars.hideReview") : t("common.review")}</button>
          </div>
        );
      })}
    </>
  );
}
