/**
 * Checks that run after each change set (docs/architecture.md 5.8, 12.2 v1). The definitions are
 * data in data/checks/<projectId>.json (edited in the project settings). After Apply, or Apply to a
 * copy, ChangeSets runs the enabled ones that fit the set: file checks read the written files,
 * Revit checks read element values through the add-in (`elements.values`) or, for a copy, from the
 * add-in's answer before it closed the copy.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { checkTarget, ChecksSchema, DEFAULT_CHECKS, globMatch, ifcGuidFromUniqueId, MAX_CHECK_FAILURES, type CheckDef, type CheckFailure, type CheckResult } from "@t3lab/protocol";
import { parse as parseYaml } from "yaml";
import { resultJson, type WireCallResult } from "../hosts/client.js";
import type { RulePackSource } from "../rules/run.js";


export class ChecksError extends Error {}

/** checks.json per project. A project without a file uses DEFAULT_CHECKS. */
export class ChecksStore {
  private readonly mem = new Map<string, CheckDef[]>();

  /** The project file layer (F03): the user's checks with the project's on/off and naming rules applied, for what runs. */
  overlay?: (projectId: string, base: CheckDef[]) => CheckDef[];

  /** The installed rule packs, for checks of kind rule_pack (rules/run.ts). */
  packs?: RulePackSource;

  constructor(private readonly dir: string | null) {}

