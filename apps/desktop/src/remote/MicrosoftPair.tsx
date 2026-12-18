import type { MicrosoftPairStart } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { formatTime, useT } from "../i18n";
import { CopyButton } from "../views/CopyButton";
import { pollMicrosoftPair, saveDevice, startMicrosoftPair, type SavedDevice } from "./deviceAuth";

/** How often the phone asks the PC whether the Microsoft pairing is done. */
export const MS_PAIR_POLL_MS = 3000;

export interface MicrosoftPairCodeProps {
  start: MicrosoftPairStart;
  stage: "sign-in" | "confirm";
  error?: string | undefined;
  onBack?: () => void;
  onRetry?: () => void;
}

/**
 * The phone's Microsoft pairing screen (BA45): the code to type on Microsoft's page, the link to that
 * page, what happens next, and the honest notes (Microsoft only proves who signed in; the phone still
 * reaches the PC over the LAN or Tailscale; a company that blocks this sign-in needs the pairing code).
 */
export function MicrosoftPairCode({ start, stage, error, onBack, onRetry }: MicrosoftPairCodeProps) {
  const t = useT();
  const link = (
    <a href={start.verificationUri} target="_blank" rel="noopener noreferrer" className="t3-data">
      {start.verificationUri.replace(/^https:\/\//, "")}
    </a>
  );
  return (
    <div className="remote-pair-form ms-phone-pair">
      <h2 className="t3-label">{t("ms.phoneCodeTitle")}</h2>
      {error ? (
        <>
          <p className="hint err" role="alert">{error}</p>
          <p className="t3-muted hint">{t("ms.phoneBlocked")}</p>
          <button type="button" className="t3-btn t3-btn--primary" onClick={onRetry}>{t("ms.phoneRetry")}</button>
        </>
      ) : (
        <>
          <p>{t.rich("ms.phoneStep1", { link })}</p>
          <p className="device-code t3-data remote-code" aria-live="polite">{start.userCode}</p>
          <CopyButton text={start.userCode} />
          <p className="t3-muted hint">{t("ms.phoneStep2")}</p>
          <p className="t3-muted hint">{t("ms.phoneStep3")}</p>
          <p className="t3-status t3-status--run" role="status">{stage === "confirm" ? t("ms.phoneWaitPc") : t("ms.phoneWaitSignIn")}</p>
          <p className="t3-faint hint">{t("ms.phoneExpires", { time: formatTime(start.expiresAt) })}</p>
        </>
      )}
      <p className="t3-faint hint">{t("ms.phoneNote")}</p>
      {!error && <p className="t3-faint hint">{t("ms.phoneBlocked")}</p>}
      <button type="button" className="t3-btn t3-btn--ghost" onClick={onBack}>{t("ms.phoneBack")}</button>
    </div>
  );
}

/** Starts the pairing, asks the PC every few seconds, and keeps the device token once it comes. */
export function MicrosoftPair({ name, onPaired, onBack }: { name: string; onPaired: (d: SavedDevice) => void; onBack: () => void }) {
  const t = useT();
  const [start, setStart] = useState<MicrosoftPairStart>();
  const [stage, setStage] = useState<"sign-in" | "confirm">("sign-in");
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const paired = useRef(onPaired);
  paired.current = onPaired;

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setStart(undefined);
    setError(undefined);
    setStage("sign-in");
    const fail = (e: unknown) => live && setError(e instanceof Error ? e.message : String(e));
    const poll = (pairId: string) => {
      timer = setTimeout(() => {
        pollMicrosoftPair(location.origin, pairId).then((r) => {
          if (!live) return;
          if (r.status === "pending") {
            setStage(r.stage);
            poll(pairId);
          } else if (r.status === "refused") {
            setError(r.error);
          } else {
            const d = { token: r.token, id: r.device.id, name: r.device.name };
            saveDevice(d);
            paired.current(d);
          }
        }, fail);
      }, MS_PAIR_POLL_MS);
    };
    startMicrosoftPair(location.origin, name).then((s) => {
      if (!live) return;
      setStart(s);
      poll(s.pairId);
    }, fail);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [name, attempt]);

  if (!start && !error) return <p className="t3-muted" role="status">{t("common.loading")}</p>;
  if (!start) {
    return (
      <div className="remote-pair-form ms-phone-pair">
        <p className="hint err" role="alert">{error}</p>
        <p className="t3-muted hint">{t("ms.phoneBlocked")}</p>
        <button type="button" className="t3-btn t3-btn--ghost" onClick={onBack}>{t("ms.phoneBack")}</button>
      </div>
    );
  }
  return <MicrosoftPairCode start={start} stage={stage} error={error} onBack={onBack} onRetry={() => setAttempt((a) => a + 1)} />;
}
