import { APS_DEFAULT_CALLBACK_PORT, apsCallbackUrl, type ApsStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";

const STATE: Record<ApsStatus["state"], [string, string]> = {
  "no-client": ["t3-status--ring", "No APS app set"],
  "signed-out": ["t3-status--ring", "Not signed in"],
  "signing-in": ["t3-status--run", "Waiting for the browser…"],
  "signed-in": ["t3-status--ok", "Signed in"],
};

const inTauri = () => "__TAURI_INTERNALS__" in window;

/**
 * Connections → Autodesk: the user's own APS app (Client ID only, no secret), sign-in with
 * OAuth PKCE in the system browser, and sign-out. Nothing calls Autodesk until a button here.
 */
export function AutodeskPanel() {
  const core = useCore();
  const [st, setSt] = useState<ApsStatus>();
  const [clientId, setClientId] = useState("");
  const [port, setPort] = useState(String(APS_DEFAULT_CALLBACK_PORT));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState(false);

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
  useEffect(() => {
    if (st?.state !== "signing-in") return;
    const t = setInterval(() => void load().catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [st?.state, load]);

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

  return (
    <div className="aps-panel">
      <div className="t3-card aps-card">
        <div className="aps-row">
          <label className="t3-field aps-client">
            <span className="t3-label">APS app Client ID</span>
            <input className="t3-input t3-data" value={clientId} placeholder="From aps.autodesk.com → My Apps" spellCheck={false} autoComplete="off" onChange={(e) => setClientId(e.target.value)} />
          </label>
          <label className="t3-field aps-port">
            <span className="t3-label">Callback port</span>
            <input className="t3-input t3-data" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />
          </label>
        </div>
        <div className="aps-callback">
          <span className="t3-label">Callback URL</span>
          <span className="t3-data">{callback}</span>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
        </div>
        <div className="aps-actions">
          {st && <span className={`t3-status ${STATE[st.state][0]}`}>{STATE[st.state][1]}{st.state === "signed-in" && st.savedSignIn ? " (saved, used at your next Autodesk action)" : ""}</span>}
          <span className="grow" />
          {dirty && <button className="t3-btn t3-btn--sm" disabled={busy || clientId.trim().length < 8 || !portOk} onClick={() => void save()}>Save</button>}
          {st?.state === "signing-in" ? (
            <button className="t3-btn t3-btn--sm" onClick={() => void run(() => core.call("aps.cancelSignIn", {}))}>Cancel sign-in</button>
          ) : st?.state === "signed-in" ? (
            <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void run(() => core.call("aps.signOut", {}))}>Sign out</button>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || clientId.trim().length < 8 || !portOk} onClick={() => void signIn()}>Sign in to Autodesk</button>
          )}
        </div>
        {st?.state === "signing-in" && link && (
          <p className="hint t3-muted">Finish the sign-in in your browser. If no browser opened, <a href={link} target="_blank" rel="noopener noreferrer">open the Autodesk sign-in page</a>.</p>
        )}
        {(error ?? st?.lastError) && <p className="hint err" role="alert">{error ?? st?.lastError}</p>}
        {st && (
          <p className="hint t3-faint">
            Scopes: <span className="t3-data">{st.scopes.join(" ")}</span> (read only). {st.persistence === "keychain" ? "The sign-in is kept in Windows Credential Manager." : "This Core keeps the sign-in in memory only; sign in again after a restart."}
          </p>
        )}
      </div>
      <details className="aps-help">
        <summary className="t3-muted">How to set up your APS app</summary>
        <ol className="t3-muted">
          <li>At <span className="t3-data">aps.autodesk.com</span> → My Apps, create an app of type <b>Desktop, Mobile, Single-Page App</b>. It has no client secret: the sign-in uses PKCE.</li>
          <li>Add the callback URL above to the app exactly as shown, and turn on the Data Management and Model Derivative APIs.</li>
          <li>For ACC or BIM 360, an account admin adds the Client ID in Account Admin → Custom Integrations, or the hubs stay empty.</li>
          <li>Paste the Client ID here and press Sign in. Your browser opens Autodesk's own sign-in page; T3Lab never sees your password.</li>
        </ol>
      </details>
    </div>
  );
}
