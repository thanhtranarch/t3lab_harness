import type { SheetBox } from "@t3lab/protocol";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { bitmapTransform, boxBetween, fitPage, frameHighlight, toPage, toScreen, zoomAt, type Camera, type Size } from "../drawings/camera";
import { renderView } from "../drawings/render";
import { useT } from "../i18n";

type Mode = "pan" | "mark";

export interface SheetViewerProps {
  doc: PDFDocumentProxy;
  page: number;
  /** A place to show and frame, for example a search hit. */
  highlight?: SheetBox | undefined;
  /** Changes when the same highlight should be framed again. */
  focusKey?: string;
  onPage(page: number): void;
  /** Called with the marked region (page points); the bar shows the action. */
  onSendRegion(page: PDFPageProxy, box: SheetBox): Promise<void>;
  /** Floating panels from the parent: sheet controls (top left) and properties (top right). */
  topLeft?: ReactNode;
  topRight?: ReactNode;
}

const ptToMm = (pt: number) => Math.round((pt * 25.4) / 72);

/**
 * One sheet on a canvas, edge to edge in the tile. Pan with drag (or the middle
 * button), zoom with the wheel around the pointer, mark a region to send to the chat.
 * Only the visible part is drawn, at screen resolution, so any zoom stays sharp.
 */
