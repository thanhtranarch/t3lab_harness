import type { MicrosoftPairRequest, MicrosoftStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { routeLabel } from "../i18n/labels";
import { useT } from "../i18n";

export interface MicrosoftPairCardProps {
  signedIn: boolean;
  enabled: boolean;
  pending: MicrosoftPairRequest[];
  busy?: boolean;
  error?: string | undefined;
  onToggle?: (on: boolean) => void;
  onRespond?: (pairId: string, allow: boolean) => void;
}

/**
 * Settings → Devices: pairing a phone with the PC's Microsoft 365 account (BA45). The switch is off
 * until the user turns it on and works only while the PC is signed in. A phone whose Microsoft
 * account matches waits here: only Allow pairs it. Microsoft proves who signed in on the phone; the
 * PC still has to be reached on this PC, Wi-Fi/LAN or Tailscale.
 */
export function MicrosoftPairCard({ signedIn, enabled, pending, busy, error, onToggle, onRespond }: MicrosoftPairCardProps) {
  const t = useT();
  return (
    <div className="device-pair t3-card ms-pair">
      <div className="device-pair-text">
        <span className="t3-label">{t("ms.pairTitle")}</span>
        <label className="ms-check">
          <input type="checkbox" checked={enabled && signedIn} disabled={!signedIn || busy} onChange={(e) => onToggle?.(e.target.checked)} /> {t("ms.pairToggle")}
        </label>
        <p className="t3-muted hint">{signedIn ? t("ms.pairHint") : t("ms.pairNeedsSignIn")}</p>
        {pending.map((p) => (
          <div key={p.pairId} className="ms-pair-confirm" role="alertdialog" aria-label={p.name}>
            <p>
              <b>{p.username ? t("ms.pairWaiting", { name: p.name, username: p.username }) : t("ms.pairWaitingNoUser", { name: p.name })}</b>
              {p.route && <span className="t3-faint hint"> {routeLabel(p.route)}</span>}
            </p>
            <div className="aps-actions">
              <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => onRespond?.(p.pairId, true)}>{t("ms.pairAllow")}</button>
              <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onRespond?.(p.pairId, false)}>{t("ms.pairDeny")}</button>
            </div>
          </div>
        ))}
        {error && <p className="hint err" role="alert">{error}</p>}
      </div>
    </div>
  );
}

/** The container: the switch, and the phones waiting for this PC's answer (pushed by the Core). */
export function MicrosoftPairSection({ onPaired }: { onPaired?: () => void }) {
  const core = useCore();
  const [st, setSt] = useState<MicrosoftStatus>();
  const [pending, setPending] = useState<MicrosoftPairRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    core.call("microsoft.status", {}).then(setSt, () => {});
    core.call("devices.microsoftPairPending", {}).then(setPending, () => {});
  }, [core]);
  useEffect(load, [load]);
  useEffect(() => core.onMicrosoftPair((p) => setPending(p)), [core]);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      load();
    }
  };
  if (!st) return null;
  return (
    <MicrosoftPairCard signedIn={st.state === "signed-in"} enabled={st.phonePairing} pending={pending} busy={busy} error={error}
      onToggle={(on) => void run(async () => setSt(await core.call("microsoft.setPhonePairing", { enabled: on })))}
      onRespond={(pairId, allow) => void run(async () => {
        await core.call("devices.microsoftPairRespond", { pairId, allow });
        if (allow) onPaired?.();
      })} />
  );
}
