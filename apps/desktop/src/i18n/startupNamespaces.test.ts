import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STARTUP_KEYS, STARTUP_NAMESPACES, splitCatalogue } from "../../i18nSplit";
import { en } from "./en";
import { vi } from "./vi";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

function resolveImport(from: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = join(dirname(from), spec);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((f) => existsSync(f) && statSync(f).isFile());
}

/** The files the start loads: what main.tsx and App.tsx import for good (a dynamic import() and a type import are not followed). */
function startupFiles(): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, "utf8");
    for (const m of code.matchAll(/^(?:import|export)\s+(?!type\b)([^;]*?)\s*from\s+["']([^"']+)["']/gms)) {
      if (/^\{\s*type\s/.test(m[1]!) && !m[1]!.includes(",")) continue;
      const next = resolveImport(file, m[2]!);
      if (next) visit(next);
    }
    for (const m of code.matchAll(/^import\s+["']([^"']+)["']/gm)) {
      const next = resolveImport(file, m[1]!);
      if (next) visit(next);
    }
  };
  visit(join(SRC, "main.tsx"));
  visit(join(SRC, "App.tsx"));
  return [...seen];
}

/** Namespaces that start-up files mention but only a lazy view calls (and a lazy view waits for the whole catalogue). */
const LATER_ONLY = new Set([
  "conn", // core/secrets.ts: serverKeyHint, called by the Connections and Settings panels
  "ateam", // ChatView: the note of the /team command, said when the user types it
]);

const evaluate = (code: string) => new Function(code.replace("export default", "return"))() as Record<string, unknown>;

describe("the catalogue cut by namespace (i18nSplit.ts)", () => {
  it("startup and later together are the whole catalogue, in en and in vi", () => {
    for (const [name, whole] of [["en", en], ["vi", vi]] as const) {
      const parts = splitCatalogue(readFileSync(join(SRC, "i18n", `${name}.ts`), "utf8"));
      const startup = evaluate(parts.startup);
      const later = evaluate(parts.later);
      expect(Object.keys(startup).sort()).toEqual([...STARTUP_NAMESPACES, ...Object.keys(STARTUP_KEYS)].sort());
      const merged: Record<string, unknown> = { ...later };
      for (const [ns, block] of Object.entries(startup)) merged[ns] = { ...(later[ns] as object), ...(block as object) };
      expect(merged).toEqual(whole);
      // Only a namespace cut by key is in both parts, and its keys are in one of them.
      expect(Object.keys(later).filter((ns) => ns in startup).sort()).toEqual(Object.keys(STARTUP_KEYS).sort());
      for (const [ns, keys] of Object.entries(STARTUP_KEYS)) {
        expect(Object.keys(startup[ns] as object).sort()).toEqual([...keys].sort());
        expect(Object.keys(later[ns] as object).some((k) => keys.includes(k))).toBe(false);
      }
      expect(STARTUP_NAMESPACES.some((ns) => ns in STARTUP_KEYS)).toBe(false);
    }
  });

  it("STARTUP_NAMESPACES holds every namespace the start-up code reads", () => {
    const names = new Set(Object.keys(en));
    const missing = new Map<string, string[]>();
    for (const file of startupFiles()) {
      const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
      for (const m of code.matchAll(/["'`]([A-Za-z0-9_]+)\.([A-Za-z0-9_]+|\$\{)/g)) {
        const [, ns, key] = m as unknown as [string, string, string];
        if (!names.has(ns) || STARTUP_NAMESPACES.includes(ns) || LATER_ONLY.has(ns)) continue;
        if (key !== "${" && !(key in (en as Record<string, Record<string, unknown>>)[ns]!)) continue; // not a message key (a Core method, an event type)
        if (key !== "${" && STARTUP_KEYS[ns]?.includes(key)) continue;
        missing.set(ns, [...(missing.get(ns) ?? []), file.slice(SRC.length + 1)]);
      }
    }
    expect([...missing].map(([ns, files]) => `${ns}: ${[...new Set(files)].join(", ")}`)).toEqual([]);
  });

  it("keeps lazy views out of the start-up list", () => {
    // A namespace listed here but read by no start-up file only makes the first download larger.
    const used = new Set<string>();
    for (const file of startupFiles()) {
      const code = readFileSync(file, "utf8");
      for (const m of code.matchAll(/["'`]([A-Za-z0-9_]+)\.(?:[A-Za-z0-9_]+|\$\{)/g)) used.add(m[1]!);
    }
    expect(STARTUP_NAMESPACES.filter((ns) => !used.has(ns))).toEqual([]);
    const usedKeys = new Set<string>();
    for (const file of startupFiles()) {
      for (const m of readFileSync(file, "utf8").matchAll(/["'`]([A-Za-z0-9_]+\.[A-Za-z0-9_]+)["'`]/g)) usedKeys.add(m[1]!);
    }
    expect(Object.entries(STARTUP_KEYS).flatMap(([ns, keys]) => keys.map((k) => `${ns}.${k}`).filter((k) => !usedKeys.has(k)))).toEqual([]);
    expect(STARTUP_NAMESPACES.filter((ns) => LATER_ONLY.has(ns))).toEqual([]);
  });
});
