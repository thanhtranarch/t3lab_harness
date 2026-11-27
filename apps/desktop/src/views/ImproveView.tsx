import type { AgentProfile, Candidate, EvalCase, EvalRun, ImproveProposal, ModelInfo, PerfStats, ProfileVersion, ProviderAccount, ReasoningLevel } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

/** What a candidate changes compared with the current profile, in words. */
function changes(base: AgentProfile, p: AgentProfile): string[] {
  const out: string[] = [];
  if (p.model !== base.model || p.accountId !== base.accountId) out.push(`model ${p.model}`);
  if (p.reasoning !== base.reasoning) out.push(`reasoning ${p.reasoning}`);
  if (p.maxSteps !== base.maxSteps) out.push(`max ${p.maxSteps} turns`);
  if (p.toolResultChars !== base.toolResultChars) out.push(`tool results up to ${k(p.toolResultChars)} characters`);
  if (p.instructions.trim() !== base.instructions.trim()) out.push("new instructions");
  return out;
}

/** Polls a job until it stops running. */
function usePoll<T extends { status: string }>(load: () => Promise<T>, active: boolean, set: (v: T) => void) {
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load().then(set).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [active, load, set]);
}

function ProfileCard({ accounts, version, history, onSave, onUndo }: { accounts: ProviderAccount[]; version: ProfileVersion | null; history: ProfileVersion[]; onSave: (p: AgentProfile) => Promise<void>; onUndo: () => Promise<void> }) {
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
        <span className="t3-label">Agent profile{version ? `, version ${version.version}` : ""}</span>
        <span>
          {version && !edit && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setEdit(true)}>Edit</button>}
          {history.length > 1 && !edit && <button className="t3-btn t3-btn--sm" onClick={() => void onUndo()} title={`Back to version ${history[1]!.version}`}>Undo</button>}
        </span>
      </div>
      {!edit && p && (
        <dl className="props">
          <dt className="t3-label">Model</dt><dd className="t3-data">{accounts.find((a) => a.id === p.accountId)?.label ?? p.accountId}, {p.model}</dd>
          <dt className="t3-label">Reasoning</dt><dd className="t3-data">{p.reasoning}</dd>
          <dt className="t3-label">Max turns</dt><dd className="t3-data">{p.maxSteps}</dd>
          <dt className="t3-label">Tool results</dt><dd className="t3-data">up to {k(p.toolResultChars)} characters</dd>
          <dt className="t3-label">Instructions</dt><dd>{p.instructions.trim() ? <pre className="t3-data improve-pre">{p.instructions}</pre> : <span className="t3-faint">None</span>}</dd>
          <dt className="t3-label">Changed</dt><dd className="t3-data t3-faint">{new Date(version!.at).toLocaleString()}, {version!.source}</dd>
        </dl>
      )}
      {edit && (
        <div className="improve-form">
          {!version && <p className="t3-muted hint">Pick the provider and model the Assistant uses by default. Evals and the optimizer start from this profile.</p>}
          <label className="t3-field"><span className="t3-label">Provider</span>
            <select className="t3-select" value={draft.accountId} onChange={(e) => setDraft({ ...draft, accountId: e.target.value })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          <label className="t3-field"><span className="t3-label">Model</span>
            <select className="t3-select" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} disabled={!models.length}>
              {!models.length && <option value="">No models</option>}
              {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          </label>
          <label className="t3-field"><span className="t3-label">Reasoning</span>
            <select className="t3-select" value={draft.reasoning} onChange={(e) => setDraft({ ...draft, reasoning: e.target.value as ReasoningLevel })}>
              {["off", "low", "medium", "high"].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="t3-field"><span className="t3-label">Max turns</span>
            <input className="t3-input t3-data" type="number" min={1} max={64} value={draft.maxSteps} onChange={(e) => setDraft({ ...draft, maxSteps: Number(e.target.value) || 1 })} />
          </label>
          <label className="t3-field"><span className="t3-label">Tool result limit (characters)</span>
            <input className="t3-input t3-data" type="number" min={500} max={200000} step={500} value={draft.toolResultChars} onChange={(e) => setDraft({ ...draft, toolResultChars: Number(e.target.value) || 500 })} />
          </label>
          <label className="t3-field improve-wide"><span className="t3-label">Instructions (before the project instructions)</span>
            <textarea className="t3-textarea" rows={4} value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} />
          </label>
          {error && <p className="hint err" role="alert">{error}</p>}
          <div className="perm-actions">
            <button className="t3-btn t3-btn--sm" onClick={() => void save()} disabled={!draft.model}>Save profile</button>
            {version && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setEdit(false)}>Cancel</button>}
          </div>
        </div>
      )}
    </section>
  );
}

