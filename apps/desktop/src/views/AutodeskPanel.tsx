import { APS_DEFAULT_CALLBACK_PORT, apsCallbackUrl, type ApsStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";

const STATE: Record<ApsStatus["state"], [string, MessageKey]> = {
  "no-client": ["t3-status--ring", "aps.noClient"],
  "signed-out": ["t3-status--ring", "settings.apsNotSignedIn"],
  "signing-in": ["t3-status--run", "aps.waitBrowser"],
  "signed-in": ["t3-status--ok", "aps.signedIn"],
};

const inTauri = () => "__TAURI_INTERNALS__" in window;

/**
 * Connections → Apps & MCP: Autodesk Docs as one row of the design apps list. The row shows the
 * state and the one action (Sign in, Sign out, Cancel); the user's own APS app (Client ID only, no
 * secret, sign-in with OAuth PKCE in the system browser) is set up behind Set up. Nothing calls
 * Autodesk until a button here.
 */
export function AutodeskRow({ id }: { id?: string }) {
  const t = useT();
  const core = useCore();
  const [st, setSt] = useState<ApsStatus>();
  const [clientId, setClientId] = useState("");
  const [port, setPort] = useState(String(APS_DEFAULT_CALLBACK_PORT));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(() => core.call("aps.status", {}).then((s) => {
    setSt(s);
    return s;
  }), [core]);
  useEffect(() => {
    void load().then((s) => {
      setClientId(s.clientId ?? "");
      setPort(String(s.callbackPort));
    }).catch(() => {});
  }, [load]);
  // While the browser is open, look for the result once a second.
  useActiveInterval(() => void load().catch(() => {}), 1000, st?.state === "signing-in");

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      void load().catch(() => {});
    }
  };

  const portNum = Number(port);
  const portOk = Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535;
  const ready = clientId.trim().length >= 8 && portOk;
  const dirty = !!st && (clientId.trim() !== (st.clientId ?? "") || portNum !== st.callbackPort);
  const save = () => run(() => core.call("aps.setClient", { clientId: clientId.trim(), callbackPort: portNum }));
  const signIn = () =>
    run(async () => {
      if (dirty) await core.call("aps.setClient", { clientId: clientId.trim(), callbackPort: portNum });
      // In the desktop app the Core opens the system browser; in a browser tab, a new tab.
      const r = await core.call("aps.signIn", { open: inTauri() });
      setLink(r.authorizeUrl);
      if (!r.opened) window.open(r.authorizeUrl, "_blank", "noopener,noreferrer");
    });
  const callback = apsCallbackUrl(portOk ? portNum : APS_DEFAULT_CALLBACK_PORT);
  const copy = () => void navigator.clipboard?.writeText(callback).then(() => {
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }).catch(() => {});
  const problem = error ?? st?.lastError;

  return (
    <li className="conn-row" id={id} data-app="autodesk">
      <span className="conn-name"><span>Autodesk Docs</span><span className="conn-name-sub t3-data">APS / ACC</span></span>
      <span className="conn-state">
        {st && <span className={`t3-status ${STATE[st.state][0]}`} title={st.state === "signed-in" && st.savedSignIn ? t("aps.savedSignIn") : undefined}>{t(STATE[st.state][1])}</span>}
      </span>
      <span className="conn-actions">
        {st?.state === "signing-in" ? (
          <button className="t3-btn t3-btn--sm" onClick={() => void run(() => core.call("aps.cancelSignIn", {}))}>{t("aps.cancelSignIn")}</button>
        ) : st?.state === "signed-in" ? (
          <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void run(() => core.call("aps.signOut", {}))}>{t("aps.signOut")}</button>
        ) : ready ? (
          <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !st} onClick={() => void signIn()}>{t("ext.signIn")}</button>
        ) : (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{t("hosts.setUp")}</button>
        )}
      </span>
      <div className="conn-sub" role="status">
        {problem && <span className="conn-line conn-line--err" title={problem}>{problem}</span>}
        {!problem && st?.state === "signing-in" && link && (
          <span className="conn-line">{t.rich("aps.finish", { link: <a href={link} target="_blank" rel="noopener noreferrer">{t("aps.openSignIn")}</a> })}</span>
        )}
        <details className="row-details" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>{t("summary.details")}</summary>
          <div className="conn-details aps-panel">
            <p className="t3-muted hint">{t("conn.apsLead")}</p>
            <div className="aps-row">
              <label className="t3-field aps-client">
                <span className="t3-label">{t("aps.clientId")}</span>
                <input className="t3-input t3-data" value={clientId} placeholder={t("aps.clientPh")} spellCheck={false} autoComplete="off" onChange={(e) => setClientId(e.target.value)} />
              </label>
              <label className="t3-field aps-port">
                <span className="t3-label">{t("aps.port")}</span>
                <input className="t3-input t3-data" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />
              </label>
            </div>
            <div className="aps-callback">
              <span className="t3-label">{t("aps.cbUrl")}</span>
              <span className="t3-data">{callback}</span>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={copy}>{copied ? t("common.copied") : t("common.copy")}</button>
              {dirty && <button className="t3-btn t3-btn--sm" disabled={busy || !ready} onClick={() => void save()}>{t("common.save")}</button>}
            </div>
            {st && (
              <p className="hint t3-faint">
                {t.rich("aps.scopes", { scopes: <span className="t3-data">{st.scopes.join(" ")}</span> })} {st.persistence === "keychain" ? t("aps.keychain") : t("aps.memoryOnly")}
              </p>
            )}
            <span className="t3-label">{t("aps.howTo")}</span>
            <ol className="t3-muted aps-steps">
              <li>{t.rich("aps.step1", { site: <span className="t3-data">aps.autodesk.com</span>, type: <b>Desktop, Mobile, Single-Page App</b> })}</li>
              <li>{t("aps.step2")}</li>
              <li>{t("aps.step3")}</li>
              <li>{t("aps.step4")}</li>
            </ol>
          </div>
        </details>
      </div>
    </li>
  );
}
