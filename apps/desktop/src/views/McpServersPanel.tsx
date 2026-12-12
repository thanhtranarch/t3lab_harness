import type { Extension, McpCatalogItem, ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { ExtensionsPanel } from "./ExtensionsPanel";
import { McpCatalogPanel, isInstalledEntry } from "./McpCatalogPanel";


/** How many servers each tab holds: installed catalogue entries plus the user's own, and the rest of the catalogue. */
export function mcpCounts(catalog: Pick<McpCatalogItem, "state" | "runtime" | "installed">[], own: unknown[]): { installed: number; browse: number } {
  const installed = catalog.filter(isInstalledEntry).length;
  return { installed: installed + own.length, browse: catalog.length - installed };
}

/**
 * Connections → MCP servers. First the catalogue: tabs by group, a search that filters in place and
 * a grid of cards, each opening the connector's own page in the same pane (McpCatalogPanel). Then
 * the servers the user added; "Add your own server" sits in the bar at the top. While a connector's page
 * is open it has the pane to itself; Back brings the catalogue and the user's servers back.
 */
export function McpServersPanel({ tools, onChange, extensionsLocked, catalogNote, ownNote, hide }: {
  tools: ToolInfo[];
  onChange: () => void;
  extensionsLocked: boolean;
  /** IT policy notes for the catalogue and for added servers. */
  catalogNote?: ReactNode;
  ownNote?: ReactNode;
  /** Catalogue entries listed under Connections → Design apps (T3Lab's own bridges): not repeated here, installed or not. */
  hide?: (s: McpCatalogItem) => boolean;
}) {
  const t = useT();
  const core = useCore();
  const [catalog, setCatalog] = useState<McpCatalogItem[]>();
  const [own, setOwn] = useState<Extension[]>();
  const [addSignal, setAddSignal] = useState(0);
  /** A connector's page is open in the pane. */
  const [page, setPage] = useState(false);
  const load = useCallback(() => {
    void core.call("mcpCatalog.list", {}).then(setCatalog).catch(() => setCatalog([]));
    void core.call("extensions.list", {}).then(setOwn).catch(() => setOwn([]));
  }, [core]);
  useEffect(load, [load]);
  const changed = () => {
    load();
    onChange();
  };
  // Hidden entries (the design apps) live on the Design apps page only, with their bridge switch and
  // tool permissions there: they are neither counted nor listed here, on this PC or to install.
  const counts = catalog && own ? mcpCounts(catalog.filter((s) => !hide?.(s)), own) : undefined;

  return (
    <>
      {!page && (
        <>
          <div className="mcp-bar">
            <span className="t3-label">{t("mcp.installedTab")} <span className="t3-data seg-count">{counts?.installed ?? "…"}</span></span>
            <span className="grow" />
            {!extensionsLocked && (
              <button type="button" className="t3-btn t3-btn--sm" onClick={() => setAddSignal((n) => n + 1)}>
                <i className="codicon codicon-add" aria-hidden="true" /> {t("mcp.addOwn")}
              </button>
            )}
          </div>
          {counts?.installed === 0 && !addSignal && <p className="t3-muted hint mcp-none">{t("mcp.noneYet")}</p>}
        </>
      )}
      <McpCatalogPanel tools={tools} onChange={changed} note={catalogNote} onPage={setPage} {...(hide ? { hide } : {})} />
      {!page && (
        <>
          {(!!own?.length || addSignal > 0) && (
            <div className="mcp-bar mcp-bar--next">
              <span className="t3-label">{t("mcp.byYou")} <span className="t3-data seg-count">{own?.length ?? 0}</span></span>
            </div>
          )}
          {ownNote}
          <ExtensionsPanel onChange={changed} locked={extensionsLocked} tools={tools} addSignal={addSignal} noAddButton />
        </>
      )}
    </>
  );
}
