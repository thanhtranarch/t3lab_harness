import { HARNESS_MEASURE_RUNS, formatCost, type HarnessChange, type HarnessEstimate, type HarnessMeasure, type ImproveProposal, type ModelInfo, type ProviderAccount } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { Info } from "./Sections";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length);
const k = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

/** What it costs, in one line, before anything runs. */
export function EstimateLine({ e }: { e: HarnessEstimate }) {
  const t = useT();
  const cost = e.local ? t("hx.local") : e.cost ? t("hx.about", { v: formatCost(e.cost.value, e.cost.currency) }) : t("hx.noPrice");
  return <p className="t3-muted hint">{t("hx.runs", { n: e.runs, w: e.writerRequests })} · {e.tokens === null ? t("hx.unknown") : t("hx.tokens", { n: k(e.tokens) })} · {cost}</p>;
}

/** Starts "Improve the harness" (HX05): who writes the changes, the token limit, one button. */
export function HarnessStart({ accounts, ready, busy, onStart }: {
  accounts: ProviderAccount[];
  /** There is a saved profile. */
  ready: boolean;
  busy: boolean;
  onStart: (o: { writer?: { accountId: string; model: string }; maxTokens: number }) => void;
}) {
  const t = useT();
  const core = useCore();
  const [account, setAccount] = useState("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState("");
  const [estimate, setEstimate] = useState<HarnessEstimate>();
  const [limit, setLimit] = useState("");
  const [error, setError] = useState<string>();
  useEffect(() => {
    setModels([]);
    setModel("");
    if (!account) return;
    let live = true;
    core.call("provider.models", { accountId: account }).then((m) => {
      if (!live) return;
      setModels(m);
      setModel(m[0]?.id ?? "");
    }, () => {});
    return () => void (live = false);
  }, [core, account]);
  const writer = account && model ? { accountId: account, model } : undefined;
  useEffect(() => {
    if (!ready || busy || (account && !model)) return;
    core.call("improve.harnessEstimate", writer ? { writer } : {}).then((e) => {
      setEstimate(e);
      setError(undefined);
    }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [core, ready, busy, account, model]);
  const max = Number(limit) * 1000 || estimate?.maxTokens;

  return (
    <section className="t3-card improve-card" aria-label={t("hx.title")}>
      <div className="ocr-head"><span className="t3-label">{t("hx.title")}</span><Info text={t("hx.how")} /></div>
      <div className="improve-row">
        <label className="t3-field"><span className="t3-label">{t("hx.writer")}</span>
          <select className="t3-select" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">{t("hx.sameModel")}</option>
            {accounts.filter((a) => a.kind !== "mock" && a.kind !== "chatgpt-plan").map((a) => <option key={a.id} value={a.id}>{t("imp.modelFrom", { name: a.label })}</option>)}
          </select>
        </label>
        {account && (
          <label className="t3-field"><span className="t3-label">{t("common.model")}</span>
            <select className="t3-select" value={model} onChange={(e) => setModel(e.target.value)}>
              {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          </label>
        )}
        <label className="t3-field"><span className="t3-label">{t("hx.limit")}</span>
          <input className="t3-input t3-data" type="number" min={10} step={50} value={limit} placeholder={estimate ? String(Math.round(estimate.maxTokens / 1000)) : ""} onChange={(e) => setLimit(e.target.value)} />
        </label>
        <button className="t3-btn" disabled={!ready || busy || !max || max < 10_000 || (!!account && !model)} onClick={() => onStart({ ...(writer ? { writer } : {}), maxTokens: Math.round(max!) })}>{t("hx.start")}</button>
      </div>
      {!ready ? <p className="t3-muted hint">{t("imp.saveFirstShort")}</p> : estimate && <EstimateLine e={estimate} />}
      {error && <p className="hint err" role="alert">{error}</p>}
    </section>
  );
}

const DECISION: Record<NonNullable<HarnessChange["decision"]>, [string, MessageKey]> = {
  kept: ["t3-status--ok", "hx.kept"],
  revised: ["t3-status--ok", "hx.revised"],
  dropped: ["t3-status--ring", "hx.dropped"],
};
const VERDICT: Record<"better" | "same" | "worse", MessageKey> = { better: "hx.better", same: "hx.sameV", worse: "hx.worse" };

/** The diff per component with its evidence, and the repeated measurement on the hidden part. */
export function HarnessChanges({ p, onMeasure, onStop }: { p: ImproveProposal; onMeasure: () => void; onStop: () => void }) {
  const t = useT();
  const h = p.harness;
  if (!h) return null;
  const inPlay = h.changes.filter((c) => c.decision !== "dropped");
  const dropped = h.changes.filter((c) => c.decision === "dropped");
  const row = (c: HarnessChange) => (
    <li key={c.id} className="hx-change">
      <p>
        <b className="t3-data">{c.component === "instructions" ? t("chat.instructions") : c.component.slice(5)}</b>{" "}
        {c.decision && <span className={`t3-status ${DECISION[c.decision][0]}`}>{t(DECISION[c.decision][1])}</span>}
      </p>
      {c.replaces && <pre className="t3-data improve-pre hx-del">− {c.replaces}</pre>}
      {c.text && <pre className="t3-data improve-pre hx-add">+ {c.text}</pre>}
      <p className="t3-muted hint">{c.why || c.reason}</p>
      {c.decision !== "dropped" && !!c.evidence?.length && (
        <details>
          <summary className="t3-muted">{t("hx.evidence", { n: c.evidence.length })}</summary>
          <ul>{c.evidence.map((e) => <li key={e.id} className="hint"><b>{t(VERDICT[e.verdict])}</b> {e.caseId}: {e.fault}<br /><span className="t3-data t3-faint">{e.line}</span></li>)}</ul>
        </details>
      )}
    </li>
  );
  const canMeasure = !!p.candidates[0]?.summary && p.status !== "running" && h.measure?.status !== "running";
  return (
    <div className="hx-changes">
      {p.status !== "running" && !h.changes.length && !p.error && <p className="t3-muted">{t("hx.none")}</p>}
      {inPlay.length > 0 && <ul>{inPlay.map(row)}</ul>}
      {dropped.length > 0 && <details><summary className="t3-muted">{t("hx.droppedN", { n: dropped.length })}</summary><ul>{dropped.map(row)}</ul></details>}
      {p.status !== "running" && <p className="t3-faint hint">{t("hx.spent", { n: k(h.spentTokens), max: k(h.maxTokens) })}</p>}
      {h.measure && <MeasureLine m={h.measure} />}
      <div className="perm-actions">
        {canMeasure && <button className="t3-btn t3-btn--sm" onClick={onMeasure}>{t("hx.measure", { n: HARNESS_MEASURE_RUNS })}</button>}
        {h.measure?.status === "running" && <button className="t3-btn t3-btn--sm" onClick={onStop}>{t("common.stop")}</button>}
        {canMeasure && <Info text={t("hx.measureHow")} />}
      </div>
    </div>
  );
}

export function MeasureLine({ m }: { m: HarnessMeasure }) {
  const t = useT();
  if (m.status === "running") return <p className="t3-muted hint">{t("hx.measuring", { n: m.base.length + m.bundle.length, total: 2 * m.runs })}</p>;
  if (m.status === "failed") return <p className="hint err" role="alert">{m.error}</p>;
  if (!m.base.length || !m.bundle.length) return null;
  const list = (xs: number[]) => xs.map(pct).join(", ");
  return <p>{t("hx.measured", { a: pct(mean(m.base)), b: pct(mean(m.bundle)) })} <span className="t3-faint t3-data">({list(m.base)} → {list(m.bundle)})</span></p>;
}
