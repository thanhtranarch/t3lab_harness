import { ACCOUNT_LABEL_MAX, type ProviderAccount } from "@t3lab/protocol";
import { useState } from "react";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { Info } from "./Sections";

/** Gives an account a display name; an empty name goes back to the default (`provider.rename`). */
export const renameAccount = (core: Pick<CoreClient, "call">, accountId: string, label: string) => core.call("provider.rename", { accountId, label: label.trim() });

/** The "Display name" row of an account's detail: one text field, Save and Reset. */
export function DisplayName({ account, onRenamed }: { account: ProviderAccount; onRenamed: (a: ProviderAccount) => void }) {
  const t = useT();
  const core = useCore();
  const [text, setText] = useState(account.label);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const apply = (label: string) => {
    setBusy(true);
    setError(undefined);
    renameAccount(core, account.id, label).then(
      (a) => (setText(a.label), setBusy(false), onRenamed(a)),
      (e: Error) => (setError(e.message), setBusy(false)),
    );
  };
  return (
    <div className="prov-row">
      <dt className="t3-label">{t("prov.dispName")}</dt>
      <dd>
        <form className="dn-form" onSubmit={(e) => { e.preventDefault(); if (!busy && text.trim() && text.trim() !== account.label) apply(text); }}>
          <input className="t3-input" value={text} maxLength={ACCOUNT_LABEL_MAX} aria-label={t("prov.dispName")} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="t3-btn t3-btn--sm" disabled={busy || text.trim() === account.label || !text.trim()}>{t("common.save")}</button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => apply("")}>{t("prov.dispReset")}</button>
        </form>
        <Info text={t("prov.dispHint")} />
        {error && <p className="hint err" role="alert">{error}</p>}
      </dd>
    </div>
  );
}
