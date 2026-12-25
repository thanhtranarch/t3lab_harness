import {
  WEB_CONNECTOR_PORT,
  WEB_LIMITS,
  WEB_TOOL_SETS,
  isRedirectPattern,
  type ItPolicyState,
  type Method,
  type Params,
  type Project,
  type Results,
  type WebAuditEntry,
  type WebConnectorState,
  type WebConnectorStatus,
  type WebGrant,
  type WebMode,
  type WebPendingRequest,
  type WebRoute,
  type WebSelfTest,
  type WebToolSet,
} from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { usePolicy } from "../core/policy";
import { useCore } from "../core/useCore";
import { webWord } from "../core/access";
import { AccessTag } from "./AccessChip";
import { formatDate, formatNumber, useT, type MessageKey } from "../i18n";
import { CopyButton } from "./CopyButton";
import { PolicyNote } from "./PolicyNote";
import { Details, Info } from "./Sections";
import { Segmented } from "./Segmented";
import { ViewSplit } from "./ViewShell";
import { ConfirmRemove } from "./ConfirmRemove";

/**
 * Connections → Web chats (roadmap/f-web-chats.md F.8, task W08): the web connector's switch with
 * its notice, the public address, the address to paste on the website, Allow for a waiting
 * sign-in (with its mode), the optional OpenAI address filter (W15), the tools with the mode
 * (Read-only / Ask, W10) and the "Changes" set, the connections with Revoke and the last calls.
 * Desktop only: every
 * webConnector.* RPC is UI-token only.
 */

