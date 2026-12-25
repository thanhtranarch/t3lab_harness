import type { Extension, McpCatalogItem, McpCatalogSources, ToolInfo } from "@t3lab/protocol";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { ExtensionsPanel } from "./ExtensionsPanel";
import { McpCatalogPanel, isInstalledEntry } from "./McpCatalogPanel";
import { T3Icon } from "./T3Icon";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

/** A search box shows only when the list is longer than this. */
export const SEARCH_FROM = 10;

/** How many servers each tab holds: installed catalogue entries plus the user's own, and the rest of the catalogue. */
export function mcpCounts(catalog: Pick<McpCatalogItem, "state" | "runtime" | "installed">[], own: unknown[]): { installed: number; browse: number } {
  const installed = catalog.filter(isInstalledEntry).length;
  return { installed: installed + own.length, browse: catalog.length - installed };
}

/** Where the catalogue comes from, in one line (the heading's tooltip). */
export function sourcesLine(sources: McpCatalogSources, t: (k: "mcp.catBuiltIn" | "mcp.plusSigned" | "mcp.readFrom" | "mcp.keys" | "mcp.noKey", v?: Record<string, string | number>) => string): string {
  const loaded = sources.files.filter((f) => f.source === "signed" && f.state === "loaded").length;
  const signed = sources.files.some((f) => f.source === "signed");
  const head = `${t("mcp.catBuiltIn")}${signed ? `, ${t("mcp.plusSigned", { n: loaded })}` : ""}.`;
  return sources.dir ? `${head} ${t("mcp.readFrom", { dir: sources.dir, keys: sources.keys.length ? t("mcp.keys", { n: sources.keys.length }) : t("mcp.noKey") })}` : head;
}

/**
 * Connections → Apps & MCP, the MCP servers group: one list, the servers the user added first, then
 * the catalogue (on this PC first, then the rest). "Add your own server" and, for a long list, a
 * search sit in the group's bar. A row opens the connector's own page in the same pane; while it is
 * open it has the pane to itself, and Back brings the list back.
 */
export function McpServersPanel({ tools, onChange, extensionsLocked, catalogNote, ownNote, hide, onPage }: {
  tools: ToolInfo[];
  onChange: () => void;
  extensionsLocked: boolean;
  /** IT policy notes for the catalogue and for added servers. */
  catalogNote?: ReactNode;
  ownNote?: ReactNode;
  /** Catalogue entries listed in the Design apps group (T3Lab's own bridges): not repeated here, installed or not. */
  hide?: (s: McpCatalogItem) => boolean;
  /** A connector's page opened or closed: the page around it hides its other groups meanwhile. */
  onPage?: (open: boolean) => void;
}) {
  const t = useT();
  const core = useCore();
  const lock = useRoleLock("addOtherConnector");
  const [catalog, setCatalog] = useState<McpCatalogItem[]>();
  const [own, setOwn] = useState<Extension[]>();
  const [sources, setSources] = useState<McpCatalogSources>();
  const [addSignal, setAddSignal] = useState(0);
  const [query, setQuery] = useState("");
  /** A connector's page is open in the pane. */
  const [page, setPageState] = useState(false);
  const setPage = useCallback((open: boolean) => {
    setPageState(open);
    onPage?.(open);
  }, [onPage]);
  const load = useCallback(() => {
    void core.call("mcpCatalog.list", {}).then(setCatalog).catch(() => setCatalog([]));
    void core.call("extensions.list", {}).then(setOwn).catch(() => setOwn([]));
    void core.call("mcpCatalog.sources", {}).then(setSources).catch(() => {});
  }, [core]);
  useEffect(load, [load]);
  const changed = () => {
    load();
    onChange();
  };
  // Hidden entries (the design apps) live in the Design apps group only, with their bridge switch and
  // tool permissions there: they are neither counted nor listed here, on this PC or to install.
  const shown = catalog?.filter((s) => !hide?.(s));
  const counts = shown && own ? mcpCounts(shown, own) : undefined;
  const long = (shown?.length ?? 0) + (own?.length ?? 0) > SEARCH_FROM;
  const refused = sources?.files.filter((f) => f.source === "signed" && f.state === "refused") ?? [];

  return (
    <>
      {!page && (
        <>
          <div className="mcp-bar mcp-bar--next">
            <h3 className="t3-label" title={sources ? sourcesLine(sources, t) : undefined}>
              {t("nav.mcpServers")} <span className="t3-data seg-count">{counts?.installed ?? "…"}</span>
            </h3>
            <span className="grow" />
            {(long || query) && (
              <span className="connector-search">
                <T3Icon name="search" />
                <input className="t3-input" type="search" placeholder={t("connector.search")} aria-label={t("connector.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
              </span>
            )}
            {!extensionsLocked && <LockText lock={lock} />}
            {!extensionsLocked && (
              <button type="button" className="t3-btn t3-btn--sm" disabled={!!lock} onClick={() => setAddSignal((n) => n + 1)}>
                <i className="codicon codicon-add" aria-hidden="true" /> {t("mcp.addOwn")}
              </button>
            )}
          </div>
          {refused.map((f) => <p key={f.name} className="hint err">{f.name}: {f.detail}</p>)}
          {ownNote}
        </>
      )}
      <McpCatalogPanel tools={tools} onChange={changed} note={catalogNote} onPage={setPage} query={query} {...(hide ? { hide } : {})}
        list={(rows) => <ExtensionsPanel onChange={changed} locked={extensionsLocked} tools={tools} addSignal={addSignal} noAddButton listEnd={rows} />} />
    </>
  );
}
