/**
 * Install one or more agents' CLIs (agents.install). Shows what will be installed and the exact
 * commands first; Install runs them one agent at a time with a live log; the end shows each
 * agent's result and its sign-in step to copy. The app never signs in for the user.
 */
import type { AgentDescriptor, AgentInstallJob, AgentInstallTools } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { canInstall, installInOrder, manualSteps, runSteps, stepLine, type InstallRun } from "../core/agentInstall";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { TurnOn, isOn, needsNotice } from "./AgentsPanel";

type Phase = "ready" | "running" | "finished";

/** One agent's state line: waiting, installing step n of m, installed, failed, cancelled. */
export function InstallState({ a, job, phase }: { a: AgentDescriptor; job?: AgentInstallJob; phase: Phase }) {
  const t = useT();
  if (!canInstall(a)) return <span className="t3-status t3-status--ring">{t("ainst.manual")}</span>;
  if (!job) return <span className="t3-status t3-status--ring">{phase === "ready" ? t("ainst.toInstall") : phase === "running" ? t("ainst.waiting") : t("ainst.notStarted")}</span>;
  if (job.state === "running") return <span className="t3-status t3-status--run" role="status">{t("ainst.installing", { step: job.step + 1, steps: job.steps })}</span>;
  if (job.state === "done") return <span className="t3-status t3-status--ok">{t("ainst.installed")}</span>;
  if (job.state === "cancelled") return <span className="t3-status t3-status--ring">{t("ainst.cancelled")}</span>;
  return <span className="t3-status t3-status--err">{t("ainst.failed")}</span>;
}

function CopyLine({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <span className="inst-copy">
      <code className="t3-data inst-cmd">{text}</code>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}>
        {copied ? t("common.copied") : t("common.copy")}
      </button>
    </span>
  );
}

