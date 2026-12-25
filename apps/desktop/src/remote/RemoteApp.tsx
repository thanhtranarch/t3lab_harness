import type { BusEvent, ConsentRequestedPayload, ConsentResolvedPayload, DeviceScope, MemoryProposedPayload, PermissionRequestedPayload, PermissionResolvedPayload, QuestionAnsweredPayload, QuestionAskedPayload } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CoreClient, type ConnectionState } from "../core/client";
import { badgeText } from "../core/inbox";
import { CoreContext, OpenChatContext } from "../core/useCore";
import { codeFromHash, forgetDevice, guessDeviceName, loadDevice, microsoftPairOffered, pairWithCode, saveDevice, type SavedDevice } from "./deviceAuth";
import { MicrosoftPair } from "./MicrosoftPair";
import { installPrompt, installRoute, isIos, isStandalone, onInstallPrompt, promptInstall, sharedText } from "./pwa";
import { RemoteToday } from "./RemoteToday";
import { RemoteApprovals } from "./RemoteApprovals";
import { RemoteChats, type ChatsMode } from "./RemoteChats";
import { RemoteOpenChat } from "./RemoteTeamView";
import { RemoteBatch } from "./RemoteRuns";
import { setLanguagePref, useLang, useT } from "../i18n";
import { scopeLabel } from "../i18n/labels";
import { applyTheme, loadTheme, resolveTheme, saveTheme } from "../core/theme";
import { useTwoPane, watchViewport } from "./viewport";
import { T3Icon } from "../views/T3Icon";
import { FeatureGate } from "../views/FeatureGate";
import { useFeatureRows } from "../core/featureSurfaces";

function PhoneLanguage({ onError }: { onError: (error: string | undefined) => void }) {
  const t = useT();
  const lang = useLang();
  return (
    <div className="remote-preference" role="group" aria-label={t("language.title")}>
      {(["en", "vi"] as const).map((id) => (
        <button key={id} type="button" lang={id} aria-label={t(id === "en" ? "phone.english" : "phone.vietnamese")}
          aria-pressed={lang === id} onClick={() => {
            onError(undefined);
            void setLanguagePref(id).catch((error: Error) => onError(error.message));
          }}>
          {t(id === "en" ? "phone.enShort" : "phone.viShort")}
        </button>
      ))}
    </div>
  );
}

type AppearanceProps = { theme: "light" | "dark"; onTheme: (theme: "light" | "dark") => void };

function PhoneAppearance({ theme, onTheme }: AppearanceProps) {
  const t = useT();
  return (
    <div className="remote-preference" role="group" aria-label={t("phone.appearance")}>
      {(["light", "dark"] as const).map((id) => (
        <button key={id} type="button" aria-label={t(id === "light" ? "app.themeLight" : "app.themeDark")}
          aria-pressed={theme === id} onClick={() => onTheme(id)}>
          <span className={`remote-theme-icon remote-theme-icon--${id}`} aria-hidden="true">{id === "light" ? "☀" : ""}</span>
        </button>
      ))}
    </div>
  );
}

/** "batch" is opened from the Chats header (the small Batch entry), not from the bottom bar. */
type Tab = "chats" | "today" | "approvals" | "device" | "batch";

