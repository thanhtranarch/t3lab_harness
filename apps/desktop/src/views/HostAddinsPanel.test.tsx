import type { HostAddinStatus } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AddinRow, WindowsOnly, addinAction, latestNote } from "./HostAddinsPanel";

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

  it("offer a newer release only when it can be checked and is supported", () => {
    const t = (k: string, v?: Record<string, string | number>) => `${k}:${v?.version ?? ""}`;
    expect(latestNote({ id: "revit", state: "checked", version: "1.2.0", newer: true, inRange: true, digest: true }, t as never)).toEqual({ text: "addin.newerUntested:1.2.0", canInstall: true });
    expect(latestNote({ id: "revit", state: "checked", version: "1.2.0", newer: true, inRange: true, digest: false }, t as never)?.canInstall).toBe(false);
    expect(latestNote({ id: "revit", state: "checked", version: "2.0.0", newer: true, inRange: false, digest: true }, t as never)?.text).toBe("addin.newerOutOfRange:2.0.0");
    expect(latestNote({ id: "revit", state: "checked", version: "1.1.1", newer: false }, t as never)).toBeUndefined();
    expect(latestNote({ id: "revit", state: "off" }, t as never)).toBeUndefined();
    const html = renderToStaticMarkup(<AddinRow h={host({ installed: { version: "1.1.1", folder: "x" } })} busy={undefined} result={undefined} confirmRemove={false}
      latest={{ id: "revit", state: "checked", version: "1.2.0", newer: true, inRange: true, digest: true }} onRun={() => {}} onConfirmRemove={() => {}} />);
    expect(html).toContain("v1.2.0 available, not tested with this Harness version");
    expect(html).toContain("Install anyway");
    expect(html).toContain("Reinstall");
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
