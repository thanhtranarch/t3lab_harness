import type { DrawingFile, DrawingSet, DrawingSheet, Project, SheetBox } from "@t3lab/protocol";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { closeDrawing, loadDrawing } from "../drawings/pdf";
import { renderRegion } from "../drawings/render";
import { OcrEngine, useOcrStatus } from "./OcrEngine";
import { ScanTablesPanel } from "./ScanTablesPanel";
import { SheetViewer } from "./SheetViewer";

const SOURCE: Record<DrawingSheet["source"], string> = {
  "page-label": "PDF page label",
  bookmark: "PDF bookmark",
  "title-block": "Title block text",
  none: "Not found",
};

const TEXT: Record<DrawingSheet["text"], string> = { layer: "PDF text layer", ocr: "OCR", none: "None (scan)" };

const mm = (pt: number) => Math.round((pt * 25.4) / 72);
const fileName = (p: string) => p.split("/").pop() ?? p;
const fileSize = (b: number) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
const sheetTitle = (s: DrawingSheet | undefined, page: number) => (s?.number ? `${s.number}${s.name ? ` ${s.name}` : ""}` : s?.name ?? `Page ${page}`);

export function DrawingsView() {
  const core = useCore();
  const app = useAppState();
  const { projectId, setProjectId, drawing, openDrawing } = app;
  const [projects, setProjects] = useState<Project[]>([]);
  const [files, setFiles] = useState<DrawingFile[]>();
  const [listError, setListError] = useState<string>();
  const [set, setSet] = useState<DrawingSet>();
  const [setError, setSetError] = useState<string>();
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [docError, setDocError] = useState<string>();
  const [filter, setFilter] = useState("");
  const [reload, setReload] = useState(0);
  const ocr = useOcrStatus();
  const ocrReady = ocr.status?.state === "ready" || ocr.status?.state === "running";
  const [ocrRun, setOcrRun] = useState<{ done: number; total: number; error?: string }>();
  const stopOcr = useRef(false);
  const [tablesOpen, setTablesOpen] = useState(false);

  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);
  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId, setProjectId]);
  const project = projects.find((p) => p.id === projectId);

  // PDFs in the project folder.
  useEffect(() => {
    setFiles(undefined);
    setListError(undefined);
    if (!project?.rootFolder) return;
    core.call("drawings.list", { projectId: project.id }).then(setFiles, (e: Error) => setListError(e.message));
  }, [core, project?.id, project?.rootFolder, reload]);

  const path = drawing?.path;
  const pageNo = drawing?.page ?? 1;

  // The sheet index (Core) and the document (pdf.js) load side by side; the sheet shows first.
  useEffect(() => {
    setSet(undefined);
    setSetError(undefined);
    setDoc(undefined);
    setDocError(undefined);
    if (!path || !projectId) return;
    let live = true;
    core.call("drawings.open", { projectId, path }).then((s) => live && setSet(s), (e: Error) => live && setSetError(e.message));
    loadDrawing(core.drawingUrl(projectId, path), core.authHeaders()).then((d) => live && setDoc(d), (e: Error) => live && setDocError(e.message));
    return () => {
      live = false;
    };
  }, [core, projectId, path, reload]);

  const sheet = set?.sheets[pageNo - 1];
  const goto = useCallback((page: number) => path && openDrawing({ path, page }), [path, openDrawing]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const all = set?.sheets ?? [];
    return q ? all.filter((s) => `${s.number ?? ""} ${s.name ?? ""} ${s.page}`.toLowerCase().includes(q)) : all;
  }, [set, filter]);

  const sendRegion = async (page: PDFPageProxy, box: SheetBox) => {
    const label = `${sheetTitle(sheet, pageNo)}, page ${pageNo} of ${path}, marked region`;
    app.attachToChat(await renderRegion(page, box, label));
  };

  const sendSheet = async () => {
    if (!doc) return;
    const page = await doc.getPage(pageNo);
    const vp = page.getViewport({ scale: 1 });
    app.attachToChat(await renderRegion(page, { x: 0, y: 0, w: vp.width, h: vp.height }, `${sheetTitle(sheet, pageNo)}, page ${pageNo} of ${path}, whole sheet`));
  };

  const scans = set?.sheets.filter((s) => s.text === "none").map((s) => s.page) ?? [];

  /** Reads pages one at a time, so the sheet list fills in as it goes and Stop works between pages. */
  const runOcr = async (pages: number[]) => {
    if (!path || !projectId || !pages.length) return;
    stopOcr.current = false;
    setOcrRun({ done: 0, total: pages.length });
    for (const [i, page] of pages.entries()) {
      if (stopOcr.current) break;
      try {
        const next = await core.call("drawings.ocr", { projectId, path, pages: [page] });
        setSet((cur) => (cur?.path === next.path ? next : cur));
        setOcrRun({ done: i + 1, total: pages.length });
      } catch (err) {
        setOcrRun({ done: i, total: pages.length, error: err instanceof Error ? err.message : String(err) });
        ocr.refresh();
        return;
      }
    }
    setOcrRun(undefined);
    ocr.refresh();
  };

  const refresh = () => {
    closeDrawing();
    setReload((n) => n + 1);
  };

  const pages = doc?.numPages ?? set?.pages ?? 0;

  return (
    <>
      <aside className="side t3-tile dwg-side" aria-label="Drawing sets and sheets">
        <div className="proj">
          <div className="side-head">
            <span className="t3-label">Drawing sets</span>
            <button className="t3-icon-btn" title="Look for PDFs again" onClick={refresh} disabled={!project?.rootFolder}>
              <i className="codicon codicon-refresh" aria-hidden="true" />
            </button>
          </div>
          <div className="proj-body">
            <select className="t3-select" aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="side-body dwg-sets">
            {project && !project.rootFolder && <p className="t3-muted side-empty">This project has no folder. Set one in the project settings in Chat, then put the PDF drawing sets in it.</p>}
            {listError && <p className="hint err side-empty">{listError}</p>}
            {files?.length === 0 && <p className="t3-muted side-empty">No PDF files in the project folder.</p>}
            {files?.map((f) => (
              <button key={f.path} className="item" aria-current={f.path === path} title={f.path} onClick={() => openDrawing({ path: f.path, page: 1 })}>
                <span className="item-title">{fileName(f.path)}</span>
                <span className="item-sub t3-faint t3-data">{f.path.includes("/") ? `${f.path.slice(0, f.path.lastIndexOf("/"))}, ` : ""}{fileSize(f.size)}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="side-head">
          <span className="t3-label">Sheets{set ? ` (${set.pages})` : ""}</span>
        </div>
        {set && (scans.length > 0 || ocrRun) && (
          <div className="ocr-bar">
            {ocrRun ? (
              <>
                <span className="t3-muted hint">{ocrRun.error ? `OCR stopped: ${ocrRun.error}` : `Reading sheet ${Math.min(ocrRun.done + 1, ocrRun.total)} of ${ocrRun.total}…`}</span>
                {ocrRun.error ? (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setOcrRun(undefined)}>Close</button>
                ) : (
                  <button className="t3-btn t3-btn--sm" onClick={() => (stopOcr.current = true)}>Stop</button>
                )}
              </>
            ) : ocrReady ? (
              <>
                <span className="t3-muted hint">{scans.length} scanned sheet{scans.length === 1 ? "" : "s"} without text</span>
                <button className="t3-btn t3-btn--sm" onClick={() => void runOcr(scans)}>Read with OCR</button>
              </>
            ) : (
              <OcrEngine compact ocr={ocr} />
            )}
          </div>
        )}
        <div className="side-body">
          {path && !set && !setError && <p className="t3-muted side-empty">Reading the sheet list…</p>}
          {setError && <p className="hint err side-empty">{setError}</p>}
          {set && (
            <input className="t3-input dwg-filter" type="search" placeholder="Filter by number or name" aria-label="Filter sheets" value={filter} onChange={(e) => setFilter(e.target.value)} />
          )}
          {shown.map((s) => (
            <button key={s.page} className="item sheet-row" aria-current={s.page === pageNo} onClick={() => goto(s.page)}>
              <span className="t3-data sheet-no">{s.number ?? `p ${s.page}`}</span>
              <span className="item-title">{s.name ?? (s.number ? "" : s.text === "none" ? "Scan, no text yet" : "No sheet number found")}</span>
              {s.text !== "layer" && <span className="t3-tag sheet-tag">{s.text === "ocr" ? "OCR" : "Scan"}</span>}
            </button>
          ))}
        </div>
      </aside>

      <main className="t3-tile dwg-main" aria-label="Drawing">
        {!path && (
          <div className="empty-view">
            <div>
              <h1 className="t3-display">Drawings</h1>
              <p className="t3-muted">Open a PDF drawing set from the list. Answers that mention a sheet have buttons that open it here, and you can mark a region and send it to the chat.</p>
            </div>
          </div>
        )}
        {path && docError && <div className="empty-view"><p className="hint err">Could not open {path}: {docError}</p></div>}
        {path && !doc && !docError && <div className="empty-view"><p className="t3-muted">Opening {fileName(path)}…</p></div>}
        {path && doc && (
          <SheetViewer
            doc={doc}
            page={pageNo}
            highlight={drawing?.box}
            focusKey={`${path}:${pageNo}:${drawing?.box ? `${drawing.box.x},${drawing.box.y}` : ""}`}
            onPage={goto}
            onSendRegion={sendRegion}
            topLeft={
              <div className="t3-float sheet-bar">
                <button className="t3-icon-btn" title="Previous sheet (Page Up)" disabled={pageNo <= 1} onClick={() => goto(pageNo - 1)}>
                  <i className="codicon codicon-chevron-left" aria-hidden="true" />
                </button>
                <span className="sheet-bar-title">
                  {sheet?.number && <span className="t3-data">{sheet.number}</span>}
                  <span>{sheet?.name ?? (sheet?.number ? "" : `Page ${pageNo}`)}</span>
                </span>
                <span className="t3-faint t3-data">{pageNo} of {pages}</span>
                <button className="t3-icon-btn" title="Next sheet (Page Down)" disabled={pageNo >= pages} onClick={() => goto(pageNo + 1)}>
                  <i className="codicon codicon-chevron-right" aria-hidden="true" />
                </button>
              </div>
            }
            topRight={
              <section className="t3-float props-card" aria-label="Sheet properties">
                <h2 className="t3-title">{sheet?.name ?? sheet?.number ?? `Page ${pageNo}`}</h2>
                <dl className="props">
                  <dt className="t3-label">Sheet</dt><dd className="t3-data">{sheet?.number ?? "-"}</dd>
                  <dt className="t3-label">Revision</dt><dd className="t3-data">{sheet?.revision ?? "-"}</dd>
                  <dt className="t3-label">Page</dt><dd className="t3-data">{pageNo} of {pages}</dd>
                  {sheet && <><dt className="t3-label">Paper</dt><dd className="t3-data">{mm(sheet.width)} x {mm(sheet.height)} mm</dd></>}
                  <dt className="t3-label">Found in</dt><dd className="t3-data">{sheet ? SOURCE[sheet.source] : set ? "-" : "Reading…"}</dd>
                  <dt className="t3-label">Text</dt><dd className="t3-data">{sheet ? TEXT[sheet.text] : "-"}</dd>
                  <dt className="t3-label">File</dt><dd className="t3-data props-file" title={path}>{path}</dd>
                </dl>
                {sheet?.text === "none" && ocrReady && !ocrRun && <button className="t3-btn t3-btn--sm" onClick={() => void runOcr([pageNo])}>Read this sheet with OCR</button>}
                {sheet?.text === "layer" && ocrReady && !ocrRun && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost scan-sheet-btn" title="For a sheet with a pasted scan: reads the scanned areas and their tables" onClick={() => void runOcr([pageNo])}>Read scanned areas with OCR</button>
                )}
                {sheet?.text === "none" && !ocrReady && <p className="t3-faint hint">This sheet is a scan. Install the OCR engine (sheet list, or Connections) to search its text.</p>}
                <button className="t3-btn t3-btn--sm" onClick={() => void sendSheet()}>Send whole sheet to chat</button>
                {set?.sheets.some((s) => s.text === "ocr") && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost scan-sheet-btn" aria-pressed={tablesOpen} onClick={() => setTablesOpen(!tablesOpen)}>
                    <i className="codicon codicon-table" aria-hidden="true" /> Scanned tables
                  </button>
                )}
              </section>
            }
          />
        )}
        {path && projectId && tablesOpen && (
          <div className="t3-float scan-dock">
            <ScanTablesPanel
              projectId={projectId}
              path={path}
              {...(doc ? { doc } : {})}
              onOpen={(t, n) => openDrawing({ path, page: t.page, box: t.box, label: `${fileName(path)}, p. ${t.page}, table ${n}` })}
              onClose={() => setTablesOpen(false)}
            />
          </div>
        )}
      </main>
    </>
  );
}
