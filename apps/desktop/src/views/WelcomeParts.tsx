import type { AgentDescriptor, DiscoveredProject, DiscoverScan, HostAddinStatus, ItPolicyState, PairingCode, ProjectDiscovery, ProviderAccount, RemoteStatus } from "@t3lab/protocol";
import { pairingUrl } from "@t3lab/protocol";
import type { ReactNode } from "react";
import { canInstall } from "../core/agentInstall";
import type { CoreClient } from "../core/client";
import { formatDate, formatRelative, useT, type T } from "../i18n";
import { TurnOn, isOn } from "./AgentsPanel";
import { agentGroup } from "./agentGroups";
import { subagentAvatar } from "./Hub2Parts";
import { PolicyNote } from "./PolicyNote";
import { QrCode } from "./QrCode";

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

/** The notice and warning of an agent are read before it is turned on, every time it is turned on. */
export const needsNotice = (a: Pick<AgentDescriptor, "notice" | "warning">) => !!(a.notice || a.warning);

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

export type BimState = { kind: "installed"; list: string } | { kind: "none" } | { kind: "windows" };

/** What the BIM row says, from the add-in status that is on disk (no calls to running windows). */
export function bimState(hosts: HostAddinStatus[] | undefined): BimState | undefined {
  if (!hosts) return undefined;
  if (hosts.some((h) => h.windowsOnly)) return { kind: "windows" };
  const installed = hosts.filter((h) => h.installed);
  return installed.length ? { kind: "installed", list: installed.map((h) => `${h.app} ${h.installed!.version}`).join(", ") } : { kind: "none" };
}

/** Where a phone can reach this PC: the Wi-Fi address, else Tailscale. Neither: no code can be shown. */
export const phoneBase = (s: RemoteStatus | undefined) => s?.lan.url ?? s?.tailscale.url;

export const countdown = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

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

export function WelcomeHead({ hostName }: { hostName?: string }) {
  const t = useT();
  return (
    <header className="welcome-head">
      <h1 className="t3-display">{t("welcome.title")}</h1>
      {hostName && <p className="t3-muted">{t.rich("welcome.settingUp", { host: <span className="t3-data">{hostName}</span> })}</p>}
    </header>
  );
}