const when = (iso: string) => formatDate(iso, undefined, { dateStyle: "medium", timeStyle: "short" });
/** A time of today as 09:41. */
const hm = (iso: string) => formatDate(iso, undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export const STATE: Record<WebConnectorState, [cls: string, key: MessageKey]> = {
  off: ["t3-status--ring", "web.statusOff"],
  "needs-address": ["t3-status--warn", "web.statusNeedsAddress"],
  ready: ["t3-status--ok", "web.statusReady"],
  unreachable: ["t3-status--err", "web.statusUnreachable"],
  "policy-off": ["t3-status--ring", "web.statusPolicyOff"],
};

const TEST: Record<WebSelfTest["result"], [cls: string, key: MessageKey]> = {
  ready: ["t3-status--ok", "web.testReady"],
  unreachable: ["t3-status--err", "web.statusUnreachable"],
  "wrong-address": ["t3-status--err", "web.testWrong"],
};

const MODE: Record<WebMode, MessageKey> = { "read-only": "web.modeReadOnlyShort", ask: "web.modeAskShort" };

const SET: Record<WebToolSet, [label: MessageKey, hint: MessageKey]> = {
  knowledge: ["web.setKnowledge", "web.setKnowledgeHint"],
  drawings: ["web.setDrawings", "web.setDrawingsHint"],
  excel: ["web.setExcel", "web.setExcelHint"],
  issues: ["web.setIssues", "web.setIssuesHint"],
  files: ["web.setFiles", "web.setFilesHint"],
  revit: ["web.setRevit", "web.setRevitHint"],
  writes: ["web.setWrites", "web.setWritesHint"],
};

/** The modes in the order the controls show them. */
const MODES: readonly WebMode[] = ["read-only", "ask"];

/** Ask can be chosen: the user's default mode and the IT policy allow it (`modeCap`). */
export const askAllowed = (s: Pick<WebConnectorStatus, "modeCap">): boolean => s.modeCap !== "read-only";

/** Read-only / Ask as a segmented control; Ask is disabled when `askOk` is false. */
function ModeControl({ value, askOk, label, onChange }: { value: WebMode; askOk: boolean; label: string; onChange: (m: WebMode) => void }) {
  const t = useT();
  return (
    <Segmented label={label}>
      {MODES.map((m) => (
        <button key={m} type="button" aria-pressed={value === m} disabled={m === "ask" && !askOk} onClick={() => onChange(m)}>{t(MODE[m])}</button>
      ))}
    </Segmented>
  );
}

type Call = <M extends Method>(method: M, params: Params<M>) => Promise<Results[M]>;

/** The panel's RPCs, in one place (and testable without a Core). */
export function webActions(call: Call) {
  return {
    status: () => call("webConnector.status", {}),
    audit: () => call("webConnector.audit", { limit: 20 }),
    setEnabled: (enabled: boolean, noticeAccepted: boolean) => call("webConnector.setEnabled", { enabled, noticeAccepted }),
    setAddress: (route: WebRoute, publicUrl?: string) => call("webConnector.setAddress", { route, ...(publicUrl ? { publicUrl } : {}) }),
    funnel: (action: "start" | "stop") => call("webConnector.funnel", { action }),
    test: () => call("webConnector.test", {}),
    acceptNew: (on: boolean) => call("webConnector.acceptNew", { on }),
    allow: (requestId: string, name: string, mode: WebMode) => call("webConnector.allow", { requestId, name, mode }),
    deny: (requestId: string) => call("webConnector.deny", { requestId }),
    setTools: (input: Params<"webConnector.setTools">) => call("webConnector.setTools", input),
    setGrantMode: (grantId: string, mode: WebMode) => call("webConnector.setGrantMode", { grantId, mode }),
    revoke: (grantId: string) => call("webConnector.revoke", { grantId }),
    revokeAll: () => call("webConnector.revokeAll", {}),
    createGeminiClient: (name: string) => call("webConnector.createClient", { name, preset: "gemini" }),
    deleteClient: (clientId: string) => call("webConnector.deleteClient", { clientId }),
    setIpFilter: (enabled: boolean) => call("webConnector.setIpFilter", { enabled }),
    refreshIpFilter: () => call("webConnector.refreshIpFilter", {}),
  };
}
export type WebActions = ReturnType<typeof webActions>;

/** The default name of a new connection: "Web chat 1", "Web chat 2", … (`skip` more for the cards above it). */
export function nextConnectionName(grants: readonly WebGrant[], label: (n: number) => string, skip = 0): string {
  const used = new Set(grants.map((g) => g.name));
  let left = skip;
  for (let n = 1; ; n++) {
    if (used.has(label(n))) continue;
    if (left-- === 0) return label(n);
  }
}

/** Lead, the notice with its tick, the policy note and the main switch with the state. */
export function SwitchBlock({ s, policy, ticked, onTick, onToggle }: { s: WebConnectorStatus; policy: ItPolicyState | undefined; ticked: boolean; onTick: (on: boolean) => void; onToggle: (on: boolean) => void }) {
  const t = useT();
  const on = s.settings.enabled;
  const [cls, key] = STATE[s.state];
  // Turning it on needs the tick; turning it off never does.
  const canSwitch = s.allowed && (on || ticked);
  const notice = (
    <div className="t3-card agent-notice web-notice" role="note">
      <span className="t3-label">{t("web.noticeTitle")}</span>
      <p className="agent-notice-text"><b>{t("web.notice")}</b> {t("web.noticeMore")}</p>
      <label className="agent-check">
        <input type="checkbox" checked={ticked || on} disabled={on || !s.allowed} onChange={(e) => onTick(e.target.checked)} />
        <span>{t("web.noticeAgree")}</span>
      </label>
    </div>
  );
  return (
    <>
      <Info short text={t("web.lead")} />
      <PolicyNote state={policy} show={!s.allowed}>{t("web.policyOff")}</PolicyNote>
      {/* Off: the whole notice, before the switch. On (it was accepted): one line that opens it again. */}
      {!on && notice}
      <div className="web-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={on} aria-label={t("web.toggle")} disabled={!canSwitch} onClick={() => onToggle(!on)} />
        <span>{t("web.toggle")}</span>
        <span className={`t3-status ${cls}`}>{t(key)}</span>
      </div>
      {!on && s.allowed && !ticked && <p className="t3-muted hint">{t("web.tickFirst")}</p>}
      {on && <div className="web-notice-fold"><Details summary={t("web.noticeOn", { notice: t("web.notice") })}>{notice}</Details></div>}
    </>
  );
}

/** 1. The public address: Tailscale Funnel or an address the user has, and the self-test. */
export function AddressBlock({ s, act, onStatus, onError }: { s: WebConnectorStatus; act: Pick<WebActions, "setAddress" | "funnel" | "test">; onStatus: (s: WebConnectorStatus) => void; onError: (e: Error) => void }) {
  const t = useT();
  const funnel = s.funnel;
  const [route, setRoute] = useState<WebRoute>(s.settings.route ?? (funnel?.available ? "funnel" : "custom"));
  const [url, setUrl] = useState(s.settings.route === "custom" ? (s.settings.publicUrl ?? "") : "");
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<WebSelfTest | undefined>(s.selfTest);
  useEffect(() => setTest(s.selfTest), [s.selfTest]);
  const runTest = () => {
    setTesting(true);
    act.test().then(setTest, onError).finally(() => setTesting(false));
  };
  const off = !s.settings.enabled;
  return (
    <>
      <h3 className="t3-label subsection">{t("web.addressTitle")}</h3>
      <Segmented label={t("web.addressTitle")}>
        <button type="button" aria-pressed={route === "funnel"} onClick={() => setRoute("funnel")}>{t("web.routeFunnel")}</button>
        <button type="button" aria-pressed={route === "custom"} onClick={() => setRoute("custom")}>{t("web.routeCustom")}</button>
      </Segmented>
      {route === "funnel" ? (
        <div className="web-block">
          {funnel?.available ? (
            <>
              <div className="web-command"><span className="t3-data">{funnel.command}</span> <CopyButton text={funnel.command} /><Info text={t("web.funnelHint")} /></div>
              <div className="perm-actions">
                <button type="button" className="t3-btn t3-btn--sm" disabled={off} onClick={() => act.funnel("start").then(onStatus, onError)}>{t("web.funnelStart")}</button>
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={off || funnel.running === false} onClick={() => act.funnel("stop").then(onStatus, onError)}>{t("web.funnelStop")}</button>
                {funnel.running !== undefined && <span className={`t3-status ${funnel.running ? "t3-status--ok" : "t3-status--ring"}`}>{funnel.running ? t("web.funnelOn") : t("web.funnelOff")}</span>}
              </div>
              {off && <p className="t3-faint hint">{t("web.turnOnFirst")}</p>}
            </>
          ) : (
            <p className="hint warn">{t("web.funnelMissing")}</p>
          )}
        </div>
      ) : (
        <div className="web-block">
          <label className="t3-field web-url-field">
            <span className="t3-label">{t("web.customLabel")}</span>
            <input className="t3-input" type="url" value={url} maxLength={500} placeholder="https://harness.example.com" onChange={(e) => setUrl(e.target.value)} />
          </label>
          <p className="t3-muted hint">{t.rich("web.customHint", { target: <span className="t3-data">{`http://127.0.0.1:${WEB_CONNECTOR_PORT}`}</span> })}</p>
          <p className="t3-faint hint">{t("web.customTls")}</p>
          <div className="perm-actions">
            <button type="button" className="t3-btn t3-btn--sm" disabled={!url.trim()} onClick={() => act.setAddress("custom", url.trim()).then(onStatus, onError)}>{t("web.saveAddress")}</button>
          </div>
        </div>
      )}
      <div className="perm-actions web-test">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!s.settings.publicUrl || !s.listening || testing} onClick={runTest}>{testing ? t("web.testing") : t("web.test")}</button>
        {test && <span className={`t3-status ${TEST[test.result][0]}`} title={test.detail}>{t(TEST[test.result][1])}</span>}
        {test && <span className="t3-faint hint">{t("web.testAt", { time: hm(test.at) })}</span>}
      </div>
      {test?.detail && test.result !== "ready" && <p className="t3-faint hint t3-data">{test.detail}</p>}
    </>
  );
}

