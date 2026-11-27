import type { AgentCheck, AgentDescriptor, ProcessAgentConfig } from "@t3lab/protocol";
import { ProcessAgentForm } from "./ProcessAgentForm";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { PipelinesPanel } from "./PipelinesPanel";

const SOURCE: Record<NonNullable<AgentDescriptor["source"]>, string> = { builtin: "Built in", known: "Known program", config: "agents.json" };

/** The notice (and any warning) the user reads and accepts before an agent's first use. */
function TurnOn({ agent, onDone, onCancel }: { agent: AgentDescriptor; onDone: (a: AgentDescriptor) => void; onCancel: () => void }) {
  const core = useCore();
  const [read, setRead] = useState(false);
  const [error, setError] = useState<string>();
  const turnOn = () => core.call("agents.setEnabled", { id: agent.id, enabled: true, acceptNotice: true }).then(onDone, (e: Error) => setError(e.message));
  return (
    <div className="t3-card agent-notice" role="dialog" aria-label={`Turn on ${agent.name}`}>
      <span className="t3-label">Before you turn on {agent.name}</span>
      {agent.warning && (
        <div className="agent-warning">
          <span className="t3-tag tag-write">Warning</span>
          <p>{agent.warning}</p>
        </div>
      )}
      {agent.notice && <p className="agent-notice-text">{agent.notice}</p>}
      <label className="agent-check">
        <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />
        <span>I have read this. My own sign-in, plan and its terms apply.</span>
      </label>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm" disabled={!read} onClick={() => void turnOn()}>Turn on</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * External agents (docs/architecture.md 4.3 B, 5.5): what is installed, a passive
 * version check, and the per-agent switch. Everything is off until the user turns it on.
 */
export function AgentsPanel({ configPath, configError }: { configPath?: string; configError?: string }) {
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
        The built-in Assistant uses the provider and model you pick in the chat. External agents are programs you install and sign in to yourself; T3Lab Harness starts them over ACP in the project folder, only when you send a message, and asks you before they change anything. They can use the harness tools through the <span className="t3-data">t3lab</span> command and the servers of mcp.json, and reach each other through the Hub: an agent marked "Can be delegated to" may get tasks from the others (agent_delegate), which you see as "Asked …" rows in the chat. Add your own in <span className="t3-data">{configPath || "agents.json"}</span>.
      </p>
      {configError && <div className="run-error notice" role="alert"><b>agents.json was not loaded.</b> {configError}</div>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      <table className="t3-table">
        <thead>
          <tr><th>Agent</th><th>From</th><th>Program</th><th>Status</th><th title="Other agents may give it tasks with agent_delegate (Hub)">Can be delegated to</th><th /></tr>
        </thead>
        <tbody>
          {agents.map((a) => {
            const c = checks[a.id];
            const external = a.kind !== "native";
            return (
              <tr key={a.id}>
                <td>
                  {a.name} {a.vendor && <span className="t3-faint">{a.vendor}</span>}
                  {a.warning && <span className="t3-tag tag-write agent-tag">Warning</span>}
                  {a.limited && <span className="t3-tag tag-limited" title={a.limited}>Limited</span>}
                  {a.limited && <div className="t3-faint hint">Process (JSON): one command per message, no harness tools or approvals</div>}
                </td>
                <td className="t3-muted">{SOURCE[a.source ?? (external ? "config" : "builtin")]}</td>
                <td>
                  {!external ? <span className="t3-faint">-</span> : a.program ? <span className="t3-data t3-faint agent-path" title={a.program}>{a.program}</span> : <span className="t3-muted">Not installed{a.install ? `. ${a.install}` : ""}</span>}
                  {c && <div className="t3-data t3-faint">{c === "checking" ? "Checking…" : c.version ?? c.error}</div>}
                </td>
                <td>
                  <span className={`t3-status ${a.status === "ready" ? "t3-status--ok" : isOn(a) ? "t3-status--warn" : "t3-status--ring"}`}>{a.status === "ready" ? "Ready" : a.detail ?? "Unavailable"}</span>
                </td>
                <td>
                  <button type="button" className="t3-switch" role="switch" aria-checked={!!a.delegatable} aria-label={`${a.name} can be delegated to`}
                    disabled={!!a.delegationLocked} title={a.delegationLocked ?? (a.delegatable ? "Other agents may give it tasks" : "Other agents never give it tasks")}
                    onClick={() => core.call("agents.setDelegatable", { id: a.id, delegatable: !a.delegatable }).then(replace, (e: Error) => setError(e.message))} />
                  {a.delegationLocked && <div className="t3-faint hint">Never: Google sign-in</div>}
                </td>
                <td className="agent-actions">
                  {external && a.program && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => check(a.id)} disabled={c === "checking"}>Check version</button>}
                  {external && <button className="t3-btn t3-btn--sm" onClick={() => toggle(a)}>{isOn(a) ? "Turn off" : "Turn on"}</button>}
                  {a.editable && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("agents.processConfig", { id: a.id }).then(setProcForm, (e: Error) => setError(e.message))}>Edit</button>}
                  {a.editable && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("agents.removeProcess", { id: a.id }).then(() => setAgents((xs) => xs.filter((x) => x.id !== a.id)), (e: Error) => setError(e.message))}>Remove</button>}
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
        <div className="add-server"><button className="t3-btn t3-btn--sm" onClick={() => setProcForm("new")}>Add a command agent (JSON)</button></div>
      )}
      <PipelinesPanel agents={agents} />
    </>
  );
}
