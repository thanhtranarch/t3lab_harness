import { useFeature } from "../core/features";
import { DEVICE_RUN_EVERYTHING_NOTE, DEVICE_SCOPES, DEVICE_SCOPE_HINT, DEVICE_SCOPE_LABEL, ROUTE_LABEL, pairingUrl, type Device, type DeviceAuditEntry, type DeviceScope, type PairingCode, type RemoteStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import { formatDate, type MessageKey, useT, t } from "../i18n";
import { routeLabel, scopeHint, scopeLabel } from "../i18n/labels";
import { ConnectPhone, type PhoneRoute } from "./ConnectPhone";
import { QrCode } from "./QrCode";
import { PolicyNote } from "./PolicyNote";
import { usePolicy } from "../core/policy";
import { Info } from "./Sections";
import { MicrosoftPairSection } from "./MicrosoftPairing";

type Route = "this-pc" | "lan" | "tailscale";

const when = (iso: string) => formatDate(iso, undefined, { dateStyle: "medium", timeStyle: "short" });

const AUDIT_LABEL: Record<DeviceAuditEntry["action"], MessageKey> = {
  "device.paired": "dev.aPaired",
  "device.revoked": "dev.aRevoked",
  "device.renamed": "dev.aRenamed",
  "device.scopes": "dev.aScopes",
  "device.expired": "dev.aExpired",
  "device.action": "dev.aAction",
};

const ACTION_LABEL: Record<string, MessageKey> = {
  "chat.send": "dev.acSend",
  "run.cancel": "dev.acCancel",
  "permission.respond": "dev.acPerm",
  "changeset.apply": "dev.acApply",
  "changeset.discard": "dev.acDiscard",
  "changeset.exclude": "dev.acExclude",
  "changeset.undo": "dev.acUndo",
  "conversation.create": "dev.acCreate",
};

function auditText(a: DeviceAuditEntry): string {
  if (a.action === "device.action") {
    const m = String(a.detail?.method ?? "");
    const decision = a.detail?.decision ? ` (${String(a.detail.decision).replace("_", " ")})` : "";
    return `${ACTION_LABEL[m] ? t(ACTION_LABEL[m]!) : m}${decision}`;
  }
  if (a.action === "device.scopes") return t("dev.accessTo", { list: ((a.detail?.to as DeviceScope[] | undefined) ?? []).map((s) => scopeLabel(s)).join(", ") || t("dev.noneLower") });
  if (a.action === "device.renamed") return t("dev.renamedFrom", { name: String(a.detail?.from ?? "") });
  return t(AUDIT_LABEL[a.action]);
}

function DeviceRow({ d, onChange }: { d: Device; onChange: () => void }) {
  const t = useT();
  const core = useCore();
  const [name, setName] = useState(d.name);
  const [error, setError] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setName(d.name), [d.name]);
  const update = (patch: { name?: string; scopes?: DeviceScope[] }) =>
    core.call("devices.update", { id: d.id, ...patch }).then(onChange, (e: Error) => setError(e.message));
  const toggle = (s: DeviceScope, on: boolean) => update({ scopes: on ? [...d.scopes, s] : d.scopes.filter((x) => x !== s) });
  return (
    <tr>
      <td>
        <input className="t3-input device-name" aria-label={t("dev.deviceName")} value={name} maxLength={60} onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name.trim() !== d.name && void update({ name: name.trim() })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
        {error && <p className="hint err" role="alert">{error}</p>}
      </td>
      <td>
        <div className="device-scopes">
          {DEVICE_SCOPES.map((s) => (
            <label key={s} className="device-scope" title={scopeHint(s)}>
              <input type="checkbox" checked={d.scopes.includes(s)} onChange={(e) => void toggle(s, e.target.checked)} /> {scopeLabel(s)}
            </label>
          ))}
        </div>
      </td>
      <td className="t3-muted">{d.lastRoute ? routeLabel(d.lastRoute) : "—"}</td>
      <td className="t3-muted nowrap" title={t("dev.pairedTitle", { paired: when(d.createdAt), expires: when(d.expiresAt) })}>{when(d.lastSeenAt)}</td>
      <td className="nowrap">
        {confirm ? (
          <span className="device-confirm">
            <button className="t3-btn t3-btn--sm" onClick={() => void core.call("devices.revoke", { id: d.id }).then(onChange)}>{t("dev.revokeNow")}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirm(false)}>{t("conn.keep")}</button>
          </span>
        ) : (
          <button className="t3-btn t3-btn--sm" onClick={() => setConfirm(true)}>{t("dev.revoke")}</button>
        )}
      </td>
    </tr>
  );
}

