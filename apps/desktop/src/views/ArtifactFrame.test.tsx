import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ARTIFACT_FRAME_ROUTE } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARTIFACT_FRAME_MAX_HEIGHT,
  ARTIFACT_FRAME_MIN_HEIGHT,
  artifactFrameBridge,
  clampFrameHeight,
  renderMessage,
  type ArtifactRenderInput,
} from "../core/artifactFrameBridge";
import { saveArtifactScripts } from "../core/artifactPrefs";
import type { CoreClient } from "../core/client";
import { readCacheFor } from "../core/coreData";
import { FEATURES_READ } from "../core/labs";
import { frameTheme } from "../core/artifactTheme";
import { ArtifactFrame } from "./ArtifactFrame";
import { ArtifactSettings } from "./ArtifactSettings";
import { CoreContext } from "../core/useCore";
import { demoFeatures, demoFeatureSwitches } from "../demo/features";

const theme = frameTheme("dark");
const ORIGIN = "http://127.0.0.1:41234";
/** The app's own window (or any window that is not the shell). */
const appWindow = { postMessage: () => {} };

describe("ArtifactFrame markup", () => {
  const html = renderToStaticMarkup(<ArtifactFrame origin={ORIGIN} type="html" html="<p>x</p>" scripts theme={theme} title="Door schedule" />);

  it("frames the Core's shell with sandbox exactly allow-scripts and an empty allow", () => {
    const frames = html.match(/<iframe[^>]*>/g) ?? [];
    expect(frames).toHaveLength(1);
    const f = frames[0]!;
    expect(f).toContain(`sandbox="allow-scripts"`);
    expect(f).toContain(`allow=""`);
    expect(f).toContain(`referrerPolicy="no-referrer"`);
    expect(f).toContain(`src="${ORIGIN}${ARTIFACT_FRAME_ROUTE}"`);
    expect(f).toContain(`title="Artifact: Door schedule"`);
    expect(f).not.toMatch(/allow-same-origin|allow-forms|allow-popups|allow-modals|allow-downloads|allow-top-navigation|srcdoc/);
  });

  it("never puts the artifact text in the app's document", () => {
    const evil = renderToStaticMarkup(<ArtifactFrame origin={ORIGIN} type="html" html={'<img src=x onerror="alert(1)">MARKER'} scripts theme={theme} title="t" />);
    expect(evil).not.toContain("MARKER");
    expect(evil).not.toContain("onerror");
  });

  it("fills its space until the page reports a height (scripts off never does)", () => {
    expect(html).toContain(`class="art-frame art-frame--fill"`);
    const md = renderToStaticMarkup(<ArtifactFrame origin={ORIGIN} type="markdown" html="<p>x</p>" scripts={false} theme={theme} title="t" />);
    expect(md).toContain("art-frame--fill");
    expect(md).not.toMatch(/<iframe[^>]*style=/);
  });

  it("has a Stop action", () => {
    expect(html).toMatch(/<button[^>]*>Stop<\/button>/);
  });

  it("shows no frame without the Core's origin (phone)", () => {
    const phone = renderToStaticMarkup(<ArtifactFrame origin={undefined} type="markdown" html="<p>x</p>" scripts={false} theme={theme} title="t" />);
    expect(phone).not.toContain("<iframe");
    expect(phone).toContain("desktop app");
  });
});

describe("only ArtifactFrame makes an artifact frame", () => {
  it("no other source file names the shell route or builds its URL", () => {
    const src = fileURLToPath(new URL("..", import.meta.url));
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
      });
    const users = files(src)
      .filter((f) => /ARTIFACT_FRAME_ROUTE|artifactFrameUrl|artifact-frame/.test(readFileSync(f, "utf8")))
      .map((f) => relative(src, f).replaceAll("\\", "/"))
      .sort();
    expect(users).toEqual(["core/artifactFrameBridge.ts", "views/ArtifactFrame.tsx"]);
  });
});

/** A fake shell window and a fake app window: the bridge only compares identities. */
function setup(over: Partial<ArtifactRenderInput> = {}) {
  const shell = { postMessage: vi.fn() };
  const input: ArtifactRenderInput = { type: "html", html: "<p>x</p>", scripts: true, theme, ...over };
  const onHeight = vi.fn();
  const onError = vi.fn();
  const onUnresponsive = vi.fn();
  const bridge = artifactFrameBridge({ frame: () => shell as unknown as Window, render: () => input, onHeight, onError, onUnresponsive });
  const from = (source: unknown, data: unknown) => bridge.onMessage({ source, data } as MessageEvent);
  return { shell, input, bridge, from, onHeight, onError, onUnresponsive };
}

