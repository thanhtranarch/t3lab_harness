import { MS_CHAT_SCOPES, MS_EXTRA_SCOPES, MS_OUTLOOK_SCOPES, MS_SOURCES, MS_TASK_SCOPES, MS_TEAMS_SCOPES, type ItPolicyState, type MicrosoftStatus, type MsExtraScope, type MsSource, type OutlookFolder, type OutlookSettings, type OutlookState, type TaskListInfo, type TeamsChannelInfo, type TeamsChatInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { usePolicy } from "../core/policy";
import { useFeatureOff } from "../core/features";
import { FeatureOff } from "./FeatureGate";
import { useActiveInterval } from "../core/viewActive";
import { useCore } from "../core/useCore";
import { copyText } from "../core/clipboard";
import { formatDateTime, loadLanguage, translate, useLang, useT, type Lang, type MessageKey } from "../i18n";
import { translateCoreError } from "../i18n/coreErrors";
import { RoleChip } from "./RoleChip";
import { AccessTag } from "./AccessChip";
import { PolicyNote } from "./PolicyNote";
import { Info } from "./Sections";

const STATE: Record<MicrosoftStatus["state"], [string, MessageKey]> = {
  "no-client": ["t3-status--ring", "ms.noClient"],
  "signed-out": ["t3-status--ring", "ms.signedOut"],
  "signing-in": ["t3-status--run", "ms.waitBrowser"],
  "signed-in": ["t3-status--ok", "ms.signedIn"],
};

const SOURCE: Record<MsSource["id"], MessageKey> = {
  phone: "ms.srcPhone",
  outlook: "ms.srcOutlook",
  chats: "ms.outlookChats",
  tasks: "ms.outlookTasks",
  channels: "ms.outlookChannels",
};

/** The page for IT (CN05): each permission with its reason, how to limit it to a group and how to revoke it. */
export const IT_PAGE_URL = "https://github.com/thanhtranarch/t3lab_harness/blob/main/docs/it-deployment.md#5a-approve-t3lab-harness-in-one-step-microsoft-365";

/** The message to send to IT, in the language the reader of it wants. */
export const itMessage = (lang: Lang, link: string) => translate(lang, "ms.itMsg", { link, page: IT_PAGE_URL });

/** Microsoft wants an admin's consent (CN03): what waits, the link and a message to send, Check again. */
function AskIt({ st, url, busy, onCheck }: { st: MicrosoftStatus; url: string; busy: boolean; onCheck: (() => void) | undefined }) {
  const t = useT();
  const [copied, setCopied] = useState<string>();
  // Both messages must be at hand when the button is pressed: a clipboard write may not wait.
  useEffect(() => void Promise.all([loadLanguage("en"), loadLanguage("vi")]).catch(() => {}), []);
  const waits = MS_SOURCES.filter((s) => !s.scopes.every((x) => st.grantedScopes.includes(x))).map((s) => t(SOURCE[s.id]));
  const copy = (key: string, text: () => string) => (
    <button type="button" className="t3-btn t3-btn--sm" onClick={() => void copyText(text()).then(() => setCopied(key), () => {})}>
      {t(copied === key ? "ms.copied" : (key as MessageKey))}
    </button>
  );
  return (
    <div className="t3-field ms-ask" role="group" aria-label={t("ms.askIt")}>
      <span className="t3-label">{t("ms.askIt")}</span>
      <p className="hint t3-muted">{t("ms.waits", { list: waits.join(", ") })}</p>
      <div className="aps-actions">
        {copy("ms.copyLink", () => url)}
        {copy("ms.copyMsgEn", () => itMessage("en", url))}
        {copy("ms.copyMsgVi", () => itMessage("vi", url))}
        <span className="grow" />
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={onCheck}>{t("ms.checkAgain")}</button>
      </div>
    </div>
  );
}

const inTauri = () => "__TAURI_INTERNALS__" in window;

export interface MicrosoftCardProps {
  st: MicrosoftStatus;
  clientId: string;
  tenant: string;
  busy?: boolean;
  error?: string | undefined;
  /** Microsoft's sign-in address while the browser is open. */
  link?: string | undefined;
  /** The IT policy, for whom to ask about what it sets (`st.managed`). */
  policy?: ItPolicyState | undefined;
  onClientId?: (v: string) => void;
  onTenant?: (v: string) => void;
  /** The one Connect: the sign-in, then one request for every source; signed in, that request alone. */
  onConnect?: () => void;
  onCancel?: () => void;
  onSignOut?: () => void;
}

const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * The Microsoft 365 account card (BA12, CN02): the Entra app's client id and tenant, Connect / Cancel /
 * Sign out, the signed-in account, what each source waits for and the scopes Microsoft granted.
 * Nothing calls Microsoft until Connect.
 */
export function MicrosoftCard({ st, clientId, tenant, busy, error, link, policy, onClientId, onTenant, onConnect, onCancel, onSignOut }: MicrosoftCardProps) {
  const t = useT();
  const signedIn = st.state === "signed-in";
  const waiting = st.state === "signing-in" || !!st.waitingForAccess;
  const allAllowed = MS_EXTRA_SCOPES.every((s) => st.grantedScopes.includes(s));
  // Set by the IT policy: shown, not asked for.
  const { clientId: appSet = false, tenant: tenantSet = false } = st.managed ?? {};
  // This build ships its own app: one button; the fields stay for a company with an app of its own.
  const [ownApp, setOwnApp] = useState(false);
  const oneButton = !!st.builtIn && !ownApp;
  const ready = appSet || GUID.test(clientId.trim());
  // The status carries the Core's own English sentence: a failed call is translated by the client, this one here.
  const lang = useLang();
  const problem = error ?? (st.lastError && translateCoreError(st.lastError, lang));
  return (
    <div className="aps-panel ms-panel">
      <div className="t3-card aps-card">
        <p className="t3-muted">{t("ms.lead")}</p>
        {!appSet && !oneButton && <p className="hint t3-faint" role="note">{t("ms.itNote")}</p>}
        <PolicyNote state={policy} show={appSet || tenantSet}>{appSet ? t("policy.msApp") : t("policy.msTenant")}</PolicyNote>
        {!signedIn && !oneButton && (
          <>
            <div className="aps-row">
              {appSet ? <SetByPolicy label={t("ms.clientId")} value={st.clientId} /> : <label className="t3-field aps-client">
                <span className="t3-label">{t("ms.clientId")}</span>
                <input className="t3-input t3-data" value={clientId} placeholder={t("ms.clientPh")} spellCheck={false} autoComplete="off" disabled={st.state === "signing-in"} onChange={(e) => onClientId?.(e.target.value)} />
              </label>}
              {tenantSet ? <SetByPolicy label={t("ms.tenant")} value={st.tenant} /> : <label className="t3-field aps-client">
                <span className="t3-label">{t("ms.tenant")}<Info text={t("ms.tenantHint")} /></span>
                <input className="t3-input t3-data" value={tenant} placeholder={t("ms.tenantPh")} spellCheck={false} autoComplete="off" disabled={st.state === "signing-in"} onChange={(e) => onTenant?.(e.target.value)} />
              </label>}
            </div>
            {!appSet && <p className="hint t3-muted">{t.rich("ms.redirect", { uri: <span className="t3-data">{st.redirectUri}</span> })}</p>}
          </>
        )}
        <div className="aps-actions">
          <span className={`t3-status ${STATE[st.state][0]}`}>
            {signedIn && st.account ? t("ms.signedInAs", { name: st.account.name ?? st.account.username ?? "", username: st.account.username ?? st.account.objectId }) : t(STATE[st.state][1])}
          </span>
          <RoleChip />
          <span className="grow" />
          {oneButton && st.state === "signed-out" && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => setOwnApp(true)}>{t("ms.ownApp")}</button>}
          {waiting ? (
            <button type="button" className="t3-btn t3-btn--sm" onClick={onCancel}>{signedIn ? t("common.cancel") : t("ms.cancel")}</button>
          ) : (!signedIn || (!allAllowed && !st.askIt)) && (
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy || (!signedIn && !ready)} onClick={onConnect}>{signedIn ? t("ms.allowAll") : t("ms.connect")}</button>
          )}
          {signedIn && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={onSignOut}>{t("ms.signOut")}</button>}
        </div>
        {signedIn && waiting && <p className="hint t3-muted" role="status">{t("ms.waitAccess")}</p>}
        {st.state !== "no-client" && (
          <div className="t3-field">
            <span className="t3-label">{t("ms.sources")}<Info text={t("ms.sourcesHint")} /></span>
            {MS_SOURCES.map((s) => {
              const ok = signedIn && s.scopes.every((x) => st.grantedScopes.includes(x));
              return (
                <div key={s.id} className="ms-check">
                  {t(SOURCE[s.id])} <span className={`t3-status ${ok ? "t3-status--ok" : "t3-status--ring"}`}>{t(ok ? "ms.srcReady" : s.needs === "it" ? "ms.srcIt" : "ms.srcSignIn")}</span>
                </div>
              );
            })}
          </div>
        )}
        {signedIn && st.askIt && <AskIt st={st} url={st.askIt.adminConsentUrl} busy={!!busy || waiting} onCheck={onConnect} />}
        {signedIn && st.savedSignIn && <p className="hint t3-faint">{t("ms.savedSignIn")}</p>}
        {signedIn && st.grantedScopes.length > 0 && (
          <p className="hint ms-scopes">
            <span className="t3-label">{t("ms.scopes")}</span>{" "}
            {st.grantedScopes.map((s) => <span key={s} className="t3-tag t3-data">{s}</span>)}
          </p>
        )}
        {st.state === "signing-in" && link && (
          <p className="hint t3-muted">{t.rich("ms.finish", { link: <a href={link} target="_blank" rel="noopener noreferrer">{t("ms.openSignIn")}</a> })}</p>
        )}
        {problem && <p className="hint err" role="alert">{problem}</p>}
        {!problem && st.signInAgain && st.state !== "signing-in" && <p className="hint warn" role="status">{t("ms.signInAgain")}</p>}
        {!problem && st.notice && <p className="hint t3-muted" role="status">{st.notice}</p>}
        <p className="hint t3-faint">{st.persistence === "keychain" ? t("ms.keychain") : t("ms.memoryOnly")}</p>
      </div>
    </div>
  );
}

