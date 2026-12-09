import type { ActiveRun } from "@t3lab/protocol";
import { useEffect, useState } from "react";
import { restartReady, updates, type UpdatesController, type UpdatesState } from "../core/updates";
import { t } from "../i18n";
import { RailIcon } from "./RailIcons";

/**
 * The click on Restart to update: installs and relaunches when no agent run is in progress.
 * Otherwise nothing is installed (a run is never cut off) and `onBlocked` opens Settings → Updates,
 * where the controller's `blockingRuns` ask the user to wait for them or stop them.
 */
export async function restartFromRail(controller: UpdatesController, activeRuns: () => Promise<ActiveRun[]>, onBlocked: () => void): Promise<void> {
  if ((await controller.restart(activeRuns)) === "blocked") onBlocked();
}

/** The rail button itself, without effects: only when a verified package is ready (never in the portable build).
 * It reads the language with `t`: the rail re-renders with App on a change of language. */
export function UpdateRailButtonView({ state, asking, onRestart }: { state: UpdatesState; asking: boolean; onRestart: () => void }) {
  if (!restartReady(state)) return null;
  const label = t("updates.restartTitle", { v: state.result?.version ?? "" });
  return (
    <button type="button" className="rail-btn rail-update" title={label} disabled={asking} onClick={onRestart}>
      <RailIcon name="update" />
      <span className="rail-update-dot" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </button>
  );
}

/** Restart to update in the rail (roadmap V02), following the window's update controller. */
export function UpdateRailButton({ activeRuns, onBlocked, controller = updates() }: { activeRuns: () => Promise<ActiveRun[]>; onBlocked: () => void; controller?: UpdatesController }) {
  const [state, setState] = useState<UpdatesState>(controller.state);
  const [asking, setAsking] = useState(false);
  useEffect(() => controller.subscribe(setState), [controller]);
  return (
    <UpdateRailButtonView
      state={state}
      asking={asking}
      onRestart={() => {
        setAsking(true);
        void restartFromRail(controller, activeRuns, onBlocked).finally(() => setAsking(false));
      }}
    />
  );
}
