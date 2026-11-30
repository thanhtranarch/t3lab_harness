/**
 * Contract between T3Lab Harness and the pinned add-in releases (addins.lock.json): the tools the
 * Harness relies on exist in the release's tools_snapshot.json (copied under fixtures/addins, file
 * named after its tag), and every tool gets the read / write class the Harness expects. When a
 * newer release is pinned, this test shows what changed.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOST_ADDIN_IDS, HOST_ADDIN_LOCK, HOST_ADDINS, compareVersions, hostAddinSupported, hostAddinUrl } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { classifyHostTool } from "../src/hosts/tools.js";
import { pinnedSnapshot } from "../src/hosts/snapshot.js";
import { SAMPLE_TOOLS } from "../src/improve/sampleRevit.js";

/** Tools that features of the Harness call by name (knowledge export, change set selection, evals, skills). */
const USED: Record<string, string[]> = {
  revit: ["get_revit_context", "list_datums", "query_elements", "list_sheets", "list_views", "list_types", "get_element_info", "get_selection", "set_selection", "get_schedule_data", "set_parameter", "rename_elements", "get_warnings"],
  autocad: ["get_status", "list_layouts", "list_layers", "list_blocks", "query_entities", "get_texts", "update_entities", "rename_object"],
};

/** The tools of each pinned release that run without asking (read). Anything else asks. */
const READ: Record<string, string[]> = {
  revit: ["get_element_info", "get_material_quantities", "get_revit_context", "get_selection", "get_warnings", "list_datums", "list_links", "list_materials", "list_project_parameters", "list_sheets", "list_types", "list_view_filters", "list_views", "list_worksets", "model_overview", "query_elements", "t3lab_narrate"],
  autocad: ["civil_query", "get_status", "get_sysvars", "get_texts", "list_blocks", "list_drawing_files", "list_layers", "list_layouts", "list_named_objects", "measure", "query_entities", "screenshot", "t3lab_narrate"],
};

describe("addins.lock.json", () => {
  for (const id of HOST_ADDIN_IDS) {
    const l = HOST_ADDIN_LOCK[id];
    it(`${id}: pins an exact tag with a SHA-256, and its version is supported`, () => {
      expect(l.repo).toBe(id === "revit" ? "thanhtranarch/t3lab_mcp-revit" : "thanhtranarch/t3lab_mcp-cad");
      expect(l.tag).toMatch(/^v\d+\.\d+\.\d+$/);
      expect(l.tag).toBe(`v${l.version}`);
      expect(l.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(l.size).toBeGreaterThan(0);
      expect(hostAddinUrl(l)).toBe(`https://github.com/${l.repo}/releases/download/${l.tag}/${l.asset}`);
      expect(hostAddinUrl(l)).not.toContain("latest");
      expect(hostAddinSupported(l, l.version)).toBe(true);
      // Wire protocol 0 (before auth) and 1 (auth token).
      expect([l.minProtocol, l.maxProtocol]).toEqual([0, 1]);
      expect(compareVersions(l.maxVersionExclusive, l.version)).toBe(1);
      expect(existsSync(fileURLToPath(new URL(`./fixtures/addins/${l.snapshotFixture}`, import.meta.url)))).toBe(true);
      expect(l.snapshotFixture).toContain(l.tag);
    });
  }

  it("compares versions numerically", () => {
    expect(compareVersions("1.10.0", "1.9.2")).toBe(1);
    expect(compareVersions("2.0", "2.0.0")).toBe(0);
    expect(hostAddinSupported(HOST_ADDIN_LOCK.revit, "mock")).toBe(false);
    expect(hostAddinSupported(HOST_ADDIN_LOCK.revit, "2.0.0")).toBe(false);
  });
});

describe("tool mapping against the pinned tools_snapshot.json", () => {
  for (const id of HOST_ADDIN_IDS) {
    const tools = pinnedSnapshot(id);
    it(`${id}: every tool the Harness uses exists`, () => {
      const names = new Set(tools.map((t) => t.name));
      expect(USED[id]!.filter((n) => !names.has(n))).toEqual([]);
    });

    it(`${id}: read only when the add-in says readOnlyHint; its code tool is execute; the rest asks`, () => {
      const risk = Object.fromEntries(tools.map((t) => [t.name, classifyHostTool(HOST_ADDINS[id].executeTools, t)]));
      expect(Object.keys(risk).filter((n) => risk[n] === "read").sort()).toEqual(READ[id]);
      for (const t of tools) {
        if (t.annotations?.readOnlyHint === true) expect(risk[t.name]).toBe(HOST_ADDINS[id].executeTools.includes(t.name) ? "execute" : "read");
        else expect(risk[t.name]).not.toBe("read");
        if (t.annotations?.destructiveHint && !HOST_ADDINS[id].executeTools.includes(t.name)) expect(risk[t.name]).toBe("destructive");
      }
      for (const x of HOST_ADDINS[id].executeTools) expect(risk[x]).toBe("execute");
    });
  }

  it("the evals' sample model answers tools of the pinned Revit release, with the same read class", () => {
    const pinned = new Map(pinnedSnapshot("revit").map((t) => [t.name, t]));
    for (const t of SAMPLE_TOOLS) {
      expect(pinned.has(t.name), t.name).toBe(true);
      expect(classifyHostTool([], pinned.get(t.name)!)).toBe("read");
    }
  });
});
