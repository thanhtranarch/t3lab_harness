import type { DrawingFile, DrawingSet, DrawingSheet, SheetBox, VisionMode } from "@t3lab/protocol";
import { NoFolderNote } from "./ProjectBar";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { closeDrawing, loadDrawing, warmDrawings } from "../drawings/pdf";
import { renderRegion } from "../drawings/render";
import { OcrEngine, useOcrStatus } from "./OcrEngine";
import { PageReaderPanel } from "./PageReaderPanel";
import { ScanTablesPanel } from "./ScanTablesPanel";
import { SheetViewer } from "./SheetViewer";
import { useT, t } from "../i18n";
import { ViewBody, ViewEmpty, ViewHeader, ViewShell } from "./ViewShell";
import { T3Icon } from "./T3Icon";
import { Missing } from "./Fixes";

const SOURCE: Record<DrawingSheet["source"], MessageKey> = {
  "page-label": "dwg.srcPageLabel",
  bookmark: "dwg.srcBookmark",
  "title-block": "dwg.srcTitleBlock",
  vision: "dwg.srcVision",
  none: "dwg.srcNone",
};

const TEXT: Record<Exclude<DrawingSheet["text"], "vision">, MessageKey> = { layer: "dwg.textLayer", ocr: "dwg.ocr", none: "dwg.textNone" };
/** Where a sheet's text comes from; text read by the page reader model names the model. */
export const sheetTextLabel = (s: DrawingSheet) => (s.text === "vision" ? t("dwg.textVision", { model: s.visionModel ?? "" }) : t(TEXT[s.text]));
/** The tag in the sheet list: OCR, AI (page reader) or Scan; none for a text layer. */
export const sheetTag = (s: DrawingSheet) => (s.text === "layer" ? undefined : s.text === "ocr" ? "OCR" : s.text === "vision" ? t("dwg.aiTag") : t("dwg.scan"));

const mm = (pt: number) => Math.round((pt * 25.4) / 72);
const fileName = (p: string) => p.split("/").pop() ?? p;
const fileSize = (b: number) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
const sheetTitle = (s: DrawingSheet | undefined, page: number) => (s?.number ? `${s.number}${s.name ? ` ${s.name}` : ""}` : s?.name ?? t("common.page", { page }));

