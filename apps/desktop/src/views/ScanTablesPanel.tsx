import {
  LOW_CELL_CONFIDENCE,
  scanCellIsLow,
  scanTableHold,
  type ModelInfo,
  type ScanCell,
  type ScanTable,
  type ScanTableHold,
  type ScanTablesFile,
  type ScanVerifyPlan,
  type SheetBox,
  type TableReadSettings,
  type TableSettingsView,
} from "@t3lab/protocol";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CoreClient } from "../core/client";
import { base64File, saveArtifactFile } from "../core/artifactSave";
import { useCore } from "../core/useCore";
import { formatNumber, type MessageKey, useT, t } from "../i18n";
import { loadDrawing } from "../drawings/pdf";
import { PAPER } from "../drawings/render";
import { FindServersButton, GoTo, Missing } from "./Fixes";

/**
 * Tables on scanned pages (docs/architecture.md 8.1 "Scanned tables"): the OCR grid drafts with
 * the page crop beside each one, the table reader model (stage 2) with its cost guard and the
 * cloud consent, and review: edit a cell, accept or reject a table, accept all with nothing to
 * check, export one table as CSV or the accepted ones as XLSX.
 */

type Reader = { accountId: string; label: string; where?: "this-pc" | "lan" | "cloud"; host?: string; models: ModelInfo[]; error?: string };

const WHERE: Record<string, MessageKey> = { "this-pc": "labels.whereThisPc", lan: "labels.whereLan", cloud: "labels.whereCloud" };
const METHOD: Record<ScanTable["method"], string> = { ocr: "OCR", "ocr+ai": "OCR + AI" };
const STATUS: Record<ScanTable["status"], MessageKey> = { draft: "scan.draft", accepted: "hub.accepted", rejected: "hub.rejected" };
const pct = (v: number) => `${Math.round(v * 100)}%`;
const fileName = (p: string) => p.split("/").pop() ?? p;

/** Why a cell is marked: low confidence (warn), corrected by the model, edited by the user. */
export function cellState(c: ScanCell): "user" | "ai" | "low" | "ok" {
  if (c.changed === "user") return "user";
  if (c.changed === "ai") return "ai";
  return scanCellIsLow(c) ? "low" : "ok";
}

/** Draft tables that "accept all" takes, and those that still need a look. */
export function splitDrafts(tables: readonly ScanTable[]): { ready: ScanTable[]; look: ScanTable[] } {
  const drafts = tables.filter((x) => x.status === "draft");
  return { ready: drafts.filter((x) => !scanTableHold(x)), look: drafts.filter((x) => !!scanTableHold(x)) };
}

export interface AcceptAllResult {
  accepted: number;
  failed: { id: string; n: number; page: number; message: string }[];
  /** The list after the run; undefined when it could not be read. */
  file?: ScanTablesFile;
}

const message = (e: unknown) => (e instanceof Error ? e.message.replace(/^[a-z_]+: /, "") : String(e));

/**
 * The user's one click on "accept all": the existing accept call, table by table, for those of
 * `ids` (the count on the button) that still have nothing to check in the newest list. A table that
 * changed meanwhile is left alone; one that fails does not stop the others.
 */
export async function acceptAll(core: Pick<CoreClient, "call">, at: { projectId: string; path: string }, ids: readonly string[]): Promise<AcceptAllResult> {
  let file = await core.call("tables.scan.list", at);
  const sha = file.sha;
  const out: AcceptAllResult = { accepted: 0, failed: [] };
  for (const id of ids) {
    // Ids are per file version: a changed PDF ends the run.
    if (file.sha !== sha) break;
    const i = file.tables.findIndex((x) => x.id === id);
    const tb = file.tables[i];
    if (!tb || tb.status !== "draft" || scanTableHold(tb)) continue;
    try {
      file = await core.call("tables.scan.review", { ...at, id, action: "accept" });
      out.accepted++;
    } catch (e) {
      out.failed.push({ id, n: i + 1, page: tb.page, message: message(e) });
    }
  }
  return { ...out, file };
}

