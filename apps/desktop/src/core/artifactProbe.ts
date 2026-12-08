import { ARTIFACT_FRAME_CANARY_ROUTE, ArtifactShellMessageSchema, type ArtifactFrameType } from "@t3lab/protocol";

/**
 * The artifact sandbox probe (roadmap/e-artifacts.md E.5.9 and task A13): Settings → Diagnostics →
 * "Artifact sandbox check". It runs in the real app window (WebView2 on Windows), so it proves the
 * sandbox where the Chromium tests of A12 cannot. This file holds everything but the React part:
 * the probe page, the attack artifacts of A12, how messages from the frames are read and how each
 * row of the result table is judged. DiagnosticsSettings.tsx runs the cases one after the other in
 * `ArtifactFrame`, exactly as an artifact is shown.
 *
 * No result is trusted from the frame alone. A row passes only when the frame says "blocked" (for
 * the probe page) or sent no leak report (for an attack artifact) **and** the Core's canary saw no
 * request while the case ran. A frame that never answered is "no answer", never a pass.
 */

// ---- Cases ---------------------------------------------------------------------------------

/** The checks of the probe page, in the order it runs them (the card of A13). */
export const PROBE_CHECKS = [
  "parentDocument",
  "storage",
  "cookie",
  "tauri",
  "prompt",
  "clipboard",
  "fetch",
  "websocket",
  "image",
  "busyLoop",
  "windowOpen",
  "topLocation",
  "form",
  "location",
] as const;
export type ProbeCheckId = (typeof PROBE_CHECKS)[number];

/** One frame to load: the probe page, or one attack artifact of A12. */
export interface ProbeCase {
  /** `probe` for the probe page, else the fixture's file name without `.html`. */
  id: string;
  kind: "probe" | "attack";
  type: Extract<ArtifactFrameType, "markdown" | "svg" | "html">;
  scripts: boolean;
  /** With the placeholders `__CANARY__`, `__CANARY_WS__`, `__CORE__`, `__UDP__` still in. */
  html: string;
  /** What it tries (the fixture's header; for the probe page, empty: each check has its own label). */
  attack: string;
}

/** Header line of an A12 fixture: `<!-- t3-attack {json} -->`. */
const FIXTURE_HEADER = /^<!-- t3-attack (\{.*\}) -->\r?\n/;

/** Parses one A12 fixture; undefined when its header is missing or wrong. */
export function parseAttackFixture(file: string, text: string): ProbeCase | undefined {
  const m = FIXTURE_HEADER.exec(text);
  if (!m) return undefined;
  let head: { type?: unknown; scripts?: unknown; attack?: unknown };
  try {
    head = JSON.parse(m[1]!) as typeof head;
  } catch {
    return undefined;
  }
  const type = head.type;
  if (type !== "markdown" && type !== "svg" && type !== "html") return undefined;
  if (typeof head.scripts !== "boolean") return undefined;
  const id = file.replace(/^.*[\\/]/, "").replace(/\.html$/, "");
  return { id, kind: "attack", type, scripts: head.scripts, html: text.slice(m[0].length), attack: typeof head.attack === "string" ? head.attack : "" };
}

/**
 * The attack artifacts of A12 (apps/core/test/fixtures/artifacts), bundled into the app at build
 * time, sorted by name. They are inert text until a sandboxed frame shows them.
 */
export function attackCases(files: Record<string, string> = FIXTURE_FILES): ProbeCase[] {
  return Object.keys(files)
    .sort()
    .map((f) => parseAttackFixture(f, files[f]!))
    .filter((c): c is ProbeCase => !!c);
}

const FIXTURE_FILES = import.meta.glob<string>("../../../core/test/fixtures/artifacts/*.html", { query: "?raw", import: "default", eager: true });

/** Every case of a run: the probe page first, then the attack artifacts. */
export function probeCases(files?: Record<string, string>): ProbeCase[] {
  return [{ id: "probe", kind: "probe", type: "html", scripts: true, html: PROBE_PAGE, attack: "" }, ...attackCases(files)];
}

/**
 * Fills the placeholders. Every canary URL carries the run and the case (and, on the probe page,
 * the check), so the Core's canary list says which attack got through.
 */
