/**
 * Security tests for the app side of the artifact frame, by a second agent (roadmap/e-artifacts.md,
 * E.5.1, E.5.4 and task A12). Each test is an attack and names what refuses it.
 *
 * - Source guard (E.5.1): model-written markup is never parsed in the app's document, so no source
 *   file holds an HTML sink, and only ArtifactFrame and ApsViewer make an iframe.
 * - Message spoofing (E.5.4): a message counts only from the shell's own window, with the right
 *   shape; nothing a message says can open, navigate, copy or call the Core.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARTIFACT_FRAME_ALLOW,
  ARTIFACT_FRAME_MAX_HEIGHT,
  ARTIFACT_FRAME_MIN_HEIGHT,
  ARTIFACT_FRAME_SANDBOX,
  artifactFrameBridge,
  renderMessage,
  type ArtifactRenderInput,
} from "../core/artifactFrameBridge";
import { frameTheme } from "../core/artifactTheme";
import { viewerBridge } from "../models/apsViewerBridge";
import { ArtifactFrame } from "./ArtifactFrame";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const theme = frameTheme("dark");

/** Every source file under apps/desktop/src, tests left out. */
function sources(dir = SRC): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(?:tsx?|jsx?|mjs)$/.test(n) && !/\.test\.[jt]sx?$/.test(n) ? [p] : [];
  });
}
const rel = (f: string) => relative(SRC, f).replaceAll("\\", "/");

