import { isLocalWhere, type AgentCheck, type AgentDescriptor, type ProcessAgentConfig } from "@t3lab/protocol";
import { ProcessAgentForm } from "./ProcessAgentForm";
import { RemoteAgentForm } from "./RemoteAgentForm";
import { inShell, keychain } from "../core/secrets";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { PipelinesPanel } from "./PipelinesPanel";
import { useT } from "../i18n";
import { Lead } from "./Sections";

const SOURCE: Record<NonNullable<AgentDescriptor["source"]>, MessageKey> = { builtin: "conn.builtIn", known: "agents.known", config: "agents.config", preset: "apreset.source" };

/** The notice (and any warning) the user reads and accepts before an agent's first use. */
function TurnOn({ agent, onDone, onCancel }: { agent: AgentDescriptor; onDone: (a: AgentDescriptor) => void; onCancel: () => void }) {
  const t = useT();
  const core = useCore();
  const [read, setRead] = useState(false);
  const [error, setError] = useState<string>();
  const turnOn = () => core.call("agents.setEnabled", { id: agent.id, enabled: true, acceptNotice: true }).then(onDone, (e: Error) => setError(e.message));
  return (
    <div className="t3-card agent-notice" role="dialog" aria-label={t("agents.turnOnName", { name: agent.name })}>
      <span className="t3-label">{t("agents.before", { name: agent.name })}</span>
      {agent.warning && (
        <div className="agent-warning">
          <span className="t3-tag tag-write">{t("agents.warning")}</span>
          <p>{agent.warning}</p>
        </div>
      )}
      {agent.notice && <p className="agent-notice-text">{agent.notice}</p>}
      <label className="agent-check">
        <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />
        <span>{agent.kind === "remote" ? t("remote.readThis") : t("agents.readThis")}</span>
      </label>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm" disabled={!read} onClick={() => void turnOn()}>{t("agents.turnOn")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/**
 * External agents (docs/architecture.md 4.3 B, 5.5): what is installed, a passive
 * version check, and the per-agent switch. Everything is off until the user turns it on.
 */
export function AgentsPanel({ configPath, configError }: { configPath?: string; configError?: string }) {
  const t = useT();
  const core = useCore();
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [checks, setChecks] = useState<Record<string, AgentCheck | "checking">>({});
  const [asking, setAsking] = useState<string>();
  const [error, setError] = useState<string>();
  /** The command agent form: "new", or the config being edited. */
  const [procForm, setProcForm] = useState<"new" | ProcessAgentConfig>();
  const [remoteForm, setRemoteForm] = useState(false);
  /** The remote agent whose key is being set, and the typed key. */
  const [keyFor, setKeyFor] = useState<AgentDescriptor>();
  const [keyText, setKeyText] = useState("");

  const removeRemote = async (a: AgentDescriptor) => {
    try {
      await core.call("agents.removeA2a", { id: a.id });
      if (a.remote) await keychain()?.remove(a.remote.keyRef).catch(() => {});
      setAgents((xs) => xs.filter((x) => x.id !== a.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const saveKey = async () => {
    if (!keyFor?.remote) return;
    try {
      const d = await core.call("agents.setA2aKey", { id: keyFor.id, apiKey: keyText });
      const kc = keychain();
      if (kc && keyText.trim()) await kc.set(keyFor.remote.keyRef, keyText.trim());
      else if (kc) await kc.remove(keyFor.remote.keyRef);
      replace(d);
      setKeyFor(undefined);
      setKeyText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const load = useCallback(() => core.call("agents.list", {}).then(setAgents).catch(() => {}), [core]);
  useEffect(() => void load(), [load]);

  const replace = (a: AgentDescriptor) => setAgents((xs) => xs.map((x) => (x.id === a.id ? a : x)));
  const check = (id: string) => {
    setChecks((c) => ({ ...c, [id]: "checking" }));
    core.call("agents.check", { id }).then((r) => setChecks((c) => ({ ...c, [id]: r })), (e: Error) => setChecks((c) => ({ ...c, [id]: { error: e.message } })));
  };
  /** On for the user: switched on and its notice read. */
  const isOn = (a: AgentDescriptor) => !!a.enabled && (!a.notice || !!a.noticeAccepted);
  const toggle = (a: AgentDescriptor) => {
    setError(undefined);
    if (isOn(a)) {
      core.call("agents.setEnabled", { id: a.id, enabled: false }).then(replace, (e: Error) => setError(e.message));
    } else if (a.notice && !a.noticeAccepted) {
      setAsking(a.id);
    } else {
      core.call("agents.setEnabled", { id: a.id, enabled: true }).then(replace, (e: Error) => setError(e.message));
    }
  };

  return (
    <>
      <Lead text={t("nav.agentsLead")} more={t.rich("agents.lead", { cmd: <span className="t3-data">t3lab</span>, path: <span className="t3-data">{configPath || "agents.json"}</span> })} />
      {configError && <div className="run-error notice" role="alert"><b>{t("agents.notLoaded")}</b> {configError}</div>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      <table className="t3-table">
        <thead>
          <tr><th>{t("common.agent")}</th><th>{t("agents.from")}</th><th>{t("agents.program")}</th><th>{t("common.status")}</th><th title={t("agents.delegTitle")}>{t("agents.delegatable")}</th><th /></tr>
        </thead>
        <tbody>
          {agents.map((a) => {
            const c = checks[a.id];
            const external = a.kind !== "native";
            return (
              <tr key={a.id}>
                <td>
                  {a.name} {a.vendor && <span className="t3-faint">{a.vendor}</span>}
                  {a.warning && <span className="t3-tag tag-write agent-tag">{t("agents.warning")}</span>}
                  {a.limited && <span className="t3-tag tag-limited" title={a.limited}>{t("agents.limited")}</span>}
                  {a.limited && <div className="t3-faint hint">{t("agents.processNote")}</div>}
                </td>
                <td className="t3-muted">{t(SOURCE[a.source ?? (external ? "config" : "builtin")])}</td>
                <td>
                  {a.remote ? (
                    <>
                      <span className="t3-tag">{isLocalWhere(a.remote.where) ? t("common.local") : t("common.cloud")}</span>{" "}
                      <span className="t3-data t3-faint agent-path" title={a.remote.url}>{a.remote.host}</span>
                      <div className="t3-faint hint">
                        {t("remote.kind")} · {a.remote.streaming ? t("remote.streaming") : t("remote.noStreaming")}
                        {a.remote.skills.length > 0 && <> · {a.remote.skills.map((s) => s.name).join(", ")}</>}
                        {a.remote.auth !== "none" && <> · {a.remote.keySet ? t("remote.keySet") : t("remote.keyMissing")}</>}
                      </div>
                    </>
                  ) : !external ? <span className="t3-faint">-</span> : a.program ? <span className="t3-data t3-faint agent-path" title={a.program}>{a.program}</span> : (
                    <>
                      <span className="t3-muted">{t("settings.notInstalled")}</span>
                      {a.install && <details className="row-details"><summary>{t("nav.howInstall")}</summary><p className="t3-faint hint">{a.install}</p></details>}
                    </>
                  )}
                  {c && <div className="t3-data t3-faint">{c === "checking" ? t("upd.checking") : c.version ?? c.error}</div>}
                </td>
                <td>
                  <span className={`t3-status ${a.status === "ready" ? "t3-status--ok" : isOn(a) ? "t3-status--warn" : "t3-status--ring"}`}>{a.status === "ready" ? t("conn.ready") : a.managed ? t("policy.agentManaged") : a.detail ?? t("agents.unavailable")}</span>
                </td>
                <td>
                  <button type="button" className="t3-switch" role="switch" aria-checked={!!a.delegatable} aria-label={t("agents.canDeleg", { name: a.name })}
                    disabled={!!a.delegationLocked} title={a.delegationLocked ?? (a.delegatable ? t("agents.mayGive") : t("agents.neverGive"))}
                    onClick={() => core.call("agents.setDelegatable", { id: a.id, delegatable: !a.delegatable }).then(replace, (e: Error) => setError(e.message))} />
                  {a.delegationLocked && <div className="t3-faint hint">{t("agents.neverGoogle")}</div>}
                </td>
                <td className="agent-actions">
                  {external && a.program && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => check(a.id)} disabled={c === "checking"}>{t("agents.checkVersion")}</button>}
                  {external && <button className="t3-btn t3-btn--sm" disabled={!!a.managed && !isOn(a)} title={a.managed ? t("policy.agentManaged") : undefined} onClick={() => toggle(a)}>{isOn(a) ? t("dev.turnOff") : t("agents.turnOn")}</button>}
                  {a.editable && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("agents.processConfig", { id: a.id }).then(setProcForm, (e: Error) => setError(e.message))}>{t("common.edit")}</button>}
                  {a.remote && a.remote.auth !== "none" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setKeyFor(a); setKeyText(""); }}>{t("remote.setKey")}</button>}
                  {a.remote && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void removeRemote(a)}>{t("common.remove")}</button>}
                  {a.editable && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("agents.removeProcess", { id: a.id }).then(() => setAgents((xs) => xs.filter((x) => x.id !== a.id)), (e: Error) => setError(e.message))}>{t("common.remove")}</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {asking && agents.find((a) => a.id === asking) && (
        <TurnOn
          agent={agents.find((a) => a.id === asking)!}
          onDone={(a) => {
            replace(a);
            setAsking(undefined);
          }}
          onCancel={() => setAsking(undefined)}
        />
      )}
      {keyFor?.remote && (
        <div className="t3-card agent-notice" role="dialog" aria-label={t("remote.keyFor", { name: keyFor.name })}>
          <span className="t3-label">{t("remote.keyFor", { name: keyFor.name })}</span>
          <input className="t3-input t3-data" type="password" autoComplete="off" value={keyText} onChange={(e) => setKeyText(e.target.value)} placeholder={t("remote.keyPh")} />
          <p className="t3-faint hint">{inShell() ? t("remote.keyShell") : t("remote.keyBrowser")}</p>
          <div className="perm-actions">
            <button className="t3-btn t3-btn--sm" onClick={() => void saveKey()}>{keyText.trim() ? t("common.save") : t("remote.clearKey")}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setKeyFor(undefined)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      {procForm ? (
        <ProcessAgentForm key={procForm === "new" ? "new" : procForm.id} {...(procForm !== "new" ? { initial: procForm } : {})} onClose={() => setProcForm(undefined)}
          onSaved={(a) => {
            setProcForm(undefined);
            setAgents((xs) => (xs.some((x) => x.id === a.id) ? xs.map((x) => (x.id === a.id ? a : x)) : [...xs, a]));
          }} />
      ) : remoteForm ? (
        <RemoteAgentForm onClose={() => setRemoteForm(false)}
          onSaved={(a, warning) => {
            setRemoteForm(false);
            setError(warning);
            setAgents((xs) => [...xs.filter((x) => x.id !== a.id), a]);
          }} />
      ) : (
        <div className="add-server">
          <button className="t3-btn t3-btn--sm" onClick={() => setProcForm("new")}>{t("agents.addCmd")}</button>{" "}
          <button className="t3-btn t3-btn--sm" onClick={() => setRemoteForm(true)}>{t("remote.add")}</button>
        </div>
      )}
      <PipelinesPanel agents={agents} />
    </>
  );
}
