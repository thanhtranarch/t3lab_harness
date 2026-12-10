import type { ChatgptPlanStatus, ItPolicyState } from "@t3lab/protocol";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useActiveInterval } from "../core/viewActive";
import { usePolicy } from "../core/policy";
import { useCore } from "../core/useCore";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { PolicyNote } from "./PolicyNote";

const STATE: Record<ChatgptPlanStatus["state"], [string, MessageKey]> = {
  off: ["t3-status--ring", "cgpt.off"],
  "signed-out": ["t3-status--ring", "cgpt.signedOut"],
  "signing-in": ["t3-status--run", "cgpt.waitBrowser"],
  "signed-in": ["t3-status--ok", "cgpt.signedIn"],
};

const inTauri = () => "__TAURI_INTERNALS__" in window;

export interface ChatGptPlanCardProps {
  st: ChatgptPlanStatus;
  policy?: ItPolicyState | undefined;
  busy?: boolean;
  error?: string | undefined;
  /** The notice (4.3 B rule 5) is open. */
  notice?: boolean;
  /** OpenAI's sign-in address while the browser is open. */
  link?: string | undefined;
  onSignIn?: () => void;
  onAccept?: () => void;
  onCloseNotice?: () => void;
  onCancel?: () => void;
  onSignOut?: () => void;
}

/**
 * What Connections shows for "Sign in with ChatGPT". With no client id in this build the entry is
 * disabled with a short note: the button cannot be pressed and nothing calls OpenAI.
 */
export function ChatGptPlanCard({ st, policy, busy, error, notice, link, onSignIn, onAccept, onCloseNotice, onCancel, onSignOut }: ChatGptPlanCardProps) {
  const t = useT();
  const off = st.availability !== "ok";
  return (
    <div className="aps-panel cgpt-panel">
      <div className="t3-card aps-card" aria-disabled={off || undefined}>
        <p className="t3-muted">{t("cgpt.lead")}</p>
        {st.availability === "no-client" && <p className="hint t3-faint" role="note">{t("cgpt.noClient")}</p>}
        {st.availability === "killed" && <p className="hint t3-faint" role="note">{t("cgpt.killed")}</p>}
        <PolicyNote state={policy} show={st.availability === "policy"}>{t("cgpt.policyOff")}</PolicyNote>
        <div className="aps-actions">
          <span className={`t3-status ${STATE[st.state][0]}`}>
            {st.state === "signed-in" && st.email ? t("cgpt.signedInAs", { email: st.email }) : t(STATE[st.state][1])}
          </span>
          <span className="grow" />
          {st.state === "signing-in" ? (
            <button className="t3-btn t3-btn--sm" onClick={onCancel}>{t("cgpt.cancel")}</button>
          ) : st.state === "signed-in" ? (
            <button className="t3-btn t3-btn--sm" disabled={busy} onClick={onSignOut}>{t("cgpt.signOut")}</button>
          ) : (
            <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || off} title={off ? t("cgpt.offTitle") : undefined} onClick={onSignIn}>{t("cgpt.signIn")}</button>
          )}
        </div>
        {notice && !off && (
          <div className="agent-notice agent-notice--row" role="dialog" aria-label={t("cgpt.noticeTitle")}>
            <span className="t3-label">{t("cgpt.noticeTitle")}</span>
            <p className="agent-notice-text">{t("cgpt.notice")}</p>
            <p className="t3-muted hint">{t("cgpt.noticeRules")}</p>
            <div className="perm-actions">
              <button className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={onAccept}>{t("cgpt.accept")}</button>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCloseNotice}>{t("common.cancel")}</button>
            </div>
          </div>
        )}
        {st.state === "signing-in" && link && (
          <p className="hint t3-muted">{t.rich("cgpt.finish", { link: <a href={link} target="_blank" rel="noopener noreferrer">{t("cgpt.openSignIn")}</a> })}</p>
        )}
        {st.state === "signed-in" && (
          <p className="hint t3-muted">
            {t("cgpt.using")} <a href={st.usageUrl} target="_blank" rel="noopener noreferrer">{t("cgpt.manageUsage")}</a>
          </p>
        )}
        {st.usageLimited && <p className="hint err" role="alert">{t("cgpt.usageLimited")}</p>}
        {(error ?? st.lastError) && <p className="hint err" role="alert">{error ?? st.lastError}</p>}
        {!off && <p className="hint t3-faint">{t("cgpt.rules")} {st.persistence === "keychain" ? t("cgpt.keychain") : t("cgpt.memoryOnly")}</p>}
      </div>
    </div>
  );
}

/**
 * Connections → Providers → "Sign in with ChatGPT" (T50): a person's ChatGPT plan as a model,
 * through OpenAI's own sign-in page. Switched off until this build has an OpenAI client id. The
 * notice opens before the first sign-in; its button is the acceptance.
 */
/** `heading` shows above the card only when there is a card: no empty heading while the Core has nothing to offer. */
export function ChatGptPlanPanel({ onChange, heading }: { onChange?: () => void; heading?: ReactNode }) {
  const core = useCore();
  const policy = usePolicy();
  const [st, setSt] = useState<ChatgptPlanStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState(false);
  const [link, setLink] = useState<string>();

  // The provider list changes when the sign-in state does: tell the parent once per change.
  const last = useRef<ChatgptPlanStatus["state"]>(undefined);
  const load = useCallback(() => core.call("chatgpt.status", {}).then((s) => {
    if (last.current && last.current !== s.state) onChange?.();
    last.current = s.state;
    setSt(s);
    return s;
  }), [core, onChange]);
  useEffect(() => void load().catch(() => {}), [load, policy]);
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
  const signIn = (acceptNotice: boolean) =>
    run(async () => {
      setNotice(false);
      // In the desktop app the Core opens the system browser; in a browser tab, a new tab.
      const r = await core.call("chatgpt.signIn", { open: inTauri(), acceptNotice, newAccount: false });
      setLink(r.authorizeUrl);
      if (!r.opened) window.open(r.authorizeUrl, "_blank", "noopener,noreferrer");
    });

  if (!st) return null;
  return (
    <>
    {heading}
    <ChatGptPlanCard st={st} policy={policy} busy={busy} error={error} notice={notice} link={link}
      onSignIn={() => (st.noticeAccepted ? void signIn(false) : setNotice(true))}
      onAccept={() => void signIn(true)}
      onCloseNotice={() => setNotice(false)}
      onCancel={() => void run(() => core.call("chatgpt.cancelSignIn", {}))}
      onSignOut={() => void run(() => core.call("chatgpt.signOut", {}))} />
    </>
  );
}