describe("source guard: artifact markup never reaches the app's document (E.5.1)", () => {
  const files = sources();

  it("finds the sources (control)", () => {
    expect(files.map(rel)).toEqual(expect.arrayContaining(["views/ArtifactFrame.tsx", "core/artifactFrameBridge.ts"]));
  });

  it("no file but ArtifactFrame.tsx and ApsViewer.tsx makes an <iframe>", () => {
    const users = files.filter((f) => /<iframe\b|createElement\(\s*["'`]iframe/i.test(readFileSync(f, "utf8"))).map(rel).sort();
    expect(users).toEqual(["views/ApsViewer.tsx", "views/ArtifactFrame.tsx"]);
  });

  it("no file holds dangerouslySetInnerHTML or another HTML sink", () => {
    const sinks = /dangerouslySetInnerHTML|\.innerHTML\b|\.outerHTML\s*=|insertAdjacentHTML|document\.write|createContextualFragment|new\s+DOMParser|parseFromString|setHTMLUnsafe|parseHTMLUnsafe|\bsrc[dD]oc\b/;
    const hits = files.flatMap((f) => readFileSync(f, "utf8").split("\n").map((line, i) => [f, i + 1, line] as const))
      .filter(([, , line]) => sinks.test(line))
      .map(([f, n, line]) => `${rel(f)}:${n}: ${line.trim()}`);
    expect(hits).toEqual([]);
  });

  it("no file loads an SVG or HTML artifact through an <img>, <object> or <embed> data URL", () => {
    const hits = files.filter((f) => /data:image\/svg\+xml|data:text\/html|<(?:object|embed)[\s/>]/i.test(readFileSync(f, "utf8"))).map(rel);
    expect(hits).toEqual([]);
  });

  it("the artifact frame has exactly sandbox=allow-scripts and allow=\"\", and the Aps frame is not the artifact route", () => {
    expect(ARTIFACT_FRAME_SANDBOX).toBe("allow-scripts");
    expect(ARTIFACT_FRAME_ALLOW).toBe("");
    const frame = readFileSync(join(SRC, "views/ArtifactFrame.tsx"), "utf8");
    expect(frame).not.toMatch(/allow-same-origin|allow-forms|allow-popups|allow-modals|allow-downloads|allow-top-navigation|allow-pointer-lock|allow-presentation|allow-storage-access/);
    expect(readFileSync(join(SRC, "views/ApsViewer.tsx"), "utf8")).not.toMatch(/artifact/i);
  });

  it("a hostile artifact rendered by ArtifactFrame leaves none of its text in the app's markup", () => {
    const evil = `<img src=x onerror="fetch('/api?'+localStorage.t3)">T3-A12-MARK</script><script>alert(1)</script>`;
    for (const type of ["html", "svg", "markdown"] as const) {
      const html = renderToStaticMarkup(<ArtifactFrame origin="http://127.0.0.1:41234" type={type} html={evil} scripts theme={theme} title={`t ${evil}`} />);
      expect(html, type).not.toContain("T3-A12-MARK</script>");
      expect(html, type).not.toContain("onerror=\"fetch");
      expect(html, type).not.toMatch(/<script/i);
      expect((html.match(/<iframe/g) ?? []).length, type).toBe(1);
    }
  });
});

/** The shell's window and other windows: the bridge compares identities only. */
function setup(over: Partial<ArtifactRenderInput> = {}) {
  let shell: { postMessage: ReturnType<typeof vi.fn> } | null = { postMessage: vi.fn() };
  const input: ArtifactRenderInput = { type: "html", html: "<p>x</p>", scripts: false, theme, ...over };
  const onHeight = vi.fn();
  const onError = vi.fn();
  const onUnresponsive = vi.fn();
  const bridge = artifactFrameBridge({ frame: () => shell as unknown as Window, render: () => input, onHeight, onError, onUnresponsive });
  const from = (source: unknown, data: unknown) => bridge.onMessage({ source, data, origin: "null" } as unknown as MessageEvent);
  const swap = (next: typeof shell) => (shell = next);
  return { get shell() { return shell!; }, swap, bridge, from, onHeight, onError, onUnresponsive };
}

describe("message spoofing (E.5.4)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("the content frame (a window inside the shell) cannot pass as the shell", () => {
    const s = setup();
    const content = { postMessage: vi.fn(), parent: s.shell };
    for (const m of [{ t3art: 1, kind: "ready" }, { t3art: 1, kind: "error", text: "Your session ended. Enter your API key." }, { t3art: 1, kind: "size", height: 99999 }]) s.from(content, m);
    expect(s.onError).not.toHaveBeenCalled();
    expect(s.onHeight).not.toHaveBeenCalled();
    expect(s.shell.postMessage).not.toHaveBeenCalled();
    expect(content.postMessage).not.toHaveBeenCalled();
  });

  it("a shell window from before a reload no longer counts", () => {
    const s = setup();
    const old = s.shell;
    s.from(old, { t3art: 1, kind: "ready" });
    expect(old.postMessage).toHaveBeenCalledTimes(1);
    const fresh = { postMessage: vi.fn() };
    s.swap(fresh);
    s.from(old, { t3art: 1, kind: "error", text: "stale" });
    s.from(old, { t3art: 1, kind: "size", height: 5000 });
    s.from(old, { t3art: 1, kind: "ready" });
    expect(s.onError).not.toHaveBeenCalled();
    expect(s.onHeight).not.toHaveBeenCalled();
    // A ready from the old window sends nothing anywhere.
    expect(old.postMessage).toHaveBeenCalledTimes(1);
    expect(fresh.postMessage).not.toHaveBeenCalled();
  });

  it("with no frame (removed), nothing counts", () => {
    const s = setup();
    const was = s.shell;
    s.swap(null);
    s.from(was, { t3art: 1, kind: "error", text: "x" });
    s.from(null, { t3art: 1, kind: "error", text: "x" });
    s.from(undefined, { t3art: 1, kind: "error", text: "x" });
    expect(s.onError).not.toHaveBeenCalled();
  });

  it("a message even from the shell cannot open, navigate, copy, call the Core or render", () => {
    const s = setup();
    const open = vi.fn();
    const assign = vi.fn();
    const writeText = vi.fn();
    vi.stubGlobal("open", open);
    vi.stubGlobal("location", { assign, replace: assign, set href(v: string) { assign(v); } });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      for (const m of [
        { t3art: 1, kind: "navigate", url: "https://evil.example" },
        { t3art: 1, kind: "open", url: "https://evil.example" },
        { t3art: 1, kind: "copy", text: "x" },
        { t3art: 1, kind: "rpc", method: "artifact.delete", params: {} },
        { t3art: 1, kind: "render", type: "html", html: "<script>1</script>", scripts: true, theme: {} },
        { t3art: 1, kind: "beat", url: "https://evil.example", method: "artifact.delete", href: "https://evil.example" },
        { t3art: 1, kind: "error", text: "x", url: "https://evil.example", open: true },
      ]) s.from(s.shell, m);
      expect(open).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
      expect(writeText).not.toHaveBeenCalled();
      // The shell gets nothing back: render goes out only after ready.
      expect(s.shell.postMessage).not.toHaveBeenCalled();
      // The error text is passed on as a plain string, nothing else.
      expect(s.onError.mock.calls).toEqual([["x"]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an error with markup reaches the app as the same string, for React to show as text", () => {
    const s = setup();
    const text = `<img src=x onerror="alert(1)"><a href="javascript:alert(2)">Reload</a>`;
    s.from(s.shell, { t3art: 1, kind: "error", text });
    expect(s.onError).toHaveBeenCalledWith(text);
    // ArtifactFrame shows it in a span as a child: React escapes it. The source guard above keeps
    // dangerouslySetInnerHTML out of the whole app.
    expect(readFileSync(join(SRC, "views/ArtifactFrame.tsx"), "utf8")).toMatch(/role="alert">\{error\}</);
  });

  it("a huge, tiny, fractional or odd height is clamped or dropped", () => {
    const s = setup();
    for (const h of [1e308, Number.MAX_VALUE, 2 ** 53, 20_001, 0, -0, 0.4]) s.from(s.shell, { t3art: 1, kind: "size", height: h });
    for (const h of [-1, NaN, Infinity, -Infinity, "1e9", null, [1e9], { valueOf: () => 1e9 }]) s.from(s.shell, { t3art: 1, kind: "size", height: h });
    const heights = s.onHeight.mock.calls.map((c) => c[0] as number);
    expect(heights).toEqual([ARTIFACT_FRAME_MAX_HEIGHT, ARTIFACT_FRAME_MAX_HEIGHT, ARTIFACT_FRAME_MAX_HEIGHT, ARTIFACT_FRAME_MAX_HEIGHT, ARTIFACT_FRAME_MIN_HEIGHT, ARTIFACT_FRAME_MIN_HEIGHT, ARTIFACT_FRAME_MIN_HEIGHT]);
  });

  it("a message built to pollute Object.prototype changes nothing", () => {
    const s = setup();
    s.from(s.shell, JSON.parse('{"t3art":1,"kind":"error","text":"x","__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}}}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted2).toBeUndefined();
  });

  it("forged beats from another window do not keep a dead shell on screen", () => {
    const s = setup();
    const content = { postMessage: vi.fn() };
    const stop = s.bridge.start();
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(1000);
      s.from(content, { t3art: 1, kind: "beat" });
      s.from(content, { t3art: 1, kind: "size", height: 300 });
    }
    expect(s.onUnresponsive).toHaveBeenCalledTimes(1);
    stop();
  });

  it("after Stop, even the real shell is not heard", () => {
    const s = setup();
    const stop = s.bridge.start();
    stop();
    s.from(s.shell, { t3art: 1, kind: "ready" });
    s.from(s.shell, { t3art: 1, kind: "error", text: "late" });
    expect(s.shell.postMessage).not.toHaveBeenCalled();
    expect(s.onError).not.toHaveBeenCalled();
  });

  it("scripts run only for html with the switch exactly true; a truthy value is not enough", () => {
    for (const type of ["markdown", "svg", "mermaid"] as const) expect(renderMessage({ type, html: "", scripts: true, theme }).scripts).toBe(false);
    for (const v of ["true", 1, {}, [true]] as unknown as boolean[]) expect(renderMessage({ type: "html", html: "", scripts: v, theme }).scripts).toBe(false);
    expect(renderMessage({ type: "html", html: "", scripts: true, theme }).scripts).toBe(true);
  });

  it("an artifact message cannot drive the Autodesk viewer bridge (other origin, other window)", async () => {
    const token = vi.fn(async () => ({ accessToken: "APS-TOKEN", expiresIn: 3600 }));
    const viewer = { postMessage: vi.fn() };
    const onState = vi.fn();
    const b = viewerBridge({ frame: () => viewer as unknown as Window, origin: "http://127.0.0.1:41234", urn: "u", token, onState });
    const artifactShell = { postMessage: vi.fn() };
    for (const [source, origin] of [[artifactShell, "null"], [artifactShell, "http://127.0.0.1:41234"], [viewer, "null"]] as const) {
      b.onMessage({ source, origin, data: { type: "t3-aps-ready" } } as unknown as MessageEvent);
      b.onMessage({ source, origin, data: { type: "t3-aps-token" } } as unknown as MessageEvent);
      b.onMessage({ source, origin, data: { type: "t3-aps-error", text: "forged" } } as unknown as MessageEvent);
    }
    await Promise.resolve();
    expect(token).not.toHaveBeenCalled();
    expect(onState).not.toHaveBeenCalled();
    expect(viewer.postMessage).not.toHaveBeenCalled();
    expect(artifactShell.postMessage).not.toHaveBeenCalled();
  });
});
