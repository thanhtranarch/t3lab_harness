import type { IncomingMessage, ServerResponse } from "node:http";
import { APS_VIEWER_ROUTE, APS_VIEWER_VERSION } from "@t3lab/protocol";

/** Autodesk's CDN for the Viewer JS and CSS (the docs: "must be delivered from an Autodesk hosted URL"). */
export const APS_VIEWER_BASE = "https://developer.api.autodesk.com";
export const APS_VIEWER_SCRIPT_ROUTE = `${APS_VIEWER_ROUTE}.js`;

/** Who may frame the viewer page: the desktop app's own origins. */
const FRAME_ANCESTORS = "'self' tauri://localhost http://tauri.localhost https://tauri.localhost http://127.0.0.1:* http://localhost:*";

/**
 * The CSP of the viewer page only. The app's own pages keep their strict CSP (no remote
 * scripts); this page is framed by the Model view when the user opens a cloud model, and is the
 * only place where Autodesk's hosts are allowed. Hosts from Autodesk's own list for embedding the
 * Viewer (developer.api, cdn.derivative incl. its WebSocket, fonts) plus api.aps (model
 * derivatives since Viewer 7.124).
 */
export function viewerCsp(viewerBase = APS_VIEWER_BASE): string {
  const cdn = new URL(viewerBase).origin;
  const aps = `${cdn} https://api.aps.autodesk.com https://cdn.derivative.autodesk.com`;
  return [
    "default-src 'none'",
    `script-src 'self' ${cdn}`,
    `style-src 'self' 'unsafe-inline' ${cdn}`,
    `img-src 'self' data: blob: ${aps}`,
    `font-src data: ${cdn} https://fonts.autodesk.com`,
    `connect-src ${aps} wss://cdn.derivative.autodesk.com https://fonts.autodesk.com`,
    "worker-src blob:",
    "child-src blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${FRAME_ANCESTORS}`,
  ].join("; ");
}

const HTML = (viewerBase: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Autodesk Viewer</title>
<link rel="stylesheet" href="${viewerBase}/modelderivative/v2/viewers/${APS_VIEWER_VERSION}/style.min.css">
<style>html,body{margin:0;height:100%;background:#17171A;color:#A1A1AA;font:12px/1.4 Inter,system-ui,sans-serif}#v{position:absolute;inset:0}#msg{position:absolute;left:12px;bottom:10px;z-index:5}</style>
</head><body><div id="v"></div><div id="msg">Loading the Autodesk Viewer…</div>
<script src="${APS_VIEWER_SCRIPT_ROUTE}"></script></body></html>`;

/**
 * Runs inside the frame. The parent (the Model view) sends the model URN and an access token by
 * postMessage; only messages from the parent window are read. The Viewer script loads from
 * Autodesk's CDN at this point, never earlier.
 */
const SCRIPT = (viewerBase: string) => `(() => {
  "use strict";
  const msg = document.getElementById("msg");
  const say = (t) => { msg.textContent = t; };
  const post = (m) => window.parent.postMessage(m, "*");
  let pendingToken = null;
  let viewer = null;
  const askToken = () => new Promise((resolve) => { pendingToken = resolve; post({ type: "t3-aps-token" }); });
  const load = () => new Promise((resolve, reject) => {
    if (window.Autodesk && window.Autodesk.Viewing) return resolve();
    const s = document.createElement("script");
    s.src = ${JSON.stringify(`${viewerBase}/modelderivative/v2/viewers/${APS_VIEWER_VERSION}/viewer3D.min.js`)};
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("The Autodesk Viewer could not be loaded from Autodesk's CDN."));
    document.head.appendChild(s);
  });
  async function open(urn, token, expiresIn) {
    say("Loading the Autodesk Viewer…");
    await load();
    const A = window.Autodesk;
    let first = { token, expiresIn };
    const options = {
      env: "AutodeskProduction2", api: "streamingV2",
      getAccessToken: (cb) => {
        if (first) { const f = first; first = null; return cb(f.token, f.expiresIn); }
        askToken().then((t) => cb(t.token, t.expiresIn));
      },
    };
    await new Promise((r) => A.Viewing.Initializer(options, r));
    if (!viewer) {
      viewer = new A.Viewing.GuiViewer3D(document.getElementById("v"));
      viewer.start();
      viewer.addEventListener(A.Viewing.SELECTION_CHANGED_EVENT, (e) => {
        const ids = e.dbIdArray || [];
        if (!ids.length) return post({ type: "t3-aps-selection", items: [] });
        viewer.model.getBulkProperties(ids, { propFilter: ["externalId", "name"] }, (rows) => post({ type: "t3-aps-selection", items: rows.map((r) => ({ dbId: r.dbId, externalId: r.externalId, name: r.name })) }));
      });
    }
    A.Viewing.Document.load("urn:" + urn, (doc) => {
      const view = doc.getRoot().getDefaultGeometry();
      viewer.loadDocumentNode(doc, view).then(() => { say(""); post({ type: "t3-aps-loaded" }); });
    }, (code, text) => { say("The model could not be opened (" + code + "): " + (text || "")); post({ type: "t3-aps-error", code, text: String(text || "") }); });
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const m = e.data || {};
    if (m.type === "t3-aps-open" && typeof m.urn === "string" && typeof m.token === "string") open(m.urn, m.token, Number(m.expiresIn) || 3000).catch((err) => { say(err.message); post({ type: "t3-aps-error", text: err.message }); });
    else if (m.type === "t3-aps-token" && pendingToken && typeof m.token === "string") { const p = pendingToken; pendingToken = null; p({ token: m.token, expiresIn: Number(m.expiresIn) || 3000 }); }
    else if (m.type === "t3-aps-isolate" && viewer && viewer.model && Array.isArray(m.externalIds)) {
      viewer.model.getExternalIdMapping((map) => { const ids = m.externalIds.map((x) => map[x]).filter((x) => x !== undefined); viewer.isolate(ids); viewer.fitToView(ids); viewer.select(ids); });
    }
  });
  post({ type: "t3-aps-ready" });
})();`;

/** Serves the viewer page and its script. Returns false for other paths. No token: the page holds no data until the app sends it. */
export function serveViewerPage(req: IncomingMessage, res: ServerResponse, viewerBase = APS_VIEWER_BASE): boolean {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  if (path !== APS_VIEWER_ROUTE && path !== APS_VIEWER_SCRIPT_ROUTE) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return true;
  }
  const base = viewerBase.replace(/\/+$/, "");
  const body = path === APS_VIEWER_ROUTE ? HTML(base) : SCRIPT(base);
  res.writeHead(200, {
    "content-type": path === APS_VIEWER_ROUTE ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8",
    "content-security-policy": viewerCsp(base),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "no-cache",
  });
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}
