import { useEffect, useState } from "react";
import type { ContextSettings, ContextSnapshot, ModelLimitOverride } from "@t3lab/protocol";
import { fmtTokens } from "../core/context";
import type { CoreClient } from "../core/client";

const SOURCE: Record<NonNullable<ContextSnapshot["windowSource"]>, string> = {
  model: "",
  override: " (your setting)",
  assumed: " (assumed: not reported)",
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
  const l = snap.limits;
  if (!l) return null;
  return (
    <>
      <dt className="t3-label">One attachment</dt>
      <dd className="t3-data">up to {fmtTokens(l.perFileTokens)}</dd>
      <dt className="t3-label">All attachments</dt>
      <dd className="t3-data">up to {fmtTokens(l.totalTokens)}, {l.maxAttachments} {l.maxAttachments === 1 ? "file" : "files"}</dd>
      <dt className="t3-label">PDFs</dt>
      <dd>{l.nativePdf ? "Sent as PDF (pages and drawings included)" : "Sent as their text layer"}</dd>
      {l.maxImages !== undefined && (
        <>
          <dt className="t3-label">Images per request</dt>
          <dd className="t3-data">{l.maxImages}</dd>
        </>
      )}
      <dt className="t3-label">Recent turns kept</dt>
      <dd className="t3-data">{l.keepTurns}</dd>
    </>
  );
}

/** The user's limits for one model: its window, the share attachments may take, and whether PDFs go natively. */
export function ModelLimitsForm({ label, value, onSave }: { label: string; value: ModelLimitOverride | undefined; onSave: (v: ModelLimitOverride | undefined) => void }) {
  const [draft, setDraft] = useState<ModelLimitOverride>(value ?? {});
  useEffect(() => setDraft(value ?? {}), [value]);
  const set = (p: Partial<ModelLimitOverride>) => setDraft((d) => Object.fromEntries(Object.entries({ ...d, ...p }).filter(([, v]) => v !== undefined)) as ModelLimitOverride);
  return (
    <form className="ctx-limits-form" aria-label={`Limits for ${label}`} onSubmit={(e) => { e.preventDefault(); onSave(Object.keys(draft).length ? draft : undefined); }}>
      <span className="t3-label">Limits for {label}</span>
      <label className="t3-field">
        <span className="t3-faint hint">Context window (tokens). Empty: what the provider reports.</span>
        <input className="t3-input t3-data" type="number" min={256} step={1024} aria-label="Context window for this model" value={draft.window ?? ""} onChange={(e) => set({ window: Math.round(Number(e.target.value)) >= 256 ? Math.round(Number(e.target.value)) : undefined })} />
      </label>
      <label className="t3-field">
        <span className="t3-faint hint">Max attachment share: part of the free window all attachments may use (one file gets half of it). Empty: the default.</span>
        <input className="t3-input t3-data" type="number" min={10} max={90} step={5} aria-label="Max attachment share in percent" value={draft.attachmentShare !== undefined ? Math.round(draft.attachmentShare * 100) : ""} onChange={(e) => { const v = Number(e.target.value); set({ attachmentShare: e.target.value && v >= 10 && v <= 90 ? v / 100 : undefined }); }} />
      </label>
      <label className="t3-field">
        <select className="t3-select" aria-label="PDFs for this model" value={draft.nativePdf === undefined ? "" : draft.nativePdf ? "on" : "off"} onChange={(e) => set({ nativePdf: e.target.value === "" ? undefined : e.target.value === "on" })}>
          <option value="">PDFs: as the provider reports</option>
          <option value="on">PDFs: send the file itself</option>
          <option value="off">PDFs: send the text layer only</option>
        </select>
      </label>
      <div className="row-actions">
        <button type="submit" className="t3-btn t3-btn--sm">Save limits</button>
        {value && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onSave(undefined)}>Use the defaults</button>}
      </div>
    </form>
  );
}

/**
 * Context Inspector, light (screen 3): the blocks of the next request with their
 * estimated tokens, the limits the model's window gives, and the user's limits for it.
 * Opens from the context meter in the composer.
 */
export function ContextPanel({ snap, modelWindow, onClose, core, model, onChanged }: { snap: ContextSnapshot | undefined; modelWindow?: number; onClose: () => void; core?: CoreClient; model?: { key: string; label: string }; onChanged?: () => void }) {
  const window = snap?.window ?? modelWindow;
  const [settings, setSettings] = useState<ContextSettings>();
  const [note, setNote] = useState<string>();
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
    <section className="review ctx-panel" aria-label="Context">
      <div className="review-head">
        <span className="t3-label">Context</span>
        <span className="grow" />
        <button className="t3-icon-btn" title="Close" onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      <p className="t3-muted hint review-note">What the next request to the model holds. Tokens are estimates (about 4 characters per token, 1000 per image); the provider counts its own way.</p>
      {!snap && <p className="t3-muted hint review-note">Loading…</p>}
      {snap && (
        <div className="ctx-body">
          <ContextWarnings snap={snap} />
          <table className="t3-table">
            <thead>
              <tr>
                <th>Block</th>
                <th className="n">Tokens</th>
                {window ? <th className="n">Window</th> : null}
              </tr>
            </thead>
            <tbody>
              {snap.blocks.map((b) => (
                <tr key={`${b.kind}${b.pending ? ":pending" : ""}`} className={b.pending ? "ctx-pending" : undefined}>
                  <td>
                    {b.label}
                    {b.count !== undefined && <span className="t3-faint"> ({b.count})</span>}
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
                <td>Total</td>
                <td className="n">{fmtTokens(snap.tokens)}</td>
                {window ? <td className="n">{((snap.tokens / window) * 100).toFixed(1)}%</td> : null}
              </tr>
            </tbody>
          </table>
          <dl className="ctx-facts">
            <dt className="t3-label">Model window</dt>
            <dd className="t3-data">{window ? `${fmtTokens(window)}${snap.windowSource ? SOURCE[snap.windowSource] : ""}` : "Not reported"}</dd>
            {snap.compactAt !== undefined && (
              <>
                <dt className="t3-label">Summarise at</dt>
                <dd className="t3-data">{fmtTokens(snap.compactAt)}</dd>
              </>
            )}
            <ContextLimits snap={snap} />
          </dl>
          {snap.summarisedToSeq !== undefined && <p className="t3-muted hint">Earlier messages of this chat are sent as a summary. They are still shown in the chat, greyed.</p>}
          {core && model && settings && <ModelLimitsForm label={model.label} value={settings.models[model.key]} onSave={saveLimits} />}
          {note && <p className="t3-faint hint" role="status">{note}</p>}
        </div>
      )}
    </section>
  );
}