/** 2. The connector address to paste, and where to paste it (vendor names only here, plain text). Claude Duet takes the claude.ai account's connectors. */
export function CopyBlock({ url }: { url: string | undefined }) {
  const t = useT();
  return (
    <>
      <h3 className="t3-label subsection">{t("web.copyTitle")}<Info text={t("web.copyHint")} /></h3>
      {url ? (
        <div className="web-command"><span className="t3-label">{t("web.url")}</span> <span className="t3-data publish-url">{url}</span> <CopyButton text={url} /></div>
      ) : (
        <p className="t3-muted hint">{t("web.noUrl")}</p>
      )}
      <ul className="web-help">
        <li>{t("web.helpClaude")}</li>
        <li>{t("web.helpChatgpt")}</li>
        <li>{t("web.helpDuet")}</li>
      </ul>
      <p className="t3-faint hint">{t("web.menusChange")}</p>
    </>
  );
}

/**
 * A sign-in that waits: the code the browser shows, a name, the mode, Allow / Deny. Ask can be
 * chosen only when the connector's mode is Ask and the user's default mode and the policy allow it.
 */
export function RequestCard({ r, defaultName, askOk = false, onAllow, onDeny }: { r: WebPendingRequest; defaultName: string; askOk?: boolean; onAllow: (name: string, mode: WebMode) => void; onDeny: () => void }) {
  const t = useT();
  const [name, setName] = useState(defaultName);
  // Read-only until the user picks Ask: a new connection never starts with writes by itself.
  const [mode, setMode] = useState<WebMode>("read-only");
  const m: WebMode = askOk ? mode : "read-only";
  return (
    <div className="t3-card web-request web-request--split" role="group" aria-label={t("web.requestTitle")}>
      {/* What to compare (the code, who asks), then what to choose (name, mode) and the answer. */}
      <div className="web-request-part">
        <span className="t3-label">{t("web.requestTitle")}</span>
        <p className="web-code t3-data" aria-label={t("web.codeLabel")}>{r.code}</p>
        <p>{t("web.requestHint", { code: r.code })}</p>
        <p className="t3-muted hint">
          {t.rich("web.requestFrom", { host: <span className="t3-data">{r.redirectHost}</span> })}
          {r.clientName ? <> {t.rich("web.requestClient", { name: <span className="t3-data">{r.clientName}</span> })}</> : null}
        </p>
        <p className="t3-faint hint">{t("web.requestExpires", { time: hm(r.expiresAt) })}</p>
      </div>
      <div className="web-request-part">
        <label className="t3-field web-name-field">
          <span className="t3-label">{t("web.requestName")}</span>
          <input className="t3-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="web-mode">
          <span className="t3-label">{t("web.mode")}</span>
          <ModeControl value={m} askOk={askOk} label={t("web.mode")} onChange={setMode} />
        </div>
        <p className="t3-muted hint">{m === "ask" ? t("web.modeAsk") : t("web.modeReadOnly")}</p>
        {m === "ask" && <p className="t3-faint hint">{t("web.modeAskHint", { name: name.trim() || defaultName })}</p>}
        {!askOk && <p className="t3-faint hint">{t("web.modeAskOff")}</p>}
        <div className="perm-actions">
          <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!name.trim()} onClick={() => onAllow(name.trim(), m)}>{t("common.allow")}</button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onDeny}>{t("common.deny")}</button>
        </div>
      </div>
    </div>
  );
}

