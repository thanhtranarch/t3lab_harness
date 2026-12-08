import { CloudProviderForm } from "./CloudProviderForm";
import { KeyProviders } from "./KeyProviders";
import { OtherApps } from "./OtherApps";
import type { AgentDescriptor, HealthResult, HostAddinStatus, McpClientInfo, ModelInfo, ProviderAccount, QueueInfo, Results, ToolInfo, ToolServerInfo, WebConnectorState } from "@t3lab/protocol";
import { Details, Lead, SectionedView, type Section } from "./Sections";
import { AGENT_CLI_GUIDE, MAX_CONCURRENT_LIMIT, WHERE_LABEL, isLocalWhere, parseServerUrl } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { BimEvalBadges } from "./BimEvalBadges";
import { AgentsPanel } from "./AgentsPanel";
import { PublishAgentsPanel } from "./PublishAgentsPanel";
import { STATE as WEB_STATE, WebChatsPanel } from "./WebChatsPanel";
import { AutodeskPanel } from "./AutodeskPanel";
import { FallbackForm, ProjectConsents, fallbackSummary } from "./FallbackSettings";
import { EMPTY_FALLBACK, type FallbackSettings } from "@t3lab/protocol";
import { McpServersPanel } from "./McpServersPanel";
import { PolicyNote } from "./PolicyNote";
import { usePolicy } from "../core/policy";
import { OcrEngine } from "./OcrEngine";
import { HostAddinsPanel } from "./HostAddinsPanel";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { useViewActive, useViewShown } from "../core/viewActive";
import type { MessageKey } from "../i18n";
import { whereLabel } from "../i18n/labels";
import { inShell, keychain, serverKeyHint } from "../core/secrets";
import { useT, t } from "../i18n";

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
      <h3 className="t3-title">{t("conn.addServer")}</h3>
      <p className="t3-muted hint">{t("conn.addLead")}</p>
      <label className="t3-field">
        <span className="t3-label">{t("common.name")}</span>
        <input className="t3-input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t("conn.namePh")} maxLength={80} />
      </label>
      <label className="t3-field">
        <span className="t3-label">{t("conn.address")}</span>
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
        {!parsed && <span className="t3-faint hint">{t("conn.baseUrlHint")}</span>}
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
        <span className="t3-faint hint">{serverKeyHint(inShell())}</span>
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

const SERVER_STATUS: Record<ToolServerInfo["status"], [string, MessageKey]> = {
  ready: ["t3-status--ok", "conn.ready"],
  starting: ["t3-status--run", "conn.starting"],
  error: ["t3-status--err", "conn.failedStart"],
  stopped: ["t3-status--ring", "common.stopped"],
};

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

/**
 * Everything the agents can connect to, one section at a time: providers, design apps (the Revit
 * and AutoCAD add-ins, SketchUp and Archicad, Autodesk Docs), MCP servers (the catalogue and the
 * user's own), agents, other apps that use T3Lab, and the tools they all add up to.
 */