export function DrawingsView() {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const { projectId, project, drawing, openDrawing } = app;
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
  /** The "Read with AI" dock: whole pages (one, or all scans without text) or title blocks. */
  const [vision, setVision] = useState<{ mode: VisionMode; pages?: number[] }>();
  const openVision = (v: { mode: VisionMode; pages?: number[] }) => {
    setTablesOpen(false);
    setVision(v);
  };


  // Start pdf.js and its worker now: by the time a file is picked, only the file is left to read.
  useEffect(() => void warmDrawings().catch(() => {}), []);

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

  // The "Read with AI" dock belongs to one set.
  useEffect(() => setVision(undefined), [path]);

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
  const untitled = set?.sheets.filter((s) => !s.number || !s.name).length ?? 0;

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
    <ViewShell
      view="drawings"
      label={t("dwg.drawing")}
      sideLabel={t("dwg.setsAria")}
      fill
      side={<>
          <div className="side-head">
            <span className="t3-label">{t("dwg.sets")}</span>
            <button className="t3-icon-btn" title={t("dwg.lookAgain")} onClick={refresh} disabled={!project?.rootFolder}>
              <T3Icon name="mcp-reload" />
            </button>
          </div>
          <div className="side-body dwg-sets">
            {project && !project.rootFolder && <NoFolderNote className="side-empty" text={t("dwg.noFolder")} />}
            {listError && <p className="hint err side-empty">{listError}</p>}
            {files?.length === 0 && <p className="t3-muted side-empty">{t("dwg.noPdf")}</p>}
            {files?.map((f) => (
              <button key={f.path} className="item" aria-current={f.path === path} title={f.path} onClick={() => openDrawing({ path: f.path, page: 1 })}>
                <span className="item-title">{fileName(f.path)}</span>
                <span className="item-sub t3-faint t3-data">{f.path.includes("/") ? `${f.path.slice(0, f.path.lastIndexOf("/"))}, ` : ""}{fileSize(f.size)}</span>
              </button>
            ))}
          </div>
        <div className="side-head">
          <span className="t3-label">{t("dwg.sheets")}{set ? ` (${set.pages})` : ""}</span>
        </div>
        {set && (scans.length > 0 || ocrRun) && (
          <div className="ocr-bar">
            {ocrRun ? (
              <>
                <span className="t3-muted hint">{ocrRun.error ? t("dwg.ocrStopped", { error: ocrRun.error }) : t("dwg.readingSheet", { n: Math.min(ocrRun.done + 1, ocrRun.total), total: ocrRun.total })}</span>
                {ocrRun.error ? (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setOcrRun(undefined)}>{t("common.close")}</button>
                ) : (
                  <button className="t3-btn t3-btn--sm" onClick={() => (stopOcr.current = true)}>{t("common.stop")}</button>
                )}
              </>
            ) : ocrReady ? (
              <>
                <span className="t3-muted hint">{t("dwg.scans", { count: scans.length })}</span>
                <button className="t3-btn t3-btn--sm" onClick={() => void runOcr(scans)}>{t("dwg.readOcr")}</button>
                <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openVision({ mode: "page" })}>{t("dwg.readAllAi")}</button>
              </>
            ) : (
              <>
                <OcrEngine compact ocr={ocr} />
                <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openVision({ mode: "page" })}>{t("dwg.readAllAi")}</button>
              </>
            )}
          </div>
        )}
        {set && untitled > 0 && !ocrRun && (
          <div className="ocr-bar">
            <span className="t3-muted hint">{t("dwg.noTitleBlock", { count: untitled })}</span>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openVision({ mode: "title-block" })}>{t("dwg.readTitleAi")}</button>
          </div>
        )}
        <div className="side-body">
          {path && !set && !setError && <p className="t3-muted side-empty">{t("dwg.readingList")}</p>}
          {setError && <p className="hint err side-empty">{setError}</p>}
          {set && (
            <input className="t3-input dwg-filter" type="search" placeholder={t("dwg.filterPh")} aria-label={t("dwg.filterSheets")} value={filter} onChange={(e) => setFilter(e.target.value)} />
          )}
          {shown.map((s) => (
            <button key={s.page} className="item sheet-row" aria-current={s.page === pageNo} onClick={() => goto(s.page)}>
              <span className="t3-data sheet-no">{s.number ?? `p ${s.page}`}</span>
              <span className="item-title">{s.name ?? (s.number ? "" : s.text === "none" ? t("dwg.scanNoText") : t("dwg.noNumber"))}</span>
              {sheetTag(s) && <span className="t3-tag sheet-tag" title={sheetTextLabel(s)}>{sheetTag(s)}</span>}
            </button>
          ))}
        </div>
      </>}
    >
      {path ? <ViewHeader title={t("app.railDrawings")} sub={<span className="t3-data">{path}</span>} /> : <ViewHeader title={t("app.railDrawings")} lead={t("dwg.emptyText")} />}
      <ViewBody>
        {!path && <ViewEmpty><T3Icon name="pdf" /><p>{t("dwg.pickHint")}</p></ViewEmpty>}
        {path && docError && <ViewEmpty><p className="hint err">{t("dwg.couldNotOpen", { path, error: docError })}</p></ViewEmpty>}
        {path && !doc && !docError && <ViewEmpty><p>{t("dwg.opening", { name: fileName(path) })}</p></ViewEmpty>}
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
                <button className="t3-icon-btn" title={t("dwg.prevSheet")} disabled={pageNo <= 1} onClick={() => goto(pageNo - 1)}>
                  <i className="codicon codicon-chevron-left" aria-hidden="true" />
                </button>
                <span className="sheet-bar-title">
                  {sheet?.number && <span className="t3-data">{sheet.number}</span>}
                  <span>{sheet?.name ?? (sheet?.number ? "" : t("common.page", { page: pageNo }))}</span>
                </span>
                <span className="t3-faint t3-data">{t("dwg.nOf", { n: pageNo, total: pages })}</span>
                <button className="t3-icon-btn" title={t("dwg.nextSheet")} disabled={pageNo >= pages} onClick={() => goto(pageNo + 1)}>
                  <i className="codicon codicon-chevron-right" aria-hidden="true" />
                </button>
              </div>
            }
            topRight={
              <section className="t3-float props-card" aria-label={t("dwg.props")}>
                <h2 className="t3-title">{sheet?.name ?? sheet?.number ?? t("common.page", { page: pageNo })}</h2>
                <dl className="props">
                  <dt className="t3-label">{t("dwg.sheet")}</dt><dd className="t3-data">{sheet?.number ?? "-"}</dd>
                  <dt className="t3-label">{t("dwg.revision")}</dt><dd className="t3-data">{sheet?.revision ?? "-"}</dd>
                  <dt className="t3-label">{t("dwg.page")}</dt><dd className="t3-data">{t("dwg.nOf", { n: pageNo, total: pages })}</dd>
                  {sheet && <><dt className="t3-label">{t("dwg.paper")}</dt><dd className="t3-data">{mm(sheet.width)} x {mm(sheet.height)} mm</dd></>}
                  <dt className="t3-label">{t("dwg.foundIn")}</dt><dd className="t3-data">{sheet ? t(SOURCE[sheet.source]) : set ? "-" : t("composer.reading")}</dd>
                  <dt className="t3-label">{t("dwg.text")}</dt><dd className="t3-data">{sheet ? sheetTextLabel(sheet) : "-"}</dd>
                  <dt className="t3-label">{t("dwg.file")}</dt><dd className="t3-data props-file" title={path}>{path}</dd>
                </dl>
                {sheet?.text === "none" && ocrReady && !ocrRun && <button className="t3-btn t3-btn--sm" onClick={() => void runOcr([pageNo])}>{t("dwg.readThisOcr")}</button>}
                {sheet?.text === "layer" && ocrReady && !ocrRun && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost scan-sheet-btn" title={t("dwg.pastedScan")} onClick={() => void runOcr([pageNo])}>{t("dwg.readScanned")}</button>
                )}
                {sheet?.text === "none" && !ocrReady && ocr.status?.state !== "unavailable" && (
                  <Missing text={t("dwg.installOcr")}>
                    <button type="button" className="t3-btn t3-btn--sm" disabled={!ocr.status || ocr.status.state === "installing"} onClick={() => void ocr.install().catch(ocr.refresh)}>{t(ocr.status?.state === "installing" ? "ocr.installing" : "ocr.installWorker")}</button>
                  </Missing>
                )}
                {sheet && sheet.text !== "layer" && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost scan-sheet-btn" aria-pressed={vision?.mode === "page" && vision.pages?.[0] === pageNo} onClick={() => openVision({ mode: "page", pages: [pageNo] })}>
                    {t("dwg.readAi")}
                  </button>
                )}
                {sheet && (!sheet.number || !sheet.name) && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost scan-sheet-btn" aria-pressed={vision?.mode === "title-block" && vision.pages?.[0] === pageNo} onClick={() => openVision({ mode: "title-block", pages: [pageNo] })}>
                    {t("dwg.readTitleAi")}
                  </button>
                )}
                <button className="t3-btn t3-btn--sm" onClick={() => void sendSheet()}>{t("dwg.sendSheet")}</button>
                {set?.sheets.some((s) => s.text === "ocr" || s.text === "vision") && (
                  <button className="t3-btn t3-btn--sm t3-btn--ghost scan-sheet-btn" aria-pressed={tablesOpen} onClick={() => { setVision(undefined); setTablesOpen(!tablesOpen); }}>
                    <T3Icon name="sheet" /> {t("dwg.scannedTables")}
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
        {path && projectId && vision && (
          <div className="t3-float scan-dock">
            <PageReaderPanel
              projectId={projectId}
              path={path}
              mode={vision.mode}
              {...(vision.pages ? { pages: vision.pages } : {})}
              onDone={(next) => setSet((cur) => (cur?.path === next.path ? next : cur))}
              onClose={() => setVision(undefined)}
            />
          </div>
        )}
      </ViewBody>
    </ViewShell>
  );
}