/** A value the IT policy sets: read only. */
function SetByPolicy({ label, value }: { label: string; value: string | undefined }) {
  return (
    <div className="t3-field aps-client">
      <span className="t3-label">{label}</span>
      <span className="t3-data">{value}</span>
    </div>
  );
}

export interface OutlookCardProps {
  projectName: string | undefined;
  signedIn: boolean;
  state: OutlookState | undefined;
  draft: OutlookSettings | undefined;
  folders?: OutlookFolder[] | undefined;
  /** Channels and chats of the account, after Show my channels / chats (BA14, BA21). */
  channels?: TeamsChannelInfo[] | undefined;
  chats?: TeamsChatInfo[] | undefined;
  /** To Do lists and Planner plans of the account, after Show my lists (BA25). */
  taskLists?: TaskListInfo[] | undefined;
  /** Scopes Microsoft granted: the Teams buttons ask for what is not there yet. */
  granted?: string[];
  busy?: boolean;
  error?: string | undefined;
  saved?: boolean;
  onDraft?: (next: OutlookSettings) => void;
  onLoadFolders?: () => void;
  onSave?: () => void;
  onAllow?: () => void;
  onLoadChannels?: () => void;
  onLoadChats?: () => void;
  onLoadTaskLists?: () => void;
  onAllowScopes?: (scopes: MsExtraScope[]) => void;
}

