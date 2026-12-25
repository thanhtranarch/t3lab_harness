/**
 * Microsoft Teams (roadmap T24): Connections → Teams, where a project's Workflows webhook URL is
 * pasted (write-only: the field shows "set" with the host, never the URL), and the "Post to Teams"
 * button next to the issue exports, which shows the card's text in a confirm dialog first.
 *
 * The URL goes to the Core once (notify.teams.set checks it and keeps it in memory) and, in the
 * desktop app, into the OS keychain. It is never read back into this window.
 */
import type { NotifyResults, Project, TeamsInboundStatus, TeamsKeyRefusal, TeamsPostSource, TeamsRefusal, TeamsResult, TeamsStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CoreClient } from "../core/client";
import { usePolicy } from "../core/policy";
import { keychain } from "../core/secrets";
import { useCore } from "../core/useCore";
import { formatDate, useLang, useT, type MessageKey, type T } from "../i18n";
import { CopyButton } from "./CopyButton";
import { PolicyNote } from "./PolicyNote";
import { Info } from "./Sections";
import { ConfirmRemove } from "./ConfirmRemove";
import { T3Icon } from "./T3Icon";
import { ChooseProject, GoTo, Missing } from "./Fixes";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const REFUSAL: Record<TeamsRefusal, MessageKey> = {
  policy: "teamsPost.errPolicy",
  no_url: "teamsPost.errNoUrl",
  bad_url: "teamsPost.errBadUrl",
  not_https: "teamsPost.errNotHttps",
  host_not_allowed: "teamsPost.errHost",
  retired_connector: "teamsPost.errRetired",
  too_large: "teamsPost.errTooLarge",
  rate_limited: "teamsPost.errRateLimited",
  timeout: "teamsPost.errTimeout",
  network: "teamsPost.errNetwork",
  http_error: "teamsPost.errHttp",
};

/** The text for a refused URL or post: what happened and how to fix it. */
export function refusalText(t: T, r: { reason: TeamsRefusal; status?: number; retryAfterMs?: number }): string {
  if (r.reason === "rate_limited") return r.retryAfterMs ? t("teamsPost.errRateLimitedWait", { seconds: Math.ceil(r.retryAfterMs / 1000) }) : t("teamsPost.errRateLimited");
  if (r.reason === "http_error") return t("teamsPost.errHttp", { status: r.status ?? 0 });
  return t(REFUSAL[r.reason]);
}

/** Saves (or with null removes) a project's URL: the Core checks it first, then the keychain keeps it. */
export async function saveTeamsUrl(core: Pick<CoreClient, "call">, projectId: string, url: string | null, kc = keychain()): Promise<NotifyResults["notify.teams.set"]> {
  const r = await core.call("notify.teams.set", { projectId, url });
  if (!r.ok) return r;
  if (url === null) await kc?.remove(r.keyRef).catch(() => {});
  else await kc?.set(r.keyRef, url.trim());
  return r;
}

export interface TeamsPanelViewProps {
  projects: Pick<Project, "id" | "name">[];
  status?: TeamsStatus;
  projectId: string;
  url: string;
  busy?: boolean;
  /** The Test card waits for "Post test card". */
  confirmTest?: boolean;
  note?: string;
  error?: string;
  onProject: (id: string) => void;
  onUrl: (v: string) => void;
  onSave: () => void;
  onRemove: () => void;
  onTest: () => void;
  onConfirmTest: (yes: boolean) => void;
  /** The project's switch for approval cards (TM04). */
  onApprovalCards?: (on: boolean) => void;
}

