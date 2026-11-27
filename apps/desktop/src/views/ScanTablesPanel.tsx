import {
  LOW_CELL_CONFIDENCE,
  type ModelInfo,
  type ScanCell,
  type ScanTable,
  type ScanTablesFile,
  type ScanVerifyPlan,
  type SheetBox,
  type TableReadSettings,
  type TableSettingsView,
} from "@t3lab/protocol";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCore } from "../core/useCore";
import { loadDrawing } from "../drawings/pdf";
import { PAPER } from "../drawings/render";

/**
 * Tables on scanned pages (docs/architecture.md 8.1 "Scanned tables"): the OCR grid drafts with
 * the page crop beside each one, the table reader model (stage 2) with its cost guard and the
 * cloud consent, and review: edit a cell, accept or reject a table, export CSV.
 */

type Reader = { accountId: string; label: string; where?: "this-pc" | "lan" | "cloud"; host?: string; models: ModelInfo[]; error?: string };

const WHERE: Record<string, string> = { "this-pc": "This PC", lan: "Office network", cloud: "Cloud" };
const METHOD: Record<ScanTable["method"], string> = { ocr: "OCR", "ocr+ai": "OCR + AI" };
const STATUS: Record<ScanTable["status"], string> = { draft: "Draft", accepted: "Accepted", rejected: "Rejected" };
const pct = (v: number) => `${Math.round(v * 100)}%`;
const fileName = (p: string) => p.split("/").pop() ?? p;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Why a cell is marked: low confidence (warn), corrected by the model, edited by the user. */
export function cellState(c: ScanCell): "user" | "ai" | "low" | "ok" {
  if (c.changed === "user") return "user";
  if (c.changed === "ai") return "ai";
  return c.conf < LOW_CELL_CONFIDENCE ? "low" : "ok";
}

export function cellTitle(c: ScanCell): string {
  const parts = [`Confidence ${pct(c.conf)}`];
  if (c.changed === "ai") parts.push(`AI-corrected${c.reason ? `: ${c.reason}` : ""}. OCR read "${c.alt ?? ""}"`);
  if (c.changed === "user") parts.push(`Edited. OCR read "${c.alt ?? ""}"`);
  if (c.agreed) parts.push("The model read the same text");
  if (c.rotated) parts.push("Vertical text");
  return parts.join(". ");
}

