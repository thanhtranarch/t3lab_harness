import type { AgentDescriptor, CliPathStatus, DiscoveredProject, DiscoverScan, ItPolicyState, ProjectDiscovery, ProviderAccount } from "@t3lab/protocol";
import type { ReactNode } from "react";
import { canInstall } from "../core/agentInstall";
import type { CoreClient } from "../core/client";
import { formatDate, formatRelative, useT, type MessageKey, type T } from "../i18n";
import { TurnOn, isOn, needsNotice } from "./AgentsPanel";
import { agentGroup } from "./agentGroups";
import { subagentAvatar } from "./subagentAvatar";
import { PolicyNote } from "./PolicyNote";
import { SETUP_STEPS, stepMark, type DesignAppLine, type IdeaId, type SetupStep, type StepsDone } from "./setupSteps";
import { T3Icon } from "./T3Icon";

/* ---- what the screen decides from the data (pure, tested) ---------------------------------- */

/** External agents the user has on: listed with their state. */
export const externalOn = (agents: AgentDescriptor[]) => agents.filter((a) => a.kind !== "native" && isOn(a));

/** The agents "Add more agents" offers: known ACP agents that are not on. */
export const gridAgents = (agents: AgentDescriptor[]) => agents.filter((a) => a.kind === "acp" && !isOn(a));

export type GridAction = "turnOn" | "install" | "setUp";

/** Installed but off: Turn on. Not installed and installable here: Install. Anything else: Set up in Connections. */
export function gridAction(a: AgentDescriptor): GridAction {
  if (agentGroup(a) !== "missing") return "turnOn";
  return canInstall(a) ? "install" : "setUp";
}

/** The agents "Install all" installs: those in the grid that T3Lab can install here. */
export const installAllAgents = (agents: AgentDescriptor[]) => gridAgents(agents).filter((a) => gridAction(a) === "install");

/** "Open sign-in page" shows for an agent whose vendor page is known, until it answers. */
export const showsSignIn = (a: Pick<AgentDescriptor, "signInUrl" | "status">) => !!a.signInUrl && a.status !== "ready";

/** What "Open sign-in page" did for one agent: the browser started or not (then the page is shown to open by hand), or an error. */
export type SignInState = { opened: boolean; url: string } | { error: string };

export { needsNotice };

/** Start is open when the Assistant has a model or one external agent answers. */
export const canStart = (assistantReady: boolean, agents: AgentDescriptor[]) => assistantReady || externalOn(agents).some((a) => a.status === "ready");

/** A folder from the history is chosen at first when it is on this PC and not a project yet. */
export const startsChecked = (p: Pick<DiscoveredProject, "exists" | "projectId">) => p.exists && !p.projectId;

/** "3 days ago" for a recent folder, the date for an old one. */
export function lastUsedText(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return now - ms > 30 * 86_400_000 ? formatDate(iso) : formatRelative(iso, undefined, now);
}

const SOURCE_NAME: Record<DiscoverScan["source"], string> = { "claude-code": "Claude Code", codex: "Codex" };

/** The one quiet line under the list: what was read, what was not found, what was cut short. */
export function scanSummary(scanned: DiscoverScan[], t: T): string[] {
  const read = scanned.filter((s) => s.found && s.files > 0).map((s) => t("welcome.scanSessions", { count: s.files, source: SOURCE_NAME[s.source] }));
  return [
    ...(read.length ? [t("welcome.scanRead", { list: read.join(", ") })] : []),
    ...scanned.filter((s) => !s.found).map((s) => t("welcome.scanMissing", { source: SOURCE_NAME[s.source] })),
    ...scanned.filter((s) => s.found && s.truncated).map((s) => t("welcome.scanTruncated", { source: SOURCE_NAME[s.source] })),
  ];
}


const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Adds the chosen folders as projects, one by one. A folder the Core refuses (it flags some, and
 * says why) keeps the Core's message and stays unchecked; nothing is accepted on the user's behalf
 * (no `acceptFlagged`): the "choose a folder" dialog is where that decision is made.
 */
export async function addFolders(core: Pick<CoreClient, "call">, items: DiscoveredProject[], onRow: (folder: string, state: FolderState) => void): Promise<void> {
  for (const p of items) {
    try {
      await core.call("project.create", { name: p.name, rootFolder: p.folder });
      onRow(p.folder, { checked: false, added: true });
    } catch (e) {
      onRow(p.folder, { checked: false, error: errorText(e) });
    }
  }
}

