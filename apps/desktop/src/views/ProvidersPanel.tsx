import { CLOUD_PROVIDER_KINDS, KEY_PROVIDER_KINDS, KEY_PROVIDERS, MAX_CONCURRENT_LIMIT, isLocalWhere, parseServerUrl, EMPTY_FALLBACK } from "@t3lab/protocol";
import type { PerfStats, CloudProviderKind, FallbackSettings, HealthResult, KeyProviderKind, ModelInfo, ProviderAccount, QueueInfo, Results } from "@t3lab/protocol";
import { useCallback, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { CoreClient } from "../core/client";
import { usePolicy } from "../core/policy";
import { keysKept, keychain, serverKeyHint } from "../core/secrets";
import { AppStateContext } from "../core/appState";
import { useCore } from "../core/useCore";
import { useActiveInterval, useViewActive } from "../core/viewActive";
import { useT, t, type MessageKey } from "../i18n";
import { whereLabel } from "../i18n/labels";
import { BimEvalBadges } from "./BimEvalBadges";
import { CloudProviderForm } from "./CloudProviderForm";
import { DisplayName } from "./DisplayName";
import { UsedBlock, ownModels, usedFor } from "./UsedBlock";
import { FallbackForm, ProjectConsents, fallbackSummary } from "./FallbackSettings";
import { FindLocalServers } from "./FindLocalServers";
import { KeyProviderDetail } from "./KeyProviders";
import { APP_PREFIX, CLI_ENTRY, type OtherAppsPart } from "./OtherApps";
import { PROVIDER_FOCUS_EVENT, clearProviderFocus, peekProviderFocus } from "./providerFocus";
import { APP_LOGO, APP_VENDOR, CLOUD_LOGO, CLOUD_VENDOR, KEY_LOGO, KEY_VENDOR, KIND_ICON, SERVER_LOGO, KIND_ORDER, VENDOR_ORDER, type EntryKind, type VendorId } from "./providerVendors";
import { StatusLine, type ListDetailGroup, type ListDetailItem } from "./ListDetail";
import { RowList } from "./RowList";
import { PolicyNote } from "./PolicyNote";
import { Details, Info } from "./Sections";
import { accountStatus } from "./connStatus";
import { ConfirmRemove } from "./ConfirmRemove";

const CRED: Record<ProviderAccount["credential"], MessageKey> = {
  env: "conn.credEnv",
  keychain: "conn.credKeychain",
  local: "conn.credLocal",
  none: "conn.credNone",
  session: "conn.credSession",
};

function signIn(a: ProviderAccount): string {
  if (a.custom && a.credential === "env") return t("conn.keyFrom", { ref: a.keyRef ?? "" });
  if (a.kind === "mock") return t("conn.builtInNoKey");
  return t(CRED[a.credential]);
}

function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
}

/** Local or cloud, where it runs and the host, so the user sees where prompts go. */
function RunsOn({ a }: { a: ProviderAccount }) {
  const t = useT();
  if (!a.where) return null;
  const host = hostOf(a.baseUrl);
  return (
    <span className="runs-on">
      <span className="t3-tag">{isLocalWhere(a.where) ? t("common.local") : t("common.cloud")}</span>
      <span className="t3-muted">{whereLabel(a.where)}</span>
      {host && <span className="t3-data t3-faint">{host}</span>}
    </span>
  );
}