const HOLD: Record<ScanTableHold, MessageKey> = { low: "scan.holdLow", ai: "scan.holdAi", check: "scan.holdCheck" };

/** The two one-click actions over the whole list, and what "accept all" did. */
export function BulkActions({ tables, result, busy, exportNote, onAcceptAll, onNext, onExport }: {
  tables: readonly ScanTable[];
  result?: AcceptAllResult;
  busy?: boolean;
  exportNote?: string;
  onAcceptAll: (ids: string[]) => void;
  onNext: () => void;
  onExport: () => void;
}) {
  const t = useT();
  const { ready, look } = splitDrafts(tables);
  const accepted = tables.filter((x) => x.status === "accepted").length;
  const why = (["low", "ai", "check"] as const)
    .map((h) => [h, look.filter((x) => scanTableHold(x) === h).length] as const)
    .filter(([, n]) => n > 0)
    .map(([h, n]) => t(HOLD[h], { n }));
  const left = ready.length + look.length;
  return (
    <>
      <div className="scan-actions">
        {left > 0 && (
          <button className="t3-btn t3-btn--sm" disabled={busy || !ready.length} onClick={() => onAcceptAll(ready.map((x) => x.id))}>
            {t("scan.acceptAll", { n: ready.length })}
          </button>
        )}
        {accepted > 0 && (
          <button className="t3-btn t3-btn--sm" disabled={busy} onClick={onExport}>{t("scan.exportAccepted", { count: accepted })}</button>
        )}
        {accepted > 0 && tables.length > accepted && <span className="t3-muted hint">{t("scan.leftOut", { n: tables.length - accepted })}</span>}
      </div>
      {result && (
        <div className="scan-actions" role="status">
          <span className="hint">
            {t("scan.acceptedAll", { count: result.accepted })} {left ? `${t("scan.leftToLook", { n: left })}${why.length ? ` ${why.join(", ")}.` : ""}` : t("scan.noneLeft")}
          </span>
          {left > 0 && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onNext}>{t("scan.nextToCheck")}</button>}
        </div>
      )}
      {result?.failed.map((f) => <p key={f.id} className="hint err" role="alert">{t("scan.acceptFailed", { n: f.n, page: f.page, note: f.message })}</p>)}
      {exportNote && <p className="hint t3-status t3-status--ok" role="status">{exportNote}</p>}
    </>
  );
}

export function cellTitle(c: ScanCell): string {
  const parts = [t("scan.confidence", { v: pct(c.conf) })];
  if (c.changed === "ai") parts.push(`${t("scan.aiCorrected")}${c.reason ? `: ${c.reason}` : ""}. ${t("scan.ocrRead", { text: c.alt ?? "" })}`);
  if (c.changed === "user") parts.push(`${t("scan.edited")}. ${t("scan.ocrRead", { text: c.alt ?? "" })}`);
  if (c.agreed) parts.push(t("scan.sameText"));
  if (c.rotated) parts.push(t("scan.vertical"));
  return parts.join(". ");
}