/** The cell grid with spans; header rows as th. Click a cell to edit it when `onEdit` is given. */
export function ScanTableGrid({ t, onEdit }: { t: ScanTable; onEdit?: (c: ScanCell, text: string) => void }) {
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState("");
  const rows = useMemo(() => {
    const out: ScanCell[][] = Array.from({ length: t.rows }, () => []);
    for (const c of [...t.cells].sort((a, b) => a.r - b.r || a.c - b.c)) out[c.r]?.push(c);
    return out;
  }, [t]);
  const key = (c: ScanCell) => `${c.r},${c.c}`;
  return (
    <table className="t3-table scan-grid" aria-label={`Table ${t.index} on page ${t.page}`}>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c) => {
              const Tag = c.r < t.headerRows ? "th" : "td";
              const state = cellState(c);
              const isEditing = editing === key(c);
              return (
                <Tag key={key(c)} rowSpan={c.rs > 1 ? c.rs : undefined} colSpan={c.cs > 1 ? c.cs : undefined} className={`scan-cell scan-cell--${state}`} title={cellTitle(c)} data-cell={key(c)}>
                  {isEditing ? (
                    <input
                      className="t3-input scan-cell-input"
                      aria-label={`Text of row ${c.r + 1}, column ${c.c + 1}`}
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
                  {state === "user" && <span className="t3-tag scan-mark">Edited</span>}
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
  return <div className="scan-crop">{url ? <img src={url} alt={`Page ${page}, table area`} /> : <span className="t3-faint hint">Rendering the page…</span>}</div>;
}

/** One table: crop and grid side by side, its method and confidence, and the review actions. */
export function ScanTableCard({ n, t, doc, busy, onEdit, onReview, onExport, onOpen }: {
  n: number;
  t: ScanTable;
  doc?: PDFDocumentProxy;
  busy?: boolean;
  onEdit?: (c: ScanCell, text: string) => void;
  onReview?: (action: "accept" | "reject" | "draft") => void;
  onExport?: () => void;
  onOpen?: () => void;
}) {
  const low = t.cells.filter((c) => cellState(c) === "low").length;
  const ai = t.cells.filter((c) => c.changed === "ai").length;
  return (
    <figure className="scan-table" data-table={t.id}>
      <figcaption className="kb-hit-head">
        <span className="t3-label">Table {n}</span>
        <span className="t3-faint t3-data">page {t.page}, {t.rows} x {t.cols}</span>
        <span className="t3-tag">{METHOD[t.method]}</span>
        <span className={`t3-status ${t.status === "accepted" ? "t3-status--ok" : t.status === "rejected" ? "t3-status--ring" : t.confidence < LOW_CELL_CONFIDENCE ? "t3-status--warn" : ""}`}>{STATUS[t.status]}, confidence {pct(t.confidence)}</span>
        <span className="grow" />
        {onOpen && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onOpen}>
            <i className="codicon codicon-go-to-file" aria-hidden="true" /> Open page {t.page}
          </button>
        )}
      </figcaption>
      <p className="t3-muted hint">
        {t.detection === "borderless" ? "No ruling lines: columns from the gaps between words. " : ""}
        {t.rotated ? "Scanned sideways, read turned. " : ""}
        {low ? `${plural(low, "cell")} to check (marked). ` : ""}
        {ai ? `${plural(ai, "cell")} corrected by AI. ` : ""}
        {t.verify && !t.verify.ok ? `${t.verify.note} ` : ""}
        {t.verify?.ok && t.verify.note ? `${t.verify.note} ` : ""}
      </p>
      <div className="scan-pair">
        <PageCrop doc={doc} page={t.page} box={t.box} />
        <div className="scan-grid-scroll">
          <ScanTableGrid t={t} {...(onEdit && t.status !== "rejected" ? { onEdit } : {})} />
        </div>
      </div>
      <div className="scan-actions">
        {t.status !== "accepted" && onReview && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onReview("accept")}>Accept table</button>}
        {t.status !== "rejected" && onReview && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onReview("reject")}>Reject table</button>}
        {t.status !== "draft" && onReview && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => onReview("draft")}>Back to draft</button>}
        <span className="grow" />
        {onExport && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onExport}>Export CSV</button>}
      </div>
    </figure>
  );
}