/** The form: project, write-only URL field with its state, Save, Remove and Test. */
export function TeamsPanelView(p: TeamsPanelViewProps) {
  const t = useT();
  const postLock = useRoleLock("postToTeams");
  const entry = p.status?.webhooks.find((w) => w.projectId === p.projectId);
  const allowed = p.status?.allowed !== false;
  if (!p.projects.length) return <Missing text={t("teamsPost.noProjects")}><ChooseProject /></Missing>;
  return (
    <div className="t3-card teams-form" role="group" aria-label={t("teamsPost.title")}>
      <label className="t3-field">
        <span className="t3-label">{t("teamsPost.project")}</span>
        <select className="t3-select" value={p.projectId} onChange={(e) => p.onProject(e.target.value)}>
          {p.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <div className="teams-state">
        <span className="t3-label">{t("teamsPost.url")}<Info text={t("teamsPost.hosts")} /></span>
        {entry ? (
          <span className="t3-status t3-status--ok">{t("teamsPost.urlSet")} <span className="t3-data t3-faint">{entry.host}</span></span>
        ) : (
          <span className="t3-status t3-status--ring">{t("teamsPost.urlNotSet")}</span>
        )}
      </div>
      <label className="t3-field">
        <span className="t3-label">{entry ? t("teamsPost.replaceUrl") : t("teamsPost.pasteUrl")}</span>
        <input
          className="t3-input t3-data" type="password" autoComplete="off" spellCheck={false} value={p.url} disabled={!allowed || p.busy}
          placeholder="https://…environment.api.powerplatform.com/…" aria-label={t("teamsPost.url")} onChange={(e) => p.onUrl(e.target.value)}
        />
      </label>
      <div className="teams-actions">
        <button type="button" className="t3-btn t3-btn--sm" disabled={!allowed || p.busy || !p.url.trim()} onClick={p.onSave}>{t("teamsPost.save")}</button>
        {entry && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.busy || !!postLock} onClick={p.onTest}>{t("teamsPost.test")}</button>}
        {entry && <LockText lock={postLock} />}
        {entry && <ConfirmRemove name={t("teamsPost.url")} disabled={p.busy} onRemove={p.onRemove} />}
      </div>
      {entry && p.onApprovalCards && (
        <label className="t3-field teams-opt" title={t("teamsPost.approvalCardsHint")}>
          <span>
            <input type="checkbox" checked={entry.approvalCards === true} disabled={!allowed || p.busy} onChange={(e) => p.onApprovalCards?.(e.target.checked)} />{" "}
            {t("teamsPost.approvalCards")}<Info text={t("teamsPost.approvalCardsHint")} />
          </span>
        </label>
      )}
      {p.confirmTest && (
        <div className="teams-confirm" role="alertdialog" aria-label={t("teamsPost.test")}>
          <p>{t("teamsPost.testAsk", { host: entry?.host ?? "" })}</p>
          <button type="button" className="t3-btn t3-btn--sm" disabled={p.busy} onClick={() => p.onConfirmTest(true)}>{t("teamsPost.testConfirm")}</button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.busy} onClick={() => p.onConfirmTest(false)}>{t("common.cancel")}</button>
        </div>
      )}
      <p className="t3-faint hint">{p.status?.persistence === "keychain" ? t("teamsPost.keptShell") : t("teamsPost.keptBrowser")}</p>
      {p.note && <p className="t3-faint hint" role="status">{p.note}</p>}
      {p.error && <p className="hint err" role="alert">{p.error}</p>}
    </div>
  );
}

const KEY_REFUSAL: Record<TeamsKeyRefusal, MessageKey> = { policy: "teamsPost.askErrPolicy", bad_key: "teamsPost.askErrKey" };

export interface TeamsQuestionsViewProps {
  projectId: string;
  inbound?: TeamsInboundStatus;
  /** The project has a Workflows URL (answers are posted through it). */
  hasUrl: boolean;
  /** "keychain" in the desktop app and the web shell with a Shell; "memory" in the browser. */
  persistence?: TeamsStatus["persistence"];
  keyText: string;
  busy?: boolean;
  note?: string;
  error?: string;
  onKey: (v: string) => void;
  onSave: () => void;
  onRemove: () => void;
}

/**
 * Questions from Teams (TM06): the callback URL to give Teams, the project's security key
 * (write-only: "Set" with its date, never the key), Save and Remove. The key goes to the Core,
 * which keeps it in the OS keychain through the Shell; this window never writes or reads it there.
 */
