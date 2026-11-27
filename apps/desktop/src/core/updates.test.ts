import { describe, expect, it } from "vitest";
import { compareVersions, mockBridge, olderAddins, UpdatesController, type UpdateInfo } from "./updates";

const fast = (s: Parameters<typeof mockBridge>[0]) => mockBridge(s, { stepMs: 1 });

describe("UpdatesController", () => {
  it("makes no network call at start-up while 'Check once a day' is off", async () => {
    const b = fast("available");
    const c = new UpdatesController(b);
    await c.start(1_000_000);
    c.stop();
    expect(b.calls).toEqual(["info"]);
    expect(c.state.phase).toBe("idle");
  });

  it("checks at start-up only when the switch is on and a day has passed", async () => {
    const b = fast("available");
    const info = await b.info();
    const due: UpdateInfo = { ...info, settings: { ...info.settings, checkDaily: true }, due: true };
    const c = new UpdatesController({ ...b, info: async () => due });
    await c.start(1_000_000);
    c.stop();
    expect(b.calls).toContain("check");
    expect(c.state.phase).toBe("available");

    const b2 = fast("available");
    const notDue: UpdateInfo = { ...info, settings: { ...info.settings, checkDaily: true }, due: false };
    const c2 = new UpdatesController({ ...b2, info: async () => notDue });
    await c2.start(1_000_000);
    c2.stop();
    expect(b2.calls).not.toContain("check");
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

  it("goes up to date, or available → downloading → downloaded → installing", async () => {
    const up = new UpdatesController(fast("uptodate"));
    await up.load();
    await up.check();
    expect(up.state.phase).toBe("uptodate");
    expect(up.state.info?.settings.lastResult).toBe("up_to_date");

    const b = fast("available");
    const c = new UpdatesController(b);
    const phases: string[] = [];
    c.subscribe((s) => phases.push(s.phase));
    await c.load();
    await c.check();
    expect(c.state.result?.version).toBe("0.2.0");
    await c.install();
    expect(b.calls).not.toContain("install"); // not before the download
    expect(await c.download()).toBe(true);
    expect(c.state.progress).toEqual({ downloaded: 96_400_000, total: 96_400_000 });
    await c.install();
    expect(b.calls.filter((x) => x === "download" || x === "install")).toEqual(["download", "install"]);
    expect(phases).toEqual(expect.arrayContaining(["checking", "available", "downloading", "downloaded", "installing"]));
  });

  it("shows an error from the check", async () => {
    const c = new UpdatesController(fast("error"));
    await c.load();
    await c.check();
    expect(c.state.phase).toBe("error");
    expect(c.state.error).toMatch(/404/);
    expect(c.state.info?.settings.lastResult).toBe("error");
  });

  it("never downloads or installs in the portable build", async () => {
    const b = fast("portable");
    const c = new UpdatesController(b);
    await c.load();
    await c.check();
    expect(c.state.phase).toBe("available");
    expect(await c.download()).toBe(false);
    await c.install();
    expect(b.calls).not.toContain("download");
    expect(b.calls).not.toContain("install");
  });

  it("saves the daily switch", async () => {
    const b = fast("uptodate");
    const c = new UpdatesController(b);
    await c.load();
    await c.setDaily(true);
    expect(c.state.info?.settings.checkDaily).toBe(true);
    expect(b.calls).toEqual(["info", "setDaily:true"]);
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

  it("finds Revit add-ins older than the app", () => {
    const hosts = [
      { app: "Revit", version: "2025", addinVersion: "0.1.0" },
      { app: "Revit", version: "2026", addinVersion: "0.2.0" },
      { app: "Revit", version: "2024" },
    ];
    expect(olderAddins("0.2.0", hosts)).toEqual([{ app: "Revit", version: "2025", addinVersion: "0.1.0" }]);
    expect(olderAddins("0.1.0", hosts)).toEqual([]);
  });
});

describe("channels and the offline pack", () => {
  it("switches the channel without a network call and drops the other channel's result", async () => {
    const b = fast("available");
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
