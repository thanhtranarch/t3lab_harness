import type { HealthResult, ModelInfo, ProviderAccount, Results, ToolInfo, ToolServerInfo } from "@t3lab/protocol";
import { AGENT_CLI_GUIDE } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { AgentsPanel } from "./AgentsPanel";
import { OcrEngine } from "./OcrEngine";
import { useCore } from "../core/useCore";

const CRED: Record<ProviderAccount["credential"], string> = {
  env: "Key from the environment",
  keychain: "Key in Windows Credential Manager",
  local: "Runs on this PC, no key",
  none: "Built in, no key",
};

const SERVER_STATUS: Record<ToolServerInfo["status"], [string, string]> = {
  ready: ["t3-status--ok", "Ready"],
  starting: ["t3-status--run", "Starting"],
  error: ["t3-status--err", "Failed to start"],
  stopped: ["t3-status--ring", "Stopped"],
};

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
  const copyGuide = () =>
    void navigator.clipboard.writeText(AGENT_CLI_GUIDE).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});

  useEffect(() => {
    core.call("providers.list", {}).then(setAccounts).catch(() => setAccounts([]));
    core.call("tools.servers", {}).then(setServers).catch(() => setServers([]));
    core.call("tools.list", {}).then(setTools).catch(() => setTools([]));
    core.call("core.info", {}).then(setInfo).catch(() => {});
  }, [core]);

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
      <p className="t3-muted lead">Each agent can use a different provider. Models are listed by the provider itself. To add a key in dev, set it in <span className="t3-data">.env</span>; the desktop app will store keys in Windows Credential Manager.</p>
      <table className="t3-table">
        <thead>
          <tr>
            <th>Provider</th>
            <th>Sign-in</th>
            <th>Status</th>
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
                <td className="t3-muted">{CRED[a.credential]}</td>
                <td>
                  {h === undefined ? <span className="t3-status t3-status--ring">Not checked</span> : h === "checking" ? <span className="t3-status t3-status--run">Checking</span> : (
                    <span className={`t3-status ${h.ok ? "t3-status--ok" : "t3-status--err"}`}>{h.detail ?? (h.ok ? "Connected" : "Failed")}</span>
                  )}
                </td>
                <td className="n">{models[a.id]?.length ?? ""}</td>
                <td style={{ textAlign: "right" }}>
                  <button className="t3-btn t3-btn--sm" onClick={() => void check(a.id)} disabled={h === "checking"}>Check connection</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2 className="t3-title section">Agents</h2>
      <AgentsPanel {...(info?.agentsConfigPath ? { configPath: info.agentsConfigPath } : {})} {...(info?.agentsConfigError ? { configError: info.agentsConfigError } : {})} />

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

      <h2 className="t3-title section">OCR for scanned drawings</h2>
      <p className="t3-muted lead">Drawings exported from Revit or AutoCAD have a text layer and need no OCR. Scans and image-only PDFs need it before the assistant can search them.</p>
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