/** What a paired device may do, one line each; what it may never do stays in view (the full list is behind the heading's ⓘ). */
export function DeviceRules() {
  const t = useT();
  return (
    <dl className="kv device-rules">
      <dt className="t3-label">{t("labels.scopeSend")}</dt>
      <dd>{t("dev.ruleSend")}</dd>
      <dt className="t3-label">{t("labels.scopeApprove")}</dt>
      <dd>{t("dev.ruleApprove")}</dd>
      <dt className="t3-label">{t("dev.never")}</dt>
      <dd>{t("dev.ruleNever")}</dd>
    </dl>
  );
}

/**
 * Settings → Devices (screen 20, 9.7): pair a phone or browser with a one-time code and QR,
 * the two routes (Wi-Fi / LAN listener and Tailscale), the device list and the audit trail.
 */
/** Said once: devices paired before the owner's decision keep their scopes, so they gained the new methods. */
export function RunEverythingNote({ seen: seenProp, onDismiss }: { seen?: boolean; onDismiss?: () => void } = {}) {
  const t = useT();
  const KEY = "t3lab.devices.runEverythingNote";
  const [seen, setSeen] = useState(() => {
    if (seenProp !== undefined) return seenProp;
    try {
      return localStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });
  if (seen) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // not kept: the note shows again next time
    }
    setSeen(true);
    onDismiss?.();
  };
  return (
    <div className="device-note t3-card" role="note">
      <i className="codicon codicon-info" aria-hidden="true" />
      <span><b>{t("dev.runEverything")}.</b> {t("dev.runEverythingMore")}</span>
      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={dismiss}>{t("dev.hide")}</button>
    </div>
  );
}

