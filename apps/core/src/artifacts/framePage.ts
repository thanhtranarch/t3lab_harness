import { createReadStream, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ARTIFACT_FRAME_CANARY_ROUTE, ARTIFACT_FRAME_ROUTE } from "@t3lab/protocol";

/**
 * The artifact frame shell (roadmap/e-artifacts.md, E.5.2–E.5.4, task A04).
 *
 * A static page the Core serves at `ARTIFACT_FRAME_ROUTE`. The app frames it with
 * `sandbox="allow-scripts"` (never `allow-same-origin`), so it runs in an opaque origin, and sends
 * the content by postMessage. The shell puts the content into a second frame (`srcdoc`) under its
 * own CSP. The page is the same bytes for everyone: no data, no token, no query string, no port.
 * Only the CSP header names the Core's origin (for `script-src`).
 *
 * Deny by default: no network source in any directive, no `'self'` (the origin is opaque anyway),
 * no wildcard host. Nothing in the frame may load from the network; that includes `fetch`, images,
 * fonts, forms and navigations (the shell's `frame-src 'none'` stops the content frame from
 * navigating itself).
 */

/** Script of the shell. */
export const ARTIFACT_FRAME_SCRIPT_ROUTE = `${ARTIFACT_FRAME_ROUTE}/shell.js`;
export { ARTIFACT_FRAME_CANARY_ROUTE };

/** Paths the canary keeps (the newest). */
export const ARTIFACT_CANARY_KEEP = 100;

/**
 * The canary of the sandbox probe (roadmap/e-artifacts.md E.5.9, task A13). The app and the shell
 * only ever ask for the shell page and its two scripts, with GET or HEAD and no query string. Any
 * other request under the frame route (the canary path the probe aims at, an unknown path, another
 * method, a query string, a WebSocket upgrade) means something in a frame reached the Core, so it
 * is counted. Only the method and path are kept (no query, no body, no header), cut short. The
 * answer to the request does not change.
 */
export class ArtifactFrameCanary {
  private count = 0;
  private readonly kept: string[] = [];

  hit(method: string | undefined, path: string): void {
    this.count += 1;
    this.kept.push(`${String(method ?? "?").slice(0, 10)} ${path.slice(0, 200)}`);
    if (this.kept.length > ARTIFACT_CANARY_KEEP) this.kept.splice(0, this.kept.length - ARTIFACT_CANARY_KEEP);
  }

  snapshot(): { hits: number; paths: string[] } {
    return { hits: this.count, paths: this.kept.slice() };
  }
}

/** Whether a URL path is under the frame route. */
export function underArtifactFrame(path: string): boolean {
  return path === ARTIFACT_FRAME_ROUTE || path.startsWith(`${ARTIFACT_FRAME_ROUTE}/`);
}

/** The three files the shell route really serves. */
function knownFramePath(path: string): boolean {
  return path === ARTIFACT_FRAME_ROUTE || path === ARTIFACT_FRAME_SCRIPT_ROUTE || path === ARTIFACT_FRAME_MERMAID_ROUTE;
}

/**
 * Called first for every request and every WebSocket upgrade the Core gets, before any check that
 * could refuse it: counts it on the canary when it is a stray request under the frame route (see
 * `ArtifactFrameCanary`). Returns whether it was counted. Answers nothing.
 */
export function noteArtifactFrameRequest(canary: ArtifactFrameCanary, method: string | undefined, rawUrl: string | undefined, upgrade = false): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl ?? "/", "http://x");
  } catch {
    return false;
  }
  const path = url.pathname;
  if (!underArtifactFrame(path)) return false;
  if (!upgrade && knownFramePath(path) && (method === "GET" || method === "HEAD") && url.search === "") return false;
  canary.hit(upgrade ? "UPGRADE" : method, path);
  return true;
}
/** The Mermaid browser bundle (A11). The shell loads it only for a `mermaid` render. */
export const ARTIFACT_FRAME_MERMAID_ROUTE = `${ARTIFACT_FRAME_ROUTE}/mermaid.js`;
/** File name of the Mermaid bundle next to the packaged Core (scripts/package-resources.mjs copies it). */
export const MERMAID_BUNDLE_FILE = "mermaid.min.js";

