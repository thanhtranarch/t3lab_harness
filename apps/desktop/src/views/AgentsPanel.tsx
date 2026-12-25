import { isLocalWhere, type PerfStats, type AgentCheck, type AgentDescriptor, type AgentInstallJob, type ProcessAgentConfig } from "@t3lab/protocol";
import { canInstall, manualSteps } from "../core/agentInstall";
import { AgentInstallDialog, OpenTerminalButton } from "./AgentInstallDialog";
import { ProcessAgentForm } from "./ProcessAgentForm";
import { RemoteAgentForm } from "./RemoteAgentForm";
import { RuntimeForm } from "./RuntimeForm";
import { UsedBlock, usedFor, type Used } from "./UsedBlock";
import { keysKept, keychain } from "../core/secrets";
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppStateContext } from "../core/appState";
import { useCore } from "../core/useCore";
import { useViewActive, useViewShown, useWindowShown } from "../core/viewActive";
import type { CoreClient } from "../core/client";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { Info } from "./Sections";
import { ListDetail, StatusLine, useRememberedSelection, type ListDetailGroup, type ListDetailItem } from "./ListDetail";
import { agentStatus } from "./connStatus";
import { useLabs } from "../core/labs";
import { AGENT_FOCUS_EVENT, agentGroup, clearAgentFocus, groupAgents, peekAgentFocus, type AgentGroup } from "./agentGroups";
import { ConfirmRemove } from "./ConfirmRemove";
import { DOT, Dot } from "./Dots";

const SOURCE: Record<NonNullable<AgentDescriptor["source"]>, MessageKey> = { builtin: "conn.builtIn", known: "agents.known", config: "agents.config", preset: "apreset.source" };
const GROUPS: { id: AgentGroup; label: MessageKey }[] = [{ id: "ready", label: "pick.ready" }, { id: "off", label: "pick.off" }, { id: "missing", label: "pick.missing" }];

/** Turns an agent on with its notice accepted: the one call the notice's button makes. */
export const acceptNotice = (core: Pick<CoreClient, "call">, id: string) => core.call("agents.setEnabled", { id, enabled: true, acceptNotice: true });

/** On for the user: switched on and its notice read. */
export const isOn = (a: Pick<AgentDescriptor, "enabled" | "notice" | "noticeAccepted">) => !!a.enabled && (!a.notice || !!a.noticeAccepted);

/** The notice and warning of an agent are read before it is turned on, every time it is turned on. */
export const needsNotice = (a: Pick<AgentDescriptor, "notice" | "warning">) => !!(a.notice || a.warning);

/**
 * The notice (and any warning) the user reads before an agent's first use, shown right under the
 * agent's row. Its button is the acceptance: one click, no extra checkbox.
 */
