import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CheckResult, UpdateInfo, UpdatesState } from "../core/updates";
import { formatChecked, UpdatesPanelView, type UpdatesPanelViewProps } from "./UpdatesPanel";

const info = (patch: Partial<UpdateInfo> = {}): UpdateInfo => ({
  version: "0.1.0",
  channel: "stable",
  enabled: true,
  disabledReason: null,
  endpoint: "https://dl.example.test/harness/latest.json",
  portable: false,
  settings: { autoUpdate: false, lastCheckedMs: null },
  due: false,
  ...patch,
});

const release: CheckResult = {
  available: true,
  currentVersion: "0.1.0",
  version: "0.2.0",
  date: "2026-12-01 10:00:00.0 +00:00:00",
  notes: "- Batch runs",
  pageUrl: "https://dl.example.test/harness/index.html",
  portableUrl: "https://dl.example.test/harness/0.2.0/p.zip",
  portableSha256: "ab".repeat(32),
  installerUrl: "https://dl.example.test/harness/0.2.0/s.exe",
  checkedMs: 1,
};

const noop = () => {};
function render(state: UpdatesState, patch: Partial<UpdatesPanelViewProps> = {}) {
  const props: UpdatesPanelViewProps = { state, appVersion: "0.1.0", blockingRuns: [], onCheck: noop, onAuto: noop, onChannel: noop, onOfflineCheck: noop, onOfflineInstall: noop, onDownloadAndInstall: noop, onRestart: noop, onStopRuns: noop, onWait: noop, onOpen: noop, ...patch };
  return renderToStaticMarkup(<UpdatesPanelView {...props} />);
}