/**
 * Where the Mermaid browser bundle is: next to the bundled Core (`resources/core/mermaid.min.js`),
 * else the `mermaid` package in node_modules (dev and tests). `undefined` when neither exists.
 */
export function mermaidBundlePath(): string | undefined {
  const candidates: (() => string)[] = [
    () => fileURLToPath(new URL(`./${MERMAID_BUNDLE_FILE}`, import.meta.url)),
    () => createRequire(import.meta.url).resolve(`mermaid/dist/${MERMAID_BUNDLE_FILE}`),
  ];
  for (const candidate of candidates) {
    try {
      const path = candidate();
      if (statSync(path).isFile()) return path;
    } catch {
      // try the next place
    }
  }
  return undefined;
}

/**
 * Keys a `%%{init: …}%%` directive inside a diagram may not change: Mermaid's own list plus the
 * ones that would turn HTML labels on, add CSS or loosen the sanitizer.
 */
export const MERMAID_SECURE_KEYS = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "suppressErrorRendering",
  "maxEdges",
  "htmlLabels",
  "themeCSS",
  "dompurifyConfig",
  "deterministicIds",
  "deterministicIDSeed",
] as const;

/** Who may frame the shell: the desktop app's own origins (as for the Autodesk viewer page). */
const FRAME_ANCESTORS = "'self' tauri://localhost http://tauri.localhost https://tauri.localhost http://127.0.0.1:* http://localhost:*";

/** Largest `html` the shell accepts in one `render` message (UTF-16 code units). */
export const ARTIFACT_FRAME_MAX_HTML = 2 * 1024 * 1024;
/** Largest height the shell reports in a `size` message (the app clamps again). */
export const ARTIFACT_FRAME_MAX_HEIGHT = 100_000;
/** Interval of the shell's `beat` message. */
export const ARTIFACT_FRAME_BEAT_MS = 1000;

/** Normalises an origin (`http(s)://host[:port]`, nothing else). Throws on anything else. */
function frameOrigin(origin: string): string {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    throw new Error(`artifact frame: not an origin: ${origin}`);
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) {
    throw new Error(`artifact frame: not an http(s) origin: ${origin}`);
  }
  return u.origin;
}

/** The shell's CSP (E.5.3). `origin` is the Core's own origin, e.g. `http://127.0.0.1:41234`. */
export function artifactFrameCsp(origin: string): string {
  const scriptPath = `${frameOrigin(origin)}${ARTIFACT_FRAME_ROUTE}/`;
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${scriptPath}`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${FRAME_ANCESTORS}`,
    "sandbox allow-scripts",
  ].join("; ");
}

/** The headers of both routes besides the CSP and the content type (E.5.3). */
export const ARTIFACT_FRAME_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), display-capture=(), usb=(), serial=(), bluetooth=()",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "x-dns-prefetch-control": "off",
});

/**
 * The content frame's own `<meta>` CSP, first in its `srcdoc`. It narrows the inherited shell
 * policy: no script from the Core path, and no script at all unless `scripts` (type `html` with
 * scripts on). Directives that a `<meta>` CSP ignores (`frame-ancestors`, `sandbox`) are left out.
 */