/** The cell grid with spans; header rows as th. Click a cell to edit it when `onEdit` is given. */
export function ScanTableGrid({ t: tb, onEdit }: { t: ScanTable; onEdit?: (c: ScanCell, text: string) => void }) {
  const t = useT();
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState("");
  const rows = useMemo(() => {
    const out: ScanCell[][] = Array.from({ length: tb.rows }, () => []);
    for (const c of [...tb.cells].sort((a, b) => a.r - b.r || a.c - b.c)) out[c.r]?.push(c);
    return out;
  }, [tb]);
  const key = (c: ScanCell) => `${c.r},${c.c}`;
  return (
    <table className="t3-table scan-grid" aria-label={`Table ${tb.index} on page ${tb.page}`}>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c) => {
              const Tag = c.r < tb.headerRows ? "th" : "td";
              const state = cellState(c);
              const isEditing = editing === key(c);
              return (
                <Tag key={key(c)} rowSpan={c.rs > 1 ? c.rs : undefined} colSpan={c.cs > 1 ? c.cs : undefined} className={`scan-cell scan-cell--${state}`} title={cellTitle(c)} data-cell={key(c)}>
                  {isEditing ? (
                    <input
                      className="t3-input scan-cell-input"
                      aria-label={t("scan.cellAria", { r: c.r + 1, c: c.c + 1 })}
                      value={draft}
                      autoFocus
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          onEdit?.(c, draft);
                          setEditing(undefined);
                        } else if (e.key === "Escape") setEditing(undefined);
                      }}
                      onBlur={() => setEditing(undefined)}
                    />
                  ) : (
                    <button
                      type="button"
                      className="scan-cell-text"
                      disabled={!onEdit}
                      onClick={() => {
                        setDraft(c.text);
                        setEditing(key(c));
                      }}
                    >
                      {c.text || " "}
                    </button>
                  )}
                  {state === "ai" && <span className="t3-tag scan-mark scan-mark--ai">AI</span>}
                  {state === "user" && <span className="t3-tag scan-mark">{t("scan.edited")}</span>}
                </Tag>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The page area of a table, rendered from the PDF, so the user compares it with the grid. */
function PageCrop({ doc, page, box }: { doc?: PDFDocumentProxy; page: number; box: SheetBox }) {
  const t = useT();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!doc) return;
    let live = true;
    void (async () => {
      const p = await doc.getPage(page);
      const pad = 6;
      const b = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
      const scale = Math.min(2.5, 900 / Math.max(b.w, b.h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(b.w * scale));
      canvas.height = Math.max(1, Math.round(b.h * scale));
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await p.render({ canvas, canvasContext: ctx, viewport: p.getViewport({ scale }), transform: [1, 0, 0, 1, -b.x * scale, -b.y * scale], background: PAPER }).promise;
      if (live) setUrl(canvas.toDataURL("image/png"));
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [doc, page, box.x, box.y, box.w, box.h]);
  return <div className="scan-crop">{url ? <img src={url} alt={t("scan.cropAlt", { page })} /> : <span className="t3-faint hint">{t("scan.rendering")}</span>}</div>;
}

/** One table: crop and grid side by side, its method and confidence, and the review actions. */
export function ScanTableCard({ n, t: tb, doc, busy, onEdit, onReview, onExport, onOpen }: {
  n: number;
  t: ScanTable;
  doc?: PDFDocumentProxy;
  busy?: boolean;
  onEdit?: (c: ScanCell, text: string) => void;
  onReview?: (action: "accept" | "reject" | "draft") => void;
  onExport?: () => void;
  onOpen?: () => void;
}) {
  const t = useT();
  const low = tb.cells.filter((c) => cellState(c) === "low").length;
  const ai = tb.cells.filter((c) => c.changed === "ai").length;
  return (
    <figure className="scan-table" data-table={tb.id}>
      <figcaption className="kb-hit-head">
        <span className="t3-label">{t("kb.tableN", { n })}</span>
        <span className="t3-faint t3-data">{t("scan.pageSize", { page: tb.page, rows: tb.rows, cols: tb.cols })}</span>
        <span className="t3-tag">{METHOD[tb.method]}</span>
        <span className={`t3-status ${tb.status === "accepted" ? "t3-status--ok" : tb.status === "rejected" ? "t3-status--ring" : tb.confidence < LOW_CELL_CONFIDENCE ? "t3-status--warn" : ""}`}>{t(STATUS[tb.status])}, {t("scan.confLower", { v: pct(tb.confidence) })}</span>
        <span className="grow" />
        {onOpen && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onOpen}>
            <i className="codicon codicon-go-to-file" aria-hidden="true" /> {t("kb.openPageN", { n: tb.page })}
          </button>
        )}
      </figcaption>
      <p className="t3-muted hint">
        {tb.detection === "borderless" ? `${t("scan.borderless")} ` : ""}
        {tb.rotated ? `${t("scan.sideways")} ` : ""}
        {low ? `${t("scan.toCheck", { cells: t("scan.cells", { count: low }) })} ` : ""}
        {ai ? `${t("scan.byAi", { cells: t("scan.cells", { count: ai }) })} ` : ""}
        {tb.verify && !tb.verify.ok ? `${tb.verify.note} ` : ""}
        {tb.verify?.ok && tb.verify.note ? `${tb.verify.note} ` : ""}
      </p>
      <div className="scan-pair">
        <PageCrop doc={doc} page={tb.page} box={tb.box} />
        <div className="scan-grid-scroll">
          <ScanTableGrid t={tb} {...(onEdit && tb.status !== "rejected" ? { onEdit } : {})} />
        </div>
      </div>
      <div className="scan-actions">
        {tb.status !== "accepted" && onReview && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onReview("accept")}>{t("scan.accept")}</button>}
        {tb.status !== "rejected" && onReview && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onReview("reject")}>{t("scan.reject")}</button>}
        {tb.status !== "draft" && onReview && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onReview("draft")}>{t("scan.backDraft")}</button>}
        <span className="grow" />
        {onExport && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onExport}>{t("batch.exportCsv")}</button>}
      </div>
    </figure>
  );
}