/** "Add a model server" form (docs/architecture.md 4.5). Nothing is called until the user presses Test. */
function AddServer({ core, onAdded, onClose }: { core: CoreClient; onAdded: (a: ProviderAccount) => void; onClose: () => void }) {
  const t = useT();
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [override, setOverride] = useState<"" | "lan" | "cloud">("");
  const [test, setTest] = useState<HealthResult | "checking">();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const parsed = url.trim() ? parseServerUrl(url) : undefined;
  const where = parsed?.ok ? (parsed.value.where === "this-pc" ? "this-pc" : override || parsed.value.where) : undefined;
  const apiKey = key.trim() ? { apiKey: key } : {};

  const runTest = async () => {
    setTest("checking");
    const r = await core.call("provider.testServer", { baseUrl: url, ...apiKey }).catch((e: Error) => ({ ok: false, detail: e.message }));
    setTest(r);
  };
  const add = async () => {
    if (!parsed?.ok) return;
    setBusy(true);
    setError(undefined);
    try {
      const a = await core.call("provider.addServer", { label: label.trim() || parsed.value.host, baseUrl: url, ...apiKey, ...(override && where !== "this-pc" ? { where: override } : {}) });
      // In the desktop app the key also goes to the OS keychain, so it is there after a restart.
      const kc = keychain();
      if (kc && key.trim() && a.keyRef) {
        try {
          await kc.set(a.keyRef, key.trim());
        } catch (e) {
          setError(t("conn.keychainFail", { error: e instanceof Error ? e.message : String(e) }));
          setBusy(false);
          return;
        }
      }
      onAdded(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="server-form t3-card">
      <label className="t3-field">
        <span className="t3-label">{t("common.name")}<Info text={t("conn.addLead")} /></span>
        <input className="t3-input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t("conn.namePh")} maxLength={80} />
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("conn.address")}<Info text={t("conn.baseUrlHint")} /></span>
        <input
          className="t3-input t3-data"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setTest(undefined);
          }}
          placeholder="http://192.168.1.20:8000/v1"
          spellCheck={false}
        />
        {parsed && !parsed.ok && <span className="hint err" role="alert">{parsed.error}</span>}
        {parsed?.ok && where && (
          <span className="t3-faint hint">
            {t("conn.runsOnLine", { where: whereLabel(where), host: parsed.value.host })} {isLocalWhere(where) ? t("conn.countsLocal") : t("conn.countsCloud")}
          </span>
        )}
      </label>
      {parsed?.ok && parsed.value.where !== "this-pc" && (
        <label className="t3-field">
          <span className="t3-label">{t("conn.whereRuns")}</span>
          <select className="t3-select" value={override} onChange={(e) => setOverride(e.target.value as "" | "lan" | "cloud")}>
            <option value="">{t("conn.fromAddress", { where: whereLabel(parsed.value.where) })}</option>
            <option value="lan">{t("conn.officeLocal")}</option>
            <option value="cloud">{t("common.cloud")}</option>
          </select>
        </label>
      )}
      <label className="t3-field">
        <span className="t3-label">{t("conn.keyOpt")}</span>
        <input className="t3-input t3-data" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t("conn.keyPh")} />
        <span className="t3-faint hint">{serverKeyHint(keysKept())}</span>
      </label>
      {test && (
        <div>
          {test === "checking" ? (
            <span className="t3-status t3-status--run">{t("conn.testing")}</span>
          ) : (
            <span className={`t3-status ${test.ok ? "t3-status--ok" : "t3-status--err"}`}>{test.detail ?? (test.ok ? t("conn.connected") : t("common.failed"))}</span>
          )}
        </div>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void add()} disabled={!parsed?.ok || busy}>{t("conn.addServerBtn")}</button>
        <button className="t3-btn t3-btn--sm" onClick={() => void runTest()} disabled={!parsed?.ok || test === "checking"}>{t("common.test")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/** Queue of a local server (4.5): what runs and waits now, and the editable max concurrent requests. */
function QueueCell({ q, label, onSet }: { q: QueueInfo; label: string; onSet: (n: number) => void }) {
  const t = useT();
  const [draft, setDraft] = useState(String(q.maxConcurrent));
  useEffect(() => setDraft(String(q.maxConcurrent)), [q.maxConcurrent]);
  const save = () => {
    const n = Math.round(Number(draft));
    if (n >= 1 && n <= MAX_CONCURRENT_LIMIT && n !== q.maxConcurrent) onSet(n);
    else setDraft(String(q.maxConcurrent));
  };
  return (
    <span className="queue-cell">
      <span className={`t3-status ${q.running ? "t3-status--run" : "t3-status--ring"}`}>
        {t("conn.qRunning", { n: q.running })}{q.waiting ? `, ${t("conn.qWaiting", { n: q.waiting })}` : ""}
      </span>
      <span className="guard-num">
        <input
          className="t3-input t3-data" type="number" min={1} max={MAX_CONCURRENT_LIMIT} aria-label={t("conn.maxFor", { label })} title={t("conn.max")}
          value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()}
        />
        <span className="t3-faint">{t("conn.atOnce")}</span>
      </span>
    </span>
  );
}

// ---- Pure helpers (tested) -------------------------------------------------------------------

/** What the Core says for the three groups of the list (Appendix H-2). */
export interface ProviderGroups {
  /** Claude, OpenAI and Gemini: always listed, with or without a key. */
  keys: KeyProviderKind[];
  /** Ollama, the mock, and the servers the user added. */
  servers: ProviderAccount[];
  /** Amazon Bedrock, Vertex AI and Azure OpenAI: always listed, with or without a connection. */
  cloud: CloudProviderKind[];
}

export function providerGroups(accounts: ProviderAccount[]): ProviderGroups {
  const fixed = new Set<string>([...KEY_PROVIDER_KINDS, ...CLOUD_PROVIDER_KINDS]);
  return { keys: [...KEY_PROVIDER_KINDS], servers: accounts.filter((a) => !fixed.has(a.id)), cloud: [...CLOUD_PROVIDER_KINDS] };
}

/** "Checked just now" for a minute, then "Checked 14:32" (Appendix H-5). */
export function checkedLabel(at: number, now: number, t: (k: "prov.checkedNow" | "prov.checkedAt", p?: Record<string, string>) => string): string {
  if (now - at < 60_000) return t("prov.checkedNow");
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return t("prov.checkedAt", { time: hm });
}

/** Runs `work` for every item, at most `limit` at a time. Never rejects: `work` handles its own errors. */
export async function runLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await work(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/** One check: `provider.health`, then the model list when it answered. */
export async function checkAccount(
  core: Pick<CoreClient, "call">,
  id: string,
  put: { health: (r: HealthResult | "checking") => void; models: (m: ModelInfo[]) => void },
): Promise<void> {
  put.health("checking");
  const r = await core.call("provider.health", { accountId: id }).catch((e: Error) => ({ ok: false, detail: e.message }));
  put.health(r);
  if (r.ok) await core.call("provider.models", { accountId: id }).then(put.models).catch(() => {});
}

/** The most accounts "Check all" asks at once. */
export const CHECK_ALL_LIMIT = 4;

// ---- The panel -------------------------------------------------------------------------------

/** Live status: how often every account is checked again while the page is on screen. */
const LIVE_CHECK_MS = 120_000;
const ADD_SERVER = "+server";
const ADD_CLOUD = "+cloud";
const ADD_FIND = "+find";

export interface ProvidersPanelProps {
  accounts: ProviderAccount[];
  setAccounts: Dispatch<SetStateAction<ProviderAccount[]>>;
  /** `core.info`: the PC's name for the caption, and the "servers not loaded" notice. */
  info?: Pick<Results["core.info"], "hostName" | "accountsError"> | undefined;
  /** More entries for the same list (the other apps that use T3Lab), with their own detail panes. */
  more?: OtherAppsPart;
}

/**
 * Connections → Providers as list + detail (Appendix H.3, H.4): API keys, local and own servers
 * and cloud accounts on the left; status, key, queue, fallback and settings of the selected one on
 * the right. Opening the page starts no check: "Check all" and each "Check" are clicks.
 */
export function ProvidersPanel({ accounts, setAccounts, info, more }: ProvidersPanelProps) {
  const t = useT();
  const core = useCore();
  const policy = usePolicy();
  const pol = policy?.policy;
  const [health, setHealth] = useState<Record<string, HealthResult | "checking">>({});
  const [models, setModels] = useState<Record<string, ModelInfo[]>>({});
  const [queues, setQueues] = useState<Record<string, QueueInfo>>({});
  const [fallback, setFallback] = useState<FallbackSettings>(EMPTY_FALLBACK);
  const [editingFallback, setEditingFallback] = useState<string>();
  const [adding, setAdding] = useState<typeof ADD_SERVER | typeof ADD_CLOUD | typeof ADD_FIND>();
  const [menu, setMenu] = useState(false);
  const [open, setOpen] = useState<string>();
  const [checkedAt, setCheckedAt] = useState<number>();
  const [now, setNow] = useState(() => Date.now());
  const app = useContext(AppStateContext);
  const [stats, setStats] = useState<PerfStats>();
  /** The account a link asked for (requestProviderFocus), until its row has opened. */
  const [focus, setFocus] = useState<string | undefined>(peekProviderFocus);
  const [reveal, setReveal] = useState<{ id: string }>();
  const listText = (v: string[]) => (v.length ? v.join(", ") : t("policy.nothing"));

  const loadFallback = useCallback(() => void core.call("fallback.get", {}).then(setFallback, () => {}), [core]);
  useEffect(loadFallback, [loadFallback]);

  // The queues change while chats run; a local call, so polling while the page is open is cheap.
  // It skips hidden windows and a hidden view, and re-renders only when a queue changed.
  const active = useViewActive();
  useEffect(() => {
    if (!active) return;
    let last = "";
    const load = () => {
      if (document.hidden) return;
      core.call("queue.list", {}).then((l) => {
        const key = JSON.stringify(l);
        if (key === last) return;
        last = key;
        setQueues(Object.fromEntries(l.map((q) => [q.accountId, q])));
      }).catch(() => {});
    };
    load();
    const timer = setInterval(load, 1500);
    return () => clearInterval(timer);
  }, [core, active]);

  // Our own use numbers of the last 30 days, for "Used in 30 days".
  useEffect(() => {
    if (active) void core.call("perf.stats", { days: 30 }).then(setStats, () => {});
  }, [core, active]);

  // "Checked just now" turns into "Checked 14:32" without a click.
  useEffect(() => {
    if (checkedAt !== undefined) setNow(Date.now());
  }, [checkedAt]);
  useActiveInterval(() => setNow(Date.now()), 15_000, checkedAt !== undefined);

  const put = (id: string) => ({
    health: (r: HealthResult | "checking") => setHealth((h) => ({ ...h, [id]: r })),
    models: (m: ModelInfo[]) => setModels((x) => ({ ...x, [id]: m })),
  });
  const check = (id: string) => checkAccount(core, id, put(id));
  const checking = Object.values(health).includes("checking");
  const checkAll = () => {
    const ids = accounts.map((a) => a.id);
    void runLimited(ids, CHECK_ALL_LIMIT, check).then(() => setCheckedAt(Date.now()));
  };

  // Live status: every account is checked when the page shows and every 2 minutes while it is on
  // screen (and the window is), so each row's dot is current without a click. A local call per
  // account: the Core asks the server for its models (the same as Check all).
  const accountIds = accounts.map((a) => a.id).join("\n");
  useEffect(() => {
    if (active && accountIds) checkAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- check again only when the accounts or the visibility change
  }, [active, accountIds]);
  useActiveInterval(() => {
    if (!document.hidden && !checking) checkAll();
  }, LIVE_CHECK_MS, !!accountIds);

  const setMax = (accountId: string, maxConcurrent: number) =>
    void core.call("queue.set", { accountId, maxConcurrent }).then((q) => setQueues((x) => ({ ...x, [q.accountId]: q }))).catch(() => {});
  const removeServer = async (id: string) => {
    const keyRef = accounts.find((a) => a.id === id)?.keyRef;
    await core.call("provider.removeServer", { accountId: id }).catch(() => {});
    // Its key leaves the keychain with it.
    if (keyRef) await keychain()?.remove(keyRef).catch(() => {});
    core.call("providers.list", {}).then(setAccounts).catch(() => {});
  };
  const onKeyChange = (x: ProviderAccount | { removed: string }) => {
    setAccounts((list) => ("removed" in x ? list.filter((a) => a.id !== x.removed) : [...list.filter((a) => a.id !== x.id), x]));
    if ("removed" in x) setHealth(({ [x.removed]: _, ...rest }) => rest);
  };

  // ---- the list
  const groups = providerGroups(accounts);
  const byId = (id: string) => accounts.find((a) => a.id === id);
  const status = (id: string, hasKey: boolean) => <StatusLine status={accountStatus(health[id], models[id]?.length, hasKey)} />;
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  // Every entry with its vendor and kind; the list groups them by vendor (Claude: API key, desktop
  // app, CLI…), and a tag beside each name says what it is.
  type Entry = ListDetailItem & { vendor: VendorId; k: EntryKind };
  const entry = (vendor: VendorId, k: EntryKind, item: Omit<ListDetailItem, "icon" | "kind">): Entry =>
    ({ ...item, vendor, k, icon: KIND_ICON[k], kind: t(`prov.kind${cap(k)}` as MessageKey) });
  const entries: Entry[] = [
    ...groups.keys.map((kind) => {
      const label = byId(kind)?.label;
      const title = label && label !== KEY_PROVIDERS[kind].label ? label : t(`prov.keyTitle${cap(kind)}` as MessageKey);
      return entry(KEY_VENDOR[kind], "api", { id: kind, title, logo: KEY_LOGO[kind], status: status(kind, !!byId(kind)) });
    }),
    ...groups.cloud.map((kind) => {
      const a = byId(kind);
      return entry(CLOUD_VENDOR[kind], "cloud", {
        id: kind,
        title: a?.label ?? t(`cloud.${kind}`),
        logo: CLOUD_LOGO[kind],
        status: a ? status(kind, true) : <span className="t3-status t3-status--ring">{t("prov.notSetUp")}</span>,
      });
    }),
    ...groups.servers.map((a) => {
      const logo = SERVER_LOGO[a.kind];
      return entry("local", "server", { id: a.id, title: a.label, ...(logo ? { logo } : {}), status: status(a.id, true) });
    }),
    ...(more?.group.items ?? []).map((i) => {
      const appId = i.id.slice(APP_PREFIX.length) as keyof typeof APP_VENDOR;
      const app = i.id === CLI_ENTRY ? undefined : APP_VENDOR[appId];
      const logo = i.id === CLI_ENTRY ? undefined : APP_LOGO[appId];
      return entry(app?.vendor ?? "other", app?.kind ?? "cli", { id: i.id, title: i.title, ...(logo ? { logo } : {}), status: i.status });
    }),
  ];
  const vendorGroups: ListDetailGroup[] = VENDOR_ORDER.map((v) => ({
    id: v,
    label: t(`prov.vendor${cap(v)}` as MessageKey),
    items: entries.filter((e) => e.vendor === v).sort((a, b) => Number(a.id === CLI_ENTRY) - Number(b.id === CLI_ENTRY) || KIND_ORDER[a.k] - KIND_ORDER[b.k]).map(({ vendor: _v, k: _k, ...item }) => item),
  }));
  const adder: ListDetailGroup[] =
    adding === ADD_SERVER
      ? [{ id: "new", label: t("prov.groupNew"), items: [{ id: ADD_SERVER, title: t("conn.addServer"), icon: "server", status: <span className="t3-faint">{t("conn.address")}</span> }] }]
      : adding === ADD_CLOUD
        ? [{ id: "new", label: t("prov.groupNew"), items: [{ id: ADD_CLOUD, title: t("prov.addCloud"), icon: "cloud", status: <span className="t3-faint">{t("cloud.configure")}</span> }] }]
        : adding === ADD_FIND
          ? [{ id: "new", label: t("prov.groupNew"), items: [{ id: ADD_FIND, title: t("find.title"), icon: "search", status: <span className="t3-faint">{t("find.thisPc")}</span> }] }]
          : [];
  const listGroups: ListDetailGroup[] = [
    ...vendorGroups,
    ...adder,
  ].filter((g) => g.items.length);
  // The row whose settings are open under it (double-click, Enter or its arrow); a form being
  // added ("+ Add") is open by itself.
  const ids = listGroups.flatMap((g) => g.items.map((i) => i.id));
  const selected = adding ?? (open && ids.includes(open) ? open : undefined);
  const pick = (id: string) => setOpen(id);

  useEffect(() => {
    const on = (e: Event) => setFocus((e as CustomEvent<string>).detail);
    window.addEventListener(PROVIDER_FOCUS_EVENT, on);
    return () => window.removeEventListener(PROVIDER_FOCUS_EVENT, on);
  }, []);
  // A link asked for an account: its row opens once it is listed. Dropped when the accounts are in
  // and there is no such row.
  const listed = !!focus && ids.includes(focus);
  useEffect(() => {
    if (!focus || !active || (!listed && !accounts.length)) return;
    if (listed) {
      setAdding(undefined);
      setEditingFallback(undefined);
      setOpen(focus);
      setReveal({ id: focus });
    }
    setFocus(undefined);
    clearProviderFocus();
  }, [focus, active, listed, accounts.length]);
  // Also for a row that was open already: bring it into view, the cursor in its key field.
  useEffect(() => {
    if (!reveal || typeof document === "undefined") return;
    const row = Array.from(document.querySelectorAll?.<HTMLElement>("li[data-rl-id]") ?? []).find((li) => li.dataset.rlId === reveal.id);
    row?.scrollIntoView?.({ block: "nearest" });
    row?.querySelector<HTMLInputElement>(".key-form input")?.focus();
  }, [reveal]);
  const toggle = (id: string | undefined) => {
    if (id !== adding) setAdding(undefined);
    setEditingFallback(undefined);
    setOpen(id);
  };

  // ---- the detail
  const row = (label: ReactNode, value: ReactNode) => (
    <div className="prov-row"><dt className="t3-label">{label}</dt><dd>{value}</dd></div>
  );

  const renamed = (r: ProviderAccount) => setAccounts((list) => list.map((x) => (x.id === r.id ? r : x)));

  const accountDetail = (a: ProviderAccount) => {
    const fb = fallback.accounts[a.id];
    const q = queues[a.id];
    const h = health[a.id];
    return (
      <>
        <dl className="prov-rows">
          {row(t("prov.status"), (
            <span className="prov-status">
              <StatusLine status={accountStatus(h, models[a.id]?.length, true)} />
              <button className="t3-btn t3-btn--sm prov-check" onClick={() => void check(a.id)} disabled={h === "checking"}>{t("conn.checkConn")}</button>
            </span>
          ))}
          <DisplayName key={`${a.id}:${a.label}`} account={a} onRenamed={renamed} />
          {a.where && row(t("conn.runsOn"), <RunsOn a={a} />)}
          {row(t("prov.keyRow"), <span className="t3-muted">{signIn(a)}</span>)}
        </dl>
        {q && (
          <section className="prov-group" aria-label={t("conn.queue")}>
            <h3 className="t3-label">{t("conn.queue")}</h3>
            <QueueCell q={q} label={a.label} onSet={(m) => setMax(a.id, m)} />
          </section>
        )}
        <section className="prov-group" aria-label={t("run.fallback")}>
          <h3 className="t3-label">{t("run.fallback")}</h3>
          <div className="conn-line">
            <span className={fb?.list.length ? "" : "t3-faint"}>{fallbackSummary(fb, accounts)}</span>
            {!!fb?.queueWaitMs && <span className="t3-faint t3-data"> {t("conn.afterQueue", { s: Math.round(fb.queueWaitMs / 1000) })}</span>}
          </div>
          {editingFallback === a.id ? (
            <FallbackForm key={a.id} account={a} accounts={accounts} entry={fb} hasQueue={!!q}
              onClose={() => setEditingFallback(undefined)}
              onSaved={() => {
                setEditingFallback(undefined);
                loadFallback();
              }} />
          ) : (
            <div className="row-actions">
              <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={false} onClick={() => setEditingFallback(a.id)}>{t("conn.setFallback")}</button>
            </div>
          )}
        </section>
        <UsedBlock used={usedFor(stats?.models, ownModels(a.id, models))} {...(app ? { onOpenImprove: () => app.setView("improve") } : {})} />
      </>
    );
  };

  /** Remove a server the user added: asks once, like every Remove in Connections (ConfirmRemove). */
  const removeButton = (a: ProviderAccount) => <ConfirmRemove key={a.id} name={a.label} onRemove={() => void removeServer(a.id)} />;

  const detail = (): ReactNode => {
    const other = more?.detail(selected);
    if (other !== undefined) return other;
    if (selected === ADD_SERVER) {
      return (
        <AddServer core={core} onClose={() => setAdding(undefined)}
          onAdded={(a) => {
            setAdding(undefined);
            setAccounts((x) => [...x, a]);
            pick(a.id);
          }} />
      );
    }
    if (selected === ADD_CLOUD) return <CloudProviderForm />;
    if (selected === ADD_FIND) {
      return (
        <FindLocalServers core={core}
          onAdded={(a) => setAccounts((x) => [...x, a])}
          onOpen={(id) => {
            setAdding(undefined);
            pick(id);
          }} />
      );
    }
    const keyKind = KEY_PROVIDER_KINDS.find((k) => k === selected);
    if (keyKind) {
      const a = byId(keyKind);
      return (
        <>
          {a && accountDetail(a)}
          <section className="prov-group" aria-label={t("prov.keyRow")}>
            <h3 className="t3-label">{t("prov.keyRow")}<Info text={t("keys.lead")} more={t("keys.noSignIn")} /></h3>
            <KeyProviderDetail kind={keyKind} connected={!!a} onChange={onKeyChange} />
          </section>
        </>
      );
    }
    const cloudKind = CLOUD_PROVIDER_KINDS.find((k) => k === selected);
    if (cloudKind) {
      const a = byId(cloudKind);
      const form = <CloudProviderForm key={cloudKind} only={cloudKind} />;
      return (
        <>
          {a ? accountDetail(a) : <dl className="prov-rows">{row(t("prov.status"), <span className="t3-status t3-status--ring">{t("prov.notSetUp")}</span>)}</dl>}
          {a ? <Details summary={t("prov.settings")}>{form}</Details> : form}
        </>
      );
    }
    const a = selected ? byId(selected) : undefined;
    if (!a) return null;
    return (
      <>
        {a.custom && <div className="prov-head-actions">{removeButton(a)}</div>}
        {accountDetail(a)}
      </>
    );
  };

  const footer = (
    <div className="prov-add">
      <button className="t3-btn t3-btn--sm" aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
        <i className="codicon codicon-add" aria-hidden="true" /> {t("prov.add")}
      </button>
      {menu && (
        <div className="prov-menu t3-card" role="group" aria-label={t("prov.add")}>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => (setMenu(false), setAdding(ADD_SERVER))}>{t("conn.addServer")}</button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => (setMenu(false), setAdding(ADD_CLOUD))}>{t("prov.addCloud")}</button>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => (setMenu(false), setAdding(ADD_FIND))}>{t("find.title")}</button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <PolicyNote state={policy} show={!!pol?.cloudProviders && pol.cloudProviders !== "on"}>
        {pol?.cloudProviders === "off" ? t("policy.cloudOff") : Array.isArray(pol?.cloudProviders) ? t("policy.cloudOnly", { list: listText(pol.cloudProviders) }) : null}
      </PolicyNote>
      <PolicyNote state={policy} show={pol?.cloudFallback === "off" && pol.cloudProviders !== "off"}>{t("policy.fallbackOff")}</PolicyNote>
      {info?.accountsError && (
        <div className="run-error notice server-notice" role="alert"><b>{t("conn.serversNotLoaded")}</b> {info.accountsError}</div>
      )}
      <div className="prov-top">
        <div className="prov-pc" title={info?.hostName ? t("prov.forThisPc", { name: info.hostName }) : undefined}><span className="t3-label">{t("conn.providers")}<Info text={t("nav.providersLead")} more={t.rich("conn.lead", { env: <span className="t3-data">.env</span> })} /></span></div>
        <span className="prov-checkall">
          {checkedAt !== undefined && <span className="t3-faint">{checkedLabel(checkedAt, now, t)}</span>}
          <button className="t3-btn t3-btn--sm" onClick={checkAll} disabled={checking || !accounts.length}>{t("prov.checkAll")}</button>
        </span>
      </div>
      <RowList label={t("conn.providers")} groups={listGroups} {...(selected ? { open: selected } : {})} onToggle={toggle} detail={detail()} footer={footer} />
      <ProjectConsents settings={fallback} accounts={accounts} onChange={loadFallback} />
      <BimEvalBadges />
    </>
  );
}