export function artifactContentCsp(scripts: boolean): string {
  return [
    "default-src 'none'",
    scripts ? "script-src 'unsafe-inline'" : "script-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/**
 * Theme keys the shell accepts (the record of `frameTheme` in apps/desktop/src/core/artifactTheme.ts,
 * A05) and the CSS variable each becomes. Unknown keys and unsafe values are dropped.
 */
export const ARTIFACT_FRAME_THEME_VARS: Readonly<Record<string, string>> = Object.freeze({
  background: "--t3-surface-1",
  raised: "--t3-surface-2",
  text: "--t3-text",
  textMuted: "--t3-text-2",
  line: "--t3-line",
  lineStrong: "--t3-line-strong",
  accent: "--t3-info",
  warning: "--t3-warn",
  tableStripe: "--t3-table-stripe",
  fontUi: "--t3-font-ui",
  fontDisplay: "--t3-font-display",
  fontMono: "--t3-font-data",
});
/** No theme value may hold `;`, `{`, `}`, `<`, `"`, `\` or a line break (same set as A05). */
const THEME_VALUE = /^[#a-zA-Z0-9 ,.()%'-]{1,200}$/;

const BASE_CSS = [
  "html { background: var(--t3-surface-1, transparent); color-scheme: light dark; }",
  "body { margin: 0; padding: 16px; color: var(--t3-text, CanvasText); font: 13px/1.45 var(--t3-font-ui, system-ui, sans-serif); overflow-wrap: anywhere; }",
  "h1, h2 { font-family: var(--t3-font-display, inherit); font-weight: 600; line-height: 1.15; margin: 20px 0 8px; }",
  "h1 { font-size: 28px; } h2 { font-size: 20px; }",
  "h3 { font-size: 15px; font-weight: 600; line-height: 1.3; margin: 16px 0 6px; }",
  "p, ul, ol, blockquote, pre, table { margin: 0 0 12px; }",
  "blockquote { padding-left: 12px; border-left: 1px solid var(--t3-line-strong); color: var(--t3-text-2); }",
  "hr { border: 0; border-top: 1px solid var(--t3-line); margin: 16px 0; }",
  "code { font: 12px/1.4 var(--t3-font-data, monospace); background: var(--t3-surface-2); border-radius: 4px; padding: 1px 4px; }",
  "pre { background: var(--t3-surface-2); border: 1px solid var(--t3-line); border-radius: 7px; padding: 8px 12px; overflow: auto; }",
  "pre code { background: none; padding: 0; }",
  "table { border-collapse: collapse; font-size: 12px; }",
  "th { font-family: var(--t3-font-display, inherit); font-weight: 600; text-transform: uppercase; letter-spacing: .04em; text-align: left; border-bottom: 1px solid var(--t3-line-strong); }",
  "th, td { padding: 6px 8px; } td { border-bottom: 1px solid var(--t3-line); }",
  "tbody tr:nth-child(even) { background: var(--t3-table-stripe); }",
  ".link { color: var(--t3-info); }",
  "img, svg { max-width: 100%; }",
].join("\n");

/** The shell page. Same bytes for every caller; the script path is relative (no port in the page). */
export const ARTIFACT_FRAME_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Artifact</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;border:0;width:100%;height:100%}</style>
</head><body><script src="${ARTIFACT_FRAME_SCRIPT_ROUTE}"></script></body></html>
`;

/**
 * Script injected into a content frame that runs scripts: it reports the document height to the
 * shell. The shell reads it only from its own content frame, and only as a number to clamp.
 */
const SIZE_REPORTER =
  '<script>(()=>{const p=()=>{try{parent.postMessage({t3size:Math.ceil(document.documentElement.scrollHeight)},"*")}catch(e){}};addEventListener("load",p);try{new ResizeObserver(p).observe(document.documentElement)}catch(e){}})()</script>';

/** Globals the WebRTC guard removes from a content frame that runs scripts (decision QA7). */
export const ARTIFACT_WEBRTC_GLOBALS = [
  "RTCPeerConnection",
  "webkitRTCPeerConnection",
  "mozRTCPeerConnection",
  "RTCDataChannel",
  "RTCRtpSender",
  "RTCRtpReceiver",
  "RTCRtpTransceiver",
  "RTCIceCandidate",
  "RTCSessionDescription",
  "RTCIceTransport",
  "RTCDtlsTransport",
  "RTCSctpTransport",
  "RTCCertificate",
  "RTCRtpScriptTransform",
  "RTCEncodedAudioFrame",
  "RTCEncodedVideoFrame",
  "MediaStreamTrack",
  "MediaStream",
] as const;

/**
 * The attribute that makes a declarative shadow root. With scripts on, the shell and the guard
 * rename it, so every shadow root comes from `attachShadow`, where the guard can watch it.
 */
const SHADOW_ROOT_ATTR = /shadowrootmode/gi;

/**
 * Best-effort WebRTC guard (decision QA7): CSP has no working control over WebRTC in Chromium, so
 * an `html` artifact with scripts on could send data out in STUN/TURN packets. This script runs
 * first in such a content frame. It locks the WebRTC and media globals to `undefined` (not
 * configurable, so the page cannot put them back) and removes `navigator.mediaDevices` and the old
 * `getUserMedia` names. A frame the page makes would get fresh globals (it is another opaque origin,
 * so the page cannot reach into it, but its own scripts run), so the guard removes every nested
 * frame, object and embed as soon as it is added (also in shadow roots), before its document loads.
 * Known gap (kept as `it.fails` in artifactFrame.chromium.test.ts): `document.write` during load
 * with the shadow root attribute split over two calls.
 * Not a hard boundary: the Settings switch for scripts is off by default and warns when turned on.
 */
const WEBRTC_GUARD_JS = `(() => {
  "use strict";
  // Everything the guard calls later is taken now, before any script of the page runs. The page
  // may replace Element.prototype.remove, MutationObserver.prototype.observe, WeakSet.prototype.has,
  // String.prototype.replace, Array.prototype.map, Function.prototype.call, getters and so on; the
  // guard never looks them up again (found by the security review, A12). Loops use indexes and
  // arrays get own properties only, so no iterator or index setter of the page is ever called.
  const apply = Reflect.apply;
  const defProp = Object.defineProperty;
  const desc = Object.getOwnPropertyDescriptor;
  const nullObject = Object.create;
  const S = String;
  const getter = (o, k) => { const d = o && desc(o, k); return d && d.get; };
  const EP = Element.prototype;
  const matches = EP.matches;
  const remove = EP.remove;
  const qsa = { 1: EP.querySelectorAll, 9: Document.prototype.querySelectorAll, 11: DocumentFragment.prototype.querySelectorAll };
  const nodeType = getter(Node.prototype, "nodeType");
  const shadowRootOf = getter(EP, "shadowRoot");
  const addedNodes = getter(MutationRecord.prototype, "addedNodes");
  const listLength = getter(NodeList.prototype, "length");
  const listItem = NodeList.prototype.item;
  const observe = MutationObserver.prototype.observe;
  const wsHas = WeakSet.prototype.has;
  const wsAdd = WeakSet.prototype.add;
  const charCodeAt = S.prototype.charCodeAt;
  const sliceStr = S.prototype.slice;
  const G = ${JSON.stringify(ARTIFACT_WEBRTC_GLOBALS)};
  const N = ["mediaDevices", "getUserMedia", "webkitGetUserMedia", "mozGetUserMedia"];
  const lock = (o, k) => {
    try { defProp(o, k, { value: undefined, writable: false, enumerable: false, configurable: false }); }
    catch (e) { try { delete o[k]; } catch (x) { /* best effort */ } }
  };
  for (let i = 0; i < G.length; i++) lock(window, G[i]);
  for (let i = 0; i < N.length; i++) { lock(navigator, N[i]); lock(Navigator.prototype, N[i]); }
  const FRAMES = "iframe, frame, object, embed, portal, fencedframe";
  const OPTIONS = nullObject(null);
  OPTIONS.childList = true;
  OPTIONS.subtree = true;
  const watched = new WeakSet();
  const typeOf = (n) => { try { return apply(nodeType, n, []); } catch (e) { return 0; } };
  const watch = (root) => {
    if (!root || apply(wsHas, watched, [root])) return;
    apply(wsAdd, watched, [root]);
    apply(observe, observer, [root, OPTIONS]);
    drop(root);
  };
  const dropOne = (e) => {
    if (apply(matches, e, [FRAMES])) { apply(remove, e, []); return; }
    const sr = apply(shadowRootOf, e, []);
    if (sr) watch(sr);
  };
  const drop = (n) => {
    const t = typeOf(n);
    if (t !== 1 && t !== 9 && t !== 11) return;
    if (t === 1) {
      if (apply(matches, n, [FRAMES])) { apply(remove, n, []); return; }
      const sr = apply(shadowRootOf, n, []);
      if (sr) watch(sr);
    }
    const all = apply(qsa[t], n, ["*"]);
    const len = apply(listLength, all, []);
    for (let i = 0; i < len; i++) dropOne(apply(listItem, all, [i]));
  };
  const observer = new MutationObserver((list) => {
    for (let i = 0; i < list.length; i++) {
      const added = apply(addedNodes, list[i], []);
      const len = apply(listLength, added, []);
      for (let j = 0; j < len; j++) drop(apply(listItem, added, [j]));
    }
  });
  const wrap = (o, k, f) => {
    const old = o && o[k];
    if (typeof old === "function") defProp(o, k, { configurable: false, writable: false, value: f(old) });
  };
  wrap(EP, "attachShadow", (old) => function (o) {
    const root = apply(old, this, [o]);
    watch(root);
    return root;
  });
  // Shadow roots written as markup (declarative) are not seen in time: turn the attribute off.
  // The parser lower-cases only ASCII in attribute names, so an ASCII case-insensitive match is enough.
  const ATTR = "shadowrootmode";
  const scrub = (v) => {
    const s = S(v);
    let out = "";
    let from = 0;
    for (let i = 0; i + ATTR.length <= s.length; i++) {
      let hit = true;
      for (let j = 0; j < ATTR.length; j++) {
        if ((apply(charCodeAt, s, [i + j]) | 32) !== apply(charCodeAt, ATTR, [j])) { hit = false; break; }
      }
      if (hit) { out += apply(sliceStr, s, [from, i]) + "data-t3-off"; from = i + ATTR.length; i = from - 1; }
    }
    return out + apply(sliceStr, s, [from]);
  };
  const scrubArgs = (a, all) => {
    const out = [];
    for (let i = 0; i < a.length; i++) defProp(out, i, { value: all || i === 0 ? scrub(a[i]) : a[i], writable: true, enumerable: true, configurable: true });
    return out;
  };
  const scrubbing = (all) => (old) => function (...a) { return apply(old, this, scrubArgs(a, all)); };
  wrap(EP, "setHTMLUnsafe", scrubbing(false));
  wrap(window.ShadowRoot && ShadowRoot.prototype, "setHTMLUnsafe", scrubbing(false));
  wrap(Document, "parseHTMLUnsafe", scrubbing(false));
  wrap(Document.prototype, "write", scrubbing(true));
  wrap(Document.prototype, "writeln", scrubbing(true));
  watch(document);
})();`;
const WEBRTC_GUARD = `<script>${WEBRTC_GUARD_JS}</script>`;

/**
 * The shell script. Runs in the opaque-origin shell. Reads `render` messages from `window.parent`
 * only, checks their shape, builds the content frame (meta CSP first, base stylesheet with the
 * theme, then the content), sets its `sandbox` by `scripts` and sends `ready`, `beat` and `size`.
 * With scripts on, the WebRTC guard (QA7) is the first script of the content frame.
 * Never navigates, never fetches, never sends content back.
 */
export const ARTIFACT_FRAME_SCRIPT = `(() => {
  "use strict";
  const TYPES = ["markdown", "svg", "mermaid", "html"];
  const MAX_HTML = ${ARTIFACT_FRAME_MAX_HTML};
  const MAX_HEIGHT = ${ARTIFACT_FRAME_MAX_HEIGHT};
  const THEME_VARS = ${JSON.stringify(ARTIFACT_FRAME_THEME_VARS)};
  const THEME_VALUE = ${THEME_VALUE.toString()};
  const BASE_CSS = ${JSON.stringify(BASE_CSS)};
  const CSP_SCRIPTS = ${JSON.stringify(artifactContentCsp(true))};
  const CSP_NO_SCRIPTS = ${JSON.stringify(artifactContentCsp(false))};
  const SIZE_REPORTER = ${JSON.stringify(SIZE_REPORTER)};
  const WEBRTC_GUARD = ${JSON.stringify(WEBRTC_GUARD)};
  const SHADOW_ROOT_ATTR = ${SHADOW_ROOT_ATTR.toString()};
  const MERMAID_SRC = ${JSON.stringify(ARTIFACT_FRAME_MERMAID_ROUTE)};
  const MERMAID_SECURE = ${JSON.stringify(MERMAID_SECURE_KEYS)};
  const WEBRTC_GLOBALS = ${JSON.stringify(ARTIFACT_WEBRTC_GLOBALS)};
  const HEX = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
  const app = window.parent;
  let content = null;
  let seq = 0;
  let mermaidLoad = null;
  const post = (m) => {
    m.t3art = 1;
    try { app.postMessage(m, "*"); } catch (e) { /* nothing to do */ }
  };
  const fail = (text) => post({ kind: "error", text: String(text).slice(0, 2000) });
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function themeCss(theme) {
    const out = [];
    if (theme && typeof theme === "object" && !Array.isArray(theme)) {
      for (const key of Object.keys(theme)) {
        if (!has(THEME_VARS, key)) continue;
        const value = theme[key];
        if (typeof value === "string" && THEME_VALUE.test(value)) out.push(THEME_VARS[key] + ": " + value + ";");
      }
    }
    return ":root { " + out.join(" ") + " }\\n" + BASE_CSS;
  }

  function valid(m) {
    if (!m || typeof m !== "object" || m.t3art !== 1 || m.kind !== "render") return "not a render message";
    if (TYPES.indexOf(m.type) < 0) return "unknown type";
    if (typeof m.html !== "string") return "html must be a string";
    if (m.html.length > MAX_HTML) return "the content is too large";
    if (typeof m.scripts !== "boolean") return "scripts must be true or false";
    if (!m.theme || typeof m.theme !== "object" || Array.isArray(m.theme)) return "theme must be an object";
    return null;
  }

  function show(m, body, scripts) {
    const doc = "<!doctype html><html><head>"
      + '<meta http-equiv="Content-Security-Policy" content="' + (scripts ? CSP_SCRIPTS : CSP_NO_SCRIPTS) + '">'
      + (scripts ? WEBRTC_GUARD : "")
      + '<meta http-equiv="x-dns-prefetch-control" content="off">'
      + '<meta name="referrer" content="no-referrer">'
      + "<style>" + themeCss(m.theme) + "</style>"
      + (scripts ? SIZE_REPORTER : "")
      + "</head><body>" + body + "</body></html>";
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", scripts ? "allow-scripts" : "");
    frame.setAttribute("allow", "");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("title", "Artifact content");
    frame.srcdoc = doc;
    if (content) content.remove();
    content = frame;
    document.body.appendChild(frame);
  }

  function render(m) {
    const n = ++seq;
    if (m.type === "mermaid") return renderMermaid(m, n);
    const scripts = m.type === "html" && m.scripts === true;
    show(m, scripts ? m.html.replace(SHADOW_ROOT_ATTR, "data-t3-off") : m.html, scripts);
  }

  // ---- Mermaid (A11) ----
  // The bundle is loaded from the Core path once, on the first mermaid render. Mermaid lays the
  // diagram out in this shell's document (it measures text) with securityLevel "strict" and HTML
  // labels off; the SVG text it returns is shown like an svg artifact: sandbox="" and no script.
  // Before the bundle runs, the shell's WebRTC globals are locked (defence in depth, QA7).
  function lockShell() {
    const lock = (o, k) => {
      try { Object.defineProperty(o, k, { value: undefined, writable: false, enumerable: false, configurable: false }); } catch (e) { /* best effort */ }
    };
    for (const k of WEBRTC_GLOBALS) lock(window, k);
    if (typeof Navigator === "function") for (const k of ["mediaDevices", "getUserMedia", "webkitGetUserMedia"]) lock(Navigator.prototype, k);
  }

  function loadMermaid() {
    if (mermaidLoad) return mermaidLoad;
    lockShell();
    mermaidLoad = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.addEventListener("load", () => {
        const mm = window.mermaid;
        if (mm && typeof mm.render === "function" && typeof mm.initialize === "function") resolve(mm);
        else reject(new Error("no mermaid"));
      });
      s.addEventListener("error", () => reject(new Error("not loaded")));
      s.setAttribute("src", MERMAID_SRC);
      document.head.appendChild(s);
    });
    mermaidLoad.catch(() => { mermaidLoad = null; });
    return mermaidLoad;
  }

  function luminance(hex) {
    let h = hex.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /** Fixed safety settings plus colours from the theme (hex values only, others are dropped). */
  function mermaidConfig(theme) {
    const color = (k) => (has(theme, k) && typeof theme[k] === "string" && HEX.test(theme[k]) ? theme[k] : undefined);
    const font = has(theme, "fontUi") && typeof theme.fontUi === "string" && THEME_VALUE.test(theme.fontUi) ? theme.fontUi : undefined;
    const bg = color("background");
    const tv = { darkMode: bg ? luminance(bg) < 0.5 : false, fontSize: "13px" };
    const set = (name, value) => { if (value) tv[name] = value; };
    set("background", bg);
    set("mainBkg", color("raised"));
    set("primaryColor", color("raised"));
    set("secondaryColor", color("raised"));
    set("tertiaryColor", bg);
    set("primaryTextColor", color("text"));
    set("secondaryTextColor", color("text"));
    set("tertiaryTextColor", color("text"));
    set("textColor", color("text"));
    set("primaryBorderColor", color("lineStrong") || color("textMuted"));
    set("lineColor", color("textMuted"));
    set("noteBkgColor", color("raised"));
    set("noteTextColor", color("text"));
    set("fontFamily", font);
    return {
      startOnLoad: false,
      securityLevel: "strict",
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      suppressErrorRendering: true,
      deterministicIds: true,
      secure: MERMAID_SECURE.slice(),
      theme: "base",
      themeVariables: tv,
    };
  }

  /** Height of the drawn SVG at the shell's width (it scales down, never past its max-width), plus padding. */
  function svgHeight(svg) {
    const vb = /viewBox="\\s*-?[\\d.]+[\\s,]+-?[\\d.]+[\\s,]+([\\d.]+)[\\s,]+([\\d.]+)\\s*"/.exec(svg);
    if (!vb) return undefined;
    const w = parseFloat(vb[1]);
    const h = parseFloat(vb[2]);
    if (!(w > 0) || !(h > 0)) return undefined;
    const max = /max-width:\\s*([\\d.]+)px/.exec(svg);
    const width = document.documentElement && document.documentElement.clientWidth;
    const avail = Math.max(1, (width > 0 ? width : w + 32) - 32);
    const shown = Math.min(avail, max ? parseFloat(max[1]) : avail);
    return Math.ceil((shown / w) * h + 40);
  }

  function renderMermaid(m, n) {
    loadMermaid().then(
      (mm) => {
        if (n !== seq) return;
        mm.initialize(mermaidConfig(m.theme));
        return Promise.resolve(mm.render("t3mermaid" + n, m.html)).then(
          (out) => {
            if (n !== seq) return;
            const svg = out && typeof out.svg === "string" ? out.svg : "";
            if (!svg) return fail("The diagram could not be drawn.");
            show(m, svg, false);
            const h = svgHeight(svg);
            if (h !== undefined) post({ kind: "size", height: Math.max(0, Math.min(MAX_HEIGHT, h)) });
          },
          (err) => {
            if (n !== seq) return;
            const text = err && typeof err.message === "string" ? err.message : String(err);
            fail("The diagram has an error: " + text);
          },
        );
      },
      () => { if (n === seq) fail("Mermaid could not be loaded."); },
    ).catch(() => { if (n === seq) fail("The diagram could not be drawn."); });
  }

  window.addEventListener("message", (e) => {
    if (e.source === app && e.source !== window) {
      const m = e.data;
      if (!m || typeof m !== "object" || m.t3art !== 1) return;
      const err = valid(m);
      if (err) return fail("The frame refused a message: " + err + ".");
      try { render(m); } catch (x) { fail("The content could not be shown."); }
      return;
    }
    if (content && e.source === content.contentWindow) {
      const m = e.data;
      if (!m || typeof m !== "object" || typeof m.t3size !== "number" || !isFinite(m.t3size)) return;
      post({ kind: "size", height: Math.max(0, Math.min(MAX_HEIGHT, Math.ceil(m.t3size))) });
    }
    // Anything else is dropped.
  });
  window.addEventListener("error", () => fail("The frame hit an error."));
  setInterval(() => post({ kind: "beat" }), ${ARTIFACT_FRAME_BEAT_MS});
  post({ kind: "ready" });
})();
`;

/**
 * The origin to name in `script-src`, from the request: `http(s)://` plus the Host header. The
 * Host must be a plain host name or IP with an optional port; anything else is refused, so no
 * header text can reach the CSP.
 */
export function originFromRequest(req: IncomingMessage): string | undefined {
  const host = (req.headers.host ?? "").toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/.test(host)) return undefined;
  const port = /:(\d{1,5})$/.exec(host);
  if (port && Number(port[1]) > 65535) return undefined;
  const secure = (req.socket as { encrypted?: boolean } | undefined)?.encrypted === true;
  try {
    return frameOrigin(`${secure ? "https" : "http"}://${host}`);
  } catch {
    return undefined;
  }
}