export function TeamsQuestionsView(p: TeamsQuestionsViewProps) {
  const t = useT();
  const lang = useLang();
  const entry = p.inbound?.outgoing.find((o) => o.projectId === p.projectId);
  const allowed = p.inbound?.allowed !== false;
  return (
    <div className="t3-card teams-form" role="group" aria-label={t("teamsPost.askTitle")}>
      <h3 className="t3-label">{t("teamsPost.askTitle")}</h3>
      <Info short text={t("teamsPost.askLead")} more={t("teamsPost.askLeadMore")} />
      {!allowed && <p className="hint err" role="note">{t("teamsPost.askErrPolicy")}</p>}
      <div className="teams-state">
        <span className="t3-label">{t("teamsPost.askCallback")}</span>
        {p.inbound?.callbackUrl ? (
          <>
            <span className="t3-data teams-callback">{p.inbound.callbackUrl}</span>
            <CopyButton text={p.inbound.callbackUrl} />
          </>
        ) : (
          <Missing text={t("teamsPost.askNoAddress")}><GoTo view="connections" section="web">{t("fix.openRemote")}</GoTo></Missing>
        )}
      </div>
      {p.inbound?.callbackUrl && !p.inbound.listening && <Missing text={t("teamsPost.askNotListening")}><GoTo view="connections" section="web">{t("fix.openRemote")}</GoTo></Missing>}
      <div className="teams-state">
        <span className="t3-label">{t("teamsPost.askKey")}</span>
        {entry ? (
          <span className="t3-status t3-status--ok">{t("teamsPost.askKeySet", { date: formatDate(entry.setAt, lang) })}</span>
        ) : (
          <span className="t3-status t3-status--ring">{t("teamsPost.askKeyNotSet")}</span>
        )}
      </div>
      <label className="t3-field">
        <span className="t3-label">{entry ? t("teamsPost.askReplaceKey") : t("teamsPost.askPasteKey")}</span>
        <input
          className="t3-input t3-data" type="password" autoComplete="off" spellCheck={false} value={p.keyText} disabled={!allowed || p.busy}
          aria-label={t("teamsPost.askKey")} onChange={(e) => p.onKey(e.target.value)}
        />
      </label>
      <div className="teams-actions">
        <button type="button" className="t3-btn t3-btn--sm" disabled={!allowed || p.busy || !p.keyText.trim()} onClick={p.onSave}>{t("teamsPost.askSave")}</button>
        {entry && <ConfirmRemove name={t("teamsPost.askKeyName")} disabled={p.busy} onRemove={p.onRemove} />}
      </div>
      {!p.hasUrl && <p className="t3-faint hint">{t("teamsPost.askNeedsUrl")}</p>}
      <p className="t3-faint hint">{p.persistence === "keychain" ? t("teamsPost.askKept") : t("teamsPost.askKeptBrowser")}</p>
      {p.note && <p className="t3-faint hint" role="status">{p.note}</p>}
      {p.error && <p className="hint err" role="alert">{p.error}</p>}
    </div>
  );
}

/** Saves (or with null removes) a project's outgoing-webhook key: the Core checks it and keeps it. */
export async function saveTeamsKey(core: Pick<CoreClient, "call">, t: T, projectId: string, key: string | null): Promise<string> {
  const r = await core.call("notify.teams.setOutgoing", { projectId, key });
  if (!r.ok) throw new Error(t(KEY_REFUSAL[r.reason]));
  return key === null ? t("teamsPost.askRemoved") : t("teamsPost.askSaved");
}

