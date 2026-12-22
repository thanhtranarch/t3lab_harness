import type { HealthModelHistory, HealthMove, HealthRuleValue } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { formatDate, useT, type MessageKey } from "../i18n";
import { Info } from "./Sections";

/** Runs drawn in the trend line and listed in its table. */
const SHOWN = 12;

const CHANGE: Record<HealthMove["change"], MessageKey> = { better: "health.better", worse: "health.worse", changed: "health.changed", new: "health.new", gone: "health.gone" };
const OUTCOME: Record<HealthRuleValue["outcome"], MessageKey> = { pass: "health.pass", warn: "health.warn", fail: "health.fail", error: "health.error", skipped: "health.notChecked" };

/** The points of a score line (0..100 upwards) in a w × h box. */
export function trendPoints(scores: readonly number[], w: number, h: number): string {
  if (!scores.length) return "";
  const step = scores.length > 1 ? w / (scores.length - 1) : 0;
  return scores.map((s, i) => `${Math.round(i * step * 10) / 10},${Math.round((h - (Math.max(0, Math.min(100, s)) / 100) * h) * 10) / 10}`).join(" ");
}

/** The score line of one model, with its axis labelled; the table under it holds the same numbers. */
function Trend({ scores, label }: { scores: number[]; label: string }) {
  const w = 240;
  const h = 48;
  return (
    <svg className="health-trend" width={w + 2} height={h + 2} viewBox={`-1 -1 ${w + 2} ${h + 2}`} role="img" aria-label={label}>
      <line x1={0} y1={h} x2={w} y2={h} className="health-axis" />
      <line x1={0} y1={0} x2={0} y2={h} className="health-axis" />
      {scores.length > 1 ? <polyline points={trendPoints(scores, w, h)} className="health-line" fill="none" /> : <circle cx={0} cy={h - (scores[0]! / 100) * h} r={3} className="health-dot" />}
    </svg>
  );
}

const valueText = (v?: HealthRuleValue) => (v?.value === undefined || v.value === null ? "" : String(v.value));

/** The model health of a project (card BK08): per model the score of each run and the rules that moved last time. Per model, never per person (QBK5). */
export function ProjectHealthView({ models }: { models: HealthModelHistory[] }) {
  const t = useT();
  return (
    <section className="proj-health" aria-label={t("health.title")}>
      <h3 className="t3-title section">{t("health.title")}<Info text={t("health.lead")} /></h3>
      {!models.length && <p className="t3-faint hint">{t("health.none")}</p>}
      {models.map((m) => {
        const runs = m.runs.slice(-SHOWN);
        const last = runs.at(-1);
        return (
          <div key={m.key} className="proj-health-model">
            <div className="proj-health-head">
              <strong>{m.model}</strong>
              {last && <span className="t3-data">{t("health.score", { score: last.score })}</span>}
            </div>
            <span className="t3-label">{t("health.axis", { n: runs.length })}</span>
            <Trend scores={runs.map((r) => r.score)} label={t("health.trendOf", { model: m.model })} />
            <table className="t3-table">
              <thead><tr><th>{t("health.colDate")}</th><th>{t("health.colScore")}</th><th>{t("health.colRan")}</th><th>{t("health.colNotChecked")}</th></tr></thead>
              <tbody>
                {[...runs].reverse().map((r) => (
                  <tr key={r.at}><td>{formatDate(r.at)}</td><td className="t3-data num">{r.score}</td><td className="t3-data num">{r.ran}</td><td className="t3-data num">{r.notChecked}</td></tr>
                ))}
              </tbody>
            </table>
            {m.moved.length > 0 && (
              <>
                <span className="t3-label">{t("health.moved")}</span>
                <table className="t3-table">
                  <thead><tr><th>{t("health.colRule")}</th><th>{t("health.colBefore")}</th><th>{t("health.colAfter")}</th><th>{t("health.colChange")}</th></tr></thead>
                  <tbody>
                    {m.moved.map((mv) => (
                      <tr key={mv.rule}>
                        <td className="t3-data">{mv.rule}</td>
                        <td>{mv.before ? `${t(OUTCOME[mv.before.outcome])} ${valueText(mv.before)}` : ""}</td>
                        <td>{mv.after ? `${t(OUTCOME[mv.after.outcome])} ${valueText(mv.after)}` : ""}</td>
                        <td>{t(CHANGE[mv.change])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Loads the health history of a project and shows it. */
export function ProjectHealth({ projectId }: { projectId: string }) {
  const core = useCore();
  const [models, setModels] = useState<HealthModelHistory[]>();
  useEffect(() => {
    let live = true;
    core.call("health.history", { projectId }).then((m) => live && setModels(m)).catch(() => live && setModels([]));
    return () => {
      live = false;
    };
  }, [core, projectId]);
  return models ? <ProjectHealthView models={models} /> : null;
}
