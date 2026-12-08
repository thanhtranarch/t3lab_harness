/**
 * The artifact frame shell (roadmap/e-artifacts.md, E.5.2–E.5.4, task A04): CSP, headers, routes
 * and the shell script's message rules. The real-browser check is artifactFrame.chromium.test.ts.
 */
import { readFileSync } from "node:fs";
import { request as httpRequest, createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ARTIFACT_FRAME_ROUTE } from "@t3lab/protocol";
import {
  ARTIFACT_FRAME_HEADERS,
  ARTIFACT_FRAME_HTML,
  ARTIFACT_FRAME_MAX_HEIGHT,
  ARTIFACT_FRAME_MERMAID_ROUTE,
  ARTIFACT_FRAME_SCRIPT,
  ARTIFACT_FRAME_SCRIPT_ROUTE,
  ARTIFACT_WEBRTC_GLOBALS,
  MERMAID_SECURE_KEYS,
  artifactContentCsp,
  artifactFrameCsp,
  mermaidBundlePath,
  serveArtifactFrame,
} from "../src/artifacts/framePage.js";

const parseCsp = (csp: string) =>
  new Map(
    csp.split(";").map((d) => {
      const [name, ...sources] = d.trim().split(/\s+/);
      return [name!, sources] as const;
    }),
  );

