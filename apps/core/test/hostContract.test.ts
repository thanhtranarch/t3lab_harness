/**
 * Contract between T3Lab Harness and a known release of each add-in: the fallback in
 * addins.lock.json. Install takes the newest GitHub release; these snapshots are a recent known
 * release, not what users get. The tools the Harness relies on exist in that release's
 * tools_snapshot.json (copied under fixtures/addins, file named after its tag), and every tool gets
 * the read / write class the Harness expects. When the fallback moves to a newer release
 * (scripts/addins-bump.mjs), this test shows what changed.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOST_ADDIN_IDS, HOST_ADDIN_LOCK, HOST_ADDINS, compareVersions, hostAddinProtocolSupported, hostAddinSupported, hostAddinUrl } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { classifyHostTool, HostToolServer, type HostConnection } from "../src/hosts/tools.js";
import { supportsPreview } from "../src/hosts/preview.js";
import type { WireTool } from "../src/hosts/client.js";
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
    it(`${id}: the fallback is an exact tag with a SHA-256, and its version is supported`, () => {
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
      // No upper version bound: the wire protocol decides compatibility.
      expect(Object.keys(l)).not.toContain("maxVersionExclusive");
      expect(existsSync(fileURLToPath(new URL(`./fixtures/addins/${l.snapshotFixture}`, import.meta.url)))).toBe(true);
      expect(l.snapshotFixture).toContain(l.tag);
    });
  }

  it("compares versions numerically", () => {
    expect(compareVersions("1.10.0", "1.9.2")).toBe(1);
    expect(compareVersions("2.0", "2.0.0")).toBe(0);
    expect(hostAddinSupported(HOST_ADDIN_LOCK.revit, "mock")).toBe(false);
    expect(hostAddinSupported(HOST_ADDIN_LOCK.revit, "0.9.0")).toBe(false);
    // A newer major version is judged by its wire protocol, not its number.
    expect(hostAddinSupported(HOST_ADDIN_LOCK.revit, "2.0.0")).toBe(true);
    expect(hostAddinProtocolSupported(HOST_ADDIN_LOCK.revit, 1)).toBe(true);
    expect(hostAddinProtocolSupported(HOST_ADDIN_LOCK.revit, 2)).toBe(false);
  });

  it("says in its _comment that it is only the fallback and the snapshots are a known release", () => {
    const comment = (JSON.parse(readFileSync(fileURLToPath(new URL("../../../packages/protocol/src/addins.lock.json", import.meta.url)), "utf8")) as { _comment: string })._comment;
    expect(comment).toMatch(/newest GitHub release/);
    expect(comment).toMatch(/only the fallback/);
    expect(comment).toMatch(/not what users get/);
  });
});

describe("tool mapping against the known release's tools_snapshot.json", () => {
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

  it("the evals' sample model answers tools of the known Revit release, with the same read class", () => {
    const pinned = new Map(pinnedSnapshot("revit").map((t) => [t.name, t]));
    for (const t of SAMPLE_TOOLS) {
      expect(pinned.has(t.name), t.name).toBe(true);
      expect(classifyHostTool([], pinned.get(t.name)!)).toBe("read");
    }
  });
});

/**
 * T3Lab Revit MCP 1.2.0 (unreleased): review before apply (its PROTOCOL.md section 11). The snapshot is
 * fixtures/addins/revit-v1.2.0.tools_snapshot.json, copied from the add-in repository's
 * bridge/tools_snapshot.json (its `_source` names the commit). It is not the fallback in
 * addins.lock.json, and the Harness uses the dry run only when the running add-in lists "dry_run".
 */
describe("the Revit 1.2.0 snapshot (review before apply, not the fallback)", () => {
  const file = fileURLToPath(new URL("./fixtures/addins/revit-v1.2.0.tools_snapshot.json", import.meta.url));
  const snap = JSON.parse(readFileSync(file, "utf8")) as { _source: string; tools: WireTool[] };

  it("is a copy of the add-in's own snapshot, and the lock's fallback is not it", () => {
    expect(snap._source).toMatch(/thanhtranarch\/t3lab_mcp-revit bridge\/tools_snapshot\.json at commit [0-9a-f]{40}/);
    expect(HOST_ADDIN_LOCK.revit.snapshotFixture).not.toBe("revit-v1.2.0.tools_snapshot.json");
  });

  it("the tools with preview_token are the ones PROTOCOL.md section 11 lists; the Harness stages exactly those", () => {
    const previewable = snap.tools.filter(supportsPreview).map((t) => t.name).sort();
    expect(previewable).toEqual([
      "create_annotation", "create_floor", "create_grids", "create_levels", "create_rooms", "create_walls", "delete_elements", "edit_text_notes", "join_geometry",
      "place_family_instance", "place_line_based", "rehost_to_level", "rename_elements", "set_element_workset", "set_parameter", "split_element", "tag_all_in_view", "transform_elements",
    ]);
    // Older dry runs that are not this capability (no token apply) stay direct writes.
    for (const n of ["purge_unused", "schedule_roundtrip", "send_code_to_revit"]) expect(previewable).not.toContain(n);
    for (const t of snap.tools.filter(supportsPreview)) expect(t.annotations?.readOnlyHint, t.name).not.toBe(true);

    const connection = { id: "revit", spec: HOST_ADDINS.revit, scan: async () => [], listTools: async () => [], callTool: async () => ({}) } as unknown as HostConnection;
    const server = new HostToolServer(connection);
    server.setTools(snap.tools);
    // No running add-in with "dry_run": nothing is staged.
    expect(server.listTools().filter((t) => t.staged)).toEqual([]);
    (server as unknown as { instances: unknown[] }).instances = [{ port: 48910, version: "1.2.0", protocol: 1, supported: true, capabilities: ["dry_run"] }];
    const staged = server.listTools().filter((t) => t.staged);
    expect(staged.map((t) => t.name).sort()).toEqual(previewable);
    for (const t of staged) {
      const props = Object.keys((t.inputSchema as { properties: object }).properties);
      expect(props, t.name).not.toContain("dry_run");
      expect(props, t.name).not.toContain("preview_token");
    }
  });

  it("still has every tool the Harness uses, with the same read class (set_selection and set_active_view are read in 1.2.0)", () => {
    const names = new Set(snap.tools.map((t) => t.name));
    expect(USED.revit!.filter((n) => !names.has(n))).toEqual([]);
    const read = snap.tools.filter((t) => classifyHostTool(HOST_ADDINS.revit.executeTools, t) === "read").map((t) => t.name).sort();
    expect(read).toEqual([...READ.revit!, "set_active_view", "set_selection"].sort());
  });
});
