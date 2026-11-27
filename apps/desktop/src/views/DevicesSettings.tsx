import { DEVICE_RUN_EVERYTHING_NOTE, DEVICE_SCOPES, DEVICE_SCOPE_HINT, DEVICE_SCOPE_LABEL, ROUTE_LABEL, pairingUrl, type Device, type DeviceAuditEntry, type DeviceScope, type PairingCode, type RemoteStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { QrCode } from "./QrCode";

type Route = "this-pc" | "lan" | "tailscale";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const AUDIT_LABEL: Record<DeviceAuditEntry["action"], string> = {
  "device.paired": "Paired",
  "device.revoked": "Revoked",
  "device.renamed": "Renamed",
  "device.scopes": "Access changed",
  "device.expired": "Expired (30 days unused)",
  "device.action": "Action",
};

const ACTION_LABEL: Record<string, string> = {
  "chat.send": "Sent a message",
  "run.cancel": "Stopped a run",
  "permission.respond": "Answered an approval",
  "changeset.apply": "Applied a change set",
  "changeset.discard": "Discarded a change set",
  "changeset.exclude": "Left a file out of a change set",
  "changeset.undo": "Undid a file change",
  "conversation.create": "Started a chat",
};

function auditText(a: DeviceAuditEntry): string {
  if (a.action === "device.action") {
    const m = String(a.detail?.method ?? "");
    const decision = a.detail?.decision ? ` (${String(a.detail.decision).replace("_", " ")})` : "";
    return `${ACTION_LABEL[m] ?? m}${decision}`;
  }
  if (a.action === "device.scopes") return `Access: ${((a.detail?.to as DeviceScope[] | undefined) ?? []).map((s) => DEVICE_SCOPE_LABEL[s]).join(", ") || "none"}`;
  if (a.action === "device.renamed") return `Renamed from ${String(a.detail?.from ?? "")}`;
  return AUDIT_LABEL[a.action];
}

function DeviceRow({ d, onChange }: { d: Device; onChange: () => void }) {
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
        <input className="t3-input device-name" aria-label="Device name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name.trim() !== d.name && void update({ name: name.trim() })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
        {error && <p className="hint err" role="alert">{error}</p>}
      </td>
      <td>
        <div className="device-scopes">
          {DEVICE_SCOPES.map((s) => (
            <label key={s} className="device-scope" title={DEVICE_SCOPE_HINT[s]}>
              <input type="checkbox" checked={d.scopes.includes(s)} onChange={(e) => void toggle(s, e.target.checked)} /> {DEVICE_SCOPE_LABEL[s]}
            </label>
          ))}
        </div>
      </td>
      <td className="t3-muted">{d.lastRoute ? ROUTE_LABEL[d.lastRoute] : "—"}</td>
      <td className="t3-muted nowrap" title={`Paired ${when(d.createdAt)}. Stops working ${when(d.expiresAt)} if not used.`}>{when(d.lastSeenAt)}</td>
      <td className="nowrap">
        {confirm ? (
          <span className="device-confirm">
            <button className="t3-btn t3-btn--sm" onClick={() => void core.call("devices.revoke", { id: d.id }).then(onChange)}>Revoke now</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirm(false)}>Keep</button>
          </span>
        ) : (
          <button className="t3-btn t3-btn--sm" onClick={() => setConfirm(true)}>Revoke</button>
        )}
      </td>
    </tr>
  );
}

/**
 * Settings → Devices (screen 20, 9.7): pair a phone or browser with a one-time code and QR,
 * the two routes (Wi-Fi / LAN listener and Tailscale), the device list and the audit trail.
 */
/** Said once: devices paired before the owner's decision keep their scopes, so they gained the new methods. */
export function RunEverythingNote({ seen: seenProp, onDismiss }: { seen?: boolean; onDismiss?: () => void } = {}) {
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
      <span><b>{DEVICE_RUN_EVERYTHING_NOTE}.</b> Devices you paired before keep their access, so with Send and Approve they can now do this too. Change or revoke them below.</span>
      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={dismiss}>OK, hide this</button>
    </div>
  );
}

