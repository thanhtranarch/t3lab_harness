import type { Extension, McpCatalogItem, ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { ExtensionsPanel } from "./ExtensionsPanel";
import { McpCatalogPanel, isInstalledEntry } from "./McpCatalogPanel";
import { Segmented } from "./Segmented";

export type McpTab = "installed" | "browse";

const TAB_KEY = "t3.mcpTab";
const keptTab = (): McpTab => {
  try {
    return sessionStorage.getItem(TAB_KEY) === "browse" ? "browse" : "installed";
  } catch {
    return "installed";
  }
};

/** How many servers each tab holds: installed catalogue entries plus the user's own, and the rest of the catalogue. */
export function mcpCounts(catalog: Pick<McpCatalogItem, "state" | "runtime" | "installed">[], own: unknown[]): { installed: number; browse: number } {
  const installed = catalog.filter(isInstalledEntry).length;
  return { installed: installed + own.length, browse: catalog.length - installed };
}

/**
 * Connections → MCP servers, in two tabs. Installed: every server on this PC, one row each with an
 * on/off switch and its details (tools, runs at once or asks first, folder, remove) a click away:
 * catalogue servers and the ones the user added. Browse: the rest of the catalogue, to install.
 * "Add your own server" is always at hand.
 */
export function McpServersPanel({ tools, onChange, extensionsLocked, catalogNote, ownNote }: {
  tools: ToolInfo[];
  onChange: () => void;
  extensionsLocked: boolean;
  /** IT policy notes for the catalogue and for added servers. */
  catalogNote?: ReactNode;
  ownNote?: ReactNode;
}) {
  const t = useT();
  const core = useCore();
  const [tab, setTabState] = useState<McpTab>(keptTab);
  const [catalog, setCatalog] = useState<McpCatalogItem[]>();
  const [own, setOwn] = useState<Extension[]>();
  const [addSignal, setAddSignal] = useState(0);
  const setTab = (next: McpTab) => {
    setTabState(next);
    try {
      sessionStorage.setItem(TAB_KEY, next);
    } catch {
      // Private mode: the section opens on Installed.
    }
  };
  const load = useCallback(() => {
    void core.call("mcpCatalog.list", {}).then(setCatalog).catch(() => setCatalog([]));
    void core.call("extensions.list", {}).then(setOwn).catch(() => setOwn([]));
  }, [core]);
  useEffect(load, [load]);
  const changed = () => {
    load();
    onChange();
  };
  const counts = catalog && own ? mcpCounts(catalog, own) : undefined;

  return (
    <>
      <div className="mcp-bar">
        <Segmented label={t("nav.mcpServers")}>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-pressed={tab === "installed"} onClick={() => setTab("installed")}>
            {t("mcp.installedTab")} <span className="t3-data seg-count">{counts?.installed ?? "…"}</span>
          </button>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-pressed={tab === "browse"} onClick={() => setTab("browse")}>
            {t("mcp.browseTab")} <span className="t3-data seg-count">{counts?.browse ?? "…"}</span>
          </button>
        </Segmented>
        <span className="grow" />
        {!extensionsLocked && (
          <button type="button" className="t3-btn t3-btn--sm" onClick={() => (setTab("installed"), setAddSignal((n) => n + 1))}>
            <i className="codicon codicon-add" aria-hidden="true" /> {t("mcp.addOwn")}
          </button>
        )}
      </div>
      {tab === "installed" ? (
        <>
          {counts?.installed === 0 && !addSignal && (
            <div className="mcp-empty">
              <p className="t3-muted">{t("mcp.nothingInstalled")}</p>
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => setTab("browse")}>{t("mcp.browseBtn")}</button>
            </div>
          )}
          <McpCatalogPanel view="installed" tools={tools} onChange={changed} />
          {ownNote}
          <ExtensionsPanel onChange={changed} locked={extensionsLocked} tools={tools} addSignal={addSignal} noAddButton />
        </>
      ) : (
        <>
          {catalogNote}
          <McpCatalogPanel view="browse" onChange={changed} />
        </>
      )}
    </>
  );
}
