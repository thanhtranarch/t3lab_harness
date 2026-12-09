import type { ActiveRun } from "@t3lab/protocol";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mockBridge, UpdatesController, type UpdatesState } from "../core/updates";
import { restartFromRail, UpdateRailButtonView } from "./UpdateRailButton";

const RUN: ActiveRun = { runId: "r1", conversationId: "c1", agentId: "native", startedAt: "" };
const result = { available: true, currentVersion: "0.1.0", version: "0.2.0", checkedMs: 1 };
const info = (portable = false) => ({ version: "0.1.0", channel: "stable" as const, enabled: true, portable, settings: { autoUpdate: true }, due: false });

describe("Restart to update in the rail", () => {
  const html = (state: UpdatesState) => renderToStaticMarkup(<UpdateRailButtonView state={state} asking={false} onRestart={() => {}} />);

  it("shows only when a verified package is ready", () => {
    for (const phase of ["loading", "idle", "checking", "uptodate", "available", "downloading", "installing", "error"] as const) {
      expect(html({ phase, info: info(), result })).toBe("");
    }
    const ready = html({ phase: "ready", info: info(), result });
    expect(ready).toMatch(/^<button type="button" class="rail-btn rail-update" title="Restart to update to version 0.2.0"/);
    expect(ready).toContain('<span class="sr-only">Restart to update to version 0.2.0</span>');
    // The portable build never installs: no button.
    expect(html({ phase: "ready", info: info(true), result })).toBe("");
  });

  it("a click calls the restart", () => {
    let clicked = 0;
    const tree = UpdateRailButtonView({ state: { phase: "ready", info: info(), result }, asking: false, onRestart: () => clicked++ });
    (tree as ReactElement<{ onClick: () => void }>).props.onClick();
    expect(clicked).toBe(1);
  });

  it("with no run in progress, the click installs and relaunches", async () => {
    const b = mockBridge("ready", { stepMs: 1 });
    const c = new UpdatesController(b);
    await c.start();
    let opened = 0;
    await restartFromRail(c, async () => [], () => opened++);
    expect(b.calls).toContain("install");
    expect(opened).toBe(0);
    expect(c.state.phase).toBe("installing");
    c.stop();
  });

  it("with runs in progress, the click installs nothing and opens Settings → Updates to wait or stop them", async () => {
    const b = mockBridge("ready", { stepMs: 1 });
    const c = new UpdatesController(b);
    await c.start();
    let opened = 0;
    await restartFromRail(c, async () => [RUN], () => opened++);
    expect(opened).toBe(1);
    expect(b.calls).not.toContain("install");
    expect(c.state.phase).toBe("ready");
    expect(c.state.blockingRuns).toEqual([RUN]);
    c.stop();
  });
});
