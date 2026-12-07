import type { Dirent } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DISCOVER_LIMITS, type DiscoveredProject, type DiscoverScan, type DiscoverSource, type ProjectDiscovery } from "@t3lab/protocol";

/**
 * "Find my projects" (welcome screen): the folders the user worked in with Claude Code and Codex,
 * read from the session history those tools keep on this PC. Only the folder, the git remote, the
 * file's time and the source are kept; prompts, answers and every other field are never held.
 */

export interface DiscoverOptions {
  home: string;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  /** The Harness projects, to tell which folders are already one. */
  projects: { id: string; rootFolder?: string | null }[];
  limits?: Partial<Record<keyof typeof DISCOVER_LIMITS, number>>;
}

interface Session {
  source: DiscoverSource;
  cwd: string;
  git?: string;
  mtimeMs: number;
}

interface HistoryFile {
  path: string;
  mtimeMs: number;
}

/** The same folder written two ways compares equal: separators alike, no trailing one, case-blind on Windows. */
export function folderKey(folder: string, platform: NodeJS.Platform): string {
  const s = folder.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return platform === "win32" ? s.toLowerCase() : s;
}

/** A drive or filesystem root, in the form folderKey gives. */
function isRoot(key: string): boolean {
  return key === "" || /^[a-z]:$/i.test(key);
}

/**
 * The git URL without any user name, password or token: the user-info part and any query or
 * fragment of a URL with a scheme are dropped (scp-style `git@host:path` is kept).
 */
export function cleanRemote(url: string): string {
  const u = url.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;
  return u.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, "$1").replace(/[?#].*$/, "");
}

async function listDir(dir: string): Promise<Dirent[] | undefined> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
}

async function withTime(path: string): Promise<HistoryFile | undefined> {
  try {
    return { path, mtimeMs: (await stat(path)).mtimeMs };
  } catch {
    return undefined;
  }
}

/** Claude Code: `projects/<folder>/*.jsonl`, one file per session. */
async function claudeFiles(root: string): Promise<HistoryFile[] | undefined> {
  const dirs = await listDir(root);
  if (!dirs) return undefined;
  const out: HistoryFile[] = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    for (const f of (await listDir(join(root, d.name))) ?? []) {
      if (!f.isFile() || !f.name.endsWith(".jsonl")) continue;
      const t = await withTime(join(root, d.name, f.name));
      if (t) out.push(t);
    }
  }
  return out;
}

/** Codex: `sessions/YYYY/MM/DD/rollout-*.jsonl`. */
async function codexFiles(root: string): Promise<HistoryFile[] | undefined> {
  if (!(await listDir(root))) return undefined;
  const out: HistoryFile[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    for (const e of (await listDir(dir)) ?? []) {
      const p = join(dir, e.name);
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (e.isFile() && e.name.startsWith("rollout-") && e.name.endsWith(".jsonl")) {
        const t = await withTime(p);
        if (t) out.push(t);
      }
    }
  };
  await walk(root, 0);
  return out;
}

/** The first `max` bytes of a file as text (never the whole file). */
async function head(path: string, max: number): Promise<string | undefined> {
  let fh;
  try {
    fh = await open(path, "r");
    const buf = Buffer.alloc(max);
    const { bytesRead } = await fh.read(buf, 0, max, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } catch {
    return undefined;
  } finally {
    await fh?.close().catch(() => undefined);
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** The folder (and git URL) from the first lines that name one. Lines that do not parse are skipped. */
function readSession(text: string, source: DiscoverSource, mtimeMs: number): Session | undefined {
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o: Record<string, unknown> | undefined;
    try {
      o = obj(JSON.parse(line));
    } catch {
      continue;
    }
    if (!o) continue;
    const payload = obj(o.payload);
    const cwd = str(payload?.cwd) ?? str(o.cwd);
    if (!cwd) continue;
    const git = source === "codex" ? str(obj(payload?.git)?.repository_url) : undefined;
    return { source, cwd, ...(git ? { git } : {}), mtimeMs };
  }
  return undefined;
}

/** `url` of `[remote "origin"]`, else of the first remote, in git's config text. */
function remoteFromConfig(text: string): string | undefined {
  let section: string | undefined;
  let first: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const sec = /^\[\s*remote\s+"([^"]*)"\s*\]$/i.exec(line);
    if (sec) {
      section = sec[1];
      continue;
    }
    if (line.startsWith("[")) {
      section = undefined;
      continue;
    }
    const kv = section !== undefined ? /^url\s*=\s*(.+)$/i.exec(line) : null;
    if (kv) {
      if (section === "origin") return kv[1]!.trim();
      first ??= kv[1]!.trim();
    }
  }
  return first;
}

