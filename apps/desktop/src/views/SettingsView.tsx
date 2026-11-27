import type { ApsStatus, KnowledgeNetworkInfo, ProviderAccount, Results, ToolServerInfo } from "@t3lab/protocol";
import { WHERE_LABEL, isLocalWhere } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { ChangeSetSettings } from "./ChangeSetSettings";
import { DevicesSettings } from "./DevicesSettings";
import { PermissionsSettings } from "./PermissionsSettings";
import { RunGuardsSettings } from "./RunGuardsSettings";
import { LicensesPanel } from "./LicensesPanel";
import { UpdatesPanel } from "./UpdatesPanel";
import { updates, type UpdatesState } from "../core/updates";

/**
 * Settings, starting with "Network calls" (docs/architecture.md 9.6): what can leave this PC,
 * to where and when. The rule: nothing leaves without a user action. No telemetry.
 */
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export function SettingsView() {
  const core = useCore();
  const [info, setInfo] = useState<Results["core.info"]>();
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [servers, setServers] = useState<ToolServerInfo[]>([]);
  const [kbNet, setKbNet] = useState<KnowledgeNetworkInfo>();
  const [aps, setAps] = useState<ApsStatus>();
  /** Devices (screen 20) is its own page of Settings, with its own primary action. */
  const [page, setPage] = useState<"general" | "permissions" | "devices">(() => (location.hash === "#devices" ? "devices" : location.hash === "#permissions" ? "permissions" : "general"));
  const [upd, setUpd] = useState<UpdatesState>(updates().state);
  useEffect(() => updates().subscribe(setUpd), []);

  useEffect(() => {
    core.call("core.info", {}).then(setInfo).catch(() => {});
    core.call("providers.list", {}).then(setAccounts).catch(() => {});
    core.call("tools.servers", {}).then(setServers).catch(() => {});
    core.call("knowledge.network", {}).then(setKbNet).catch(() => {});
    core.call("aps.status", {}).then(setAps).catch(() => {});
  }, [core]);

  const isCloud = (a: ProviderAccount) => (a.where ? a.where === "cloud" : a.credential === "env" || a.credential === "keychain");
  const cloud = accounts.filter(isCloud);
  const local = accounts.filter((a) => !isCloud(a));
  const custom = accounts.filter((a) => a.custom);
  const mcp = servers.filter((s) => s.kind === "mcp-stdio");

  return (
    <main className="main-span t3-tile scroll-view">
      <h1 className="t3-display">Settings</h1>
      <div className="settings-pages" role="tablist" aria-label="Settings pages">
        <button role="tab" className="t3-btn t3-btn--sm t3-btn--ghost" aria-selected={page === "general"} onClick={() => setPage("general")}>General</button>
        <button role="tab" className="t3-btn t3-btn--sm t3-btn--ghost" aria-selected={page === "permissions"} onClick={() => setPage("permissions")}>Permissions</button>
        <button role="tab" className="t3-btn t3-btn--sm t3-btn--ghost" aria-selected={page === "devices"} onClick={() => setPage("devices")}>Devices</button>
      </div>
      {page === "devices" ? <DevicesSettings /> : page === "permissions" ? <PermissionsSettings /> : <>

      <h2 className="t3-title section">Network calls</h2>
      <p className="t3-muted lead">
        T3Lab Harness sends no telemetry: no analytics, usage data, crash reports, install id or device id. Data leaves this PC only
        when you do something that needs it. This list shows every kind of traffic and where it goes.
      </p>
      <table className="t3-table">
        <thead>
          <tr>
            <th>Traffic</th>
            <th>Goes to</th>
            <th>When</th>
            <th>Set up now</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Prompts, files and tool results</td>
            <td className="t3-muted">The model provider you pick in the chat</td>
            <td className="t3-muted">You send a message to a cloud model. Local models stay on this PC</td>
            <td>{cloud.length ? cloud.map((a) => a.label).join(", ") : <span className="t3-faint">No cloud provider</span>}</td>
          </tr>
          <tr>
            <td>Model list and connection check</td>
            <td className="t3-muted">The same provider</td>
            <td className="t3-muted">You open the model list or press Check connection</td>
            <td>{local.length ? <span className="t3-muted">Local: {local.map((a) => a.label).join(", ")}</span> : null}</td>
          </tr>
          <tr>
            <td>Model servers you added</td>
            <td className="t3-muted">The address of each server</td>
            <td className="t3-muted">You send a message to it, open its model list or press Test / Check connection. Adding one calls nothing</td>
            <td>
              {custom.length ? (
                <ul className="net-list">
                  {custom.map((a) => (
                    <li key={a.id}>
                      {a.label} <span className="t3-data t3-faint">{a.baseUrl}</span> <span className="t3-tag">{isLocalWhere(a.where) ? "Local" : "Cloud"}</span>{" "}
                      <span className="t3-muted">{a.where ? WHERE_LABEL[a.where] : ""}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="t3-faint">None</span>
              )}
            </td>
          </tr>
          <tr>
            <td>MCP servers and their tools</td>
            <td className="t3-muted">Whatever each server calls</td>
            <td className="t3-muted">You add the server in mcp.json. It starts with the app</td>
            <td>{mcp.length ? mcp.map((s) => s.label).join(", ") : <span className="t3-faint">None</span>}</td>
          </tr>
          <tr>
            <td>Update check and download</td>
            <td className="t3-muted">The update address set when this build was made (T3Lab's own web host): latest.json, then the installer</td>
            <td className="t3-muted">You press Check for updates or Download and install, or once a day if you turn on Check once a day (off by default). Never at start-up otherwise</td>
            <td>
              {upd.info?.endpoint ? (
                <>
                  <span className="t3-data t3-faint">{hostOf(upd.info.endpoint)}</span>{" "}
                  {upd.info.settings.checkDaily ? <span className="t3-tag">Once a day</span> : <span className="t3-tag">Manual</span>}
                </>
              ) : (
                <span className="t3-faint">Off in this build</span>
              )}
            </td>
          </tr>
          <tr>
            <td>Phones and browsers you paired</td>
            <td className="t3-muted">Your devices connect in to this PC, over your Wi-Fi or your own Tailscale. No T3Lab server</td>
            <td className="t3-muted">You turn on Wi-Fi access or press Run tailscale serve in Settings → Devices</td>
            <td><button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setPage("devices")}>Devices</button></td>
          </tr>
          <tr>
            <td>Web pages in knowledge bases</td>
            <td className="t3-muted">Each page's address, and robots.txt of its site</td>
            <td className="t3-muted">You press Add page or Refresh in Knowledge. Never in the background</td>
            <td>
              {kbNet?.pages.length ? (
                <ul className="net-list">
                  {kbNet.pages.slice(0, 20).map((p) => (
                    <li key={p.url}>
                      <span className="t3-data">{p.url}</span> <span className="t3-muted">{p.kbName}</span>{p.fetchedAt ? <span className="t3-data t3-faint"> {p.fetchedAt.slice(0, 16).replace("T", " ")}</span> : null}
                    </li>
                  ))}
                  {kbNet.pages.length > 20 && <li className="t3-faint">{kbNet.pages.length - 20} more</li>}
                </ul>
              ) : (
                <span className="t3-faint">None</span>
              )}
            </td>
          </tr>
          <tr>
            <td>Built-in embedding model download</td>
            <td className="t3-muted">{kbNet?.localModel.host ?? "huggingface.co"} (pinned files, SHA-256 checked)</td>
            <td className="t3-muted">You press Install model in Knowledge. Once; then it runs on this PC</td>
            <td>{kbNet?.localModel.installed ? <span className="t3-muted">Installed</span> : <span className="t3-faint">Not installed</span>}</td>
          </tr>
          <tr>
            <td>Autodesk Platform Services (ACC / BIM 360)</td>
            <td className="t3-muted">developer.api.autodesk.com (sign-in, Autodesk Docs), Autodesk's file storage for downloads, and Autodesk's Viewer CDN for cloud models</td>
            <td className="t3-muted">You press Sign in, open a folder in Autodesk Docs, download a file or open a cloud model; an agent's aps tools after you signed in. A saved sign-in is used at your next Autodesk action, never at start-up</td>
            <td>
              {aps?.calls.length ? (
                <ul className="net-list">
                  {aps.calls.slice(0, 12).map((c, i) => (
                    <li key={i}>
                      <span className="t3-data">{c.method} {c.host}{c.path.length > 48 ? `${c.path.slice(0, 48)}…` : c.path}</span> <span className="t3-muted">{c.purpose}</span>{" "}
                      <span className="t3-data t3-faint">{c.status} {c.at.slice(11, 19)}</span>
                    </li>
                  ))}
                  {aps.calls.length > 12 && <li className="t3-faint">{aps.calls.length - 12} more</li>}
                </ul>
              ) : (
                <span className="t3-faint">{aps?.state === "signed-in" ? "Signed in, no call yet" : "Not signed in"}</span>
              )}
            </td>
          </tr>
          <tr>
            <td>External agents (Claude Code, Codex…)</td>
            <td className="t3-muted">Their own vendors, under their own terms and telemetry</td>
            <td className="t3-muted">You turn an agent on</td>
            <td><span className="t3-faint">Not built yet</span></td>
          </tr>
        </tbody>
      </table>
      <p className="t3-faint hint note">A test in the build checks this: the Core, started with no keys and used with the offline mock, opens no connection outside this PC.</p>

      <h2 className="t3-title section" id="updates">About and updates</h2>
      <UpdatesPanel />
      <LicensesPanel />

      <h2 className="t3-title section" id="run-guards">Run guards</h2>
      <RunGuardsSettings />

      <h2 className="t3-title section" id="change-sets">Change sets</h2>
      <ChangeSetSettings />

      <h2 className="t3-title section">Data on this PC</h2>
      <table className="t3-table">
        <tbody>
          <tr>
            <td>Data folder</td>
            <td className="t3-data">{info?.dataDir ?? "…"}</td>
          </tr>
          <tr>
            <td>MCP config</td>
            <td className="t3-data">{info?.mcpConfigPath ?? "…"}</td>
          </tr>
          <tr>
            <td>Model servers</td>
            <td className="t3-data">{info ? (info.accountsPath ?? "In memory only") : "…"}</td>
          </tr>
          <tr>
            <td>Agent CLI access</td>
            <td>{info?.cli.enabled ? <span className="t3-status t3-status--ok">On</span> : <span className="t3-status t3-status--ring">Off</span>}</td>
          </tr>
          <tr>
            <td>Core version</td>
            <td className="t3-data">{info?.version ?? "…"}</td>
          </tr>
        </tbody>
      </table>
      </>}
    </main>
  );
}
