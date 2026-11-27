/**
 * Built-in MCP catalogue (docs/architecture.md 6.2): known servers the user connects with one click.
 * The first entries are T3Lab's own Revit and AutoCAD servers, installed by their own installers.
 */

/**
 * unsupported: not for this operating system. not-installed: bridge or Python missing.
 * ready: can connect. connected: added and running. error: added but not running.
 */
export type McpCatalogState = "unsupported" | "not-installed" | "ready" | "connected" | "error";

export interface McpCatalogItem {
  /** Also the MCP server id, the same name the server's own installer registers in AI apps. */
  id: string;
  name: string;
  publisher: string;
  description: string;
  /** What must be on the PC, e.g. "Revit 2022–2027 with the T3Lab Revit MCP add-in". */
  needs: string;
  repoUrl: string;
  /** The installer command from the server's README. The app shows it; it never runs it. */
  installCommand: string;
  installNote?: string;
  state: McpCatalogState;
  detail?: string;
  /** The bridge script found (or set by the user). */
  bridgePath?: string;
  /** The Python command that runs the bridge, as shown to the user. */
  python?: string;
  /** Set when the bridge path was chosen by the user instead of found. */
  customBridge?: boolean;
  /** Connected through mcp.json instead of the catalogue; then the app does not disconnect it. */
  fromMcpJson?: boolean;
  toolCount: number;
  readTools: number;
}