const splitDomains = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);

/**
 * The Outlook source of the current project (BA13): on or off, the mail folders, the sender
 * domain and subject tag filter, and the calendar. Read only: the text says so.
 */
export function OutlookCard({ projectName, signedIn, state, draft, folders, channels, chats, taskLists, granted = [], busy, error, saved, onDraft, onLoadFolders, onSave, onAllow, onLoadChannels, onLoadChats, onLoadTaskLists, onAllowScopes }: OutlookCardProps) {
  const t = useT();
  const [domains, setDomains] = useState(draft?.senderDomains.join(", ") ?? "");
  useEffect(() => setDomains(draft?.senderDomains.join(", ") ?? ""), [draft?.senderDomains.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const body = () => {
    if (!projectName) return <p className="t3-muted">{t("ms.outlookNoProject")}</p>;
    if (!signedIn) return <p className="t3-muted">{t("ms.outlookSignIn")}</p>;
    if (!draft) return <p className="t3-muted hint">{t("common.loading")}</p>;
    const set = (patch: Partial<OutlookSettings>) => onDraft?.({ ...draft, ...patch });
    const picked = new Set(draft.folders.map((f) => f.id));
    const list: OutlookFolder[] = folders ?? draft.folders;
    const toggle = (f: OutlookFolder, on: boolean) => set({ folders: on ? [...draft.folders, { id: f.id, name: f.name }] : draft.folders.filter((x) => x.id !== f.id) });
    return (
      <>
        <label className="ms-check">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> {t("ms.outlookOn", { project: projectName })}
        </label>
        <div className="t3-field">
          <span className="t3-label">{t("ms.outlookFolders")}</span>
          {list.length === 0 && <p className="hint t3-faint">{t("ms.outlookNoFolders")}</p>}
          {list.map((f) => (
            <label key={f.id} className="ms-check">
              <input type="checkbox" checked={picked.has(f.id)} onChange={(e) => toggle(f, e.target.checked)} /> {f.name}
              {f.total !== undefined && <span className="t3-faint t3-data"> {f.total}</span>}
            </label>
          ))}
          {!folders && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onLoadFolders}>{t("ms.outlookLoadFolders")}</button>}
        </div>
        <label className="t3-field">
          <span className="t3-label">{t("ms.outlookDomains")}</span>
          <input className="t3-input t3-data" value={domains} placeholder={t("ms.outlookDomainsPh")} spellCheck={false}
            onChange={(e) => setDomains(e.target.value)} onBlur={() => set({ senderDomains: splitDomains(domains) })} />
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("ms.outlookTag")}</span>
          <input className="t3-input t3-data" value={draft.subjectTag ?? ""} placeholder={t("ms.outlookTagPh")} spellCheck={false} onChange={(e) => set({ subjectTag: e.target.value })} />
        </label>
        <label className="ms-check">
          <input type="checkbox" checked={draft.calendar} onChange={(e) => set({ calendar: e.target.checked })} /> {t("ms.outlookCalendar")}
        </label>
        <TeamsPicker draft={draft} set={set} channels={channels} chats={chats} granted={granted} busy={busy}
          {...(onLoadChannels ? { onLoadChannels } : {})} {...(onLoadChats ? { onLoadChats } : {})} {...(onAllowScopes ? { onAllowScopes } : {})} />
        <TaskListPicker draft={draft} set={set} lists={taskLists} granted={granted} busy={busy}
          {...(onLoadTaskLists ? { onLoad: onLoadTaskLists } : {})} {...(onAllowScopes ? { onAllowScopes } : {})} />
        {state && state.missingScopes.length > 0 && (
          <div className="ms-missing" role="note">
            <p className="hint warn">{t("ms.outlookMissing", { scopes: state.missingScopes.join(", ") })}</p>
            <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={onAllow}>{t("ms.outlookAllow")}</button>
          </div>
        )}
        <div className="aps-actions">
          {state?.lastSync && <span className="hint t3-faint">{t("ms.outlookLastSync", { time: formatDateTime(state.lastSync) })}</span>}
          <span className="grow" />
          <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => onSave?.()}>{t("ms.save")}</button>
        </div>
        {saved && !error && <p className="hint t3-muted" role="status">{t("ms.outlookSaved")}</p>}
        {state?.lastError && <p className="hint err" role="alert">{state.lastError}</p>}
      </>
    );
  };
  return (
    <div className="aps-panel ms-panel">
      <h3 className="t3-label subsection">{t("ms.outlookTitle")} <AccessTag word="read" /></h3>
      <div className="t3-card aps-card">
        <p className="t3-muted">{t("ms.outlookLead")}</p>
        {body()}
        {error && <p className="hint err" role="alert">{error}</p>}
      </div>
    </div>
  );
}

