import { ARTIFACT_FRAME_ROUTE, ArtifactShellMessageSchema, type ArtifactFrameRender, type ArtifactFrameType } from "@t3lab/protocol";
import type { FrameTheme } from "./artifactTheme";

/**
 * The app side of the artifact frame (roadmap/e-artifacts.md, E.5.2–E.5.4, task A08): which
 * messages from the shell count, what is sent back, and the heartbeat. Kept apart from the React
 * component so it can be tested with fake timers and fake windows.
 */

/** The shell beats every second; this many missed beats remove the frame. */
export const ARTIFACT_FRAME_BEAT_MS = 1000;
export const ARTIFACT_FRAME_MISSED_BEATS = 5;
/** The frame's height from `size` is kept inside these bounds (px). */
export const ARTIFACT_FRAME_MIN_HEIGHT = 120;
export const ARTIFACT_FRAME_MAX_HEIGHT = 20_000;

/** The exact attributes of the outer frame (E.5.2). Never add `allow-same-origin` or any other token. */
export const ARTIFACT_FRAME_SANDBOX = "allow-scripts";
export const ARTIFACT_FRAME_ALLOW = "";

export const artifactFrameUrl = (origin: string) => `${origin}${ARTIFACT_FRAME_ROUTE}`;

export function clampFrameHeight(h: number): number {
  if (!Number.isFinite(h)) return ARTIFACT_FRAME_MIN_HEIGHT;
  return Math.min(ARTIFACT_FRAME_MAX_HEIGHT, Math.max(ARTIFACT_FRAME_MIN_HEIGHT, Math.ceil(h)));
}

export interface ArtifactRenderInput {
  type: ArtifactFrameType;
  /** Text for the content frame: `markdownToHtml` output, the SVG text or the HTML text. */
  html: string;
  /** The Settings switch "Run scripts in HTML artifacts". Only type `html` ever runs scripts. */
  scripts: boolean;
  theme: FrameTheme;
}

export function renderMessage(r: ArtifactRenderInput): ArtifactFrameRender {
  return { t3art: 1, kind: "render", type: r.type, html: r.html, scripts: r.type === "html" && r.scripts === true, theme: { ...r.theme } };
}

export type FrameStopReason = "unresponsive" | "user";

export interface ArtifactFrameBridgeOptions {
  /** The shell's window (iframe.contentWindow). Messages from any other window are dropped. */
  frame: () => Window | null | undefined;
  /** What to draw; read on every `ready` and every `rerender()`. */
  render: () => ArtifactRenderInput;
  onHeight: (px: number) => void;
  /** Text from an `error` message: show it as text only. */
  onError: (text: string) => void;
  /** No sign of life for five beats. The caller removes the frame. */
  onUnresponsive: () => void;
}

export interface ArtifactFrameBridge {
  onMessage: (e: MessageEvent) => void;
  /** Starts the heartbeat watch; returns the function that stops it. */
  start: () => () => void;
  /** Sends the current content again (after a prop change), once the shell is ready. */
  rerender: () => void;
}

export function artifactFrameBridge(o: ArtifactFrameBridgeOptions): ArtifactFrameBridge {
  let ready = false;
  let lastSign = Date.now();
  let stopped = false;
  // The shell's origin is opaque ("null"), so no target origin can name it. The content is not
  // secret from the frame: the frame is where it is drawn.
  const send = () => o.frame()?.postMessage(renderMessage(o.render()), "*");
  return {
    onMessage: (e) => {
      if (stopped) return;
      const frame = o.frame();
      if (!frame || e.source !== frame) return;
      const parsed = ArtifactShellMessageSchema.safeParse(e.data);
      if (!parsed.success) return;
      const m = parsed.data;
      lastSign = Date.now();
      if (m.kind === "ready") {
        ready = true;
        send();
      } else if (m.kind === "size" && m.height !== undefined) o.onHeight(clampFrameHeight(m.height));
      else if (m.kind === "error") o.onError(m.text ?? "");
    },
    start: () => {
      lastSign = Date.now();
      stopped = false;
      const timer = setInterval(() => {
        if (Date.now() - lastSign < ARTIFACT_FRAME_MISSED_BEATS * ARTIFACT_FRAME_BEAT_MS) return;
        stopped = true;
        clearInterval(timer);
        o.onUnresponsive();
      }, ARTIFACT_FRAME_BEAT_MS);
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    },
    rerender: () => {
      if (ready && !stopped) send();
    },
  };
}