/** The sign-ins that wait, one card each. The panel shows them above every tab: the user must compare the code. */
export function PendingRequests({ s, onAllow, onDeny }: { s: WebConnectorStatus; onAllow: (r: WebPendingRequest, name: string, mode: WebMode) => void; onDeny: (r: WebPendingRequest) => void }) {
  const t = useT();
  const label = (n: number) => t("web.nameDefault", { n });
  return (
    <>
      {s.pending.map((r, i) => (
        <RequestCard key={r.id} r={r} defaultName={nextConnectionName(s.grants, label, i)} askOk={askAllowed(s) && s.settings.mode === "ask"} onAllow={(name, mode) => onAllow(r, name, mode)} onDeny={() => onDeny(r)} />
      ))}
    </>
  );
}

/** 3. "Accept new connections" and the sign-ins that wait (`cards` false: the panel shows the cards itself, above the tabs' bodies). */
export function AllowBlock({ s, cards = true, onAcceptNew, onAllow, onDeny }: { s: WebConnectorStatus; cards?: boolean; onAcceptNew: (on: boolean) => void; onAllow: (r: WebPendingRequest, name: string, mode: WebMode) => void; onDeny: (r: WebPendingRequest) => void }) {
  const t = useT();
  const accepting = !!s.acceptNewUntil;
  return (
    <>
      <h3 className="t3-label subsection">{t("web.allowTitle")}</h3>
      <div className="web-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={accepting} aria-label={t("web.acceptNew")} disabled={!s.settings.enabled || !s.allowed} onClick={() => onAcceptNew(!accepting)} />
        <span>{t("web.acceptNew")}</span>
        {accepting && <span className="t3-faint hint">{t("web.acceptUntil", { time: hm(s.acceptNewUntil!) })}</span>}
      </div>
      <p className="t3-muted hint">{t("web.acceptHint")}</p>
      {s.pending.length ? (
        cards ? <PendingRequests s={s} onAllow={onAllow} onDeny={onDeny} /> : <p className="t3-muted hint">{t("web.requestAbove")}</p>
      ) : (
        s.settings.enabled && <p className="t3-faint hint">{t("web.noRequests")}</p>
      )}
    </>
  );
}