export function DevicesSettings() {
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

  const refresh = useCallback(() => {
    core.call("remote.status", {}).then(setStatus, () => {});
    core.call("devices.list", {}).then(setDevices, () => {});
    core.call("devices.audit", { limit: 20 }).then(setAudit, () => {});
  }, [core]);
  useEffect(refresh, [refresh]);

  // While a code is on screen: count down, and show the new device as soon as it pairs.
  useEffect(() => {
    if (!pairing) return;
    const t = setInterval(() => {
      setNow(Date.now());
      refresh();
    }, 2000);
    return () => clearInterval(t);
  }, [pairing, refresh]);
  // The code is gone once it expires, or once it was used (a device appears, and the Core has no code any more).
  const [pairedBefore, setPairedBefore] = useState<string[]>([]);
  useEffect(() => {
    if (!pairing) return;
    const used = devices.some((d) => !pairedBefore.includes(d.id)) && status && !status.pairingExpiresAt;
    if (Date.parse(pairing.expiresAt) <= now || used) setPairing(undefined);
  }, [pairing, now, status, devices, pairedBefore]);
  const startPairing = async () => {
    const p = await core.call("devices.pairStart", {});
    setPairedBefore(devices.map((d) => d.id));
    setNow(Date.now());
    setPairing(p);
    setRoute(lan?.url ? "lan" : ts?.url ? "tailscale" : "this-pc");
  };

  const act = async (f: () => Promise<RemoteStatus>) => {
    setBusy(true);
    try {
      setStatus(await f());
    } finally {
      setBusy(false);
    }
  };

  const urls: Record<Route, string | undefined> = { "this-pc": status?.loopbackUrl, lan: status?.lan.url, tailscale: status?.tailscale.url };
  const base = urls[route] ?? status?.loopbackUrl;
  const link = pairing && base ? pairingUrl(base, pairing.code) : undefined;
  const left = pairing ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;
  const lan = status?.lan;
  const ts = status?.tailscale;

  return (
    <div className="devices">
      <p className="t3-muted lead">
        Answer approvals, review changes and follow chats from your phone or another browser. The phone talks only to this PC: no account, no T3Lab server and nothing
        stored about you. The PC must stay on with the app open.
      </p>

      <div className="device-pair t3-card">
        {pairing && link ? (
          <>
            <div className="device-pair-qr">
              <QrCode text={link} label={`Pairing link ${link}`} />
            </div>
            <div className="device-pair-text">
              <span className="t3-label">Pairing code</span>
              <p className="device-code t3-data" aria-live="polite">{pairing.code}</p>
              <p className="t3-muted hint">Valid {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} more, once. Scan the QR code, or open the address and type the code.</p>
              <div className="device-routes" role="radiogroup" aria-label="Route for this code">
                {(["this-pc", "lan", "tailscale"] as Route[]).map((r) => (
                  <label key={r} className={`device-route${urls[r] ? "" : " device-route--off"}`}>
                    <input type="radio" name="route" checked={route === r} disabled={!urls[r]} onChange={() => setRoute(r)} /> {ROUTE_LABEL[r]}
                  </label>
                ))}
              </div>
              <p className="t3-data device-link">{link}</p>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void core.call("devices.pairCancel", {}).then(() => setPairing(undefined))}>Cancel code</button>
            </div>
          </>
        ) : (
          <div className="device-pair-text">
            <p className="t3-muted">A code is valid for 10 minutes and once. A new device may read chats, approve and send. You can change that below.</p>
            <button className="t3-btn t3-btn--primary" onClick={() => void startPairing()}>
              Pair a device
            </button>
          </div>
        )}
      </div>

      <h3 className="t3-title section">How the phone reaches this PC</h3>
      <table className="t3-table device-routes-table">
        <tbody>
          <tr>
            <td>
              <b>Browser on this PC</b>
              <p className="t3-faint hint">Always on, this PC only.</p>
            </td>
            <td>
              <p className="t3-data">{status?.loopbackUrl ?? "…"}</p>
              <p className="t3-muted hint">Open it in Chrome or Edge, pair, then use Install app in the browser menu to get a window of its own.</p>
            </td>
          </tr>
          <tr>
            <td>
              <b>Wi-Fi / LAN</b>
              <p className="t3-faint hint">Off by default. Phones on the same network.</p>
            </td>
            <td>
              {lan?.enabled ? (
                <>
                  <p><span className="t3-status t3-status--ok">On</span> <span className="t3-data">{lan.url}</span></p>
                  <p className="t3-muted hint">
                    Plain http on your network: the phone can add a Home Screen shortcut but cannot install the app or keep it offline. Anyone on this network can
                    reach the page; only paired devices get data, and the app's own token never works here.
                  </p>
                  <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void act(() => core.call("remote.setLan", { enabled: false }))}>Turn off</button>
                </>
              ) : lanAsk ? (
                <div className="device-lan-ask">
                  <p className="t3-muted">
                    The Core will also listen on this PC's network address, port {lan?.port}. <b>Windows may show a Firewall prompt</b> for Node.js / T3Lab Harness:
                    allow it on <b>Private networks</b> only. On an office network, ask IT first; the firewall may block it anyway.
                  </p>
                  {lan && lan.addresses.length > 0 ? (
                    <label className="t3-field">
                      <span className="t3-label">Address</span>
                      <select className="t3-select" value={lanHost || lan.host || lan.addresses[0]} onChange={(e) => setLanHost(e.target.value)}>
                        {lan.addresses.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <p className="hint err">This PC has no Wi-Fi or LAN address.</p>
                  )}
                  <div className="perm-actions">
                    <button className="t3-btn t3-btn--sm" disabled={busy || !lan?.addresses.length} onClick={() => void act(() => core.call("remote.setLan", { enabled: true, host: lanHost || lan?.host || lan?.addresses[0] })).then(() => setLanAsk(false))}>
                      Turn on Wi-Fi access
                    </button>
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setLanAsk(false)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <>
                  <p><span className="t3-status t3-status--ring">Off</span></p>
                  <button className="t3-btn t3-btn--sm" onClick={() => setLanAsk(true)}>Turn on…</button>
                </>
              )}
              {lan?.error && <p className="hint err" role="alert">{lan.error}</p>}
            </td>
          </tr>
          <tr>
            <td>
              <b>Tailscale</b>
              <p className="t3-faint hint">Your own tailnet: https, from anywhere.</p>
            </td>
            <td>
              {!ts?.found ? (
                <p className="t3-muted hint">Tailscale is not installed on this PC. If you use it, install it and sign in with your own account, then come back here.</p>
              ) : (
                <>
                  <p className="t3-muted hint">The Core stays on 127.0.0.1. This command lets the devices in your tailnet reach it over https, with no Firewall prompt:</p>
                  <pre className="t3-data device-cmd">{ts.command}</pre>
                  {ts.url && <p><span className="t3-status t3-status--ok">Served</span> <span className="t3-data">{ts.url}</span></p>}
                  <div className="perm-actions">
                    <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void act(() => core.call("remote.tailscaleServe", {}))}>Run tailscale serve</button>
                    {ts.url && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void act(() => core.call("remote.tailscaleStop", {}))}>Stop serving</button>}
                  </div>
                  {ts.output && <pre className="t3-data device-cmd t3-muted">{ts.output}</pre>}
                  {ts.error && <p className="hint err" role="alert">{ts.error}</p>}
                  <p className="t3-faint hint">The Tailscale account is yours; T3Lab stores only this PC's Tailscale name, to accept requests for it.</p>
                </>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      <h3 className="t3-title section">Paired devices</h3>
      {devices.length > 0 && <RunEverythingNote />}
      {devices.length === 0 ? (
        <p className="t3-muted">No devices yet.</p>
      ) : (
        <table className="t3-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Access</th>
              <th>Last route</th>
              <th>Last used</th>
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
      <p className="t3-faint hint note">
        With send, a device writes prompts, picks the agent and model, runs pipelines, parallel runs and batches (saved or recent ones), and hands off a chat. With
        approve, it answers approvals and questions, accepts memory proposals and applies file and Revit change sets and batch writes. It never gets settings,
        provider keys or accounts, tool servers, the MCP catalogue, run guards, Improve, pairing, the updater or the add-in install, pipeline editing, knowledge
        base management, or memory editing outside proposals. Devices unused for 30 days must pair again. Revoke cuts a device off at once.
      </p>

      {audit.length > 0 && (
        <details className="device-audit">
          <summary className="t3-muted">Device activity ({audit.length})</summary>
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