/** Connections → Teams. */
export function TeamsPanel() {
  const t = useT();
  const lang = useLang();
  const core = useCore();
  const policy = usePolicy();
  const [projects, setProjects] = useState<Project[]>([]);
  const [status, setStatus] = useState<TeamsStatus>();
  const [projectId, setProjectId] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmTest, setConfirmTest] = useState(false);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [inbound, setInbound] = useState<TeamsInboundStatus>();
  const [keyText, setKeyText] = useState("");
  const [askNote, setAskNote] = useState<string>();
  const [askError, setAskError] = useState<string>();
  const load = useCallback(() => {
    void core.call("notify.teams.status", {}).then(setStatus).catch((e: Error) => setError(e.message));
    void core.call("notify.teams.inbound", {}).then(setInbound).catch(() => {});
  }, [core]);
  useEffect(() => {
    load();
    void core.call("project.list", {}).then((list) => {
      setProjects(list);
      setProjectId((x) => x || list[0]?.id || "");
    }).catch(() => {});
  }, [core, load]);
  const act = async (fn: () => Promise<string | undefined>) => {
    setBusy(true);
    setNote(undefined);
    setError(undefined);
    try {
      const msg = await fn();
      if (msg) setNote(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      load();
    }
  };
  const save = () => void act(async () => {
    const r = await saveTeamsUrl(core, projectId, url);
    if (!r.ok) throw new Error(refusalText(t, r));
    setUrl("");
    return t("teamsPost.saved");
  });
  const remove = () => void act(async () => {
    await saveTeamsUrl(core, projectId, null);
    return t("teamsPost.removed");
  });
  const approvalCards = (on: boolean) => void act(async () => {
    const r = await core.call("notify.teams.options", { projectId, approvalCards: on });
    if (!r.ok) throw new Error(refusalText(t, r));
    return undefined;
  });
  const ask = (key: string | null) => {
    setBusy(true);
    setAskNote(undefined);
    setAskError(undefined);
    saveTeamsKey(core, t, projectId, key)
      .then((msg) => {
        setKeyText("");
        setAskNote(msg);
      }, (e: Error) => setAskError(e.message))
      .finally(() => {
        setBusy(false);
        load();
      });
  };
  const test = (yes: boolean) => {
    setConfirmTest(false);
    if (!yes) return;
    void act(async () => {
      const r = await core.call("notify.teams.test", { projectId, lang, confirm: true });
      if (!r.ok) throw new Error(refusalText(t, r));
      return t("teamsPost.testSent");
    });
  };
  return (
    <>
      <PolicyNote state={policy} show={policy?.policy.teamsPosts === "off"}>{t("teamsPost.errPolicy")}</PolicyNote>
      <TeamsPanelView
        projects={projects} {...(status ? { status } : {})} projectId={projectId} url={url} busy={busy} confirmTest={confirmTest}
        {...(note ? { note } : {})} {...(error ? { error } : {})}
        onProject={(id) => { setProjectId(id); setUrl(""); setNote(undefined); setError(undefined); setConfirmTest(false); setKeyText(""); setAskNote(undefined); setAskError(undefined); }}
        onUrl={setUrl} onSave={save} onRemove={remove} onTest={() => setConfirmTest(true)} onConfirmTest={test} onApprovalCards={approvalCards}
      />
      {projects.length > 0 && projectId && (
        <TeamsQuestionsView
          projectId={projectId} {...(inbound ? { inbound } : {})} hasUrl={!!status?.webhooks.some((w) => w.projectId === projectId)}
          {...(status ? { persistence: status.persistence } : {})} keyText={keyText} busy={busy}
          {...(askNote ? { note: askNote } : {})} {...(askError ? { error: askError } : {})}
          onKey={setKeyText} onSave={() => ask(keyText)} onRemove={() => ask(null)}
        />
      )}
    </>
  );
}

export interface TeamsPostDialogViewProps {
  /** The card's text from notify.teams.preview; undefined while it loads. */
  preview?: NotifyResults["notify.teams.preview"];
  busy?: boolean;
  result?: TeamsResult;
  error?: string;
  onPost: () => void;
  onClose: () => void;
}

/** The confirm dialog's content: where it goes, the card text, then Post card / Cancel. */
export function TeamsPostDialogBody({ preview, busy, result, error, onPost, onClose }: TeamsPostDialogViewProps) {
  const t = useT();
  const noUrl = preview && !preview.host;
  const shownError = error ?? (result && !result.ok ? refusalText(t, result) : noUrl ? t("teamsPost.errNoUrl") : undefined);
  const done = result?.ok === true;
  return (
    <div className="proj-dialog-form">
      <div className="proj-dialog-head">
        <h2 id="teams-dialog-title" className="t3-title">{t("teamsPost.postTitle")}</h2>
      </div>
      <div className="proj-dialog-body">
        {!preview && !error && <p className="t3-muted">{t("common.loading")}</p>}
        {preview?.host && <p className="t3-muted">{t.rich("teamsPost.postLead", { host: <span className="t3-data">{preview.host}</span> })}</p>}
        {preview && <pre className="teams-preview" aria-label={t("teamsPost.preview")}>{preview.text}</pre>}
        {preview && <p className="t3-faint hint t3-data">{t("teamsPost.size", { kb: (preview.bytes / 1024).toFixed(1) })}</p>}
      </div>
      {shownError ? <p className="hint err proj-dialog-error" role="alert">{shownError}</p> : done ? <p className="hint proj-dialog-error" role="status">{t("teamsPost.posted")}</p> : null}
      <div className="proj-dialog-foot">
        {!done && <button type="button" className="t3-btn t3-btn--primary" disabled={busy || !preview?.host} onClick={onPost}>{busy ? "…" : t("teamsPost.postConfirm")}</button>}
        <button type="button" className="t3-btn t3-btn--ghost" disabled={busy} onClick={onClose}>{done ? t("common.close") : t("common.cancel")}</button>
      </div>
    </div>
  );
}