/** The folder's git remote; follows `.git` files (worktrees) to the common git folder. */
async function gitRemote(folder: string): Promise<string | undefined> {
  const dotGit = join(folder, ".git");
  try {
    let gitDir = dotGit;
    if ((await stat(dotGit)).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, "utf8"));
      if (!m) return undefined;
      gitDir = resolve(folder, m[1]!.trim());
    }
    let configDir = gitDir;
    try {
      const common = (await readFile(join(gitDir, "commondir"), "utf8")).trim();
      if (common) configDir = resolve(gitDir, common);
    } catch {
      // not a worktree
    }
    const text = (await head(join(configDir, "config"), 256 * 1024)) ?? "";
    const url = remoteFromConfig(text);
    return url ? cleanRemote(url) : undefined;
  } catch {
    return undefined;
  }
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function scanSource(
  source: DiscoverSource,
  root: string,
  list: (r: string) => Promise<HistoryFile[] | undefined>,
  limits: Record<keyof typeof DISCOVER_LIMITS, number>,
): Promise<{ scan: DiscoverScan; sessions: Session[] }> {
  const all = await list(root);
  if (!all) return { scan: { source, dir: root, found: false, files: 0, truncated: false }, sessions: [] };
  all.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const sessions: Session[] = [];
  let files = 0;
  for (const f of all.slice(0, limits.maxFiles)) {
    const text = await head(f.path, limits.maxBytesPerFile);
    if (text === undefined) continue;
    files++;
    const s = readSession(text, source, f.mtimeMs);
    if (s) sessions.push(s);
  }
  return { scan: { source, dir: root, found: true, files, truncated: all.length > limits.maxFiles }, sessions };
}

interface Group {
  folder: string;
  newest: number;
  sources: Set<DiscoverSource>;
  sessions: number;
  git?: string;
  gitAt: number;
}

export async function discoverProjects(o: DiscoverOptions): Promise<ProjectDiscovery> {
  const limits: Record<keyof typeof DISCOVER_LIMITS, number> = { ...DISCOVER_LIMITS, ...o.limits };
  const claudeHome = o.env.CLAUDE_CONFIG_DIR || join(o.home, ".claude");
  const codexHome = o.env.CODEX_HOME || join(o.home, ".codex");
  const [claude, codex] = await Promise.all([
    scanSource("claude-code", join(claudeHome, "projects"), claudeFiles, limits),
    scanSource("codex", join(codexHome, "sessions"), codexFiles, limits),
  ]);

  const homeKey = folderKey(o.home, o.platform);
  const groups = new Map<string, Group>();
  for (const s of [...claude.sessions, ...codex.sessions]) {
    const key = folderKey(s.cwd, o.platform);
    if (isRoot(key) || key === homeKey) continue;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { folder: s.cwd.trim(), newest: -1, sources: new Set(), sessions: 0, gitAt: -1 }));
    g.sources.add(s.source);
    g.sessions++;
    if (s.mtimeMs > g.newest) {
      g.newest = s.mtimeMs;
      g.folder = s.cwd.trim();
    }
    if (s.git && s.mtimeMs > g.gitAt) {
      g.git = s.git;
      g.gitAt = s.mtimeMs;
    }
  }

  const existing = new Map<string, string>();
  for (const p of o.projects) if (p.rootFolder) existing.set(folderKey(p.rootFolder, o.platform), p.id);

  const top = [...groups.entries()].sort((a, b) => b[1].newest - a[1].newest).slice(0, limits.maxProjects);
  const projects = await Promise.all(
    top.map(async ([key, g]): Promise<DiscoveredProject> => {
      const remote = g.git ? cleanRemote(g.git) : await gitRemote(g.folder);
      const projectId = existing.get(key);
      return {
        folder: g.folder,
        name: g.folder.split(/[\\/]/).filter(Boolean).pop() ?? g.folder,
        sources: [...g.sources],
        sessions: g.sessions,
        lastUsed: new Date(g.newest).toISOString(),
        ...(remote ? { gitRemote: remote } : {}),
        exists: await isDirectory(g.folder),
        ...(projectId ? { projectId } : {}),
      };
    }),
  );
  return { projects, scanned: [claude.scan, codex.scan] };
}