export function TurnOn({ agent, onDone, onCancel, focus = true }: { agent: AgentDescriptor; onDone: (a: AgentDescriptor) => void; onCancel: () => void; /** Off where the notice shows without the user asking: Enter must not accept it unread. */ focus?: boolean }) {
  const t = useT();
  const core = useCore();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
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

/** The row's neutral kind icon (Appendix H-7): a program on this PC, or a remote agent. Never a vendor logo. */
const agentIcon = (a: AgentDescriptor) => (a.kind === "remote" ? "globe" : a.kind === "native" ? "sparkle" : "terminal");

/** The pane's id while a form to add an agent is open. */
const ADD_ID = "add:new";

/** The switch of an agent: on for the user, off, or locked off by IT policy. */
export function AgentSwitch({ a, onToggle }: { a: AgentDescriptor; onToggle: () => void }) {
  const t = useT();
  return (
    <button type="button" className="t3-switch" role="switch" aria-checked={isOn(a)} aria-label={t("pick.switchFor", { name: a.name })}
      disabled={!!a.managed && !isOn(a)} title={a.managed ? t("policy.agentManaged") : undefined} onClick={onToggle} />
  );
}

/**
 * The settings of the selected agent (Appendix H.3), in order: status (with the switch and "Check
 * version"), the notice or key form when open, "Can be delegated to", the program (path, Install,
 * "How to install", the last install log) or the remote agent's facts, then Edit, Set key, Remove.
 */
export function AgentDetail({ a, job, check, under, actions, used, onRuntime, onOpenImprove, onToggle, onCheck, onDelegatable, onInstall }: {
  a: AgentDescriptor;
  check?: AgentCheck | "checking";
  /** The agent's install job (Install dialog), for the step and the last log. */
  job?: AgentInstallJob;
  /** The notice or key form that opens in the pane. */
  under?: ReactNode;
  /** Edit, set key, remove. */
  actions?: ReactNode;
  /** Our own numbers for the last 30 days; nothing is shown without runs. */
  used?: Used;
  /** The Runtime group (program path and environment variables) shows for an external command agent when this is given. */
  onRuntime?: (a: AgentDescriptor) => void;
  onOpenImprove?: () => void;
  onToggle: () => void;
  onCheck: () => void;
  onDelegatable: () => void;
  /** Opens the Install dialog for this agent. */
  onInstall?: () => void;
}) {
  const t = useT();
  const external = a.kind !== "native";
  const group = agentGroup(a);
  const on = isOn(a);
  return (
    <div className="ag-detail" data-testid={`agent-detail-${a.id}`}>
      <div className="ag-row">
        <span className="t3-label">{t("prov.agStatus")}</span>
        <span className="ag-val">
          <StatusLine status={agentStatus(a, job)} />
          {a.warning && <span className="t3-tag tag-write">{t("agents.warning")}</span>}
          {a.limited && <span className="t3-tag tag-limited" title={a.limited}>{t("agents.limited")}</span>}
          {external && !(group === "missing" && !on) && <AgentSwitch a={a} onToggle={onToggle} />}
          {external && a.program && <button type="button" className="t3-btn t3-btn--sm" onClick={onCheck} disabled={check === "checking"}>{t("agents.checkVersion")}</button>}
        </span>
      </div>
      <p className="t3-faint hint ag-sub">{[a.vendor, t(SOURCE[a.source ?? (external ? "config" : "builtin")])].filter(Boolean).join(DOT)}</p>
      {a.description && <p className="ag-desc">{a.description}</p>}
      {check && <p className="t3-data t3-faint">{check === "checking" ? t("upd.checking") : check.version ?? check.error}</p>}
      {under}
      {a.limited && <p className="t3-faint hint">{t("agents.processNote")}</p>}
      {group !== "missing" && (
        <div className="agent-deleg">
          <button type="button" className="t3-switch" role="switch" aria-checked={!!a.delegatable} aria-label={t("agents.canDeleg", { name: a.name })}
            disabled={!!a.delegationLocked} title={a.delegationLocked ?? t("agents.delegTitle")} onClick={onDelegatable} />
          <span>{t("agents.delegatable")}</span>
          <span className="t3-faint">{a.delegationLocked ? t("agents.neverGoogle") : a.delegatable ? t("agents.mayGive") : t("agents.neverGive")}</span>
        </div>
      )}
      {a.remote ? (
        <div className="ag-group">
          <span className="t3-label">{t("prov.agRemote")}</span>
          <p className="t3-faint hint">
            <span className="t3-tag">{isLocalWhere(a.remote.where) ? t("common.local") : t("common.cloud")}</span>{" "}
            <span className="t3-data" title={a.remote.url}>{a.remote.host}</span>
            {DOT}{t("remote.kind")}<Dot />{a.remote.streaming ? t("remote.streaming") : t("remote.noStreaming")}
            {a.remote.skills.length > 0 && <><Dot />{a.remote.skills.map((s) => s.name).join(", ")}</>}
            {a.remote.auth !== "none" && <><Dot />{a.remote.keySet ? t("remote.keySet") : t("remote.keyMissing")}</>}
          </p>
        </div>
      ) : a.program ? (
        <div className="ag-group">
          <span className="t3-label">{t("agents.program")}</span>
          <span className="t3-data agent-path" title={a.program}>{a.program}</span>
          {onInstall && !a.managed && manualSteps(a).some((s) => s.text) && <div className="missing"><span className="t3-muted hint">{t("ainst.signInWith", { command: manualSteps(a).find((s) => s.text)!.text! })}</span><OpenTerminalButton agentId={a.id} /></div>}
        </div>
      ) : external ? (
        <div className="ag-group">
          <span className="t3-label">{t("nav.howInstall")}</span>
          {a.install && <p className="agent-install">{a.install}</p>}
          {!canInstall(a) && <p className="t3-faint hint">{t("pick.installHint")}</p>}
          {onInstall && canInstall(a) && (
            <div><button type="button" className="t3-btn t3-btn--sm" disabled={job?.state === "running"} onClick={onInstall}>{t("common.install")}</button></div>
          )}
        </div>
      ) : null}
      {onRuntime && a.kind === "acp" && <RuntimeForm key={a.id} agent={a} onSaved={onRuntime} />}
      {job && job.state !== "running" && (job.error || job.log.length > 0) && (
        <div className="inst-log-box">
          <span className="t3-label">{t("ainst.lastLog")}</span>
          {job.error && <p className="hint err">{job.error}</p>}
          {job.log.length > 0 && <pre className="t3-data inst-log">{job.log.slice(-12).join("\n")}</pre>}
        </div>
      )}
      <UsedBlock used={used} {...(onOpenImprove ? { onOpenImprove } : {})} />
      {actions && <div className="conn-detail-actions">{actions}</div>}
    </div>
  );
}

/** At most this many `agents.check` calls at once in "Check all" (Appendix H-5). */
const CHECK_AT_ONCE = 4;

/** Runs `run` for every item, `limit` at a time; resolves when all are done. */
export async function inBatches<T>(items: T[], limit: number, run: (item: T) => Promise<unknown>): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await run(x).catch(() => {});
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * External agents (docs/architecture.md 4.3 B, 5.5) as a list and the settings of the selected one
 * (Appendix H): every agent the Harness knows, grouped as in the chat's picker (ready, installed
 * but off, not installed), each row with its switch. Everything is off until the user turns it on.
 */
