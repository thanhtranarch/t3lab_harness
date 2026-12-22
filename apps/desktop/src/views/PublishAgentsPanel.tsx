import { a2aPublishCardPath, a2aPublishSlug, type A2aAuditEntry, type A2aPublishMode, type A2aPublishStatus, type ModelInfo, type Project, type ProviderAccount, type PublishedAgent } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { usePolicy } from "../core/policy";
import { formatDate, formatNumber, useT, type MessageKey } from "../i18n";
import { PolicyNote } from "./PolicyNote";
import { Info } from "./Sections";
import { ConfirmRemove } from "./ConfirmRemove";

const when = (iso: string) => formatDate(iso, undefined, { dateStyle: "medium", timeStyle: "short" });
const WHERE: Record<A2aPublishStatus["endpoints"][number]["where"], MessageKey> = { "this-pc": "publish.whereThisPc", lan: "publish.whereLan", tailscale: "publish.whereTailscale" };
const MODE: Record<A2aPublishMode, MessageKey> = { "read-only": "publish.modeReadOnly", ask: "publish.modeAsk" };

function Copy({ text }: { text: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>
      {done ? t("publish.copied") : t("publish.copy")}
    </button>
  );
}

/** The form for a published agent: name, model (from the live list), mode and project. */
function AgentForm({ onSaved, onCancel }: { onSaved: (s: A2aPublishStatus) => void; onCancel: () => void }) {
  const t = useT();
  const core = useCore();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState("");
  const [mode, setMode] = useState<A2aPublishMode>("read-only");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [error, setError] = useState<string>();
  useEffect(() => {
    void core.call("providers.list", {}).then((a) => {
      setAccounts(a);
      setAccountId((x) => x || a[0]?.id || "");
    }).catch(() => {});
    void core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);
  useEffect(() => {
    if (!accountId) return;
    setModels([]);
    void core.call("provider.models", { accountId }).then((m) => {
      setModels(m);
      setModel(m[0]?.id ?? "");
    }).catch(() => setModels([]));
  }, [core, accountId]);
  const save = () => {
    setError(undefined);
    const agent: PublishedAgent = { id: a2aPublishSlug(name), agentId: "native", name: name.trim(), description: description.trim(), accountId, model, mode, enabled: true, ...(projectId ? { projectId } : {}) };
    core.call("a2aPublish.saveAgent", { agent }).then(onSaved, (e: Error) => setError(e.message));
  };
  return (
    <div className="t3-card proc-form" role="group" aria-label={t("publish.addTitle")}>
      <span className="t3-label">{t("publish.addTitle")}</span>
      <div className="proc-grid">
        <label className="t3-field"><span className="t3-label">{t("publish.name")}</span><input className="t3-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t("publish.namePh")} /></label>
        <label className="t3-field"><span className="t3-label">{t("publish.account")}</span>
          <select className="t3-select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
        <label className="t3-field"><span className="t3-label">{t("publish.model")}</span>
          <select className="t3-select" value={model} onChange={(e) => setModel(e.target.value)} disabled={!models.length}>
            {models.map((m) => <option key={m.id} value={m.id}>{m.displayName ?? m.id}</option>)}
          </select>
        </label>
        <label className="t3-field"><span className="t3-label">{t("publish.mode")}</span>
          <select className="t3-select" value={mode} onChange={(e) => setMode(e.target.value as A2aPublishMode)}>
            <option value="read-only">{t("publish.modeReadOnly")}</option>
            <option value="ask">{t("publish.modeAsk")}</option>
          </select>
        </label>
        <label className="t3-field"><span className="t3-label">{t("publish.project")}</span>
          <select className="t3-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">{t("publish.projectOwn")}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <label className="t3-field"><span className="t3-label">{t("publish.description")}</span><input className="t3-input" value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} placeholder={t("publish.descriptionPh")} /></label>
      <p className="t3-muted hint">{mode === "ask" ? t("publish.modeAskHint") : t("publish.modeReadOnlyHint")}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm" disabled={!name.trim() || !accountId || !model} onClick={save}>{t("publish.publishBtn")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/**
 * Publish agents over A2A (docs/architecture.md 9.8): the switch (off by default), the published
 * agents and their card addresses, caller keys (shown once) and the last remote calls.
 */
export function PublishAgentsPanel() {
  const t = useT();
  const core = useCore();
  const policy = usePolicy();
  const [s, setS] = useState<A2aPublishStatus>();
  const [audit, setAudit] = useState<A2aAuditEntry[]>([]);
  const [adding, setAdding] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [perMinute, setPerMinute] = useState(20);
  const [maxConcurrent, setMaxConcurrent] = useState(2);
  const [newKey, setNewKey] = useState<{ name: string; key: string }>();
  const [error, setError] = useState<string>();
  const fail = (e: Error) => setError(e.message);

  const load = useCallback(() => {
    void core.call("a2aPublish.status", {}).then(setS).catch(() => {});
    void core.call("a2aPublish.audit", { limit: 20 }).then(setAudit).catch(() => {});
  }, [core]);
  useEffect(() => load(), [load]);

  if (!s) return null;
  const base = s.endpoints.find((e) => e.where === "lan") ?? s.endpoints[0];
  const toggle = (on: boolean) => {
    setError(undefined);
    core.call("a2aPublish.setEnabled", { enabled: on }).then(setS, fail);
  };
  const remove = (id: string) => core.call("a2aPublish.removeAgent", { id }).then(setS, fail);
  const setOn = (a: PublishedAgent, enabled: boolean) => core.call("a2aPublish.saveAgent", { agent: { ...a, enabled } }).then(setS, fail);
  const createKey = () => {
    setError(undefined);
    core.call("a2aPublish.createKey", { name: keyName.trim(), perMinute, maxConcurrent }).then((r) => {
      setNewKey({ name: r.caller.name, key: r.key });
      setKeyName("");
      load();
    }, fail);
  };
  const revoke = (id: string) => core.call("a2aPublish.revokeKey", { id }).then(load, fail);

  return (
    <div className="publish-panel">
      <Info short text={t("publish.lead")} />
      <PolicyNote state={policy} show={!s.allowed}>{t("publish.policyOff")}</PolicyNote>
      {error && <div className="run-error notice" role="alert">{error}</div>}
      <label className="agent-check">
        <input type="checkbox" checked={s.settings.enabled} disabled={!s.allowed && !s.settings.enabled} onChange={(e) => toggle(e.target.checked)} />
        <span>{t("publish.toggle")}</span>
      </label>
      <p className="t3-muted hint">{s.endpoints.some((e) => e.where === "lan") ? t("publish.lanOn") : t("publish.lanOff")}</p>
      {s.settings.enabled && s.running > 0 && <p className="t3-muted hint">{t("publish.running", { n: s.running })}</p>}

      <h3 className="t3-label subsection">{t("publish.agents")}</h3>
      {s.settings.agents.length ? (
        <table className="t3-table">
          <thead><tr><th>{t("common.agent")}</th><th>{t("publish.model")}</th><th>{t("publish.mode")}</th><th>{t("publish.cardUrl")}</th><th>{t("common.status")}</th><th /></tr></thead>
          <tbody>
            {s.settings.agents.map((a) => {
              const url = base ? `${base.base}${a2aPublishCardPath(a.id)}` : "";
              return (
                <tr key={a.id}>
                  <td><b>{a.name}</b>{a.description && <div className="t3-muted hint">{a.description}</div>}</td>
                  <td><span className="t3-data">{a.model}</span></td>
                  <td>{t(MODE[a.mode])}</td>
                  <td><span className="t3-data publish-url">{url}</span> {url && <Copy text={url} />}</td>
                  <td>
                    <label className="agent-check"><input type="checkbox" checked={a.enabled} onChange={(e) => void setOn(a, e.target.checked)} /><span>{a.enabled ? t("common.on") : t("common.off")}</span></label>
                  </td>
                  <td><ConfirmRemove name={a.name} onRemove={() => void remove(a.id)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="t3-muted hint">{t("publish.noAgents")}</p>
      )}
      {adding ? (
        <AgentForm onCancel={() => setAdding(false)} onSaved={(x) => { setS(x); setAdding(false); }} />
      ) : (
        <div className="add-server"><button className="t3-btn t3-btn--sm" onClick={() => setAdding(true)}>{t("publish.add")}</button></div>
      )}
      {s.endpoints.length > 0 && (
        <ul className="publish-endpoints">
          {s.endpoints.map((e) => <li key={e.where}><span className="t3-tag">{t(WHERE[e.where])}</span> <span className="t3-data">{e.base}</span> <Copy text={e.base} /></li>)}
        </ul>
      )}

      <h3 className="t3-label subsection">{t("publish.keys")}</h3>
      <p className="t3-muted hint">{t("publish.keysLead")}</p>
      {newKey && (
        <div className="t3-card agent-notice" role="status">
          <span className="t3-label">{t("publish.keyOnce", { name: newKey.name })}</span>
          <p><span className="t3-data publish-url">{newKey.key}</span> <Copy text={newKey.key} /></p>
          <div className="perm-actions"><button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setNewKey(undefined)}>{t("publish.keyDone")}</button></div>
        </div>
      )}
      {s.keys.length > 0 && (
        <table className="t3-table">
          <thead><tr><th>{t("publish.keyName")}</th><th>{t("publish.keyPrefix")}</th><th>{t("publish.limits")}</th><th>{t("publish.lastUsed")}</th><th>{t("common.status")}</th><th /></tr></thead>
          <tbody>
            {s.keys.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td><span className="t3-data">{k.prefix}</span></td>
                <td>{t("publish.limitsValue", { perMinute: k.perMinute, max: k.maxConcurrent })}</td>
                <td>{k.lastUsedAt ? when(k.lastUsedAt) : t("publish.never")}</td>
                <td>{k.revokedAt ? <span className="t3-status t3-status--err">{t("publish.revoked")}</span> : <span className="t3-status t3-status--ok">{t("publish.active")}</span>}</td>
                <td>{!k.revokedAt && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void revoke(k.id)}>{t("publish.revoke")}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="proc-grid publish-key-form">
        <label className="t3-field"><span className="t3-label">{t("publish.keyName")}</span><input className="t3-input" value={keyName} maxLength={60} onChange={(e) => setKeyName(e.target.value)} placeholder={t("publish.keyNamePh")} /></label>
        <label className="t3-field"><span className="t3-label">{t("publish.perMinute")}</span><input className="t3-input" type="number" min={1} max={600} value={perMinute} onChange={(e) => setPerMinute(Math.max(1, Math.min(600, Number(e.target.value) || 1)))} /></label>
        <label className="t3-field"><span className="t3-label">{t("publish.maxConcurrent")}</span><input className="t3-input" type="number" min={1} max={10} value={maxConcurrent} onChange={(e) => setMaxConcurrent(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} /></label>
      </div>
      <div className="add-server"><button className="t3-btn t3-btn--sm" disabled={!keyName.trim()} onClick={createKey}>{t("publish.createKey")}</button></div>

      <h3 className="t3-label subsection">{t("publish.calls")}</h3>
      {audit.length ? (
        <table className="t3-table">
          <thead><tr><th>{t("publish.when")}</th><th>{t("publish.keyName")}</th><th>{t("common.agent")}</th><th>{t("publish.method")}</th><th>{t("publish.outcome")}</th><th>{t("publish.tokens")}</th><th>{t("publish.address")}</th></tr></thead>
          <tbody>
            {audit.map((a) => (
              <tr key={a.id}>
                <td>{when(a.ts)}</td>
                <td>{a.keyName ?? "—"}</td>
                <td>{a.agentId ?? "—"}</td>
                <td><span className="t3-data">{a.method}</span></td>
                <td title={a.error}>{a.outcome.replace(/^TASK_STATE_/, "").toLowerCase()}</td>
                <td>{a.inputTokens !== undefined || a.outputTokens !== undefined ? `${formatNumber(a.inputTokens ?? 0)} / ${formatNumber(a.outputTokens ?? 0)}` : "—"}</td>
                <td><span className="t3-data">{a.address}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="t3-muted hint">{t("publish.noCalls")}</p>
      )}
      <div className="add-server"><button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={load}>{t("common.refresh")}</button></div>
    </div>
  );
}
