import { KEY_PROVIDER_KINDS, KEY_PROVIDERS, type KeyProviderKind, type ProviderAccount } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";
import { keychain, serverKeyHint, inShell } from "../core/secrets";
import { useT } from "../i18n";

/**
 * Claude, OpenAI and Gemini by API key. The key goes to the Core at once (the account appears in
 * the providers table without a restart); in the desktop app it is also saved in the OS keychain,
 * so it is there after a restart. The UI can never read a key back.
 *
 * Subscription sign-in is not offered here on purpose: Claude and ChatGPT plans are used through
 * their own CLIs (Agents below); Google's terms forbid its consumer sign-in (Gemini CLI,
 * Antigravity) in other software, so Gemini is the API with a key.
 */
export function KeyProviders({ accounts, onChange }: { accounts: ProviderAccount[]; onChange: (a: ProviderAccount | { removed: string }) => void }) {
  const t = useT();
  const core = useCore();
  const [editing, setEditing] = useState<KeyProviderKind>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const vault = keychain();

  const open = (kind: KeyProviderKind | undefined) => {
    setEditing(kind);
    setKey("");
    setError(undefined);
  };
  const save = async (kind: KeyProviderKind) => {
    setBusy(true);
    setError(undefined);
    try {
      const account = await core.call("provider.setKey", { kind, apiKey: key.trim() });
      if (vault) await vault.set(KEY_PROVIDERS[kind].env, key.trim());
      onChange(account);
      open(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (kind: KeyProviderKind) => {
    setBusy(true);
    setError(undefined);
    try {
      await core.call("provider.removeKey", { kind });
      if (vault) await vault.remove(KEY_PROVIDERS[kind].env).catch(() => {});
      onChange({ removed: kind });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="key-providers" aria-labelledby="key-providers-title">
      <h3 id="key-providers-title" className="t3-label">{t("keys.title")}</h3>
      <p className="t3-muted hint">{t("keys.lead")}</p>
      <ul className="key-list">
        {KEY_PROVIDER_KINDS.map((kind) => {
          const p = KEY_PROVIDERS[kind];
          const connected = accounts.some((a) => a.id === kind);
          return (
            <li key={kind} className="key-row">
              <div className="key-head">
                <span className={`t3-status ${connected ? "t3-status--ok" : "t3-status--ring"}`} aria-hidden="true" />
                <b>{p.label}</b>
                <span className="t3-faint">{connected ? t("keys.connected") : t("keys.notSet")}</span>
                <span className="grow" />
                <a className="t3-faint key-link" href={p.keyUrl} target="_blank" rel="noreferrer">{t("keys.getKey")}</a>
                {editing !== kind && <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => open(kind)}>{connected ? t("keys.replace") : t("keys.add")}</button>}
                {connected && editing !== kind && <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => void remove(kind)}>{t("keys.remove")}</button>}
              </div>
              {editing === kind && (
                <form className="key-form" onSubmit={(e) => (e.preventDefault(), void save(kind))}>
                  <input className="t3-input t3-data" type="password" autoComplete="off" spellCheck={false} aria-label={t("keys.keyFor", { name: p.label })}
                    placeholder={t("keys.keyFor", { name: p.label })} value={key} onChange={(e) => setKey(e.target.value)} autoFocus />
                  <button className="t3-btn t3-btn--sm t3-btn--primary" type="submit" disabled={busy || key.trim().length < 8}>{t("keys.save")}</button>
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" type="button" onClick={() => open(undefined)}>{t("common.cancel")}</button>
                  <span className="t3-faint hint key-where">{serverKeyHint(inShell())}</span>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="hint err" role="alert">{error}</p>}
      <p className="t3-faint hint">{t("keys.noSignIn")}</p>
    </section>
  );
}
