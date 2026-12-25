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
  "app", "approvals", "changeBars", "chat", "cite", "clip", "composer", "context", "flow", "folderAsk", "greet",
  "labels", "lanes", "msg", "panel", "progress", "run", "startup", "steps", "suggest", "summary", "updates",
];

/**
 * Namespaces of which only some keys are read at start (the rest belongs to lazy views): the start
 * module holds just these keys, the later module the others. A namespace is in STARTUP_NAMESPACES or
 * here, not in both. The i18n loader merges the two per namespace.
 */
export const STARTUP_KEYS: Readonly<Record<string, readonly string[]>> = {
  cs: ["docDrawing", "docModel", "docProject", "element", "entities", "entity", "entityHandle", "nounElements", "nounEntities", "nounObjects", "object", "objects"],
  learn: ["saveRun", "saveRunTitle"],
  lm: ["chip"],
  tchat: ["cmdTeam", "cmdTeamAmbiguous", "cmdTeamNone", "cmdTeamPick", "groupAgents", "groupFiles", "groupKnowledge", "groupTeams", "mentionMemberNotReady", "mentionNotReady", "menuLabel", "newChatMenu", "planCmd", "planLock", "planStartFailed", "teamLeadLine", "teamMembers"],
  hub: ["anotherAgent", "answer", "answered", "askedTask", "inChangeSet", "noMessages", "openChatOf", "orType", "questionFrom", "roundRobin", "task", "thinking", "toolCalls", "typeAnswer", "waits", "working", "yourAnswer"],
  auto: ["picked", "pickerAuto", "pickerAutoEmpty", "pickerNote", "pickerSetUp", "pickerTitle", "reasonInvalidOutput", "reasonLoop", "reasonNoProgress", "reasonPick", "reasonProviderError", "reasonTooSlow", "reasonToolErrors", "summaryModels", "switched", "switchedSummary", "voteDown", "voteUp"],
  route: ["auto", "autoNote"],
  pick: ["appOption", "disciplines", "missing", "moreApps", "off", "otherApps", "ready"],
  apps: ["connected", "notConnected"],
  promptLink: ["copied", "copy", "copyCut", "copyFailed", "copyTitle", "copyWeb", "copyWebTitle"],
  projectMenu: ["schedules"],
  artifact: ["delete", "deleteAsk", "deleteFailed", "deleted", "familySaveFailed", "fromChat", "open", "openAs", "openAsFailed", "openAsHint", "openAsNoChat", "restore", "restoreFailed", "savePdfFailed", "typeCode", "typeCsv", "typeFamily", "typeHtml", "typeMarkdown", "typeMermaid", "typeSvg"],
  live: ["alwaysFor", "backOne", "backToLive", "chatViews", "clockOf", "consentText", "dontSend", "fallbackCloud", "graph", "leaves", "nextEvent", "noRuns", "pause", "play", "readOnly", "replay", "replayPos", "replaySpeed", "sendChat", "sendTo", "sequence", "startWord", "thisProject"],
  queue: ["full", "queueBtn", "sendsAfter"],
  project: ["bar", "browse", "browseFileTitle", "browseTitle", "chooseFolder", "folderTitle", "newProject", "projects", "settingsMenu"],
  common: ["agent", "assistant", "cancel", "close", "copied", "copy", "deny", "done", "error", "failed", "loading", "model", "more", "page", "provider", "remove", "review", "running", "stop", "stopped", "waiting", "you"],
  sub: ["title"],
  autoApprove: ["breaker", "capped", "chipLabel", "locked", "menuTitle", "stop", "stopTitle", "summary", "summaryTitle", "undo", "undoFailed", "undone", "viewerReads"],
};

/**
 * The namespace blocks of a catalogue file: `  name: { ... },` at two spaces of indent, comments kept with the
 * block after them. A namespace in `startupKeys` is cut by key (a key is `    name: ...` at four spaces, with its
 * comment lines before it and any lines after it that are indented deeper).
 */
export function splitCatalogue(
  source: string,
  startup: readonly string[] = STARTUP_NAMESPACES,
  startupKeys: Readonly<Record<string, readonly string[]>> = STARTUP_KEYS,
): { startup: string; later: string } {
  const lines = source.split("\n");
  const open = lines.findIndex((l) => /^export const (en|vi)\b.*=\s*\{\s*$/.test(l));
  if (open < 0) throw new Error("The catalogue's object literal was not found");
  let close = lines.length - 1;
  while (close > open && !/^\};?\s*$/.test(lines[close]!)) close--;
  const start: string[] = [];
  const later: string[] = [];
  let target = later;
  let keys: readonly string[] | undefined; // the start keys of the namespace being cut by key
  let pending: string[] = []; // comment lines waiting for the key they belong to
  for (const line of lines.slice(open + 1, close)) {
    const head = /^ {2}([A-Za-z0-9_]+): \{/.exec(line);
    if (head) {
      keys = /: \{$/.test(line) ? startupKeys[head[1]!] : undefined;
      if (keys) {
        start.push(...pending, line);
        later.push(line);
        pending = [];
        target = later;
        continue;
      }
      target = startup.includes(head[1]!) ? start : later;
    } else if (keys) {
      if (line === "  },") {
        later.push(...pending);
        pending = [];
        start.push(line);
        later.push(line);
        keys = undefined;
        continue;
      }
      const key = /^ {4}([A-Za-z0-9_]+):/.exec(line);
      if (key) {
        target = keys.includes(key[1]!) ? start : later;
        target.push(...pending);
        pending = [];
      } else if (/^ {4}(\/\/|\/\*)/.test(line)) {
        pending.push(line);
        continue;
      }
    }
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