interface TeamsPickerProps {
  draft: OutlookSettings;
  set: (patch: Partial<OutlookSettings>) => void;
  channels: TeamsChannelInfo[] | undefined;
  chats: TeamsChatInfo[] | undefined;
  granted: string[];
  busy?: boolean | undefined;
  onLoadChannels?: () => void;
  onLoadChats?: () => void;
  onAllowScopes?: (scopes: MsExtraScope[]) => void;
}

/** Teams channels (BA14) and pinned chats (BA21) of the project: only what is ticked here is read. */
function TeamsPicker({ draft, set, channels, chats, granted, busy, onLoadChannels, onLoadChats, onAllowScopes }: TeamsPickerProps) {
  const t = useT();
  const has = (scopes: readonly string[]) => scopes.every((s) => granted.includes(s));
  const pickedChannels = draft.channels ?? [];
  const pickedChats = draft.chats ?? [];
  const channelList: TeamsChannelInfo[] = channels ?? pickedChannels.map((c) => ({ teamId: c.teamId, channelId: c.channelId, team: "", channel: c.name }));
  const chatList = chats ?? pickedChats;
  const isPicked = (c: { teamId: string; channelId: string }) => pickedChannels.some((x) => x.teamId === c.teamId && x.channelId === c.channelId);
  const toggleChannel = (c: TeamsChannelInfo, on: boolean) => {
    const name = c.team ? `${c.team} / ${c.channel}` : c.channel;
    set({ channels: on ? [...pickedChannels, { teamId: c.teamId, channelId: c.channelId, name }] : pickedChannels.filter((x) => !(x.teamId === c.teamId && x.channelId === c.channelId)) });
  };
  const toggleChat = (c: TeamsChatInfo, on: boolean) => set({ chats: on ? [...pickedChats, { id: c.id, name: c.name }] : pickedChats.filter((x) => x.id !== c.id) });
  return (
    <>
      <div className="t3-field">
        <span className="t3-label">{t("ms.outlookChannels")} <AccessTag word="read" /></span>
        <p className="hint t3-faint">{t("ms.outlookChannelsHint")}</p>
        {channelList.length === 0 && <p className="hint t3-faint">{t("ms.outlookNoChannels")}</p>}
        {channelList.map((c) => (
          <label key={`${c.teamId}/${c.channelId}`} className="ms-check">
            <input type="checkbox" checked={isPicked(c)} onChange={(e) => toggleChannel(c, e.target.checked)} /> {c.team ? `${c.team} / ${c.channel}` : c.channel}
            {c.membership === "private" && <span className="t3-faint"> ({t("ms.outlookPrivate")})</span>}
          </label>
        ))}
        {!channels && (has(MS_TEAMS_SCOPES)
          ? <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onLoadChannels}>{t("ms.outlookLoadChannels")}</button>
          : <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onAllowScopes?.([...MS_TEAMS_SCOPES])}>{t("ms.outlookAllowTeams")}</button>)}
      </div>
      <div className="t3-field">
        <span className="t3-label">{t("ms.outlookChats")}</span>
        <p className="hint t3-faint">{t("ms.outlookChatsHint")}</p>
        {chatList.length === 0 && <p className="hint t3-faint">{t("ms.outlookNoChats")}</p>}
        {chatList.map((c) => (
          <label key={c.id} className="ms-check">
            <input type="checkbox" checked={pickedChats.some((x) => x.id === c.id)} onChange={(e) => toggleChat(c, e.target.checked)} /> {c.name}
          </label>
        ))}
        {!chats && (has(MS_CHAT_SCOPES)
          ? <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onLoadChats}>{t("ms.outlookLoadChats")}</button>
          : <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onAllowScopes?.([...MS_CHAT_SCOPES])}>{t("ms.outlookAllowChats")}</button>)}
      </div>
    </>
  );
}