/** The table reader model and its limits, with the consent step for a cloud model. */
export function ReaderSettings({ view, readers, onSave, onLoadReaders }: {
  view: TableSettingsView;
  readers?: Reader[];
  onSave: (s: Partial<TableReadSettings>, consent?: boolean) => Promise<void>;
  /** `again`: read the list anew (a server was just added). */
  onLoadReaders: (again?: boolean) => void;
}) {
  const t = useT();
  const s = view.settings;
  const [ask, setAsk] = useState<{ settings: Partial<TableReadSettings>; host: string }>();
  const pickValue = s.reader ? `${s.reader.accountId}\n${s.reader.model}` : "";
  const readerOf = (accountId: string) => readers?.find((r) => r.accountId === accountId);
  const save = (next: Partial<TableReadSettings>) => {
    const reader = next.reader !== undefined ? next.reader : s.reader;
    const enabled = next.enabled !== undefined ? next.enabled : s.enabled;
    const r = reader ? readerOf(reader.accountId) : undefined;
    const where = r?.where ?? (reader?.accountId === s.reader?.accountId ? view.where : undefined);
    const host = r?.host ?? view.host ?? r?.label ?? "";
    const known = s.consent?.host === host && reader?.accountId === s.reader?.accountId;
    if (enabled && reader && where === "cloud" && !known) return setAsk({ settings: next, host });
    void onSave(next);
  };
  return (
    <section className="scan-reader" aria-label={t("scan.reader")}>
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="scan-reader-model">{t("scan.reader")}</label>
        <select
          id="scan-reader-model"
          className="t3-select"
          value={pickValue}
          onFocus={() => onLoadReaders()}
          onChange={(e) => {
            const [accountId, model] = e.target.value.split("\n");
            save({ reader: accountId && model ? { accountId, model } : null });
          }}
        >
          <option value="">{t("scan.noneOcr")}</option>
          {s.reader && !readers?.some((r) => r.models.some((m) => r.accountId === s.reader!.accountId && m.id === s.reader!.model)) && <option value={pickValue}>{s.reader.model}</option>}
          {readers?.map((r) => (
            <optgroup key={r.accountId} label={`${r.label} (${r.where === "cloud" ? `${t("common.cloud")}: ${r.host ?? ""}` : t(WHERE[r.where ?? "this-pc"]!)})`}>
              {r.models.map((m) => <option key={m.id} value={`${r.accountId}\n${m.id}`}>{m.displayName}</option>)}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          role="switch"
          className="t3-switch"
          aria-checked={s.enabled}
          aria-label={t("scan.checkWith")}
          disabled={!s.reader}
          onClick={() => save({ enabled: !s.enabled })}
        />
        <span className="t3-muted hint">{s.enabled ? t("common.on") : t("common.off")}{s.reader && view.where ? `, ${view.where === "cloud" ? `${t("scan.cloudLower")} (${view.host})` : t(WHERE[view.where]!)}` : ""}</span>
      </div>
      {readers && !readers.some((r) => r.models.length) && <Missing text={t("scan.noVision")}><FindServersButton onAdded={() => onLoadReaders(true)} /><GoTo view="connections" section="providers" account="ollama">{t("fix.openConnections")}</GoTo></Missing>}
      {view.needsConsent && <p className="hint t3-status t3-status--warn">{t("scan.wouldGo", { host: view.host ?? "" })}</p>}
      {ask && (
        <div className="scan-consent" role="alertdialog" aria-label={t("scan.leave")}>
          <p className="t3-title">{t("scan.leave")}</p>
          <p className="t3-muted">{t.rich("scan.consent", { what: view.source === "knowledge-base" || view.kbId ? t("scan.kbWord") : t("scan.docWord"), host: <span className="t3-data">{ask.host}</span> })}</p>
          <div className="scan-actions">
            <button className="t3-btn t3-btn--sm" onClick={() => void onSave(ask.settings, true).then(() => setAsk(undefined))}>{t("scan.sendTo", { host: ask.host })}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setAsk(undefined)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="scan-threshold">{t("scan.threshold")}</label>
        <input id="scan-threshold" className="t3-input scan-num" type="number" min={0} max={100} step={5} value={Math.round(s.threshold * 100)} onChange={(e) => void onSave({ threshold: Math.min(1, Math.max(0, Number(e.target.value) / 100)) })} />
        <span className="t3-muted hint">{t("scan.thresholdHint")}</span>
        <button type="button" role="switch" className="t3-switch" aria-checked={s.draftsSearchable} aria-label={t("scan.searchDrafts")} onClick={() => void onSave({ draftsSearchable: !s.draftsSearchable })} />
        <span className="t3-muted hint">{t("scan.draftsToo")}</span>
      </div>
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="scan-max-pages">{t("scan.limit")}</label>
        <input id="scan-max-pages" className="t3-input scan-num" type="number" min={1} max={200} value={s.maxPages} onChange={(e) => void onSave({ maxPages: Math.max(1, Number(e.target.value)) })} />
        <span className="t3-muted hint">{t("scan.pagesUnit")}</span>
        <input aria-label={t("scan.perCheck")} className="t3-input scan-num" type="number" min={1} max={500} value={s.maxTables} onChange={(e) => void onSave({ maxTables: Math.max(1, Number(e.target.value)) })} />
        <span className="t3-muted hint">{t("scan.tablesUnit")}</span>
      </div>
    </section>
  );
}

/** The cost guard shown before a check starts. */
export function PlanCard({ plan, onStart, onCancel }: { plan: ScanVerifyPlan; onStart: () => void; onCancel: () => void }) {
  const t = useT();
  return (
    <div className="scan-plan" role="group" aria-label={t("scan.checkAi")}>
      <p>
        {t.rich("scan.plan", { tables: <span className="t3-data">{t("kb.tables", { count: plan.tables })}</span>, pages: <span className="t3-data">{t("composer.pages", { count: plan.pages })}</span>, tokens: <span className="t3-data">{formatNumber(plan.estTokens)}</span> })}
        {plan.skipped ? `. ${t("scan.skipped", { n: plan.skipped })}` : "."}
      </p>
      <p className="t3-muted hint">{plan.reader?.model}, {plan.where === "cloud" ? t("scan.cloudGo", { host: plan.host ?? "" }) : t("scan.stays", { where: t(WHERE[plan.where ?? "this-pc"]!) })}. {t("scan.background")}</p>
      {plan.blocked ? (
        <p className="hint t3-status t3-status--warn">{plan.blocked}</p>
      ) : (
        <div className="scan-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!plan.tables} onClick={onStart}>{t("scan.startCheck")}</button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
        </div>
      )}
    </div>
  );
}

/** The panel: in Drawings (with the open document) and in Knowledge (it loads the PDF itself). */
export function ScanTablesPanel({ projectId, path, kbId, doc, onOpen, onClose, onChanged }: {
  projectId: string;
  path: string;
  kbId?: string;
  doc?: PDFDocumentProxy;
  onOpen?: (t: ScanTable, n: number) => void;
  onClose?: () => void;
  onChanged?: () => void;
}) {
  const t = useT();
  const core = useCore();
  const [file, setFile] = useState<ScanTablesFile>();
  const [view, setView] = useState<TableSettingsView>();
  const [readers, setReaders] = useState<Reader[]>();
  const [plan, setPlan] = useState<ScanVerifyPlan>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [pdf, setPdf] = useState<PDFDocumentProxy | undefined>(doc);
  const [bulk, setBulk] = useState<AcceptAllResult>();
  const [exportNote, setExportNote] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const shown = useRef<string | undefined>(undefined);
  const open = useRef(path);
  open.current = path;

  const fail = (e: unknown) => setError(message(e));
  useEffect(() => {
    setBulk(undefined);
    setExportNote(undefined);
    shown.current = undefined;
  }, [projectId, path]);
  const refresh = useCallback(() => {
    core.call("tables.scan.list", { projectId, path }).then(setFile, fail);
    core.call("tables.scan.settings", { projectId, path }).then(setView, fail);
  }, [core, projectId, path]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (doc) return setPdf(doc);
    let live = true;
    loadDrawing(core.drawingUrl(projectId, path), core.authHeaders()).then((d) => live && setPdf(d), () => {});
    return () => {
      live = false;
    };
  }, [core, doc, projectId, path]);

  const loadReaders = (again?: boolean) => {
    if (again || !readers) core.call("tables.scan.readers", {}).then(setReaders, fail);
  };
  const saveSettings = async (s: Partial<TableReadSettings>, consent?: boolean) => {
    setError(undefined);
    try {
      setView(await core.call("tables.scan.setSettings", { projectId, scope: kbId && view?.source !== "document" ? { kbId } : { path }, settings: s, ...(consent ? { consent: true } : {}) }));
      setPlan(undefined);
    } catch (e) {
      fail(e);
    }
  };
  const review = async (tb: ScanTable, action: "accept" | "reject" | "draft" | "edit", cell?: { r: number; c: number; text: string }) => {
    setBusy(tb.id);
    setError(undefined);
    try {
      setFile(await core.call("tables.scan.review", { projectId, path, id: tb.id, action, ...(cell ? { cell } : {}) }));
      setNote(action === "accept" ? t("scan.nAccepted") : action === "reject" ? t("scan.nRejected") : action === "edit" ? t("scan.nCell") : t("scan.nDraft"));
      onChanged?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(undefined);
    }
  };
  const exportCsv = async (tb: ScanTable) => {
    try {
      const r = await core.call("tables.scan.export", { projectId, path, id: tb.id, format: "csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([r.text], { type: r.mediaType }));
      a.download = r.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      fail(e);
    }
  };
  const runAcceptAll = async (ids: string[]) => {
    setBusy("all");
    setError(undefined);
    setNote(undefined);
    setBulk(undefined);
    setExportNote(undefined);
    try {
      const r = await acceptAll(core, { projectId, path }, ids);
      // Another document was opened meanwhile: its list stays.
      if (open.current !== path) return;
      if (r.file) setFile(r.file);
      setBulk(r);
      if (r.accepted) onChanged?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(undefined);
    }
  };
  /** Scrolls to the next draft after the one shown last: those that need a look first, else any left. */
  const showNext = () => {
    const { ready, look } = splitDrafts(file?.tables ?? []);
    const list = look.length ? look : ready;
    const order = (file?.tables ?? []).map((x) => x.id);
    const next = list.find((x) => order.indexOf(x.id) > order.indexOf(shown.current ?? "")) ?? list[0];
    if (!next) return;
    shown.current = next.id;
    const el = section.current?.querySelector<HTMLElement>(`[data-table="${next.id}"]`);
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
    el?.querySelector<HTMLButtonElement>(".scan-actions button")?.focus({ preventScroll: true });
  };
  const exportAccepted = async () => {
    setError(undefined);
    setExportNote(undefined);
    try {
      const r = await core.call("tables.scan.exportAccepted", { projectId, path });
      saveArtifactFile(base64File(r));
      setExportNote(`${t("scan.exported", { count: r.tables })}${r.leftOut ? ` ${t("scan.leftOut", { n: r.leftOut })}` : ""}`);
    } catch (e) {
      // A Core older than this page does not know the method.
      if (/unknown method/i.test(message(e))) setError(t("scan.exportNeedsUpdate"));
      else fail(e);
    }
  };
  const showPlan = async () => {
    setError(undefined);
    try {
      setPlan(await core.call("tables.scan.plan", { projectId, path }));
    } catch (e) {
      fail(e);
    }
  };
  const runCheck = async () => {
    setBusy("verify");
    setPlan(undefined);
    setError(undefined);
    try {
      const r = await core.call("tables.scan.verify", { projectId, path });
      setFile(r.file);
      setNote(`${t("scan.checked", { tables: t("kb.tables", { count: r.verified }), cells: t("scan.cells", { count: r.changedCells }) })}${r.invalid ? ` ${t("scan.invalid", { count: r.invalid })}` : ""}${r.failed ? ` ${t("scan.failed", { n: r.failed, note: r.notes[0] ?? "" })}` : ""}`);
      onChanged?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(undefined);
    }
  };
  const detect = async () => {
    setBusy("detect");
    try {
      setFile(await core.call("tables.scan.detect", { projectId, path }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(undefined);
    }
  };

  const drafts = file?.tables.filter((x) => x.status === "draft" && x.method === "ocr").length ?? 0;
  return (
    <section ref={section} className="scan-panel" aria-label={t("scan.of", { name: fileName(path) })}>
      <div className="kb-hit-head">
        <h2 className="t3-title section kb-chunks-title">{t("scan.of", { name: fileName(path) })}</h2>
        <span className="grow" />
        {onClose && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.close")}</button>}
      </div>
      <p className="t3-muted hint">
        {t("scan.lead")}
      </p>
      {file && (
        <p className="t3-faint hint">
          {t("scan.fileLine", { tables: t("kb.tables", { count: file.tables.length }), pages: t("scan.ocrPages", { count: file.pages.length }) })}{file.unread.length ? ` ${t("scan.unread", { pages: t("kb.scannedPages", { count: file.unread.length }) })}` : ""}
          {file.pages.length > 0 && !file.tables.length && (
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy === "detect"} onClick={() => void detect()}>{t("scan.findOcr")}</button>
          )}
        </p>
      )}
      {view && <ReaderSettings view={view} {...(readers ? { readers } : {})} onSave={saveSettings} onLoadReaders={loadReaders} />}
      <div className="scan-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!drafts || busy === "verify" || !view?.settings.reader} onClick={() => void showPlan()}>
          {busy === "verify" ? t("upd.checking") : t("scan.checkDrafts", { drafts: t("scan.drafts", { count: drafts }) })}
        </button>
      </div>
      {plan && <PlanCard plan={plan} onStart={() => void runCheck()} onCancel={() => setPlan(undefined)} />}
      {note && <p className="hint t3-status t3-status--ok" role="status">{note}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      {file && (
        <BulkActions
          tables={file.tables}
          {...(bulk ? { result: bulk } : {})}
          busy={busy !== undefined}
          {...(exportNote ? { exportNote } : {})}
          onAcceptAll={(ids) => void runAcceptAll(ids)}
          onNext={showNext}
          onExport={() => void exportAccepted()}
        />
      )}
      {file?.tables.map((tb, i) => (
        <ScanTableCard
          key={tb.id}
          n={i + 1}
          t={tb}
          {...(pdf ? { doc: pdf } : {})}
          busy={busy === tb.id || busy === "all"}
          onEdit={(c, text) => void review(tb, "edit", { r: c.r, c: c.c, text })}
          onReview={(a) => void review(tb, a)}
          onExport={() => void exportCsv(tb)}
          {...(onOpen ? { onOpen: () => onOpen(tb, i + 1) } : {})}
        />
      ))}
    </section>
  );
}
