import { useState } from "react";
import { useT, type MessageKey } from "../i18n";

/**
 * "Use T3Lab in other apps": the MCP setup for Claude Desktop, Codex, Antigravity and Claude Code.
 * Each app keeps its own sign-in and plan; `t3lab mcp` gives it the Harness's tools and its agents
 * (harness_ask_agent), so the apps can hand work to each other in chats the user sees here.
 */
type AppId = "claude-desktop" | "codex" | "antigravity" | "claude-code";

const mcpJson = (client: string) =>
  JSON.stringify({ mcpServers: { t3lab: { command: "t3lab", args: ["mcp"], env: { T3_MCP_CLIENT: client } } } }, null, 2);

export const OTHER_APPS: { id: AppId; name: string; where: MessageKey; config: string }[] = [
  { id: "claude-desktop", name: "Claude Desktop", where: "apps.whereClaudeDesktop", config: mcpJson("Claude Desktop") },
  { id: "codex", name: "Codex", where: "apps.whereCodex", config: `[mcp_servers.t3lab]\ncommand = "t3lab"\nargs = ["mcp"]\nenv = { T3_MCP_CLIENT = "Codex" }\n` },
  { id: "antigravity", name: "Antigravity", where: "apps.whereAntigravity", config: mcpJson("Antigravity") },
  { id: "claude-code", name: "Claude Code", where: "apps.whereClaudeCode", config: "claude mcp add t3lab --env T3_MCP_CLIENT=\"Claude Code\" -- t3lab mcp" },
];

export function OtherApps({ cliOn }: { cliOn: boolean }) {
  const t = useT();
  const [app, setApp] = useState<AppId>("claude-desktop");
  const [copied, setCopied] = useState(false);
  const cur = OTHER_APPS.find((a) => a.id === app) ?? OTHER_APPS[0]!;
  const copy = () =>
    void navigator.clipboard.writeText(cur.config).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});

  return (
    <>
      <h2 className="t3-title section">{t("apps.title")}</h2>
      <p className="t3-muted lead">{t("apps.lead")}</p>
      {!cliOn && <p className="cli-state"><span className="t3-status t3-status--ring">{t("apps.needsCli")}</span></p>}
      <div className="apps-tabs" role="tablist" aria-label={t("apps.title")}>
        {OTHER_APPS.map((a) => (
          <button key={a.id} role="tab" aria-selected={a.id === app} className={`t3-btn t3-btn--sm${a.id === app ? " t3-btn--primary" : ""}`} onClick={() => { setApp(a.id); setCopied(false); }}>
            {a.name}
          </button>
        ))}
      </div>
      <div className="guide t3-card">
        <div className="guide-head">
          <span className="t3-muted">{t(cur.where)}</span>
          <button className="t3-btn t3-btn--sm" onClick={copy}>{copied ? t("common.copied") : t("common.copy")}</button>
        </div>
        <pre className="t3-data">{cur.config}</pre>
      </div>
      <p className="t3-muted lead">{t("apps.together")}</p>
    </>
  );
}
