import { isLocalWhere, type AgentCheck, type AgentDescriptor, type AgentInstallJob, type ProcessAgentConfig } from "@t3lab/protocol";
import { canInstall } from "../core/agentInstall";
import { AgentInstallDialog, InstallState } from "./AgentInstallDialog";
import { ProcessAgentForm } from "./ProcessAgentForm";
import { RemoteAgentForm } from "./RemoteAgentForm";
import { inShell, keychain } from "../core/secrets";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useViewActive, useViewShown } from "../core/viewActive";
import type { CoreClient } from "../core/client";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { Lead } from "./Sections";
import { useLabs } from "../core/labs";
import { AGENT_FOCUS_EVENT, agentGroup, clearAgentFocus, groupAgents, peekAgentFocus, type AgentGroup } from "./agentGroups";

const SOURCE: Record<NonNullable<AgentDescriptor["source"]>, MessageKey> = { builtin: "conn.builtIn", known: "agents.known", config: "agents.config", preset: "apreset.source" };
const GROUPS: { id: AgentGroup; label: MessageKey }[] = [{ id: "ready", label: "pick.ready" }, { id: "off", label: "pick.off" }, { id: "missing", label: "pick.missing" }];

/** Turns an agent on with its notice accepted: the one call the notice's button makes. */
export const acceptNotice = (core: Pick<CoreClient, "call">, id: string) => core.call("agents.setEnabled", { id, enabled: true, acceptNotice: true });

/** On for the user: switched on and its notice read. */
export const isOn = (a: Pick<AgentDescriptor, "enabled" | "notice" | "noticeAccepted">) => !!a.enabled && (!a.notice || !!a.noticeAccepted);

/**
 * The notice (and any warning) the user reads before an agent's first use, shown right under the
 * agent's row. Its button is the acceptance: one click, no extra checkbox.
 */