/** The table reader model and its limits, with the consent step for a cloud model. */
export function ReaderSettings({ view, readers, onSave, onLoadReaders }: {
  view: TableSettingsView;
  readers?: Reader[];
  onSave: (s: Partial<TableReadSettings>, consent?: boolean) => Promise<void>;
  onLoadReaders: () => void;
}) {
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
    <section className="scan-reader" aria-label="Table reader model">
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="scan-reader-model">Table reader model</label>
        <select
          id="scan-reader-model"
          className="t3-select"
          value={pickValue}
          onFocus={onLoadReaders}
          onChange={(e) => {
            const [accountId, model] = e.target.value.split("\n");
            save({ reader: accountId && model ? { accountId, model } : null });
          }}
        >
          <option value="">None (OCR only)</option>
          {s.reader && !readers?.some((r) => r.models.some((m) => r.accountId === s.reader!.accountId && m.id === s.reader!.model)) && <option value={pickValue}>{s.reader.model}</option>}
          {readers?.map((r) => (
            <optgroup key={r.accountId} label={`${r.label} (${r.where === "cloud" ? `Cloud: ${r.host ?? ""}` : WHERE[r.where ?? "this-pc"]})`}>
              {r.models.map((m) => <option key={m.id} value={`${r.accountId}\n${m.id}`}>{m.displayName}</option>)}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          role="switch"
          className="t3-switch"
          aria-checked={s.enabled}
          aria-label="Check tables with the model"
          disabled={!s.reader}
          onClick={() => save({ enabled: !s.enabled })}
        />
        <span className="t3-muted hint">{s.enabled ? "On" : "Off"}{s.reader && view.where ? `, ${view.where === "cloud" ? `cloud (${view.host})` : WHERE[view.where]}` : ""}</span>
      </div>
      {readers && !readers.some((r) => r.models.length) && <p className="t3-faint hint">No model with image input is listed. Start a vision model in Ollama or LM Studio, or connect a cloud account in Connections.</p>}
      {view.needsConsent && <p className="hint t3-status t3-status--warn">Page images would go to {view.host}. Turn the reader on again to confirm.</p>}
      {ask && (
        <div className="scan-consent" role="alertdialog" aria-label="Page images leave this PC">
          <p className="t3-title">Page images leave this PC</p>
          <p className="t3-muted">The table areas of this {view.source === "knowledge-base" || view.kbId ? "knowledge base" : "document"} are sent as images to <span className="t3-data">{ask.host}</span>, with the OCR text. Nothing is sent until you start a check.</p>
          <div className="scan-actions">
            <button className="t3-btn t3-btn--sm" onClick={() => void onSave(ask.settings, true).then(() => setAsk(undefined))}>Send page images to {ask.host}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setAsk(undefined)}>Cancel</button>
          </div>
        </div>
      )}
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="scan-threshold">Knowledge threshold</label>
        <input id="scan-threshold" className="t3-input scan-num" type="number" min={0} max={100} step={5} value={Math.round(s.threshold * 100)} onChange={(e) => void onSave({ threshold: Math.min(1, Math.max(0, Number(e.target.value) / 100)) })} />
        <span className="t3-muted hint">% confidence; accepted tables always count</span>
        <button type="button" role="switch" className="t3-switch" aria-checked={s.draftsSearchable} aria-label="Search drafts below the threshold" onClick={() => void onSave({ draftsSearchable: !s.draftsSearchable })} />
        <span className="t3-muted hint">Search drafts too (tagged draft)</span>
      </div>
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="scan-max-pages">Limit per check</label>
        <input id="scan-max-pages" className="t3-input scan-num" type="number" min={1} max={200} value={s.maxPages} onChange={(e) => void onSave({ maxPages: Math.max(1, Number(e.target.value)) })} />
        <span className="t3-muted hint">pages</span>
        <input aria-label="Tables per check" className="t3-input scan-num" type="number" min={1} max={500} value={s.maxTables} onChange={(e) => void onSave({ maxTables: Math.max(1, Number(e.target.value)) })} />
        <span className="t3-muted hint">tables</span>
      </div>
    </section>
  );
}

/** The cost guard shown before a check starts. */
export function PlanCard({ plan, onStart, onCancel }: { plan: ScanVerifyPlan; onStart: () => void; onCancel: () => void }) {
  return (
    <div className="scan-plan" role="group" aria-label="Check with AI">
      <p>
        <span className="t3-data">{plural(plan.tables, "table")}</span> on <span className="t3-data">{plural(plan.pages, "page")}</span>; estimated tokens <span className="t3-data">{plan.estTokens.toLocaleString("en-US")}</span>
        {plan.skipped ? `. ${plan.skipped} more wait for the next check (limits).` : "."}
      </p>
      <p className="t3-muted hint">{plan.reader?.model}, {plan.where === "cloud" ? `cloud: page images go to ${plan.host}` : `${WHERE[plan.where ?? "this-pc"]}: nothing leaves the office`}. Runs in the background after chats.</p>
      {plan.blocked ? (
        <p className="hint t3-status t3-status--warn">{plan.blocked}</p>
      ) : (
        <div className="scan-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!plan.tables} onClick={onStart}>Start check</button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>Cancel</button>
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
  const core = useCore();
  const [file, setFile] = useState<ScanTablesFile>();
  const [view, setView] = useState<TableSettingsView>();
  const [readers, setReaders] = useState<Reader[]>();
  const [plan, setPlan] = useState<ScanVerifyPlan>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [pdf, setPdf] = useState<PDFDocumentProxy | undefined>(doc);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message.replace(/^[a-z_]+: /, "") : String(e));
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

  const loadReaders = () => {
    if (!readers) core.call("tables.scan.readers", {}).then(setReaders, fail);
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
  const review = async (t: ScanTable, action: "accept" | "reject" | "draft" | "edit", cell?: { r: number; c: number; text: string }) => {
    setBusy(t.id);
    setError(undefined);
    try {
      setFile(await core.call("tables.scan.review", { projectId, path, id: t.id, action, ...(cell ? { cell } : {}) }));
      setNote(action === "accept" ? "Accepted. The knowledge base reads the document again." : action === "reject" ? "Rejected. It is left out of the knowledge base." : action === "edit" ? "Cell saved." : "Back to draft.");
      onChanged?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(undefined);
    }
  };
  const exportCsv = async (t: ScanTable) => {
    try {
      const r = await core.call("tables.scan.export", { projectId, path, id: t.id, format: "csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([r.text], { type: r.mediaType }));
      a.download = r.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      fail(e);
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
      setNote(`Checked ${plural(r.verified, "table")}; ${plural(r.changedCells, "cell")} corrected.${r.invalid ? ` ${r.invalid} answer${r.invalid === 1 ? " was" : "s were"} not valid JSON: the OCR draft was kept.` : ""}${r.failed ? ` ${r.failed} failed: ${r.notes[0] ?? ""}` : ""}`);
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

  const drafts = file?.tables.filter((t) => t.status === "draft" && t.method === "ocr").length ?? 0;
  return (
    <section className="scan-panel" aria-label={`Scanned tables of ${fileName(path)}`}>
      <div className="kb-hit-head">
        <h2 className="t3-title section kb-chunks-title">Scanned tables of {fileName(path)}</h2>
        <span className="grow" />
        {onClose && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>Close</button>}
      </div>
      <p className="t3-muted hint">
        Found by the OCR engine on this PC from ruling lines and the gaps between words. A table reader model can check each one against the page image. Accepted tables, and drafts above the threshold, are searchable knowledge.
      </p>
      {file && (
        <p className="t3-faint hint">
          {plural(file.tables.length, "table")} on {plural(file.pages.length, "OCR'd page")}.{file.unread.length ? ` ${plural(file.unread.length, "scanned page")} not read with OCR yet: read them in Drawings.` : ""}
          {file.pages.length > 0 && !file.tables.length && (
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy === "detect"} onClick={() => void detect()}>Find tables on OCR'd pages</button>
          )}
        </p>
      )}
      {view && <ReaderSettings view={view} {...(readers ? { readers } : {})} onSave={saveSettings} onLoadReaders={loadReaders} />}
      <div className="scan-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!drafts || busy === "verify" || !view?.settings.reader} onClick={() => void showPlan()}>
          {busy === "verify" ? "Checking…" : `Check ${plural(drafts, "draft")} with AI`}
        </button>
      </div>
      {plan && <PlanCard plan={plan} onStart={() => void runCheck()} onCancel={() => setPlan(undefined)} />}
      {note && <p className="hint t3-status t3-status--ok" role="status">{note}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      {file?.tables.map((t, i) => (
        <ScanTableCard
          key={t.id}
          n={i + 1}
          t={t}
          {...(pdf ? { doc: pdf } : {})}
          busy={busy === t.id}
          onEdit={(c, text) => void review(t, "edit", { r: c.r, c: c.c, text })}
          onReview={(a) => void review(t, a)}
          onExport={() => void exportCsv(t)}
          {...(onOpen ? { onOpen: () => onOpen(t, i + 1) } : {})}
        />
      ))}
    </section>
  );
}