/** To Do lists and Planner plans of the project (BA25): only what is ticked here is read. */
function TaskListPicker({ draft, set, lists, granted, busy, onLoad, onAllowScopes }: { draft: OutlookSettings; set: (patch: Partial<OutlookSettings>) => void; lists: TaskListInfo[] | undefined; granted: string[]; busy?: boolean | undefined; onLoad?: () => void; onAllowScopes?: (scopes: MsExtraScope[]) => void }) {
  const t = useT();
  const picked = draft.taskLists ?? [];
  const shown = lists ?? picked;
  const same = (a: TaskListInfo, b: TaskListInfo) => a.kind === b.kind && a.id === b.id;
  const toggle = (l: TaskListInfo, on: boolean) => set({ taskLists: on ? [...picked, { kind: l.kind, id: l.id, name: l.name }] : picked.filter((x) => !same(x, l)) });
  return (
    <div className="t3-field">
      <span className="t3-label">{t("ms.outlookTasks")}</span>
      <p className="hint t3-faint">{t("ms.outlookTasksHint")}</p>
      {shown.length === 0 && <p className="hint t3-faint">{t("ms.outlookNoTasks")}</p>}
      {shown.map((l) => (
        <label key={`${l.kind}/${l.id}`} className="ms-check">
          <input type="checkbox" checked={picked.some((x) => same(x, l))} onChange={(e) => toggle(l, e.target.checked)} /> {l.name} <span className="t3-faint">({l.kind === "todo" ? "To Do" : "Planner"})</span>
        </label>
      ))}
      {!lists && (MS_TASK_SCOPES.every((s) => granted.includes(s))
        ? <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onLoad}>{t("ms.outlookLoadTasks")}</button>
        : <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => onAllowScopes?.([...MS_TASK_SCOPES])}>{t("ms.outlookAllowTasks")}</button>)}
    </div>
  );
}

