import { KEY_PROVIDERS, type KeyProviderKind, type ProviderAccount } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";
import { keychain, serverKeyHint, keysKept } from "../core/secrets";
import { Info } from "./Sections";
import { ConfirmRemove } from "./ConfirmRemove";
import { useT } from "../i18n";

/**
 * The key of one API-key provider (Claude, OpenAI or Gemini), in the detail pane of Connections →
 * Providers. The key goes to the Core at once (the account appears in the list without a restart);
 * in the desktop app it is also saved in the OS keychain, so it is there after a restart. The UI can
 * never read a key back.
 *
 * Subscription sign-in is not offered here on purpose: Claude and ChatGPT plans are used through
 * their own CLIs (Agents); Google's terms forbid its consumer sign-in (Gemini CLI, Antigravity) in
 * other software, so Gemini is the API with a key.
 */
export function KeyProviderDetail({ kind, connected, onChange }: { kind: KeyProviderKind; connected: boolean; onChange: (a: ProviderAccount | { removed: string }) => void }) {
  const t = useT();
  const core = useCore();
  // With no key the field is open: the row is also the place to add it.
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const vault = keychain();
  const p = KEY_PROVIDERS[kind];
  const open = !connected || editing;

  const close = () => {
    setEditing(false);
    setKey("");
    setError(undefined);
  };
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const account = await core.call("provider.setKey", { kind, apiKey: key.trim() });
      if (vault) await vault.set(p.env, key.trim());
      onChange(account);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await core.call("provider.removeKey", { kind });
      if (vault) await vault.remove(p.env).catch(() => {});
      onChange({ removed: kind });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="key-detail">
      <Info text={t("keys.lead")} more={t("keys.noSignIn")} />
      {open ? (
        <form className="key-form" onSubmit={(e) => (e.preventDefault(), void save())}>
          {/* The form is only on screen because the user opened it, so the paste goes straight in. */}
          <input className="t3-input t3-data" type="password" autoComplete="off" spellCheck={false} autoFocus aria-label={t("keys.keyFor", { name: p.label })}
            placeholder={t("keys.keyFor", { name: p.label })} value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="t3-btn t3-btn--sm t3-btn--primary" type="submit" disabled={busy || key.trim().length < 8}>{t("keys.save")}</button>
          {connected && <button className="t3-btn t3-btn--sm t3-btn--ghost" type="button" onClick={close}>{t("common.cancel")}</button>}
          <i className="codicon codicon-info t3-faint key-where" title={serverKeyHint(keysKept())} aria-label={serverKeyHint(keysKept())} />
          <a className="t3-faint key-link" href={p.keyUrl} target="_blank" rel="noreferrer">{t("keys.getKey")}</a>
        </form>
      ) : (
        <div className="row-actions">
          <button className="t3-btn t3-btn--sm" disabled={busy} onClick={() => setEditing(true)}>{t("keys.replace")}</button>
          <ConfirmRemove key={kind} name={p.label} disabled={busy} onRemove={() => void remove()} />
        </div>
      )}
      {!open && <a className="t3-faint key-link" href={p.keyUrl} target="_blank" rel="noreferrer">{t("keys.getKey")}</a>}
      {error && <p className="hint err" role="alert">{error}</p>}
    </div>
  );
}