export function TurnOn({ agent, onDone, onCancel }: { agent: AgentDescriptor; onDone: (a: AgentDescriptor) => void; onCancel: () => void }) {
  const t = useT();
  const core = useCore();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
    box.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);
  const turnOn = () => {
    setBusy(true);
    acceptNotice(core, agent.id).then(onDone, (e: Error) => (setError(e.message), setBusy(false)));
  };
  return (
    <div ref={box} className="agent-notice agent-notice--row" role="dialog" aria-label={t("agents.turnOnName", { name: agent.name })}>
      <span className="t3-label">{t("agents.before", { name: agent.name })}</span>
      {agent.warning && (
        <div className="agent-warning">
          <span className="t3-tag tag-write">{t("agents.warning")}</span>
          <p>{agent.warning}</p>
        </div>
      )}
      {agent.notice && <p className="agent-notice-text">{agent.notice}</p>}
      <p className="t3-muted hint">{agent.kind === "remote" ? t("remote.readThis") : t("agents.readThis")}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={turnOn}>{t("nav.acceptTurnOn")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/**
 * One agent: name, state, its switch and Details (program, version check, delegation, edit or
 * remove). An agent that is not installed offers Install (when T3Lab can run its steps) and
 * "How to install" instead of the switch; while it installs, the row shows the step.
 */
export function AgentRow({ a, open, focus, check, job, onOpen, onToggle, onCheck, onDelegatable, onInstall, under, actions }: {
  a: AgentDescriptor;
  open: boolean;
  focus?: boolean;
  check?: AgentCheck | "checking";
  onOpen: () => void;
  onToggle: () => void;
  onCheck: () => void;
  onDelegatable: () => void;
  /** The agent's install job (Install dialog), for the step and the last log. */
  job?: AgentInstallJob;
  /** Opens the Install dialog for this agent. */
  onInstall?: () => void;
  /** The notice or key form, right under the row. */
  under?: ReactNode;
  /** Edit, set key, remove. */
  actions?: ReactNode;
}) {
  const t = useT();
  const external = a.kind !== "native";
  const group = agentGroup(a);
  const on = isOn(a);
  const state = group === "missing" ? (job ? <InstallState a={a} job={job} phase="finished" /> : <span className="t3-status t3-status--ring">{t("settings.notInstalled")}</span>)
    : <span className={`t3-status ${a.status === "ready" ? "t3-status--ok" : on ? "t3-status--warn" : "t3-status--ring"}`} title={a.detail}>
        {a.status === "ready" ? t("conn.ready") : a.managed ? t("policy.agentManaged") : on ? a.detail ?? t("agents.unavailable") : t("mcp.off")}
      </span>;
  return (
    <li className={`conn-row agent-row${focus ? " conn-row--focus" : ""}`} data-agent={a.id}>
      <span className="conn-name">
        <span title={a.name}>{a.name}</span>
        <span className="conn-name-sub">{[a.vendor, t(SOURCE[a.source ?? (external ? "config" : "builtin")])].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="conn-state">
        {state}
        {a.warning && <span className="t3-tag tag-write">{t("agents.warning")}</span>}
        {a.limited && <span className="t3-tag tag-limited" title={a.limited}>{t("agents.limited")}</span>}
      </span>
      <span className="conn-actions">
        {group === "missing" && onInstall && canInstall(a) && (
          <button type="button" className="t3-btn t3-btn--sm" disabled={job?.state === "running"} onClick={onInstall}>{t("common.install")}</button>
        )}
        {group === "missing" && !on ? null : external && (
          <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("pick.switchFor", { name: a.name })}
            disabled={!!a.managed && !on} title={a.managed ? t("policy.agentManaged") : undefined} onClick={onToggle} />
        )}
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost conn-more-btn" aria-expanded={open} onClick={onOpen}>
          {group === "missing" ? t("nav.howInstall") : t("summary.details")}<i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
        </button>
      </span>
      <div className="conn-sub">
        {a.description && <span className="conn-line" title={a.description}>{a.description}</span>}
      </div>
      {under && <div className="conn-more">{under}</div>}
      {open && (
        <div className="conn-more conn-detail" data-testid={`agent-detail-${a.id}`}>
          {a.remote ? (
            <p className="t3-faint hint">
              <span className="t3-tag">{isLocalWhere(a.remote.where) ? t("common.local") : t("common.cloud")}</span>{" "}
              <span className="t3-data" title={a.remote.url}>{a.remote.host}</span>
              {" · "}{t("remote.kind")} · {a.remote.streaming ? t("remote.streaming") : t("remote.noStreaming")}
              {a.remote.skills.length > 0 && <> · {a.remote.skills.map((s) => s.name).join(", ")}</>}
              {a.remote.auth !== "none" && <> · {a.remote.keySet ? t("remote.keySet") : t("remote.keyMissing")}</>}
            </p>
          ) : a.program ? (
            <p className="t3-faint hint">{t("agents.program")}: <span className="t3-data agent-path" title={a.program}>{a.program}</span></p>
          ) : external ? (
            <>
              {a.install && <p className="agent-install">{a.install}</p>}
              {!canInstall(a) && <p className="t3-faint hint">{t("pick.installHint")}</p>}
            </>
          ) : null}
          {job && job.state !== "running" && (job.error || job.log.length > 0) && (
            <div className="inst-log-box">
              <span className="t3-label">{t("ainst.lastLog")}</span>
              {job.error && <p className="hint err">{job.error}</p>}
              {job.log.length > 0 && <pre className="t3-data inst-log">{job.log.slice(-12).join("\n")}</pre>}
            </div>
          )}
          {a.limited && <p className="t3-faint hint">{t("agents.processNote")}</p>}
          {check && <p className="t3-data t3-faint">{check === "checking" ? t("upd.checking") : check.version ?? check.error}</p>}
          {group !== "missing" && (
            <div className="agent-deleg">
              <button type="button" className="t3-switch" role="switch" aria-checked={!!a.delegatable} aria-label={t("agents.canDeleg", { name: a.name })}
                disabled={!!a.delegationLocked} title={a.delegationLocked ?? t("agents.delegTitle")} onClick={onDelegatable} />
              <span>{t("agents.delegatable")}</span>
              <span className="t3-faint">{a.delegationLocked ? t("agents.neverGoogle") : a.delegatable ? t("agents.mayGive") : t("agents.neverGive")}</span>
            </div>
          )}
          <div className="conn-detail-actions">
            {external && a.program && <button className="t3-btn t3-btn--sm" onClick={onCheck} disabled={check === "checking"}>{t("agents.checkVersion")}</button>}
            {actions}
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * External agents (docs/architecture.md 4.3 B, 5.5): every agent the Harness knows, grouped as in
 * the chat's picker (ready, installed but off, not installed), one row each with its switch and
 * details. Everything is off until the user turns it on.
 */
export function AgentsPanel({ configPath, configError }: { configPath?: string; configError?: string }) {
  const t = useT();
  const core = useCore();
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [checks, setChecks] = useState<Record<string, AgentCheck | "checking">>({});
  const [asking, setAsking] = useState<string>();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string>();
  /** The command agent form: "new", or the config being edited. */
  const [procForm, setProcForm] = useState<"new" | ProcessAgentConfig>();
  const [remoteForm, setRemoteForm] = useState(false);
  /** Settings → Labs: remote (A2A) agents show, and can be added, only when it is on. They stay saved and keep working. */
  const labs = useLabs();
  /** The remote agent whose key is being set, and the typed key. */
  const [keyFor, setKeyFor] = useState<AgentDescriptor>();
  const [keyText, setKeyText] = useState("");
  /** The agent the chat's picker asked for ("How to install", "Open in Connections"). */
  const [focus, setFocus] = useState<string | undefined>(peekAgentFocus);
  const [focused, setFocused] = useState<string>();
  const active = useViewActive();
  /** The agents the Install dialog is open for, and every agent's last install job. */
  const [installing, setInstalling] = useState<AgentDescriptor[]>();
  const [jobs, setJobs] = useState<Record<string, AgentInstallJob>>({});

  const removeRemote = async (a: AgentDescriptor) => {
    try {
      await core.call("agents.removeA2a", { id: a.id });
      if (a.remote) await keychain()?.remove(a.remote.keyRef).catch(() => {});
      setAgents((xs) => xs?.filter((x) => x.id !== a.id));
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
  // Agents turned on from the chat's picker meanwhile.
  useViewShown(() => void load());

  // The chat's picker asks for one agent: open its details and bring it into view.
  useEffect(() => {
    const on = (e: Event) => setFocus((e as CustomEvent<string>).detail);
    window.addEventListener(AGENT_FOCUS_EVENT, on);
    return () => window.removeEventListener(AGENT_FOCUS_EVENT, on);
  }, []);
  useEffect(() => {
    if (!focus || !active || !agents) return;
    setOpen((o) => ({ ...o, [focus]: true }));
    setFocused(focus);
    setFocus(undefined);
    clearAgentFocus();
    const id = focus;
    const t = window.setTimeout(() => document.querySelector(`[data-agent="${CSS.escape(id)}"]`)?.scrollIntoView?.({ block: "center" }), 60);
    return () => window.clearTimeout(t);
  }, [focus, active, agents]);

  const replace = (a: AgentDescriptor) => setAgents((xs) => xs?.map((x) => (x.id === a.id ? a : x)));
  const check = (id: string) => {
    setChecks((c) => ({ ...c, [id]: "checking" }));
    core.call("agents.check", { id }).then((r) => setChecks((c) => ({ ...c, [id]: r })), (e: Error) => setChecks((c) => ({ ...c, [id]: { error: e.message } })));
  };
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

  const groups = groupAgents((agents ?? []).filter((a) => labs || a.kind !== "remote"));
  return (
    <>
      <Lead text={t("pick.lead")} more={t.rich("agents.lead", { cmd: <span className="t3-data">t3lab</span>, path: <span className="t3-data">{configPath || "agents.json"}</span> })} />
      {configError && <div className="run-error notice" role="alert"><b>{t("agents.notLoaded")}</b> {configError}</div>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {!agents && <p className="t3-faint hint" role="status">{t("common.loading")}</p>}
      {GROUPS.filter((g) => groups[g.id].length > 0).map((g) => (
        <section key={g.id} className="agent-group" aria-label={t(g.label)}>
          <div className="agent-group-head">
            <h3 className="t3-label conn-group">{t(g.label)}<span className="seg-count">{groups[g.id].length}</span></h3>
            {g.id === "missing" && groups.missing.filter(canInstall).length > 0 && (
              <button type="button" className="t3-btn t3-btn--sm" title={t("ainst.installMissingTitle")} onClick={() => setInstalling(groups.missing.filter(canInstall))}>
                {t("ainst.installMissing")}
              </button>
            )}
          </div>
          <ul className="conn-list t3-card">
            {groups[g.id].map((a) => (
              <AgentRow key={a.id} a={a} open={!!open[a.id]} focus={focused === a.id} check={checks[a.id]} {...(jobs[a.id] ? { job: jobs[a.id] } : {})}
                onInstall={() => setInstalling([a])}
                onOpen={() => setOpen((o) => ({ ...o, [a.id]: !o[a.id] }))}
                onToggle={() => toggle(a)}
                onCheck={() => check(a.id)}
                onDelegatable={() => void core.call("agents.setDelegatable", { id: a.id, delegatable: !a.delegatable }).then(replace, (e: Error) => setError(e.message))}
                under={asking === a.id ? (
                  <TurnOn agent={a} onDone={(x) => { replace(x); setAsking(undefined); }} onCancel={() => setAsking(undefined)} />
                ) : keyFor?.id === a.id && keyFor.remote ? (
                  <div className="agent-notice agent-notice--row" role="dialog" aria-label={t("remote.keyFor", { name: keyFor.name })}>
                    <span className="t3-label">{t("remote.keyFor", { name: keyFor.name })}</span>
                    <input className="t3-input t3-data" type="password" autoComplete="off" autoFocus value={keyText} onChange={(e) => setKeyText(e.target.value)} placeholder={t("remote.keyPh")} />
                    <p className="t3-faint hint">{inShell() ? t("remote.keyShell") : t("remote.keyBrowser")}</p>
                    <div className="perm-actions">
                      <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void saveKey()}>{keyText.trim() ? t("common.save") : t("remote.clearKey")}</button>
                      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setKeyFor(undefined)}>{t("common.cancel")}</button>
                    </div>
                  </div>
                ) : undefined}
                actions={
                  <>
                    {a.editable && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("agents.processConfig", { id: a.id }).then(setProcForm, (e: Error) => setError(e.message))}>{t("common.edit")}</button>}
                    {a.remote && a.remote.auth !== "none" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setAsking(undefined); setKeyFor(a); setKeyText(""); }}>{t("remote.setKey")}</button>}
                    {a.remote && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void removeRemote(a)}>{t("common.remove")}</button>}
                    {a.editable && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("agents.removeProcess", { id: a.id }).then(() => setAgents((xs) => xs?.filter((x) => x.id !== a.id)), (e: Error) => setError(e.message))}>{t("common.remove")}</button>}
                  </>
                } />
            ))}
          </ul>
        </section>
      ))}
      {installing && (
        <AgentInstallDialog agents={installing} onClose={() => setInstalling(undefined)}
          onJob={(id, job) => setJobs((j) => ({ ...j, [id]: job }))}
          onInstalled={replace} />
      )}
      {procForm ? (
        <ProcessAgentForm key={procForm === "new" ? "new" : procForm.id} {...(procForm !== "new" ? { initial: procForm } : {})} onClose={() => setProcForm(undefined)}
          onSaved={(a) => {
            setProcForm(undefined);
            setAgents((xs) => (xs?.some((x) => x.id === a.id) ? xs.map((x) => (x.id === a.id ? a : x)) : [...(xs ?? []), a]));
          }} />
      ) : remoteForm && labs ? (
        <RemoteAgentForm onClose={() => setRemoteForm(false)}
          onSaved={(a, warning) => {
            setRemoteForm(false);
            setError(warning);
            setAgents((xs) => [...(xs ?? []).filter((x) => x.id !== a.id), a]);
          }} />
      ) : (
        <div className="add-server">
          <button className="t3-btn t3-btn--sm" onClick={() => setProcForm("new")}>{t("agents.addCmd")}</button>{labs && " "}
          {labs && <button className="t3-btn t3-btn--sm" onClick={() => setRemoteForm(true)}>{t("remote.add")}</button>}
        </div>
      )}
    </>
  );
}