/** Tools: the one project, the tool sets, the mode and the daily data limit. */
export function ToolsBlock({ s, projects, onSave }: { s: WebConnectorStatus; projects: readonly Project[]; onSave: (input: Params<"webConnector.setTools">) => void }) {
  const t = useT();
  const [projectId, setProjectId] = useState(s.settings.projectId ?? "");
  const [sets, setSets] = useState<WebToolSet[]>(s.settings.toolSets);
  const [daily, setDaily] = useState(s.settings.limits.dailyChars);
  const askOk = askAllowed(s);
  const [mode, setMode] = useState<WebMode>(askOk ? s.settings.mode : "read-only");
  const toggle = (set: WebToolSet, on: boolean) => setSets((x) => (on ? [...x.filter((y) => y !== set), set] : x.filter((y) => y !== set)));
  const dailyOk = Number.isInteger(daily) && daily >= 10_000 && daily <= 100_000_000;
  const changed = projectId !== (s.settings.projectId ?? "") || daily !== s.settings.limits.dailyChars || mode !== s.settings.mode || [...sets].sort().join() !== [...s.settings.toolSets].sort().join();
  return (
    <>
      <h3 className="t3-label subsection">{t("web.toolsTitle")}</h3>
      {/* What the website may use (project, tool sets) beside how (mode, daily limit, Save). */}
      <ViewSplit kind="even">
      <div className="web-col">
      <label className="t3-field web-project">
        <span className="t3-label">{t("web.project")}</span>
        <select className="t3-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">{t("web.projectNone")}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <p className="t3-muted hint">{t("web.projectHint")}</p>
      <ul className="web-sets">
        {WEB_TOOL_SETS.map((set) => (
          <li key={set}>
            <label className="agent-check">
              {/* The "Changes" set works only in mode Ask. */}
              <input type="checkbox" checked={sets.includes(set)} disabled={set === "writes" && mode !== "ask"} onChange={(e) => toggle(set, e.target.checked)} />
              <span>{t(SET[set][0])} <span className="t3-muted hint">{t(SET[set][1])}</span></span>
            </label>
          </li>
        ))}
      </ul>
      </div>
      <div className="web-col">
      <div className="web-mode">
        <span className="t3-label">{t("web.mode")}</span>
        <ModeControl value={mode} askOk={askOk} label={t("web.mode")} onChange={setMode} />
      </div>
      <p className="t3-muted hint">{mode === "ask" ? t("web.modeAsk") : t("web.modeReadOnly")}</p>
      {!askOk && <p className="hint warn">{t("web.modeCapped")}</p>}
      <label className="t3-field web-daily">
        <span className="t3-label">{t("web.dailyLimit")}</span>
        <input className="t3-input" type="number" min={10_000} max={100_000_000} step={10_000} value={daily} onChange={(e) => setDaily(Math.round(Number(e.target.value)))} />
      </label>
      <p className="t3-muted hint">{t("web.dailyHint", { n: formatNumber(WEB_LIMITS.dailyChars) })}</p>
      <p className="t3-muted hint">{t("web.toolsCount", { count: s.tools.length })}</p>
      {s.omitted.length > 0 && <p className="hint warn">{t("web.omitted", { list: s.omitted.join(", ") })}</p>}
      <div className="perm-actions">
        <button type="button" className="t3-btn t3-btn--sm" disabled={!changed || !dailyOk} onClick={() => onSave({ projectId, toolSets: sets, mode, dailyChars: daily })}>{t("web.saveTools")}</button>
      </div>
      </div>
      </ViewSplit>
    </>
  );
}

const IP_STATE: Record<WebConnectorStatus["ipFilter"]["state"], [cls: string, key: MessageKey]> = {
  off: ["t3-status--ring", "web.ipStateOff"],
  active: ["t3-status--ok", "web.ipStateActive"],
  "refusing-all": ["t3-status--err", "web.ipStateRefusingAll"],
};

/**
 * The OpenAI address filter (W15, optional, off by default): its switch, its state, the size and
 * age of the copy of OpenAI's list, the last error, and Refresh. Refresh works with the filter off,
 * to see the list before turning it on.
 */
export function IpFilterBlock({ s, act, onStatus, onError }: { s: WebConnectorStatus; act: Pick<WebActions, "setIpFilter" | "refreshIpFilter">; onStatus: (s: WebConnectorStatus) => void; onError: (e: Error) => void }) {
  const t = useT();
  const f = s.ipFilter;
  const [busy, setBusy] = useState(false);
  const run = (p: Promise<WebConnectorStatus>) => {
    setBusy(true);
    void p.then(onStatus, onError).finally(() => setBusy(false));
  };
  const [cls, key] = IP_STATE[f.state];
  return (
    <>
      <h3 className="t3-label subsection">{t("web.ipTitle")}</h3>
      <div className="web-switch">
        <button type="button" className="t3-switch" role="switch" aria-checked={f.enabled} aria-label={t("web.ipToggle")} disabled={busy || !s.allowed} onClick={() => run(act.setIpFilter(!f.enabled))} />
        <span>{t("web.ipToggle")}</span>
        <span className={`t3-status ${cls}`}>{t(key)}</span>
      </div>
      <p className="t3-muted hint">{t("web.ipNote")}</p>
      <p className="hint web-ip-facts">
        <span>{t("web.ipPrefixes", { count: f.prefixes })}</span>
        <span className="t3-faint">{f.fetchedAt ? t("web.ipFetched", { time: when(f.fetchedAt) }) : t("web.ipNever")}</span>
        {f.refused > 0 && <span className="t3-faint">{t("web.ipRefused", { count: f.refused })}</span>}
      </p>
      {f.error && <p className="hint warn t3-data" role="status">{f.error}</p>}
      <div className="perm-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => run(act.refreshIpFilter())}>{t("web.ipRefresh")}</button>
      </div>
    </>
  );
}

