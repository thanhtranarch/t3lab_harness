import { useEffect, useState } from "react";
import type { ContextBlock, ContextSettings, ContextSnapshot, ModelLimitOverride } from "@t3lab/protocol";
import { fmtTokens } from "../core/context";
import type { CoreClient } from "../core/client";
import { useT, t, type MessageKey } from "../i18n";

const SOURCE: Record<NonNullable<ContextSnapshot["windowSource"]>, MessageKey | ""> = {
  model: "",
  override: "ctx.srcOverride",
  assumed: "ctx.srcAssumed",
};

/** The notes above the table: tool definitions in a small window, a window the provider did not report. */
export function ContextWarnings({ snap }: { snap: ContextSnapshot }) {
  if (!snap.warnings?.length) return null;
  return (
    <div className="ctx-warnings">
      {snap.warnings.map((w) => (
        <p key={w.code} className="ctx-warning hint" role="note">
          <i className={`codicon codicon-${w.code === "tools_small_window" ? "tools" : "info"}`} aria-hidden="true" /> {w.text}
        </p>
      ))}
    </div>
  );
}

/** What the next message may attach, derived from the window (limits.ts). */
export function ContextLimits({ snap }: { snap: ContextSnapshot }) {
  const t = useT();
  const l = snap.limits;
  if (!l) return null;
  return (
    <>
      <dt className="t3-label">{t("ctx.oneAtt")}</dt>
      <dd className="t3-data">{t("ctx.upTo", { n: fmtTokens(l.perFileTokens) })}</dd>
      <dt className="t3-label">{t("ctx.allAtt")}</dt>
      <dd className="t3-data">{t("ctx.upTo", { n: fmtTokens(l.totalTokens) })}, {t("run.files", { count: l.maxAttachments })}</dd>
      <dt className="t3-label">PDF</dt>
      <dd>{l.nativePdf ? t("ctx.pdfNative") : t("ctx.pdfText")}</dd>
      {l.maxImages !== undefined && (
        <>
          <dt className="t3-label">{t("ctx.imagesPer")}</dt>
          <dd className="t3-data">{l.maxImages}</dd>
        </>
      )}
      <dt className="t3-label">{t("ctx.recentKept")}</dt>
      <dd className="t3-data">{l.keepTurns}</dd>
    </>
  );
}

/** The user's limits for one model: its window, the share attachments may take, and whether PDFs go natively. */
export function ModelLimitsForm({ label, value, onSave }: { label: string; value: ModelLimitOverride | undefined; onSave: (v: ModelLimitOverride | undefined) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<ModelLimitOverride>(value ?? {});
  useEffect(() => setDraft(value ?? {}), [value]);
  const set = (p: Partial<ModelLimitOverride>) => setDraft((d) => Object.fromEntries(Object.entries({ ...d, ...p }).filter(([, v]) => v !== undefined)) as ModelLimitOverride);
  return (
    <form className="ctx-limits-form" aria-label={t("ctx.limitsFor", { label })} onSubmit={(e) => { e.preventDefault(); onSave(Object.keys(draft).length ? draft : undefined); }}>
      <span className="t3-label">{t("ctx.limitsFor", { label })}</span>
      <label className="t3-field">
        <span className="t3-faint hint">{t("ctx.winHint")}</span>
        <input className="t3-input t3-data" type="number" min={256} step={1024} aria-label={t("ctx.winAria")} value={draft.window ?? ""} onChange={(e) => set({ window: Math.round(Number(e.target.value)) >= 256 ? Math.round(Number(e.target.value)) : undefined })} />
      </label>
      <label className="t3-field">
        <span className="t3-faint hint">{t("ctx.shareHint")}</span>
        <input className="t3-input t3-data" type="number" min={10} max={90} step={5} aria-label={t("ctx.shareAria")} value={draft.attachmentShare !== undefined ? Math.round(draft.attachmentShare * 100) : ""} onChange={(e) => { const v = Number(e.target.value); set({ attachmentShare: e.target.value && v >= 10 && v <= 90 ? v / 100 : undefined }); }} />
      </label>
      <label className="t3-field">
        <select className="t3-select" aria-label={t("ctx.pdfAria")} value={draft.nativePdf === undefined ? "" : draft.nativePdf ? "on" : "off"} onChange={(e) => set({ nativePdf: e.target.value === "" ? undefined : e.target.value === "on" })}>
          <option value="">{t("ctx.pdfAuto")}</option>
          <option value="on">{t("ctx.pdfOn")}</option>
          <option value="off">{t("ctx.pdfOff")}</option>
        </select>
      </label>
      <div className="row-actions">
        <button type="submit" className="t3-btn t3-btn--sm">{t("ctx.saveLimits")}</button>
        {value && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onSave(undefined)}>{t("guards.useDefaults")}</button>}
      </div>
    </form>
  );
}

/**
 * Context Inspector, light (screen 3): the blocks of the next request with their
 * estimated tokens, the limits the model's window gives, and the user's limits for it.
 * Opens from the context meter in the composer.
 */
const BLOCK: Partial<Record<ContextBlock["kind"], MessageKey>> = { harness: "ctx.bHarness", project: "ctx.bProject", skills: "ctx.bSkills", memories: "ctx.bMemories", summary: "ctx.bSummary", tools: "ctx.bTools", history: "ctx.bHistory", toolResults: "ctx.bToolResults", live: "ctx.bLive" };

