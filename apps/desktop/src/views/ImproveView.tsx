import type { AgentProfile, Candidate, EvalCase, EvalRun, ImproveProposal, ModelInfo, PerfStats, ProfileVersion, ProviderAccount, ReasoningLevel } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import { HARNESS_MEASURE_RUNS } from "@t3lab/protocol";
import { HarnessChanges, HarnessStart } from "./HarnessPanel";
import { RouterPanel } from "./RouterPanel";
import { ScorecardPanel } from "./ScorecardPanel";
import { useLabs } from "../core/labs";
import { SideNav } from "./Sections";
import { ViewBody, ViewHeader, ViewShell, ViewSplit } from "./ViewShell";
import { formatDate, formatDateTime, useT, t } from "../i18n";
import { Info } from "./Sections";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

/** What a candidate changes compared with the current profile, in words. */
function changes(base: AgentProfile, p: AgentProfile): string[] {
  const out: string[] = [];
  if (p.model !== base.model || p.accountId !== base.accountId) out.push(t("imp.chModel", { model: p.model }));
  if (p.reasoning !== base.reasoning) out.push(t("imp.chReasoning", { level: p.reasoning }));
  if (p.maxSteps !== base.maxSteps) out.push(t("imp.chMax", { n: p.maxSteps }));
  if (p.toolResultChars !== base.toolResultChars) out.push(t("imp.chTool", { n: k(p.toolResultChars) }));
  if (p.instructions.trim() !== base.instructions.trim()) out.push(t("imp.chInstr"));
  if (JSON.stringify(p.toolGuidance ?? {}) !== JSON.stringify(base.toolGuidance ?? {})) out.push(t("hx.chGuidance"));
  return out;
}

/** Polls a job until it stops running. */
function usePoll<T extends { status: string }>(load: () => Promise<T>, active: boolean, set: (v: T) => void) {
  useActiveInterval(() => void load().then(set).catch(() => {}), 1000, active);
}

function ProfileCard({ accounts, version, history, onSave, onUndo }: { accounts: ProviderAccount[]; version: ProfileVersion | null; history: ProfileVersion[]; onSave: (p: AgentProfile) => Promise<void>; onUndo: () => Promise<void> }) {
  const t = useT();
  const core = useCore();
  const [edit, setEdit] = useState(!version);
  const [draft, setDraft] = useState<AgentProfile>(version?.profile ?? { accountId: accounts[0]?.id ?? "", model: "", reasoning: "off", instructions: "", maxSteps: 16, toolResultChars: 50_000 });
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (version) setDraft(version.profile);
  }, [version]);
  useEffect(() => {
    if (!draft.accountId) return;
    core.call("provider.models", { accountId: draft.accountId }).then((m) => {
      setModels(m);
      setDraft((d) => (m.some((x) => x.id === d.model) ? d : { ...d, model: m[0]?.id ?? "" }));
    }, () => setModels([]));
  }, [core, draft.accountId]);

  const save = () => onSave(draft).then(() => setEdit(false), (e: Error) => setError(e.message));
  const p = version?.profile;

  return (
    <section className="t3-card improve-card">
      <div className="ocr-head">
        <span className="t3-label" title={t("imp.pickHint")}>{t("imp.profile")}{version ? `, ${t("imp.versionN", { n: version.version })}` : ""}</span>
        <span>
          {version && !edit && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setEdit(true)}>{t("common.edit")}</button>}
          {history.length > 1 && !edit && <button className="t3-btn t3-btn--sm" onClick={() => void onUndo()} title={t("imp.backTo", { n: history[1]!.version })}>{t("cs.undo")}</button>}
        </span>
      </div>
      {!edit && p && (
        <dl className="props">
          <dt className="t3-label">{t("common.model")}</dt><dd className="t3-data">{accounts.find((a) => a.id === p.accountId)?.label ?? p.accountId}, {p.model}</dd>
          <dt className="t3-label">{t("chat.reasoning")}</dt><dd className="t3-data">{p.reasoning}</dd>
          <dt className="t3-label">{t("imp.maxTurns")}</dt><dd className="t3-data">{p.maxSteps}</dd>
          <dt className="t3-label">{t("ctx.bToolResults")}</dt><dd className="t3-data">{t("imp.upTo", { n: k(p.toolResultChars) })}</dd>
          <dt className="t3-label">{t("chat.instructions")}</dt><dd>{p.instructions.trim() ? <pre className="t3-data improve-pre">{p.instructions}</pre> : <span className="t3-faint">{t("common.none")}</span>}</dd>
          {p.toolGuidance && <><dt className="t3-label">{t("hx.guidance")}</dt><dd><pre className="t3-data improve-pre">{Object.entries(p.toolGuidance).map(([tool, text]) => `${tool}: ${text}`).join("\n")}</pre></dd></>}
          <dt className="t3-label">{t("imp.changed")}</dt><dd className="t3-data t3-faint">{formatDateTime(version!.at)}, {version!.source}</dd>
        </dl>
      )}
      {edit && (
        <div className="improve-form">
          <label className="t3-field"><span className="t3-label">{t("common.provider")}</span>
            <select className="t3-select" value={draft.accountId} onChange={(e) => setDraft({ ...draft, accountId: e.target.value })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          <label className="t3-field"><span className="t3-label">{t("common.model")}</span>
            <select className="t3-select" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} disabled={!models.length}>
              {!models.length && <option value="">{t("imp.noModels")}</option>}
              {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          </label>
          <label className="t3-field"><span className="t3-label">{t("chat.reasoning")}</span>
            <select className="t3-select" value={draft.reasoning} onChange={(e) => setDraft({ ...draft, reasoning: e.target.value as ReasoningLevel })}>
              {["off", "low", "medium", "high"].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="t3-field"><span className="t3-label">{t("imp.maxTurns")}</span>
            <input className="t3-input t3-data" type="number" min={1} max={64} value={draft.maxSteps} onChange={(e) => setDraft({ ...draft, maxSteps: Number(e.target.value) || 1 })} />
          </label>
          <label className="t3-field"><span className="t3-label">{t("imp.toolLimit")}</span>
            <input className="t3-input t3-data" type="number" min={500} max={200000} step={500} value={draft.toolResultChars} onChange={(e) => setDraft({ ...draft, toolResultChars: Number(e.target.value) || 500 })} />
          </label>
          <label className="t3-field improve-wide"><span className="t3-label">{t("imp.instrBefore")}</span>
            <textarea className="t3-textarea" rows={4} value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} />
          </label>
          {error && <p className="hint err" role="alert">{error}</p>}
          <div className="perm-actions">
            <button className="t3-btn t3-btn--sm" onClick={() => void save()} disabled={!draft.model}>{t("imp.saveProfile")}</button>
            {version && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setEdit(false)}>{t("common.cancel")}</button>}
          </div>
        </div>
      )}
    </section>
  );
}

