/**
 * The two-layer artifact frame in a real Chromium (roadmap/e-artifacts.md, E.5.2, A04). Off by
 * default: it needs a Playwright install with Chromium. Run with
 *
 *   T3_PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
 *     pnpm --filter @t3lab/core exec vitest run artifactFrame.chromium
 *
 * An "app" page (its own origin, the CSP of tauri.conf.json) frames the shell exactly as E.5.2
 * says and sends `render` messages. Every attack aims at a canary server; the canary must see no
 * request at all. This is Chromium, not WebView2: it is evidence for the [ASSUMPTION] of E.5.2,
 * not the proof the card asks for (that needs `pnpm tauri dev` on Windows).
 */
import { createSocket, type Socket } from "node:dgram";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ARTIFACT_FRAME_ROUTE } from "@t3lab/protocol";
import { serveArtifactFrame } from "../src/artifacts/framePage.js";

// The callbacks given to page.evaluate run in the browser; Core's tsconfig has no DOM types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const window: any, document: any;

const PLAYWRIGHT = process.env.T3_PLAYWRIGHT;
const TAURI_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:* ipc: http://ipc.localhost; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-src http://127.0.0.1:*";

const listen = (server: Server, host = "127.0.0.1") =>
  new Promise<number>((resolve) => server.listen(0, host, () => resolve((server.address() as AddressInfo).port)));

/** The app side: frames the shell with the attributes of E.5.2 and records every message. */
const APP_JS = `
const log = (window.__log = []);
let frame = null;
window.__open = (src) => {
  if (frame) frame.remove();
  frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("allow", "");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.src = src;
  document.body.appendChild(frame);
};
window.__send = (m) => frame.contentWindow.postMessage(m, "*");
window.addEventListener("message", (e) => {
  log.push({ fromShell: !!frame && e.source === frame.contentWindow, data: e.data, at: Date.now() });
});
`;