/** First screen on a phone: the code from the QR link (or typed) and a name for this device. */
function PairView({ onPaired, revoked, theme, onTheme }: AppearanceProps & { onPaired: (d: SavedDevice) => void; revoked: boolean }) {
  const t = useT();
  const [code, setCode] = useState(() => codeFromHash(location.hash) ?? "");
  const [name, setName] = useState(() => guessDeviceName(navigator.userAgent));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [languageError, setLanguageError] = useState<string>();
  const [microsoft, setMicrosoft] = useState(false);
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    let live = true;
    void microsoftPairOffered(location.origin).then((o) => live && setOffered(o));
    return () => {
      live = false;
    };
  }, []);
  const pair = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const d = await pairWithCode(location.origin, code, name.trim() || guessDeviceName(navigator.userAgent));
      saveDevice(d);
      // The code is used up; take it out of the address bar and history.
      history.replaceState(null, "", location.pathname);
      onPaired(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="remote-pair">
      <div className="remote-pair-head">
        <h1 className="t3-display">{t("phone.pairTitle")}</h1>
      </div>
      <div className="remote-pair-preferences">
        <PhoneLanguage onError={setLanguageError} />
        <PhoneAppearance theme={theme} onTheme={onTheme} />
      </div>
      {languageError && <p className="hint err" role="alert">{languageError}</p>}
      {revoked && <p className="t3-muted">{t("phone.revoked")}</p>}
      <p className="t3-muted">
        {t.rich("phone.pairHow", { btn: <b>{t("dev.connectPhone")}</b> })}
      </p>
      {microsoft ? (
        <MicrosoftPair name={name.trim() || guessDeviceName(navigator.userAgent)} onPaired={(d) => {
          history.replaceState(null, "", location.pathname);
          onPaired(d);
        }} onBack={() => setMicrosoft(false)} />
      ) : (
        <>
          {offered && <button type="button" className="t3-btn" onClick={() => setMicrosoft(true)}>{t("ms.phoneButton")}</button>}
          <form className="remote-pair-form" onSubmit={(e) => (e.preventDefault(), void pair())}>
            <label className="t3-field">
              <span className="t3-label">{t("dev.pairingCode")}</span>
              <input className="t3-input t3-data remote-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-EFGH" autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false} />
            </label>
            <label className="t3-field">
              <span className="t3-label">{t("phone.nameOf")}</span>
              <input className="t3-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              <span className="t3-faint hint">{t("phone.shownInList")}</span>
            </label>
            {error && <p className="hint err" role="alert">{error}</p>}
            <button className="t3-btn t3-btn--primary" type="submit" disabled={busy || code.replace(/[\s-]/g, "").length < 8}>{t("phone.pair")}</button>
          </form>
        </>
      )}
      <p className="t3-faint hint remote-pair-note">{t("phone.noAccount")}</p>
      {/* Preview builds only (VITE_DEMO): the desktop UI with recorded sample data, no PC behind it. */}
      {import.meta.env.VITE_DEMO === "1" && <a className="remote-demo" href="/demo">{t("phone.demoLink")}</a>}
    </main>
  );
}

/** The device tab: who this is, what it may do, how to install, and "forget". */
function DeviceTab({ me, scopes, onForget, theme, onTheme }: AppearanceProps & { me: SavedDevice; scopes: DeviceScope[] | undefined; onForget: (() => void) | undefined }) {
  const t = useT();
  const [, tick] = useState(0);
  const [languageError, setLanguageError] = useState<string>();
  useEffect(() => onInstallPrompt(() => tick((x) => x + 1)), []);
  const route = installRoute(window);
  const standalone = isStandalone();
  return (
    <main className="remote-page">
      <h1 className="t3-title">{t("phone.thisDevice")}</h1>
      <table className="t3-table remote-facts">
        <tbody>
          <tr><td>{t("common.name")}</td><td>{me.name}</td></tr>
          <tr><td>{t("phone.pc")}</td><td className="t3-data">{location.host}</td></tr>
          <tr><td>{t("phone.devicePermissions")}</td><td>{scopes ? scopes.map((s) => scopeLabel(s)).join(", ") || t("common.none") : "…"}</td></tr>
          <tr><th scope="row">{t("language.title")}</th><td><PhoneLanguage onError={setLanguageError} /></td></tr>
          <tr><th scope="row">{t("phone.appearance")}</th><td><PhoneAppearance theme={theme} onTheme={onTheme} /></td></tr>
        </tbody>
      </table>

      {languageError && <p className="hint err" role="alert">{languageError}</p>}

      <h2 className="t3-title section">{t("common.install")}</h2>
      {standalone ? (
        <p className="t3-muted">{t("phone.installed")}</p>
      ) : route === "secure" ? (
        <>
          <p className="t3-muted">
            {isIos(navigator.userAgent) ? t("phone.ios") : t("phone.android")}
          </p>
          {installPrompt() && <button className="t3-btn" onClick={() => void promptInstall()}>{t("phone.installApp")}</button>}
        </>
      ) : (
        <p className="t3-muted">
          {t("phone.plainHttp")}
        </p>
      )}

      {onForget && <>
        <h2 className="t3-title section">{t("phone.forget")}</h2>
        <p className="t3-muted">{t("phone.forgetHint")}</p>
        <button className="t3-btn" onClick={onForget}>{t("phone.forgetBtn")}</button>
      </>}
    </main>
  );
}

