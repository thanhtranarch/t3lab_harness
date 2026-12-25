import { useState } from "react";
import type { WebPairing } from "@t3lab/protocol";
import { useT, type MessageKey } from "../i18n";
import { askPairCode, sendPairCode, type CodePairError } from "./pairing";

/**
 * Connect with a code (webShell/codePair.ts in the Core): for a web app installed from a browser
 * that is not the default one, where the Shell's pairing tab never arrives. The Core shows a
 * 6-digit code on this PC in the Shell's own dialog; the user types it here.
 */
const ERROR_KEY: Record<CodePairError, MessageKey> = {
  "no-shell": "webshell.codeErrNoShell",
  wrong: "webshell.codeErrWrong",
  expired: "webshell.codeErrExpired",
  offline: "webshell.codeErrOffline",
};

export function CodePair({ port, onPaired }: { port: number; onPaired?: (p: WebPairing) => void }) {
  const t = useT();
  const [asked, setAsked] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CodePairError>();

  const ask = async () => {
    setBusy(true);
    setError(undefined);
    const r = await askPairCode(port);
    setBusy(false);
    if (r.ok) setAsked(true);
    else setError(r.error);
  };

  const send = async (typed: string) => {
    setBusy(true);
    setError(undefined);
    const r = await sendPairCode(port, typed);
    setBusy(false);
    if (r.ok) onPaired?.(r.pairing);
    else {
      setError(r.error);
      // A code that ran out or was tried too often is gone: ask for a new one.
      if (r.error === "expired") {
        setAsked(false);
        setCode("");
      }
    }
  };

  const digits = code.replace(/\D/g, "");
  return (
    <div className="webshell-code">
      {!asked ? (
        <>
          <p className="t3-muted">{t("webshell.codeLead")}</p>
          <button type="button" className="t3-btn" disabled={busy} onClick={() => void ask()}>{t("webshell.codeAsk")}</button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (digits.length === 6 && !busy) void send(code);
          }}
        >
          <label className="t3-muted" htmlFor="webshell-code-input">{t("webshell.codeType")}</label>
          <div className="webshell-code-row">
            <input
              id="webshell-code-input"
              className="t3-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              placeholder="123 456"
              value={code}
              onChange={(e) => {
                const next = e.target.value;
                setCode(next);
                // The sixth digit sends the code by itself.
                if (!busy && digits.length !== 6 && next.replace(/\D/g, "").length === 6) void send(next);
              }}
              autoFocus
            />
            <button type="submit" className="t3-btn t3-btn--primary" disabled={busy || digits.length !== 6}>{t("webshell.codeConnect")}</button>
          </div>
          <button type="button" className="t3-btn t3-btn--ghost webshell-quiet" disabled={busy} onClick={() => void ask()}>{t("webshell.codeAgain")}</button>
        </form>
      )}
      {error && <p className="hint err" role="alert">{t(ERROR_KEY[error])}</p>}
    </div>
  );
}
