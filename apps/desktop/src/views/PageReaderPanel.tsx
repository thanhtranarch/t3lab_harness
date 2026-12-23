import { formatCost, type DrawingSet, type ModelInfo, type PageReaderView, type PageReadSettings, type VisionMode, type VisionPlan, type VisionReadResult } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { formatNumber, getLang, LOCALE, type MessageKey, useT } from "../i18n";
import { Info } from "./Sections";
import { FindServersButton, GoTo, Missing } from "./Fixes";

/**
 * "Read with AI" (docs/architecture.md 2.7 step 3, 8.1): the project's page reader model (a vision
 * model from the live lists), the consent for a cloud reader, the cost guard shown before a run,
 * and the run itself. Whole pages give text in reading order (handwriting marked); title block
 * reads fill sheet number, title, revision and the register fields.
 */

type Reader = { accountId: string; label: string; where?: "this-pc" | "lan" | "cloud"; host?: string; models: ModelInfo[]; error?: string };

const WHERE: Record<string, MessageKey> = { "this-pc": "labels.whereThisPc", lan: "labels.whereLan", cloud: "labels.whereCloud" };

/** The page reader model, on/off and the page limit, with the consent step for a cloud model. */
export function PageReaderSettings({ view, readers, onSave, onLoadReaders }: {
  view: PageReaderView;
  readers?: Reader[];
  onSave: (s: Partial<PageReadSettings>, consent?: boolean) => Promise<void>;
  /** `again`: read the list anew (a server was just added). */
  onLoadReaders: (again?: boolean) => void;
}) {
  const t = useT();
  const s = view.settings;
  const [ask, setAsk] = useState<{ settings: Partial<PageReadSettings>; host: string }>();
  const pickValue = s.reader ? `${s.reader.accountId}\n${s.reader.model}` : "";
  const save = (next: Partial<PageReadSettings>) => {
    const reader = next.reader !== undefined ? next.reader : s.reader;
    const enabled = next.enabled !== undefined ? next.enabled : s.enabled;
    const r = reader ? readers?.find((x) => x.accountId === reader.accountId) : undefined;
    const where = r?.where ?? (reader?.accountId === s.reader?.accountId ? view.where : undefined);
    const host = r?.host ?? view.host ?? r?.label ?? "";
    const known = s.consent?.host === host && reader?.accountId === s.reader?.accountId;
    if (enabled && reader && where === "cloud" && !known) return setAsk({ settings: next, host });
    void onSave(next);
  };
  return (
    <section className="scan-reader" aria-label={t("vis.reader")}>
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="page-reader-model">{t("vis.reader")}</label>
        <select
          id="page-reader-model"
          className="t3-select"
          value={pickValue}
          onFocus={() => onLoadReaders()}
          onChange={(e) => {
            const [accountId, model] = e.target.value.split("\n");
            save({ reader: accountId && model ? { accountId, model } : null });
          }}
        >
          <option value="">{t("common.none")}</option>
          {s.reader && !readers?.some((r) => r.accountId === s.reader!.accountId && r.models.some((m) => m.id === s.reader!.model)) && <option value={pickValue}>{s.reader.model}</option>}
          {readers?.map((r) => (
            <optgroup key={r.accountId} label={`${r.label} (${r.where === "cloud" ? `${t("common.cloud")}: ${r.host ?? ""}` : t(WHERE[r.where ?? "this-pc"]!)})`}>
              {r.models.map((m) => <option key={m.id} value={`${r.accountId}\n${m.id}`}>{m.displayName}</option>)}
            </optgroup>
          ))}
        </select>
        <button type="button" role="switch" className="t3-switch" aria-checked={s.enabled} aria-label={t("vis.turnOn")} disabled={!s.reader} onClick={() => save({ enabled: !s.enabled })} />
        <span className="t3-muted hint">{s.enabled ? t("common.on") : t("common.off")}{s.reader && view.where ? `, ${view.where === "cloud" ? `${t("scan.cloudLower")} (${view.host})` : t(WHERE[view.where]!)}` : ""}</span>
      </div>
      {view.localVision && (s.reader?.accountId !== view.localVision.accountId || s.reader?.model !== view.localVision.model) && (
        <p className="hint">
          {t("vis.localHint")} <button type="button" className="t3-btn t3-btn--sm" onClick={() => void onSave({ reader: view.localVision!, enabled: true })}>{t("vis.useLocal", { model: view.localVision.model })}</button>
        </p>
      )}
      {readers && !readers.some((r) => r.models.length) && <Missing text={t("scan.noVision")}><FindServersButton onAdded={() => onLoadReaders(true)} /><GoTo view="connections" section="providers" account="ollama">{t("fix.openConnections")}</GoTo></Missing>}
      {view.needsConsent && <p className="hint t3-status t3-status--warn">{t("scan.wouldGo", { host: view.host ?? "" })}</p>}
      {ask && (
        <div className="scan-consent" role="alertdialog" aria-label={t("scan.leave")}>
          <p className="t3-title">{t("scan.leave")}</p>
          <p className="t3-muted">{t.rich("vis.consent", { host: <span className="t3-data">{ask.host}</span> })}</p>
          <div className="scan-actions">
            <button className="t3-btn t3-btn--sm" onClick={() => void onSave(ask.settings, true).then(() => setAsk(undefined))}>{t("scan.sendTo", { host: ask.host })}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setAsk(undefined)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      <div className="scan-reader-row">
        <label className="t3-label" htmlFor="page-reader-max">{t("vis.limit")}</label>
        <input id="page-reader-max" className="t3-input scan-num" type="number" min={1} max={200} value={s.maxPages} onChange={(e) => void onSave({ maxPages: Math.max(1, Number(e.target.value)) })} />
        <span className="t3-muted hint">{t("scan.pagesUnit")}</span>
      </div>
      <label className="scan-reader-row">
        <input type="checkbox" checked={s.tiles} onChange={(e) => void onSave({ tiles: e.target.checked })} />
        <span>{t("vis.tiles")}<Info text={t("vis.tilesHint")} /></span>
      </label>
    </section>
  );
}

/** The cost guard shown before a read starts. */
export function VisionPlanCard({ plan, onStart, onCancel }: { plan: VisionPlan; onStart: () => void; onCancel: () => void }) {
  const t = useT();
  const pages = plan.pages.length;
  return (
    <div className="scan-plan" role="group" aria-label={t("vis.readAi")}>
      {pages > 0 && (
        <p>
          {t.rich("vis.plan", { pages: <span className="t3-data">{t("composer.pages", { count: pages })}</span>, tokens: <span className="t3-data">{formatNumber(plan.estTokens)}</span> })}
          {plan.estCost ? ` (${t("vis.cost", { cost: formatCost(plan.estCost.value, plan.estCost.currency, LOCALE[getLang()]) })})` : ""}.
          {plan.skipped ? ` ${t("vis.skipped", { n: plan.skipped })}` : ""}
          {plan.images ? ` ${t("vis.parts", { n: plan.images })}` : ""}
        </p>
      )}
      {!pages && !plan.cached.length && <p>{t("vis.nothing")}</p>}
      {plan.cached.length > 0 && <p className="t3-muted hint">{t("vis.cached", { pages: t("composer.pages", { count: plan.cached.length }) })}</p>}
      {plan.reader && pages > 0 && (
        <p className="t3-muted hint">
          {plan.reader.model}, {plan.where === "cloud" ? t("scan.cloudGo", { host: plan.host ?? "" }) : t("scan.stays", { where: t(WHERE[plan.where ?? "this-pc"]!) })}. {t("vis.size", { px: plan.maxSide })} {t("scan.background")}
        </p>
      )}
      {plan.blocked ? (
        <p className="hint t3-status t3-status--warn">{plan.blocked}</p>
      ) : (
        <div className="scan-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!pages && !plan.cached.length} onClick={onStart}>{t("vis.start")}</button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
        </div>
      )}
    </div>
  );
}

/** What a finished run did, in one line. */
export function visionResultNote(r: VisionReadResult, t: ReturnType<typeof useT>): string {
  return [
    t("vis.done", { pages: t("composer.pages", { count: r.read }) }),
    r.cached ? t("vis.fromCache", { pages: t("composer.pages", { count: r.cached }) }) : "",
    r.invalid ? t("vis.invalid", { count: r.invalid }) : "",
    r.failed ? t("scan.failed", { n: r.failed, note: r.notes.find((n) => !/not valid/.test(n)) ?? r.notes[0] ?? "" }) : "",
    r.stopped ?? "",
  ].filter(Boolean).join(" ");
}

/** The dock in Drawings: settings, plan and run for one set (one page, all scans, or title blocks). */
export function PageReaderPanel({ projectId, path, mode, pages, onDone, onClose }: {
  projectId: string;
  path: string;
  mode: VisionMode;
  /** Pages to read; none: all scans without text (page) or sheets without number or title (title block). */
  pages?: number[];
  onDone: (set: DrawingSet) => void;
  onClose: () => void;
}) {
  const t = useT();
  const core = useCore();
  const [view, setView] = useState<PageReaderView>();
  const [readers, setReaders] = useState<Reader[]>();
  const [plan, setPlan] = useState<VisionPlan>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const pageKey = pages?.join(",") ?? "";

  const fail = (e: unknown) => setError(e instanceof Error ? e.message.replace(/^[a-z_]+: /, "") : String(e));
  const loadPlan = useCallback(() => {
    setPlan(undefined);
    core.call("drawings.vision.plan", { projectId, path, mode, ...(pageKey ? { pages: pageKey.split(",").map(Number) } : {}) }).then(setPlan, fail);
  }, [core, projectId, path, mode, pageKey]);
  useEffect(() => {
    setNote(undefined);
    setError(undefined);
    core.call("drawings.vision.settings", { projectId }).then(setView, fail);
    loadPlan();
  }, [core, projectId, loadPlan]);

  const save = async (s: Partial<PageReadSettings>, consent?: boolean) => {
    setError(undefined);
    try {
      setView(await core.call("drawings.vision.setSettings", { projectId, settings: s, ...(consent ? { consent: true } : {}) }));
      loadPlan();
    } catch (e) {
      fail(e);
    }
  };
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await core.call("drawings.vision.read", { projectId, path, mode, ...(pageKey ? { pages: pageKey.split(",").map(Number) } : {}) });
      onDone(r.set);
      setNote(visionResultNote(r, t));
      loadPlan();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const title = mode === "title-block" ? t("vis.titleBlock") : pages?.length === 1 ? t("vis.titlePage", { page: pages[0]! }) : t("vis.titleScans");
  return (
    <section className="scan-panel" aria-label={title}>
      <div className="kb-hit-head">
        <h2 className="t3-title section kb-chunks-title">{title}</h2>
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.close")}</button>
      </div>
      <p className="t3-muted hint">{mode === "title-block" ? t("vis.leadBlock") : t("vis.lead")}</p>
      {view && <PageReaderSettings view={view} {...(readers ? { readers } : {})} onSave={save} onLoadReaders={(again) => (again || !readers) && core.call("tables.scan.readers", {}).then(setReaders, fail)} />}
      {busy && <p className="t3-muted hint" role="status">{t("vis.reading")}</p>}
      {plan && !busy && <VisionPlanCard plan={plan} onStart={() => void run()} onCancel={onClose} />}
      {note && <p className="hint t3-status t3-status--ok" role="status">{note}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </section>
  );
}