/** The scopes a project's settings need that Microsoft has not granted: what Allow asks for. */
export function scopesToAsk(missing: readonly string[]): MsExtraScope[] {
  const out: MsExtraScope[] = [];
  if (missing.some((s) => (MS_OUTLOOK_SCOPES as readonly string[]).includes(s))) out.push(...MS_OUTLOOK_SCOPES);
  if (missing.some((s) => (MS_TEAMS_SCOPES as readonly string[]).includes(s))) out.push(...MS_TEAMS_SCOPES);
  if (missing.some((s) => (MS_CHAT_SCOPES as readonly string[]).includes(s))) out.push(...MS_CHAT_SCOPES);
  if (missing.some((s) => (MS_TASK_SCOPES as readonly string[]).includes(s))) out.push(...MS_TASK_SCOPES);
  return out;
}

/** No answer from `microsoft.status` yet: a loading row, or why there is none and "Check again" (UI02). */
export function MicrosoftWaiting({ error, slow, onRetry }: { error?: string | undefined; slow?: boolean; onRetry?: () => void }) {
  const t = useT();
  const failed = error !== undefined || !!slow;
  return (
    <div className="aps-panel ms-panel">
      <div className="t3-card aps-card">
        {failed ? (
          <>
            <p className="hint err" role="alert">{t("ms.noAnswer")}</p>
            {error && <p className="hint t3-muted">{error}</p>}
            <div className="aps-actions">
              <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" onClick={onRetry}>{t("ms.checkAgain")}</button>
            </div>
          </>
        ) : (
          <p className="t3-muted" role="status">{t("common.loading")}</p>
        )}
      </div>
    </div>
  );
}

/** How long the first `microsoft.status` may take before the page offers "Check again". */
const SLOW_MS = 8000;