/** "Post to Teams": a quiet button that opens the confirm dialog with the card's text. Nothing is sent before "Post card". */
export function PostToTeamsButton({ projectId, source }: { projectId: string; source: TeamsPostSource }) {
  const t = useT();
  const lang = useLang();
  const core = useCore();
  const [open, setOpen] = useState(false);
  const lock = useRoleLock("postToTeams");
  const [preview, setPreview] = useState<NotifyResults["notify.teams.preview"]>();
  const [result, setResult] = useState<TeamsResult>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const key = JSON.stringify(source);
  useEffect(() => {
    if (!open) return;
    const d = dialog.current;
    if (d && !d.open && typeof d.showModal === "function") d.showModal();
    setPreview(undefined);
    setResult(undefined);
    setError(undefined);
    void core.call("notify.teams.preview", { projectId, source, lang }).then(setPreview, (e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, core, projectId, key, lang]);
  const close = () => {
    dialog.current?.close();
    setOpen(false);
  };
  const post = () => {
    setBusy(true);
    setError(undefined);
    core.call("notify.teams.post", { projectId, source, lang, confirm: true }).then(setResult, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return (
    <>
      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" title={t("teamsPost.postHint")} disabled={!!lock} onClick={() => setOpen(true)}>
        <T3Icon name="chat" />
        {t("teamsPost.post")}
      </button>
      <LockText lock={lock} />
      {open && (
        <dialog ref={dialog} className="proj-dialog" aria-labelledby="teams-dialog-title" onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
          <TeamsPostDialogBody {...(preview ? { preview } : {})} busy={busy} {...(result ? { result } : {})} {...(error ? { error } : {})} onPost={post} onClose={close} />
        </dialog>
      )}
    </>
  );
}

/** The row of Settings → Network calls: Teams posts and the hosts set now. */
export function TeamsNetworkRow() {
  const t = useT();
  const core = useCore();
  const [status, setStatus] = useState<TeamsStatus>();
  useEffect(() => {
    void core.call("notify.teams.status", {}).then(setStatus).catch(() => {});
  }, [core]);
  const [inbound, setInbound] = useState<TeamsInboundStatus>();
  useEffect(() => {
    void core.call("notify.teams.inbound", {}).then(setInbound).catch(() => {});
  }, [core]);
  const hosts = [...new Set(status?.webhooks.map((w) => w.host) ?? [])];
  return (
    <>
      <tr>
        <td>{t("teamsPost.netRow")}</td>
        <td className="t3-muted">{t("teamsPost.netTo")}</td>
        <td className="t3-muted">{t("teamsPost.netWhen")}</td>
        <td>{hosts.length ? <ul className="net-list">{hosts.map((h) => <li key={h}><span className="t3-data t3-faint">{h}</span> <span className="t3-tag">{t("common.cloud")}</span></li>)}</ul> : <span className="t3-faint">{t("common.none")}</span>}</td>
      </tr>
      {!!inbound?.outgoing.length && (
        <tr>
          <td>{t("teamsPost.askNetRow")}</td>
          <td className="t3-muted">{t("teamsPost.askNetTo")}</td>
          <td className="t3-muted">{t("teamsPost.askNetWhen")}</td>
          <td>{inbound.callbackUrl ? <span className="t3-data t3-faint">{inbound.callbackUrl}</span> : <span className="t3-faint">{t("common.none")}</span>}</td>
        </tr>
      )}
    </>
  );
}
