import type { ChangeSet, ChangeSetOverlapInfo } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { DOT } from "./Dots";

/**
 * Other open change sets of the project that change the same element or file as this one (T26).
 * Asked again when the set changes; empty for a set that is not open or when the Core cannot say.
 */
export function useChangeSetOverlaps(changeSet: ChangeSet): ChangeSetOverlapInfo[] {
  const core = useCore();
  const [found, setFound] = useState<ChangeSetOverlapInfo[]>([]);
  const open = changeSet.state === "open";
  useEffect(() => {
    if (!open) {
      setFound([]);
      return;
    }
    let live = true;
    core.call("changeset.overlaps", { changeSetId: changeSet.id }).then(
      (r) => live && setFound(r),
      () => live && setFound([]),
    );
    return () => {
      live = false;
    };
  }, [core, changeSet.id, changeSet.updatedAt, open]);
  return found;
}

/**
 * The warning above Apply: "Also changed in: <chat>". While `asking` (the user pressed Apply), it
 * asks whether to apply anyway; Apply anyway sends acceptOverlap.
 */
export function OverlapNote({ overlaps, asking, busy, onApplyAnyway, onCancel }: { overlaps: ChangeSetOverlapInfo[]; asking: boolean; busy: boolean; onApplyAnyway: () => void; onCancel: () => void }) {
  const t = useT();
  if (!overlaps.length) return null;
  const chats = [...new Map(overlaps.flatMap((o) => o.conversations).map((c) => [c.id, c.title])).values()];
  const elements = overlaps.filter((o) => o.kind === "element").length;
  const files = overlaps.length - elements;
  return (
    <div className="review-note" role={asking ? "alert" : "status"}>
      <p className="hint warn">
        {t("cs.overlapIn", { chats: chats.join(", ") })}{" "}
        <span className="t3-faint">{[elements ? t("run.elements", { count: elements }) : "", files ? t("run.files", { count: files }) : ""].filter(Boolean).join(DOT)}</span>
      </p>
      {asking && (
        <div className="perm-actions">
          <span className="hint">{t("cs.overlapAsk")}</span>
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={onApplyAnyway}>{t("cs.applyAnyway")}</button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
        </div>
      )}
    </div>
  );
}
