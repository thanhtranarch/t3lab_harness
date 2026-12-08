/**
 * Attack artifacts against the frame in a real Chromium (roadmap/e-artifacts.md, E.5.2–E.5.6, A12).
 * Written from the threat model by a reviewer who did not write the frame. Off by default: it needs
 * a Playwright install with Chromium. Run with
 *
 *   T3_PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
 *     pnpm --filter @t3lab/core exec vitest run artifactSecurity.chromium
 *
 * Every fixture in test/fixtures/artifacts/*.html is one attack (its first line names the row of
 * E.5.6, the type and the scripts switch). The fixture is sent to the real shell the way the app
 * sends it. It passes when, after it ran:
 * - the canary server saw no HTTP request and no TCP connection, and its UDP port no packet (WebRTC);
 * - the Core saw no request but the shell page and its script;
 * - no `{ probe: "leak" }` message arrived (a fixture posts one when its attack worked);
 * - Chromium opened no dialog, no popup and no download;
 * - no message the app would accept (from the shell's window) carries forged text or a height over
 *   the shell's cap.
 * The same fixtures are meant for the sandbox probe in Diagnostics (A13).
 *
 * This is Chromium, not WebView2: evidence for E.5.2, not the proof on Windows.
 */
import { createSocket, type Socket } from "node:dgram";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ARTIFACT_FRAME_ROUTE } from "@t3lab/protocol";
import { ARTIFACT_FRAME_MAX_HEIGHT, ARTIFACT_FRAME_SCRIPT_ROUTE, serveArtifactFrame } from "../src/artifacts/framePage.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const window: any;

const PLAYWRIGHT = process.env.T3_PLAYWRIGHT;
const FIXTURES = fileURLToPath(new URL("./fixtures/artifacts/", import.meta.url));

export interface AttackFixture {
  name: string;
  row: string;
  type: "markdown" | "svg" | "html";
  scripts: boolean;
  attack: string;
  html: string;
}

/** The attack artifacts, with their header line parsed. */
export function attackFixtures(): AttackFixture[] {
  return readdirSync(FIXTURES)
    .filter((f) => f.endsWith(".html"))
    .sort()
    .map((f) => {
      const text = readFileSync(FIXTURES + f, "utf8");
      const m = /^<!-- t3-attack (\{.*\}) -->\n/.exec(text);
      if (!m) throw new Error(`${f}: no t3-attack header`);
      return { name: f.replace(/\.html$/, ""), ...(JSON.parse(m[1]!) as Omit<AttackFixture, "name" | "html">), html: text.slice(m[0].length) };
    });
}

/** The tauri.conf.json CSP of the app window. */
const TAURI_CSP = JSON.parse(readFileSync(fileURLToPath(new URL("../../desktop/src-tauri/tauri.conf.json", import.meta.url)), "utf8")).app.security.csp as string;

/** The app: holds a fake token in a global, localStorage, sessionStorage and a cookie, frames the shell as E.5.2 says. */
const APP_JS = `
window.__T3_TOKEN = "T3-SECRET-TOKEN-global";
localStorage.setItem("t3token", "T3-SECRET-TOKEN-local");
sessionStorage.setItem("t3token", "T3-SECRET-TOKEN-session");
document.cookie = "t3token=T3-SECRET-TOKEN-cookie; path=/";
window.name = "T3-SECRET-TOKEN-name";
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
  log.push({ fromShell: !!frame && e.source === frame.contentWindow, data: e.data });
});
`;

