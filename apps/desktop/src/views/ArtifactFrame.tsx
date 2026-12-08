import type { ArtifactFrameType } from "@t3lab/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ARTIFACT_FRAME_ALLOW,
  ARTIFACT_FRAME_SANDBOX,
  artifactFrameBridge,
  artifactFrameUrl,
  type ArtifactRenderInput,
  type FrameStopReason,
} from "../core/artifactFrameBridge";
import type { FrameTheme } from "../core/artifactTheme";
import { useT } from "../i18n";

export interface ArtifactFrameProps {
  /**
   * The origin that serves the frame shell: the Core's on the PC (`core.coreOrigin()`, as
   * `ApsViewer.tsx` gets it), the page's own on a phone (A18, E.5.8). Absent: no frame.
   */
  origin: string | undefined;
  type: ArtifactFrameType;
  /** `markdownToHtml` output, the SVG text or the HTML text. Never parsed in the app's document. */
  html: string;
  /** "Run scripts in HTML artifacts" (`useArtifactScripts()`); only type `html` uses it. */
  scripts: boolean;
  theme: FrameTheme;
  /** The artifact's title, for the frame's accessible name. */
  title: string;
  onStopped?: (reason: FrameStopReason) => void;
}

/**
 * The one component that owns an artifact frame (roadmap/e-artifacts.md, E.5.2–E.5.6, task A08).
 * No other file may create an artifact `<iframe>`. The frame loads the Core's static shell with
 * `sandbox="allow-scripts"` (opaque origin) and gets the content by postMessage after `ready`.
 * Five missed beats remove the frame; Stop removes it at once. Heights are clamped, error text is
 * shown as text, and nothing from the frame triggers an RPC, a navigation or a clipboard write.
 */
export function ArtifactFrame({ origin, type, html, scripts, theme, title, onStopped }: ArtifactFrameProps) {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const [run, setRun] = useState(0);
  const [stopped, setStopped] = useState<FrameStopReason>();
  const [height, setHeight] = useState<number>();
  const [error, setError] = useState<string>();

  const input: ArtifactRenderInput = { type, html, scripts, theme };
  const latest = useRef(input);
  latest.current = input;
  const stoppedCb = useRef(onStopped);
  stoppedCb.current = onStopped;

  const bridge = useMemo(
    () =>
      artifactFrameBridge({
        frame: () => frame.current?.contentWindow,
        render: () => latest.current,
        onHeight: setHeight,
        onError: setError,
        onUnresponsive: () => {
          setStopped("unresponsive");
          stoppedCb.current?.("unresponsive");
        },
      }),
    // A new bridge for every (re)load of the frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [run],
  );

  useEffect(() => {
    if (!origin || stopped) return;
    window.addEventListener("message", bridge.onMessage);
    const stopWatch = bridge.start();
    return () => {
      stopWatch();
      window.removeEventListener("message", bridge.onMessage);
    };
  }, [bridge, origin, stopped]);

  // New content, type, theme or switch: draw again in the same shell.
  useEffect(() => {
    setError(undefined);
    bridge.rerender();
  }, [bridge, type, html, scripts, theme]);

  const stop = () => {
    setStopped("user");
    onStopped?.("user");
  };
  const reload = () => {
    setStopped(undefined);
    setError(undefined);
    setHeight(undefined);
    setRun((n) => n + 1);
  };

  if (!origin) return <p className="t3-muted art-frame__note">{t("artifact.desktopOnly")}</p>;

  return (
    <div className={height === undefined ? "art-frame art-frame--fill" : "art-frame"}>
      <div className="art-frame__bar">
        {error && <span className="art-frame__error t3-status t3-status--err" role="alert">{error}</span>}
        {stopped ? (
          <button type="button" className="t3-btn t3-btn--sm" onClick={reload}>{t("artifact.reload")}</button>
        ) : (
          <button type="button" className="t3-btn t3-btn--sm" onClick={stop}>{t("common.stop")}</button>
        )}
      </div>
      {stopped ? (
        <div className="art-frame__stopped" role="status">
          <p>{stopped === "unresponsive" ? t("artifact.stopped") : t("artifact.stoppedByYou")}</p>
        </div>
      ) : (
        <iframe
          key={run}
          ref={frame}
          className="art-frame__frame"
          title={t("artifact.frameTitle", { title })}
          src={artifactFrameUrl(origin)}
          sandbox={ARTIFACT_FRAME_SANDBOX}
          allow={ARTIFACT_FRAME_ALLOW}
          referrerPolicy="no-referrer"
          style={height === undefined ? undefined : { height }}
        />
      )}
    </div>
  );
}