function SummaryCells({ c }: { c: Candidate }) {
  const t = useT();
  const s = c.summary;
  if (!s) return <td colSpan={5} className="t3-faint">{t("imp.notMeasured")}</td>;
  return (
    <>
      <td className="n">{pct(s.accuracy)} <span className="t3-faint">({s.passed}/{s.cases})</span></td>
      <td className="n">{c.check ? pct(c.check.accuracy) : "–"}</td>
      <td className="n">{secs(s.avgMs)}</td>
      <td className="n">{k(s.tokensPerCase)}</td>
      <td className="n">{s.toolCallsPerCase}</td>
    </>
  );
}

function ProposalCard({ p, onApply, onDismiss, onCancel, onMeasure }: { p: ImproveProposal; onMeasure: () => void; onApply: (i: number) => void; onDismiss: () => void; onCancel: () => void }) {
  const t = useT();
  const base = p.baseline.profile;
  return (
    <section className="t3-card improve-card">
      <div className="ocr-head">
        <span className="t3-label">{t("imp.proposal", { method: p.method === "harness" ? t("hx.method") : p.method === "model" ? t("imp.byModel") : t("imp.builtin") })}</span>
        <span className={`t3-status ${p.status === "running" ? "t3-status--run" : p.status === "failed" ? "t3-status--err" : p.status === "ready" && p.best !== undefined ? "t3-status--ok" : "t3-status--ring"}`}>
          {p.status === "running" ? p.step ?? t("common.running") : p.status === "ready" ? (p.best === undefined ? t("imp.nothingBetter") : t("imp.better")) : p.status}
        </span>
      </div>
      {p.error && <p className="hint err">{p.error}</p>}
      <table className="t3-table">
        <thead>
          <tr><th>{t("imp.settings")}</th><th className="n">{t("imp.accuracy")}</th><th className="n" title={t("hx.hiddenHint")}>{t("hx.hidden")}</th><th className="n">{t("imp.avgTime")}</th><th className="n">{t("imp.tokensPerCase")}</th><th className="n">{t("imp.toolCalls")}</th><th>{t("imp.why")}</th><th /></tr>
        </thead>
        <tbody>
          <tr><td>{t("imp.current")}</td><SummaryCells c={p.baseline} /><td className="t3-faint">-</td><td /></tr>
          {p.candidates.map((c, i) => (
            <tr key={i}>
              <td>{changes(base, c.profile).join(", ") || t("imp.same")} {p.best === i && <span className="t3-tag">{t("imp.best")}</span>}</td>
              <SummaryCells c={c} />
              <td className="t3-muted improve-why">{c.rationale}</td>
              <td style={{ textAlign: "right" }}>
                {p.status === "ready" && c.summary && <button className={`t3-btn t3-btn--sm${p.best === i ? "" : " t3-btn--ghost"}`} onClick={() => onApply(i)}>{t("common.apply")}</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <HarnessChanges p={p} onMeasure={onMeasure} onStop={onCancel} />
      <div className="perm-actions">
        {p.status === "running" ? <button className="t3-btn t3-btn--sm" onClick={onCancel}>{t("common.stop")}</button> : p.status === "ready" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onDismiss}>{t("imp.dismiss")}</button>}
        <Info text={t("imp.winHint")} />
      </div>
    </section>
  );
}

function EvalTable({ run, cases }: { run: EvalRun; cases: EvalCase[] }) {
  const t = useT();
  return (
    <>
      <p className="t3-muted hint">
        {run.status === "running" ? t("imp.runningCase", { n: run.results.length + 1, total: cases.length }) : `${run.status === "done" ? t("common.done") : run.status}.`}
        {run.summary && ` ${t("imp.evalSummary", { acc: pct(run.summary.accuracy), passed: run.summary.passed, cases: run.summary.cases, time: secs(run.summary.avgMs), tokens: k(run.summary.tokensPerCase) })}`}
        {run.error && ` ${run.error}`}
      </p>
      <table className="t3-table">
        <thead><tr><th>{t("imp.case")}</th><th className="n">{t("vm.score")}</th><th className="n">{t("run.time")}</th><th className="n">{t("summary.tokens")}</th><th className="n">{t("run.tools")}</th><th>{t("imp.failedChecks")}</th></tr></thead>
        <tbody>
          {run.results.map((r) => (
            <tr key={r.caseId}>
              <td>
                <details>
                  <summary>{cases.find((c) => c.id === r.caseId)?.title ?? r.caseId}</summary>
                  <pre className="t3-data improve-pre">{r.error ?? r.answer}</pre>
                </details>
              </td>
              <td className="n"><span className={`t3-status ${r.score === 1 ? "t3-status--ok" : r.score > 0 ? "t3-status--warn" : "t3-status--err"}`}>{pct(r.score)}</span></td>
              <td className="n">{secs(r.durationMs)}</td>
              <td className="n">{k(r.tokensIn + r.tokensOut)}</td>
              <td className="n">{r.toolCalls}</td>
              <td className="t3-muted">{r.checks.filter((c) => !c.ok).map((c) => c.label).join("; ") || "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function PerfTables({ stats }: { stats: PerfStats }) {
  const t = useT();
  return (
    <>
      <p className="t3-muted hint">{t("imp.runsSince", { n: stats.runs, date: formatDate(stats.since) })}</p>
      {stats.learning && (
        <p className="t3-muted hint"><span className="t3-label">{t("learn.realUse")}</span> {t("learn.realUseRow", { reviews: stats.learning.reviews, in: k(stats.learning.tokensIn), out: k(stats.learning.tokensOut), memories: stats.learning.memories, skills: stats.learning.skills })}{stats.learning.local ? ` ${t("learn.realUseLocal", { n: stats.learning.local })}` : ""}</p>
      )}
      <table className="t3-table">
        <thead><tr><th>{t("imp.modelOrAgent")}</th><th className="n">{t("imp.runs")}</th><th className="n">{t("imp.avgTime")}</th><th className="n">p95</th><th className="n">{t("imp.tokIn")}</th><th className="n">{t("imp.tokOut")}</th><th className="n">{t("imp.queueWait")}</th><th className="n">{t("imp.firstToken")}</th><th className="n">{t("imp.tps")}</th><th className="n">{t("common.failed")}</th></tr></thead>
        <tbody>
          {stats.models.map((r) => (
            <tr key={r.key}><td className="t3-data">{r.key}</td><td className="n">{r.runs}</td><td className="n">{secs(r.avgMs)}</td><td className="n">{secs(r.p95Ms)}</td><td className="n">{k(r.tokensIn)}</td><td className="n">{k(r.tokensOut)}</td><td className="n">{r.queuedMs !== undefined ? secs(r.queuedMs) : "–"}</td><td className="n">{r.ttftMs !== undefined ? secs(r.ttftMs) : "–"}</td><td className="n">{r.tokensPerSec ?? "–"}</td><td className="n">{r.errors}</td></tr>
          ))}
        </tbody>
      </table>
      <table className="t3-table improve-gap">
        <thead><tr><th>{t("imp.tool")}</th><th className="n">{t("imp.calls")}</th><th className="n">{t("imp.avgTime")}</th><th className="n">p95</th><th className="n">{t("imp.errors")}</th></tr></thead>
        <tbody>
          {stats.tools.map((r) => (
            <tr key={r.key}><td className="t3-data">{r.key}</td><td className="n">{r.runs}</td><td className="n">{secs(r.avgMs)}</td><td className="n">{secs(r.p95Ms)}</td><td className="n">{r.errors}</td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * Self-improvement: the agent profile, the eval set, the optimizer and numbers from
 * real use. Nothing changes the Assistant until the user presses Apply (or saves).
 */
export function ImproveView() {
  const t = useT();
  const core = useCore();
  const [picked, setTab] = useState<"tune" | "evals" | "router" | "skills" | "use">("tune");
  /** Settings → Features: the Router tab shows only when it is on. The routing table still applies. */
  const labs = useLabs("router");
  const tab = picked === "router" && !labs ? "tune" : picked;
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [profile, setProfile] = useState<{ current: ProfileVersion | null; history: ProfileVersion[] }>();
  const [cases, setCases] = useState<EvalCase[]>([]);
  const [run, setRun] = useState<EvalRun>();
  const [proposal, setProposal] = useState<ImproveProposal>();
  const [stats, setStats] = useState<PerfStats>();
  const [days, setDays] = useState(30);
  const [optimizer, setOptimizer] = useState("");
  const [optModels, setOptModels] = useState<ModelInfo[]>([]);
  const [optModel, setOptModel] = useState("");
  const [count, setCount] = useState(4);
  const [error, setError] = useState<string>();

  const loadProfile = useCallback(() => core.call("improve.profile", {}).then(setProfile).catch(() => {}), [core]);
  useEffect(() => {
    void loadProfile();
    core.call("providers.list", {}).then(setAccounts).catch(() => {});
    core.call("improve.cases", {}).then(setCases).catch(() => {});
    core.call("improve.proposals", {}).then((ps) => ps[0] && setProposal(ps[0])).catch(() => {});
  }, [core, loadProfile]);
  useEffect(() => {
    core.call("perf.stats", { days }).then(setStats).catch(() => {});
  }, [core, days]);
  useEffect(() => {
    setOptModels([]);
    setOptModel("");
    if (!optimizer) return;
    core.call("provider.models", { accountId: optimizer }).then((m) => {
      setOptModels(m);
      setOptModel(m[0]?.id ?? "");
    }, () => {});
  }, [core, optimizer]);

  const loadRun = useCallback(() => core.call("improve.evalRun", { id: run!.id }), [core, run?.id]);
  usePoll(loadRun, run?.status === "running", setRun);
  const loadProposal = useCallback(() => core.call("improve.proposal", { id: proposal!.id }), [core, proposal?.id]);
  usePoll(loadProposal, proposal?.status === "running" || proposal?.harness?.measure?.status === "running", setProposal);

  const act = (f: () => Promise<unknown>) => {
    setError(undefined);
    f().catch((e: Error) => setError(e.message));
  };
  const current = profile?.current ?? null;

  return (
    <ViewShell
      view="improve" label={t("app.railImprove")}
      side={<SideNav title={t("app.railImprove")} current={tab} onPick={(id) => setTab(id as typeof picked)}
        items={[
          { id: "tune", label: t("imp.findBetter"), ...(proposal?.status === "running" ? { meta: t("common.running"), status: "run" as const } : {}) },
          { id: "evals", label: t("imp.evalSet"), meta: <span className="t3-data">{cases.length || ""}</span> },
          ...(labs ? [{ id: "router", label: t("route.title") }] : []),
          { id: "skills", label: t("imp.scTitle") },
          { id: "use", label: t("imp.realUse") },
        ]} />}
    >
      <ViewHeader
        title={tab === "tune" ? t("imp.findBetter") : tab === "evals" ? t("imp.evalSet") : tab === "router" ? t("route.title") : tab === "skills" ? t("imp.scTitle") : t("imp.realUse")}
        lead={tab === "evals" ? t("imp.evalLead", { n: cases.length }) : t("imp.lead")}
      />
      <ViewBody>
      {error && <div className="run-error notice" role="alert">{error}</div>}

      {tab === "tune" && <ViewSplit kind="aside">
      <div className="improve-stack">
      <section className="t3-card improve-card" aria-label={t("imp.findBetter")}>
      <div className="improve-row">
        <label className="t3-field"><span className="t3-label">{t("imp.optimizer")}</span>
          <select className="t3-select" value={optimizer} onChange={(e) => setOptimizer(e.target.value)}>
            <option value="">{t("imp.builtinOpt")}</option>
            {accounts.filter((a) => a.kind !== "mock").map((a) => <option key={a.id} value={a.id}>{t("imp.modelFrom", { name: a.label })}</option>)}
          </select>
        </label>
        {optimizer && (
          <label className="t3-field"><span className="t3-label">{t("imp.optModel")}</span>
            <select className="t3-select" value={optModel} onChange={(e) => setOptModel(e.target.value)}>
              {optModels.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          </label>
        )}
        <label className="t3-field"><span className="t3-label">{t("imp.candidates")}</span>
          <select className="t3-select" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button
          className="t3-btn t3-btn--primary"
          disabled={!current || proposal?.status === "running"}
          title={current ? t("imp.costHint", { n: cases.length, runs: count + 1 }) : t("nav.saveProfileFirst")}
          onClick={() => act(async () => setProposal(await core.call("improve.optimize", { candidates: count, ...(optimizer && optModel ? { optimizer: { accountId: optimizer, model: optModel } } : {}) })))}
        >
          <i className="codicon codicon-play" aria-hidden="true" /> {t("imp.runSearch")}
        </button>
      </div>
      <p className="t3-faint hint improve-cost" title={t("imp.costHint", { n: cases.length, runs: count + 1 })}>
        {current ? t("imp.runsShort", { runs: count + 1, n: cases.length }) : t("imp.saveFirstShort")}
      </p>
      </section>
      <HarnessStart accounts={accounts} ready={!!current} busy={proposal?.status === "running" || proposal?.harness?.measure?.status === "running"} onStart={(o) => act(async () => setProposal(await core.call("improve.harness", o)))} />
      {proposal && (
        <ProposalCard
          p={proposal}
          onMeasure={() => act(async () => setProposal(await core.call("improve.measureHarness", { proposalId: proposal.id, runs: HARNESS_MEASURE_RUNS })))}
          onApply={(i) => act(async () => { await core.call("improve.apply", { proposalId: proposal.id, candidate: i }); setProposal(await core.call("improve.proposal", { id: proposal.id })); await loadProfile(); })}
          onDismiss={() => act(async () => setProposal(await core.call("improve.dismiss", { proposalId: proposal.id })))}
          onCancel={() => act(async () => { await core.call("improve.cancel", { id: proposal.id }); })}
        />
      )}
      </div>
      <div>
      {profile && accounts.length > 0 && (
        <ProfileCard accounts={accounts} version={current} history={profile.history} onSave={async (p) => { await core.call("improve.setProfile", { profile: p }); await loadProfile(); }} onUndo={async () => { await core.call("improve.undo", {}); await loadProfile(); }} />
      )}
      </div>
      </ViewSplit>}

      {tab === "evals" && <>
      <div className="improve-row">
        <button className="t3-btn" disabled={!current || run?.status === "running"} onClick={() => act(async () => setRun(await core.call("improve.runEvals", {})))}>{t("imp.runEval")}</button>
        {run?.status === "running" && <button className="t3-btn t3-btn--ghost" onClick={() => act(async () => { await core.call("improve.cancel", { id: run.id }); })}>{t("common.stop")}</button>}
      </div>
      {run && <EvalTable run={run} cases={cases} />}

      </>}

      {tab === "router" && <RouterPanel accounts={accounts} evalCases={cases.length} />}

      {tab === "skills" && <ScorecardPanel />}

      {tab === "use" && <>
      <div className="improve-row">
        <label className="t3-field"><span className="t3-label">{t("imp.period")}</span>
          <select className="t3-select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 30, 90].map((d) => <option key={d} value={d}>{t("imp.lastDays", { n: d })}</option>)}
          </select>
        </label>
      </div>
      {stats && <PerfTables stats={stats} />}
      </>}
      </ViewBody>
    </ViewShell>
  );
}