describe("artifactFrameBridge", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends render after ready, to the shell only", () => {
    const s = setup();
    s.bridge.rerender(); // not ready yet: nothing
    expect(s.shell.postMessage).not.toHaveBeenCalled();
    s.from(s.shell, { t3art: 1, kind: "ready" });
    expect(s.shell.postMessage).toHaveBeenCalledWith({ t3art: 1, kind: "render", type: "html", html: "<p>x</p>", scripts: true, theme }, "*");
    s.bridge.rerender();
    expect(s.shell.postMessage).toHaveBeenCalledTimes(2);
  });

  it("drops a message from another window", () => {
    const s = setup();
    for (const source of [appWindow, null, { postMessage: () => {} }, undefined]) {
      s.from(source, { t3art: 1, kind: "ready" });
      s.from(source, { t3art: 1, kind: "error", text: "forged" });
      s.from(source, { t3art: 1, kind: "size", height: 500 });
    }
    expect(s.shell.postMessage).not.toHaveBeenCalled();
    expect(s.onError).not.toHaveBeenCalled();
    expect(s.onHeight).not.toHaveBeenCalled();
  });

  it("drops a bad shape", () => {
    const s = setup();
    const bad = [
      null,
      "ready",
      { kind: "ready" },
      { t3art: 2, kind: "ready" },
      { t3art: 1, kind: "render", type: "html", html: "x", scripts: true, theme: {} },
      { t3art: 1, kind: "open", url: "https://example.com" },
      { t3art: 1, kind: "size", height: "500" },
      { t3art: 1, kind: "size", height: -1 },
      { t3art: 1, kind: "size", height: Infinity },
      { t3art: 1, kind: "error", text: "x".repeat(2001) },
    ];
    for (const m of bad) s.from(s.shell, m);
    expect(s.shell.postMessage).not.toHaveBeenCalled();
    expect(s.onHeight).not.toHaveBeenCalled();
    expect(s.onError).not.toHaveBeenCalled();
  });

  it("clamps the height from size and passes error text on", () => {
    const s = setup();
    s.from(s.shell, { t3art: 1, kind: "size", height: 10 ** 9 });
    s.from(s.shell, { t3art: 1, kind: "size", height: 3 });
    s.from(s.shell, { t3art: 1, kind: "size", height: 640.2 });
    expect(s.onHeight.mock.calls.map((c) => c[0])).toEqual([ARTIFACT_FRAME_MAX_HEIGHT, ARTIFACT_FRAME_MIN_HEIGHT, 641]);
    s.from(s.shell, { t3art: 1, kind: "error", text: "<b>not html</b>" });
    expect(s.onError).toHaveBeenCalledWith("<b>not html</b>");
    expect(clampFrameHeight(NaN)).toBe(ARTIFACT_FRAME_MIN_HEIGHT);
  });

  it("calls onUnresponsive after five seconds without a beat, once", () => {
    const s = setup();
    const stop = s.bridge.start();
    s.from(s.shell, { t3art: 1, kind: "ready" });
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(1000);
      s.from(s.shell, { t3art: 1, kind: "beat" });
    }
    expect(s.onUnresponsive).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4000);
    expect(s.onUnresponsive).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(s.onUnresponsive).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(s.onUnresponsive).toHaveBeenCalledTimes(1);
    // A stopped frame is not drawn again.
    s.from(s.shell, { t3art: 1, kind: "ready" });
    expect(s.shell.postMessage).toHaveBeenCalledTimes(1);
    stop();
  });

  it("counts a shell that never answers as stopped, and beats from another window do not help", () => {
    const s = setup();
    s.bridge.start();
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(1000);
      s.from(appWindow, { t3art: 1, kind: "beat" });
    }
    expect(s.onUnresponsive).toHaveBeenCalledTimes(1);
  });

  it("stops watching when the component unmounts", () => {
    const s = setup();
    const stop = s.bridge.start();
    stop();
    vi.advanceTimersByTime(60_000);
    expect(s.onUnresponsive).not.toHaveBeenCalled();
  });
});

describe("renderMessage", () => {
  it("runs scripts only for type html with the switch on", () => {
    expect(renderMessage({ type: "html", html: "", scripts: true, theme }).scripts).toBe(true);
    expect(renderMessage({ type: "html", html: "", scripts: false, theme }).scripts).toBe(false);
    for (const type of ["markdown", "svg", "mermaid"] as const) expect(renderMessage({ type, html: "", scripts: true, theme }).scripts).toBe(false);
  });
});

describe("Run scripts in HTML artifacts (QA7)", () => {
  /** A Core holding the switch; the cache is primed, as after the first features.get. */
  const fake = () => {
    const demo = demoFeatureSwitches();
    const core = { call: async (method: string, params: unknown) => demo.answer(method, params)!.result } as unknown as CoreClient;
    readCacheFor(core).setKey(FEATURES_READ, demoFeatures());
    const html = (initialAsk = false) => renderToStaticMarkup(<CoreContext.Provider value={core}><ArtifactSettings initialAsk={initialAsk} /></CoreContext.Provider>);
    return { core, html };
  };

  it("is off by default and kept by the Core when turned on", async () => {
    const { core } = fake();
    const on = async () => (await core.call("features.get", {})).features.find((f) => f.id === "artifactScripts")!.on;
    expect(await on()).toBe(false);
    await saveArtifactScripts(core, true);
    expect(await on()).toBe(true);
    await saveArtifactScripts(core, false);
    expect(await on()).toBe(false);
  });

  it("shows the warning while asking to turn it on, and when on", async () => {
    const { core, html } = fake();
    const off = html();
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toContain("WebRTC");
    const asking = html(true);
    expect(asking).toContain("WebRTC");
    expect(asking).toContain("Turn on");
    await saveArtifactScripts(core, true);
    const on = html();
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain("WebRTC");
    expect(on).not.toContain("Turn on");
  });
});