export function SheetViewer({ doc, page: pageNo, highlight, focusKey, onPage, onSendRegion, topLeft, topRight }: SheetViewerProps) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<Size>({ w: 0, h: 0 });
  const [page, setPage] = useState<PDFPageProxy>();
  const [pageError, setPageError] = useState<string>();
  const [cam, setCam] = useState<Camera>({ scale: 0.25, x: 0, y: 0 });
  const drawn = useRef<{ page: PDFPageProxy; cam: Camera } | undefined>(undefined);
  const [drawnCam, setDrawnCam] = useState<Camera>();
  /** The page on the canvas now; another page shows the "opening" note instead of the old bitmap. */
  const [drawnPage, setDrawnPage] = useState<PDFPageProxy>();
  const task = useRef<RenderTask | undefined>(undefined);
  const [mode, setMode] = useState<Mode>("pan");
  const [region, setRegion] = useState<SheetBox>();
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string>();
  const drag = useRef<{ kind: "pan" | "mark"; sx: number; sy: number; cam: Camera; start: { x: number; y: number } } | undefined>(undefined);

  const size = page ? (() => {
    const vp = page.getViewport({ scale: 1 });
    return { w: vp.width, h: vp.height };
  })() : undefined;

  // Follow the tile size.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect;
      // Hidden (the view is kept mounted while another shows): keep the size, so the page is not drawn again on return.
      if (!r.width || !r.height) return;
      setView({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load the page.
  useEffect(() => {
    let live = true;
    setPageError(undefined);
    doc.getPage(pageNo).then((p) => live && setPage(p), (e: Error) => live && setPageError(e.message));
    setRegion(undefined);
    return () => {
      live = false;
    };
  }, [doc, pageNo]);

  // Fit the page, or frame the highlight, when either changes.
  const viewReady = view.w > 0 && view.h > 0;
  useEffect(() => {
    if (!page || !viewReady) return;
    const vp = page.getViewport({ scale: 1 });
    setCam(highlight ? frameHighlight(highlight, view) : fitPage({ w: vp.width, h: vp.height }, view));
    // Refit on a new page or highlight only, not on every resize.
  }, [page, viewReady, focusKey]);

  // Draw after the camera settles; until then the last bitmap is moved with CSS.
  // A new sheet draws at once: the wait is only for pan and zoom on the same sheet.
  useEffect(() => {
    if (!page || !viewReady || !canvas.current) return;
    const target = canvas.current;
    const t = setTimeout(() => {
      task.current?.cancel();
      const dpr = window.devicePixelRatio || 1;
      const r = renderView(page, cam, view, dpr, target);
      task.current = r.task;
      void r.done.then((ok) => {
        if (!ok) return;
        drawn.current = { page, cam };
        setDrawnCam(cam);
        setDrawnPage(page);
      });
    }, drawn.current?.page === page ? 90 : 0);
    return () => clearTimeout(t);
  }, [page, cam, view, viewReady]);

  // Once a sheet is on screen, read the sheets next to it in the worker, so paging is quick.
  useEffect(() => {
    if (!drawnPage) return;
    let live = true;
    const next = [pageNo + 1, pageNo - 1].filter((n) => n >= 1 && n <= doc.numPages);
    const id = setTimeout(() => {
      for (const n of next) void doc.getPage(n).then((p) => (live ? p.getOperatorList() : undefined)).catch(() => {});
    }, 150);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [drawnPage, doc, pageNo]);

  useEffect(() => () => task.current?.cancel(), []);

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setCam((c) => zoomAt(c, Math.exp(-dy * 0.0015), e.clientX - r.left, e.clientY - r.top));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if ((e.target as HTMLElement).closest(".t3-float")) return;
    const { sx, sy } = local(e);
    const kind = e.button === 1 || mode === "pan" ? "pan" : "mark";
    drag.current = { kind, sx, sy, cam, start: toPage(cam, sx, sy) };
    if (kind === "mark") setRegion(undefined);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const { sx, sy } = local(e);
    if (d.kind === "pan") setCam({ ...d.cam, x: d.cam.x + sx - d.sx, y: d.cam.y + sy - d.sy });
    else if (size) setRegion(boxBetween(d.start, toPage(d.cam, sx, sy), size));
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = undefined;
    if (d?.kind === "mark") setRegion((r) => (r && r.w > 4 && r.h > 4 ? r : undefined));
  };

  const zoomCenter = useCallback((f: number) => setCam((c) => zoomAt(c, f, view.w / 2, view.h / 2)), [view]);
  const fit = useCallback(() => size && setCam(fitPage(size, view)), [size, view]);

  const send = async () => {
    if (!page || !region) return;
    setSending(true);
    setSendError(undefined);
    try {
      await onSendRegion(page, region);
      setRegion(undefined);
      setMode("pan");
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: ReactKeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select")) return;
    if (e.key === "+" || e.key === "=") zoomCenter(1.25);
    else if (e.key === "-") zoomCenter(0.8);
    else if (e.key === "0") fit();
    else if (e.key === "m" || e.key === "M") setMode("mark");
    else if (e.key === "h" || e.key === "H") setMode("pan");
    else if (e.key === "Escape") setRegion(undefined);
    else if (e.key === "PageDown") onPage(Math.min(doc.numPages, pageNo + 1));
    else if (e.key === "PageUp") onPage(Math.max(1, pageNo - 1));
    else return;
    e.preventDefault();
  };

  const hl = highlight ? toScreen(cam, highlight) : undefined;
  const rg = region ? toScreen(cam, region) : undefined;

  return (
    <div
      ref={box}
      className={`viewer viewer--${mode}`}
      tabIndex={0}
      aria-label={t("dwg.viewerAria", { n: pageNo, total: doc.numPages })}
      onKeyDown={onKey}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <canvas
        ref={canvas}
        className="viewer-canvas"
        style={drawnCam && page && drawnPage === page ? { width: view.w, height: view.h, transform: bitmapTransform(drawnCam, cam) } : { display: "none" }}
        aria-hidden="true"
      />
      <svg className="viewer-overlay" width={view.w} height={view.h} aria-hidden="true">
        {hl && <rect className="viewer-hl" x={hl.x - 3} y={hl.y - 3} width={hl.w + 6} height={hl.h + 6} />}
        {rg && <rect className="viewer-region" x={rg.x} y={rg.y} width={rg.w} height={rg.h} />}
      </svg>
      {(!page || drawnPage !== page) && <div className={`viewer-msg t3-muted${pageError ? "" : " viewer-msg--wait"}`}>{pageError ? t("dwg.pageError", { n: pageNo, error: pageError }) : t("dwg.openingSheet")}</div>}

      {topLeft && <div className="vf vf-tl">{topLeft}</div>}
      {topRight && <div className="vf vf-tr">{topRight}</div>}

      <div className="vf vf-left t3-float" role="toolbar" aria-label={t("dwg.tools")} aria-orientation="vertical">
        <button className="t3-icon-btn" title={t("dwg.pan")} aria-pressed={mode === "pan"} onClick={() => setMode("pan")}>
          <i className="codicon codicon-move" aria-hidden="true" />
        </button>
        <button className="t3-icon-btn" title={t("dwg.mark")} aria-pressed={mode === "mark"} onClick={() => setMode("mark")}>
          <i className="codicon codicon-screen-full" aria-hidden="true" />
        </button>
      </div>

      <div className="vf vf-br t3-float" role="toolbar" aria-label={t("dwg.zoom")}>
        <button className="t3-icon-btn" title={t("dwg.zoomOut")} onClick={() => zoomCenter(0.8)}>
          <i className="codicon codicon-zoom-out" aria-hidden="true" />
        </button>
        <span className="t3-data zoom-val">{Math.round(cam.scale * 100)}%</span>
        <button className="t3-icon-btn" title={t("dwg.zoomIn")} onClick={() => zoomCenter(1.25)}>
          <i className="codicon codicon-zoom-in" aria-hidden="true" />
        </button>
        <button className="t3-icon-btn" title={t("dwg.fit")} onClick={fit}>
          <i className="codicon codicon-screen-normal" aria-hidden="true" />
        </button>
      </div>

      {region && (
        <div className="vf vf-bc t3-float review-bar" role="region" aria-label={t("dwg.marked")}>
          <span className="t3-label">{t("dwg.region")}</span>
          <span className="t3-data t3-muted">{ptToMm(region.w)} x {ptToMm(region.h)} mm</span>
          {sendError && <span className="hint err">{sendError}</span>}
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void send()} disabled={sending}>
            {sending ? t("dwg.preparing") : t("dwg.sendToChat")}
          </button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setRegion(undefined)}>{t("dwg.clear")}</button>
        </div>
      )}
    </div>
  );
}
