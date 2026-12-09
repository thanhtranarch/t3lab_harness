import type { ActiveRun } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { compareVersions, mockBridge, restartReady, UpdatesController } from "./updates";

const fast = (s: Parameters<typeof mockBridge>[0], opts: Parameters<typeof mockBridge>[1] = {}) => mockBridge(s, { stepMs: 1, ...opts });
const RUN: ActiveRun = { runId: "r1", conversationId: "c1", agentId: "native", startedAt: "" };

describe("UpdatesController", () => {
  it("makes no network call at start: it reads the settings and follows the Shell's state", async () => {
    // The Shell schedules the check itself (30 s after start, then once a day).
    const b = fast("available");
    const c = new UpdatesController(b);
    await c.start();
    await c.start(); // once per window
    c.stop();
    expect(b.calls).toEqual(["info", "status"]);
    expect(c.state.phase).toBe("idle");
    expect(c.state.info?.settings.autoUpdate).toBe(true);
  });

  it("shows a package that was downloaded before the window opened", async () => {
    const c = new UpdatesController(fast("ready"));
    await c.start();
    expect(c.state.phase).toBe("ready");
    expect(c.state.result?.version).toBe("0.2.0");
    expect(restartReady(c.state)).toBe(true);
    c.stop();
  });

  it("follows the Shell's events: checking, downloading with progress, ready", async () => {
    const b = fast("available");
    const c = new UpdatesController(b);
    const phases: string[] = [];
    c.subscribe((s) => phases.push(s.phase));
    await c.start();
    await c.check();
    await b.settle();
    expect(c.state.phase).toBe("ready");
    expect(c.state.progress).toEqual({ downloaded: 96_400_000, total: 96_400_000 });
    expect(phases).toEqual(expect.arrayContaining(["checking", "available", "downloading", "ready"]));
    // Downloaded by itself, never installed by itself.
    expect(b.calls).toContain("download");
    expect(b.calls).not.toContain("install");
    c.stop();
  });

  it("does nothing when the build has no update address", async () => {
    const b = fast("disabled");
    const c = new UpdatesController(b);
    await c.load();
    await c.check();
    expect(b.calls).not.toContain("check");
    expect(c.state.info?.enabled).toBe(false);
    expect(c.state.info?.disabledReason).toMatch(/T3LAB_UPDATE_URL/);
  });

  it("with Update automatically off: up to date, or available → Download and install", async () => {
    const up = new UpdatesController(fast("uptodate", { autoUpdate: false }));
    await up.start();
    await up.check();
    expect(up.state.phase).toBe("uptodate");
    expect(up.state.info?.settings.lastResult).toBe("up_to_date");

    const b = fast("available", { autoUpdate: false });
    const c = new UpdatesController(b);
    await c.start();
    await c.check();
    expect(c.state.phase).toBe("available");
    expect(b.calls).not.toContain("download");
    await c.install();
    expect(b.calls).not.toContain("install"); // not before the download
    expect(await c.download()).toBe(true);
    expect(c.state.phase).toBe("ready");
    expect(await c.restart(async () => [])).toBe("installing");
    expect(b.calls.filter((x) => x === "download" || x === "install")).toEqual(["download", "install"]);
    expect(c.state.phase).toBe("installing");
  });

  it("Restart to update never cuts a run off: it waits until the user stops the runs", async () => {
    const b = fast("ready");
    const c = new UpdatesController(b);
    await c.start();
    let runs: ActiveRun[] = [RUN];
    expect(await c.restart(async () => runs)).toBe("blocked");
    expect(c.state.blockingRuns).toEqual([RUN]);
    expect(b.calls).not.toContain("install");
    expect(c.state.phase).toBe("ready");
    // Wait: the question goes away, the package stays ready.
    c.setBlockingRuns([]);
    expect(restartReady(c.state)).toBe(true);
    // The runs ended (or were stopped): the next click installs.
    runs = [];
    expect(await c.restart(async () => runs)).toBe("installing");
    expect(b.calls).toContain("install");
    expect(c.state.blockingRuns).toEqual([]);
    c.stop();
  });

  it("shows an error from the check", async () => {
    const c = new UpdatesController(fast("error"));
    await c.start();
    await c.check();
    expect(c.state.phase).toBe("error");
    expect(c.state.error).toMatch(/404/);
    expect(c.state.info?.settings.lastResult).toBe("error");
  });

  it("never downloads or installs in the portable build", async () => {
    const b = fast("portable");
    const c = new UpdatesController(b);
    await c.start();
    await c.check();
    await b.settle();
    expect(c.state.phase).toBe("available");
    expect(await c.download()).toBe(false);
    expect(await c.restart(async () => [])).toBe("not-ready");
    expect(b.calls).not.toContain("download");
    expect(b.calls).not.toContain("install");
  });

  it("saves Update automatically", async () => {
    const b = fast("uptodate");
    const c = new UpdatesController(b);
    await c.load();
    await c.setAuto(false);
    expect(c.state.info?.settings.autoUpdate).toBe(false);
    expect(b.calls).toEqual(["info", "setAuto:false"]);
  });
});

describe("versions", () => {
  it("compares versions", () => {
    expect(compareVersions("0.1.0", "0.2.0")).toBe(-1);
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(compareVersions("v1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0-beta.1", "1.0.0")).toBe(-1);
    expect(compareVersions("x", "1.0.0")).toBeUndefined();
  });
});

describe("channels and the offline pack", () => {
  it("switches the channel without a network call and drops the other channel's result", async () => {
    const b = fast("available", { autoUpdate: false });
    const c = new UpdatesController(b);
    await c.load();
    await c.check();
    expect(c.state.phase).toBe("available");
    await c.setChannel("beta");
    expect(b.calls.filter((x) => x === "check").length).toBe(1);
    expect(c.state.info?.channel).toBe("beta");
    expect(c.state.phase).toBe("idle");
    expect(c.state.result).toBeUndefined();
  });

  it("says a beta install waits for the next stable version", async () => {
    const b = mockBridge("uptodate", { stepMs: 1, version: "0.3.0-beta.1" });
    expect((await b.info()).waitingForStable).toBe(true);
    expect((await b.setChannel("beta")).waitingForStable).toBe(false);
  });

  it("checks a pack before it can be installed", async () => {
    const b = fast("uptodate");
    const c = new UpdatesController(b);
    await c.load();
    await c.installOffline();
    expect(b.calls.some((x) => x.startsWith("offlineInstall"))).toBe(false);
    await c.inspectOffline("C:\\nothing");
    expect(c.state.offline).toMatchObject({ phase: "error", error: expect.stringMatching(/offline pack/) });
    await c.inspectOffline("D:\\T3Lab-offline");
    expect(c.state.offline).toMatchObject({ phase: "ready", pack: { version: "0.2.0", newer: true } });
    await c.installOffline();
    expect(b.calls.at(-2)).toBe("offlineInstall:D:\\T3Lab-offline");
    expect(c.state.offline?.phase).toBe("done");
  });
});