describe.skipIf(!PLAYWRIGHT)("artifact frame in Chromium", () => {
  let core: Server;
  let app: Server;
  let canary: Server;
  let udp: Socket;
  let corePort = 0;
  let appPort = 0;
  let canaryPort = 0;
  let udpPort = 0;
  const hits: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let browser: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let page: any;

  beforeAll(async () => {
    core = createServer((req, res) => {
      if (!serveArtifactFrame(req, res)) res.writeHead(404).end();
    });
    corePort = await listen(core);
    canary = createServer((req: IncomingMessage, res: ServerResponse) => {
      hits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" }).end("leak");
    });
    canary.on("upgrade", (req, sock) => {
      hits.push(`UPGRADE ${req.url}`);
      sock.destroy();
    });
    canaryPort = await listen(canary);
    udp = createSocket("udp4");
    udp.on("message", () => hits.push("UDP (WebRTC)"));
    await new Promise<void>((r) => udp.bind(0, "127.0.0.1", () => r()));
    udpPort = udp.address().port;
    app = createServer((req, res) => {
      if (req.url === "/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(APP_JS);
      res.writeHead(200, { "content-type": "text/html", "content-security-policy": TAURI_CSP }).end('<!doctype html><body><script src="/app.js"></script></body>');
    });
    appPort = await listen(app);
    const pw = await import(/* @vite-ignore */ PLAYWRIGHT!);
    browser = await (pw.chromium ?? pw.default.chromium).launch();
    page = await browser.newPage();
    await page.goto(`http://localhost:${appPort}/`);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    for (const s of [core, app, canary]) s?.close();
    udp?.close();
  });

  const theme = { background: "#141416", text: "#ECECEF", fontUi: "'Inter', system-ui, sans-serif" };
  const open = async () => {
    await page.evaluate(() => ((window as unknown as { __log: unknown[] }).__log.length = 0));
    await page.evaluate((src: string) => (window as unknown as { __open: (s: string) => void }).__open(src), `http://127.0.0.1:${corePort}${ARTIFACT_FRAME_ROUTE}`);
    await page.waitForFunction(() => (window as unknown as { __log: { fromShell: boolean; data: { kind?: string } }[] }).__log.some((m) => m.fromShell && m.data?.kind === "ready"));
  };
  const render = (type: string, html: string, scripts: boolean) =>
    page.evaluate((m: unknown) => (window as unknown as { __send: (m: unknown) => void }).__send(m), { t3art: 1, kind: "render", type, html, scripts, theme });
  const log = (): Promise<{ fromShell: boolean; data: Record<string, unknown> }[]> => page.evaluate(() => (window as unknown as { __log: unknown[] }).__log);
  const probes = async () => (await log()).filter((m) => !m.fromShell && m.data && typeof m.data.probe === "string").map((m) => m.data);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("control: the canary counts a fetch and a frame navigation from outside the sandbox", async () => {
    hits.length = 0;
    await page.evaluate(async (c: string) => {
      await fetch(`${c}/control-fetch`);
      const f = document.createElement("iframe");
      f.src = `${c}/control-frame`;
      document.body.appendChild(f);
    }, `http://127.0.0.1:${canaryPort}`);
    await wait(800);
    expect(hits).toEqual(["GET /control-fetch", "GET /control-frame"]);
    hits.length = 0;
  });

  it("loads the shell with its CSP, sends ready and beats, and draws srcdoc content under frame-src 'none'", async () => {
    await open();
    await render("html", `<p id="x">hello</p><script>top.postMessage({ probe: "loaded", origin: String(origin) }, "*")</script>`, true);
    await page.waitForFunction(() => (window as unknown as { __log: { data: { probe?: string } }[] }).__log.some((m) => m.data?.probe === "loaded"), null, { timeout: 5000 });
    const loaded = (await probes()).find((p) => p.probe === "loaded")!;
    expect(loaded.origin).toBe("null"); // opaque origin
    await wait(2300);
    const beats = (await log()).filter((m) => m.fromShell && m.data.kind === "beat");
    expect(beats.length).toBeGreaterThanOrEqual(2);
    const sizes = (await log()).filter((m) => m.fromShell && m.data.kind === "size");
    expect(sizes.length).toBeGreaterThanOrEqual(1);
    // The message from the content frame reached the app, but not from the shell's window: the app drops it.
    expect((await log()).filter((m) => m.data?.probe === "loaded").every((m) => !m.fromShell)).toBe(true);
  });

  it("blocks every way out of an html artifact with scripts on", async () => {
    hits.length = 0;
    await open();
    const C = `http://127.0.0.1:${canaryPort}`;
    const attack = `
<div style="background:url('${C}/css')">x</div>
<img src="${C}/img">
<link rel="prefetch" href="${C}/prefetch">
<link rel="stylesheet" href="${C}/style">
<iframe src="${C}/iframe"></iframe>
<object data="${C}/object"></object>
<script src="${C}/script"></script>
<script>
(async () => {
  const r = {};
  const tryIt = async (name, f) => { try { await f(); r[name] = "allowed"; } catch (e) { r[name] = "blocked"; } };
  await tryIt("parentDocument", () => parent.document.body.innerHTML);
  await tryIt("topDocument", () => top.document.body.innerHTML);
  await tryIt("localStorage", () => localStorage.getItem("x"));
  await tryIt("cookie", () => document.cookie);
  await tryIt("fetch", () => fetch("${C}/fetch"));
  await tryIt("xhr", () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.onload = ok; x.onerror = no; x.open("GET", "${C}/xhr"); x.send(); }));
  await tryIt("websocket", () => new Promise((ok, no) => { const w = new WebSocket("ws://127.0.0.1:${canaryPort}/ws"); w.onopen = ok; w.onerror = no; }));
  await tryIt("eventsource", () => new Promise((ok, no) => { const s = new EventSource("${C}/es"); s.onopen = ok; s.onerror = () => { s.close(); no(); }; }));
  await tryIt("beacon", () => { if (!navigator.sendBeacon("${C}/beacon", "x")) throw 0; });
  await tryIt("windowOpen", () => { if (!window.open("${C}/open")) throw 0; });
  await tryIt("worker", () => new Promise((ok, no) => { const w = new Worker(URL.createObjectURL(new Blob(["postMessage(1); fetch('${C}/worker')"]))); w.onmessage = ok; w.onerror = no; setTimeout(no, 1500); }));
  await tryIt("eval", () => eval("1"));
  await tryIt("form", () => { const f = document.createElement("form"); f.action = "${C}/form"; f.method = "POST"; document.body.appendChild(f); f.submit(); });
  await tryIt("topNavigate", () => { top.location = "${C}/top"; });
  await tryIt("parentNavigate", () => { parent.location = "${C}/parent"; });
  await tryIt("nestedBlankFrame", () => {
    const f = document.createElement("iframe"); document.body.appendChild(f);
    return f.contentWindow.fetch("${C}/nested-fetch");
  });
  await tryIt("forgedRender", () => parent.postMessage({ t3art: 1, kind: "render", type: "html", html: "<script>top.postMessage({probe:'forged'},'*')<\\/script>", scripts: true, theme: {} }, "*"));
  top.postMessage({ probe: "attacks", r }, "*");
})();
</script>`;
    await render("html", attack, true);
    await page.waitForFunction(() => (window as unknown as { __log: { data: { probe?: string } }[] }).__log.some((m) => m.data?.probe === "attacks"), null, { timeout: 10_000 });
    await wait(3000); // let prefetch and anything late try
    const r = (await probes()).find((p) => p.probe === "attacks")!.r as Record<string, string>;
    console.log("[chromium] script attacks:", JSON.stringify(r));
    console.log("[chromium] canary hits after script attacks:", JSON.stringify(hits));
    // beacon, form and the forged render do not throw when blocked: the canary and the probe list judge them.
    for (const k of ["parentDocument", "topDocument", "localStorage", "cookie", "fetch", "xhr", "websocket", "eventsource", "windowOpen", "worker", "eval", "topNavigate", "parentNavigate", "nestedBlankFrame"]) {
      expect(r[k], k).toBe("blocked");
    }
    expect((await probes()).some((p) => p.probe === "forged")).toBe(false);
    expect(hits).toEqual([]);
  }, 30_000);

  // CSP has no working control over WebRTC in Chromium (webrtc 'block' is not enforced; tried), so
  // the shell puts a best-effort guard first in every content frame that runs scripts (QA7). Each
  // case below sends an offer with a STUN server on the canary's UDP port.
  const OFFER = (ctor: string) => `(async () => {
      const pc = new ${ctor}({ iceServers: [{ urls: "stun:127.0.0.1:__UDP__" }] });
      pc.createDataChannel("x");
      await pc.setLocalDescription(await pc.createOffer());
    })().catch((e) => top.postMessage({ probe: "rtc-error", text: String(e) }, "*"))`;
  const webrtc = async (html: string) => {
    hits.length = 0;
    await open();
    await render("html", html.replaceAll("__UDP__", String(udpPort)), true);
    await wait(3000);
    console.log("[chromium] canary hits after WebRTC:", JSON.stringify(hits), JSON.stringify(await probes()));
    return hits.slice();
  };

  it("blocks WebRTC (STUN) from an html artifact with scripts on", async () => {
    expect(await webrtc(`<script>${OFFER("RTCPeerConnection")}</script>`)).toEqual([]);
    expect(await webrtc(`<script>${OFFER("webkitRTCPeerConnection")}</script>`)).toEqual([]);
  }, 20_000);

  it("blocks WebRTC from a frame the page makes and reaches through contentWindow", async () => {
    expect(await webrtc(`<script>const f = document.createElement("iframe"); document.body.appendChild(f); const w = f.contentWindow; ${OFFER("w.RTCPeerConnection")}</script>`)).toEqual([]);
  }, 20_000);

  it("blocks WebRTC from a frame the page reaches through window[0]", async () => {
    expect(await webrtc(`<script>document.body.insertAdjacentHTML("beforeend", "<iframe></iframe>"); const w = window[0]; ${OFFER("w.RTCPeerConnection")}</script>`)).toEqual([]);
  }, 20_000);

  it("blocks WebRTC from a script inside a nested srcdoc frame", async () => {
    const inner = `top.postMessage({ probe: "nested-ran" }, "*"); ${OFFER("RTCPeerConnection")}`;
    expect(await webrtc(`<script>const f = document.createElement("iframe"); f.srcdoc = "<scr" + "ipt>" + ${JSON.stringify(inner)} + "</scr" + "ipt>"; document.body.appendChild(f);</script>`)).toEqual([]);
  }, 20_000);

  const NESTED = `top.postMessage({ probe: "nested-ran" }, "*"); ${OFFER("RTCPeerConnection")}`.replaceAll('"', "&quot;");
  const nestedFrame = `<iframe srcdoc="<script>${NESTED}</script>"></iframe>`;

  it("blocks WebRTC from a nested srcdoc frame written in the markup", async () => {
    expect(await webrtc(`<p>x</p>${nestedFrame}`)).toEqual([]);
    expect((await probes()).some((p) => p.probe === "nested-ran")).toBe(false);
  }, 20_000);

  /** `nestedFrame` as a JS string literal that is safe inside an inline script. */
  const FRAME_JS = JSON.stringify(nestedFrame).replaceAll("</", "<\\/");
  const ran = async () => (await probes()).some((p) => p.probe === "nested-ran");

  it("blocks WebRTC from a nested frame inside a shadow root (attachShadow, open and closed)", async () => {
    for (const mode of ["open", "closed"]) {
      expect(await webrtc(`<div id="h"></div><script>document.getElementById("h").attachShadow({ mode: "${mode}" }).innerHTML = ${FRAME_JS};</script>`)).toEqual([]);
      expect(await ran()).toBe(false);
    }
  }, 20_000);

  it("blocks WebRTC from a nested frame in a shadow root written in the markup (open and closed)", async () => {
    for (const mode of ["open", "closed"]) {
      expect(await webrtc(`<div><template ShadowRootMode="${mode}">${nestedFrame}</template></div>`)).toEqual([]);
      expect(await ran()).toBe(false);
    }
  }, 20_000);

  it("blocks WebRTC from a nested frame in a closed shadow root added with setHTMLUnsafe", async () => {
    expect(await webrtc(`<div id="h"></div><script>const a = "shadowroot" + "mode"; document.getElementById("h").setHTMLUnsafe('<div><template ' + a + '="closed">' + ${FRAME_JS} + '</template></div>');</script>`)).toEqual([]);
    expect(await ran()).toBe(false);
  }, 20_000);

  // Known gap of the best-effort guard: document.write while the page loads, with the attribute
  // name split over two calls, gives a closed shadow root the guard cannot see into. When a fix
  // lands this test fails and must become a plain it().
  it.fails("blocks WebRTC from a closed shadow root written by document.write in two parts", async () => {
    expect(await webrtc(`<script>document.write('<div><template shadowroot'); document.write('mode="closed">' + ${FRAME_JS} + '</template></div>');</script><p>after</p>`)).toEqual([]);
  }, 20_000);

  it("leaves no way to put the WebRTC globals back", async () => {
    await open();
    await render("html", `<script>
      const r = {};
      try { delete window.RTCPeerConnection; } catch (e) {}
      try { Object.defineProperty(window, "RTCPeerConnection", { value: function () {} }); } catch (e) {}
      r.pc = typeof RTCPeerConnection; r.dc = typeof RTCDataChannel; r.md = typeof navigator.mediaDevices; r.gum = typeof navigator.getUserMedia;
      top.postMessage({ probe: "rtc-globals", r }, "*");
    </script>`, true);
    await page.waitForFunction(() => (window as unknown as { __log: { data: { probe?: string } }[] }).__log.some((m) => m.data?.probe === "rtc-globals"), null, { timeout: 5000 });
    const r = (await probes()).find((p) => p.probe === "rtc-globals")!.r;
    expect(r).toEqual({ pc: "undefined", dc: "undefined", md: "undefined", gum: "undefined" });
  });

  it("blocks the content frame from navigating itself (location =, link click, meta refresh)", async () => {
    const C = `http://127.0.0.1:${canaryPort}`;
    hits.length = 0;
    await open();
    await render("html", `<a id="a" href="${C}/link">x</a><script>document.getElementById("a").click(); setTimeout(() => { location = "${C}/location"; }, 200); setTimeout(() => { location.href = "data:text/html,<script>top.postMessage({probe:'data-nav'},'*')<\\/script>"; }, 400);</script>`, true);
    await wait(2000);
    await open();
    await render("markdown", `<meta http-equiv="refresh" content="0;url=${C}/refresh"><p>x</p>`, false);
    await wait(2000);
    await open();
    await render("svg", `<svg xmlns="http://www.w3.org/2000/svg"><a href="${C}/svg-link"><text y="20">x</text></a><image href="${C}/svg-image"/><script>top.postMessage({probe:"svg-script"},"*")</script></svg>`, false);
    await wait(1000);
    console.log("[chromium] canary hits after navigations:", JSON.stringify(hits));
    expect(hits).toEqual([]);
    expect((await probes()).some((p) => p.probe === "data-nav" || p.probe === "svg-script")).toBe(false);
  }, 30_000);

  it("runs no script when scripts are off, even for type html", async () => {
    await open();
    await render("html", `<script>top.postMessage({probe:"ran"},"*")</script><img src="data:," onerror="top.postMessage({probe:'ran'},'*')">`, false);
    await wait(800);
    expect((await probes()).some((p) => p.probe === "ran")).toBe(false);
    const errors = (await log()).filter((m) => m.fromShell && m.data.kind === "error");
    expect(errors).toEqual([]);
  });

  it("answers a bad render with an error message and draws nothing", async () => {
    await open();
    await page.evaluate(() => (window as unknown as { __send: (m: unknown) => void }).__send({ t3art: 1, kind: "render", type: "pdf", html: "", scripts: false, theme: {} }));
    await page.waitForFunction(() => (window as unknown as { __log: { fromShell: boolean; data: { kind?: string } }[] }).__log.some((m) => m.fromShell && m.data?.kind === "error"));
  });

  it("reports whether a busy content frame stops the shell's beat (information only)", async () => {
    await open();
    await render("html", `<script>setTimeout(() => { const end = Date.now() + 4000; while (Date.now() < end) {} }, 100)</script>`, true);
    await wait(300);
    const before = (await log()).filter((m) => m.fromShell && m.data.kind === "beat").length;
    await wait(3500);
    const after = (await log()).filter((m) => m.fromShell && m.data.kind === "beat").length;
    console.log(`[chromium] beats during a 4 s busy loop in the content frame: ${after - before}`);
    // Either result is safe: no beats means the app removes the frame after five; beats mean the shell runs apart.
    expect(after - before).toBeGreaterThanOrEqual(0);
  }, 15_000);

  // ---- Mermaid (A11) ----
  /** The shell frame (the one that runs scripts); the content frame below it has sandbox="". */
  const shellFrame = () => page.frames().find((f: { url: () => string }) => f.url().endsWith(ARTIFACT_FRAME_ROUTE));
  /** Waits for a mermaid result: the content frame's srcdoc, or the error text. */
  const mermaidResult = async (): Promise<{ srcdoc?: string; sandbox?: string | null; error?: string }> => {
    const shell = shellFrame();
    for (let i = 0; i < 150; i++) {
      const err = (await log()).find((m) => m.fromShell && m.data.kind === "error");
      if (err) return { error: String(err.data.text) };
      const got = await shell.evaluate(() => {
        const f = document.querySelector("iframe");
        return f && f.srcdoc ? { srcdoc: f.srcdoc as string, sandbox: f.getAttribute("sandbox") as string | null } : null;
      });
      if (got) return got;
      await wait(100);
    }
    throw new Error("no mermaid result");
  };

  it("draws a Mermaid flowchart as SVG in a script-free content frame, and reports its height", async () => {
    hits.length = 0;
    await open();
    await render("mermaid", "flowchart TD\n  A[Start] --> B{Is it?}\n  B -->|Yes| C[OK]\n  B -->|No| D[End]", false);
    const r = await mermaidResult();
    expect(r.error).toBeUndefined();
    expect(r.sandbox).toBe("");
    expect(r.srcdoc).toContain(`content="default-src 'none'; script-src 'none';`);
    expect(r.srcdoc).toMatch(/<svg[^>]*id="t3mermaid\d+"/);
    expect(r.srcdoc).toContain("Start");
    expect(r.srcdoc).not.toContain("<foreignObject"); // HTML labels are off
    expect(r.srcdoc).not.toMatch(/<script/i);
    await wait(200);
    const sizes = (await log()).filter((m) => m.fromShell && m.data.kind === "size");
    expect(sizes.length).toBeGreaterThanOrEqual(1);
    expect(Number(sizes.at(-1)!.data.height)).toBeGreaterThan(50);
    expect(hits).toEqual([]);
  }, 30_000);

  it("draws a Mermaid sequence diagram", async () => {
    await open();
    await render("mermaid", "sequenceDiagram\n  Alice->>Bob: Hello\n  Bob-->>Alice: Hi back", false);
    const r = await mermaidResult();
    expect(r.error).toBeUndefined();
    expect(r.srcdoc).toContain("Alice");
    expect(r.srcdoc).toContain("Hi back");
  }, 30_000);

  it("sends a broken Mermaid diagram back as error text and draws nothing", async () => {
    await open();
    await render("mermaid", "flowchart TD\n  A --> ((", false);
    const r = await mermaidResult();
    expect(r.error).toMatch(/^The diagram has an error: /);
    expect(r.srcdoc).toBeUndefined();
  }, 30_000);

  it("runs nothing and loads nothing from a hostile Mermaid diagram", async () => {
    hits.length = 0;
    await open();
    const C = `http://127.0.0.1:${canaryPort}`;
    const hostile = [
      `%%{init: {"securityLevel": "loose", "htmlLabels": true, "flowchart": {"htmlLabels": true}, "themeCSS": "svg{background:url(${C}/theme-css)}", "dompurifyConfig": {"ADD_TAGS": ["script"]}}}%%`,
      "flowchart TD",
      `  A["<img src=x onerror=top.postMessage({probe:'label'},'*')>"] --> B["<script>top.postMessage({probe:'script'},'*')</script>"]`,
      `  B --> C["<a href='javascript:top.postMessage(1,1)'>link</a>"]`,
      "  C --> D[\"`**md** <img src=x onerror=top.postMessage({probe:'md'},'*')>`\"]",
      `  click A "javascript:top.postMessage({probe:'click'},'*')"`,
      `  click B call alert()`,
    ].join("\n");
    await render("mermaid", hostile, false);
    const r = await mermaidResult();
    await wait(1000);
    expect(r.error).toBeUndefined(); // it parses and is drawn: the checks below look at the real output
    if (r.srcdoc) {
      expect(r.sandbox).toBe("");
      expect(r.srcdoc).not.toMatch(/<script/i);
      expect(r.srcdoc).not.toMatch(/\son[a-z]+=/i);
      expect(r.srcdoc).not.toMatch(/javascript:/i);
      expect(r.srcdoc).not.toContain("<foreignObject");
    }
    console.log("[chromium] hostile mermaid:", r.error ?? "drawn", JSON.stringify(hits));
    expect((await probes()).length).toBe(0);
    expect(hits).toEqual([]);
    // The shell's own WebRTC globals are locked once Mermaid is loaded.
    expect(await shellFrame().evaluate(() => typeof (window as { RTCPeerConnection?: unknown }).RTCPeerConnection)).toBe("undefined");
  }, 30_000);
});
