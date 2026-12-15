import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_ADDINS, HOST_DESCRIPTORS, HOST_IDS, WIRE_HOSTS, hostBridgeEnv, parseHostDescriptor } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { loadHostDescriptor } from "../src/hosts/descriptor.js";

const appData = () => mkdtempSync(join(tmpdir(), "t3-hostdesc-"));
const install = (root: string, dataDir: string, body: unknown) => {
  mkdirSync(join(root, dataDir), { recursive: true });
  writeFileSync(join(root, dataDir, "t3lab-host.json"), typeof body === "string" ? body : JSON.stringify(body));
};

describe("host descriptors (t3lab-host.json)", () => {
  it("parses the built-in copy of every host", () => {
    for (const id of HOST_IDS) expect(HOST_DESCRIPTORS[id].id).toBe(id);
    expect(HOST_DESCRIPTORS.archicad.transport).toBe("mcp");
    expect(HOST_DESCRIPTORS.archicad.wire).toBeNull();
    expect(WIRE_HOSTS.tekla).toMatchObject({ healthApp: "T3LabTekla", portMin: 48930, portMax: 48938, documentKey: "model", hostVersionKey: "tekla", dataDir: "T3LabTekla" });
    expect(WIRE_HOSTS.sketchup).toMatchObject({ healthApp: "T3LabSketchUp", portMin: 48920, portMax: 48928, dataDir: "T3LabSketchUp" });
  });

  it("builds the installable add-ins' specs from the descriptors", () => {
    expect(HOST_ADDINS.revit).toMatchObject({ app: "Revit", healthApp: "T3LabRevit", portMin: 48910, portMax: 48918, documentArg: "revit_document", dataDir: "T3LabRevit", catalogId: "t3lab-revit-mcp", executeTools: ["send_code_to_revit"] });
    expect(HOST_ADDINS.autocad).toMatchObject({ app: "AutoCAD", healthApp: "T3LabCAD", portMin: 48900, portMax: 48908, documentArg: "autocad_document", dataDir: "T3LabCAD", catalogId: "t3lab-autocad", executeTools: ["run_command"] });
  });

  it("refuses a descriptor that names another host, overlaps pyRevit or lists every problem at once", () => {
    const tekla = structuredClone(HOST_DESCRIPTORS.tekla) as unknown as Record<string, unknown>;
    expect(() => parseHostDescriptor(tekla, "revit")).toThrow(/id is tekla, expected revit/);
    const py = structuredClone(tekla) as { wire: { portMin: number; portMax: number } };
    py.wire.portMin = 48880;
    py.wire.portMax = 48890;
    expect(() => parseHostDescriptor(py, "tekla")).toThrow(/pyRevit/);
    const err = (() => {
      try {
        parseHostDescriptor({ schema: 2, id: "tekla", dataDir: "..\\x" }, "tekla");
      } catch (e) {
        return (e as Error).message;
      }
      return "";
    })();
    expect(err).toMatch(/schema must be 1/);
    expect(err).toMatch(/dataDir/);
  });

  it("gives the bridge its lane and agent through the host's own variables", () => {
    expect(hostBridgeEnv(HOST_DESCRIPTORS.archicad, { lane: "auto", agent: "Claude" })).toEqual({ T3LABARCHICAD_LANE: "auto", T3LABARCHICAD_AGENT: "Claude" });
    expect(hostBridgeEnv(HOST_DESCRIPTORS.revit, { lane: "person", agent: "x".repeat(100) }).T3LABREVIT_AGENT).toHaveLength(64);
    expect(hostBridgeEnv(HOST_DESCRIPTORS.tekla, { lane: "person" })).toEqual({ T3LABTEKLA_LANE: "person" });
  });

  it("uses an installed descriptor, and falls back to the built-in one when it is missing or bad", () => {
    // No AppData folder ("": undefined would take the default, this PC's real %APPDATA%).
    expect(loadHostDescriptor("revit", "")).toEqual({ descriptor: HOST_DESCRIPTORS.revit, source: "builtin" });
    const root = appData();
    expect(loadHostDescriptor("revit", root).source).toBe("builtin");

    const moved = structuredClone(HOST_DESCRIPTORS.revit);
    moved.version = "1.2.0";
    moved.wire = { ...moved.wire!, protocol: 1 };
    install(root, "T3LabRevit", "﻿" + JSON.stringify(moved));
    const got = loadHostDescriptor("revit", root);
    expect(got.source).toBe("installed");
    expect(got.descriptor.version).toBe("1.2.0");
    expect(got.descriptor.wire?.protocol).toBe(1);

    install(root, "T3LabCAD", { ...HOST_DESCRIPTORS.revit });
    const wrong = loadHostDescriptor("autocad", root);
    expect(wrong.source).toBe("builtin");
    expect(wrong.descriptor).toBe(HOST_DESCRIPTORS.autocad);
    expect(wrong.warning).toMatch(/id is revit, expected autocad/);

    install(root, "T3LabTekla", "{ not json");
    expect(loadHostDescriptor("tekla", root)).toMatchObject({ source: "builtin", warning: expect.stringContaining("was not used") });
  });
});
