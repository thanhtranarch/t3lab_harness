import type { HealthResult, ModelInfo, ProviderAccount, QueueInfo, Results, ToolInfo, ToolServerInfo } from "@t3lab/protocol";
import { AGENT_CLI_GUIDE, MAX_CONCURRENT_LIMIT, WHERE_LABEL, isLocalWhere, parseServerUrl } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { AgentsPanel } from "./AgentsPanel";
import { AutodeskPanel } from "./AutodeskPanel";
import { FallbackForm, ProjectConsents, fallbackSummary } from "./FallbackSettings";
import { EMPTY_FALLBACK, type FallbackSettings } from "@t3lab/protocol";
import { McpCatalogPanel } from "./McpCatalogPanel";
import { OcrEngine } from "./OcrEngine";
import { RevitAddinPanel } from "./RevitAddinPanel";
import { AutocadAddinPanel } from "./AutocadAddinPanel";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { inShell, keychain, serverKeyHint } from "../core/secrets";

const CRED: Record<ProviderAccount["credential"], string> = {
  env: "Key from the environment",
  keychain: "Key in Windows Credential Manager",
  local: "No key needed",
  none: "No key",
  session: "Key kept until the app closes",
};

function signIn(a: ProviderAccount): string {
  if (a.custom && a.credential === "env") return `Key from ${a.keyRef}`;
  if (a.kind === "mock") return "Built in, no key";
  return CRED[a.credential];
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
  if (!a.where) return null;
  const host = hostOf(a.baseUrl);
  return (
    <span className="runs-on">
      <span className="t3-tag">{isLocalWhere(a.where) ? "Local" : "Cloud"}</span>
      <span className="t3-muted">{WHERE_LABEL[a.where]}</span>
      {host && <span className="t3-data t3-faint">{host}</span>}
    </span>
  );
}

/** "Add a model server" form (docs/architecture.md 4.5). Nothing is called until the user presses Test. */
function AddServer({ core, onAdded, onClose }: { core: CoreClient; onAdded: (a: ProviderAccount) => void; onClose: () => void }) {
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
          setError(`The server was added, but the key could not be saved in the keychain: ${e instanceof Error ? e.message : String(e)}. It is kept until the app closes.`);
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
      <h3 className="t3-title">Add a model server</h3>
      <p className="t3-muted hint">Any server that speaks the OpenAI API: llama.cpp, vLLM, LM Studio, Ollama on another PC, an office GPU server or a company gateway.</p>
      <label className="t3-field">
        <span className="t3-label">Name</span>
        <input className="t3-input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Office GPU server" maxLength={80} />
      </label>
      <label className="t3-field">
        <span className="t3-label">Address</span>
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
            Runs on: {WHERE_LABEL[where]} ({parsed.value.host}). {isLocalWhere(where) ? "Counts as local: prompts stay on this PC or the office network." : "Counts as cloud: prompts leave the office."}
          </span>
        )}
        {!parsed && <span className="t3-faint hint">The base URL, usually ending in /v1. Models are listed from GET /models.</span>}
      </label>
      {parsed?.ok && parsed.value.where !== "this-pc" && (
        <label className="t3-field">
          <span className="t3-label">Where it runs</span>
          <select className="t3-select" value={override} onChange={(e) => setOverride(e.target.value as "" | "lan" | "cloud")}>
            <option value="">From the address ({WHERE_LABEL[parsed.value.where]})</option>
            <option value="lan">Office network (local)</option>
            <option value="cloud">Cloud</option>
          </select>
        </label>
      )}
      <label className="t3-field">
        <span className="t3-label">Key (optional)</span>
        <input className="t3-input t3-data" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Leave empty if the server needs no key" />
        <span className="t3-faint hint">{serverKeyHint(inShell())}</span>
      </label>
      {test && (
        <div>
          {test === "checking" ? (
            <span className="t3-status t3-status--run">Testing</span>
          ) : (
            <span className={`t3-status ${test.ok ? "t3-status--ok" : "t3-status--err"}`}>{test.detail ?? (test.ok ? "Connected" : "Failed")}</span>
          )}
        </div>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void add()} disabled={!parsed?.ok || busy}>Add server</button>
        <button className="t3-btn t3-btn--sm" onClick={() => void runTest()} disabled={!parsed?.ok || test === "checking"}>Test</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

const SERVER_STATUS: Record<ToolServerInfo["status"], [string, string]> = {
  ready: ["t3-status--ok", "Ready"],
  starting: ["t3-status--run", "Starting"],
  error: ["t3-status--err", "Failed to start"],
  stopped: ["t3-status--ring", "Stopped"],
};

/** Queue of a local server (4.5): what runs and waits now, and the editable max concurrent requests. */
function QueueCell({ q, label, onSet }: { q: QueueInfo; label: string; onSet: (n: number) => void }) {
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
        {q.running} running{q.waiting ? `, ${q.waiting} waiting` : ""}
      </span>
      <span className="guard-num">
        <input
          className="t3-input t3-data" type="number" min={1} max={MAX_CONCURRENT_LIMIT} aria-label={`Max concurrent requests for ${label}`} title="Max concurrent requests"
          value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()}
        />
        <span className="t3-faint">at once</span>
      </span>
    </span>
  );
}