export function WelcomeFooter({ ready, onStart, onSkip }: { ready: boolean; onStart: () => void; onSkip: () => void }) {
  const t = useT();
  return (
    <footer className="welcome-footer">
      <div className="welcome-footer-in">
        <button type="button" className="t3-btn t3-btn--ghost" onClick={onSkip}>{t("welcome.skip")}</button>
        <span className="grow" />
        {!ready && <span className="t3-faint hint">{t("welcome.startHint")}</span>}
        <button type="button" className="t3-btn t3-btn--primary" disabled={!ready} onClick={onStart}>{t("welcome.start")}</button>
      </div>
    </footer>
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

export function ExternalLine({ a, onDetails }: { a: AgentDescriptor; onDetails: () => void }) {
  const t = useT();
  const ready = a.status === "ready";
  return (
    <li className="welcome-line" data-agent={a.id}>
      <AgentAvatar name={a.name} {...(a.vendor ? { vendor: a.vendor } : {})} />
      <span className="welcome-name">{a.name}</span>
      <span className="welcome-state">
        {ready ? <span className="t3-status t3-status--ok">{t("welcome.ready")}</span> : <span className="t3-status t3-status--warn">{a.detail ?? t("agents.unavailable")}</span>}
      </span>
      {!ready && <button type="button" className="t3-btn t3-btn--sm" onClick={onDetails}>{t("welcome.details")}</button>}
    </li>
  );
}

/** One known agent that is not on: its state and the one button that moves it forward. */
export function GridCard({ a, asking, busy, error, onTurnOn, onTurnedOn, onCancelAsk, onInstall, onSetUp }: {
  a: AgentDescriptor;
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
        {action === "turnOn" && <button type="button" className="t3-btn t3-btn--sm" disabled={busy || asking || !!a.managed} title={a.managed ? t("policy.agentManaged") : undefined} onClick={onTurnOn}>{t("welcome.turnOn")}</button>}
        {action === "install" && <button type="button" className="t3-btn t3-btn--sm" onClick={onInstall}>{t("common.install")}</button>}
        {action === "setUp" && <button type="button" className="t3-btn t3-btn--sm" onClick={onSetUp}>{t("welcome.setUp")}</button>}
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      {asking && <TurnOn agent={a} onDone={onTurnedOn} onCancel={onCancelAsk} />}
    </li>
  );
}

export function AgentsRow({ native, accounts, agents, expanded, onExpand, asking, busyId, errors, onAddModel, onDetails, onTurnOn, onTurnedOn, onCancelAsk, onInstall, onSetUp, onAddCommand }: {
  native?: AgentDescriptor;
  accounts: ProviderAccount[] | undefined;
  agents: AgentDescriptor[] | undefined;
  expanded: boolean;
  onExpand: () => void;
  asking?: string;
  busyId?: string;
  errors: Record<string, string>;
  onAddModel: () => void;
  onDetails: (id: string) => void;
  onTurnOn: (a: AgentDescriptor) => void;
  onTurnedOn: (a: AgentDescriptor) => void;
  onCancelAsk: () => void;
  onInstall: (a: AgentDescriptor) => void;
  onSetUp: (id: string) => void;
  onAddCommand: () => void;
}) {
  const t = useT();
  const on = externalOn(agents ?? []);
  const more = gridAgents(agents ?? []);
  return (
    <Row label={t("welcome.agents")} id="agents">
      <ul className="welcome-lines">
        <AssistantLine {...(native ? { native } : {})} accounts={accounts} onAddModel={onAddModel} />
        {on.map((a) => <ExternalLine key={a.id} a={a} onDetails={() => onDetails(a.id)} />)}
      </ul>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost welcome-more" aria-expanded={expanded} onClick={onExpand}>
        {t("welcome.addMore")}<i className={`codicon codicon-chevron-${expanded ? "up" : "down"}`} aria-hidden="true" />
      </button>
      {expanded && (
        <>
          <ul className="welcome-grid">
            {more.map((a) => (
              <GridCard key={a.id} a={a} asking={asking === a.id} busy={busyId === a.id} {...(errors[a.id] ? { error: errors[a.id]! } : {})}
                onTurnOn={() => onTurnOn(a)} onTurnedOn={onTurnedOn} onCancelAsk={onCancelAsk} onInstall={() => onInstall(a)} onSetUp={() => onSetUp(a.id)} />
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

/* ---- BIM programs -------------------------------------------------------------------------- */

export function BimRow({ hosts, onSetUp }: { hosts: HostAddinStatus[] | undefined; onSetUp: () => void }) {
  const t = useT();
  const s = bimState(hosts);
  return (
    <Row label={t("welcome.bim")} id="bim">
      <div className="welcome-line">
        <span className="welcome-name">
          {t("welcome.bimTitle")}
          <span className="welcome-sub">{t("welcome.bimText")}</span>
        </span>
        {s && (
          <span className="welcome-state">
            {s.kind === "installed" ? <span className="t3-status t3-status--ok">{t("welcome.bimInstalled", { list: s.list })}</span>
              : s.kind === "windows" ? <span className="t3-status t3-status--ring">{t("welcome.bimWindows")}</span>
              : <span className="t3-status t3-status--ring">{t("welcome.bimNone")}</span>}
          </span>
        )}
        <button type="button" className="t3-btn t3-btn--sm" onClick={onSetUp}>{t("welcome.setUp")}</button>
      </div>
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

/* ---- Phone --------------------------------------------------------------------------------- */

export function PhoneSteps({ status, policy, remoteOff, pairing, left, pairedName, error, onShowCode, onHideCode, onOpenDevices }: {
  status: RemoteStatus | undefined;
  policy: ItPolicyState | undefined;
  remoteOff: boolean;
  pairing?: PairingCode;
  left: number;
  pairedName?: string;
  error?: string;
  onShowCode: () => void;
  onHideCode: () => void;
  onOpenDevices: () => void;
}) {
  const t = useT();
  const base = phoneBase(status);
  const link = pairing && base ? pairingUrl(base, pairing.code) : undefined;
  return (
    <>
      <PolicyNote state={policy} show={remoteOff}>{t("policy.devicesOff")}</PolicyNote>
      <ol className="welcome-steps">
        <li>
          <p>{t("welcome.phoneStep1")}</p>
          {status?.lan.url && <p><span className="t3-status t3-status--ok">{t("welcome.phoneWifi")}</span> <span className="t3-data">{status.lan.url}</span></p>}
          {status?.tailscale.url && <p><span className="t3-status t3-status--ok">{t("welcome.phoneTailscale")}</span> <span className="t3-data">{status.tailscale.url}</span></p>}
          {status && !base && (
            <p className="welcome-inline">
              <span className="t3-muted">{t("welcome.phoneNoRoute")}</span>
              <button type="button" className="t3-btn t3-btn--sm" onClick={onOpenDevices}>{t("welcome.openDevices")}</button>
            </p>
          )}
        </li>
        <li>
          <p>{t("welcome.phoneStep2")}</p>
          {pairing && link ? (
            <div className="welcome-pair">
              <QrCode text={link} label={t("dev.pairingLink", { link })} />
              <div className="welcome-pair-text">
                <span className="t3-label">{t("welcome.pairingCode")}</span>
                <p className="device-code t3-data" aria-live="polite">{pairing.code}</p>
                <p className="t3-muted hint">{t("welcome.validFor", { time: countdown(left) })}</p>
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onHideCode}>{t("welcome.hideCode")}</button>
              </div>
            </div>
          ) : (
            <p className="welcome-inline">
              <button type="button" className="t3-btn t3-btn--sm" disabled={remoteOff || !base} onClick={onShowCode}>{t("welcome.showCode")}</button>
              {status && !base && <span className="t3-faint hint">{t("welcome.needRoute")}</span>}
            </p>
          )}
          {pairedName && <p><span className="t3-status t3-status--ok">{t("welcome.pairedName", { name: pairedName })}</span></p>}
          {error && <p className="hint err" role="alert">{error}</p>}
        </li>
      </ol>
    </>
  );
}