/** Connections → Microsoft 365: the account card and the Outlook source of the current project. */
export function MicrosoftPanel() {
  const core = useCore();
  const app = useAppState();
  const assistantOff = useFeatureOff("assistant");
  const [st, setSt] = useState<MicrosoftStatus>();
  const [clientId, setClientId] = useState("");
  const [tenant, setTenant] = useState("organizations");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  const [outlook, setOutlook] = useState<OutlookState>();
  const [draft, setDraft] = useState<OutlookSettings>();
  const [folders, setFolders] = useState<OutlookFolder[]>();
  const [channels, setChannels] = useState<TeamsChannelInfo[]>();
  const [chats, setChats] = useState<TeamsChatInfo[]>();
  const [taskLists, setTaskLists] = useState<TaskListInfo[]>();
  const [outlookError, setOutlookError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const projectId = app.projectId || undefined;

  const [loadError, setLoadError] = useState<string>();
  const [slow, setSlow] = useState(false);
  const load = useCallback(() => core.call("microsoft.status", {}).then(
    (s) => { setSt(s); setLoadError(undefined); },
    (e: unknown) => { setLoadError(e instanceof Error ? e.message : String(e)); throw e; },
  ), [core]);
  const waiting = !st && loadError === undefined && !slow;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  // Again when the IT policy changes: it may set (or no longer set) the app and the tenant.
  const policy = usePolicy();
  useEffect(() => void load().catch(() => {}), [load, policy]);
  // The fields start from what is in use, and follow it when it changes.
  const inUse = { clientId: st?.clientId ?? "", tenant: st?.tenant ?? "organizations" };
  useEffect(() => setClientId(inUse.clientId), [inUse.clientId]);
  useEffect(() => setTenant(inUse.tenant), [inUse.tenant]);
  // While the browser is open, look for the result once a second.
  useActiveInterval(() => void load().catch(() => {}), 1000, st?.state === "signing-in" || !!st?.waitingForAccess);

  const signedIn = st?.state === "signed-in";
  const loadOutlook = useCallback(() => {
    if (!projectId || assistantOff) return;
    core.call("assistant.outlook.get", { projectId }).then((o) => {
      setOutlook(o);
      setDraft(o.settings);
    }, (e: Error) => setOutlookError(e.message));
  }, [core, projectId, assistantOff]);
  useEffect(() => {
    setFolders(undefined);
    setChannels(undefined);
    setChats(undefined);
    setTaskLists(undefined);
    setSaved(false);
    loadOutlook();
  }, [loadOutlook, signedIn, st?.grantedScopes.join()]);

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
  const signIn = (ask: { connect: true } | { scopes: MsExtraScope[] }) =>
    run(async () => {
      const nextClient = st?.managed?.clientId ? st.clientId! : clientId.trim();
      const nextTenant = st?.managed?.tenant ? st.tenant : tenant.trim();
      if (st && (nextClient !== (st.clientId ?? "") || (nextTenant || "organizations") !== st.tenant)) {
        await core.call("microsoft.setClient", { clientId: nextClient, ...(nextTenant ? { tenant: nextTenant } : {}) });
      }
      // In the desktop app the Core opens the system browser; in a browser tab, a new tab.
      const r = await core.call("microsoft.signIn", { open: inTauri(), ...ask });
      setLink(r.authorizeUrl);
      if (!r.opened) window.open(r.authorizeUrl, "_blank", "noopener,noreferrer");
    });

  const outlookRun = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setOutlookError(undefined);
    setSaved(false);
    try {
      await f();
    } catch (err) {
      setOutlookError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!st) {
    return <MicrosoftWaiting error={loadError} slow={slow} onRetry={() => { setLoadError(undefined); setSlow(false); void load().catch(() => {}); }} />;
  }
  return (
    <>
      <MicrosoftCard st={st} clientId={clientId} tenant={tenant} busy={busy} error={error} link={link} policy={policy}
        onClientId={setClientId} onTenant={setTenant}
        onConnect={() => void signIn({ connect: true })}
        onCancel={() => void run(() => core.call("microsoft.cancelSignIn", {}))}
        onSignOut={() => void run(() => core.call("microsoft.signOut", {}))} />
      {/* What the assistant reads from Microsoft 365: not while the assistant is off (Settings → Features). */}
      {assistantOff ? <FeatureOff row={assistantOff} onOpen={() => { location.hash = "features"; app.setView("settings"); }} /> : <OutlookCard projectName={app.project?.name} signedIn={signedIn} state={outlook} draft={draft} folders={folders} channels={channels} chats={chats} taskLists={taskLists} granted={st.grantedScopes} busy={busy} error={outlookError} saved={saved}
        onDraft={(d) => { setDraft(d); setSaved(false); }}
        onLoadFolders={() => void outlookRun(async () => setFolders(await core.call("assistant.outlook.folders", {})))}
        onAllow={() => void signIn({ scopes: scopesToAsk(outlook?.missingScopes ?? []) })}
        onAllowScopes={(scopes) => void signIn({ scopes })}
        onLoadChannels={() => void outlookRun(async () => setChannels(await core.call("assistant.outlook.channels", {})))}
        onLoadChats={() => void outlookRun(async () => setChats(await core.call("assistant.outlook.chats", {})))}
        onLoadTaskLists={() => void outlookRun(async () => setTaskLists(await core.call("assistant.outlook.taskLists", {})))}
        onSave={() => projectId && draft && void outlookRun(async () => {
          const o = await core.call("assistant.outlook.set", { projectId, settings: { ...draft, ...(draft.subjectTag?.trim() ? { subjectTag: draft.subjectTag.trim() } : {}) } });
          setOutlook(o);
          setDraft(o.settings);
          setSaved(true);
        })} />}
    </>
  );
}