/** The Core names the blocks in English; known kinds are shown in the UI language. */
function blockLabel(b: ContextBlock): string {
  if (b.kind === "attachments") return b.pending ? t("ctx.bAttachmentsPending") : t("ctx.bAttachments");
  const k = BLOCK[b.kind];
  return k ? t(k) : b.label;
}

export function ContextPanel({ snap, modelWindow, onClose, core, model, onChanged, compact }: { snap: ContextSnapshot | undefined; modelWindow?: number; onClose: () => void; core?: CoreClient; model?: { key: string; label: string }; onChanged?: () => void; compact?: { conversationId: string; accountId?: string; model?: string } }) {
  const t = useT();
  const window = snap?.window ?? modelWindow;
  const [settings, setSettings] = useState<ContextSettings>();
  const [note, setNote] = useState<string>();
  const [compacting, setCompacting] = useState(false);
  // Compact now: the chat's model summarises the older turns at once; the recent ones stay whole.
  const compactNow = () => {
    if (!core || !compact) return;
    setCompacting(true);
    setNote(undefined);
    core.call("context.compact", compact)
      .then((r) => (setNote(r.compacted ? t("ctx.compacted", { turns: r.turns, before: fmtTokens(r.tokensBefore), after: fmtTokens(r.tokensAfter) }) : r.reason ?? t("ctx.notCompacted")), onChanged?.()), (e: Error) => setNote(e.message))
      .finally(() => setCompacting(false));
  };
  useEffect(() => {
    if (!core || !model) return;
    core.call("context.settings", {}).then((r) => setSettings(r.settings), () => setSettings(undefined));
  }, [core, model?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveLimits = (v: ModelLimitOverride | undefined) => {
    if (!core || !model || !settings) return;
    const models = { ...settings.models };
    if (v) models[model.key] = v;
    else delete models[model.key];
    core.call("context.setSettings", { settings: { ...settings, models } }).then((s) => (setSettings(s), setNote("Saved."), onChanged?.()), (e: Error) => setNote(e.message));
  };
  return (
    <section className="review ctx-panel" aria-label={t("ctx.title")}>
      <div className="review-head">
        <span className="t3-label">{t("ctx.title")}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("common.close")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      <p className="t3-muted hint review-note">{t("ctx.lead")}</p>
      {!snap && <p className="t3-muted hint review-note">{t("common.loading")}</p>}
      {snap && (
        <div className="ctx-body">
          <ContextWarnings snap={snap} />
          <table className="t3-table">
            <thead>
              <tr>
                <th>{t("ctx.block")}</th>
                <th className="n">{t("summary.tokens")}</th>
                {window ? <th className="n">{t("ctx.window")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {snap.blocks.map((b) => (
                <tr key={`${b.kind}${b.pending ? ":pending" : ""}`} className={b.pending ? "ctx-pending" : undefined}>
                  <td>
                    {blockLabel(b)}
                    {b.indexed !== undefined ? <span className="t3-faint"> ({t("ctx.toolsLoaded", { loaded: b.loaded ?? b.count ?? 0, indexed: b.indexed })})</span> : b.count !== undefined && <span className="t3-faint"> ({b.count})</span>}
                    {b.items && (
                      <ul className="ctx-items">
                        {b.items.map((i) => (
                          <li key={i.id} className="t3-faint"><span>{i.text}</span><span className="t3-data">{i.tokens}</span></li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="n">{fmtTokens(b.tokens)}</td>
                  {window ? <td className="n">{((b.tokens / window) * 100).toFixed(1)}%</td> : null}
                </tr>
              ))}
              <tr className="ctx-total">
                <td>{t("ctx.total")}</td>
                <td className="n">{fmtTokens(snap.tokens)}</td>
                {window ? <td className="n">{((snap.tokens / window) * 100).toFixed(1)}%</td> : null}
              </tr>
            </tbody>
          </table>
          <dl className="ctx-facts">
            <dt className="t3-label">{t("ctx.modelWindow")}</dt>
            <dd className="t3-data">{window ? `${fmtTokens(window)}${snap.windowSource && SOURCE[snap.windowSource] ? ` ${t(SOURCE[snap.windowSource] as MessageKey)}` : ""}` : t("ctx.notReported")}</dd>
            {snap.compactAt !== undefined && (
              <>
                <dt className="t3-label">{t("ctx.summariseAt")}</dt>
                <dd className="t3-data">{fmtTokens(snap.compactAt)}</dd>
              </>
            )}
            <ContextLimits snap={snap} />
          </dl>
          {snap.summarisedToSeq !== undefined && <p className="t3-muted hint">{t("ctx.summarised")}</p>}
          {core && compact && (
            <div className="ctx-compact">
              <button className="t3-btn t3-btn--sm" disabled={compacting} onClick={compactNow} title={t("ctx.compactHint")}>
                <i className="codicon codicon-fold" aria-hidden="true" /> {compacting ? t("ctx.compacting") : t("ctx.compactNow")}
              </button>
              <span className="t3-faint hint">{t("ctx.compactHint")}</span>
            </div>
          )}
          {core && model && settings && <ModelLimitsForm label={model.label} value={settings.models[model.key]} onSave={saveLimits} />}
          {note && <p className="t3-faint hint" role="status">{note}</p>}
        </div>
      )}
    </section>
  );
}
