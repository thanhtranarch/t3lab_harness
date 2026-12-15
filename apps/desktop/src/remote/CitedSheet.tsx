/** Loaded on demand (pdf.js is large): the cited sheet a phone opens from a citation. */
import type { DrawingRef } from "@t3lab/protocol";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { loadDrawing } from "../drawings/pdf";
import { SheetViewer } from "../views/SheetViewer";
import { useT } from "../i18n";
import { Dot } from "../views/Dots";

/** "Open sheet" from a citation: the cited page of a project PDF, read-only, with the cited place framed. */
export default function CitedSheet({ projectId, sheet, onClose }: { projectId: string; sheet: DrawingRef; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [page, setPage] = useState(sheet.page);
  useEffect(() => {
    let live = true;
    setDoc(undefined);
    setError(undefined);
    loadDrawing(core.drawingUrl(projectId, sheet.path), core.authHeaders()).then((d) => live && setDoc(d), (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [core, projectId, sheet.path]);
  return (
    <div className="remote-cited">
      <div className="review-head">
        <span className="t3-label">{t("dwg.sheet")}</span>
        <span className="t3-data remote-rv-name">{sheet.label ?? sheet.path}<Dot />page {page}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("phone.closeSheet")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      {error && <p className="hint err remote-page">{error}</p>}
      {!doc && !error && <p className="t3-muted remote-page">{t("dwg.openingSheet")}</p>}
      {doc && <div className="remote-cited-view"><SheetViewer doc={doc} page={page} highlight={page === sheet.page ? sheet.box : undefined} focusKey={`${sheet.path}:${sheet.page}`} onPage={setPage} onSendRegion={async () => {}} /></div>}
    </div>
  );
}
