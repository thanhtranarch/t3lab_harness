/**
 * MCP catalogue (docs/architecture.md 6.2): known servers the user connects with one click.
 * The first entries are T3Lab's own Revit and AutoCAD servers, installed by their own installers
 * (runtime "bridge"). Package entries run through the bundled runtimes: "uvx" (Python through
 * the bundled uv) and "npx" (Node through the bundled Node and npm). Each one pins the package,
 * its exact version and a hash; the install runs only when the user clicks Install, and shows
 * the exact commands first.
 */

/**
 * unsupported: not for this operating system. not-installed: bridge, Python or package missing.
 * ready: can connect. connected: added and running. error: added but not running.
 */
export type McpCatalogState = "unsupported" | "not-installed" | "ready" | "connected" | "error";

/** bridge: a T3Lab bridge script started with Python. uvx: a PyPI package. npx: an npm package. url: a remote server with an OAuth sign-in. */
export type McpRuntimeKind = "bridge" | "uvx" | "npx" | "url";

/** What a server reaches on the network, shown to the user (6.2). */
export type McpNetwork = "none" | "localhost" | "internet";

export type McpTrust = "first-party" | "verified" | "community";

/** Where a catalogue entry came from. */
export type McpCatalogSource = "built-in" | "signed";

export interface McpCatalogPackage {
  /** PyPI or npm package name. */
  name: string;
  /** Exact version, never a range. */
  version: string;
  /** npm: the registry's sha512 integrity of the package tarball. */
  integrity?: string;
  /** uvx: sha256 of the package's wheel on PyPI. */
  wheelSha256?: string;
  /** sha256 of the lock file the install uses (requirements with hashes, or package-lock.json). */
  lockSha256: string;
  /** Packages in the lock file, the server included. Every one is pinned with a hash. */
  lockedPackages: number;
}

export interface McpCatalogItem {
  /** Also the MCP server id, the same name the server's own installer registers in AI apps. */
  id: string;
  name: string;
  publisher: string;
  description: string;
  /** What must be on the PC, e.g. "Revit 2022–2027 with the T3Lab Revit MCP add-in". */
  needs: string;
  repoUrl: string;
  runtime: McpRuntimeKind;
  /** Remote entries: the server's address. */
  url?: string;
  trust: McpTrust;
  /** SPDX licence of the server. */
  license?: string;
  network: McpNetwork;
  source: McpCatalogSource;
  /** Bridge entries: the installer command from the server's README. The app shows it; it never runs it. "" when there is none yet. */
  installCommand: string;
  installNote?: string;
  /**
   * T3Lab's own server whose repository has no release yet (SketchUp, Archicad, Tekla): nothing to install,
   * `installNote` says what is coming. A bridge put in place by hand (a development build) still connects.
   */
  planned?: boolean;
  /**
   * The part that runs inside the host program (a SketchUp extension, an Archicad add-on; none for Tekla, whose agent runs beside it), and how
   * it gets installed: its own step, done by the user in the host program, never by this app.
   */
  hostPart?: string;
  /** Not allowed by the IT policy (mcpCatalog): it cannot be installed or connected. */
  managed?: boolean;
  /** Package entries: what Install runs, exactly, one command per line. Shown before the user clicks. */
  installCommands?: string[];
  /** Package entries: the pinned package. */
  package?: McpCatalogPackage;
  /** Package entries: installed in the data folder (the pinned version). */
  installed?: boolean;
  /** The server runs in a project folder (its working folder and its root). Connect needs a project. */
  projectScoped?: boolean;
  /** The project a project-scoped server was connected for. */
  projectId?: string;
  /** The folder it runs in. */
  cwd?: string;
  /** What was checked for this entry and when, e.g. "PyPI 2026-11-11, MIT, wheel sha256". */
  verified?: string;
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

/** One catalogue file the Core looked at: the built-in one, or a signed file in the data folder. */
export interface McpCatalogFileInfo {
  name: string;
  source: McpCatalogSource;
  /** loaded: verified and used. refused: not used, see detail (bad signature, no key, invalid entry). */
  state: "loaded" | "refused";
  entries: number;
  detail?: string;
  /** Key id (first 8 bytes of the public key, hex) that signed it. */
  keyId?: string;
}

export interface McpCatalogSources {
  files: McpCatalogFileInfo[];
  /** Folder where signed catalogue files are read from. */
  dir?: string;
  /** Key ids of the public keys this build trusts for catalogue files. */
  keys: string[];
}
