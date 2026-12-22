import { DESKTOP_CONTROL_MODES, type DesktopControlMode, type DesktopControlState, type DesktopControlUnavailable, type DesktopEndReason } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useCore } from "../core/useCore";
import { useActiveInterval } from "../core/viewActive";
import { useT, type MessageKey } from "../i18n";
import { Lead } from "./Sections";
import { Segmented } from "./Segmented";

const MODE: Record<DesktopControlMode, [label: MessageKey, hint: MessageKey]> = {
  off: ["desk.off", "desk.offHint"],
  "dry-run": ["desk.dryRun", "desk.dryRunHint"],
  live: ["desk.live", "desk.liveHint"],
};
const WHY_NOT: Record<DesktopControlUnavailable, MessageKey> = { not_windows: "desk.notWindows", no_helper: "desk.noHelper", policy: "desk.policyOff" };
const ENDED: Record<DesktopEndReason, MessageKey> = {
  agent: "desk.endAgent", user: "desk.endUser", esc: "desk.endEsc", run_ended: "desk.endRun", idle: "desk.endIdle", limit: "desk.endLimit", settings: "desk.endSettings", failed: "desk.endFailed",
};
const POLL_MS = 2000;

/** Settings → Desktop control: Off, Dry run or Live, the running session with Stop, and how the last one ended. */
export function DesktopControlSettings({ initial }: { initial?: DesktopControlState }) {
  const t = useT();
  const core = useCore();
  const [state, setState] = useState(initial);
  const [error, setError] = useState<string>();
  const run = useCallback((p: Promise<DesktopControlState>) => p.then((s) => (setState(s), setError(undefined)), (e: Error) => setError(e.message)), []);
  // A session starts and ends in a chat, so the page reads the state again while it is open.
  const read = useCallback(() => void run(core.call("desktop.get", {})), [core, run]);
  useEffect(read, [read]);
  useActiveInterval(read, POLL_MS);
  if (!state) return error ? <p className="hint err" role="alert">{error}</p> : <p className="t3-faint hint">{t("guards.loading")}</p>;
  const { mode, unavailable, session, last } = state;
  return (
    <>
      <Lead text={t("desk.lead")} />
      {unavailable && <p className="hint" role="status">{t(WHY_NOT[unavailable])}</p>}
      <Segmented label={t("desk.mode")}>
        {DESKTOP_CONTROL_MODES.map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} disabled={!!unavailable && m !== "off"} onClick={() => void run(core.call("desktop.set", { mode: m }))}>{t(MODE[m][0])}</button>
        ))}
      </Segmented>
      <p className="t3-faint hint">{t(MODE[mode][1])}</p>
      <h3 className="t3-label subsection">{t("desk.session")}</h3>
      {session ? (
        <>
          <p><span className="t3-status t3-status--warn">{t(session.mode === "live" ? "desk.runningLive" : "desk.runningDry")}</span> {session.goal}</p>
          <button type="button" className="t3-btn t3-btn--danger" onClick={() => void run(core.call("desktop.stop", {}))}>{t("desk.stop")}</button>
        </>
      ) : (
        <p className="t3-faint hint">{t("desk.none")}{last ? ` ${t(ENDED[last.reason])}` : ""}</p>
      )}
      {!session && last?.error && <p className="t3-faint hint t3-data">{last.error}</p>}
      <h3 className="t3-label subsection">{t("desk.safety")}</h3>
      <ul className="labs-list t3-muted">
        <li>{t("desk.safeAsk")}</li>
        <li>{t("desk.safeEsc")}</li>
        <li>{t("desk.safeWindows")}</li>
        <li>{t("desk.safePictures")}</li>
      </ul>
      {error && <p className="hint err" role="alert">{error}</p>}
    </>
  );
}
