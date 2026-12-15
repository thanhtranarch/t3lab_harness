import type { LearningSettings, Scorecard, ScorecardRow } from "@t3lab/protocol";
import { RECIPE_SUGGEST_MAX } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { formatDate, formatDateTime, useT } from "../i18n";

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Improve → Skills: runs, approvals, rejections, undos, errors and eval score per skill and recipe (LM25). */
export function ScorecardTable({ card }: { card: Scorecard }) {
  const t = useT();
  if (!card.rows.length) return <p className="t3-muted hint">{t("imp.scNone")}</p>;
  const flag = (r: ScorecardRow) => (r.flag === "weak" ? t("imp.scWeak", { n: r.failStreak }) : r.flag === "unused" ? t("imp.scUnused") : "");
  return (
    <>
      <p className="t3-muted hint">{t("imp.scSince", { date: formatDate(card.since) })}</p>
      <table className="t3-table">
        <thead>
          <tr>
            <th>{t("imp.scItem")}</th><th>{t("imp.scKind")}</th><th className="n">{t("imp.runs")}</th><th className="n">{t("imp.scApprovals")}</th><th className="n">{t("imp.scRejections")}</th>
            <th className="n">{t("imp.scUndos")}</th><th className="n">{t("imp.errors")}</th><th className="n">{t("imp.scEval")}</th><th>{t("imp.scLast")}</th><th>{t("imp.scFlag")}</th>
          </tr>
        </thead>
        <tbody>
          {card.rows.map((r) => (
            <tr key={`${r.kind}:${r.id}`} {...(r.flag ? { className: `sc-${r.flag}` } : {})}>
              <td className="t3-data">{r.id}</td>
              <td>{r.kind === "skill" ? t("imp.scSkill") : t("imp.scRecipe")}</td>
              <td className="n">{r.runs}</td><td className="n">{r.approvals}</td><td className="n">{r.rejections}</td><td className="n">{r.undos}</td><td className="n">{r.errors}</td>
              <td className="n">{r.evalScore === null ? "–" : pct(r.evalScore)}</td>
              <td className="t3-faint">{r.lastUsed ? formatDateTime(r.lastUsed) : "–"}</td>
              <td>{flag(r) && <span className={`t3-status ${r.flag === "weak" ? "err" : ""}`}>{flag(r)}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** The scorecard with its period and the "suggest Save as recipe after N runs" setting (LM26). */
export function ScorecardPanel() {
  const t = useT();
  const core = useCore();
  const [days, setDays] = useState(90);
  const [card, setCard] = useState<Scorecard>();
  const [settings, setSettings] = useState<LearningSettings>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    core.call("improve.scorecard", { days }).then(setCard, (e: Error) => setError(e.message));
  }, [core, days]);
  useEffect(() => {
    core.call("learning.settings", {}).then((r) => setSettings(r.settings), () => {});
  }, [core]);
  const setAfter = (n: number) => {
    if (!settings) return;
    core.call("learning.setSettings", { settings: { ...settings, recipeSuggestAfter: n } }).then(setSettings, (e: Error) => setError(e.message));
  };
  return (
    <>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      <div className="improve-row">
        <label className="t3-field"><span className="t3-label">{t("imp.period")}</span>
          <select className="t3-select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{t("imp.lastDays", { n: d })}</option>)}
          </select>
        </label>
        {settings && (
          <label className="t3-field" title={t("imp.scSuggestHint")}><span className="t3-label">{t("imp.scSuggest")}</span>
            <input className="t3-input" type="number" min={0} max={RECIPE_SUGGEST_MAX} value={settings.recipeSuggestAfter} onChange={(e) => setAfter(Math.max(0, Math.min(RECIPE_SUGGEST_MAX, Math.round(Number(e.target.value) || 0))))} />
          </label>
        )}
      </div>
      {card && <ScorecardTable card={card} />}
    </>
  );
}

