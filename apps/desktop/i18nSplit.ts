import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

/**
 * The message catalogue is about 70 KiB gzip per language, and most of it belongs to views that open
 * later. The build therefore cuts each catalogue (en.ts, vi.ts) into two modules by namespace:
 *
 *   `./en.ts?startup`  the namespaces the code that runs at start reads (STARTUP_NAMESPACES)
 *   `./en.ts?later`    every other namespace, loaded at idle and before a lazy view renders
 *
 * en.ts and vi.ts stay whole and typed: tests and the type of a message key use them as they are.
 * i18nStartup.test.ts keeps STARTUP_NAMESPACES complete: it reads the code that start-up imports.
 */
export const STARTUP_NAMESPACES: readonly string[] = [
  "app", "approvals", "artifact", "auto", "autoApprove", "changeBars", "chat", "cite", "clip", "common",
  "composer", "context", "cs", "flow", "folderAsk", "greet", "hub", "labels", "learn", "live", "msg",
  "panel", "progress", "project", "projectMenu", "promptLink", "queue", "route", "run", "startup", "steps", "sub",
  "summary", "tchat", "updates",
];

/** The namespace blocks of a catalogue file: `  name: { ... },` at two spaces of indent, comments kept with the block after them. */
export function splitCatalogue(source: string, startup: readonly string[] = STARTUP_NAMESPACES): { startup: string; later: string } {
  const lines = source.split("\n");
  const open = lines.findIndex((l) => /^export const (en|vi)\b.*=\s*\{\s*$/.test(l));
  if (open < 0) throw new Error("The catalogue's object literal was not found");
  let close = lines.length - 1;
  while (close > open && !/^\};?\s*$/.test(lines[close]!)) close--;
  const start: string[] = [];
  const later: string[] = [];
  let target = later;
  for (const line of lines.slice(open + 1, close)) {
    const head = /^ {2}([A-Za-z0-9_]+): \{/.exec(line);
    if (head) target = startup.includes(head[1]!) ? start : later;
    target.push(line);
  }
  return { startup: `export default {\n${start.join("\n")}\n};\n`, later: `export default {\n${later.join("\n")}\n};\n` };
}

const QUERY = /\/i18n\/(en|vi)\.ts\?(startup|later)$/;

/** Serves `./en.ts?startup`, `./en.ts?later` and the same for vi (see STARTUP_NAMESPACES). */
export function catalogueParts(): Plugin {
  return {
    name: "t3lab-catalogue-parts",
    enforce: "pre",
    load(id) {
      const m = QUERY.exec(id);
      if (!m) return null;
      const file = id.slice(0, id.indexOf("?"));
      this.addWatchFile(file);
      return { code: splitCatalogue(readFileSync(file, "utf8"))[m[2] as "startup" | "later"], map: null };
    },
  };
}
