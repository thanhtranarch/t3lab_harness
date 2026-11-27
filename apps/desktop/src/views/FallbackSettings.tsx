/**
 * Fallback server settings (docs/architecture.md 4.5) in Connections → Providers: per account an
 * ordered list of other accounts and models (from each provider's live model list), the queue
 * wait after which the next one is tried, and the projects that said "always" to a cloud account.
 */
import { MAX_FALLBACKS, fallbackNeedsConsent, isLocalWhere, type FallbackEntry, type FallbackSettings, type FallbackTarget, type ModelInfo, type Project, type ProviderAccount } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";

/** "Office GPU (qwen…), then Cloud gateway" or "None". */
export function fallbackSummary(e: FallbackEntry | undefined, accounts: ProviderAccount[]): string {
  if (!e?.list.length) return e?.queueWaitMs ? "None" : "None";
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? id;
  return e.list.map((t) => `${label(t.accountId)} (${t.model})`).join(", then ");
}

function ModelPick({ accountId, value, onChange }: { accountId: string; value: string; onChange: (m: string) => void }) {
  const core = useCore();
  const [models, setModels] = useState<ModelInfo[]>();
  const [error, setError] = useState<string>();
  // Models always come from the provider at run time; nothing is called until an account is picked.
  useEffect(() => {
    if (!accountId) return;
    setModels(undefined);
    setError(undefined);
    core.call("provider.models", { accountId }).then(setModels, (e: Error) => setError(e.message));
  }, [core, accountId]);
  useEffect(() => {
    if (models?.length && !value) onChange(models[0]!.id);
  }, [models]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = models?.some((m) => m.id === value);
  return (
    <select aria-label="Model" value={value} onChange={(e) => onChange(e.target.value)} disabled={!models && !error}>
      {!models && !error && <option value={value}>{value || "Loading models"}</option>}
      {error && <option value={value}>{value || "Not reachable"}</option>}
      {value && models && !known && <option value={value}>{value} (not listed now)</option>}
      {models?.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
    </select>
  );
}

export function FallbackForm({ account, accounts, entry, hasQueue, onSaved, onClose }: { account: ProviderAccount; accounts: ProviderAccount[]; entry: FallbackEntry | undefined; hasQueue: boolean; onSaved: (e: FallbackEntry) => void; onClose: () => void }) {
  const core = useCore();
  const [list, setList] = useState<FallbackTarget[]>(entry?.list ?? []);
  const [wait, setWait] = useState(entry?.queueWaitMs ? String(Math.round(entry.queueWaitMs / 1000)) : "");
  const [error, setError] = useState<string>();
  const others = accounts.filter((a) => a.id !== account.id);
  const set = (i: number, patch: Partial<FallbackTarget>) => setList((l) => l.map((t, k) => (k === i ? { ...t, ...patch } : t)));
  const move = (i: number, by: number) => setList((l) => {
    const j = i + by;
    if (j < 0 || j >= l.length) return l;
    const n = [...l];
    [n[i], n[j]] = [n[j]!, n[i]!];
    return n;
  });
  const cloudAsk = list.some((t) => fallbackNeedsConsent(account.where, accounts.find((a) => a.id === t.accountId)?.where));
  const save = async () => {
    setError(undefined);
    const secs = wait.trim() ? Math.round(Number(wait)) : null;
    if (secs !== null && (!Number.isFinite(secs) || secs < 1 || secs > 600)) return setError("The queue wait is 1 to 600 seconds, or empty for no limit.");
    if (list.some((t) => !t.accountId || !t.model)) return setError("Pick an account and a model in every row, or remove the row.");
    try {
      const e = await core.call("fallback.set", { accountId: account.id, entry: { list, queueWaitMs: secs === null ? null : secs * 1000 } });
      onSaved(e);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <div className="fallback-form t3-card" role="dialog" aria-label={`Fallback for ${account.label}`}>
      <h3 className="t3-title">Fallback for {account.label}</h3>
      <p className="t3-muted hint">When {account.label} does not answer, answers with an error that says "try again", or {hasQueue ? "a request waits in its queue too long" : "is busy"}, the request goes to the first account below that works. A request that already started is never moved.</p>
      {list.length === 0 && <p className="t3-faint">No fallback. Requests fail when {account.label} is down.</p>}
      {list.map((t, i) => {
        const a = accounts.find((x) => x.id === t.accountId);
        return (
          <div key={i} className="fallback-row">
            <span className="t3-data t3-faint">{i + 1}</span>
            <select aria-label="Account" value={t.accountId} onChange={(e) => set(i, { accountId: e.target.value, model: "" })}>
              <option value="">Pick an account</option>
              {others.map((o) => <option key={o.id} value={o.id}>{o.label}{o.where ? ` (${isLocalWhere(o.where) ? "local" : "cloud"})` : ""}</option>)}
            </select>
            {t.accountId ? <ModelPick accountId={t.accountId} value={t.model} onChange={(m) => set(i, { model: m })} /> : <span />}
            <span>
              <button className="t3-icon-btn" title="Move up" aria-label="Move up" onClick={() => move(i, -1)} disabled={i === 0}><i className="codicon codicon-arrow-up" aria-hidden="true" /></button>
              <button className="t3-icon-btn" title="Move down" aria-label="Move down" onClick={() => move(i, 1)} disabled={i === list.length - 1}><i className="codicon codicon-arrow-down" aria-hidden="true" /></button>
              <button className="t3-icon-btn" title="Remove" aria-label="Remove" onClick={() => setList((l) => l.filter((_, k) => k !== i))}><i className="codicon codicon-close" aria-hidden="true" /></button>
              {a && fallbackNeedsConsent(account.where, a.where) && <span className="t3-tag tag-write">Asks first</span>}
            </span>
          </div>
        );
      })}
      {list.length < MAX_FALLBACKS && <div><button className="t3-btn t3-btn--sm" onClick={() => setList((l) => [...l, { accountId: "", model: "" }])} disabled={!others.length}>Add a fallback</button></div>}
      {hasQueue && (
        <label className="t3-field">
          <span className="t3-label">Try the next one after waiting in the queue (seconds)</span>
          <input className="t3-input t3-data" type="number" min={1} max={600} value={wait} onChange={(e) => setWait(e.target.value)} placeholder="Empty: wait as long as it takes" />
        </label>
      )}
      {cloudAsk && <p className="hint t3-muted">This list goes from a local server to a cloud account. The first time it happens in a chat, the chat asks you: "Send this chat to the cloud? It leaves this PC." Without your yes the request fails. You can allow it for a whole project there.</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()}>Save fallback</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/** Projects that allowed a cloud fallback for every chat ("Always for this project"). */
export function ProjectConsents({ settings, accounts, onChange }: { settings: FallbackSettings; accounts: ProviderAccount[]; onChange: () => void }) {
  const core = useCore();
  const [projects, setProjects] = useState<Project[]>([]);
  useEffect(() => void core.call("project.list", {}).then(setProjects, () => {}), [core]);
  const rows = Object.entries(settings.projectConsents).flatMap(([pid, ids]) => ids.map((id) => ({ pid, id })));
  if (!rows.length) return null;
  return (
    <div className="consents">
      <span className="t3-label">Cloud fallback allowed for every chat of</span>
      <table className="t3-table">
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.pid}|${r.id}`}>
              <td>{projects.find((p) => p.id === r.pid)?.name ?? r.pid}</td>
              <td className="t3-muted">{accounts.find((a) => a.id === r.id)?.label ?? r.id}</td>
              <td className="row-actions"><button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("fallback.forget", { projectId: r.pid, accountId: r.id }).then(onChange)}>Forget</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