export function ConnectionsView() {
  const t = useT();
  const core = useCore();
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [health, setHealth] = useState<Record<string, HealthResult | "checking">>({});
  const [models, setModels] = useState<Record<string, ModelInfo[]>>({});
  const [servers, setServers] = useState<ToolServerInfo[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [info, setInfo] = useState<Results["core.info"]>();
  const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string>();
  const [queues, setQueues] = useState<Record<string, QueueInfo>>({});
  // undefined until the Core answers: the section list shows "…", never a wrong 0.
  const [hosts, setHosts] = useState<HostAddinStatus[]>();
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [apps_, setApps] = useState<McpClientInfo[]>();
  const [web, setWeb] = useState<WebConnectorState>();
  const [loaded, setLoaded] = useState({ accounts: false, tools: false });
  /** Fallback lists (4.5); read from the Core's own file, no network. */
  const [fallback, setFallback] = useState<FallbackSettings>(EMPTY_FALLBACK);
  const [editingFallback, setEditingFallback] = useState<string>();
  /** The IT policy (docs/it-deployment.md): notes in the sections it limits. */
  const policy = usePolicy();
  const pol = policy?.policy;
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
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [core, active]);
  const setMax = (accountId: string, maxConcurrent: number) =>
    void core.call("queue.set", { accountId, maxConcurrent }).then((q) => setQueues((x) => ({ ...x, [q.accountId]: q }))).catch(() => {});
  const remove = async (id: string) => {
    setConfirmRemove(undefined);
    const keyRef = accounts.find((a) => a.id === id)?.keyRef;
    await core.call("provider.removeServer", { accountId: id }).catch(() => {});
    // Its key leaves the keychain with it.
    if (keyRef) await keychain()?.remove(keyRef).catch(() => {});
    core.call("providers.list", {}).then(setAccounts).catch(() => {});
  };
  const copyGuide = () =>
    void navigator.clipboard.writeText(AGENT_CLI_GUIDE).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});

  const loadTools = useCallback(() => {
    core.call("tools.servers", {}).then(setServers).catch(() => setServers([]));
    core.call("tools.list", {}).then(setTools).catch(() => setTools([])).finally(() => setLoaded((l) => ({ ...l, tools: true })));
  }, [core]);
  // Again when the IT policy changes while the page is open: accounts, servers and the CLI state follow it.
  useEffect(() => {
    core.call("providers.list", {}).then(setAccounts).catch(() => setAccounts([])).finally(() => setLoaded((l) => ({ ...l, accounts: true })));
    loadTools();
    core.call("core.info", {}).then(setInfo).catch(() => {});
  }, [core, loadTools, policy]);

  // What the section list shows without opening a section; again when the user moves between sections.
  const loadSummary = useCallback(() => {
    // Installed and pinned versions are enough here: no health calls to running windows.
    core.call("hostAddins.status", { probe: false }).then(setHosts).catch(() => {});
    core.call("agents.list", {}).then(setAgents).catch(() => {});
    core.call("mcpClients.list", {}).then(setApps).catch(() => {});
    core.call("webConnector.status", {}).then((w) => setWeb(w.state)).catch(() => {});
  }, [core]);
  useEffect(loadSummary, [loadSummary, policy]);
  useViewShown(loadSummary);

  const check = async (id: string) => {
    setHealth((h) => ({ ...h, [id]: "checking" }));
    const r = await core.call("provider.health", { accountId: id }).catch((e: Error) => ({ ok: false, detail: e.message }));
    setHealth((h) => ({ ...h, [id]: r }));
    if (r.ok) core.call("provider.models", { accountId: id }).then((m) => setModels((x) => ({ ...x, [id]: m }))).catch(() => {});
  };

  const providers = () => (
    <>
      <Lead text={t("nav.providersLead")} more={t.rich("conn.lead", { env: <span className="t3-data">.env</span> })} />
      <PolicyNote state={policy} show={!!pol?.cloudProviders && pol.cloudProviders !== "on"}>
        {pol?.cloudProviders === "off" ? t("policy.cloudOff") : Array.isArray(pol?.cloudProviders) ? t("policy.cloudOnly", { list: listText(pol.cloudProviders) }) : null}
      </PolicyNote>
      <PolicyNote state={policy} show={pol?.cloudFallback === "off" && pol.cloudProviders !== "off"}>{t("policy.fallbackOff")}</PolicyNote>
      <ul className="conn-list t3-card prov-list" aria-label={t("conn.providers")}>
        {accounts.map((a) => {
          const h = health[a.id];
          const fb = fallback.accounts[a.id];
          const q = queues[a.id];
          const n = models[a.id]?.length;
          return (
            <li key={a.id} className="conn-row" data-account={a.id}>
              <span className="conn-name">
                <span title={a.label}>{a.label}</span>
                <span className="conn-name-sub">{signIn(a)}</span>
              </span>
              <span className="conn-state">
                {h === undefined ? <span className="t3-status t3-status--ring">{t("conn.notChecked")}</span> : h === "checking" ? <span className="t3-status t3-status--run">{t("ocr.checking")}</span> : (
                  <span className={`t3-status ${h.ok ? "t3-status--ok" : "t3-status--err"}`} title={h.detail}>{h.detail ?? (h.ok ? t("conn.connected") : t("common.failed"))}</span>
                )}
                {n !== undefined && <span className="t3-faint">{t("conn.nModels", { count: n })}</span>}
              </span>
              <span className="conn-actions">
                <button className="t3-btn t3-btn--sm prov-check" onClick={() => void check(a.id)} disabled={h === "checking"}>{t("conn.checkConn")}</button>
                <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={editingFallback === a.id} onClick={() => setEditingFallback((x) => (x === a.id ? undefined : a.id))}>{t("conn.setFallback")}</button>
                {a.custom &&
                  (confirmRemove === a.id ? (
                    <>
                      <button className="t3-btn t3-btn--sm" onClick={() => void remove(a.id)}>{t("composer.removeName", { name: a.label })}</button>
                      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(undefined)}>{t("conn.keep")}</button>
                    </>
                  ) : (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(a.id)}>{t("common.remove")}</button>
                  ))}
              </span>
              <div className="conn-sub">
                <RunsOn a={a} />
                {q && <QueueCell q={q} label={a.label} onSet={(m) => setMax(a.id, m)} />}
                <span className="conn-line">
                  <span className="t3-faint">{t("run.fallback")}:</span> <span className={fb?.list.length ? "" : "t3-faint"}>{fallbackSummary(fb, accounts)}</span>
                  {!!fb?.queueWaitMs && <span className="t3-faint t3-data"> {t("conn.afterQueue", { s: Math.round(fb.queueWaitMs / 1000) })}</span>}
                </span>
              </div>
              {editingFallback === a.id && (
                <div className="conn-more">
                  <FallbackForm key={a.id} account={a} accounts={accounts} entry={fb} hasQueue={!!q}
                    onClose={() => setEditingFallback(undefined)}
                    onSaved={() => {
                      setEditingFallback(undefined);
                      loadFallback();
                    }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <ProjectConsents settings={fallback} accounts={accounts} onChange={loadFallback} />
      {info?.accountsError && (
        <div className="run-error notice server-notice" role="alert"><b>{t("conn.serversNotLoaded")}</b> {info.accountsError}</div>
      )}
      <div className="sect-grid">
        <KeyProviders accounts={accounts} onChange={(x) => setAccounts((list) => ("removed" in x ? list.filter((a) => a.id !== x.removed) : [...list.filter((a) => a.id !== x.id), x]))} />
        <section className="sect-card">
          <h3 className="t3-label">{t("nav.ownServer")}</h3>
          {adding ? (
            <AddServer
              core={core}
              onClose={() => setAdding(false)}
              onAdded={(a) => {
                setAdding(false);
                setAccounts((x) => [...x, a]);
              }}
            />
          ) : (
            <>
              <p className="t3-muted hint">{t("conn.addLead")}</p>
              <div className="add-server">
                <button className="t3-btn t3-btn--sm" onClick={() => setAdding(true)}>{t("conn.addServer")}</button>
              </div>
            </>
          )}
        </section>
      </div>
      <Details summary={t("nav.cloudProviders")}>
        <CloudProviderForm />
      </Details>
      <BimEvalBadges />
    </>
  );

  const addins = (go: (id: string) => void) => (
    <>
      <HostAddinsPanel lead={<Lead text={t("conn.designLead")} more={t("conn.hostLead")} />} onOpenMcp={() => go("mcp")} />
      <h2 className="t3-title section" id="autodesk">{t("nav.apsTitle")}</h2>
      <Lead text={t("conn.apsLead")} />
      <AutodeskPanel />
    </>
  );

  const agentsSection = () => (
    <>
      <PolicyNote state={policy} show={!!pol?.externalAgents && pol.externalAgents !== "on"}>
        {pol?.externalAgents === "off" ? t("policy.agentsOff") : Array.isArray(pol?.externalAgents) ? t("policy.agentsOnly", { list: listText(pol.externalAgents) }) : null}
      </PolicyNote>
      <AgentsPanel {...(info?.agentsConfigPath ? { configPath: info.agentsConfigPath } : {})} {...(info?.agentsConfigError ? { configError: info.agentsConfigError } : {})} />
      <h2 className="t3-title section" id="publish">{t("publish.title")}</h2>
      <PublishAgentsPanel />
    </>
  );

  const apps = () => (
    <>
      <OtherApps accounts={accounts} onCliOn={() => core.call("core.info", {}).then(setInfo).catch(() => {})} />
      <h2 className="t3-title section">{t("conn.cli")}</h2>
      <Lead text={t("nav.cliLead")} more={t.rich("conn.cliLead", { cmd: <span className="t3-data">t3lab</span>, chat: <span className="t3-data">Agent CLI</span> })} />
      <PolicyNote state={policy} show={pol?.cliAccess === "off"}>{t("policy.cliOff")}</PolicyNote>
      <div className="cli-state">
        {info?.cli.enabled ? (
          <span className="t3-status t3-status--ok">{t.rich("conn.cliOn", { file: <span className="t3-data">{info.cli.discoveryFile}</span> })}</span>
        ) : (
          <span className="t3-status t3-status--ring">{t.rich("conn.cliOff", { env: <span className="t3-data">T3_CLI_ACCESS=1</span> })}</span>
        )}
      </div>
      <Details summary={t("conn.noteFor")}>
        <div className="guide t3-card">
          <div className="guide-head">
            <span className="t3-label">{t("conn.noteFor")}</span>
            <button className="t3-btn t3-btn--sm" onClick={copyGuide}>{copied ? t("common.copied") : t("common.copy")}</button>
          </div>
          <pre className="t3-data">{AGENT_CLI_GUIDE}</pre>
        </div>
      </Details>
    </>
  );

  const mcpSection = () => (
    <>
      <Lead text={t("nav.mcpLead")} more={t.rich("conn.mcpLead", { install: <b>{t("common.install")}</b> })} />
      <McpServersPanel tools={tools} onChange={loadTools} extensionsLocked={pol?.extensions === "off"}
        catalogNote={<PolicyNote state={policy} show={!!pol?.mcpCatalog && pol.mcpCatalog !== "on"}>
          {pol?.mcpCatalog === "off" ? t("policy.catalogOff") : Array.isArray(pol?.mcpCatalog) ? t("policy.catalogOnly", { list: listText(pol.mcpCatalog) }) : null}
        </PolicyNote>}
        ownNote={<PolicyNote state={policy} show={pol?.extensions === "off"}>{t("policy.extensionsOff")}</PolicyNote>} />
    </>
  );

  const toolsSection = () => (
    <>
      <Lead text={t("nav.toolsLead")} more={t.rich("conn.toolsLead", { path: <span className="t3-data">{info?.mcpConfigPath || "mcp.json"}</span> })} />
      {info?.mcpConfigError && (
        <div className="run-error notice" role="alert"><b>{t("conn.mcpNotLoaded")}</b> {info.mcpConfigError}</div>
      )}
      <ul className="conn-list t3-card" aria-label={t("conn.toolServers")}>
        {servers.map((s) => (
          <li key={s.id} className="conn-row">
            <span className="conn-name">
              <span title={s.label}>{s.label}</span>
              <span className="conn-name-sub">{s.kind === "builtin" ? t("conn.builtIn") : t("conn.mcpLocal")}</span>
            </span>
            <span className="conn-state"><span className={`t3-status ${SERVER_STATUS[s.status][0]}`} title={s.detail}>{s.detail ?? t(SERVER_STATUS[s.status][1])}</span></span>
            <span className="conn-actions t3-data t3-faint">{t("nav.nTools", { count: s.toolCount })}</span>
          </li>
        ))}
      </ul>

      <h2 className="t3-title section">{t("ocr.worker")}</h2>
      <Lead text={t("conn.workerLead")} />
      <OcrEngine />
    </>
  );

  const installed = (hosts ?? []).filter((h) => h.installed);
  const readyAgents = agents?.filter((a) => a.source !== "builtin" && a.status === "ready").length;
  const connectedApps = apps_?.filter((a) => a.connected).length;
  const mcpServers = servers.filter((s) => s.kind !== "builtin");
  const mcpReady = mcpServers.filter((s) => s.status === "ready").length;
  const wait = "…";
  const sections: Section[] = [
    { id: "providers", label: t("conn.providers"), meta: loaded.accounts ? t("nav.nAccounts", { count: accounts.length }) : wait, render: providers },
    {
      id: "addins",
      label: t("nav.designApps"),
      meta: !hosts ? wait : hosts.length ? (installed.length ? installed.map((h) => h.app).join(", ") : t("nav.notInstalled")) : undefined,
      status: hosts?.length ? (installed.some((h) => h.updateAvailable || h.versionNote) ? "warn" : installed.length ? "ok" : "ring") : undefined,
      render: addins,
    },
    { id: "mcp", label: t("nav.mcpServers"), meta: loaded.tools ? t("nav.nConnected", { count: mcpReady }) : wait, ...(loaded.tools ? { status: mcpReady ? "ok" as const : "ring" as const } : {}), render: mcpSection },
    { id: "agents", label: t("conn.agents"), meta: readyAgents === undefined ? wait : t("nav.nReady", { count: readyAgents }), ...(readyAgents === undefined ? {} : { status: readyAgents ? "ok" as const : "ring" as const }), render: agentsSection },
    {
      id: "web",
      label: t("web.title"),
      meta: web ? t(WEB_STATE[web][1]) : wait,
      ...(web ? { status: web === "ready" ? "ok" as const : web === "unreachable" ? "err" as const : web === "needs-address" ? "warn" as const : "ring" as const } : {}),
      render: () => <WebChatsPanel />,
    },
    { id: "apps", label: t("apps.title"), meta: connectedApps === undefined ? wait : t("nav.nConnected", { count: connectedApps }), ...(connectedApps === undefined ? {} : { status: connectedApps ? "ok" as const : "ring" as const }), render: apps },
    { id: "tools", label: t("run.tools"), meta: loaded.tools ? t("nav.nTools", { count: tools.length }) : wait, render: toolsSection },
  ];

  return (
    <SectionedView
      id="connections"
      title={t("app.railConnections")}
      sections={sections}
      aliases={{ autodesk: "addins", design: "addins", publish: "agents", extensions: "mcp", catalog: "mcp", cli: "apps" }}
      onPick={loadSummary}
    />
  );
}
