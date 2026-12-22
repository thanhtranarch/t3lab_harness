import type { ModelPrice, PriceTable, ProviderAccount } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { Info } from "./Sections";

interface Row {
  accountId: string;
  model: string;
  input: string;
  output: string;
}

const toRow = (p: ModelPrice): Row => ({ accountId: p.accountId, model: p.model, input: String(p.inputPerMTok), output: String(p.outputPerMTok) });
const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(",", ".")));

/**
 * Settings → Model prices: what one million tokens cost for each model, in one currency. Used
 * for the cost budget of a run and by the agent router. Local models need no price (free).
 */
export function PricesPanel() {
  const t = useT();
  const core = useCore();
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [currency, setCurrency] = useState("USD");
  const [rows, setRows] = useState<Row[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    const p = await core.call("prices.get", {});
    setCurrency(p.currency);
    setRows(p.prices.map(toRow));
  }, [core]);
  useEffect(() => {
    void load().catch(() => {});
    core.call("providers.list", {}).then((a) => setAccounts(a.filter((x) => x.kind !== "mock"))).catch(() => {});
  }, [core, load]);

  const edit = (i: number, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    setSaved(false);
  };
  const valid = rows.every((r) => r.accountId && r.model.trim() && num(r.input) >= 0 && num(r.output) >= 0) && /^[A-Z]{3}$/.test(currency);
  const save = async () => {
    setError(undefined);
    try {
      const table: PriceTable = { currency, prices: rows.map((r) => ({ accountId: r.accountId, model: r.model.trim(), inputPerMTok: num(r.input), outputPerMTok: num(r.output) })) };
      const p = await core.call("prices.set", { table });
      setRows(p.prices.map(toRow));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="prices">
      <label className="t3-field prices-cur"><span className="t3-label">{t("price.currency")}</span>
        <input className="t3-input t3-data" maxLength={3} value={currency} onChange={(e) => { setCurrency(e.target.value.toUpperCase()); setSaved(false); }} /></label>
      {rows.length > 0 && (
        <table className="t3-table">
          <thead><tr><th>{t("common.provider")}</th><th>{t("common.model")}</th><th className="n">{t("price.input")}</th><th className="n">{t("price.output")}</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <select className="t3-select" aria-label={t("common.provider")} value={r.accountId} onChange={(e) => edit(i, { accountId: e.target.value })}>
                    {!accounts.some((a) => a.id === r.accountId) && <option value={r.accountId}>{r.accountId || "—"}</option>}
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </select>
                </td>
                <td><input className="t3-input t3-data" aria-label={t("common.model")} value={r.model} onChange={(e) => edit(i, { model: e.target.value })} /></td>
                <td className="n"><input className="t3-input t3-data prices-num" inputMode="decimal" aria-label={t("price.input")} value={r.input} onChange={(e) => edit(i, { input: e.target.value })} /></td>
                <td className="n"><input className="t3-input t3-data prices-num" inputMode="decimal" aria-label={t("price.output")} value={r.output} onChange={(e) => edit(i, { output: e.target.value })} /></td>
                <td><button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setRows((rs) => rs.filter((_, j) => j !== i)); setSaved(false); }}>{t("common.remove")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="prices-row">
        <button className="t3-btn t3-btn--sm" onClick={() => { setRows((rs) => [...rs, { accountId: accounts[0]?.id ?? "", model: "", input: "", output: "" }]); setSaved(false); }}>{t("price.add")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!valid} onClick={() => void save()}>{t("common.save")}</button>
        {saved && <span className="t3-faint">{t("price.saved")}</span>}
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      <Info text={t("price.note")} />
    </div>
  );
}
