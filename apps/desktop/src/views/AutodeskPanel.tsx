import { APS_DEFAULT_CALLBACK_PORT, apsCallbackUrl, type ApsStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { usePolicy } from "../core/policy";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { PolicyNote } from "./PolicyNote";
import { SetupDialog } from "./SetupDialog";
import { AccessChip } from "./AccessChip";

const STATE: Record<ApsStatus["state"], [string, MessageKey]> = {
  "no-client": ["t3-status--ring", "aps.noClient"],
  "signed-out": ["t3-status--ring", "settings.apsNotSignedIn"],
  "signing-in": ["t3-status--run", "aps.waitBrowser"],
  "signed-in": ["t3-status--ok", "aps.signedIn"],
};

const inTauri = () => "__TAURI_INTERNALS__" in window;

/**
 * Connections → Apps & MCP: Autodesk Docs as one row of the design apps list. The row shows the
 * state and the one action (Sign in, Sign out, Cancel). The user's own APS app (Client ID only, no
 * secret, sign-in with OAuth PKCE in the system browser) is asked for in a popup when Sign in finds
 * none, or behind Edit. Nothing calls Autodesk until a button here.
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

  const load = useCallback(() => core.call("aps.status", {}).then(setSt), [core]);
  // Again when the IT policy changes: it may set (or no longer set) the Client ID.
  const policy = usePolicy();
  useEffect(() => void load().catch(() => {}), [load, policy]);
  // The fields start from what is in use, and follow it when it changes.
  const inUse = { clientId: st?.clientId ?? "", port: st?.callbackPort ?? APS_DEFAULT_CALLBACK_PORT };
  useEffect(() => setClientId(inUse.clientId), [inUse.clientId]);
  useEffect(() => setPort(String(inUse.port)), [inUse.port]);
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
  // Set by the IT policy: shown, not asked for. The callback port stays the user's.
  const appSet = !!st?.managed;
  const nextClient = appSet ? inUse.clientId : clientId.trim();
  const ready = nextClient.length >= 8 && portOk;
  const dirty = !!st && (nextClient !== inUse.clientId || portNum !== st.callbackPort);
  const signIn = () =>
    run(async () => {
      if (dirty) await core.call("aps.setClient", { clientId: nextClient, callbackPort: portNum });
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

  // One button. Sign in needs the user's own APS app: without its Client ID, the popup asks for it.
  const startSignIn = () => (st?.clientId && ready ? void signIn() : setOpen(true));
  const saveAndSignIn = async () => {
    setOpen(false);
    await signIn();
  };

  return (
    <li className="conn-row" id={id} data-app="autodesk">
      <span className="conn-name"><span>Autodesk Docs</span><span className="conn-name-sub t3-data">APS / ACC</span></span>
      <span className="conn-state">
        {st && <span className={`t3-status ${STATE[st.state][0]}`} title={st.state === "signed-in" && st.savedSignIn ? t("aps.savedSignIn") : undefined}>{t(STATE[st.state][1])}</span>}
        <AccessChip />
      </span>
      <span className="conn-actions">
        {st?.state === "signing-in" ? (
          <button className="t3-btn t3-btn--sm" onClick={() => void run(() => core.call("aps.cancelSignIn", {}))}>{t("aps.cancelSignIn")}</button>
        ) : st?.state === "signed-in" ? (
          <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => void run(() => core.call("aps.signOut", {}))}>{t("aps.signOut")}</button>
        ) : (
          <>
            {st?.clientId && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => setOpen(true)}>{t("common.edit")}</button>}
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !st} onClick={startSignIn}>{t("ext.signIn")}</button>
          </>
        )}
      </span>
      <div className="conn-sub" role="status">
        {problem && <span className="conn-line conn-line--err" title={problem}>{problem}</span>}
        {!problem && st?.signInAgain && st.state !== "signing-in" && <span className="conn-line">{t("aps.signInAgain")}</span>}
        {!problem && appSet && !st?.signInAgain && st?.state !== "signing-in" && st?.state !== "signed-in" && <span className="conn-line">{t("policy.apsApp")}</span>}
        {!problem && st?.state === "signing-in" && link && (
          <span className="conn-line">{t.rich("aps.finish", { link: <a href={link} target="_blank" rel="noopener noreferrer">{t("aps.openSignIn")}</a> })}</span>
        )}
      </div>
      {open && (
        <SetupDialog title={t("aps.connectTitle")} onClose={() => setOpen(false)}
          foot={<>
            <span className="grow" />
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</button>
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || !ready} onClick={() => void saveAndSignIn()}>{t("aps.saveSignIn")}</button>
          </>}>
          <PolicyNote state={policy} show={appSet}>{t("policy.apsApp")}</PolicyNote>
          <div className="aps-row">
            {appSet ? <div className="t3-field aps-client">
              <span className="t3-label">{t("aps.clientId")}</span>
              <span className="t3-data">{inUse.clientId}</span>
            </div> : <label className="t3-field aps-client">
              <span className="t3-label">{t("aps.clientId")}</span>
              <input className="t3-input t3-data" value={clientId} placeholder={t("aps.clientPh")} spellCheck={false} autoComplete="off" autoFocus onChange={(e) => setClientId(e.target.value)} />
            </label>}
            <label className="t3-field aps-port">
              <span className="t3-label">{t("aps.port")}</span>
              <input className="t3-input t3-data" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />
            </label>
          </div>
          <div className="aps-callback">
            <span className="t3-label">{t("aps.cbUrl")}</span>
            <span className="t3-data">{callback}</span>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={copy}>{copied ? t("common.copied") : t("common.copy")}</button>
          </div>
          {!appSet && <ol className="t3-muted aps-steps">
            <li>{t.rich("aps.step1", { site: <span className="t3-data">aps.autodesk.com</span>, type: <b>Desktop, Mobile, Single-Page App</b> })}</li>
            <li>{t("aps.step2")}</li>
            <li>{t("aps.step3")}</li>
          </ol>}
        </SetupDialog>
      )}
    </li>
  );
}
