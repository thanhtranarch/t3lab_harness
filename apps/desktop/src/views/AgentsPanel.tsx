import type { AgentCheck, AgentDescriptor, ProcessAgentConfig } from "@t3lab/protocol";
import { ProcessAgentForm } from "./ProcessAgentForm";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { PipelinesPanel } from "./PipelinesPanel";
import { useT } from "../i18n";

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
        <span>{t("agents.readThis")}</span>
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
      <p className="t3-muted lead">
        {t.rich("agents.lead", { cmd: <span className="t3-data">t3lab</span>, path: <span className="t3-data">{configPath || "agents.json"}</span> })}
      </p>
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
                  {!external ? <span className="t3-faint">-</span> : a.program ? <span className="t3-data t3-faint agent-path" title={a.program}>{a.program}</span> : <span className="t3-muted">{t("settings.notInstalled")}{a.install ? `. ${a.install}` : ""}</span>}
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
      {procForm ? (
        <ProcessAgentForm key={procForm === "new" ? "new" : procForm.id} {...(procForm !== "new" ? { initial: procForm } : {})} onClose={() => setProcForm(undefined)}
          onSaved={(a) => {
            setProcForm(undefined);
            setAgents((xs) => (xs.some((x) => x.id === a.id) ? xs.map((x) => (x.id === a.id ? a : x)) : [...xs, a]));
          }} />
      ) : (
        <div className="add-server"><button className="t3-btn t3-btn--sm" onClick={() => setProcForm("new")}>{t("agents.addCmd")}</button></div>
      )}
      <PipelinesPanel agents={agents} />
    </>
  );
}
