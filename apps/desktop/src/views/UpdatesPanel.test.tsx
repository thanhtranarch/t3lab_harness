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
  settings: { checkDaily: false, lastCheckedMs: null },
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
  const props: UpdatesPanelViewProps = { state, appVersion: "0.1.0", blockingRuns: [], oldAddins: [], onCheck: noop, onDaily: noop, onDownloadAndInstall: noop, onInstall: noop, onStopRuns: noop, onWait: noop, onOpen: noop, ...patch };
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
    const html = render({ phase: "uptodate", info: info({ settings: { checkDaily: true, lastCheckedMs: Date.now() - 5 * 60_000, lastResult: "up_to_date" } }), result: { available: false, currentVersion: "0.1.0", checkedMs: Date.now() } });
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
    const html = render({ phase: "downloaded", info: info(), result: release }, { blockingRuns: [{ runId: "r1", conversationId: "c1", agentId: "native", startedAt: "" }] });
    expect(html).toContain("An agent run is in progress");
    expect(html).toContain("Stop the run");
    expect(html).toContain("Wait");
    expect(html).not.toContain("Install and restart");
    expect(render({ phase: "downloaded", info: info(), result: release })).toContain("Install and restart");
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

  it("warns when the Revit add-in is older than the app", () => {
    const html = render({ phase: "idle", info: info({ version: "0.2.0" }) }, { appVersion: "0.2.0", oldAddins: [{ app: "Revit", version: "2025", addinVersion: "0.1.0" }] });
    expect(html).toContain("Revit add-in is older than the app (Revit 2025: 0.1.0; app 0.2.0). Restart Revit after updating.");
    expect(render({ phase: "idle", info: info() })).not.toContain("older than the app");
  });

  it("formats the last check", () => {
    expect(formatChecked(null)).toBe("Never");
    expect(formatChecked(1000, 1000 + 20_000)).toMatch(/^Just now/);
  });
});