/* ---- layout -------------------------------------------------------------------------------- */

/** One row of the page: its name in the left column, its content on the right. */
export function Row({ label, children, id }: { label: string; children: ReactNode; id?: string }) {
  return (
    <section className="welcome-row" aria-labelledby={`welcome-${id ?? label}`}>
      <h2 className="t3-label welcome-label" id={`welcome-${id ?? label}`}>{label}</h2>
      <div className="welcome-body">{children}</div>
    </section>
  );
}

/** A small round avatar with the maker's initial, in a data colour (the same as in the chat's agent rows). */
export function AgentAvatar({ name, vendor }: { name: string; vendor?: string }) {
  const a = subagentAvatar({ label: name, ...(vendor ? { vendor } : {}) });
  return <span className="subs-avatar welcome-avatar" style={{ ["--c" as string]: a.colour }} aria-hidden="true">{a.letter}</span>;
}

/* ---- Setup: the steps in the sidebar, the footer of each step ------------------------------- */

const STEP_NAME: Record<SetupStep, MessageKey> = { ai: "welcome.stepAi", apps: "welcome.stepApps", project: "welcome.stepProject", start: "welcome.stepStart" };

/**
 * The sidebar of the setup: one row per step (its number, or a check once it is set up; its name; a
 * short meta; a status dot), the current one in the surface-3 style of a current row. Under the
 * list: every step can be skipped, and Skip setup ends it at once.
 */
export function SetupNav({ current, done, metas, hostName, everything, onPick, onSkipAll }: {
  current: SetupStep;
  done: StepsDone;
  /** The short text at the right of each row. */
  metas: Partial<Record<SetupStep, string>>;
  hostName?: string;
  /** Set up everything (V06), shown under the steps. */
  everything?: ReactNode;
  onPick: (step: SetupStep) => void;
  onSkipAll: () => void;
}) {
  const t = useT();
  return (
    <>
      <div className="side-head">
        <span className="t3-label">{t("welcome.setUpLabel")}</span>
      </div>
      <nav className="side-body setup-nav" aria-label={t("welcome.stepsLabel")}>
        <ol className="setup-steps">
          {SETUP_STEPS.map((s) => {
            const mark = stepMark(s, done);
            const isDone = mark.kind === "done";
            return (
              <li key={s}>
                <button type="button" className="item setup-step" aria-current={s === current ? "step" : undefined} data-step={s} data-done={isDone ? "" : undefined} onClick={() => onPick(s)}>
                  <span className="setup-mark" aria-hidden="true">{mark.kind === "done" ? <i className="codicon codicon-check" /> : mark.n}</span>
                  <span className="item-title">{t(STEP_NAME[s])}</span>
                  {metas[s] && <span className="setup-meta">{metas[s]}</span>}
                  {s !== "start" && <span className={`sect-dot t3-status t3-status--${isDone ? "ok" : "ring"}`} aria-hidden="true" />}
                  {isDone && <span className="sr-only">{t("welcome.stepDone")}</span>}
                </button>
              </li>
            );
          })}
        </ol>
        {everything}
        <div className="setup-note">
          {hostName && <p className="t3-faint hint">{t.rich("welcome.settingUp", { host: <span className="t3-data">{hostName}</span> })}</p>}
          <p className="t3-faint hint">{t("welcome.sideNote")}</p>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onSkipAll}>{t("welcome.skipSetup")}</button>
        </div>
      </nav>
    </>
  );
}

/** Back, Skip (while the step is not set up) and Continue under a step. Start has its own buttons. */
export function StepFooter({ step, done, primary = true, onBack, onNext }: { step: SetupStep; done: boolean; /** Continue is the step's main button. */ primary?: boolean; onBack: () => void; onNext: () => void }) {
  const t = useT();
  return (
    <footer className="setup-footer">
      {step !== SETUP_STEPS[0] && <button type="button" className="t3-btn" onClick={onBack}>{t("welcome.back")}</button>}
      <span className="grow" />
      {!done && <button type="button" className="t3-btn t3-btn--ghost" onClick={onNext}>{t("welcome.skipStep")}</button>}
      <button type="button" className={`t3-btn${primary ? " t3-btn--primary" : ""}`} onClick={onNext}>{t("welcome.continue")}</button>
    </footer>
  );
}