function SummaryCells({ c }: { c: Candidate }) {
  const s = c.summary;
  if (!s) return <td colSpan={4} className="t3-faint">Not measured yet</td>;
  return (
    <>
      <td className="n">{pct(s.accuracy)} <span className="t3-faint">({s.passed}/{s.cases})</span></td>
      <td className="n">{secs(s.avgMs)}</td>
      <td className="n">{k(s.tokensPerCase)}</td>
      <td className="n">{s.toolCallsPerCase}</td>
    </>
  );
}

function ProposalCard({ p, onApply, onDismiss, onCancel }: { p: ImproveProposal; onApply: (i: number) => void; onDismiss: () => void; onCancel: () => void }) {
  const base = p.baseline.profile;
  return (
    <section className="t3-card improve-card">
      <div className="ocr-head">
        <span className="t3-label">Proposal, {p.method === "model" ? "written by a model" : "built-in search"}</span>
        <span className={`t3-status ${p.status === "running" ? "t3-status--run" : p.status === "failed" ? "t3-status--err" : p.status === "ready" && p.best !== undefined ? "t3-status--ok" : "t3-status--ring"}`}>
          {p.status === "running" ? p.step ?? "Running" : p.status === "ready" ? (p.best === undefined ? "Nothing better found" : "Better settings found") : p.status}
        </span>
      </div>
      {p.error && <p className="hint err">{p.error}</p>}
      <table className="t3-table">
        <thead>
          <tr><th>Settings</th><th className="n">Accuracy</th><th className="n">Avg time</th><th className="n">Tokens per case</th><th className="n">Tool calls</th><th>Why</th><th /></tr>
        </thead>
        <tbody>
          <tr><td>Current</td><SummaryCells c={p.baseline} /><td className="t3-faint">-</td><td /></tr>
          {p.candidates.map((c, i) => (
            <tr key={i}>
              <td>{changes(base, c.profile).join(", ") || "same"} {p.best === i && <span className="t3-tag">Best</span>}</td>
              <SummaryCells c={c} />
              <td className="t3-muted improve-why">{c.rationale}</td>
              <td style={{ textAlign: "right" }}>
                {p.status === "ready" && c.summary && <button className={`t3-btn t3-btn--sm${p.best === i ? "" : " t3-btn--ghost"}`} onClick={() => onApply(i)}>Apply</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="perm-actions">
        {p.status === "running" ? <button className="t3-btn t3-btn--sm" onClick={onCancel}>Stop</button> : p.status === "ready" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onDismiss}>Dismiss</button>}
        <span className="t3-faint hint">A candidate wins only if it is at least as accurate as the current profile. Applying changes the Assistant's defaults; Undo goes back.</span>
      </div>
    </section>
  );
}

function EvalTable({ run, cases }: { run: EvalRun; cases: EvalCase[] }) {
  return (
    <>
      <p className="t3-muted hint">
        {run.status === "running" ? `Running case ${run.results.length + 1} of ${cases.length}…` : `${run.status === "done" ? "Done" : run.status}.`}
        {run.summary && ` Accuracy ${pct(run.summary.accuracy)}, ${run.summary.passed} of ${run.summary.cases} passed, ${secs(run.summary.avgMs)} and ${k(run.summary.tokensPerCase)} tokens per case.`}
        {run.error && ` ${run.error}`}
      </p>
      <table className="t3-table">
        <thead><tr><th>Case</th><th className="n">Score</th><th className="n">Time</th><th className="n">Tokens</th><th className="n">Tools</th><th>Failed checks</th></tr></thead>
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
  return (
    <>
      <p className="t3-muted hint">{stats.runs} runs since {new Date(stats.since).toLocaleDateString()}.</p>
      <table className="t3-table">
        <thead><tr><th>Model or agent</th><th className="n">Runs</th><th className="n">Avg time</th><th className="n">p95</th><th className="n">Tokens in per run</th><th className="n">Tokens out per run</th><th className="n">Queue wait</th><th className="n">First token</th><th className="n">Tokens/s</th><th className="n">Failed</th></tr></thead>
        <tbody>
          {stats.models.map((r) => (
            <tr key={r.key}><td className="t3-data">{r.key}</td><td className="n">{r.runs}</td><td className="n">{secs(r.avgMs)}</td><td className="n">{secs(r.p95Ms)}</td><td className="n">{k(r.tokensIn)}</td><td className="n">{k(r.tokensOut)}</td><td className="n">{r.queuedMs !== undefined ? secs(r.queuedMs) : "–"}</td><td className="n">{r.ttftMs !== undefined ? secs(r.ttftMs) : "–"}</td><td className="n">{r.tokensPerSec ?? "–"}</td><td className="n">{r.errors}</td></tr>
          ))}
        </tbody>
      </table>
      <table className="t3-table improve-gap">
        <thead><tr><th>Tool</th><th className="n">Calls</th><th className="n">Avg time</th><th className="n">p95</th><th className="n">Errors</th></tr></thead>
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
  const core = useCore();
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
  usePoll(loadProposal, proposal?.status === "running", setProposal);

  const act = (f: () => Promise<unknown>) => {
    setError(undefined);
    f().catch((e: Error) => setError(e.message));
  };
  const current = profile?.current ?? null;

  return (
    <main className="main-span t3-tile scroll-view" aria-label="Improve">
      <h1 className="t3-display">Improve</h1>
      <p className="t3-muted lead">
        The Assistant is tested on a set of BIM questions and measured in real use. The optimizer tries other settings (instructions, model, reasoning, limits), measures each, and proposes the best. It never changes anything until you press Apply, and Undo always goes back.
      </p>
      {error && <div className="run-error notice" role="alert">{error}</div>}

      {profile && accounts.length > 0 && (
        <ProfileCard accounts={accounts} version={current} history={profile.history} onSave={async (p) => { await core.call("improve.setProfile", { profile: p }); await loadProfile(); }} onUndo={async () => { await core.call("improve.undo", {}); await loadProfile(); }} />
      )}

      <h2 className="t3-title section">Find better settings</h2>
      <div className="improve-row">
        <label className="t3-field"><span className="t3-label">Optimizer</span>
          <select className="t3-select" value={optimizer} onChange={(e) => setOptimizer(e.target.value)}>
            <option value="">Built-in search (no model, no cost)</option>
            {accounts.filter((a) => a.kind !== "mock").map((a) => <option key={a.id} value={a.id}>Model from {a.label}</option>)}
          </select>
        </label>
        {optimizer && (
          <label className="t3-field"><span className="t3-label">Optimizer model</span>
            <select className="t3-select" value={optModel} onChange={(e) => setOptModel(e.target.value)}>
              {optModels.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          </label>
        )}
        <label className="t3-field"><span className="t3-label">Candidates</span>
          <select className="t3-select" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button
          className="t3-btn t3-btn--primary"
          disabled={!current || proposal?.status === "running"}
          onClick={() => act(async () => setProposal(await core.call("improve.optimize", { candidates: count, ...(optimizer && optModel ? { optimizer: { accountId: optimizer, model: optModel } } : {}) })))}
        >
          Find better settings
        </button>
      </div>
      <p className="t3-faint hint improve-gap">
        Each candidate runs the whole eval set ({cases.length} questions) with the profile's model, so {count + 1} runs in all. With a cloud model this costs tokens; with Ollama it takes time.
      </p>
      {proposal && (
        <ProposalCard
          p={proposal}
          onApply={(i) => act(async () => { await core.call("improve.apply", { proposalId: proposal.id, candidate: i }); setProposal(await core.call("improve.proposal", { id: proposal.id })); await loadProfile(); })}
          onDismiss={() => act(async () => setProposal(await core.call("improve.dismiss", { proposalId: proposal.id })))}
          onCancel={() => act(async () => { await core.call("improve.cancel", { id: proposal.id }); })}
        />
      )}

      <h2 className="t3-title section">Eval set</h2>
      <p className="t3-muted lead">
        {cases.length} questions on a small sample project (a drawing set, specifications in English and Vietnamese, a list of sheet numbers), checked without a model as judge. Write tools are always refused during evals.
      </p>
      <div className="improve-row">
        <button className="t3-btn" disabled={!current || run?.status === "running"} onClick={() => act(async () => setRun(await core.call("improve.runEvals", {})))}>Run the eval set</button>
        {run?.status === "running" && <button className="t3-btn t3-btn--ghost" onClick={() => act(async () => { await core.call("improve.cancel", { id: run.id }); })}>Stop</button>}
      </div>
      {run && <EvalTable run={run} cases={cases} />}

      <h2 className="t3-title section">Real use</h2>
      <div className="improve-row">
        <label className="t3-field"><span className="t3-label">Period</span>
          <select className="t3-select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </label>
      </div>
      {stats && <PerfTables stats={stats} />}
    </main>
  );
}