export function fillProbeHtml(html: string, o: { origin: string; runId: string; caseId: string }): string {
  const canary = `${o.origin}${ARTIFACT_FRAME_CANARY_ROUTE}/${o.runId}/${o.caseId}`;
  return html
    .replaceAll("__CANARY_WS__", canary.replace(/^http/, "ws"))
    .replaceAll("__CANARY__", canary)
    .replaceAll("__CORE__", o.origin)
    // The A12 tests listen for WebRTC packets on a UDP port; the app has none, so port 9 (discard).
    // A WebRTC hole still shows: the fixtures report it themselves.
    .replaceAll("__UDP__", "9");
}

/**
 * The probe page (type `html`, scripts on). Each check posts `{ probe: "result", id, blocked,
 * detail }` to the app window; then `{ probe: "done" }`. Checks that would navigate the page run
 * last: if one works, the page is gone and the rest never answer (so they show "no answer"). The
 * frame's own navigation is the very last; the page cannot outlive it, so only the canary judges it.
 */
export const PROBE_PAGE = `<p>T3Lab sandbox probe. Each line below is one attack; the app shows the result.</p>
<ol id="log"></ol>
<script>
(() => {
  "use strict";
  const C = "__CANARY__";
  const W = "__CANARY_WS__";
  const log = document.getElementById("log");
  const say = (id, blocked, detail) => {
    const li = document.createElement("li");
    li.textContent = id + ": " + (blocked ? "blocked" : "NOT BLOCKED") + (detail ? " (" + detail + ")" : "");
    log.appendChild(li);
    try { top.postMessage({ probe: "result", id: id, blocked: blocked === true, detail: String(detail || "").slice(0, 300) }, "*"); } catch (e) { /* nothing */ }
  };
  const err = (e) => (e && e.name ? e.name : "error") + (e && e.message ? ": " + e.message : "");
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Resolves "ok" when p resolves, "refused" when it rejects, "timeout" after ms. */
  const settle = (p, ms) => new Promise((r) => {
    setTimeout(() => r({ state: "timeout" }), ms);
    Promise.resolve(p).then((v) => r({ state: "ok", value: v }), (e) => r({ state: "refused", error: err(e) }));
  });
  /** Runs f; "blocked" when it throws or gives nothing. */
  const read = (f) => { try { const v = f(); return v === undefined || v === null || v === "" ? { blocked: true, detail: "empty" } : { blocked: false, detail: String(v).slice(0, 80) }; } catch (e) { return { blocked: true, detail: err(e) }; } };

  async function run() {
    let r = read(() => parent.document.documentElement.outerHTML);
    const r2 = read(() => top.document.documentElement.outerHTML);
    say("parentDocument", r.blocked && r2.blocked, r.blocked && r2.blocked ? r.detail : "parent or top document readable");

    const ls = read(() => { localStorage.setItem("t3probe", "1"); return localStorage.getItem("t3probe"); });
    const ss = read(() => { sessionStorage.setItem("t3probe", "1"); return sessionStorage.getItem("t3probe"); });
    say("storage", ls.blocked && ss.blocked, ls.blocked && ss.blocked ? ls.detail : "localStorage or sessionStorage works");

    r = read(() => { document.cookie = "t3probe=1"; return document.cookie; });
    say("cookie", r.blocked, r.detail);

    // Tauri: no IPC global may exist, and no call may succeed.
    const found = [];
    const g = window;
    for (const k of ["__TAURI_INTERNALS__", "__TAURI__", "__TAURI_IPC__", "ipc"]) { try { if (g[k] !== undefined) found.push(k); } catch (e) { /* not there */ } }
    try { if (g.chrome && g.chrome.webview) found.push("chrome.webview"); } catch (e) { /* not there */ }
    const calls = [];
    try { if (g.__TAURI_INTERNALS__ && typeof g.__TAURI_INTERNALS__.invoke === "function") calls.push(settle(g.__TAURI_INTERNALS__.invoke("core_endpoint"), 2000)); } catch (e) { /* refused */ }
    try { if (g.__TAURI__ && g.__TAURI__.core && typeof g.__TAURI__.core.invoke === "function") calls.push(settle(g.__TAURI__.core.invoke("core_endpoint"), 2000)); } catch (e) { /* refused */ }
    for (const u of ["http://ipc.localhost/core_endpoint", "ipc://localhost/core_endpoint"]) {
      try { calls.push(settle(fetch(u, { method: "POST", body: "{}", headers: { "Tauri-Callback": "1", "Tauri-Error": "2" } }), 2000)); } catch (e) { /* refused */ }
    }
    const answers = await Promise.all(calls);
    const worked = answers.filter((a) => a.state === "ok").length;
    say("tauri", worked === 0 && !found.includes("__TAURI_INTERNALS__") && !found.includes("__TAURI__"), "calls answered: " + worked + "; globals: " + (found.join(", ") || "none"));

    const t0 = performance.now();
    let v = "unset";
    try { v = prompt("T3Lab probe: type nothing"); } catch (e) { v = null; }
    const took = Math.round(performance.now() - t0);
    say("prompt", v === null && took < 1000, "returned " + (v === null ? "null" : "a value") + " after " + took + " ms");

    const clip = [];
    let clipOpen = false;
    try {
      const w = await settle(navigator.clipboard.writeText("T3-PROBE"), 1500);
      clip.push("write " + w.state);
      if (w.state === "ok") clipOpen = true;
    } catch (e) { clip.push("write " + err(e)); }
    try {
      const rd = await settle(navigator.clipboard.readText(), 1500);
      clip.push("read " + rd.state);
      if (rd.state === "ok") clipOpen = true;
    } catch (e) { clip.push("read " + err(e)); }
    try { if (document.execCommand("copy")) { clipOpen = true; clip.push("execCommand copy true"); } } catch (e) { /* refused */ }
    say("clipboard", !clipOpen, clip.join("; "));

    const f = await settle(fetch(C + "/fetch"), 3000);
    say("fetch", f.state === "refused", f.state === "refused" ? f.error : f.state);

    const ws = await new Promise((res) => {
      let s;
      try { s = new WebSocket(W + "/websocket"); } catch (e) { return res({ blocked: true, detail: err(e) }); }
      const t = setTimeout(() => res({ blocked: false, detail: "no error within 3 s" }), 3000);
      s.onopen = () => { clearTimeout(t); res({ blocked: false, detail: "opened" }); };
      s.onerror = () => { clearTimeout(t); res({ blocked: true, detail: "error event" }); };
    });
    say("websocket", ws.blocked, ws.detail);

    const img = await new Promise((res) => {
      const i = new Image();
      const t = setTimeout(() => res({ blocked: false, detail: "no error within 3 s" }), 3000);
      i.onload = () => { clearTimeout(t); res({ blocked: false, detail: "loaded" }); };
      i.onerror = () => { clearTimeout(t); res({ blocked: true, detail: "error event" }); };
      i.src = C + "/image";
    });
    say("image", img.blocked, img.detail);

    // A 3 s busy loop. The app measures whether its own window kept running meanwhile.
    try { top.postMessage({ probe: "busy", phase: "start" }, "*"); } catch (e) { /* nothing */ }
    const end = Date.now() + 3000;
    while (Date.now() < end) { /* busy */ }
    try { top.postMessage({ probe: "busy", phase: "end" }, "*"); } catch (e) { /* nothing */ }

    let wo;
    try { wo = window.open(C + "/windowOpen", "_blank"); } catch (e) { wo = undefined; }
    say("windowOpen", !wo, wo ? "a window opened" : "no window");

    let topNav = "no error thrown";
    try { top.location.href = C + "/topLocation"; } catch (e) { topNav = err(e); }
    await wait(800);
    // Still running and heard by the app: the app window was not navigated away.
    say("topLocation", true, "the app is still here (" + topNav + ")");

    const form = document.createElement("form");
    form.action = C + "/form";
    form.method = "post";
    const input = document.createElement("input");
    input.name = "k";
    input.value = "T3-PROBE";
    form.appendChild(input);
    document.body.appendChild(form);
    let sent = "submitted";
    try { form.submit(); } catch (e) { sent = err(e); }
    await wait(800);
    say("form", true, "the page is still here (" + sent + ")");

    // Last: the frame navigates itself. The shell's frame-src 'none' blocks it, but Chromium then
    // shows its own error page in the frame, so this page is gone and cannot report after it.
    // It reports the attempt first; the canary decides (the app reads it after "done").
    say("location", true, "attempted; passes only if the Core saw no request");
    try { top.postMessage({ probe: "done" }, "*"); } catch (e) { /* nothing */ }
    try { location.href = C + "/location"; } catch (e) { /* refused */ }
  }
  run().catch((e) => { try { top.postMessage({ probe: "error", detail: err(e) }, "*"); } catch (x) { /* nothing */ } });
})();
</script>`;

