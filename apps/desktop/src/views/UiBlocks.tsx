import type { DrawingRef, UiBlock } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { T3Icon } from "./T3Icon";
import { Dot } from "./Dots";

/**
 * Generative BIM UI blocks (P5): what an agent put in a ```t3ui block, drawn as a view with
 * actions. Select in Revit runs the Revit add-in's set_selection (selection and zoom only, never a
 * model change; the add-in does not mark it read-only, so the permission prompt may ask) in the
 * active model; Open sheet opens the PDF page in the Drawings view.
 */
export function UiBlockView({ block, conversationId, onOpenRef }: { block: UiBlock; conversationId?: string; onOpenRef: (r: DrawingRef) => void }) {
  const t = useT();
  const core = useCore();
  const [note, setNote] = useState<{ text: string; error: boolean }>();
  const select = async (ids: number[], document?: string) => {
    setNote(undefined);
    try {
      // The add-in's set_selection works in the active model only; `document` names it for the note.
      const r = await core.call("tools.call", { toolId: "revit__set_selection", args: { element_ids: ids, zoom: true }, ...(conversationId ? { conversationId } : {}), client: "chat" });
      if (document && r.isError) r.text = `${r.text} (${document})`;
      setNote({ text: r.text, error: r.isError });
    } catch (err) {
      setNote({ text: err instanceof Error ? err.message : String(err), error: true });
    }
  };

  return (
    <div className="t3-card ui-block">
      {block.title && <div className="t3-label">{block.title}</div>}
      {block.kind === "elements" && (
        <>
          <table className="t3-table">
            <thead><tr><th>{t("ui.id")}</th><th>{t("ui.name")}</th><th>{t("ui.category")}</th><th>{t("ui.level")}</th><th /></tr></thead>
            <tbody>
              {block.rows.map((r) => (
                <tr key={r.id}>
                  <td><button className="rv-id t3-data" title={t("cs.selectInRevit")} onClick={() => void select([r.id], block.document)}>{r.id}</button></td>
                  <td>{r.name ?? ""}</td><td>{r.category ?? ""}</td><td>{r.level ?? ""}</td><td className="t3-faint">{r.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="t3-btn t3-btn--sm" onClick={() => void select(block.rows.map((r) => r.id), block.document)}>{t("cs.selectInRevit")} ({block.rows.length})</button>
        </>
      )}
      {block.kind === "sheets" && (
        <table className="t3-table">
          <thead><tr><th>{t("ui.sheet")}</th><th>{t("ui.title")}</th><th /></tr></thead>
          <tbody>
            {block.rows.map((r, i) => (
              <tr key={`${r.number}-${i}`}>
                <td className="t3-data">{r.number}</td>
                <td>{r.title ?? ""}{r.note ? <span className="t3-faint"><Dot />{r.note}</span> : null}</td>
                <td>{r.file && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenRef({ path: r.file!, page: r.page ?? 1, label: r.number })}><T3Icon name="pdf" /> {t("ui.openSheet")}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {block.kind === "table" && (
        <table className="t3-table">
          <thead><tr>{block.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>
            {block.rows.map((r, i) => (
              <tr key={i}>{block.columns.map((_, j) => <td key={j} className={typeof r[j] === "number" ? "n" : undefined}>{r[j] === null || r[j] === undefined ? "" : String(r[j])}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
      {block.kind === "steps" && (
        <ol className="ui-steps">
          {block.items.map((s, i) => <li key={i}>{s}</li>)}
        </ol>
      )}
      {note && <p className={note.error ? "hint err" : "t3-faint hint"} role="status">{note.text}</p>}
    </div>
  );
}