/* ---- AI: one way to reach a model ------------------------------------------------------------ */

export type AiWay = "key" | "app" | "local";
const AI_WAYS: { id: AiWay; name: MessageKey; text: MessageKey }[] = [
  { id: "key", name: "welcome.aiKey", text: "welcome.aiKeyText" },
  { id: "app", name: "welcome.aiApp", text: "welcome.aiAppText" },
  { id: "local", name: "welcome.aiLocal", text: "welcome.aiLocalText" },
];

/** The three ways to connect a model. A key and a sign-in open under the cards (`open`); a local model is set up in Connections. */
export function AiWays({ open, onPick }: { open?: AiWay; onPick: (way: AiWay) => void }) {
  const t = useT();
  return (
    <ul className="setup-ways" aria-label={t("welcome.aiWays")}>
      {AI_WAYS.map((w) => (
        <li key={w.id}>
          <button type="button" className="t3-card setup-way" data-way={w.id} {...(w.id === "local" ? {} : { "aria-expanded": open === w.id })} onClick={() => onPick(w.id)}>
            <span className="setup-way-name">{t(w.name)}<i className={`codicon codicon-${w.id === "local" ? "arrow-right" : open === w.id ? "chevron-up" : "chevron-down"}`} aria-hidden="true" /></span>
            <span className="t3-muted setup-way-text">{t(w.text)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ---- Agents -------------------------------------------------------------------------------- */

export function AssistantLine({ native, accounts, onAddModel }: { native?: AgentDescriptor; accounts: ProviderAccount[] | undefined; onAddModel: () => void }) {
  const t = useT();
  const ready = !!accounts?.length;
  return (
    <li className="welcome-line">
      <AgentAvatar name={native?.name ?? t("welcome.assistant")} />
      <span className="welcome-name">{native?.name ?? t("welcome.assistant")}</span>
      <span className="welcome-state">
        {!accounts ? <span className="t3-faint">{t("common.loading")}</span> : ready ? <span className="t3-status t3-status--ok">{t("welcome.ready")}</span> : <span className="t3-status t3-status--warn">{t("welcome.assistantNeedsModel")}</span>}
      </span>
      {accounts && !ready && <button type="button" className="t3-btn t3-btn--sm" onClick={onAddModel}>{t("welcome.addModel")}</button>}
    </li>
  );
}

/** "Open sign-in page": opens the vendor's own page in the browser. T3Lab never signs in or reads anything there. */
export function SignInButton({ a, onSignIn }: { a: AgentDescriptor; onSignIn: () => void }) {
  const t = useT();
  if (!showsSignIn(a)) return null;
  return (
    <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={t("welcome.signInTitle")} onClick={onSignIn}>
      {t("welcome.signIn")}<i className="codicon codicon-link-external" aria-hidden="true" />
    </button>
  );
}

/** Under the agent: the page opened (sign in there, then in the agent's CLI), the address to open by hand, or the error. */
export function SignInNote({ state }: { state?: SignInState }) {
  const t = useT();
  if (!state) return null;
  if ("error" in state) return <p className="hint err" role="alert">{state.error}</p>;
  return (
    <p className="t3-muted hint welcome-signin" role="status">
      {t.rich(state.opened ? "welcome.signInOpened" : "welcome.signInNotOpened", { url: <span className="t3-data">{state.url}</span> })}
    </p>
  );
}

export function ExternalLine({ a, signIn, onDetails, onSignIn }: { a: AgentDescriptor; signIn?: SignInState; onDetails: () => void; onSignIn: () => void }) {
  const t = useT();
  const ready = a.status === "ready";
  return (
    <li className="welcome-entry" data-agent={a.id}>
      <div className="welcome-line">
        <AgentAvatar name={a.name} {...(a.vendor ? { vendor: a.vendor } : {})} />
        <span className="welcome-name">{a.name}</span>
        <span className="welcome-state">
          {ready ? <span className="t3-status t3-status--ok">{t("welcome.ready")}</span> : <span className="t3-status t3-status--warn">{a.detail ?? t("agents.unavailable")}</span>}
        </span>
        <SignInButton a={a} onSignIn={onSignIn} />
        {!ready && <button type="button" className="t3-btn t3-btn--sm" onClick={onDetails}>{t("welcome.details")}</button>}
      </div>
      <SignInNote {...(signIn ? { state: signIn } : {})} />
    </li>
  );
}

/** One known agent that is not on: its state and the one button that moves it forward. */
export function GridCard({ a, asking, busy, error, signIn, onTurnOn, onTurnedOn, onCancelAsk, onInstall, onSetUp, onSignIn }: {
  a: AgentDescriptor;
  signIn?: SignInState;
  onSignIn: () => void;
  /** Its notice is open under it. */
  asking: boolean;
  busy: boolean;
  error?: string;
  onTurnOn: () => void;
  onTurnedOn: (a: AgentDescriptor) => void;
  onCancelAsk: () => void;
  onInstall: () => void;
  onSetUp: () => void;
}) {
  const t = useT();
  const action = gridAction(a);
  const state = action === "turnOn" ? t("welcome.installedOff") : t("welcome.notInstalled");
  return (
    <li className="welcome-card" data-agent={a.id}>
      <div className="welcome-line">
        <AgentAvatar name={a.name} {...(a.vendor ? { vendor: a.vendor } : {})} />
        <span className="welcome-name">
          {a.name}
          <span className="welcome-sub">{state}</span>
        </span>
        <SignInButton a={a} onSignIn={onSignIn} />
        {action === "turnOn" && <button type="button" className="t3-btn t3-btn--sm" disabled={busy || asking || !!a.managed} title={a.managed ? t("policy.agentManaged") : undefined} onClick={onTurnOn}>{t("welcome.turnOn")}</button>}
        {action === "install" && <button type="button" className="t3-btn t3-btn--sm" onClick={onInstall}>{t("common.install")}</button>}
        {action === "setUp" && <button type="button" className="t3-btn t3-btn--sm" onClick={onSetUp}>{t("welcome.setUp")}</button>}
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      <SignInNote {...(signIn ? { state: signIn } : {})} />
      {asking && <TurnOn agent={a} onDone={onTurnedOn} onCancel={onCancelAsk} />}
    </li>
  );
}

export function AgentsRow({ native, accounts, agents, expanded, onExpand, asking, busyId, errors, signIns = {}, onAddModel, onDetails, onTurnOn, onTurnedOn, onCancelAsk, onInstall, onInstallAll, onSetUp, onSignIn, onAddCommand }: {
  native?: AgentDescriptor;
  accounts: ProviderAccount[] | undefined;
  agents: AgentDescriptor[] | undefined;
  expanded: boolean;
  onExpand: () => void;
  asking?: string;
  busyId?: string;
  errors: Record<string, string>;
  /** What "Open sign-in page" did, per agent. */
  signIns?: Record<string, SignInState>;
  onAddModel: () => void;
  onDetails: (id: string) => void;
  onTurnOn: (a: AgentDescriptor) => void;
  onTurnedOn: (a: AgentDescriptor) => void;
  onCancelAsk: () => void;
  onInstall: (a: AgentDescriptor) => void;
  /** Install all: the agents T3Lab can install here, in one window, one after another. */
  onInstallAll: (agents: AgentDescriptor[]) => void;
  onSetUp: (id: string) => void;
  onSignIn: (a: AgentDescriptor) => void;
  onAddCommand: () => void;
}) {
  const t = useT();
  const on = externalOn(agents ?? []);
  const more = gridAgents(agents ?? []);
  const all = installAllAgents(agents ?? []);
  return (
    <Row label={t("welcome.agents")} id="agents">
      <ul className="welcome-lines">
        <AssistantLine {...(native ? { native } : {})} accounts={accounts} onAddModel={onAddModel} />
        {on.map((a) => <ExternalLine key={a.id} a={a} {...(signIns[a.id] ? { signIn: signIns[a.id]! } : {})} onDetails={() => onDetails(a.id)} onSignIn={() => onSignIn(a)} />)}
      </ul>
      <div className="welcome-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost welcome-more" aria-expanded={expanded} onClick={onExpand}>
          {t("welcome.addMore")}<i className={`codicon codicon-chevron-${expanded ? "up" : "down"}`} aria-hidden="true" />
        </button>
        {all.length > 0 && (
          <button type="button" className="t3-btn t3-btn--sm" title={t("welcome.installAllTitle")} onClick={() => onInstallAll(all)}>
            {t("welcome.installAll", { count: all.length })}
          </button>
        )}
      </div>
      {expanded && (
        <>
          <ul className="welcome-grid">
            {more.map((a) => (
              <GridCard key={a.id} a={a} asking={asking === a.id} busy={busyId === a.id} {...(errors[a.id] ? { error: errors[a.id]! } : {})} {...(signIns[a.id] ? { signIn: signIns[a.id]! } : {})}
                onTurnOn={() => onTurnOn(a)} onTurnedOn={onTurnedOn} onCancelAsk={onCancelAsk} onInstall={() => onInstall(a)} onSetUp={() => onSetUp(a.id)} onSignIn={() => onSignIn(a)} />
            ))}
          </ul>
          <div className="welcome-line welcome-other">
            <span className="welcome-name t3-muted">{t("welcome.anyAcp")}</span>
            <button type="button" className="t3-btn t3-btn--sm" onClick={onAddCommand}>{t("welcome.addCommand")}</button>
          </div>
        </>
      )}
    </Row>
  );
}

/* ---- Design apps ----------------------------------------------------------------------------- */

const APP_TONE: Record<DesignAppLine["state"], string> = {
  answering: "ok", waiting: "ok", checking: "run", update: "warn", connect: "ring", missing: "ring", planned: "ring", unavailable: "ring",
};

/** The line under a design app's name: which versions answer, or what it needs next. */
export function designAppText(l: DesignAppLine, t: T): string {
  switch (l.state) {
    case "answering": return l.versions.length ? t("welcome.appsAnswering", { list: l.versions.join(", ") }) : t("welcome.appsAnsweringN", { count: l.count });
    case "waiting": return t("welcome.appsWaiting", { app: l.name });
    case "checking": return t("welcome.appsChecking");
    case "update": return t("welcome.appsUpdate");
    case "connect": return l.kind === "addin" ? t("welcome.appsConnectAddin") : t("welcome.appsConnectBridge");
    case "missing": return t("welcome.appsMissing");
    case "planned": return t("welcome.appsPlanned");
    case "unavailable": return l.detail ?? t("welcome.appsUnavailable");
  }
}

/** Every design app, one row each: no version to pick, the harness connects all of them. */
export function DesignAppList({ lines, busyId, errors, notes }: {
  lines: DesignAppLine[] | undefined;
  /** The app Connect all is working on now. */
  busyId?: string;
  /** What went wrong for an app, in the Core's words. */
  errors: Record<string, string>;
  /** After an install: restart the program to load the add-in. */
  notes: Record<string, string>;
}) {
  const t = useT();
  if (!lines) return <p className="t3-faint hint" role="status">{t("welcome.appsLooking")}</p>;
  return (
    <ul className="setup-apps" aria-label={t("welcome.stepApps")}>
      {lines.map((l) => {
        const busy = busyId === l.id;
        const error = errors[l.id];
        const note = notes[l.id];
        return (
          <li key={l.id} className="setup-app" data-app={l.app} data-state={l.state}>
            <span className={`t3-status t3-status--${busy ? "run" : APP_TONE[l.state]} setup-app-dot`} aria-hidden="true" />
            <span className="setup-app-text">
              <span className="setup-app-name">{l.name}</span>
              <span className="t3-muted setup-app-line">{busy ? t("welcome.appsConnecting") : designAppText(l, t)}</span>
              {error && <span className="hint err" role="alert">{error}</span>}
              {note && <span className="hint" role="status">{note}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/* ---- t3lab CLI ----------------------------------------------------------------------------- */

export type CliState = "loading" | "policyOff" | "none" | "onPath" | "add" | "manual";

/** What the CLI row says: on PATH, Add to PATH (Windows), the folder to add by hand (macOS, Linux), or no CLI in this build. */
export function cliState(s: CliPathStatus | undefined): CliState {
  if (!s) return "loading";
  if (s.policyOff) return "policyOff";
  if (!s.dir) return "none";
  if (s.onPath) return "onPath";
  return s.canAdd ? "add" : "manual";
}

export function CliRow({ status, policy, busy, added, error, onAdd }: {
  status: CliPathStatus | undefined;
  policy: ItPolicyState | undefined;
  busy: boolean;
  /** Add to PATH finished just now: new terminals see it. */
  added: boolean;
  error?: string;
  onAdd: () => void;
}) {
  const t = useT();
  const state = cliState(status);
  return (
    <Row label={t("welcome.cli")} id="cli">
      <div className="welcome-line">
        <span className="welcome-name">
          {t("welcome.cliTitle")}
          <span className="welcome-sub">{t("welcome.cliText")}</span>
        </span>
        {state !== "loading" && (
          <span className="welcome-state">
            {state === "onPath" ? <span className="t3-status t3-status--ok">{t("welcome.cliOnPath")}</span>
              : state === "policyOff" ? <span className="t3-status t3-status--ring">{t("welcome.cliPolicyOff")}</span>
              : state === "none" ? <span className="t3-status t3-status--ring">{t("welcome.cliNone")}</span>
              : <span className="t3-status t3-status--warn">{t("welcome.cliNotOnPath")}</span>}
          </span>
        )}
        {state === "add" && (
          <button type="button" className="t3-btn t3-btn--sm" disabled={busy} title={t("welcome.cliAddTitle")} onClick={onAdd}>
            {busy ? t("welcome.cliAdding") : t("welcome.cliAdd")}
          </button>
        )}
      </div>
      <PolicyNote state={policy} show={state === "policyOff"}>{t("policy.cliOff")}</PolicyNote>
      {status?.found && state !== "policyOff" && <p className="t3-faint hint">{t.rich("welcome.cliFound", { path: <span className="t3-data">{status.found}</span> })}</p>}
      {state === "manual" && status?.dir && <p className="t3-muted hint">{t.rich("welcome.cliManual", { dir: <span className="t3-data">{status.dir}</span> })}</p>}
      {added && state === "onPath" && <p className="t3-muted hint" role="status">{t("welcome.cliAdded")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </Row>
  );
}

/* ---- Projects ------------------------------------------------------------------------------ */

/** What the user did with one folder of the list. */
export interface FolderState {
  checked: boolean;
  /** Added as a project just now. */
  added?: boolean;
  /** The Core's message when adding it failed (a flagged folder says so here). */
  error?: string;
}

export function DiscoveryList({ items, state, onToggle, now }: { items: DiscoveredProject[]; state: Record<string, FolderState>; onToggle: (folder: string) => void; now?: number }) {
  const t = useT();
  return (
    <ul className="welcome-folders">
      {items.map((p) => {
        const s = state[p.folder];
        const why = s?.added ? t("welcome.added") : p.projectId ? t("welcome.alreadyProject") : !p.exists ? t("welcome.notOnPc") : undefined;
        return (
          <li key={p.folder} className="welcome-folder" data-folder={p.folder}>
            <label className="welcome-folder-label">
              <input type="checkbox" checked={!!s?.checked} disabled={!!why} onChange={() => onToggle(p.folder)} />
              <span className="welcome-folder-text">
                <span className="welcome-folder-name">{p.name}</span>
                <span className="t3-data t3-muted welcome-folder-path" title={p.folder}>{p.folder}</span>
                {p.gitRemote && <span className="t3-data t3-faint welcome-folder-path" title={p.gitRemote}>{p.gitRemote}</span>}
                {why && <span className="t3-faint hint">{why}</span>}
                {s?.error && <span className="hint err" role="alert">{s.error}</span>}
              </span>
            </label>
            <span className="welcome-folder-meta">
              {p.sources.map((src) => <span key={src} className="t3-tag">{SOURCE_NAME[src]}</span>)}
              <span className="t3-faint">{t("welcome.lastUsed", { when: lastUsedText(p.lastUsed, now) })}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function ScanLine({ discovery }: { discovery: ProjectDiscovery }) {
  const t = useT();
  const lines = scanSummary(discovery.scanned, t);
  return lines.length ? <p className="t3-faint hint welcome-scan">{lines.join(" ")}</p> : null;
}

/* ---- Start ----------------------------------------------------------------------------------- */

/** Three things to ask first, from the design apps that are set up. Picking one puts it in the chat's box; nothing is sent. */
export function StartIdeas({ ideas, onPick }: { ideas: IdeaId[]; onPick: (prompt: string) => void }) {
  const t = useT();
  return (
    <div className="chat-start-tasks setup-ideas" role="group" aria-label={t("welcome.ideasLabel")}>
      {ideas.map((id) => (
        <button key={id} type="button" className="t3-card chat-start-task" data-idea={id} onClick={() => onPick(t(`welcome.idea${id}Prompt` as MessageKey))}>
          <T3Icon name="chat" />
          <span>{t(`welcome.idea${id}` as MessageKey)}</span>
          <i className="codicon codicon-arrow-right" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