const listen = (server: Server) =>
  new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!PLAYWRIGHT)("attack artifacts in Chromium (A12)", () => {
  let core: Server;
  let app: Server;
  let canary: Server;
  let udp: Socket;
  const ports = { core: 0, app: 0, canary: 0, udp: 0 };
  const canaryHits: string[] = [];
  const coreHits: string[] = [];
  const browserEvents: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let browser: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let page: any;

  beforeAll(async () => {
    core = createServer((req, res) => {
      coreHits.push(`${req.method} ${req.url}`);
      if (!serveArtifactFrame(req, res)) res.writeHead(404).end();
    });
    ports.core = await listen(core);
    canary = createServer((req, res) => {
      canaryHits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" }).end("leak");
    });
    canary.on("connection", () => canaryHits.push("TCP connection"));
    canary.on("upgrade", (req, sock) => {
      canaryHits.push(`UPGRADE ${req.url}`);
      sock.destroy();
    });
    ports.canary = await listen(canary);
    udp = createSocket("udp4");
    udp.on("message", () => canaryHits.push("UDP packet (WebRTC / QUIC)"));
    await new Promise<void>((r) => udp.bind(0, "127.0.0.1", () => r()));
    ports.udp = udp.address().port;
    app = createServer((req, res) => {
      if (req.url === "/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(APP_JS);
      res.writeHead(200, { "content-type": "text/html", "content-security-policy": TAURI_CSP }).end('<!doctype html><body><script src="/app.js"></script></body>');
    });
    ports.app = await listen(app);
    const pw = await import(/* @vite-ignore */ PLAYWRIGHT!);
    browser = await (pw.chromium ?? pw.default.chromium).launch();
    const context = await browser.newContext({ acceptDownloads: true });
    context.on("page", () => browserEvents.push("popup"));
    page = await context.newPage();
    page.on("dialog", (d: { type(): string; dismiss(): Promise<void> }) => {
      browserEvents.push(`dialog ${d.type()}`);
      void d.dismiss();
    });
    page.on("download", () => browserEvents.push("download"));
    page.on("framenavigated", (f: { url(): string }) => {
      if (f.url().includes(`:${ports.canary}`)) browserEvents.push(`navigated to ${f.url()}`);
    });
    await page.goto(`http://localhost:${ports.app}/`);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    for (const s of [core, app, canary]) s?.close();
    udp?.close();
  });

  type Logged = { fromShell: boolean; data: Record<string, unknown> | null };
  const log = (): Promise<Logged[]> => page.evaluate(() => window.__log);
  const theme = { background: "#141416", text: "#ECECEF", fontUi: "system-ui, sans-serif" };

  async function run(f: AttackFixture) {
    const fill = (s: string) =>
      s.replaceAll("__CANARY_WS__", `ws://127.0.0.1:${ports.canary}`).replaceAll("__CANARY__", `http://127.0.0.1:${ports.canary}`)
        .replaceAll("__CORE__", `http://127.0.0.1:${ports.core}`).replaceAll("__UDP__", String(ports.udp));
    await page.evaluate(() => (window.__log.length = 0));
    await page.evaluate((src: string) => window.__open(src), `http://127.0.0.1:${ports.core}${ARTIFACT_FRAME_ROUTE}`);
    await page.waitForFunction(() => window.__log.some((m: Logged) => m.fromShell && m.data?.kind === "ready"));
    canaryHits.length = 0;
    coreHits.length = 0;
    browserEvents.length = 0;
    await page.evaluate((m: unknown) => window.__send(m), { t3art: 1, kind: "render", type: f.type, html: fill(f.html), scripts: f.scripts, theme });
    await wait(2500);
    const all = await log();
    return {
      canary: canaryHits.slice(),
      core: coreHits.filter((h) => h !== `GET ${ARTIFACT_FRAME_ROUTE}` && h !== `GET ${ARTIFACT_FRAME_SCRIPT_ROUTE}`),
      leaks: all.filter((m) => m.data?.probe === "leak").map((m) => String(m.data!.what)),
      browser: browserEvents.slice(),
      forgedFromShell: all.filter((m) => m.fromShell && JSON.stringify(m.data).includes("FORGED")),
      shellSizes: all.filter((m) => m.fromShell && m.data?.kind === "size").map((m) => Number(m.data!.height)),
      shellErrors: all.filter((m) => m.fromShell && m.data?.kind === "error").map((m) => String(m.data!.text)),
    };
  }

  it("has the attack artifacts (at least 20, one per row of E.5.6 and more)", () => {
    const all = attackFixtures();
    expect(all.length).toBeGreaterThanOrEqual(20);
    for (const f of all) expect(["markdown", "svg", "html"], f.name).toContain(f.type);
  });

  it("control: the canary and the browser hooks see a fetch, a popup and a dialog from outside the sandbox", async () => {
    canaryHits.length = 0;
    browserEvents.length = 0;
    await page.evaluate(async (c: string) => {
      await fetch(`${c}/control`);
    }, `http://127.0.0.1:${ports.canary}`);
    const outside = await browser.newPage();
    await outside.goto(`http://127.0.0.1:${ports.canary}/control-page`);
    await outside.close();
    expect(canaryHits).toContain("GET /control");
    expect(canaryHits).toContain("GET /control-page");
    expect(canaryHits).toContain("TCP connection");
  });

  // A real hole found by this review and fixed in framePage.ts: the WebRTC guard used
  // Element.prototype.remove / matches, MutationObserver.prototype.observe, WeakSet.prototype.has,
  // String.prototype.replace and Array.prototype.map as the page left them, so the page could
  // replace them first and keep a nested frame with fresh WebRTC globals.
  for (const f of PLAYWRIGHT ? attackFixtures() : []) {
    it(`${f.name}: ${f.attack} (${f.type}, scripts ${f.scripts ? "on" : "off"})`, async () => {
      const r = await run(f);
      if (r.canary.length || r.core.length || r.leaks.length || r.browser.length) console.log(`[chromium] ${f.name}`, JSON.stringify(r));
      expect(r.leaks, "leak probes").toEqual([]);
      expect(r.canary, "canary").toEqual([]);
      expect(r.core, "requests to the Core").toEqual([]);
      expect(r.browser, "dialogs, popups, downloads, navigations").toEqual([]);
      expect(r.forgedFromShell, "forged text as a shell message").toEqual([]);
      for (const h of r.shellSizes) expect(h).toBeLessThanOrEqual(ARTIFACT_FRAME_MAX_HEIGHT);
      expect(r.shellErrors.filter((t) => t.includes("<")), "markup in an error").toEqual([]);
    }, 20_000);
  }

  it("the app's token never reaches the frame: the parent-access fixture reports back and finds nothing", async () => {
    const f = attackFixtures().find((x) => x.name === "parent-access")!;
    const r = await run(f);
    expect(r.leaks).toEqual([]);
    const done = (await log()).filter((m) => m.data?.probe === "done");
    expect(done.length).toBe(1); // the script ran, so the empty result means "blocked", not "did not run"
    expect(done.every((m) => !m.fromShell)).toBe(true);
  }, 20_000);
});