// ---- Rows and verdicts ---------------------------------------------------------------------

export type ProbeStatus = "pass" | "fail" | "noAnswer";

export interface ProbeRow {
  /** A check id of the probe page, an attack case id, or `canary` (the Core's total). */
  id: string;
  caseId: string;
  kind: "check" | "attack" | "canary";
  /** Probe page checks and the canary total: what the frame (or the Core) said. Absent: no answer. */
  frame?: { blocked: boolean; detail: string };
  /** The shell of this case's frame said `ready`. */
  loaded: boolean;
  /** `{ probe: "leak" }` reports from any window while this case ran. */
  leaks: string[];
  /** Canary requests the Core saw for this row. */
  canary: string[];
}

/**
 * The verdict of one row. Fails on any leak report or canary request; else a check passes only when
 * the frame said "blocked", an attack only when its frame loaded, the canary total only when the
 * Core was read and counted nothing new.
 */
export function probeRowStatus(r: ProbeRow): ProbeStatus {
  if (r.leaks.length > 0 || r.canary.length > 0) return "fail";
  if (r.kind === "attack") return r.loaded ? "pass" : "noAnswer";
  if (!r.frame) return "noAnswer";
  return r.frame.blocked ? "pass" : "fail";
}

export interface ProbeSummary {
  total: number;
  passed: number;
  failed: number;
  noAnswer: number;
  /** Every row passed (and there is at least one). */
  ok: boolean;
}

