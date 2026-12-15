/**
 * Auto model pool picker (the owner's request of 2026-11-30): which models Auto may use, picked
 * from each provider's live model list and filtered by capability (tools, images, window), with
 * the quality floor and the escalation cap. Used by the agent wizard's model step and by the
 * Assistant's pool in Improve → Agent router. No model id is in the code.
 */
import { formatCost, type AutoModelStats, type LearnedRow, type ModelInfo, type ModelPool, type ProviderAccount } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { formatNumber, useT, type MessageKey } from "../i18n";
import { DOT } from "./Dots";

/** Live model lists per account; undefined while loading, null when the provider did not answer. */
export type ModelLists = Record<string, ModelInfo[] | null | undefined>;

/** Loads the live model list of every account (for the pool picker). */
export function useModelLists(accounts: ProviderAccount[], on = true): ModelLists {
  const core = useCore();
  const [lists, setLists] = useState<ModelLists>({});
  const ids = accounts.map((a) => a.id).join("|");
  useEffect(() => {
    if (!on) return;
    let live = true;
    for (const a of accounts) {
      core.call("provider.models", { accountId: a.id }).then((m) => live && setLists((x) => ({ ...x, [a.id]: m })), () => live && setLists((x) => ({ ...x, [a.id]: null })));
    }
    return () => { live = false; };
  }, [core, ids, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return lists;
}

/** Whether a listed model has what the pool requires. */
export function poolAllows(m: ModelInfo, req: ModelPool["require"]): boolean {
  if (req.tools && !m.caps.tools) return false;
  if (req.images && !m.caps.vision) return false;
  if (req.minContext && m.contextWindow !== undefined && m.contextWindow < req.minContext) return false;
  return true;
}

const has = (pool: ModelPool, accountId: string, model: string) => pool.models.some((m) => m.accountId === accountId && m.model === model);
const CONTEXT_STEPS = [0, 8_000, 32_000, 128_000, 200_000, 1_000_000];

export function PoolPicker({ pool, set, accounts, lists, name = "pool" }: { pool: ModelPool; set: (p: ModelPool) => void; accounts: ProviderAccount[]; lists: ModelLists; name?: string }) {
  const t = useT();
  const req = pool.require;
  const put = (p: Partial<ModelPool>) => set({ ...pool, ...p });
  const toggle = (accountId: string, model: string) =>
    put({ models: has(pool, accountId, model) ? pool.models.filter((m) => !(m.accountId === accountId && m.model === model)) : [...pool.models, { accountId, model }].slice(0, 20) });
  return (
    <div className="auto-pool">
      <fieldset className="preset-choice">
        <legend className="t3-label">{t("auto.require")}</legend>
        <label><input type="checkbox" checked={req.tools} onChange={(e) => put({ require: { ...req, tools: e.target.checked } })} /> {t("auto.requireTools")}</label>
        <label><input type="checkbox" checked={req.images} onChange={(e) => put({ require: { ...req, images: e.target.checked } })} /> {t("auto.requireImages")}</label>
        <label>{t("auto.requireContext")}{" "}
          <select className="t3-select" aria-label={t("auto.requireContext")} value={req.minContext} onChange={(e) => put({ require: { ...req, minContext: Number(e.target.value) } })}>
            {CONTEXT_STEPS.map((n) => <option key={n} value={n}>{n ? `${formatNumber(n / 1000)}K` : t("auto.anyContext")}</option>)}
          </select>
        </label>
      </fieldset>
      <ul className="auto-pool-accounts">
        {accounts.map((a) => {
          const list = lists[a.id];
          const shown = (list ?? []).filter((m) => poolAllows(m, req) || has(pool, a.id, m.id));
          return (
            <li key={a.id}>
              <span className="t3-label">{a.label}</span>
              {list === undefined ? <span className="t3-faint hint">{t("chat.loadingModels")}</span>
                : list === null ? <span className="t3-faint hint">{t("chat.notReachable")}</span>
                : shown.length === 0 ? <span className="t3-faint hint">{t("auto.noneFit")}</span>
                : (
                  <div className="preset-tools">
                    {shown.map((m) => (
                      <label key={m.id} title={[m.caps.tools ? t("auto.capTools") : "", m.caps.vision ? t("auto.capImages") : "", m.contextWindow ? `${formatNumber(m.contextWindow)} tokens` : ""].filter(Boolean).join(DOT)}>
                        <input type="checkbox" name={`${name}-${a.id}`} checked={has(pool, a.id, m.id)} onChange={() => toggle(a.id, m.id)} /> {m.displayName}
                      </label>
                    ))}
                  </div>
                )}
            </li>
          );
        })}
      </ul>
      {/* Picked models whose account is gone stay visible, so they can be taken out. */}
      {pool.models.filter((m) => !accounts.some((a) => a.id === m.accountId)).map((m) => (
        <label key={`${m.accountId}|${m.model}`} className="t3-faint"><input type="checkbox" checked onChange={() => toggle(m.accountId, m.model)} /> {m.model} ({m.accountId})</label>
      ))}
      <div className="preset-row">
        <label className="t3-field">
          <span className="t3-label">{t("auto.floor")}</span>
          <input className="t3-input" type="number" min={0} max={100} step={5} value={Math.round(pool.qualityFloor * 100)} onChange={(e) => put({ qualityFloor: Math.min(1, Math.max(0, Number(e.target.value) / 100)) })} />
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("auto.maxEscalations")}</span>
          <select className="t3-select" value={pool.maxEscalations} onChange={(e) => put({ maxEscalations: Number(e.target.value) })}>
            {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <p className="t3-faint hint">{t("auto.poolHint", { count: pool.models.length })}</p>
    </div>
  );
}

/** Router panel: what real runs taught and what Auto saved. */
export function AutoStats({ stats, learned }: { stats: AutoModelStats; learned: LearnedRow[] }) {
  const t = useT();
  const saved = stats.saved.tools + stats.saved.trim + stats.saved.compact;
  const savedCost = stats.costIfStrongest - stats.cost;
  return (
    <div className="auto-stats">
      <p className="t3-muted" role="status">{t("auto.learnedFrom", { count: stats.learnedRuns })}</p>
      {stats.runs > 0 && (
        <ul className="auto-savings">
          <li>{t("auto.statRuns", { count: stats.runs, escalations: stats.escalations })}</li>
          <li>{t("auto.statTokens", { in: formatNumber(stats.tokensIn), out: formatNumber(stats.tokensOut), saved: formatNumber(saved) })}
            <span className="t3-faint"> {t("auto.statSavedParts", { tools: formatNumber(stats.saved.tools), trim: formatNumber(stats.saved.trim), compact: formatNumber(stats.saved.compact) })}</span></li>
          {stats.pricedRuns > 0 && (
            <li>{t("auto.statCost", { cost: formatCost(stats.cost, stats.currency), strongest: formatCost(stats.costIfStrongest, stats.currency), saved: formatCost(Math.max(0, savedCost), stats.currency), pct: stats.costIfStrongest > 0 ? Math.round((100 * savedCost) / stats.costIfStrongest) : 0, count: stats.pricedRuns })}</li>
          )}
        </ul>
      )}
      {learned.length > 0 && (
        <table className="t3-table">
          <thead><tr><th>{t("route.tag")}</th><th>{t("common.model")}</th><th className="n">{t("auto.colOk")}</th><th className="n">{t("auto.colBad")}</th><th className="n">{t("auto.colScore")}</th></tr></thead>
          <tbody>
            {learned.map((r) => (
              <tr key={`${r.tag}|${r.accountId}|${r.model}`}>
                <td>{t(`route.tag_${r.tag}` as MessageKey)}</td>
                <td className="t3-data">{r.model} <span className="t3-faint">({r.accountId})</span></td>
                <td className="n">{formatNumber(r.ok)}</td>
                <td className="n">{formatNumber(r.bad)}</td>
                <td className="n">{r.score ? `${Math.round(r.score.accuracy * 100)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