export function AgentsPanel({ configPath, configError, hostName }: { configPath?: string; configError?: string; hostName?: string }) {
  const t = useT();
  const core = useCore();
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [checks, setChecks] = useState<Record<string, AgentCheck | "checking">>({});
  const [checkedAt, setCheckedAt] = useState<Date>();
  const [checkingAll, setCheckingAll] = useState(false);
  const [asking, setAsking] = useState<string>();
  const [showMissing, setShowMissing] = useState(false);
  const [error, setError] = useState<string>();
  /** The form open in the pane: a command agent ("new", or the config being edited) or a remote agent. */
  const [procForm, setProcForm] = useState<"new" | ProcessAgentConfig>();
  const [remoteForm, setRemoteForm] = useState(false);
  /** Settings → Features: remote (A2A) agents show, and can be added, only when it is on. They stay saved and keep working. */
  const labs = useLabs("a2a");
  /** The remote agent whose key is being set, and the typed key. */
  const [keyFor, setKeyFor] = useState<AgentDescriptor>();
  const [keyText, setKeyText] = useState("");
  /** The agent the chat's picker asked for ("How to install", "Open in Connections"). */
  const [focus, setFocus] = useState<string | undefined>(peekAgentFocus);
  const active = useViewActive();
  const app = useContext(AppStateContext);
  /** Our own use numbers of the last 30 days (`perf.stats`), for the "Used in 30 days" block. */
  const [stats, setStats] = useState<PerfStats>();
  useEffect(() => {
    if (active) void core.call("perf.stats", { days: 30 }).then(setStats, () => {});
  }, [core, active]);
  /** The agents the Install dialog is open for, and every agent's last install job. */
  const [installing, setInstalling] = useState<AgentDescriptor[]>();
  const [jobs, setJobs] = useState<Record<string, AgentInstallJob>>({});

  const groups = groupAgents((agents ?? []).filter((a) => labs || a.kind !== "remote"));
  const ids = GROUPS.flatMap((g) => groups[g.id].map((a) => a.id));
  const [rememberedId, pick] = useRememberedSelection("agents", ids);
  const adding = procForm === "new" || remoteForm;
  const selectedId = adding ? ADD_ID : rememberedId;
  const current = agents?.find((a) => a.id === selectedId);

  const replace = (a: AgentDescriptor) => setAgents((xs) => xs?.map((x) => (x.id === a.id ? a : x)));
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
  // Agents installed or removed outside the app: read again on coming back to the window.
  useWindowShown(() => void load());

  // The chat's picker asks for one agent: select it, so its settings show.
  useEffect(() => {
    const on = (e: Event) => setFocus((e as CustomEvent<string>).detail);
    window.addEventListener(AGENT_FOCUS_EVENT, on);
    return () => window.removeEventListener(AGENT_FOCUS_EVENT, on);
  }, []);
  useEffect(() => {
    if (!focus || !active || !agents) return;
    if (agents.some((a) => a.id === focus)) {
      setProcForm(undefined);
      setRemoteForm(false);
      pick(focus);
    }
    setFocus(undefined);
    clearAgentFocus();
  }, [focus, active, agents, pick]);

  const check = (id: string) => {
    setChecks((c) => ({ ...c, [id]: "checking" }));
    return core.call("agents.check", { id }).then((r) => setChecks((c) => ({ ...c, [id]: r })), (e: Error) => setChecks((c) => ({ ...c, [id]: { error: e.message } })));
  };
  const installed = (agents ?? []).filter((a) => a.kind !== "native" && a.program);
  /** On a click only: the version check of every installed agent, four at a time. */
  const checkAll = async () => {
    setCheckingAll(true);
    await inBatches(installed, CHECK_AT_ONCE, (a) => check(a.id));
    setCheckingAll(false);
    setCheckedAt(new Date());
  };
  const toggle = (a: AgentDescriptor) => {
    setError(undefined);
    if (isOn(a)) {
      core.call("agents.setEnabled", { id: a.id, enabled: false }).then(replace, (e: Error) => setError(e.message));
    } else if (a.notice && !a.noticeAccepted) {
      // The notice opens in the agent's pane.
      setProcForm(undefined);
      setRemoteForm(false);
      pick(a.id);
      setAsking(a.id);
    } else {
      core.call("agents.setEnabled", { id: a.id, enabled: true }).then(replace, (e: Error) => setError(e.message));
    }
  };

  const item = (a: AgentDescriptor): ListDetailItem => ({
    id: a.id,
    title: a.name,
    icon: agentIcon(a),
    status: <StatusLine status={agentStatus(a, jobs[a.id])} />,
    ...(a.kind !== "native" && !(agentGroup(a) === "missing" && !isOn(a)) ? { end: <AgentSwitch a={a} onToggle={() => toggle(a)} /> } : {}),
  });
  // Agents that are not installed are folded by default: the list starts with the ones you can use.
  const missingOpen = showMissing || groups.missing.some((a) => a.id === selectedId);
  const listGroups: ListDetailGroup[] = GROUPS.filter((g) => groups[g.id].length > 0).map((g) => ({
    id: g.id, label: t(g.label), items: groups[g.id].map(item),
    ...(g.id === "missing" ? { fold: { open: missingOpen, onToggle: () => setShowMissing(!missingOpen) } } : {}),
  }));
  // While a form to add an agent is open it has its own entry, so its pane has a heading.
  if (adding) listGroups.push({ id: "add", label: t("prov.agAdd"), items: [{ id: ADD_ID, title: remoteForm ? t("remote.add") : t("agents.addCmd"), icon: remoteForm ? "globe" : "terminal", status: null }] });
  const missingInstallable = groups.missing.filter(canInstall);
  const closeForms = () => { setProcForm(undefined); setRemoteForm(false); };

  const detail = remoteForm && labs ? (
    <RemoteAgentForm onClose={closeForms}
      onSaved={(a, warning) => {
        closeForms();
        setError(warning);
        setAgents((xs) => [...(xs ?? []).filter((x) => x.id !== a.id), a]);
        pick(a.id);
      }} />
  ) : procForm === "new" ? (
    <ProcessAgentForm key="new" onClose={closeForms}
      onSaved={(a) => {
        closeForms();
        setAgents((xs) => (xs?.some((x) => x.id === a.id) ? xs.map((x) => (x.id === a.id ? a : x)) : [...(xs ?? []), a]));
        pick(a.id);
      }} />
  ) : current && procForm ? (
    <ProcessAgentForm key={procForm.id} initial={procForm} onClose={closeForms}
      onSaved={(a) => {
        closeForms();
        setAgents((xs) => xs?.map((x) => (x.id === a.id ? a : x)));
      }} />
  ) : current ? (
    <AgentDetail a={current} check={checks[current.id]} used={current.kind === "native" ? undefined : usedFor(stats?.models, [current.id])} onRuntime={replace}
      {...(app ? { onOpenImprove: () => app.setView("improve") } : {})} {...(jobs[current.id] ? { job: jobs[current.id] } : {})}
      onInstall={() => setInstalling([current])}
      onToggle={() => toggle(current)}
      onCheck={() => void check(current.id)}
      onDelegatable={() => void core.call("agents.setDelegatable", { id: current.id, delegatable: !current.delegatable }).then(replace, (e: Error) => setError(e.message))}
      under={asking === current.id ? (
        <TurnOn agent={current} onDone={(x) => { replace(x); setAsking(undefined); }} onCancel={() => setAsking(undefined)} />
      ) : keyFor?.id === current.id && keyFor.remote ? (
        <div className="agent-notice agent-notice--row" role="dialog" aria-label={t("remote.keyFor", { name: keyFor.name })}>
          <span className="t3-label">{t("remote.keyFor", { name: keyFor.name })}</span>
          <input className="t3-input t3-data" type="password" autoComplete="off" autoFocus value={keyText} onChange={(e) => setKeyText(e.target.value)} placeholder={t("remote.keyPh")} />
          <p className="t3-faint hint">{keysKept() ? t("remote.keyShell") : t("remote.keyBrowser")}</p>
          <div className="perm-actions">
            <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void saveKey()}>{keyText.trim() ? t("common.save") : t("remote.clearKey")}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setKeyFor(undefined)}>{t("common.cancel")}</button>
          </div>
        </div>
      ) : undefined}
      actions={
        <>
          {current.editable && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("agents.processConfig", { id: current.id }).then(setProcForm, (e: Error) => setError(e.message))}>{t("common.edit")}</button>}
          {current.remote && current.remote.auth !== "none" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => { setAsking(undefined); setKeyFor(current); setKeyText(""); }}>{t("remote.setKey")}</button>}
          {current.remote && <ConfirmRemove key={`remote:${current.id}`} name={current.name} onRemove={() => void removeRemote(current)} />}
          {current.editable && <ConfirmRemove key={`process:${current.id}`} name={current.name} onRemove={() => void core.call("agents.removeProcess", { id: current.id }).then(() => setAgents((xs) => xs?.filter((x) => x.id !== current.id)), (e: Error) => setError(e.message))} />}
        </>
      } />
  ) : null;

  const when = checkedAt && (Date.now() - checkedAt.getTime() < 60_000 ? t("prov.agCheckedNow") : t("prov.agCheckedAt", { time: checkedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }));
  return (
    <>
      {configError && <div className="run-error notice" role="alert"><b>{t("agents.notLoaded")}</b> {configError}</div>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {/* One row, as in Providers: the explanation (the PC's name on hover) and "Check all" at its right. */}
      <div className="prov-top">
        <div className="prov-pc" title={hostName ? t("prov.agForThisPc", { name: hostName }) : undefined}>
          <span className="t3-label">{t("conn.agents")}<Info text={t("pick.lead")} more={t.rich("agents.lead", { cmd: <span className="t3-data">t3lab</span>, path: <span className="t3-data">{configPath || "agents.json"}</span> })} /></span>
        </div>
        <span className="prov-checkall">
          <span className="t3-faint" role="status">{checkingAll ? t("prov.checking") : when}</span>
          <button type="button" className="t3-btn t3-btn--sm" disabled={checkingAll || installed.length === 0} onClick={() => void checkAll()}>{t("prov.agCheckAll")}</button>
        </span>
      </div>
      {!agents && <p className="t3-faint hint" role="status">{t("common.loading")}</p>}
      {agents && (
        <ListDetail label={t("conn.agents")} groups={listGroups} {...(selectedId ? { selected: selectedId } : {})}
          onSelect={(id) => { if (id !== ADD_ID) { closeForms(); pick(id); } }} detail={detail} showDetail={adding || !!procForm}
          footer={
            <>
              <button type="button" className="t3-btn t3-btn--sm" disabled={adding} onClick={() => { setKeyFor(undefined); setAsking(undefined); setProcForm("new"); }}>{t("agents.addCmd")}</button>
              {labs && <button type="button" className="t3-btn t3-btn--sm" disabled={adding} onClick={() => { setKeyFor(undefined); setAsking(undefined); setRemoteForm(true); }}>{t("remote.add")}</button>}
              {missingInstallable.length > 0 && (
                <button type="button" className="t3-btn t3-btn--sm" title={t("ainst.installMissingTitle")} onClick={() => setInstalling(missingInstallable)}>{t("ainst.installMissing")}</button>
              )}
            </>
          } />
      )}
      {installing && (
        <AgentInstallDialog agents={installing} onClose={() => setInstalling(undefined)}
          onJob={(id, job) => setJobs((j) => ({ ...j, [id]: job }))}
          onInstalled={replace} onTurnedOn={replace} />
      )}
    </>
  );
}
