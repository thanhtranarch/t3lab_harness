import type { HostAddinStatus } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AddinRow, WindowsOnly, addinAction } from "./HostAddinsPanel";

describe("Autodesk add-in panels on macOS and Linux", () => {
  it("say Windows only and offer no install button", () => {
    const html = renderToStaticMarkup(<WindowsOnly />);
    expect(html).toContain("Windows only");
    expect(html).toContain("APS / ACC");
    expect(html).not.toContain("<button");
  });
});

const host = (over: Partial<HostAddinStatus>): HostAddinStatus => ({
  id: "revit", app: "Revit", pinned: { tag: "v1.1.1", version: "1.1.1", url: "", sha256: "a".repeat(64), repo: "thanhtranarch/t3lab_mcp-revit" },
  installed: null, running: [], updateAvailable: false, allowed: true, canInstall: true, ...over,
}) as HostAddinStatus;

describe("Revit and AutoCAD rows", () => {
  it("name the main action with the version: install, update, or a quiet reinstall", () => {
    expect(addinAction(host({}))).toMatchObject({ label: "addin.installV", vars: { version: "1.1.1" }, primary: true });
    expect(addinAction(host({ installed: { version: "1.0.0", folder: "x" }, updateAvailable: true }))).toMatchObject({ label: "addin.updateTo", primary: true });
    expect(addinAction(host({ installed: { version: "1.1.1", folder: "x" } }))).toMatchObject({ label: "addin.reinstall", primary: false });
  });

  it("keep one row per host during an install: progress and warnings stay inside their own row", () => {
    const revit = host({ job: { action: "install", stage: "download", message: "Downloading T3LabRevitMCP.zip v1.1.1…", startedAt: "" } });
    const cad = host({ id: "autocad", app: "AutoCAD", installed: { version: "1.5.0", folder: "y" }, versionNote: "The running AutoCAD add-in uses an older wire protocol." });
    const html = renderToStaticMarkup(
      <ul>
        <AddinRow h={revit} busy={{ id: "revit", action: "install" }} result={undefined} confirmRemove={false} onRun={() => {}} onConfirmRemove={() => {}} />
        <AddinRow h={cad} busy={{ id: "revit", action: "install" }} result={undefined} confirmRemove={false} onRun={() => {}} onConfirmRemove={() => {}} />
      </ul>,
    );
    expect(html.match(/class="addin-row"/g)).toHaveLength(2);
    expect(html).not.toContain("<tr");
    const [revitRow, cadRow] = html.split('data-host="autocad"');
    expect(revitRow).toContain("Downloading T3LabRevitMCP.zip v1.1.1…");
    expect(revitRow).toContain("Installing");
    expect(cadRow).toContain("older wire protocol");
    expect(cadRow).not.toContain("Downloading");
  });
});
