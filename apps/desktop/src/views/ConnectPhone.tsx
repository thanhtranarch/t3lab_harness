import type { RemoteStatus } from "@t3lab/protocol";
import { useState } from "react";
import { useT } from "../i18n";

export type PhoneRoute = "lan" | "tailscale";

/**
 * How a phone gets to this PC (UX07). `open`: a way that is on already, so the code can show at once.
 * `offer`: the ways the user may open, the better one first: Tailscale (https, from anywhere, no
 * Firewall prompt), then Wi-Fi. A way the IT policy turned off is not offered.
 */
export function phoneRoutes(s: Pick<RemoteStatus, "lan" | "tailscale">, off: { lan: boolean; remote: boolean }): { open?: PhoneRoute; offer: PhoneRoute[] } {
  if (off.remote) return { offer: [] };
  const open = s.lan.url && !off.lan ? "lan" : s.tailscale.url ? "tailscale" : undefined;
  return { ...(open ? { open } : {}), offer: [...(s.tailscale.found ? ["tailscale" as const] : []), ...(s.lan.addresses.length && !off.lan ? ["lan" as const] : [])] };
}

/**
 * One button that ends with a QR code. When no way is open, it says what opening one means and waits
 * for the user's yes; it never moves from one way to the other by itself, since they open different things.
 */
export function ConnectPhone({ status, off, asking: askingProp, onOpen, onCode }: {
  status: RemoteStatus;
  off: { lan: boolean; remote: boolean };
  /** Shown from the start (tests). */
  asking?: PhoneRoute;
  /** Opens the way the user agreed to; resolves to the new status. */
  onOpen: (route: PhoneRoute, host?: string) => Promise<RemoteStatus>;
  onCode: (route: PhoneRoute | "this-pc") => Promise<void>;
}) {
  const t = useT();
  const [asking, setAsking] = useState<PhoneRoute | undefined>(askingProp);
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { open, offer } = phoneRoutes(status, off);

  const run = (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    f().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const agree = (route: PhoneRoute) =>
    run(async () => {
      const s = await onOpen(route, route === "lan" ? host || status.lan.host || status.lan.addresses[0] : undefined);
      const way = s[route];
      if (!way.url || way.error) return setError(way.error ?? t("dev.notOpened"));
      await onCode(route);
      setAsking(undefined);
    });

  if (asking && offer.includes(asking)) {
    const other = offer.find((r) => r !== asking);
    return (
      <div className="device-lan-ask">
        <p className="t3-muted">
          {asking === "tailscale" ? t("dev.askTs") : t.rich("dev.lanAsk", { port: status.lan.port, fw: <b>{t("dev.fwPrompt")}</b>, priv: <b>{t("dev.privNets")}</b> })}
        </p>
        {asking === "lan" && <p className="t3-muted hint">{t("dev.plainHttp")}</p>}
        {asking === "lan" && status.lan.addresses.length > 1 && (
          <label className="t3-field">
            <span className="t3-label">{t("conn.address")}</span>
            <select className="t3-select" value={host || status.lan.host || status.lan.addresses[0]} onChange={(e) => setHost(e.target.value)}>
              {status.lan.addresses.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        )}
        {error && <p className="hint err" role="alert">{error}</p>}
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => agree(asking)}>{t("dev.openAndShow")}</button>
          {other && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => { setError(undefined); setAsking(other); }}>{t(other === "lan" ? "dev.useWifi" : "dev.useTs")}</button>}
          <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => { setError(undefined); setAsking(undefined); }}>{t("common.cancel")}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="device-pair-text">
      <p className="t3-muted">{t("dev.codeHint")}</p>
      {!off.remote && !open && offer.length === 0 && <p className="hint err">{t("dev.noWay")}</p>}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--primary" disabled={busy || (!open && offer.length === 0)} onClick={() => (open ? run(() => onCode(open)) : setAsking(offer[0]))}>{t("dev.connectPhone")}</button>
        <button className="t3-btn" disabled={busy || off.remote} onClick={() => run(() => onCode("this-pc"))}>{t("dev.pairHere")}</button>
      </div>
    </div>
  );
}
