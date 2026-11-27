import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { CLASH_FILE_EXTENSIONS, type Clash, type ClashSet, type ClashSetWithClashes, type ClashStatus, type Issue, type IssueElement } from "@t3lab/protocol";
import { ulid } from "ulid";
import { insideRoot } from "../tools/files.js";
import type { IssueStore } from "../issues/store.js";
import { parseClashReport } from "./parse.js";

/** Reports larger than this are refused (a Navisworks XML of 50,000 clashes is about 60 MB). */
export const MAX_REPORT_BYTES = 100 * 1024 * 1024;

export class ClashError extends Error {
  constructor(readonly code: "bad_request" | "not_found", message: string) {
    super(message);
  }
}

/** Files of these types in a project folder, for pickers (also IFC models). */
export async function listProjectFiles(rootFolder: string, exts: readonly string[], max = 500): Promise<{ path: string; size: number; modified: string }[]> {
  const root = resolve(rootFolder);
  const out: { path: string; size: number; modified: string }[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (out.length >= max || depth > 12) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile() && exts.some((x) => e.name.toLowerCase().endsWith(x))) {
        const s = await stat(full).catch(() => undefined);
        if (s) out.push({ path: relative(root, full).split(sep).join("/"), size: s.size, modified: s.mtime.toISOString() });
      }
      if (out.length >= max) return;
    }
  };
  await walk(root, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

const elementLabel = (e: Clash["a"]) => e.name ?? e.type ?? (e.elementId !== undefined ? `Element ${e.elementId}` : e.guid ?? "Unknown element");

function issueElement(e: Clash["a"]): IssueElement | undefined {
  if (e.guid === undefined && e.elementId === undefined) return undefined;
  return { ...(e.guid ? { guid: e.guid } : {}), ...(e.elementId !== undefined ? { elementId: e.elementId } : {}), ...(e.file ? { file: e.file } : {}), ...(e.layer ? { layer: e.layer } : {}), ...(e.name ? { name: e.name } : {}) };
}

/**
 * Clash sets imported from reports in the project folder, saved as JSON in
 * data/clashes/<projectId>/<setId>.json (no database migration). Memory only when `dir` is null.
 */
export class ClashService {
  private readonly mem = new Map<string, ClashSetWithClashes>();

  constructor(private readonly o: { dir: string | null; issues: IssueStore }) {}

  private folder(projectId: string): string {
    return join(this.o.dir!, projectId.replace(/[^A-Za-z0-9_-]/g, "_"));
  }

  async import(projectId: string, rootFolder: string, path: string): Promise<ClashSet> {
    if (!CLASH_FILE_EXTENSIONS.some((x) => path.toLowerCase().endsWith(x))) throw new ClashError("bad_request", "Pick a Navisworks clash report (.xml or .html) or a .csv file.");
    let file: string;
    try {
      file = insideRoot(rootFolder, path);
    } catch (err) {
      throw new ClashError("bad_request", err instanceof Error ? err.message : String(err));
    }
    const s = await stat(file).catch(() => undefined);
    if (!s?.isFile()) throw new ClashError("not_found", `${path} was not found in the project folder.`);
    if (s.size > MAX_REPORT_BYTES) throw new ClashError("bad_request", "The report is larger than 100 MB.");
    const buf = await readFile(file);
    // Navisworks writes UTF-8; HTML reports from older versions may be UTF-16 with a BOM.
    const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
    let parsed;
    try {
      parsed = parseClashReport(path, text);
    } catch (err) {
      throw new ClashError("bad_request", err instanceof Error ? err.message : String(err));
    }
    const set: ClashSetWithClashes = {
      id: `cls_${ulid()}`, projectId, file: path.split("\\").join("/"), format: parsed.format, ...(parsed.units ? { units: parsed.units } : {}),
      importedAt: new Date().toISOString(), tests: parsed.tests, count: parsed.clashes.length, warnings: parsed.warnings.slice(0, 50), clashes: parsed.clashes,
    };
    if (!this.o.dir) this.mem.set(set.id, set);
    else {
      mkdirSync(this.folder(projectId), { recursive: true });
      writeFileSync(join(this.folder(projectId), `${set.id}.json`), JSON.stringify(set));
    }
    return strip(set);
  }

  sets(projectId: string): ClashSet[] {
    if (!this.o.dir) return [...this.mem.values()].filter((s) => s.projectId === projectId).map(strip);
    const dir = this.folder(projectId);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .flatMap((f) => {
        try {
          return [strip(JSON.parse(readFileSync(join(dir, f), "utf8")) as ClashSetWithClashes)];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  }

  get(projectId: string, setId: string): ClashSetWithClashes {
    if (!/^cls_[0-9A-Z]+$/.test(setId)) throw new ClashError("not_found", "Clash set not found");
    const set = this.o.dir
      ? (() => {
          const f = join(this.folder(projectId), `${setId}.json`);
          return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as ClashSetWithClashes) : undefined;
        })()
      : this.mem.get(setId);
    if (!set || set.projectId !== projectId) throw new ClashError("not_found", "Clash set not found");
    return set;
  }

  list(projectId: string, setId: string, filter: { test?: string; status?: ClashStatus } = {}): ClashSetWithClashes {
    const set = this.get(projectId, setId);
    return { ...set, clashes: set.clashes.filter((c) => (!filter.test || c.test === filter.test) && (!filter.status || c.status === filter.status)) };
  }

  /** The newest set, for the agent tool when it names none. */
  latest(projectId: string): ClashSet | undefined {
    return this.sets(projectId)[0];
  }

  delete(projectId: string, setId: string): boolean {
    this.get(projectId, setId);
    if (!this.o.dir) return this.mem.delete(setId);
    rmSync(join(this.folder(projectId), `${setId}.json`), { force: true });
    return true;
  }

  /** One issue per clash; a clash that already has an issue is skipped. */
  makeIssues(projectId: string, setId: string, clashIds: string[], createdBy: string): { created: Issue[]; skipped: number } {
    const set = this.get(projectId, setId);
    const existing = new Set(this.o.issues.list(projectId).flatMap((i) => (i.source.kind === "clash" && (i.source as { clashSetId?: string }).clashSetId === setId ? [String((i.source as { clashId?: unknown }).clashId)] : [])));
    const want = new Set(clashIds);
    const picked = set.clashes.filter((c) => want.has(c.id));
    const fresh = picked.filter((c) => !existing.has(c.id));
    const created = this.o.issues.add(
      projectId,
      fresh.map((c) => ({
        title: `${c.test}: ${c.name} — ${elementLabel(c.a)} × ${elementLabel(c.b)}`.slice(0, 300),
        description: [
          `Clash ${c.name} of test "${c.test}" (${set.file}).`,
          c.distance !== undefined ? `Distance ${c.distance}${set.units ? ` ${set.units}` : ""}.` : "",
          c.grid || c.level ? `At ${[c.grid, c.level].filter(Boolean).join(", ")}.` : "",
          c.description ?? "",
        ].filter(Boolean).join(" "),
        status: c.status === "resolved" || c.status === "approved" ? "resolved" : "open",
        priority: c.distance !== undefined && c.distance < -0.05 ? "high" : "normal",
        labels: ["clash", c.test],
        elements: [issueElement(c.a), issueElement(c.b)].filter((e): e is IssueElement => !!e),
        ...(c.point || c.grid || c.level ? { location: { ...(c.point ? { point: c.point } : {}), ...(c.grid ? { grid: c.grid } : {}), ...(c.level ? { level: c.level } : {}) } } : {}),
        source: { kind: "clash", clashSetId: setId, clashId: c.id, test: c.test, file: set.file },
        createdBy,
      })),
    );
    return { created, skipped: picked.length - fresh.length };
  }
}

function strip(s: ClashSetWithClashes): ClashSet {
  const { clashes: _c, ...rest } = s;
  return rest;
}