export interface ServeArtifactFrameOptions {
  /** The Core's own origin. Left out: taken from the Host header (checked by `originFromRequest`). */
  origin?: string;
  /** The Mermaid bundle to serve (tests). Left out: `mermaidBundlePath()`. */
  mermaidPath?: string;
}

const REFUSED_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox";

/**
 * Serves `/artifact-frame` (the shell page), `/artifact-frame/shell.js` and
 * `/artifact-frame/mermaid.js` (the Mermaid bundle, streamed from disk). Returns false for
 * paths outside `/artifact-frame`; answers 404 for other paths under it. GET and HEAD only. Needs
 * no token and never reads the query string: the answer depends on the path and the origin only.
 * (The server notes stray requests for the canary with `noteArtifactFrameRequest` first, A13.)
 */
export function serveArtifactFrame(req: IncomingMessage, res: ServerResponse, opts: ServeArtifactFrameOptions = {}): boolean {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  if (!underArtifactFrame(path)) return false;
  const base = { ...ARTIFACT_FRAME_HEADERS };
  if (!knownFramePath(path)) {
    res.writeHead(404, { ...base, "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox" }).end();
    return true;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { ...base, allow: "GET, HEAD", "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox" }).end();
    return true;
  }
  let origin: string | undefined;
  try {
    origin = opts.origin !== undefined ? frameOrigin(opts.origin) : originFromRequest(req);
  } catch {
    origin = undefined;
  }
  if (!origin) {
    res.writeHead(400, { ...base, "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox" }).end();
    return true;
  }
  if (path === ARTIFACT_FRAME_MERMAID_ROUTE) {
    serveMermaid(req, res, base, origin, opts.mermaidPath ?? mermaidBundlePath());
    return true;
  }
  const page = path === ARTIFACT_FRAME_ROUTE;
  const body = page ? ARTIFACT_FRAME_HTML : ARTIFACT_FRAME_SCRIPT;
  res.writeHead(200, {
    ...base,
    "content-type": page ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8",
    "content-security-policy": artifactFrameCsp(origin),
    "content-length": String(Buffer.byteLength(body)),
  });
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}

/** Streams the Mermaid bundle with the frame headers; 404 when the file is not there. */
function serveMermaid(req: IncomingMessage, res: ServerResponse, base: Record<string, string>, origin: string, path: string | undefined): void {
  let size = -1;
  try {
    if (path) {
      const st = statSync(path);
      if (st.isFile()) size = st.size;
    }
  } catch {
    size = -1;
  }
  if (!path || size < 0) {
    res.writeHead(404, { ...base, "content-security-policy": REFUSED_CSP }).end();
    return;
  }
  res.writeHead(200, {
    ...base,
    "content-type": "text/javascript; charset=utf-8",
    "content-security-policy": artifactFrameCsp(origin),
    "content-length": String(size),
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(path);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}