/** The web app on a phone or a browser: chats, approvals and change reviews of the PC (9.7). */
export function RemoteApp({ sample }: { sample?: { conversationId: string; draft: string; device: SavedDevice } } = {}) {
  const t = useT();
  const [themePref, setThemePref] = useState(() => sample ? "dark" : loadTheme());
  const [theme, setTheme] = useState(() => resolveTheme(themePref));
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      setTheme(resolveTheme(themePref, media.matches));
      applyTheme(themePref);
    };
    update();
    if (themePref !== "system") return;
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [themePref]);
  const onTheme = (next: "light" | "dark") => {
    if (!sample) saveTheme(next);
    setThemePref(next);
  };
  const [me, setMe] = useState<SavedDevice | undefined>(() => sample?.device ?? loadDevice());
  const [client, setClient] = useState<CoreClient | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  // Text shared from another app (the share target) or a push opens Today (BA17, BA18).
  const [tab, setTab] = useState<Tab>(() => (sharedText(location.search) || location.hash === "#today" ? "today" : "chats"));
  const [chat, setChat] = useState(sample?.conversationId);
  /** Chats or Teams list of the Chats tab (agent teams, N04c). */
  const [listMode, setListMode] = useState<ChatsMode>("chats");
  const [scopes, setScopes] = useState<DeviceScope[]>();
  const [waiting, setWaiting] = useState<BusEvent<PermissionRequestedPayload>[]>([]);
  const [questions, setQuestions] = useState<BusEvent<QuestionAskedPayload>[]>([]);
  const [proposals, setProposals] = useState<BusEvent<MemoryProposedPayload>[]>([]);
  /** Cloud fallback consent cards still open (4.5): a phone with approve may answer them. */
  const [consents, setConsents] = useState<BusEvent<ConsentRequestedPayload>[]>([]);
  const [wasRevoked, setWasRevoked] = useState(false);
  /** Tablets and wide phones: the chat list stays beside the open chat. */
  const twoPane = useTwoPane();
  const paired = !!me;
  // The app keeps to the visible part of the screen while the keyboard is open (viewport.ts).
  useEffect(() => (paired ? watchViewport() : undefined), [paired]);
  const waitingCount = waiting.length + questions.length + proposals.length + consents.length;
  // Once, on the first load: open Approvals if something waits and the user is still on the start
  // screen (not sent to Today by a push or a share, no tab tapped, no chat opened).
  const mayOpenApprovals = useRef(!sample && !sharedText(location.search) && location.hash !== "#today");
  const [firstLoaded, setFirstLoaded] = useState(false);
  useEffect(() => {
    if (!firstLoaded || !mayOpenApprovals.current) return;
    mayOpenApprovals.current = false;
    if (waitingCount && tab === "chats" && !chat) setTab("approvals");
  }, [firstLoaded, waitingCount, tab, chat]);
  // Settings → Features (FT05). A device gets no push, so it asks again on another tab.
  const features = useFeatureRows(scopes ? client : null, `${state} ${tab}`);
  const offRow = (id: string) => features?.find((r) => r.id === id && !r.on);
  const todayOff = offRow("assistant.phoneToday");
  const teamsOff = offRow("agentTeams");
  const batchOff = offRow("batch");
  const shownMode: ChatsMode = teamsOff ? "chats" : listMode;
  const tabCount = 5 - (todayOff ? 1 : 0) - (teamsOff ? 1 : 0);
  const openChatCtx = useMemo(() => [chat, setChat] as [string | undefined, (id: string | undefined) => void], [chat]);

  useEffect(() => {
    if (!me) return;
    const c = new CoreClient({ device: true, origin: location.origin, token: me.token });
    const off = c.onState((s) => {
      setState(s);
      if (s === "open") c.call("device.self", {}).then((d) => setScopes(d?.scopes), () => {});
      if (s === "revoked") {
        if (!sample) forgetDevice();
        setWasRevoked(true);
        setMe(undefined);
      }
    });
    c.connect();
    setClient(c);
    return () => {
      off();
      c.close();
      setClient(null);
    };
  }, [me, sample]);

  // Approvals from every chat; kept here so the tab shows a count.
  useEffect(() => {
    if (!client || !scopes?.includes("read")) return;
    setWaiting([]);
    setQuestions([]);
    setProposals([]);
    setConsents([]);
    let off: (() => void) | undefined;
    let gone = false;
    void client
      .watchApprovals((e) => {
        if (e.type === "permission.requested") {
          const req = e as BusEvent<PermissionRequestedPayload>;
          setWaiting((w) => (w.some((x) => x.payload.requestId === req.payload.requestId) ? w : [...w, req]));
        } else if (e.type === "permission.resolved") {
          const id = (e.payload as PermissionResolvedPayload).requestId;
          setWaiting((w) => w.filter((x) => x.payload.requestId !== id));
        } else if (e.type === "question.asked") {
          const q = e as BusEvent<QuestionAskedPayload>;
          setQuestions((w) => (w.some((x) => x.payload.questionId === q.payload.questionId) ? w : [...w, q]));
        } else if (e.type === "question.answered") {
          const id = (e.payload as QuestionAnsweredPayload).questionId;
          setQuestions((w) => w.filter((x) => x.payload.questionId !== id));
        } else if (e.type === "memory.proposed") {
          const m = e as BusEvent<MemoryProposedPayload>;
          setProposals((w) => (w.some((x) => x.payload.memory.id === m.payload.memory.id) ? w : [...w, m]));
        } else if (e.type === "consent.requested") {
          const c = e as BusEvent<ConsentRequestedPayload>;
          setConsents((w) => (w.some((x) => x.payload.consentId === c.payload.consentId) ? w : [...w, c]));
        } else if (e.type === "consent.resolved") {
          const id = (e.payload as ConsentResolvedPayload).consentId;
          setConsents((w) => w.filter((x) => x.payload.consentId !== id));
        } else if (e.type === "memory.write" || e.type === "memory.rejected") {
          const id = e.type === "memory.write" ? (e.payload as { memory: { id: string } }).memory.id : (e.payload as { memoryId: string }).memoryId;
          setProposals((w) => w.filter((x) => x.payload.memory.id !== id));
        }
      })
      .then((o) => {
        if (gone) return o();
        off = o;
        setFirstLoaded(true);
      })
      .catch(() => {
        if (!gone) mayOpenApprovals.current = false;
      });
    return () => {
      gone = true;
      off?.();
    };
  }, [client, scopes]);

  const forget = useCallback(() => {
    if (sample) return;
    forgetDevice();
    setWasRevoked(false);
    setMe(undefined);
  }, [sample]);
  const resolved = useCallback((id: string) => {
    setWaiting((w) => w.filter((x) => x.payload.requestId !== id));
    setQuestions((w) => w.filter((x) => x.payload.questionId !== id));
    setProposals((w) => w.filter((x) => x.payload.memory.id !== id));
    setConsents((w) => w.filter((x) => x.payload.consentId !== id));
  }, []);

  if (!me) return <PairView theme={theme} onTheme={onTheme} revoked={wasRevoked} onPaired={(d) => (setWasRevoked(false), setMe(d))} />;

  const status = state === "open" ? ["t3-status--ok", t("phone.connected")] : state === "connecting" ? ["t3-status--warn", t("mcp.connecting")] : ["t3-status--err", t("phone.retrying")];

  return (
    <div className="remote">
      <header className="remote-bar">
        {(chat && tab === "chats" && !twoPane) || tab === "batch" ? (
          <button className="t3-icon-btn" title={t("phone.backChats")} onClick={() => (tab === "batch" ? setTab("chats") : setChat(undefined))}>
            <i className="codicon codicon-arrow-left" aria-hidden="true" />
          </button>
        ) : null}
        <span className="brand-name">T3Lab</span>
        <span className="grow" />
        <span className={`t3-status ${status[0]}`}>{status[1]}</span>
      </header>

      <CoreContext.Provider value={client}>
        <OpenChatContext.Provider value={openChatCtx}>
          <div className="remote-body">
            {!client ? null : !scopes && tab !== "device" ? (
              <main className="remote-page">
                <p className="t3-muted">{state === "open" ? t("common.loading") : t("phone.connecting")}</p>
              </main>
            ) : tab === "chats" ? (
              twoPane ? (
                <div className="remote-split">
                  <RemoteChats scopes={scopes ?? []} onOpen={setChat} {...(batchOff ? {} : { onBatch: () => setTab("batch") })} current={chat} mode={shownMode} onOpenTeam={(id) => (setListMode("teams"), setChat(id))} />
                  {chat ? <RemoteOpenChat key={chat} initialDraft={chat === sample?.conversationId ? sample?.draft : undefined} conversationId={chat} scopes={scopes ?? []} waiting={waiting} questions={questions} onResolved={resolved} /> : <p className="t3-muted remote-split-empty">{t("phone.pickChat")}</p>}
                </div>
              ) : chat ? <RemoteOpenChat initialDraft={chat === sample?.conversationId ? sample?.draft : undefined} conversationId={chat} scopes={scopes ?? []} waiting={waiting} questions={questions} onResolved={resolved} /> : <RemoteChats scopes={scopes ?? []} onOpen={setChat} {...(batchOff ? {} : { onBatch: () => setTab("batch") })} mode={shownMode} onOpenTeam={(id) => (setListMode("teams"), setChat(id))} />
            ) : tab === "batch" ? (
              <FeatureGate row={batchOff}><RemoteBatch scopes={scopes ?? []} /></FeatureGate>
            ) : tab === "today" ? (
              <FeatureGate row={todayOff}><RemoteToday scopes={scopes ?? []} /></FeatureGate>
            ) : tab === "approvals" ? (
              <RemoteApprovals waiting={waiting} questions={questions} proposals={proposals} consents={consents} canApprove={!!scopes?.includes("approve")} onResolved={resolved} onOpenChat={(id) => (setTab("chats"), setListMode("chats"), setChat(id))} />
            ) : (
              <DeviceTab theme={theme} onTheme={onTheme} me={me} scopes={scopes} onForget={sample ? undefined : forget} />
            )}
          </div>
        </OpenChatContext.Provider>
      </CoreContext.Provider>

      <nav className="remote-tabs" {...(tabCount < 5 ? { "data-tabs": tabCount } : {})} aria-label={t("app.views")} onClickCapture={() => (mayOpenApprovals.current = false)}>
        {(teamsOff ? (["chats"] as const) : (["chats", "teams"] as const)).map((mode) => (
          <button key={mode} className="remote-tab" aria-current={(tab === "chats" || tab === "batch") && shownMode === mode}
            aria-label={t(mode === "chats" ? "chat.chats" : "tchat.phoneTeams")} onClick={() => {
              if (listMode !== mode || (tab === "chats" && !twoPane)) setChat(undefined);
              setListMode(mode);
              setTab("chats");
            }}>
            <span className="remote-tab-icon" aria-hidden="true"><T3Icon name={mode === "chats" ? "chat" : "team"} /></span>
          </button>
        ))}
        {!todayOff && (
          <button className="remote-tab" aria-current={tab === "today"} aria-label={t("phoneToday.tab")} onClick={() => setTab("today")}>
            <span className="remote-tab-icon" aria-hidden="true"><T3Icon name="routines" /></span>
          </button>
        )}
        <button className="remote-tab" aria-current={tab === "approvals"} aria-label={waitingCount ? t("phone.approvalsWaiting", { count: waitingCount }) : t("run.approvals")} onClick={() => setTab("approvals")}>
          <span className="remote-tab-icon" aria-hidden="true">
            <T3Icon name="approvals" />
            {waitingCount > 0 && <span className="rail-badge t3-data">{badgeText(waitingCount)}</span>}
          </span>
        </button>
        <button className="remote-tab" aria-current={tab === "device"} aria-label={t("phone.device")} onClick={() => setTab("device")}>
          <span className="remote-tab-icon" aria-hidden="true"><T3Icon name="device-phone" /></span>
        </button>
      </nav>
    </div>
  );
}