/** Providers, tool servers and tools in one place: everything the agents can connect to. */
export function ConnectionsView() {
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
  /** Fallback lists (4.5); read from the Core's own file, no network. */
  const [fallback, setFallback] = useState<FallbackSettings>(EMPTY_FALLBACK);
  const [editingFallback, setEditingFallback] = useState<string>();
  const loadFallback = useCallback(() => void core.call("fallback.get", {}).then(setFallback, () => {}), [core]);
  useEffect(loadFallback, [loadFallback]);
  // The queues change while chats run; a local call, so polling while the page is open is cheap.
  useEffect(() => {
    const load = () => core.call("queue.list", {}).then((l) => setQueues(Object.fromEntries(l.map((q) => [q.accountId, q])))).catch(() => {});
    load();
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [core]);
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
    core.call("tools.list", {}).then(setTools).catch(() => setTools([]));
  }, [core]);
  useEffect(() => {
    core.call("providers.list", {}).then(setAccounts).catch(() => setAccounts([]));
    loadTools();
    core.call("core.info", {}).then(setInfo).catch(() => {});
  }, [core, loadTools]);

  const check = async (id: string) => {
    setHealth((h) => ({ ...h, [id]: "checking" }));
    const r = await core.call("provider.health", { accountId: id }).catch((e: Error) => ({ ok: false, detail: e.message }));
    setHealth((h) => ({ ...h, [id]: r }));
    if (r.ok) core.call("provider.models", { accountId: id }).then((m) => setModels((x) => ({ ...x, [id]: m }))).catch(() => {});
  };

  return (
    <main className="main-span t3-tile scroll-view">
      <h1 className="t3-display">Connections</h1>
      <h2 className="t3-title section">Providers</h2>
      <p className="t3-muted lead">Each agent can use a different provider. Models are listed by the provider itself. To add a key in dev, set it in <span className="t3-data">.env</span>; the desktop app will store keys in Windows Credential Manager. Local means the model runs on this PC or the office network. Local servers take requests in turns: chats first, then agents, then background jobs. Set how many they run at once.</p>
      <table className="t3-table">
        <thead>
          <tr>
            <th>Provider</th>
            <th>Runs on</th>
            <th>Sign-in</th>
            <th>Status</th>
            <th>Queue</th>
            <th title="Where requests go when this account is down (4.5)">Fallback</th>
            <th className="n">Models</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => {
            const h = health[a.id];
            return (
              <tr key={a.id}>
                <td>{a.label}</td>
                <td><RunsOn a={a} /></td>
                <td className="t3-muted">{signIn(a)}</td>
                <td>
                  {h === undefined ? <span className="t3-status t3-status--ring">Not checked</span> : h === "checking" ? <span className="t3-status t3-status--run">Checking</span> : (
                    <span className={`t3-status ${h.ok ? "t3-status--ok" : "t3-status--err"}`}>{h.detail ?? (h.ok ? "Connected" : "Failed")}</span>
                  )}
                </td>
                <td>{queues[a.id] ? <QueueCell q={queues[a.id]!} label={a.label} onSet={(n) => setMax(a.id, n)} /> : <span className="t3-faint">No queue</span>}</td>
                <td><div className="fallback-cell">
                  <span className={fallback.accounts[a.id]?.list.length ? "" : "t3-faint"}>{fallbackSummary(fallback.accounts[a.id], accounts)}</span>
                  {!!fallback.accounts[a.id]?.queueWaitMs && <span className="t3-faint t3-data">after {Math.round(fallback.accounts[a.id]!.queueWaitMs! / 1000)} s in the queue</span>}
                  <span><button className="t3-btn t3-btn--sm t3-btn--ghost" aria-expanded={editingFallback === a.id} onClick={() => setEditingFallback((x) => (x === a.id ? undefined : a.id))}>Set fallback</button></span>
                </div></td>
                <td className="n">{models[a.id]?.length ?? ""}</td>
                <td className="row-actions">
                  <button className="t3-btn t3-btn--sm" onClick={() => void check(a.id)} disabled={h === "checking"}>Check connection</button>
                  {a.custom &&
                    (confirmRemove === a.id ? (
                      <>
                        <button className="t3-btn t3-btn--sm" onClick={() => void remove(a.id)}>Remove {a.label}</button>
                        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(undefined)}>Keep</button>
                      </>
                    ) : (
                      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setConfirmRemove(a.id)}>Remove</button>
                    ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {editingFallback && accounts.find((a) => a.id === editingFallback) && (
        <FallbackForm key={editingFallback} account={accounts.find((a) => a.id === editingFallback)!} accounts={accounts} entry={fallback.accounts[editingFallback]} hasQueue={!!queues[editingFallback]}
          onClose={() => setEditingFallback(undefined)}
          onSaved={() => {
            setEditingFallback(undefined);
            loadFallback();
          }} />
      )}
      <ProjectConsents settings={fallback} accounts={accounts} onChange={loadFallback} />
      {info?.accountsError && (
        <div className="run-error notice server-notice" role="alert"><b>Model servers were not loaded.</b> {info.accountsError}</div>
      )}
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
        <div className="add-server">
          <button className="t3-btn t3-btn--sm" onClick={() => setAdding(true)}>Add a model server</button>
        </div>
      )}

      <h2 className="t3-title section">Agents</h2>
      <AgentsPanel {...(info?.agentsConfigPath ? { configPath: info.agentsConfigPath } : {})} {...(info?.agentsConfigError ? { configError: info.agentsConfigError } : {})} />

      <h2 className="t3-title section">Autodesk</h2>
      <h3 className="t3-label subsection">Revit add-in</h3>
      <p className="t3-muted lead">
        The T3Lab add-in lets the assistant read and change the model open in Revit. The installer puts it into each Revit 2024–2027 found for your Windows user, without admin rights.
        Use this to install it from the portable build or to repair it. If Revit is open, restart Revit afterwards; the app never closes it.
      </p>
      <RevitAddinPanel />
      <h3 className="t3-label subsection">AutoCAD plug-in</h3>
      <p className="t3-muted lead">
        The T3Lab plug-in lets the assistant read the drawing open in AutoCAD or Civil 3D 2024–2027 (layers, blocks and title block attributes, text, layouts, xrefs) and stage
        title block and layer changes you review. It is the way to read DWG files. The installer puts it in your per-user ApplicationPlugins folder; use this for the portable build or a repair.
      </p>
      <AutocadAddinPanel />

      <h2 className="t3-title section" id="autodesk">Autodesk (APS / ACC)</h2>
      <p className="t3-muted lead">
        Sign in with your own Autodesk Platform Services app to browse Autodesk Docs (ACC / BIM 360), open cloud models in the Autodesk Viewer and download files into the project.
        Read only. Nothing is sent to Autodesk until you press Sign in, and every call is listed in Settings → Network calls.
      </p>
      <AutodeskPanel />

      <h2 className="t3-title section">MCP catalogue</h2>
      <p className="t3-muted lead">
        Known MCP servers. T3Lab's own servers come with their own installer. The others run with the bundled Python (uv) or Node: <b>Install</b> shows the exact commands first and
        downloads the pinned version and its hash-pinned dependencies into the app's data folder, only when you click. Project servers run in the project folder.
        Tools that only read run at once; the others ask you first, and every tool of a server that uses the internet asks.
      </p>
      <McpCatalogPanel onChange={loadTools} />

      <h2 className="t3-title section">Tool servers</h2>
      <p className="t3-muted lead">
        Tools come from built-in modules and from MCP servers. Add MCP servers in{" "}
        <span className="t3-data">{info?.mcpConfigPath || "mcp.json"}</span> and restart the app. Tools that only read run at once; tools that change data ask you first.
      </p>
      {info?.mcpConfigError && (
        <div className="run-error notice" role="alert"><b>mcp.json was not loaded.</b> {info.mcpConfigError}</div>
      )}
      <table className="t3-table">
        <thead>
          <tr>
            <th>Server</th>
            <th>Type</th>
            <th>Status</th>
            <th className="n">Tools</th>
          </tr>
        </thead>
        <tbody>
          {servers.map((s) => (
            <tr key={s.id}>
              <td>{s.label} <span className="t3-data t3-faint">{s.id}</span></td>
              <td className="t3-muted">{s.kind === "builtin" ? "Built in" : "MCP, local process"}</td>
              <td><span className={`t3-status ${SERVER_STATUS[s.status][0]}`}>{s.detail ?? SERVER_STATUS[s.status][1]}</span></td>
              <td className="n">{s.toolCount}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="t3-title section">Knowledge worker</h2>
      <p className="t3-muted lead">OCR for scanned drawings, the built-in embedding model, and on request DXF, IFC and PDF tables. Drawings exported from Revit or AutoCAD have a text layer and need no OCR; scans and image-only PDFs need it before the assistant can search them.</p>
      <OcrEngine />

      <h2 className="t3-title section">Agent CLI</h2>
      <p className="t3-muted lead">
        Optional. Agents that run in a shell (Claude Code, Codex, Gemini CLI) can use these tools through the <span className="t3-data">t3lab</span> command
        instead of loading every tool schema, which saves tokens. Calls go through the same approvals and appear in the project's
        <span className="t3-data"> Agent CLI</span> chat.
      </p>
      <div className="cli-state">
        {info?.cli.enabled ? (
          <span className="t3-status t3-status--ok">On. Agents find the Core through <span className="t3-data">{info.cli.discoveryFile}</span></span>
        ) : (
          <span className="t3-status t3-status--ring">Off. Start the Core with <span className="t3-data">T3_CLI_ACCESS=1</span> to let agents outside the app connect.</span>
        )}
      </div>
      <div className="guide t3-card">
        <div className="guide-head">
          <span className="t3-label">Note for the agent's CLAUDE.md or AGENTS.md</span>
          <button className="t3-btn t3-btn--sm" onClick={copyGuide}>{copied ? "Copied" : "Copy"}</button>
        </div>
        <pre className="t3-data">{AGENT_CLI_GUIDE}</pre>
      </div>

      <h2 className="t3-title section">Tools</h2>
      <table className="t3-table">
        <thead>
          <tr>
            <th>Tool</th>
            <th>Access</th>
            <th>What it does</th>
          </tr>
        </thead>
        <tbody>
          {tools.map((t) => (
            <tr key={t.id}>
              <td className="t3-data nowrap">{t.server} · {t.name}</td>
              <td>{t.risk === "read" ? <span className="t3-tag">Read</span> : <span className="t3-tag tag-write">Asks first</span>}</td>
              <td className="t3-muted">{t.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