describe("artifactFrameCsp", () => {
  const origin = "http://127.0.0.1:41234";

  it("is the policy of E.5.3, directive by directive", () => {
    const csp = parseCsp(artifactFrameCsp(origin));
    expect(Object.fromEntries(csp)).toEqual({
      "default-src": ["'none'"],
      "script-src": ["'unsafe-inline'", "http://127.0.0.1:41234/artifact-frame/"],
      "style-src": ["'unsafe-inline'"],
      "img-src": ["data:", "blob:"],
      "font-src": ["data:"],
      "media-src": ["data:", "blob:"],
      "connect-src": ["'none'"],
      "frame-src": ["'none'"],
      "child-src": ["'none'"],
      "worker-src": ["'none'"],
      "object-src": ["'none'"],
      "base-uri": ["'none'"],
      "form-action": ["'none'"],
      "frame-ancestors": ["'self'", "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "http://127.0.0.1:*", "http://localhost:*"],
      sandbox: ["allow-scripts"],
    });
  });

  it("allows no network source but the Core's own script path", () => {
    for (const [name, sources] of parseCsp(artifactFrameCsp(origin))) {
      if (name === "frame-ancestors") continue; // who may frame the shell, not what it may load
      for (const s of sources) {
        expect(s, `${name} ${s}`).not.toBe("'self'");
        expect(s, `${name} ${s}`).not.toContain("*");
        expect(s, `${name} ${s}`).not.toMatch(/^(https?|wss?|ftp):?$/);
        expect(s, `${name} ${s}`).not.toBe("'unsafe-eval'");
        if (/^[a-z]+:\/\//.test(s)) {
          expect(name).toBe("script-src");
          expect(s).toBe(`${origin}${ARTIFACT_FRAME_ROUTE}/`);
        }
      }
    }
    // frame-ancestors: no bare wildcard and no https:/http: scheme source either.
    for (const s of parseCsp(artifactFrameCsp(origin)).get("frame-ancestors")!) {
      expect(s).not.toBe("*");
      expect(s).not.toMatch(/^[a-z]+:$/);
      expect(s).not.toMatch(/\/\/\*/);
    }
  });

  it("names the origin it is given and nothing else", () => {
    expect(artifactFrameCsp("https://core.example.ts.net")).toContain("script-src 'unsafe-inline' https://core.example.ts.net/artifact-frame/;");
    expect(artifactFrameCsp("http://127.0.0.1:41234/")).toContain("http://127.0.0.1:41234/artifact-frame/;");
  });

  it("refuses anything that is not a plain http(s) origin", () => {
    for (const bad of ["", "127.0.0.1:1", "javascript:alert(1)", "data:text/html,x", "http://a/b", "http://a?x", "http://u:p@a", "file:///c", "http://a; script-src *"]) {
      expect(() => artifactFrameCsp(bad), bad).toThrow();
    }
  });
});

describe("artifactContentCsp", () => {
  it("runs no script when scripts are off and only inline script when on", () => {
    expect(parseCsp(artifactContentCsp(false)).get("script-src")).toEqual(["'none'"]);
    expect(parseCsp(artifactContentCsp(true)).get("script-src")).toEqual(["'unsafe-inline'"]);
  });

  it("allows no network source", () => {
    for (const scripts of [false, true]) {
      const csp = parseCsp(artifactContentCsp(scripts));
      expect(csp.get("default-src")).toEqual(["'none'"]);
      for (const d of ["connect-src", "frame-src", "child-src", "worker-src", "object-src", "base-uri", "form-action"]) expect(csp.get(d), d).toEqual(["'none'"]);
      for (const sources of csp.values()) for (const s of sources) expect(s).toMatch(/^('none'|'unsafe-inline'|data:|blob:)$/);
    }
  });
});

// ---- The routes --------------------------------------------------------------------------

type Answer = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

function call(port: number, method: string, path: string, headers: Record<string, string> = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("serveArtifactFrame", () => {
  let server: Server;
  let port = 0;
  const TOKEN = "ui-token-secret-123";
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url?.startsWith("/fixed")) {
        req.url = req.url.slice("/fixed".length);
        if (serveArtifactFrame(req, res, { origin: "https://core.example.ts.net" })) return;
      } else if (req.url?.startsWith("/nomermaid")) {
        req.url = req.url.slice("/nomermaid".length);
        if (serveArtifactFrame(req, res, { mermaidPath: "/nonexistent/mermaid.min.js" })) return;
      } else if (serveArtifactFrame(req, res)) return;
      res.writeHead(418).end("not mine");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const expectFrameHeaders = (a: Answer) => {
    for (const [k, v] of Object.entries(ARTIFACT_FRAME_HEADERS)) expect(a.headers[k], k).toBe(v);
    expect(a.headers["permissions-policy"]).toBe(
      "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), display-capture=(), usb=(), serial=(), bluetooth=()",
    );
    expect(a.headers["x-content-type-options"]).toBe("nosniff");
    expect(a.headers["referrer-policy"]).toBe("no-referrer");
    expect(a.headers["cache-control"]).toBe("no-store");
    expect(a.headers["set-cookie"]).toBeUndefined();
    expect(a.headers["access-control-allow-origin"]).toBeUndefined();
  };

  it("serves the shell page and its script with the frame headers", async () => {
    const page = await call(port, "GET", ARTIFACT_FRAME_ROUTE);
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(page.headers["content-security-policy"]).toBe(artifactFrameCsp(`http://127.0.0.1:${port}`));
    expectFrameHeaders(page);
    expect(page.body).toBe(ARTIFACT_FRAME_HTML);
    expect(page.body).toContain(`<script src="${ARTIFACT_FRAME_SCRIPT_ROUTE}"></script>`);

    const script = await call(port, "GET", ARTIFACT_FRAME_SCRIPT_ROUTE);
    expect(script.status).toBe(200);
    expect(script.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(script.headers["content-security-policy"]).toBe(artifactFrameCsp(`http://127.0.0.1:${port}`));
    expectFrameHeaders(script);
    expect(script.body).toBe(ARTIFACT_FRAME_SCRIPT);
  });

  it("ignores the query string: the same bytes for every caller", async () => {
    const plain = await call(port, "GET", ARTIFACT_FRAME_ROUTE);
    const withQuery = await call(port, "GET", `${ARTIFACT_FRAME_ROUTE}?token=${TOKEN}&html=%3Cscript%3E&port=1`);
    expect(withQuery.status).toBe(200);
    expect(withQuery.body).toBe(plain.body);
    expect(withQuery.headers["content-security-policy"]).toBe(plain.headers["content-security-policy"]);
    const js = await call(port, "GET", `${ARTIFACT_FRAME_SCRIPT_ROUTE}?x=${TOKEN}`);
    expect(js.body).toBe(ARTIFACT_FRAME_SCRIPT);
  });

  it("holds no token and no port in the page or the script", async () => {
    const page = await call(port, "GET", `${ARTIFACT_FRAME_ROUTE}?token=${TOKEN}`, { authorization: `Bearer ${TOKEN}` });
    const script = await call(port, "GET", ARTIFACT_FRAME_SCRIPT_ROUTE, { authorization: `Bearer ${TOKEN}` });
    for (const body of [page.body, script.body]) {
      expect(body).not.toContain(TOKEN);
      expect(body).not.toContain(String(port));
      expect(body).not.toMatch(/127\.0\.0\.1|localhost:\d/);
      expect(body).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    }
    // Only the CSP header names the Core, with its own port.
    const ports = [...String(page.headers["content-security-policy"]).matchAll(/127\.0\.0\.1:(\d+)/g)].map((m) => m[1]);
    expect(ports).toEqual([String(port)]);
  });

  it("refuses every method but GET and HEAD", async () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      for (const path of [ARTIFACT_FRAME_ROUTE, ARTIFACT_FRAME_SCRIPT_ROUTE]) {
        const a = await call(port, method, path);
        expect(a.status, `${method} ${path}`).toBe(405);
        expect(a.headers.allow).toBe("GET, HEAD");
        expect(a.body).toBe("");
      }
    }
    const head = await call(port, "HEAD", ARTIFACT_FRAME_ROUTE);
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
    expect(head.headers["content-security-policy"]).toBe(artifactFrameCsp(`http://127.0.0.1:${port}`));
  });

  it("answers 404 under its prefix and leaves other paths alone", async () => {
    for (const path of [`${ARTIFACT_FRAME_ROUTE}/`, `${ARTIFACT_FRAME_ROUTE}/mermaid.min.js`, `${ARTIFACT_FRAME_ROUTE}/canary`, `${ARTIFACT_FRAME_ROUTE}/shell.js/x`, `${ARTIFACT_FRAME_ROUTE}/mermaid.js/x`]) {
      const a = await call(port, "GET", path);
      expect(a.status, path).toBe(404);
      expect(a.body).toBe("");
    }
    for (const path of ["/", "/artifact-frames", "/artifact-frame.js", "/api"]) {
      const a = await call(port, "GET", path);
      expect(a.status, path).toBe(418);
    }
  });

  it("serves the Mermaid bundle as a script with the frame headers (A11)", async () => {
    const file = mermaidBundlePath();
    expect(file).toMatch(/mermaid\.min\.js$/);
    const bytes = readFileSync(file!);
    const js = await call(port, "GET", `${ARTIFACT_FRAME_MERMAID_ROUTE}?x=${TOKEN}`, { authorization: `Bearer ${TOKEN}` });
    expect(js.status).toBe(200);
    expect(js.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(js.headers["content-security-policy"]).toBe(artifactFrameCsp(`http://127.0.0.1:${port}`));
    expect(js.headers["content-length"]).toBe(String(bytes.length));
    expectFrameHeaders(js);
    expect(js.body.length).toBeGreaterThan(1_000_000);
    expect(js.body).toBe(bytes.toString("utf8"));
    expect(js.body).toContain('globalThis["mermaid"]'); // the browser (IIFE) bundle, not the ESM one
    const head = await call(port, "HEAD", ARTIFACT_FRAME_MERMAID_ROUTE);
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
    expect(head.headers["content-length"]).toBe(String(bytes.length));
    const post = await call(port, "POST", ARTIFACT_FRAME_MERMAID_ROUTE);
    expect(post.status).toBe(405);
  });

  it("answers 404 for the Mermaid route when the bundle is missing", async () => {
    const a = await call(port, "GET", `/nomermaid${ARTIFACT_FRAME_MERMAID_ROUTE}`);
    expect(a.status).toBe(404);
    expect(a.body).toBe("");
    expectFrameHeaders(a);
    const shell = await call(port, "GET", `/nomermaid${ARTIFACT_FRAME_ROUTE}`);
    expect(shell.status).toBe(200);
  });

  it("takes the origin from options when given", async () => {
    const a = await call(port, "GET", `/fixed${ARTIFACT_FRAME_ROUTE}`);
    expect(a.status).toBe(200);
    expect(a.headers["content-security-policy"]).toBe(artifactFrameCsp("https://core.example.ts.net"));
  });

  it("refuses a Host header that could change the CSP", async () => {
    for (const host of ["evil; script-src *", "a b", "x'y", "[::1", "a:99999", "a:1:2", "-a.com", "a..com"]) {
      const a = await call(port, "GET", ARTIFACT_FRAME_ROUTE, { host });
      expect(a.status, host).toBe(400);
      expect(a.body).toBe("");
    }
    const ok = await call(port, "GET", ARTIFACT_FRAME_ROUTE, { host: "localhost:5555" });
    expect(ok.headers["content-security-policy"]).toContain("script-src 'unsafe-inline' http://localhost:5555/artifact-frame/;");
    const v6 = await call(port, "GET", ARTIFACT_FRAME_ROUTE, { host: "[::1]:5555" });
    expect(v6.headers["content-security-policy"]).toContain("http://[::1]:5555/artifact-frame/;");
  });
});

// ---- The shell script in a fake DOM ------------------------------------------------------

interface FakeFrame {
  attrs: Record<string, string>;
  srcdoc: string;
  removed: boolean;
  contentWindow: object;
  setAttribute(k: string, v: string): void;
  remove(): void;
}

function loadShell() {
  const sent: Record<string, unknown>[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const frames: FakeFrame[] = [];
  const intervals: { fn: () => void; ms: number }[] = [];
  const parent = { postMessage: (m: Record<string, unknown>, target: string) => (expect(target).toBe("*"), sent.push(structuredClone(m))) };
  const win: Record<string, unknown> = {
    parent,
    addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] ??= []).push(fn),
  };
  const scripts: FakeScript[] = [];
  const document = {
    body: { appendChild: (f: FakeFrame) => frames.push(f) },
    head: { appendChild: (s: FakeScript) => scripts.push(s) },
    createElement: (tag: string): FakeFrame | FakeScript => {
      if (tag === "script") {
        const s: FakeScript = {
          attrs: {},
          on: {},
          setAttribute(k, v) {
            this.attrs[k] = v;
          },
          addEventListener(type, fn) {
            this.on[type] = fn;
          },
        };
        return s;
      }
      expect(tag).toBe("iframe");
      const f: FakeFrame = {
        attrs: {},
        srcdoc: "",
        removed: false,
        contentWindow: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        remove() {
          this.removed = true;
        },
      };
      return f;
    },
  };
  runInNewContext(ARTIFACT_FRAME_SCRIPT, {
    window: win,
    document,
    setInterval: (fn: () => void, ms: number) => intervals.push({ fn, ms }),
    isFinite,
    Math,
    Object,
    Array,
    String,
    JSON,
  });
  const dispatch = (source: unknown, data: unknown) => listeners.message?.forEach((fn) => fn({ source, data }));
  return { sent, frames, scripts, intervals, parent, dispatch, win };
}