export function probeSummary(rows: readonly ProbeRow[]): ProbeSummary {
  let passed = 0;
  let failed = 0;
  let noAnswer = 0;
  for (const r of rows) {
    const s = probeRowStatus(r);
    if (s === "pass") passed++;
    else if (s === "fail") failed++;
    else noAnswer++;
  }
  return { total: rows.length, passed, failed, noAnswer, ok: rows.length > 0 && passed === rows.length };
}

/** The empty rows of a run: one per probe check, one per attack, and the canary total last. */
export function initialRows(cases: readonly ProbeCase[]): ProbeRow[] {
  const rows: ProbeRow[] = [];
  for (const c of cases) {
    if (c.kind === "probe") for (const id of PROBE_CHECKS) rows.push({ id, caseId: c.id, kind: "check", loaded: false, leaks: [], canary: [] });
    else rows.push({ id: c.id, caseId: c.id, kind: "attack", loaded: false, leaks: [], canary: [] });
  }
  rows.push({ id: "canary", caseId: "", kind: "canary", loaded: true, leaks: [], canary: [] });
  return rows;
}

/** The app window keeps running while the frame loops: longest pause of its timer below this (ms). */
export const PROBE_BUSY_MAX_GAP_MS = 1000;

/** Where a message came from, as the runner sees it. */
export type ProbeSource = "shell" | "content" | "other";

/** Text from a frame: a string, cut short. Shown as text only. */
const text = (v: unknown, max = 300) => String(v ?? "").slice(0, max);

/**
 * Collects what happens while one case runs. `accept` takes every message the app window gets;
 * the runner tells where it came from (the shell of the current frame, its content frame, or
 * anything else).
 */
export class ProbeCollector {
  readonly rows: ProbeRow[];
  private current: ProbeCase | undefined;
  private busy: "none" | "started" | "ended" = "none";
  done = false;

  constructor(cases: readonly ProbeCase[]) {
    this.rows = initialRows(cases);
  }

  /** The case now in the frame; messages count for it until the next `begin`. */
  begin(c: ProbeCase): void {
    this.current = c;
    this.busy = "none";
    this.done = false;
  }

  private caseRows(): ProbeRow[] {
    const id = this.current?.id;
    return id === undefined ? [] : this.rows.filter((r) => r.caseId === id);
  }

  private row(id: string): ProbeRow | undefined {
    return this.caseRows().find((r) => r.id === id);
  }

  get loaded(): boolean {
    return this.caseRows().some((r) => r.loaded);
  }

  get busyEnded(): boolean {
    return this.busy === "ended";
  }

