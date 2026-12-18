import { formatCost, usageTokens, usageTrend, type UsageEntry, type UsageSummary, type UsageWindow } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useActiveInterval } from "../core/viewActive";
import { formatDateTime, formatNumber, useT } from "../i18n";
import { DOT } from "./Dots";

/** While on screen: read again every minute (the 5-hour window moves). */
const EVERY_MS = 60_000;

const compact = (n: number) => formatNumber(n, undefined, { notation: "compact", maximumFractionDigits: 1 });

/**
 * Connections → AI services → Usage: how much T3Lab used each model account and each external
 * agent in the last 5 hours and 7 days (packages/protocol/src/usage.ts). Used only: no plan limits
 * or "left", which need the vendor's sign-in (QP5). One block per account or agent, a card per
 * window: tokens, the trend against the window before, the share of all use, calls and cost.
 */
export function UsagePanel() {
  const t = useT();
  const core = useCore();
  const [summary, setSummary] = useState<UsageSummary>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    core.call("usage.summary", {}).then((s) => (setSummary(s), setError(undefined)), (e: Error) => setError(e.message));
  }, [core]);
  useEffect(load, [load]);
  useActiveInterval(() => {
    if (!document.hidden) load();
  }, EVERY_MS);

  const week = summary?.windows.find((w) => w.id === "7d");
  // Every account or agent used in the week, most used first; the 5-hour card shows 0 for the rest.
  const sources = week?.entries ?? [];
  return (
    <section className="usage-panel" aria-label={t("usage.title")}>
      <div className="usage-head">
        <p className="t3-muted">{t("usage.lead")}</p>
        <button type="button" className="t3-icon-btn" onClick={load} title={t("usage.refresh")} aria-label={t("usage.refresh")}>
          <i className="codicon codicon-refresh" aria-hidden="true" />
        </button>
      </div>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {summary && !sources.length && <p className="t3-muted hint">{t("usage.none")}</p>}
      {sources.map((src) => (
        <div key={src.key} className="usage-source">
          <h3 className="t3-label usage-source-title">
            {src.label}
            <span className="t3-faint usage-kind">{src.kind === "agent" ? t("usage.agent") : t("usage.account")}</span>
          </h3>
          <div className="usage-cards">
            {summary!.windows.map((w) => (
              <UsageCard key={w.id} window={w} entry={w.entries.find((e) => e.key === src.key)} currency={summary!.currency} />
            ))}
          </div>
        </div>
      ))}
      {summary && <p className="t3-faint hint">{t("usage.note", { at: formatDateTime(summary.at) })}</p>}
    </section>
  );
}

function UsageCard({ window: w, entry, currency }: { window: UsageWindow; entry: UsageEntry | undefined; currency: string }) {
  const t = useT();
  const all = w.entries.reduce((s, e) => s + usageTokens(e), 0);
  const mine = entry ? usageTokens(entry) : 0;
  const share = all ? Math.round((100 * mine) / all) : 0;
  const trend = entry ? usageTrend(entry) : "same";
  const title = w.id === "5h" ? t("usage.last5h") : t("usage.last7d");
  const details = entry
    ? [
        entry.kind === "agent" ? t("usage.runs", { count: entry.requests }) : t("usage.calls", { count: entry.requests }),
        t("usage.inOut", { tin: compact(entry.tokensIn), tout: compact(entry.tokensOut) }),
        ...(entry.cost !== undefined ? [formatCost(entry.cost, currency)] : []),
      ].join(DOT)
    : t("usage.notUsed");
  return (
    <div className="t3-tile usage-card" data-testid={`usage-card-${w.id}`}>
      <div className="t3-label">{title}</div>
      <div className="usage-big">
        <span className="usage-num">{compact(mine)}</span>
        <span className="t3-muted">{t("usage.tokens")}</span>
        {entry && trend !== "same" && (
          <span className={`usage-trend usage-trend--${trend}`} title={t(`usage.trend_${trend}`)}>
            <i className={`codicon codicon-${trend === "down" ? "arrow-down" : "arrow-up"}`} aria-hidden="true" />
            <span className="sr-only">{t(`usage.trend_${trend}`)}</span>
          </span>
        )}
      </div>
      <div className="t3-meter usage-meter" role="meter" aria-label={t("usage.share", { pct: share })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}>
        <i style={{ width: `${share}%` }} />
      </div>
      <p className="t3-data usage-line">{entry ? `${t("usage.share", { pct: share })}${DOT}${details}` : details}</p>
    </div>
  );
}
