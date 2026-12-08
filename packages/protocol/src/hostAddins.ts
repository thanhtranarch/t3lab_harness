/**
 * The Revit and AutoCAD add-ins (docs/architecture.md 6.7). They live in their own repositories,
 * thanhtranarch/t3lab_mcp-revit and thanhtranarch/t3lab_mcp-cad. T3Lab Harness installs the release
 * pinned in addins.lock.json on the user's click (never by itself), checks its SHA-256, and talks to
 * the running add-in over its TCP wire (127.0.0.1, one JSON object per line).
 * RPCs `hostAddins.*` are for the UI token only (USER_ONLY_METHODS).
 */
import lock from "./addins.lock.json" with { type: "json" };

export const HOST_ADDIN_IDS = ["revit", "autocad"] as const;
export type HostAddinId = (typeof HOST_ADDIN_IDS)[number];

/** One pinned release of an add-in (addins.lock.json). */
export interface HostAddinLock {
  /** owner/name on GitHub. */
  repo: string;
  tag: string;
  asset: string;
  sha256: string;
  size: number;
  /** The add-in version in that release (its manifest.json and its `health` answer). */
  version: string;
  /** Running add-ins outside [minVersion, maxVersionExclusive) are reported as "update the add-in". */
  minVersion: string;
  maxVersionExclusive: string;
  /** Wire protocols this Harness speaks (health's `protocol`, missing = 0). The lowest one works but asks for an update. */
  minProtocol: number;
  maxProtocol: number;
  /** Copy of that release's tools_snapshot.json under apps/core/test/fixtures/addins (contract test). */
  snapshotFixture: string;
}

export const HOST_ADDIN_LOCK: Record<HostAddinId, HostAddinLock> = (lock as { hosts: Record<HostAddinId, HostAddinLock> }).hosts;

/** Fixed facts of each host: the wire and where the add-in installs (per user, no admin). */
export interface HostAddinSpec {
  id: HostAddinId;
  /** "Revit" or "AutoCAD", as the UI and the tools name it. */
  app: string;
  /** What `health` answers as `app`; anything else on the port is not ours. */
  healthApp: string;
  portMin: number;
  portMax: number;
  /** The argument a tool takes to work in another open document. */
  documentArg: string;
  /** The catalogue id (Extensions) of its MCP bridge, also the IT policy's `mcpCatalog` id. */
  catalogId: string;
  /** The tool that runs arbitrary code or commands: risk execute. */
  executeTools: string[];
}

export const HOST_ADDINS: Record<HostAddinId, HostAddinSpec> = {
  revit: { id: "revit", app: "Revit", healthApp: "T3LabRevit", portMin: 48910, portMax: 48918, documentArg: "revit_document", catalogId: "t3lab-revit-mcp", executeTools: ["send_code_to_revit"] },
  autocad: { id: "autocad", app: "AutoCAD", healthApp: "T3LabCAD", portMin: 48900, portMax: 48908, documentArg: "autocad_document", catalogId: "t3lab-autocad", executeTools: ["run_command"] },
};

/** The exact download URL of the pinned release asset. */
export function hostAddinUrl(l: HostAddinLock): string {
  return `https://github.com/${l.repo}/releases/download/${l.tag}/${l.asset}`;
}

/** Compares dotted versions ("1.10.0" > "1.9.2"); text after a "-" or "+" is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split(/[-+]/)[0]!.split(".").map((x) => Number.parseInt(x, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Whether a running add-in's version is one this Harness talks to. Not a version (e.g. "mock") = not supported. */
export function hostAddinSupported(l: HostAddinLock, version: string | undefined): boolean {
  if (!version || !/^\d+(\.\d+)*/.test(version)) return false;
  return compareVersions(version, l.minVersion) >= 0 && compareVersions(version, l.maxVersionExclusive) < 0;
}

/**
 * The newest release of an add-in's repository on GitHub, next to the pinned one. Asked only when
 * the user opens Revit and AutoCAD (or presses Refresh), kept for an hour.
 */
export interface HostAddinLatest {
  id: HostAddinId;
  /** checked: GitHub answered. off: the IT policy turns update checks off. error: no answer. */
  state: "checked" | "off" | "error";
  detail?: string;
  tag?: string;
  version?: string;
  /** Newer than the pinned (tested) release. */
  newer?: boolean;
  /** Inside the lock's supported range (minVersion – <maxVersionExclusive). */
  inRange?: boolean;
  /** GitHub publishes the asset's SHA-256 (`digest`): without it, nothing is installed. */
  digest?: boolean;
  checkedAt?: string;
}

/** One running Revit or AutoCAD with the add-in, from its `health` answer. */
export interface HostAddinInstance {
  port: number;
  pid?: number;
  /** Add-in version. */
  version: string;
  /** Host version as the add-in reports it ("2026 (26.0.4.409)", "R25.0s (LMS Tech)"). */
  hostVersion?: string;
  activeDocument?: string;
  /** Outside the supported range: the UI says "update the add-in". */
  supported: boolean;
  /** Wire protocol from `health` (0 when the add-in sends none: before auth). */
  protocol?: number;
  /** The add-in requires the auth token (it writes it to %APPDATA%\T3LabRevit\auth_token or T3LabCAD). */
  authRequired?: boolean;
  /** It requires one and did not accept ours (`authorized: false`): calls will be refused. */
  authMissing?: boolean;
  /**
   * Optional features from `health` (only with the token): e.g. "dry_run", review before apply
   * (docs/review-before-apply.md in thanhtranarch/t3lab_mcp-revit; Revit 1.0.0 has none). Missing = none.
   */
  capabilities?: string[];
}

/** What a job (install, update, check, uninstall) is doing now. */
export interface HostAddinJob {
  action: "install" | "check" | "uninstall";
  stage: "download" | "verify" | "extract" | "run" | "done" | "error";
  message: string;
  startedAt: string;
}

export interface HostAddinStatus {
  id: HostAddinId;
  app: string;
  pinned: { tag: string; version: string; url: string; sha256: string; repo: string };
  /** Installed for this Windows user (read from the add-in's own folder), when it is. */
  installed: { version: string; folder: string } | null;
  /** Running Revit / AutoCAD windows with the add-in answering. */
  running: HostAddinInstance[];
  /** False when the running windows were not checked (`probe: false`): `running` is empty, not "none". */
  probed?: boolean;
  /** The pinned release is newer than the installed one. */
  updateAvailable: boolean;
  /** A running or installed add-in is outside the supported range: the message says what to do. */
  versionNote?: string;
  /** IT policy (`mcpCatalog`) allows installing it. */
  allowed: boolean;
  /** Installing runs only on Windows. */
  canInstall: boolean;
  /** Why install is not possible here, when it is not. */
  detail?: string;
  /** The Core runs on macOS or Linux: Revit and AutoCAD for Windows (and so the add-ins) are Windows only. */
  windowsOnly?: boolean;
  /** A job in progress, or the last one. */
  job?: HostAddinJob;
}

export interface HostAddinResult {
  ok: boolean;
  /** The last lines the installer printed (or what the app did), for the user. */
  output: string;
  /** SHA-256 of the downloaded zip, recorded for install / update. */
  sha256?: string;
  /** Restart Revit / AutoCAD to load the new add-in (the app never closes them). */
  restartHost?: boolean;
  status: HostAddinStatus;
}
