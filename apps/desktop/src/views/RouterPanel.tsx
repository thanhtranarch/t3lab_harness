import { ROUTE_TAGS, formatCost, routeKey, routeLabel, type AutoModelSettings, type AutoModelStats, type LearnedRow, type AgentDescriptor, type ModelInfo, type ProviderAccount, type RouteScore, type RouteTag, type RouteTarget, type RoutingEval, type RoutingTable } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import { usePolicy } from "../core/policy";
import { formatDateTime, useT, type MessageKey } from "../i18n";
import { Lead } from "./Sections";
import { AutoStats, PoolPicker, useModelLists } from "./AutoPool";
import { DOT } from "./Dots";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const tagKey = (tag: string) => `route.tag_${tag}` as MessageKey;

/** Agent router (P1): compare targets on the BIM evals per task, then accept the proposed table. */
export function RouterPanel({ accounts, evalCases }: { accounts: ProviderAccount[]; evalCases: number }) {
  const t = useT();
  const core = useCore();
  const [table, setTable] = useState<RoutingTable>({ routes: {} });
  const [ev, setEv] = useState<RoutingEval>();
  const [targets, setTargets] = useState<RouteTarget[]>([]);
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [accountId, setAccountId] = useState("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState("");
  const [agentId, setAgentId] = useState("");
  const [error, setError] = useState<string>();
  const [currency, setCurrency] = useState("USD");

  const load = useCallback(async () => {
    void core.call("prices.get", {}).then((p) => setCurrency(p.currency)).catch(() => {});
    const r = await core.call("routing.get", {});
    setTable(r.table);
    if (r.latest) setEv(r.latest);
  }, [core]);
  useEffect(() => {
    void load().catch(() => {});
    core.call("agents.list", {}).then((a) => setAgents(a.filter((x) => x.id !== "native" && x.status === "ready"))).catch(() => {});
  }, [core, load]);
  useEffect(() => {
    if (!accountId && accounts[0]) setAccountId(accounts[0].id);
  }, [accounts, accountId]);
  useEffect(() => {
    if (!accountId) return;
    core.call("provider.models", { accountId }).then((m) => { setModels(m); setModel(m[0]?.id ?? ""); }, () => setModels([]));
  }, [core, accountId]);
  useEffect(() => {
    if (!agentId && agents[0]) setAgentId(agents[0].id);
  }, [agents, agentId]);
  // Poll while a comparison runs.
  useActiveInterval(() => ev && void core.call("routing.eval", { id: ev.id }).then(setEv).catch(() => {}), 1000, ev?.status === "running");

  const act = (fn: () => Promise<void>) => {
    setError(undefined);
    fn().catch((e: Error) => setError(e.message));
  };
  const add = (x: RouteTarget) => setTargets((ts) => (ts.some((y) => routeKey(y) === routeKey(x)) || ts.length >= 6 ? ts : [...ts, x]));
  const label = (x: RouteTarget) => (x.kind === "agent" ? agents.find((a) => a.id === x.agentId)?.name ?? x.agentId : routeLabel(x)) + (x.kind === "native" && x.local ? `${DOT}${t("route.local")}` : "");

  return (
    <section className="router">
      <Lead text={t("route.lead")} />

      <div className="improve-row">
        <label className="t3-field"><span className="t3-label">{t("common.provider")}</span>
          <select className="t3-select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
        <label className="t3-field"><span className="t3-label">{t("common.model")}</span>
          <select className="t3-select" value={model} onChange={(e) => setModel(e.target.value)} disabled={!models.length}>
            {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select>
        </label>
        <button className="t3-btn" disabled={!model} onClick={() => add({ kind: "native", accountId, model, label: `${models.find((m) => m.id === model)?.displayName ?? model} (${accounts.find((a) => a.id === accountId)?.label ?? accountId})` })}>{t("route.addModel")}</button>
        {agents.length > 0 && (
          <>
            <label className="t3-field"><span className="t3-label">{t("common.agent")}</span>
              <select className="t3-select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <button className="t3-btn" disabled={!agentId} onClick={() => add({ kind: "agent", agentId, label: agents.find((a) => a.id === agentId)?.name ?? agentId })}>{t("route.addAgent")}</button>
          </>
        )}
      </div>

      {targets.length > 0 && (
        <div className="improve-row">
          <span className="t3-label">{t("route.targets")}</span>
          {targets.map((x) => (
            <span key={routeKey(x)} className="t3-tag">
              {label(x)}{" "}
              <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-label={t("common.remove")} onClick={() => setTargets((ts) => ts.filter((y) => routeKey(y) !== routeKey(x)))}>×</button>
            </span>
          ))}
          <button className="t3-btn t3-btn--primary" disabled={ev?.status === "running"} onClick={() => act(async () => setEv(await core.call("routing.evaluate", { targets })))}>{t("route.run")}</button>
          {ev?.status === "running" && <button className="t3-btn t3-btn--ghost" onClick={() => act(async () => setEv(await core.call("routing.cancel", { id: ev.id })))}>{t("common.stop")}</button>}
        </div>
      )}
      <p className="t3-faint hint improve-gap">{t("route.costHint", { n: evalCases })}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      {ev?.status === "running" && <p className="t3-muted">{t("route.running", { done: ev.done, total: ev.total })}</p>}
      {ev && ev.scores.length > 0 && <ScoreTable scores={ev.scores} label={label} currency={currency} />}
      {ev?.error && <p className="hint err">{ev.error}</p>}

      {ev?.proposal && (
        <div className="t3-card improve-card">
          <div className="ocr-head">
            <span className="t3-label">{t("route.proposal")}</span>
            <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => act(async () => setTable(await core.call("routing.apply", { table: ev.proposal! })))}>{t("route.apply")}</button>
          </div>
          <RouteList table={ev.proposal} label={label} />
        </div>
      )}

      <div className="t3-card improve-card">
        <div className="ocr-head">
          <span className="t3-label">{t("route.current")}</span>
          {table.updatedAt && <span className="t3-faint">{t("route.applied", { date: formatDateTime(table.updatedAt) })}</span>}
        </div>
        {Object.keys(table.routes).length || table.fallback ? <RouteList table={table} label={label} /> : <p className="t3-muted">{t("route.none")}</p>}
      </div>

      <AutoSection accounts={accounts} />
    </section>
  );
}

/** Auto model: the Assistant's pool, what real runs taught and what Auto saved. */
function AutoSection({ accounts }: { accounts: ProviderAccount[] }) {
  const t = useT();
  const core = useCore();
  const [settings, setSettings] = useState<AutoModelSettings>();
  const [stats, setStats] = useState<{ stats: AutoModelStats; learned: LearnedRow[] }>();
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  const lists = useModelLists(accounts, editing);
  const policy = usePolicy();
  const codeManaged = policy?.policy.codeMode === "off";
  useEffect(() => {
    core.call("autoModel.get", {}).then(setSettings).catch(() => {});
    core.call("autoModel.stats", {}).then(setStats).catch(() => {});
  }, [core]);
  if (!settings) return null;
  const save = () => {
    setError(undefined);
    core.call("autoModel.set", { settings }).then((s) => { setSettings(s); setStatus(t("auto.savedPool")); setEditing(false); }, (e: Error) => setError(e.message));
  };
  return (
    <div className="auto-section">
      <h2 className="t3-title section">{t("auto.title")}</h2>
      <Lead text={t("auto.lead")} />
      <div className="ocr-head">
        <span>{settings.assistant.models.length ? t("auto.assistantPool", { count: settings.assistant.models.length }) : t("auto.assistantPoolEmpty")}</span>
        {!editing && <button className="t3-btn t3-btn--sm" onClick={() => { setStatus(undefined); setEditing(true); }}>{t("auto.editPool")}</button>}
        {!editing && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("auto.localFirstHint")}
            onClick={() => { setError(undefined); core.call("autoModel.localFirst", {}).then((s) => { setSettings(s); setStatus(t("auto.localFirstDone", { count: s.assistant.models.length })); }, (e: Error) => setError(e.message)); }}>
            {t("auto.localFirst")}
          </button>
        )}
      </div>
      {editing && (
        <>
          <PoolPicker pool={settings.assistant} set={(assistant) => setSettings({ ...settings, assistant })} accounts={accounts} lists={lists} name="assistant-pool" />
          <div className="perm-actions">
            <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={save}>{t("common.save")}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setEditing(false)}>{t("common.cancel")}</button>
          </div>
        </>
      )}
      {/* CLI mode's Code Mode: saved at once, like the other switches. */}
      <label className="kb-check code-mode-switch">
        <input type="checkbox" checked={settings.codeMode && !codeManaged} disabled={codeManaged}
          onChange={(e) => {
            setError(undefined);
            core.call("autoModel.set", { settings: { ...settings, codeMode: e.target.checked } }).then((s) => { setSettings(s); setStatus(t("auto.codeModeSaved")); }, (err: Error) => setError(err.message));
          }} />
        {" "}{t("auto.codeMode")}
      </label>
      <p className="t3-faint hint">{codeManaged ? t("auto.codeModeManaged") : t("auto.codeModeHint")}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      {status && <p className="t3-faint hint" role="status">{status}</p>}
      {stats && <AutoStats stats={stats.stats} learned={stats.learned} />}
    </div>
  );
}