/** Opens a terminal that shows the agent's sign-in command (agents.openTerminal); the user types it there. */
export function OpenTerminalButton({ agentId }: { agentId: string }) {
  const t = useT();
  const core = useCore();
  const [error, setError] = useState<string>();
  const open = () => {
    setError(undefined);
    core.call("agents.openTerminal", { id: agentId }).then((r) => !r.opened && setError(t("ainst.noTerminal")), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <>
      <button type="button" className="t3-btn t3-btn--sm" onClick={open}>{t("ainst.openTerminal")}</button>
      {error && <span className="hint err" role="alert">{error}</span>}
    </>
  );
}

/**
 * An agent just installed and still off: turned on here, by the user's own button. One with a notice
 * or a warning shows it, and its button is the acceptance.
 */
export function InstallTurnOn({ agent, onTurnedOn }: { agent: AgentDescriptor; onTurnedOn: (a: AgentDescriptor) => void }) {
  const t = useT();
  const core = useCore();
  const notice = needsNotice(agent);
  const [asking, setAsking] = useState(notice);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (done || isOn(agent)) return <span className="t3-status t3-status--ok" role="status">{t("ainst.turnedOn")}</span>;
  if (agent.managed) return <span className="t3-faint hint">{t("policy.agentManaged")}</span>;
  const turnedOn = (a: AgentDescriptor) => {
    setDone(true);
    onTurnedOn(a);
  };
  if (asking) return <TurnOn agent={agent} focus={false} onDone={turnedOn} onCancel={() => setAsking(false)} />;
  const turnOn = () => {
    if (notice) return setAsking(true);
    setBusy(true);
    setError(undefined);
    core.call("agents.setEnabled", { id: agent.id, enabled: true }).then(turnedOn, (e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  return (
    <div>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={turnOn}>{t("welcome.turnOn")}</button>
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}

/** The agents with their commands, states, errors and (once installed) their sign-in steps. */
export function InstallList({ agents, jobs, tools, phase, onTurnedOn }: { agents: AgentDescriptor[]; jobs: Record<string, AgentInstallJob>; tools?: AgentInstallTools; phase: Phase; onTurnedOn?: (a: AgentDescriptor) => void }) {
  const t = useT();
  return (
    <ol className="inst-list">
      {agents.map((a) => {
        const job = jobs[a.id];
        const run = runSteps(a);
        const manual = manualSteps(a);
        // The Core opens the window on the first step that has a command.
        const terminal = manual.find((s) => s.text);
        const missingTool = run.find((s) => s.command && tools && !tools[s.command])?.command;
        // Before Install: every step, so the user sees all of it. Afterwards: what they still do themselves.
        const showManual = !canInstall(a) || phase === "ready" || job?.state === "done";
        return (
          <li key={a.id} className="inst-item" data-agent={a.id}>
            <div className="inst-head">
              <b>{a.name}</b>
              <InstallState a={a} job={job} phase={phase} />
            </div>
            {run.length > 0 && (
              <ul className="inst-steps">
                {run.map((s) => <li key={stepLine(s)}><span className="t3-faint">{s.label}</span> <code className="t3-data inst-cmd">{stepLine(s)}</code></li>)}
              </ul>
            )}
            {missingTool && !job && <p className="hint err">{missingTool === "npm" ? t("ainst.noNpm") : t("ainst.noUv")}</p>}
            {job?.error && <p className="hint err" role="alert">{job.error}</p>}
            {onTurnedOn && phase === "finished" && job?.state === "done" && job.agent?.program && <InstallTurnOn agent={job.agent} onTurnedOn={onTurnedOn} />}
            {showManual && manual.length > 0 && (
              <div className="inst-manual">
                <span className="t3-label">{canInstall(a) ? t("ainst.then") : t("ainst.yourself")}</span>
                {manual.map((s) => (
                  <div key={s.label} className="inst-manual-step">
                    <span>{s.label}</span>
                    {s.text && <CopyLine text={s.text} />}
                    {s === terminal && job?.state === "done" && <OpenTerminalButton agentId={a.id} />}
                    {s.url && <span className="t3-data t3-faint">{s.url}</span>}
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function AgentInstallDialog({ agents, stopOnError, onClose, onJob, onInstalled, onTurnedOn }: {
  agents: AgentDescriptor[];
  /** Install all: the first agent that fails or is cancelled stops the rest (they show "Not started"). */
  stopOnError?: boolean;
  onClose: () => void;
  /** Every job update, for the rows behind the dialog. */
  onJob?: (id: string, job: AgentInstallJob) => void;
  /** An agent the install finished with (its descriptor looked up again). */
  onInstalled?: (a: AgentDescriptor) => void;
  /** With this, an installed agent can be turned on in the dialog; it gets the agent as turned on. */
  onTurnedOn?: (a: AgentDescriptor) => void;
}) {
  const t = useT();
  const core = useCore();
  const dialog = useRef<HTMLDialogElement>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [jobs, setJobs] = useState<Record<string, AgentInstallJob>>({});
  const [logFor, setLogFor] = useState<string>();
  const [tools, setTools] = useState<AgentInstallTools>();
  const run = useRef<InstallRun>();
  const log = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open && typeof d.showModal === "function") d.showModal();
    core.call("agents.installTools", {}).then(setTools, () => {});
  }, [core]);
  useEffect(() => () => run.current?.cancel(), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [jobs, logFor]);

  const ready = agents.filter((a) => canInstall(a) && !runSteps(a).some((s) => s.command && tools && !tools[s.command]));
  const start = () => {
    setPhase("running");
    const r = installInOrder(core, ready.map((a) => a.id), (id, job) => {
      setJobs((j) => ({ ...j, [id]: job }));
      setLogFor(id);
      onJob?.(id, job);
      if (job.state !== "running" && job.agent) onInstalled?.(job.agent);
    }, { stopOnError: !!stopOnError });
    run.current = r;
    void r.done.finally(() => {
      run.current = undefined;
      setPhase("finished");
    });
  };
  const close = () => {
    if (phase !== "running") onClose();
  };

  const title = agents.length === 1 ? t("ainst.titleOne", { name: agents[0]!.name }) : t("ainst.titleMany", { count: agents.length });
  const lines = logFor ? jobs[logFor]?.log ?? [] : [];
  return (
    <dialog ref={dialog} className="proj-dialog inst-dialog" aria-labelledby="inst-dialog-title" onCancel={(e) => { e.preventDefault(); close(); }}>
      <div className="proj-dialog-form">
        <div className="proj-dialog-head">
          <h2 id="inst-dialog-title" className="t3-title">{title}</h2>
          <button type="button" className="t3-icon-btn" aria-label={t("common.close")} onClick={close} disabled={phase === "running"}>
            <i className="codicon codicon-close" aria-hidden="true" />
          </button>
        </div>
        <div className="proj-dialog-body">
          <p className="t3-muted inst-lead">{t("ainst.lead")}</p>
          <InstallList agents={agents} jobs={jobs} phase={phase} {...(tools ? { tools } : {})} {...(onTurnedOn ? { onTurnedOn } : {})} />
          {lines.length > 0 && (
            <section className="inst-log-box" aria-label={t("ainst.log")}>
              <span className="t3-label">{t("ainst.logOf", { name: agents.find((a) => a.id === logFor)?.name ?? "" })}</span>
              <pre ref={log} className="t3-data inst-log" aria-live="polite">{lines.slice(-60).join("\n")}</pre>
            </section>
          )}
        </div>
        <div className="proj-dialog-foot">
          {phase === "finished" && <span className="t3-muted">{t("ainst.summary", { ok: Object.values(jobs).filter((j) => j.state === "done").length, count: ready.length })}</span>}
          {phase === "finished" && stopOnError && Object.values(jobs).some((j) => j.state === "failed") && Object.keys(jobs).length < ready.length && <span className="t3-muted">{t("ainst.stopped")}</span>}
          <span className="grow" />
          {phase === "ready" && (
            <>
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.cancel")}</button>
              <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" onClick={start} disabled={!ready.length}>
                {ready.length > 1 ? t("ainst.installCount", { count: ready.length }) : t("common.install")}
              </button>
            </>
          )}
          {phase === "running" && <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => run.current?.cancel()}>{t("common.cancel")}</button>}
          {phase === "finished" && <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" onClick={onClose} autoFocus>{t("common.close")}</button>}
        </div>
      </div>
    </dialog>
  );
}
