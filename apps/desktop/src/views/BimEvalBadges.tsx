import set from "../../../../evals/bim/set.json";
import { formatDate, formatNumber, useLang, useT, type MessageKey } from "../i18n";

interface BimRun {
  set: { name: string; version: number };
  account: { label: string };
  model: string;
  finishedAt: string;
  partial: boolean;
  summary: { errors: number; groups: { group: string; score: number }[] };
}

const groupLabels: Record<string, MessageKey> = {
  "spec-lookup": "bimEval.spec",
  naming: "bimEval.naming",
  schedules: "bimEval.schedules",
  "model-data": "bimEval.modelData",
  clashes: "bimEval.clashes",
  rfi: "bimEval.rfi",
  "tool-use": "bimEval.toolUse",
  vietnamese: "bimEval.vietnamese",
};

const runs = Object.entries(import.meta.glob<BimRun>("../../../../evals/bim/results/*.json", {
  eager: true,
  import: "default",
}))
  .filter(([, run]) => run.set.name === set.name && run.set.version === set.version &&
    !run.partial && run.summary.errors === 0)
  .sort(([, a], [, b]) => b.finishedAt.localeCompare(a.finishedAt));

export function BimEvalBadges() {
  const t = useT();
  const lang = useLang();
  // Nothing measured in this build: no heading and no "no results" line on the page.
  if (runs.length === 0) return null;

  return (
    <>
      <h3 className="t3-label subsection">{t("bimEval.title", { version: set.version })}</h3>
      {runs.length === 0 ? <p className="t3-muted lead">{t("bimEval.empty")}</p> : (
        <table className="t3-table">
          <thead>
            <tr>
              <th>{t("common.provider")}</th>
              <th>{t("models.models")}</th>
              <th>{t("bimEval.date")}</th>
              <th>{t("bimEval.scores")}</th>
            </tr>
          </thead>
          <tbody>
            {runs.map(([path, run]) => (
              <tr key={path}>
                <td>{run.account.label}</td>
                <td className="t3-data">{run.model}</td>
                <td>{formatDate(run.finishedAt, lang, { dateStyle: "medium", timeZone: "UTC" })}</td>
                <td>
                  <div className="bim-eval-badges">
                    {run.summary.groups.map(({ group, score }) => {
                      const label = groupLabels[group];
                      return (
                        <span className="t3-tag" key={group}>
                          {label ? t(label) : group}{" "}
                          {formatNumber(score, lang, { style: "percent", maximumFractionDigits: 1 })}
                        </span>
                      );
                    })}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
