/**
 * The Revit and AutoCAD add-ins (docs/architecture.md 6.7). They live in their own repositories,
 * thanhtranarch/t3lab_mcp-revit and thanhtranarch/t3lab_mcp-cad. On the user's click (never by itself)
 * T3Lab Harness installs the newest GitHub release, checked against GitHub's published SHA-256 of the
 * asset; addins.lock.json is the offline fallback (no GitHub, update checks off by IT policy, no
 * published digest, or a zip IT put in data/hosts/downloads/<tag>/). It talks to the running add-in
 * over its TCP wire (127.0.0.1, one JSON object per line); the wire protocol decides compatibility.
 * RPCs `hostAddins.*` are for the UI token only (USER_ONLY_METHODS).
 */
import lock from "./addins.lock.json" with { type: "json" };
import { WIRE_HOSTS, type WireHostSpec } from "./hostSpec.js";

export const HOST_ADDIN_IDS = ["revit", "autocad"] as const;
export type HostAddinId = (typeof HOST_ADDIN_IDS)[number];

/**
 * One known release of an add-in (addins.lock.json): the fallback installed when the newest release
 * cannot be used (offline, update checks off, no published digest, a local copy from IT). Also the
 * shape of the newest release once it is resolved (tag, asset, digest, size, version).
 */
export interface HostAddinLock {
  /** owner/name on GitHub. */
  repo: string;
  tag: string;
  asset: string;
  sha256: string;
  size: number;
  /** The add-in version in that release (its manifest.json and its `health` answer). */
  version: string;
  /** Add-ins older than this are reported as "update the add-in". There is no upper version bound: the wire protocol decides. */
  minVersion: string;
  /**
   * Wire protocols this Harness speaks (health's `protocol`, missing = 0; a release's manifest.json
   * `protocol`, when it declares one). This decides compatibility. The lowest one works but asks for an update.
   */
  minProtocol: number;
  maxProtocol: number;
  /** Copy of that release's tools_snapshot.json under apps/core/test/fixtures/addins (contract test of a known release, not what users get). */
  snapshotFixture: string;
}

export const HOST_ADDIN_LOCK: Record<HostAddinId, HostAddinLock> = (lock as { hosts: Record<HostAddinId, HostAddinLock> }).hosts;

/**
 * Fixed facts of each add-in: its wire (from its t3lab-host.json, WIRE_HOSTS) plus what the Harness
 * adds for installing it. Structurally a WireHostSpec, so the wire client takes it as it is.
 */
export interface HostAddinSpec extends Omit<WireHostSpec, "id" | "documentArg"> {
  id: HostAddinId;
  /** The argument a tool takes to work in another open document. */
  documentArg: string;
  /** The catalogue id (Extensions) of its MCP bridge, also the IT policy's `mcpCatalog` id. */
  catalogId: string;
}

/** The wire facts come from each add-in's t3lab-host.json (hostSpec.ts); the catalogue id is the Harness's own. */
function addinSpec(id: HostAddinId, catalogId: string): HostAddinSpec {
  const w = WIRE_HOSTS[id];
  if (!w.documentArg) throw new Error(`${w.app}: t3lab-host.json names no documentArg`);
  return { ...w, id, documentArg: w.documentArg, catalogId, executeTools: [...w.executeTools] };
}

export const HOST_ADDINS: Record<HostAddinId, HostAddinSpec> = {
  revit: addinSpec("revit", "t3lab-revit-mcp"),
  autocad: addinSpec("autocad", "t3lab-autocad"),
};

/** The exact download URL of a release asset (a tag, never the "latest" redirect). */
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

/**
 * Whether an add-in version is one this Harness talks to: a real version, not older than minVersion.
 * Not a version (e.g. "mock") = not supported. Newer versions are judged by their wire protocol
 * (hostAddinProtocolSupported), not by their number.
 */
export function hostAddinSupported(l: Pick<HostAddinLock, "minVersion">, version: string | undefined): boolean {
  if (!version || !/^\d+(\.\d+)*/.test(version)) return false;
  return compareVersions(version, l.minVersion) >= 0;
}

/** Whether this Harness speaks an add-in's wire protocol (health's `protocol`, or a release manifest's). */
export function hostAddinProtocolSupported(l: Pick<HostAddinLock, "minProtocol" | "maxProtocol">, protocol: number): boolean {
  return protocol >= l.minProtocol && protocol <= l.maxProtocol;
}

/**
 * The newest release of an add-in's repository on GitHub: what Install takes. Asked when the user
 * opens Revit and AutoCAD, presses Refresh or presses Install; kept for an hour.
 */
export interface HostAddinLatest {
  id: HostAddinId;
  /** checked: GitHub answered. off: the IT policy turns update checks off. error: no answer. */
  state: "checked" | "off" | "error";
  detail?: string;
  tag?: string;
  version?: string;
  /** Newer than the add-in installed for this Windows user (false when none is installed). */
  newer?: boolean;
  /** GitHub publishes the asset's SHA-256 (`digest`): without it, Install takes the fallback in addins.lock.json. */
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
  /** The offline fallback (addins.lock.json), installed when the newest release cannot be used. */
  pinned: { tag: string; version: string; url: string; sha256: string; repo: string };
  /** The newest release on GitHub, when the last check (kept an hour) found one Install can verify. */
  newest?: { tag: string; version: string };
  /** Installed for this Windows user (read from the add-in's own folder), when it is. */
  installed: { version: string; folder: string } | null;
  /** Running Revit / AutoCAD windows with the add-in answering. */
  running: HostAddinInstance[];
  /** False when the running windows were not checked (`probe: false`): `running` is empty, not "none". */
  probed?: boolean;
  /** The release Install takes (the newest when known, else the fallback) is newer than the installed one. */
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
  /** Install / update: which release was installed (also in data/hosts/installs.jsonl). */
  release?: HostAddinInstalledRelease;
  /** Restart Revit / AutoCAD to load the new add-in (the app never closes them). */
  restartHost?: boolean;
  status: HostAddinStatus;
}

/** The release an install took: the newest one on GitHub, or the fallback in addins.lock.json (and why). */
export interface HostAddinInstalledRelease {
  source: "newest" | "fallback";
  tag: string;
  version: string;
  sha256: string;
  /** Fallback: why the newest release was not used. */
  reason?: string;
}
