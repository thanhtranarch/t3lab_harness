/**
 * The welcome screen (first run): set up agents, bring in projects, pair a phone.
 *
 * "Find my projects" (`project.discover`) reads the session history that Claude Code and Codex keep
 * on this PC, only to learn the folders the user worked in, and each folder's git remote. Nothing
 * else of those files is kept or returned (no prompts, answers or sign-in data), and nothing leaves
 * the PC. The user then picks which folders become projects (`project.create`).
 */

export const DISCOVER_SOURCES = ["claude-code", "codex"] as const;
export type DiscoverSource = (typeof DISCOVER_SOURCES)[number];

/** Bounds of one discovery, so a large history stays fast. */
export const DISCOVER_LIMITS = {
  /** Session files read per source, newest first. */
  maxFiles: 3000,
  /** Bytes read from the start of each session file (the folder is in its first lines). */
  maxBytesPerFile: 64 * 1024,
  /** Folders returned, most recently used first. */
  maxProjects: 200,
} as const;

/** One folder found in the history. */
export interface DiscoveredProject {
  /** The folder, as the agent recorded it. */
  folder: string;
  /** A suggested project name: the folder's last part. */
  name: string;
  /** Whose history names it. */
  sources: DiscoverSource[];
  /** Sessions found for it. */
  sessions: number;
  /** The newest of those sessions (ISO time). */
  lastUsed: string;
  /** The git remote ("origin", else the first one), with any user name or password taken out. */
  gitRemote?: string;
  /** The folder is on this PC now. */
  exists: boolean;
  /** The Harness project that already has this folder. */
  projectId?: string;
}

/** Where one source was looked for, and how much of it was read. */
export interface DiscoverScan {
  source: DiscoverSource;
  /** The history folder looked at (for example `C:\Users\me\.claude\projects`). */
  dir: string;
  found: boolean;
  /** Session files read. */
  files: number;
  /** More files were there than DISCOVER_LIMITS.maxFiles. */
  truncated: boolean;
}

/** The answer of `project.discover`. */
export interface ProjectDiscovery {
  projects: DiscoveredProject[];
  scanned: DiscoverScan[];
}