interface FakeScript {
  attrs: Record<string, string>;
  on: Record<string, () => void>;
  setAttribute(k: string, v: string): void;
  addEventListener(type: string, fn: () => void): void;
}

/** A stand-in for the Mermaid global: records its configuration and answers `render` as told. */
function fakeMermaid(answer: (id: string, text: string) => Promise<{ svg: string }>) {
  const configs: Record<string, unknown>[] = [];
  const renders: { id: string; text: string }[] = [];
  return {
    configs,
    renders,
    initialize: (c: Record<string, unknown>) => configs.push(structuredClone(c)),
    render: (id: string, text: string) => (renders.push({ id, text }), answer(id, text)),
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const SVG = '<svg id="t3mermaid1" width="100%" style="max-width: 200px;" viewBox="0 0 200 100"><g><text>A</text></g></svg>';

const render = (over: Record<string, unknown> = {}) => ({ t3art: 1, kind: "render", type: "markdown", html: "<p>hi</p>", scripts: false, theme: { background: "#141416" }, ...over });

describe("shell script", () => {
  it("sends ready at once and a beat every second", () => {
    const s = loadShell();
    expect(s.sent).toEqual([{ t3art: 1, kind: "ready" }]);
    expect(s.intervals).toHaveLength(1);
    expect(s.intervals[0]!.ms).toBe(1000);
    s.intervals[0]!.fn();
    expect(s.sent.at(-1)).toEqual({ t3art: 1, kind: "beat" });
  });

  it("reads render messages from the parent window only", () => {
    const s = loadShell();
    s.dispatch({ postMessage: vi.fn() }, render());
    s.dispatch(s.win, render());
    s.dispatch(null, render());
    expect(s.frames).toHaveLength(0);
    expect(s.sent).toHaveLength(1); // ready only: a wrong source gets no answer at all
    s.dispatch(s.parent, render());
    expect(s.frames).toHaveLength(1);
  });

  it("ignores a render sent by its own content frame", () => {
    const s = loadShell();
    s.dispatch(s.parent, render({ type: "html", scripts: true }));
    const content = s.frames[0]!;
    s.dispatch(content.contentWindow, render({ html: "<p>forged</p>" }));
    expect(s.frames).toHaveLength(1);
    expect(content.removed).toBe(false);
  });

  it("answers a bad shape with an error and draws nothing", () => {
    const bad = [
      render({ type: "pdf" }),
      render({ type: "code" }),
      render({ html: 5 }),
      render({ scripts: "yes" }),
      render({ theme: null }),
      render({ theme: [] }),
      render({ kind: "show" }),
      render({ html: "x".repeat(2 * 1024 * 1024 + 1) }),
    ];
    for (const m of bad) {
      const s = loadShell();
      s.dispatch(s.parent, m);
      expect(s.frames).toHaveLength(0);
      expect(s.sent.at(-1)).toMatchObject({ t3art: 1, kind: "error" });
      expect(String(s.sent.at(-1)!.text)).toMatch(/^The frame refused a message: /);
    }
    const s = loadShell();
    s.dispatch(s.parent, { hello: 1 }); // not ours at all: dropped without an answer
    s.dispatch(s.parent, "render");
    expect(s.sent).toHaveLength(1);
  });

  it("draws markdown and svg with sandbox=\"\" and a script-free meta CSP first", () => {
    for (const type of ["markdown", "svg"]) {
      const s = loadShell();
      s.dispatch(s.parent, render({ type, scripts: true })); // scripts are ignored for these types
      const f = s.frames[0]!;
      expect(f.attrs.sandbox).toBe("");
      expect(f.attrs.allow).toBe("");
      expect(f.attrs.referrerpolicy).toBe("no-referrer");
      expect(f.srcdoc.startsWith(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${artifactContentCsp(false)}">`)).toBe(true);
      expect(f.srcdoc).not.toContain("<script");
      expect(f.srcdoc.endsWith("<body><p>hi</p></body></html>")).toBe(true);
    }
  });

  it("gives allow-scripts only to html with scripts on", () => {
    const on = loadShell();
    on.dispatch(on.parent, render({ type: "html", scripts: true }));
    expect(on.frames[0]!.attrs.sandbox).toBe("allow-scripts");
    expect(on.frames[0]!.srcdoc).toContain(`content="${artifactContentCsp(true)}"`);
    const off = loadShell();
    off.dispatch(off.parent, render({ type: "html", scripts: false }));
    expect(off.frames[0]!.attrs.sandbox).toBe("");
    expect(off.frames[0]!.srcdoc).toContain(`content="${artifactContentCsp(false)}"`);
    expect(off.frames[0]!.srcdoc).not.toContain("<script");
  });

  it("puts the WebRTC guard first in a content frame with scripts, and only there (QA7)", () => {
    const on = loadShell();
    on.dispatch(on.parent, render({ type: "html", scripts: true, html: "<p>x</p><template ShadowRootMode=closed></template>" }));
    const doc = on.frames[0]!.srcdoc;
    const head = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${artifactContentCsp(true)}"><script>`;
    expect(doc.startsWith(head)).toBe(true);
    const guard = doc.slice(head.length, doc.indexOf("</script>"));
    for (const name of ARTIFACT_WEBRTC_GLOBALS) expect(guard).toContain(`"${name}"`);
    for (const name of ["mediaDevices", "getUserMedia", "webkitGetUserMedia", "attachShadow", "setHTMLUnsafe", "MutationObserver"]) expect(guard).toContain(name);
    expect(doc.indexOf("<script>")).toBeLessThan(doc.indexOf("t3size")); // before the size reporter
    expect(doc).not.toMatch(/<template shadowrootmode/i); // declarative shadow roots are turned off
    expect(doc).toContain("<template data-t3-off=closed>");
    const off = loadShell();
    off.dispatch(off.parent, render({ type: "html", scripts: false, html: "<template shadowrootmode=open></template>" }));
    expect(off.frames[0]!.srcdoc).not.toContain("RTCPeerConnection");
  });

  describe("mermaid (A11)", () => {
    const theme = { background: "#141416", raised: "#1B1B1E", text: "#ECECEF", textMuted: "#A1A1AA", lineStrong: "rgba(0, 0, 0, .16)", fontUi: "'Inter', system-ui, sans-serif" };

    it("loads the bundle from the Core path once, and only for a mermaid render", async () => {
      const s = loadShell();
      s.dispatch(s.parent, render());
      s.dispatch(s.parent, render({ type: "svg", html: "<svg></svg>" }));
      s.dispatch(s.parent, render({ type: "html", scripts: true }));
      expect(s.scripts).toHaveLength(0);
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->B", theme }));
      expect(s.scripts).toHaveLength(1);
      expect(s.scripts[0]!.attrs).toEqual({ src: ARTIFACT_FRAME_MERMAID_ROUTE });
      s.win.mermaid = fakeMermaid(async () => ({ svg: SVG }));
      s.scripts[0]!.on.load!();
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; B-->C", theme }));
      await settle();
      expect(s.scripts).toHaveLength(1);
    });

    it("draws the SVG in a content frame with sandbox=\"\" and no script, and reports its height", async () => {
      const s = loadShell();
      const mm = fakeMermaid(async () => ({ svg: SVG }));
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->B", scripts: true, theme }));
      s.win.mermaid = mm;
      s.scripts[0]!.on.load!();
      await settle();
      expect(mm.renders).toEqual([{ id: "t3mermaid1", text: "graph TD; A-->B" }]);
      const f = s.frames[0]!;
      expect(f.attrs.sandbox).toBe("");
      expect(f.srcdoc.startsWith(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${artifactContentCsp(false)}">`)).toBe(true);
      expect(f.srcdoc).not.toContain("<script");
      expect(f.srcdoc.endsWith(`<body>${SVG}</body></html>`)).toBe(true);
      // No clientWidth in the fake DOM: the SVG is shown at its own width (200 x 100) plus padding.
      expect(s.sent.at(-1)).toEqual({ t3art: 1, kind: "size", height: 140 });
    });

    it("configures Mermaid strict, without HTML labels, with keys a diagram cannot change and hex colours only", async () => {
      const s = loadShell();
      const mm = fakeMermaid(async () => ({ svg: SVG }));
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->B", theme: { ...theme, text: "red;}" } }));
      s.win.mermaid = mm;
      s.scripts[0]!.on.load!();
      await settle();
      const c = mm.configs[0]!;
      expect(c).toMatchObject({ startOnLoad: false, securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false }, suppressErrorRendering: true, theme: "base" });
      expect(c.secure).toEqual([...MERMAID_SECURE_KEYS]);
      for (const k of ["securityLevel", "htmlLabels", "themeCSS", "dompurifyConfig", "maxTextSize"]) expect(MERMAID_SECURE_KEYS).toContain(k);
      const tv = c.themeVariables as Record<string, unknown>;
      expect(tv.darkMode).toBe(true);
      expect(tv.background).toBe("#141416");
      expect(tv.primaryColor).toBe("#1B1B1E");
      expect(tv.primaryTextColor).toBeUndefined(); // "red;}" is not a hex colour
      expect(tv.primaryBorderColor).toBe("#A1A1AA"); // rgba() line falls back to the muted text
      expect(tv.fontFamily).toBe("'Inter', system-ui, sans-serif");
    });

    it("sends a parse error back as error text and draws nothing", async () => {
      const s = loadShell();
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->", theme }));
      s.win.mermaid = fakeMermaid(async () => {
        throw new Error("Parse error on line 1:\n...");
      });
      s.scripts[0]!.on.load!();
      await settle();
      expect(s.frames).toHaveLength(0);
      expect(s.sent.at(-1)).toEqual({ t3art: 1, kind: "error", text: "The diagram has an error: Parse error on line 1:\n..." });
    });

    it("says so when the bundle does not load, and tries again on the next render", async () => {
      const s = loadShell();
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->B", theme }));
      s.scripts[0]!.on.error!();
      await settle();
      expect(s.sent.at(-1)).toEqual({ t3art: 1, kind: "error", text: "Mermaid could not be loaded." });
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->B", theme }));
      expect(s.scripts).toHaveLength(2);
      s.scripts[1]!.on.load!(); // loaded, but no mermaid global
      await settle();
      expect(s.sent.at(-1)).toEqual({ t3art: 1, kind: "error", text: "Mermaid could not be loaded." });
    });

    it("drops a mermaid result that a newer render overtook", async () => {
      const s = loadShell();
      let finish: (v: { svg: string }) => void = () => undefined;
      s.win.mermaid = fakeMermaid(() => new Promise((r) => (finish = r)));
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->B", theme }));
      s.scripts[0]!.on.load!();
      await settle();
      s.dispatch(s.parent, render({ html: "<p>newer</p>" }));
      finish({ svg: SVG });
      await settle();
      expect(s.frames).toHaveLength(1);
      expect(s.frames[0]!.srcdoc).toContain("<p>newer</p>");
    });

    it("locks the shell's WebRTC globals before the bundle runs", () => {
      const s = loadShell();
      s.win.RTCPeerConnection = function () {};
      s.dispatch(s.parent, render({ type: "mermaid", html: "graph TD; A-->B", theme }));
      expect(s.win.RTCPeerConnection).toBeUndefined();
      expect(Object.getOwnPropertyDescriptor(s.win, "RTCPeerConnection")?.configurable).toBe(false);
    });
  });

  it("puts known, safe theme values into the base stylesheet and drops the rest", () => {
    const s = loadShell();
    s.dispatch(
      s.parent,
      render({
        theme: {
          background: "#141416",
          fontUi: "'Inter', system-ui, sans-serif",
          text: "red;} body{background:url(http://x)",
          line: "</style><script>alert(1)</script>",
          accent: 'a"b',
          "--evil": "#000",
          constructor: "#000",
          __proto__: { warning: "#fff" },
        },
      }),
    );
    const doc = s.frames[0]!.srcdoc;
    const root = /:root \{([^}]*)\}/.exec(doc)![1]!;
    expect(root.trim()).toBe("--t3-surface-1: #141416; --t3-font-ui: 'Inter', system-ui, sans-serif;");
    expect(doc).not.toContain("url(http");
    expect(doc).not.toContain("alert(1)");
    expect(doc.match(/<\/style>/g)).toHaveLength(1);
  });

  it("replaces the content frame on every render", () => {
    const s = loadShell();
    s.dispatch(s.parent, render());
    s.dispatch(s.parent, render({ html: "<p>two</p>" }));
    expect(s.frames).toHaveLength(2);
    expect(s.frames[0]!.removed).toBe(true);
    expect(s.frames[1]!.removed).toBe(false);
  });

  it("forwards a size only from its content frame, clamped", () => {
    const s = loadShell();
    s.dispatch(s.parent, render({ type: "html", scripts: true }));
    const content = s.frames[0]!.contentWindow;
    const before = s.sent.length;
    s.dispatch({}, { t3size: 300 });
    s.dispatch(s.parent, { t3size: 300 });
    s.dispatch(content, { t3size: "300" });
    s.dispatch(content, { t3size: Number.NaN });
    s.dispatch(content, { t3size: Number.POSITIVE_INFINITY });
    expect(s.sent.length).toBe(before);
    s.dispatch(content, { t3size: 312.2 });
    s.dispatch(content, { t3size: 1e12 });
    s.dispatch(content, { t3size: -5 });
    expect(s.sent.slice(before)).toEqual([
      { t3art: 1, kind: "size", height: 313 },
      { t3art: 1, kind: "size", height: ARTIFACT_FRAME_MAX_HEIGHT },
      { t3art: 1, kind: "size", height: 0 },
    ]);
    // A frame that was replaced is no longer heard.
    s.dispatch(s.parent, render());
    const n = s.sent.length;
    s.dispatch(content, { t3size: 10 });
    expect(s.sent.length).toBe(n);
  });

  it("never navigates, fetches or touches storage", () => {
    for (const word of [/location/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /EventSource/, /sendBeacon/, /localStorage/, /sessionStorage/, /cookie/, /\bopen\s*\(/, /\beval\s*\(/, /Function\s*\(/, /innerHTML/, /document\.write/, /\.src\s*=/]) {
      expect(ARTIFACT_FRAME_SCRIPT, String(word)).not.toMatch(word);
    }
  });
});