/** The connections, one row each, with Revoke; "Revoke all" under them. */
export function ConnectionsTable({ grants, askOk = false, onMode, onRevoke, onRevokeAll }: { grants: readonly WebGrant[]; askOk?: boolean; onMode?: (g: WebGrant, mode: WebMode) => void; onRevoke: (g: WebGrant) => void; onRevokeAll: () => void }) {
  const t = useT();
  const active = grants.filter((g) => !g.revokedAt);
  return (
    <>
      <h3 className="t3-label subsection">{t("web.connectionsTitle")}</h3>
      {grants.length ? (
        <div className="web-table">
        <table className="t3-table">
          <thead>
            <tr><th>{t("common.name")}</th><th>{t("web.mode")}</th><th>{t("web.lastUsed")}</th><th className="n">{t("web.callsToday")}</th><th className="n">{t("web.sentToday")}</th><th>{t("common.status")}</th><th /></tr>
          </thead>
          <tbody>
            {grants.map((g) => (
              <tr key={g.id}>
                <td><b>{g.name}</b> {!g.revokedAt && <AccessTag word={webWord(g.mode, askOk)} />}<div className="t3-faint hint t3-data">{g.redirectHost}</div></td>
                <td>
                  {onMode && !g.revokedAt ? (
                    <>
                      <ModeControl value={g.mode} askOk={askOk} label={t("web.modeOf", { name: g.name })} onChange={(m) => m !== g.mode && onMode(g, m)} />
                      {g.mode === "ask" && <div className="t3-faint hint">{t("web.modeLowerHint")}</div>}
                      {!askOk && g.mode !== "ask" && <div className="t3-faint hint">{t("web.modeAskOff")}</div>}
                    </>
                  ) : (
                    t(MODE[g.mode])
                  )}
                </td>
                <td>{g.lastUsedAt ? when(g.lastUsedAt) : t("web.never")}</td>
                <td className="n">{formatNumber(g.callsToday)}</td>
                <td className="n" title={t("web.sent", { n: formatNumber(g.charsToday) })}>{formatNumber(g.charsToday)}</td>
                <td>{g.revokedAt ? <span className="t3-status t3-status--ring">{t("web.revoked")}</span> : <span className="t3-status t3-status--ok">{t("web.active")}</span>}</td>
                <td>{!g.revokedAt && <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onRevoke(g)}>{t("web.revoke")}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <p className="t3-muted hint">{t("web.noConnections")}</p>
      )}
      {active.length > 1 && (
        <div className="add-server"><button type="button" className="t3-btn t3-btn--sm t3-btn--danger" onClick={onRevokeAll}>{t("web.revokeAll")}</button></div>
      )}
    </>
  );
}

/**
 * Gemini's custom apps (task W13, owner decision QW9): Gemini takes a client id and secret by hand
 * when it does not use dynamic client registration, so the user makes them here. The secret is in
 * the answer once and shown until "I copied it"; the Core keeps only its hash. Gemini calls this
 * PC's connector; nobody signs in to Google here (rules 1 and 9).
 *
 * [ASSUMPTION] The menu names (Settings → Connected Apps → Custom apps → Add a custom app; Show
 * more next to Advanced features) and Google's rules (US, 18+, personal account, history on,
 * English) are from Gemini Apps Help 17209137, read 2026-12-08, not tried with a real account
 * (W01). The UI says the menus may change.
 */
export function GeminiBlock({
  s,
  act,
  onChanged,
  onError,
}: {
  s: WebConnectorStatus;
  act: Pick<WebActions, "createGeminiClient" | "deleteClient">;
  onChanged: () => void;
  onError: (e: Error) => void;
}) {
  const t = useT();
  const [name, setName] = useState("Gemini");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Results["webConnector.createClient"]>();
  const create = () => {
    setBusy(true);
    act
      .createGeminiClient(name.trim())
      .then((r) => {
        setMade(r);
        onChanged();
      }, onError)
      .finally(() => setBusy(false));
  };
  return (
    <>
      <h3 className="t3-label subsection">{t("web.geminiTitle")}</h3>
      <p className="t3-muted hint">{t("web.geminiLead")}</p>
      <p className="t3-faint hint">{t("web.geminiWho")}</p>
      <ol className="web-help">
        <li>{t("web.geminiStep1")}</li>
        <li>{t("web.geminiStep2")}</li>
        <li>{t("web.geminiStep3")}</li>
        <li>{t("web.geminiStep4")}</li>
        <li>{t("web.geminiStep5")}</li>
      </ol>
      <p className="t3-faint hint">{t("web.geminiMenus")}</p>
      {s.connectorUrl && (
        <div className="web-command"><span className="t3-label">{t("web.url")}</span> <span className="t3-data publish-url">{s.connectorUrl}</span> <CopyButton text={s.connectorUrl} /></div>
      )}
      {made ? (
        <div className="t3-card web-request" role="group" aria-label={t("web.geminiSecret")}>
          <div className="web-command"><span className="t3-label">{t("web.geminiClientId")}</span> <span className="t3-data publish-url">{made.client.id}</span> <CopyButton text={made.client.id} /></div>
          <div className="web-command"><span className="t3-label">{t("web.geminiSecret")}</span> <span className="t3-data publish-url">{made.clientSecret}</span> <CopyButton text={made.clientSecret} /></div>
          <p className="hint warn">{t("web.geminiSecretOnce")}</p>
          <div className="perm-actions">
            <button type="button" className="t3-btn t3-btn--sm" onClick={() => setMade(undefined)}>{t("web.geminiCopied")}</button>
          </div>
        </div>
      ) : (
        <div className="web-block">
          <label className="t3-field web-name-field">
            <span className="t3-label">{t("web.geminiName")}</span>
            <input className="t3-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="perm-actions">
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !name.trim()} onClick={create}>{t("web.geminiCreate")}</button>
          </div>
        </div>
      )}
      <h4 className="t3-label">{t("web.geminiClients")}</h4>
      {s.clients.length ? (
        <>
          <table className="t3-table">
            <thead>
              <tr><th>{t("common.name")}</th><th>{t("web.geminiClientId")}</th><th>{t("web.geminiRedirect")}</th><th>{t("web.geminiCreated")}</th><th /></tr>
            </thead>
            <tbody>
              {s.clients.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name ?? "—"}</b></td>
                  <td><span className="t3-data">{c.id}</span> <CopyButton text={c.id} /></td>
                  <td>{c.redirectUris.some(isRedirectPattern) ? t("web.geminiRedirectAny") : <span className="t3-data">{c.redirectUris.map(hostOf).join(", ")}</span>}</td>
                  <td>{when(c.createdAt)}</td>
                  <td><ConfirmRemove name={c.name ?? c.id} onRemove={() => void act.deleteClient(c.id).then(onChanged, onError)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="t3-faint hint">{t("web.geminiDeleteHint")}</p>
        </>
      ) : (
        <p className="t3-muted hint">{t("web.geminiNone")}</p>
      )}
    </>
  );
}

const hostOf = (uri: string) => {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
};

/** The last calls (web_audit): never the arguments or the result text. */
export function AuditTable({ rows }: { rows: readonly WebAuditEntry[] }) {
  const t = useT();
  return (
    <>
      <h3 className="t3-label subsection">{t("web.callsTitle")}</h3>
      {rows.length ? (
        <div className="web-table" role="region" tabIndex={0} aria-label={t("web.callsTitle")}>
        <table className="t3-table">
          <thead>
            <tr><th>{t("web.colWhen")}</th><th>{t("web.colConnection")}</th><th>{t("web.colCall")}</th><th>{t("web.colTool")}</th><th>{t("web.colOutcome")}</th><th className="n">{t("web.colChars")}</th><th>{t("web.colFrom")}</th></tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td>{when(a.ts)}</td>
                <td>{a.grantName ?? "—"}</td>
                <td><span className="t3-data">{a.kind}</span></td>
                <td>{a.tool ? <span className="t3-data">{a.tool}</span> : "—"}</td>
                <td>{a.outcome === "waiting" ? t("web.waiting") : <span className="t3-data">{a.outcome}</span>}</td>
                <td className="n">{a.chars !== undefined ? formatNumber(a.chars) : "—"}</td>
                <td><span className="t3-data">{a.address}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <p className="t3-muted hint">{t("web.noCalls")}</p>
      )}
    </>
  );
}

/** The panel's tabs, in order (the tab row is drawn by the section list's page, `SectionedView`). */
export const WEB_TABS = ["setup", "connections", "tools", "more"] as const;
export type WebTab = (typeof WEB_TABS)[number];
export const WEB_TAB_LABEL: Record<WebTab, MessageKey> = { setup: "web.tabSetup", connections: "web.tabSessions", tools: "web.toolsTitle", more: "web.tabMore" };

/**
 * Connections → Desktop remote, one tab at a time so each fits the screen: Setup (the notice and the
 * switch, then steps 1 to 3 in two columns), Connections (with the recent calls), Tools, and More
 * (Gemini, the OpenAI address filter). A sign-in that waits shows above every tab. A tab stays
 * mounted while hidden, so a half-filled form is kept.
 */
export function WebChatsPanel({ tab = "setup" }: { tab?: WebTab | undefined }) {
  const t = useT();
  const core = useCore();
  const policy = usePolicy();
  const [act] = useState(() => webActions((m, p) => core.call(m, p)));
  const [s, setS] = useState<WebConnectorStatus>();
  const [audit, setAudit] = useState<WebAuditEntry[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [ticked, setTicked] = useState(false);
  const [error, setError] = useState<string>();
  const fail = (e: Error) => setError(e.message);
  const done = (x: WebConnectorStatus) => {
    setError(undefined);
    setS(x);
  };

  const load = useCallback(() => {
    void act.status().then(setS).catch(() => {});
    void act.audit().then(setAudit).catch(() => {});
  }, [act]);
  useEffect(() => {
    load();
    void core.call("project.list", {}).then(setProjects).catch(() => {});
    // A sign-in that waits (or stopped waiting) is pushed by the Core: show its card at once.
    return core.onWebConnector?.((pending) => setS((x) => (x ? { ...x, pending } : x)));
  }, [core, load]);

  if (!s) return null;
  const toggle = (on: boolean) => act.setEnabled(on, ticked).then(done, fail);
  const after = () => load();

  const allow = (r: WebPendingRequest, name: string, mode: WebMode) => void act.allow(r.id, name, mode).then(after, fail);
  const deny = (r: WebPendingRequest) => void act.deny(r.id).then(after, fail);

  return (
    <div className="web-panel">
      {s.allowed && s.pending.length > 0 && <div className="web-pending"><PendingRequests s={s} onAllow={allow} onDeny={deny} /></div>}
      {error && <div className="run-error notice" role="alert">{error}</div>}
      {s.error && <p className="hint warn t3-data" role="status">{s.error}</p>}
      {/* Turned off by policy: every tab says so, and nothing else shows. */}
      {(tab === "setup" || !s.allowed) && <SwitchBlock s={s} policy={policy} ticked={ticked} onTick={setTicked} onToggle={(on) => void toggle(on)} />}
      {s.allowed && (
        <>
          <div className="web-tab" hidden={tab !== "setup"}>
            <ViewSplit kind="even">
              <div className="web-col">
                <AddressBlock key={`${s.settings.route}:${s.settings.publicUrl}`} s={s} act={act} onStatus={done} onError={fail} />
              </div>
              <div className="web-col">
                <CopyBlock url={s.connectorUrl} />
                <AllowBlock s={s} cards={false} onAcceptNew={(on) => void act.acceptNew(on).then(done, fail)} onAllow={allow} onDeny={deny} />
              </div>
            </ViewSplit>
          </div>
          <div className="web-tab web-tab--named" hidden={tab !== "connections"}>
            <ConnectionsTable grants={s.grants} askOk={askAllowed(s) && s.settings.mode === "ask"} onMode={(g, mode) => void act.setGrantMode(g.id, mode).then(after, fail)} onRevoke={(g) => void act.revoke(g.id).then(after, fail)} onRevokeAll={() => void act.revokeAll().then(after, fail)} />
            <AuditTable rows={audit} />
          </div>
          <div className="web-tab web-tab--named" hidden={tab !== "tools"}>
            <ToolsBlock key={JSON.stringify([s.settings.projectId, s.settings.toolSets, s.settings.limits])} s={s} projects={projects} onSave={(input) => void act.setTools(input).then(done, fail)} />
          </div>
          {/* Needed by few: the last tab. */}
          <div className="web-tab" hidden={tab !== "more"}>
            <ViewSplit kind="aside">
              <div className="web-col"><GeminiBlock s={s} act={act} onChanged={after} onError={fail} /></div>
              <div className="web-col"><IpFilterBlock s={s} act={act} onStatus={done} onError={fail} /></div>
            </ViewSplit>
          </div>
          <div className="add-server"><button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={load}>{t("common.refresh")}</button></div>
        </>
      )}
    </div>
  );
}
