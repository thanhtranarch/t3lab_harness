import { KEY_PROVIDERS, KEY_PROVIDER_KINDS, type KeyProviderKind, type ProviderAccount } from "@t3lab/protocol";
import { useState } from "react";
import { useT } from "../i18n";
import { ChatGptPlanPanel } from "./ChatGptPlanPanel";
import { KeyProviderDetail } from "./KeyProviders";
import { Info } from "./Sections";
import { Segmented } from "./Segmented";

/**
 * Under the setup's ways: a key or a ChatGPT sign-in, set up where the user is, with the same parts
 * as Connections. Nothing is saved or signed in until the user presses their buttons.
 */
export function AiWayPanel({ way, accounts, onAccount, onReload, onOpenConnections }: {
  way: "key" | "app";
  accounts: ProviderAccount[] | undefined;
  onAccount: (change: ProviderAccount | { removed: string }) => void;
  /** The ChatGPT sign-in changed: the accounts are read again. */
  onReload: () => void;
  /** The same place in Connections; with a key, at the chosen provider's row. */
  onOpenConnections: (kind?: KeyProviderKind) => void;
}) {
  const t = useT();
  const has = (kind: string) => !!accounts?.some((a) => a.id === kind);
  const [kind, setKind] = useState<KeyProviderKind>(() => KEY_PROVIDER_KINDS.find((k) => !has(k)) ?? KEY_PROVIDER_KINDS[0]);
  return (
    <div className="t3-card setup-way-panel" data-way={way}>
      {way === "key" ? (
        <>
          <div className="perm-actions">
            <Segmented label={t("welcome.aiProvider")}>
              {KEY_PROVIDER_KINDS.map((k) => (
                <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKind(k)}>{KEY_PROVIDERS[k].label}</button>
              ))}
            </Segmented>
            <Info text={t("keys.lead")} more={t("keys.noSignIn")} />
          </div>
          {/* A new form for each provider: a key typed for one is never saved for another. */}
          <KeyProviderDetail key={kind} kind={kind} connected={has(kind)} onChange={onAccount} />
          {has(kind) && <p className="t3-status t3-status--ok" role="status">{t("welcome.aiKeySaved", { name: KEY_PROVIDERS[kind].label })}</p>}
        </>
      ) : (
        <ChatGptPlanPanel onChange={onReload} />
      )}
      <div className="welcome-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => onOpenConnections(way === "key" ? kind : undefined)}>{t("fix.openConnections")}</button>
      </div>
    </div>
  );
}
