import type { AgentDescriptor, DisciplineProfile, McpClientInfo } from "@t3lab/protocol";
import { forwardRef, useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { TurnOn } from "./AgentsPanel";
import { MORE_APPS, groupPickerAgents, otherApps, pickValue, requestAgentFocus, type PickAsk } from "./agentGroups";
import { disciplineInfo } from "./DisciplineBadge";
import { DOT } from "./Dots";

/**
 * The composer's agent picker: every agent the Harness knows, grouped (the discipline agents with
 * their code first, ready, installed but off, not installed), then the apps that cannot be started from here but can use T3Lab. Only a ready
 * agent becomes the chat's agent; the other options open an action in the composer (AgentPickCard)
 * and never start a run.
 */
export const AgentPicker = forwardRef<HTMLSelectElement, {
  value: string;
  all: AgentDescriptor[];
  apps: McpClientInfo[];
  /** "Auto" (routing) is offered with the ready agents. */
  auto?: { id: string; label: string };
  title?: string;
  label: (a: AgentDescriptor) => string;
  /** The discipline profiles (disciplines.list): the codes and order of the "Disciplines" group. */
  disciplines?: readonly DisciplineProfile[];
  onChange: (value: string) => void;
}>(function AgentPicker({ value, all, apps, auto, title, label, disciplines, onChange }, ref) {
  const t = useT();
  const g = groupPickerAgents(all, disciplines?.map((p) => p.id));
  const others = otherApps(apps);
  return (
    <select ref={ref} aria-label={t("common.agent")} value={value} onChange={(e) => onChange(e.target.value)} title={title ?? all.find((a) => a.id === value)?.name}>
      {g.disciplines.length > 0 && (
        <optgroup label={t("pick.disciplines")}>
          {/* An option holds text only: the badge is the code before the name. */}
          {g.disciplines.map((a) => <option key={a.id} value={a.id}>{`${disciplineInfo(a.discipline!, disciplines).code}${DOT}${label(a)}`}</option>)}
        </optgroup>
      )}
      <optgroup label={t("pick.ready")}>
        {g.ready.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
        {auto && <option value={auto.id}>{auto.label}</option>}
      </optgroup>
      {g.off.length > 0 && (
        <optgroup label={t("pick.off")}>
          {g.off.map((a) => <option key={a.id} value={pickValue("on", a.id)}>{a.name}</option>)}
        </optgroup>
      )}
      {g.missing.length > 0 && (
        <optgroup label={t("pick.missing")}>
          {g.missing.map((a) => <option key={a.id} value={pickValue("install", a.id)}>{a.name}</option>)}
        </optgroup>
      )}
      <optgroup label={t("pick.otherApps")}>
        {others.map((a) => <option key={a.id} value={pickValue("app", a.id)}>{t("pick.appOption", { name: a.name, state: a.connected ? t("apps.connected") : t("apps.notConnected") })}</option>)}
        <option value={MORE_APPS}>{t("pick.moreApps")}</option>
      </optgroup>
    </select>
  );
});

/** What an option that is not a ready agent offers, right in the composer. */
export function AgentPickCard({ ask, all, apps, onClose, onAgent, onApp, onOpenConnections }: {
  ask: PickAsk;
  all: AgentDescriptor[];
  apps: McpClientInfo[];
  onClose: () => void;
  /** The agent after it was turned on (ready or not). */
  onAgent: (a: AgentDescriptor) => void;
  onApp: (a: McpClientInfo) => void;
  /** Shows Connections at a section ("agents", "apps"). */
  onOpenConnections: (section: string) => void;
}) {
  const t = useT();
  const core = useCore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [connected, setConnected] = useState(false);
  const openConnections = (section: string, agentId?: string) => {
    if (agentId) requestAgentFocus(agentId);
    onOpenConnections(section);
    onClose();
  };
  const run = <T,>(p: Promise<T>, done: (x: T) => void) => {
    setBusy(true);
    setError(undefined);
    p.then(done, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const close = (
    <button type="button" className="t3-icon-btn" aria-label={t("common.close")} title={t("common.close")} onClick={onClose}>
      <i className="codicon codicon-close" aria-hidden="true" />
    </button>
  );

  if (ask.kind === "app") {
    const a = apps.find((x) => x.id === ask.id);
    if (!a) return null;
    return (
      <div className="pick-card" role="group" aria-label={a.name}>
        <p className="pick-card-text">{t("pick.appLead", { name: a.name })}</p>
        <div className="pick-card-actions">
          {a.connected ? <span className="t3-status t3-status--ok">{t("apps.connected")}</span>
            : a.found ? <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => run(core.call("mcpClients.connect", { id: a.id }), (x) => (onApp(x), setConnected(x.connected)))}>{t("apps.connect")}</button>
            : <span className="t3-faint">{t("apps.notFound")}</span>}
          {connected && <span className="t3-muted">{t("apps.restart", { name: a.name })}</span>}
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openConnections("apps")}>{t("pick.openConn")}</button>
          <span className="grow" />
          {close}
        </div>
        {error && <p className="hint err" role="alert">{error}</p>}
      </div>
    );
  }

  const a = all.find((x) => x.id === ask.id);
  if (!a) return null;
  if (ask.kind === "on" && !a.managed && a.notice && !a.noticeAccepted) {
    return <div className="pick-card pick-card--notice"><TurnOn agent={a} onDone={onAgent} onCancel={onClose} /></div>;
  }
  const missing = ask.kind === "install";
  const text = missing ? t("pick.notInstalled", { name: a.name })
    : a.managed ? `${a.name}: ${t("policy.agentManaged")}`
    : a.enabled ? t("pick.notAnswering", { name: a.name, detail: a.detail ?? t("agents.unavailable") })
    : t("pick.isOff", { name: a.name });
  return (
    <div className="pick-card" role="group" aria-label={a.name}>
      <p className="pick-card-text">{text}</p>
      <div className="pick-card-actions">
        {missing ? (
          <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => openConnections("agents", a.id)}>{t("nav.howInstall")}</button>
        ) : !a.managed && !a.enabled ? (
          <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => run(core.call("agents.setEnabled", { id: a.id, enabled: true }), onAgent)}>{t("agents.turnOn")}</button>
        ) : null}
        {!missing && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openConnections("agents", a.id)}>{t("pick.openConn")}</button>}
        <span className="grow" />
        {close}
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}