function RouteList({ table, label }: { table: RoutingTable; label: (x: RouteTarget) => string }) {
  const t = useT();
  return (
    <table className="t3-table">
      <tbody>
        {ROUTE_TAGS.filter((tag) => tag !== "other").map((tag: RouteTag) => (
          <tr key={tag}>
            <td>{t(tagKey(tag))}</td>
            <td>{table.routes[tag] ? label(table.routes[tag]!) : <span className="t3-faint">{t("route.noRoute")}</span>}</td>
          </tr>
        ))}
        <tr>
          <td>{t("route.fallback")}</td>
          <td>{table.routes.other ? label(table.routes.other) : table.fallback ? label(table.fallback) : "—"}</td>
        </tr>
      </tbody>
    </table>
  );
}

function ScoreTable({ scores, label, currency }: { scores: RouteScore[]; label: (x: RouteTarget) => string; currency: string }) {
  const t = useT();
  const rows = [...scores].sort((a, b) => ROUTE_TAGS.indexOf(a.tag as RouteTag) - ROUTE_TAGS.indexOf(b.tag as RouteTag) || b.accuracy - a.accuracy);
  return (
    <>
      <table className="t3-table">
        <thead>
          <tr><th>{t("route.tag")}</th><th>{t("route.target")}</th><th className="n">{t("route.accuracy")}</th><th className="n">{t("route.time")}</th><th className="n">{t("route.tokens")}</th><th className="n">{t("route.cost")}</th><th className="n">{t("route.errors")}</th></tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={`${s.tag}|${routeKey(s.target)}`}>
              <td>{t(tagKey(s.tag))}</td>
              <td className="t3-data">{label(s.target)}</td>
              <td className="n">{pct(s.accuracy)}</td>
              <td className="n">{secs(s.avgMs)}</td>
              <td className="n">{s.tokensPerCase || "—"}</td>
              <td className="n">{s.costPerCase !== undefined ? formatCost(s.costPerCase, currency) : s.target.kind === "native" && s.target.local ? "0" : "—"}</td>
              <td className="n">{s.errors || ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
