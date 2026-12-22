import type { PerfRow } from "@t3lab/protocol";
import { formatNumber, useT } from "../i18n";
import { DOT } from "./Dots";
import { Info } from "./Sections";

/** Our own numbers for one account or agent over the period of `perf.stats`. */
export interface Used {
  runs: number;
  tokensIn: number;
  tokensOut: number;
  errors: number;
}

/**
 * Adds up the `perf.stats` rows whose key is one of `keys` (the Core keys a run by its model, or by
 * its agent when it has none). Undefined when no row matches or nothing ran: the block is then not
 * shown. There is no cost: a row has no account, and a price belongs to an account and a model, so
 * the money cannot be told apart per account from these numbers.
 */
export function usedFor(rows: readonly PerfRow[] | undefined, keys: readonly string[]): Used | undefined {
  const own = (rows ?? []).filter((r) => keys.includes(r.key));
  const used = own.reduce<Used>((u, r) => ({ runs: u.runs + r.runs, tokensIn: u.tokensIn + r.tokensIn, tokensOut: u.tokensOut + r.tokensOut, errors: u.errors + r.errors }), { runs: 0, tokensIn: 0, tokensOut: 0, errors: 0 });
  return used.runs > 0 ? used : undefined;
}

/**
 * The model ids that belong to one account alone. Rows are keyed by model, so an id that two
 * checked accounts both list cannot be given to either: it is left out.
 */
export function ownModels(accountId: string, byAccount: Record<string, readonly { id: string }[]>): string[] {
  const elsewhere = new Set(Object.entries(byAccount).filter(([id]) => id !== accountId).flatMap(([, ms]) => ms.map((m) => m.id)));
  return (byAccount[accountId] ?? []).map((m) => m.id).filter((id) => !elsewhere.has(id));
}

const compact = (n: number) => formatNumber(n, undefined, { notation: "compact", maximumFractionDigits: 1 });

/** "Used in 30 days": runs, tokens in and out and errors from our own events, with a link to Improve. */
export function UsedBlock({ used, onOpenImprove }: { used: Used | undefined; onOpenImprove?: () => void }) {
  const t = useT();
  if (!used) return null;
  const line = [t("prov.usedRuns", { count: used.runs }), t("prov.usedIn", { n: compact(used.tokensIn) }), t("prov.usedOut", { n: compact(used.tokensOut) }), ...(used.errors ? [t("prov.usedErrors", { count: used.errors })] : [])].join(DOT);
  return (
    <section className="prov-group used-block" aria-label={t("prov.usedTitle")} data-testid="used-block">
      <h3 className="t3-label">{t("prov.usedTitle")}</h3>
      <p className="t3-data used-line">{line}</p>
      <Info text={t("prov.usedLimits")} />
      {onOpenImprove && <div><button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onOpenImprove}>{t("prov.usedImprove")}</button></div>}
    </section>
  );
}