export function DevicesSettings() {
  const t = useT();
  const core = useCore();
  const [status, setStatus] = useState<RemoteStatus>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [audit, setAudit] = useState<DeviceAuditEntry[]>([]);
  const [pairing, setPairing] = useState<PairingCode>();
  const [route, setRoute] = useState<Route>("this-pc");
  const [lanAsk, setLanAsk] = useState(false);
  const [lanHost, setLanHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  /** The IT policy (docs/it-deployment.md): remote clients or the LAN listener may be off. */
  const policy = usePolicy();
  const remoteOff = policy?.policy.remoteClients === "off";
  const lanOff = remoteOff || policy?.policy.lanListener === "off";

  const refresh = useCallback(() => {
    core.call("remote.status", {}).then(setStatus, () => {});
    core.call("devices.list", {}).then(setDevices, () => {});
    core.call("devices.audit", { limit: 20 }).then(setAudit, () => {});
  }, [core]);
  // Also when the switch changed on the Features page: this page stays mounted.
  const switchedOn = useFeature("phones")?.on;
  useEffect(refresh, [refresh, switchedOn]);

  // While a code is on screen: count down, and show the new device as soon as it pairs.
  useActiveInterval(() => {
    setNow(Date.now());
    refresh();
  }, 2000, !!pairing);
  // The code is gone once it expires, or once it was used (a device appears, and the Core has no code any more).
  const [pairedBefore, setPairedBefore] = useState<string[]>([]);
  useEffect(() => {
    if (!pairing) return;
    const used = devices.some((d) => !pairedBefore.includes(d.id)) && status && !status.pairingExpiresAt;
    if (Date.parse(pairing.expiresAt) <= now || used) setPairing(undefined);
  }, [pairing, now, status, devices, pairedBefore]);
  const startPairing = async (by: Route) => {
    const p = await core.call("devices.pairStart", {});
    setPairedBefore(devices.map((d) => d.id));
    setNow(Date.now());
    setPairing(p);
    setRoute(by);
  };

  const act = async (f: () => Promise<RemoteStatus>) => {
    setBusy(true);
    try {
      setStatus(await f());
    } finally {
      setBusy(false);
    }
  };

  // Only after the user agreed to it in ConnectPhone.
  const openRoute = async (r: PhoneRoute, host?: string) => {
    const next = await (r === "lan" ? core.call("remote.setLan", { enabled: true, ...(host ? { host } : {}) }) : core.call("remote.tailscaleServe", {}));
    setStatus(next);
    return next;
  };

  const urls: Record<Route, string | undefined> = { "this-pc": status?.loopbackUrl, lan: status?.lan.url, tailscale: status?.tailscale.url };
  const base = urls[route] ?? status?.loopbackUrl;
  const link = pairing && base ? pairingUrl(base, pairing.code) : undefined;
  const left = pairing ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;
  const lan = status?.lan;
  const ts = status?.tailscale;

  return (
    <div className="devices">
      <PolicyNote state={policy} show={lanOff}>{remoteOff ? t("policy.devicesOff") : t("policy.lanOff")}</PolicyNote>

      <div className="device-pair t3-card">
        {pairing && link ? (
          <>
            <div className="device-pair-qr">
              <QrCode text={link} label={t("dev.pairingLink", { link })} />
            </div>
            <div className="device-pair-text">
              <span className="t3-label">{t("dev.pairingCode")}</span>
              <p className="device-code t3-data" aria-live="polite">{pairing.code}</p>
              <p className="t3-muted hint">{t("dev.valid", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` })}</p>
              <div className="device-routes" role="radiogroup" aria-label={t("dev.routeAria")}>
                {(["this-pc", "lan", "tailscale"] as Route[]).map((r) => (
                  <label key={r} className={`device-route${urls[r] ? "" : " device-route--off"}`}>
                    <input type="radio" name="route" checked={route === r} disabled={!urls[r]} onChange={() => setRoute(r)} /> {routeLabel(r)}
                  </label>
                ))}
              </div>
              <p className="t3-data device-link">{link}</p>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("devices.pairCancel", {}).then(() => setPairing(undefined))}>{t("dev.cancelCode")}</button>
            </div>
          </>
        ) : (
          status && <ConnectPhone status={status} off={{ lan: lanOff, remote: remoteOff }} onOpen={openRoute} onCode={startPairing} />
        )}
      </div>

      {!remoteOff && <MicrosoftPairSection onPaired={refresh} />}

      <details className="section">
        <summary>
          <b>{t("dev.how")}</b>{" "}
          <span className="t3-muted">Wi-Fi: {lan?.enabled ? t("common.on") : t("common.off")} · Tailscale: {ts?.url ? t("common.on") : t("common.off")}</span>
        </summary>
      <table className="t3-table device-routes-table">
        <tbody>
          <tr>
            <td>
              <b>{t("labels.routeThisPc")}</b>
              <p className="t3-faint hint">{t("dev.alwaysOn")}</p>
            </td>
            <td>
              <p className="t3-data">{status?.loopbackUrl ?? "…"}<Info text={t("dev.openChrome")} /></p>
            </td>
          </tr>
          <tr>
            <td>
              <b>Wi-Fi / LAN</b>
              <p className="t3-faint hint">{t("dev.lanOff")}</p>
            </td>
            <td>
              {lan?.enabled ? (
                <>
                  <p><span className="t3-status t3-status--ok">{t("common.on")}</span> <span className="t3-data">{lan.url}</span></p>
                  <p className="t3-muted hint">
                    {t("dev.plainHttp")}
                  </p>
                  <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void act(() => core.call("remote.setLan", { enabled: false }))}>{t("dev.turnOff")}</button>
                </>
              ) : lanAsk ? (
                <div className="device-lan-ask">
                  <p className="t3-muted">
                    {t.rich("dev.lanAsk", { port: lan?.port ?? "", fw: <b>{t("dev.fwPrompt")}</b>, priv: <b>{t("dev.privNets")}</b> })}
                  </p>
                  {lan && lan.addresses.length > 0 ? (
                    <label className="t3-field">
                      <span className="t3-label">{t("conn.address")}</span>
                      <select className="t3-select" value={lanHost || lan.host || lan.addresses[0]} onChange={(e) => setLanHost(e.target.value)}>
                        {lan.addresses.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <p className="hint err">{t("dev.noAddr")}</p>
                  )}
                  <div className="perm-actions">
                    <button className="t3-btn t3-btn--sm" disabled={busy || !lan?.addresses.length} onClick={() => void act(() => core.call("remote.setLan", { enabled: true, host: lanHost || lan?.host || lan?.addresses[0] })).then(() => setLanAsk(false))}>
                      {t("dev.turnOnWifi")}
                    </button>
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setLanAsk(false)}>{t("common.cancel")}</button>
                  </div>
                </div>
              ) : (
                <>
                  <p><span className="t3-status t3-status--ring">{t("common.off")}</span></p>
                  <button className="t3-btn t3-btn--sm" disabled={lanOff} onClick={() => setLanAsk(true)}>{t("dev.turnOn")}</button>
                </>
              )}
              {lan?.error && <p className="hint err" role="alert">{lan.error}</p>}
            </td>
          </tr>
          <tr>
            <td>
              <b>Tailscale</b>
              <p className="t3-faint hint">{t("dev.tsHint")}</p>
            </td>
            <td>
              {!ts?.found ? (
                <div className="team-row">
                  <span className="t3-status t3-status--ring">{t("dev.tsMissing")}</span>
                  <a className="t3-btn t3-btn--sm t3-btn--primary" href="https://login.tailscale.com/start" target="_blank" rel="noopener noreferrer">{t("ext.signIn")}</a>
                </div>
              ) : (
                <>
                  <p className="t3-muted hint">{t("dev.tsCmd")}</p>
                  <pre className="t3-data device-cmd">{ts.command}</pre>
                  {ts.url && <p><span className="t3-status t3-status--ok">{t("dev.served")}</span> <span className="t3-data">{ts.url}</span></p>}
                  <div className="perm-actions">
                    <button className="t3-btn t3-btn--sm" disabled={busy || remoteOff} onClick={() => void act(() => core.call("remote.tailscaleServe", {}))}>{t("dev.runServe")}</button>
                    {ts.url && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void act(() => core.call("remote.tailscaleStop", {}))}>{t("dev.stopServe")}</button>}
                    <Info text={t("dev.tsAccount")} />
                  </div>
                  {ts.output && <pre className="t3-data device-cmd t3-muted">{ts.output}</pre>}
                  {ts.error && <p className="hint err" role="alert">{ts.error}</p>}
                </>
              )}
            </td>
          </tr>
        </tbody>
      </table>
      </details>

      <h3 className="t3-title section">{t("dev.paired")}<Info text={t("dev.scopesNote")} /></h3>
      {devices.length > 0 && <RunEverythingNote />}
      {devices.length === 0 ? (
        <p className="t3-muted">{t("dev.noDevices")}</p>
      ) : (
        <table className="t3-table">
          <thead>
            <tr>
              <th>{t("common.name")}</th>
              <th>{t("conn.access")}</th>
              <th>{t("dev.lastRoute")}</th>
              <th>{t("dev.lastUsed")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <DeviceRow key={d.id} d={d} onChange={refresh} />
            ))}
          </tbody>
        </table>
      )}
      <DeviceRules />

      {audit.length > 0 && (
        <details className="device-audit">
          <summary className="t3-muted">{t("dev.activity", { n: audit.length })}</summary>
          <table className="t3-table">
            <tbody>
              {audit.map((a) => (
                <tr key={a.id}>
                  <td className="t3-muted nowrap">{when(a.ts)}</td>
                  <td>{a.deviceName}</td>
                  <td>{auditText(a)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
