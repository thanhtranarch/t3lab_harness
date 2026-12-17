/**
 * "Add remote agent (A2A)" (docs/architecture.md 5.2): an address, Test (reads the Agent Card
 * only), the card in plain words, how the key is sent, and Add. The agent is saved turned off;
 * it is turned on in the list after its notice. Nothing else is sent before that.
 */
import { isLocalWhere, type A2aAuth, type A2aCardTest, type AgentDescriptor } from "@t3lab/protocol";
import { useState } from "react";
import { authToSave, canAdd, initialAuth, nameAfterTest, SCHEME_KEY } from "../core/remoteAgents";
import { keychain, keysKept } from "../core/secrets";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { whereLabel } from "../i18n/labels";
import { Dot } from "./Dots";

/**
 * onSaved gets the new agent, and a warning when it was added but its key could not be kept in
 * the keychain: the form closes, so the list shows that warning.
 */
export function RemoteAgentForm({ onSaved, onClose }: { onSaved: (a: AgentDescriptor, warning?: string) => void; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const [url, setUrl] = useState("");
  const [test, setTest] = useState<A2aCardTest | "checking">();
  const [name, setName] = useState("");
  /** The user typed the name; otherwise it follows the card of the last Test. */
  const [nameTyped, setNameTyped] = useState(false);
  const [kind, setKind] = useState<A2aAuth["kind"]>("none");
  const [header, setHeader] = useState("");
  const [key, setKey] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const result = test === "checking" ? undefined : test;

  const runTest = async () => {
    setError(undefined);
    setTest("checking");
    const r = await core.call("agents.testA2a", { url }).catch((e: Error): A2aCardTest => ({ ok: false, error: e.message, warnings: [] }));
    setTest(r);
    const a = initialAuth(r);
    setKind(a.kind);
    setHeader(a.header);
    setName((n) => nameAfterTest(n, nameTyped, r));
  };

  const add = async () => {
    const auth = authToSave(kind, header, key);
    if (!auth.ok) return setError(t(auth.reason));
    setBusy(true);
    setError(undefined);
    try {
      const d = await core.call("agents.saveA2a", { url, ...(name.trim() ? { name: name.trim() } : {}), auth: auth.auth, ...(auth.apiKey ? { apiKey: auth.apiKey } : {}) });
      // In the desktop app the key also goes to the OS keychain, so it is there after a restart.
      const kc = keychain();
      let warning: string | undefined;
      if (kc && auth.apiKey && d.remote) {
        try {
          await kc.set(d.remote.keyRef, auth.apiKey);
        } catch (e) {
          // The agent is added either way; the list shows this once the form closes.
          warning = t("remote.keychainFail", { error: e instanceof Error ? e.message : String(e) });
        }
      }
      onSaved(d, warning);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="proc-form t3-card" role="dialog" aria-label={t("remote.title")}>
      <h3 className="t3-title">{t("remote.title")}</h3>
      <p className="t3-muted hint">{t("remote.lead")}</p>
      <label className="t3-field">
        <span className="t3-label">{t("remote.address")}</span>
        <input className="t3-input t3-data" value={url} onChange={(e) => { setUrl(e.target.value); setTest(undefined); if (!nameTyped) setName(""); }} placeholder={t("remote.addressPh")} spellCheck={false} />
      </label>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm" disabled={!url.trim() || test === "checking"} onClick={() => void runTest()}>{test === "checking" ? t("remote.testing") : t("remote.test")}</button>
      </div>
      {result && !result.ok && <p className="hint err" role="alert">{result.error}</p>}
      {result?.card && (
        <div className="remote-card">
          <span className="t3-label">{t("remote.card")}</span>
          <p>
            <b>{result.card.name}</b> <span className="t3-faint">{t("remote.version", { v: result.card.version })}</span>
            {result.card.provider && <span className="t3-faint"><Dot />{t("remote.by", { org: result.card.provider })}</span>}
          </p>
          {result.card.description && <p className="t3-muted">{result.card.description}</p>}
          {result.where && result.host && (
            <p>
              <span className="t3-tag">{isLocalWhere(result.where) ? t("common.local") : t("common.cloud")}</span>{" "}
              {t("remote.runsAt", { host: result.host, where: whereLabel(result.where) })}
            </p>
          )}
          <p className="t3-muted">{result.card.streaming ? t("remote.streaming") : t("remote.noStreaming")}</p>
          <span className="t3-label">{t("remote.skills")}</span>
          {result.card.skills.length ? (
            <ul className="remote-skills">
              {result.card.skills.map((s) => (
                <li key={s.id}><b>{s.name}</b> <span className="t3-muted">{s.description}</span> {s.tags.map((tag) => <span key={tag} className="t3-tag">{tag}</span>)}</li>
              ))}
            </ul>
          ) : <p className="t3-faint">{t("remote.noSkills")}</p>}
          {result.card.authSchemes.length > 0 && (
            <p className="t3-muted">
              {t("remote.schemes")}{" "}
              {result.card.authSchemes.map((s) => `${s.name}: ${t(SCHEME_KEY[s.kind as keyof typeof SCHEME_KEY] ?? "remote.schemeOther")}${s.header ? ` (${s.header})` : ""}${s.usable ? "" : ` – ${t("remote.notSupported")}`}`).join("; ")}
            </p>
          )}
          {result.warnings.map((w) => <p key={w} className="hint agent-warning"><span className="t3-tag tag-write">{t("agents.warning")}</span> {w}</p>)}
        </div>
      )}
      {canAdd(result) && (
        <>
          <div className="proc-grid">
            <label className="t3-field"><span className="t3-label">{t("remote.name")}</span><input className="t3-input" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setNameTyped(e.target.value.trim() !== ""); }} /></label>
            <label className="t3-field">
              <span className="t3-label">{t("remote.auth")}</span>
              <select className="t3-select" value={kind} onChange={(e) => setKind(e.target.value as A2aAuth["kind"])}>
                <option value="none">{t("remote.authNone")}</option>
                <option value="bearer">{t("remote.authBearer")}</option>
                <option value="apiKey">{t("remote.authApiKey")}</option>
              </select>
            </label>
            {kind === "apiKey" && <label className="t3-field"><span className="t3-label">{t("remote.header")}</span><input className="t3-input t3-data" value={header} onChange={(e) => setHeader(e.target.value)} placeholder="X-API-Key" spellCheck={false} /></label>}
            {kind !== "none" && (
              <label className="t3-field">
                <span className="t3-label">{t("remote.key")}</span>
                <input className="t3-input t3-data" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t("remote.keyPh")} />
              </label>
            )}
          </div>
          {kind !== "none" && <p className="t3-faint hint">{keysKept() ? t("remote.keyShell") : t("remote.keyBrowser")}</p>}
          <p className="t3-faint hint">{t("remote.savedOff")}</p>
        </>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={!canAdd(result) || busy} onClick={() => void add()}>{t("remote.addBtn")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}