describe("Settings → Updates", () => {
  it("disabled: no update address in this build", () => {
    const html = render({ phase: "idle", info: info({ enabled: false, endpoint: null, disabledReason: "This build has no update address (T3LAB_UPDATE_URL was not set when it was built)." }) });
    expect(html).toContain("Updates are off: This build has no update address");
    expect(html).toContain("None in this build");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check for updates<\/button>/);
    expect(html).toMatch(/role="switch" aria-checked="false"[^>]*disabled=""/);
  });

  it("idle: version, channel, never checked, switch off", () => {
    const html = render({ phase: "idle", info: info() });
    expect(html).toContain("0.1.0");
    expect(html).toContain("stable");
    expect(html).toContain("Never");
    expect(html).toContain("Not checked yet");
    expect(html).toMatch(/role="switch" aria-checked="false"/);
    expect(html).not.toContain("Download and install");
  });

  it("up to date", () => {
    const html = render({ phase: "uptodate", info: info({ settings: { autoUpdate: true, lastCheckedMs: Date.now() - 5 * 60_000, lastResult: "up_to_date" } }), result: { available: false, currentVersion: "0.1.0", checkedMs: Date.now() } });
    expect(html).toContain("Up to date");
    expect(html).toContain("You have the latest version.");
    expect(html).toContain("5 min ago");
    expect(html).toMatch(/role="switch" aria-checked="true"/);
  });

  it("update available: notes and Download and install", () => {
    const html = render({ phase: "available", info: info(), result: release });
    expect(html).toContain("Version 0.2.0 is available");
    expect(html).toContain("T3Lab Harness 0.2.0");
    expect(html).toContain("- Batch runs");
    expect(html).toContain("2026-12-01");
    expect(html).toContain("Download and install");
  });

  it("downloading: progress", () => {
    const html = render({ phase: "downloading", info: info(), result: release, progress: { downloaded: 48_200_000, total: 96_400_000 } });
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain("Downloading 46.0 MB of 91.9 MB · 50%");
    expect(html).not.toContain("Download and install");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check for updates<\/button>/);
  });

  it("a run in progress blocks the install: wait or stop", () => {
    const html = render({ phase: "ready", info: info(), result: release }, { blockingRuns: [{ runId: "r1", conversationId: "c1", agentId: "native", startedAt: "" }] });
    expect(html).toContain("An agent run is in progress");
    expect(html).toContain("Stop the run");
    expect(html).toContain("Wait");
    expect(html).not.toMatch(/>Restart to update<\/button>/);
    expect(render({ phase: "ready", info: info(), result: release })).toMatch(/>Restart to update<\/button>/);
  });

  it("ready: Restart to update with the version and its notes", () => {
    const html = render({ phase: "ready", info: info({ settings: { autoUpdate: true } }), result: release, progress: { downloaded: 96_400_000, total: 96_400_000 } });
    expect(html).toContain("Version 0.2.0 is ready to install");
    expect(html).toContain("T3Lab Harness 0.2.0");
    expect(html).toContain("- Batch runs");
    expect(html).toMatch(/<button[^>]*class="t3-btn t3-btn--primary"[^>]*>Restart to update<\/button>/);
    expect(html).toContain("Downloaded and verified.");
    expect(html).not.toContain("Download and install");
    // The package is kept until the restart: no check replaces it.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check for updates<\/button>/);
  });

  it("Update automatically: on downloads in the background, off offers Download and install", () => {
    const on = render({ phase: "available", info: info({ settings: { autoUpdate: true } }), result: release });
    expect(on).toMatch(/role="switch" aria-checked="true" aria-label="Update automatically"/);
    expect(on).toContain("Downloading in the background");
    expect(on).not.toContain("Download and install");
    expect(on).toContain("never during an agent run");
    const off = render({ phase: "available", info: info(), result: release });
    expect(off).toMatch(/role="switch" aria-checked="false" aria-label="Update automatically"/);
    expect(off).toContain("Download and install");
    // A failed download can be tried again by hand.
    expect(render({ phase: "error", info: info({ settings: { autoUpdate: true } }), result: release, error: "signature" })).toContain("Download and install");
  });

  it("Vietnamese: Khởi động lại để cập nhật", async () => {
    const { setLanguagePref } = await import("../i18n");
    await setLanguagePref("vi", { remember: false });
    try {
      expect(render({ phase: "ready", info: info(), result: release })).toContain("Khởi động lại để cập nhật");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });

  it("error", () => {
    const html = render({ phase: "error", info: info(), error: "Could not fetch a valid release JSON from the remote" });
    expect(html).toContain("The check failed");
    expect(html).toContain('role="alert">Could not fetch a valid release JSON');
  });

  it("portable: a link to download, no install", () => {
    const html = render({ phase: "available", info: info({ portable: true }), result: release });
    expect(html).toContain("portable</span>");
    expect(html).toContain("does not update itself");
    expect(html).toContain("Download the portable zip");
    expect(html).toContain("Open the download page");
    expect(html).toContain("ab".repeat(32));
    expect(html).not.toContain("Download and install");
  });

  it("has a Stable / Beta switch and says switching back never downgrades", () => {
    const html = render({ phase: "idle", info: info() });
    expect(html).toMatch(/aria-label="Update channel"/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Stable</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Beta</);
    expect(html).toContain("never installs an older version");
    const beta = render({ phase: "idle", info: info({ channel: "beta" }) });
    expect(beta).toMatch(/aria-pressed="true"[^>]*>Beta</);
    const waiting = render({ phase: "idle", info: info({ version: "0.3.0-beta.1", waitingForStable: true }) }, { appVersion: "0.3.0-beta.1" });
    expect(waiting).toContain("a stable version newer than 0.3.0-beta.1 is released");
  });

  it("installs from a verified offline pack, never an older one", () => {
    const pack = { version: "0.2.0", channel: "stable", files: 12, bytes: 5_000_000, newer: true, knowledgeFiles: 4, addins: ["addins/T3Lab-AutoCAD-Plugin-0.2.0.zip"], dir: "D:\\pack" };
    expect(render({ phase: "idle", info: info() })).toContain("Install from offline pack");
    const ready = render({ phase: "idle", info: info(), offline: { phase: "ready", path: "D:\\pack", pack } });
    expect(ready).toContain("Verified: T3Lab Harness 0.2.0 (stable)");
    expect(ready).toMatch(/<button[^>]*>Install from offline pack<\/button>/);
    expect(ready).toContain("T3Lab-AutoCAD-Plugin-0.2.0.zip");
    const same = render({ phase: "idle", info: info({ version: "0.2.0" }), offline: { phase: "ready", path: "p", pack: { ...pack, newer: false } } });
    expect(same).toContain("not newer than this app");
    expect(same).toContain("Copy the OCR and embedding files");
    const bad = render({ phase: "idle", info: info(), offline: { phase: "error", path: "p", error: "SHA256SUMS.txt: The signature does not match the T3Lab updater key." } });
    expect(bad).toContain('role="alert">SHA256SUMS.txt: The signature does not match');
  });

  it("formats the last check", () => {
    expect(formatChecked(null)).toBe("Never");
    expect(formatChecked(1000, 1000 + 20_000)).toMatch(/^Just now/);
  });

  it("IT policy: updates off shows the managed note and keeps the controls off", () => {
    const html = render({ phase: "idle", info: info({ enabled: false, endpoint: null, disabledReason: "Turned off by your organization's policy.", managed: true }) }, { policy: { policy: { updates: "off", contact: "IT, ext. 12" }, source: "machine", managed: true } });
    expect(html).toContain("Managed by your organization");
    expect(html).toContain("In-app updates are turned off");
    expect(html).toContain("Questions: IT, ext. 12");
    expect(html).not.toContain("Updates are off:");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check for updates<\/button>/);
    expect(html).toMatch(/role="switch" aria-checked="false" aria-label="Update automatically" disabled=""/);
    expect(html).toContain("Your organization manages updates.");
  });

  it("IT policy: one channel only locks the channel switch", () => {
    const html = render({ phase: "idle", info: info({ managed: true, channelLocked: true }) }, { policy: { policy: { updates: "stable" }, source: "machine", managed: true } });
    expect(html).toContain("Only the Stable channel is allowed.");
    expect(html).toMatch(/aria-pressed="true" disabled=""/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Check for updates<\/button>/);
  });
});