  fileOf(projectId: string): string | undefined {
    if (!this.dir) return undefined;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(projectId)) throw new ChecksError("Bad project id");
    return join(this.dir, `${projectId}.json`);
  }

  get(projectId: string): { checks: CheckDef[]; file?: string; defaults: boolean } {
    const file = this.fileOf(projectId);
    const mem = this.mem.get(projectId);
    if (mem) return { checks: structuredClone(mem), ...(file ? { file } : {}), defaults: false };
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as { checks?: unknown };
        const parsed = ChecksSchema.safeParse(raw.checks ?? []);
        if (parsed.success) return { checks: parsed.data as CheckDef[], file, defaults: false };
        console.error(`[core] ${file} not loaded: ${parsed.error.issues[0]?.message}`);
      } catch (err) {
        console.error(`[core] ${file} not loaded: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { checks: structuredClone(DEFAULT_CHECKS), ...(file ? { file } : {}), defaults: true };
  }

  set(projectId: string, checks: unknown): { checks: CheckDef[]; file?: string; defaults: boolean } {
    const parsed = ChecksSchema.safeParse(checks);
    if (!parsed.success) throw new ChecksError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const list = parsed.data as CheckDef[];
    const ids = new Set<string>();
    for (const c of list) {
      if (ids.has(c.id)) throw new ChecksError(`Two checks have the id "${c.id}".`);
      ids.add(c.id);
    }
    const file = this.fileOf(projectId);
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, checks: list }, null, 1));
      renameSync(`${file}.tmp`, file);
    } else this.mem.set(projectId, list);
    return { checks: structuredClone(list), ...(file ? { file } : {}), defaults: false };
  }

  /** The enabled checks of a project for one target. */
  enabled(projectId: string | null | undefined, target: "files" | "revit"): CheckDef[] {
    if (!projectId) return target === "files" ? [] : DEFAULT_CHECKS.filter((c) => checkTarget(c.kind) === "revit");
    const base = this.get(projectId).checks;
    return (this.overlay ? this.overlay(projectId, base) : base).filter((c) => c.enabled && checkTarget(c.kind) === target);
  }
}

const now = () => new Date().toISOString();

function result(def: CheckDef, failures: CheckFailure[], checked: number, okMessage: string, failMessage: (n: number) => string, extra: Partial<CheckResult> = {}, maxFailures = MAX_CHECK_FAILURES): CheckResult {
  return {
    checkId: def.id, name: def.name, kind: def.kind,
    status: failures.length ? "failed" : "passed",
    message: failures.length ? failMessage(failures.length) : okMessage,
    failures: failures.slice(0, maxFailures), failed: failures.length, checked, ranAt: now(), ...extra,
  };
}

export function errorResult(def: CheckDef, message: string, status: "error" | "skipped" = "error"): CheckResult {
  return { checkId: def.id, name: def.name, kind: def.kind, status, message, failures: [], failed: 0, checked: 0, ranAt: now() };
}

/* ---------------- files ---------------- */

const LINK = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;

/**
 * Runs the file checks on the files a set wrote. `base` is where they are now (the project folder, or
 * the copy folder); a Markdown link may also point to a file that is only in `fallback` (the project
 * folder, when the copy holds only the changed files).
 */
export async function runFileChecks(defs: readonly CheckDef[], base: string, paths: readonly string[], fallback?: string): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const def of defs) {
    if (def.kind !== "json_parse" && def.kind !== "yaml_parse" && def.kind !== "markdown_links") continue;
    const files = paths.filter((p) => globMatch(def.glob, p));
    const failures: CheckFailure[] = [];
    try {
      for (const p of files) {
        let text: string;
        try {
          text = await readFile(join(base, p), "utf8");
        } catch (err) {
          failures.push({ path: p, message: `Could not read it: ${err instanceof Error ? err.message : String(err)}` });
          continue;
        }
        if (def.kind === "json_parse") {
          try {
            JSON.parse(text.replace(/^﻿/, ""));
          } catch (err) {
            const m = err instanceof Error ? err.message : String(err);
            const pos = /position (\d+)/.exec(m);
            const line = pos ? text.slice(0, Number(pos[1])).split("\n").length : undefined;
            failures.push({ path: p, ...(line ? { line } : {}), message: `Not valid JSON: ${m.replace(/\s+/g, " ").slice(0, 200)}` });
          }
        } else if (def.kind === "yaml_parse") {
          try {
            parseYaml(text, { prettyErrors: true, uniqueKeys: true });
          } catch (err) {
            const e = err as { message?: string; linePos?: { line: number }[] };
            failures.push({ path: p, ...(e.linePos?.[0]?.line ? { line: e.linePos[0].line } : {}), message: `Not valid YAML: ${(e.message ?? String(err)).split("\n")[0]}` });
          }
        } else {
          const lines = text.split("\n");
          lines.forEach((l, i) => {
            for (const m of l.matchAll(LINK)) {
              const target = m[1]!;
              if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("//")) continue;
              let rel: string;
              try {
                rel = decodeURIComponent(target.split("#")[0]!.split("?")[0]!);
              } catch {
                rel = target.split("#")[0]!;
              }
              if (!rel) continue;
              const fromDir = dirname(p);
              const inBase = resolve(base, fromDir, rel);
              const inFallback = fallback ? resolve(fallback, fromDir, rel) : undefined;
              const local = (x: string, root: string) => x.startsWith(resolve(root));
              const ok = (local(inBase, base) && existsSync(inBase)) || (!!inFallback && local(inFallback, fallback!) && existsSync(inFallback));
              if (!ok) failures.push({ path: p, line: i + 1, message: `Broken link: ${target}` });
            }
          });
        }
      }
    } catch (err) {
      out.push(errorResult(def, err instanceof Error ? err.message : String(err)));
      continue;
    }
    // A check with no file of this set to look at says nothing: it is left out.
    if (!files.length) continue;
    const what = (n: number) => (def.kind === "markdown_links" ? `${n} broken ${n === 1 ? "link" : "links"}` : `${n} ${n === 1 ? "file does" : "files do"} not parse`);
    out.push(result(def, failures, files.length, `${files.length} ${files.length === 1 ? "file" : "files"} checked`, what));
  }
  return out;
}

/* ---------------- Revit ---------------- */

/** One element as the add-in's elements.values gives it. */
export interface ElementValues {
  id: number;
  category?: string | null;
  name?: string | null;
  /** Sheet number for sheets. */
  number?: string | null;
  uniqueId?: string | null;
  ifcGuid?: string | null;
  values?: Record<string, string | null>;
}

/** What one Revit check asks the add-in for. */
export interface ValuesQuery {
  key: string;
  categories: string[];
  parameters: string[];
  /** Only these elements (scope "changed"). */
  ids?: number[];
}

/** The add-in queries the Revit checks need (warnings come separately). */
export function revitQueries(defs: readonly CheckDef[], changedIds: readonly number[]): ValuesQuery[] {
  const out: ValuesQuery[] = [];
  for (const d of defs) {
    const ids = d.kind !== "revit_warnings" && "scope" in d && d.scope === "changed" ? { ids: [...new Set(changedIds)] } : {};
    if (d.kind === "revit_naming") {
      const cat = d.target === "sheets" ? "OST_Sheets" : d.target === "views" ? "OST_Views" : (d.category ?? "");
      const special = d.field === "name" || d.field === "number";
      out.push({ key: d.id, categories: cat ? [cat] : [], parameters: special ? [] : [d.field], ...ids });
    } else if (d.kind === "revit_parameters") {
      out.push({ key: d.id, categories: d.categories, parameters: d.parameters, ...ids });
    }
  }
  return out;
}

const failureOf = (e: ElementValues, message: string): CheckFailure => {
  const ifc = e.ifcGuid || (e.uniqueId ? ifcGuidFromUniqueId(e.uniqueId) : undefined);
  return { elementId: e.id, message, ...(e.category ? { category: e.category } : {}), ...(e.name ? { name: e.name } : {}), ...(e.uniqueId ? { uniqueId: e.uniqueId } : {}), ...(ifc ? { ifcGuid: ifc } : {}) };
};

/**
 * Evaluates the Revit checks. `values` has the add-in's answer per query key; `before` / `after` are
 * the warning counts (undefined when they could not be read).
 */
export function evaluateRevitChecks(
  defs: readonly CheckDef[],
  values: Record<string, ElementValues[] | { error: string }>,
  warnings: { before?: number; after?: number },
  changedIds: readonly number[],
  o: { maxFailures?: number } = {},
): CheckResult[] {
  const max = o.maxFailures ?? MAX_CHECK_FAILURES;
  const out: CheckResult[] = [];
  for (const def of defs) {
    if (def.kind === "revit_warnings") {
      if (warnings.before === undefined || warnings.after === undefined) {
        out.push(errorResult(def, "Revit's warning count could not be read before and after.", "skipped"));
        continue;
      }
      const grew = warnings.after - warnings.before;
      const r = result(def, [], 1, warnings.after === warnings.before ? `${warnings.after} warnings, no change` : `${warnings.before} → ${warnings.after} warnings`, () => "", { before: warnings.before, after: warnings.after });
      if (grew > def.maxNew) Object.assign(r, { status: "failed", failed: grew, message: `${grew} new Revit ${grew === 1 ? "warning" : "warnings"} (${warnings.before} → ${warnings.after})${def.maxNew ? `, more than the ${def.maxNew} allowed` : ""}` });
      out.push(r);
      continue;
    }
    if (def.kind !== "revit_naming" && def.kind !== "revit_parameters") continue;
    if ("scope" in def && def.scope === "changed" && !changedIds.length) {
      out.push(errorResult(def, "No element was changed, so there was nothing to check.", "skipped"));
      continue;
    }
    const v = values[def.id];
    if (!v) {
      out.push(errorResult(def, "The add-in did not answer this check.", "skipped"));
      continue;
    }
    if (!Array.isArray(v)) {
      out.push(errorResult(def, v.error));
      continue;
    }
    const failures: CheckFailure[] = [];
    if (def.kind === "revit_naming") {
      let re: RegExp;
      try {
        re = new RegExp(def.pattern);
      } catch {
        out.push(errorResult(def, `Not a valid regular expression: ${def.pattern}`));
        continue;
      }
      const label = def.target === "sheets" ? (def.field === "number" ? "Sheet number" : "Sheet name") : def.target === "views" ? "View name" : def.field === "name" ? "Name" : def.field;
      for (const e of v) {
        const val = def.field === "name" ? e.name : def.field === "number" ? e.number : e.values?.[def.field];
        if (val === null || val === undefined || !re.test(val)) failures.push(failureOf(e, `${label} ${val ? `"${val}"` : "(empty)"} does not match ${def.pattern}`));
      }
      const noun = def.target === "sheets" ? "sheets" : def.target === "views" ? "views" : "elements";
      out.push(result(def, failures, v.length, v.length ? `${v.length} ${noun} match` : `No ${noun} to check`, (n) => `${n} of ${v.length} ${noun} break the rule`, {}, max));
    } else {
      for (const e of v) {
        const empty = def.parameters.filter((p) => {
          const x = e.values?.[p];
          return x === null || x === undefined || x.trim() === "";
        });
        if (empty.length) failures.push(failureOf(e, `Empty: ${empty.join(", ")}`));
      }
      out.push(result(def, failures, v.length, v.length ? `${v.length} elements have the parameters filled` : "No element of these categories to check", (n) => `${n} of ${v.length} elements have empty parameters`, {}, max));
    }
  }
  return out;
}

/** One read call to the Revit add-in (tools/call); the caller picks the window, the agent name and the lane. */
export type RevitRead = (name: string, args: Record<string, unknown>) => Promise<WireCallResult>;

/**
 * The values one check needs, from query_elements (fields per element, pages of 500, at most 40
 * pages), filtered to `q.ids` when the check looks at changed elements only. `pin` is added to each
 * call (e.g. `revit_document`).
 */
export async function readElementValues(call: RevitRead, q: ValuesQuery, pin: Record<string, unknown> = {}): Promise<ElementValues[]> {
  if (!q.categories.length) throw new Error("This check names no category.");
  const sheets = q.categories.some((c) => /^(OST_Sheets|Sheets)$/i.test(c));
  const fields = [...new Set([...q.parameters, ...(sheets ? ["Sheet Number"] : [])])];
  const want = q.ids ? new Set(q.ids) : undefined;
  const out: ElementValues[] = [];
  const text = (v: unknown) => (v === null || v === undefined ? null : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));
  for (let offset = 0, page = 0; page < 40; page++) {
    const j = resultJson<{ elements?: { id?: unknown; category?: unknown; name?: unknown; values?: Record<string, unknown> }[]; next_offset?: unknown }>(
      await call("query_elements", { categories: q.categories, detail: "summary", ...(fields.length ? { fields } : {}), limit: 500, offset, ...pin }),
    );
    for (const e of j.elements ?? []) {
      const id = typeof e.id === "number" ? e.id : Number(e.id);
      if (!Number.isFinite(id) || (want && !want.has(id))) continue;
      const values = Object.fromEntries(Object.entries(e.values ?? {}).map(([k, v]) => [k, text(v)]));
      out.push({ id, category: text(e.category), name: text(e.name), ...(sheets ? { number: values["Sheet Number"] ?? null } : {}), values });
    }
    if (typeof j.next_offset !== "number" || j.next_offset <= offset) break;
    offset = j.next_offset;
  }
  return out;
}

/* ---------------- the whole project folder ---------------- */

/** Limits of a walk over a project folder (scheduled checks, scope "document"). */
export const FOLDER_WALK = { maxFiles: 20_000, maxDepth: 12, maxFileBytes: 10 * 1024 * 1024 } as const;

/**
 * The files of a project folder whose path matches one of `globs`, relative with "/" separators.
 * Hidden entries (".git", ".t3lab", …) and node_modules are left out, links are not followed, and
 * files over FOLDER_WALK.maxFileBytes are skipped. `truncated` says the walk stopped at maxFiles.
 */
export async function projectFiles(root: string, globs: readonly string[], o: { signal?: AbortSignal } = {}): Promise<{ paths: string[]; truncated: boolean }> {
  const base = resolve(root);
  const paths: string[] = [];
  let seen = 0;
  let truncated = false;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > FOLDER_WALK.maxDepth || truncated || o.signal?.aborted) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile()) {
        if (++seen > FOLDER_WALK.maxFiles) {
          truncated = true;
          return;
        }
        const rel = relative(base, full).split(sep).join("/");
        if (!globs.some((g) => globMatch(g, rel))) continue;
        try {
          if ((await stat(full)).size > FOLDER_WALK.maxFileBytes) continue;
        } catch {
          continue;
        }
        paths.push(rel);
      }
      if (truncated) return;
    }
  };
  await walk(base, 0);
  return { paths, truncated };
}