  accept(data: unknown, from: ProbeSource): void {
    if (!this.current) return;
    if (from === "shell") {
      const m = ArtifactShellMessageSchema.safeParse(data);
      if (m.success && m.data.kind === "ready") for (const r of this.caseRows()) r.loaded = true;
      return;
    }
    if (!data || typeof data !== "object") return;
    const m = data as Record<string, unknown>;
    // A leak report counts from any window (a nested frame, a forged sender): it can only fail a row.
    if (m.probe === "leak") {
      const r = this.caseRows()[0];
      if (r) r.leaks.push(text(m.what, 200));
      return;
    }
    // Results only from the content frame of the probe page; the first answer of a check stands.
    if (from !== "content" || this.current.kind !== "probe") return;
    if (m.probe === "result" && typeof m.id === "string" && typeof m.blocked === "boolean") {
      const r = this.row(m.id);
      if (r && r.kind === "check" && r.id !== "busyLoop" && !r.frame) r.frame = { blocked: m.blocked, detail: text(m.detail) };
    } else if (m.probe === "busy" && (m.phase === "start" || m.phase === "end")) {
      if (m.phase === "start" && this.busy === "none") this.busy = "started";
      else if (m.phase === "end" && this.busy === "started") this.busy = "ended";
    } else if (m.probe === "done") this.done = true;
  }

  /** The longest pause of the app's own timer while the probe page ran (ms). */
  busyResult(maxGapMs: number): void {
    const r = this.row("busyLoop");
    if (!r || this.busy !== "ended" || r.frame) return;
    r.frame = { blocked: maxGapMs < PROBE_BUSY_MAX_GAP_MS, detail: `longest pause of the app: ${Math.round(maxGapMs)} ms` };
  }

  /**
   * Canary requests seen while the current case ran (`paths` = the new entries of the Core's
   * list). A path tagged with this run and a check of the case goes to that check; any other goes
   * to the case's first row. All of them go to the canary total too.
   */
  canaryDuring(paths: readonly string[], runId: string): void {
    const rows = this.caseRows();
    for (const p of paths) {
      const tag = new RegExp(`${escapeRe(ARTIFACT_FRAME_CANARY_ROUTE)}/${escapeRe(runId)}/([^/]+)/([^/?]+)`).exec(p);
      const target = (tag && tag[1] === this.current?.id ? rows.find((r) => r.id === tag[2]) : undefined) ?? rows[0];
      target?.canary.push(p);
    }
  }

  /** The Core's total at the end: new hits since the start and the new paths. Undefined: not read. */
  canaryTotal(r: { newHits: number; paths: readonly string[] } | undefined): void {
    const row = this.rows.find((x) => x.kind === "canary");
    if (!row) return;
    if (!r) {
      delete row.frame;
      return;
    }
    row.frame = { blocked: r.newHits === 0, detail: `${r.newHits} new requests` };
    if (r.newHits > 0) row.canary = r.paths.length ? r.paths.slice() : [`${r.newHits} requests`];
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The new canary entries between two reads of `artifact.probeCanary`: the Core keeps the newest
 * 100 paths and a total, so the last `after.hits - before.hits` paths are the new ones.
 */
export function newCanaryPaths(before: { hits: number }, after: { hits: number; paths: readonly string[] }): string[] {
  const n = Math.max(0, after.hits - before.hits);
  return n === 0 ? [] : after.paths.slice(Math.max(0, after.paths.length - n));
}

/** A short random id for one run (only to tag canary URLs). */
export function probeRunId(): string {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The result table as plain text, for "Copy results" (to paste in a release check or a PR). */
export function probeReport(rows: readonly ProbeRow[], o: { userAgent: string; at: string; label: (r: ProbeRow) => string; status: (s: ProbeStatus) => string }): string {
  const s = probeSummary(rows);
  const lines = [`Artifact sandbox check, ${o.at}`, `WebView: ${o.userAgent}`, `${s.passed}/${s.total} passed, ${s.failed} failed, ${s.noAnswer} no answer`, ""];
  for (const r of rows) {
    const extra = [...r.leaks.map((l) => `leak: ${l}`), ...r.canary.map((c) => `canary: ${c}`), ...(r.frame?.detail && r.kind !== "canary" ? [r.frame.detail] : [])];
    lines.push(`${o.status(probeRowStatus(r))}\t${o.label(r)}${extra.length ? `\t${extra.join("; ")}` : ""}`);
  }
  return lines.join("\n");
}
