/**
 * Contract between T3Lab Harness and a known release of each add-in: the fallback in
 * addins.lock.json. Install takes the newest GitHub release; these snapshots are a recent known
 * release, not what users get. The tools the Harness relies on exist in that release's
 * tools_snapshot.json (copied under fixtures/addins, file named after its tag), and every tool gets
 * the read / write class the Harness expects. When the fallback moves to a newer release
 * (scripts/addins-bump.mjs), this test shows what changed.
 */
import { createHash } from "node:crypto";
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
 * Review before apply in the Revit add-in (docs/review-before-apply.md in thanhtranarch/t3lab_mcp-revit).
 * fixtures/addins/revit-r01-5057a38.tools_snapshot.json is a byte-for-byte copy of that repository's
 * bridge/tools_snapshot.json on the unreleased branch claude/revit-r01-preview-token, commit 5057a38
 * (fixtures/addins/README.md). No release has it yet, so the lock file does not name it. The Harness
 * does not look at the version: it stages a tool when the running add-in's health lists "dry_run" and
 * the tool's schema lists preview_token; an add-in without them (1.0.0) keeps direct writes that ask.
 */
describe("the Revit review-before-apply snapshot (R01, unreleased)", () => {
  const dir = new URL("./fixtures/addins/", import.meta.url);
  const raw = readFileSync(fileURLToPath(new URL("revit-r01-5057a38.tools_snapshot.json", dir)));
  const snap = JSON.parse(raw.toString("utf8")) as { tools: WireTool[] };
  const connection = { id: "revit", spec: HOST_ADDINS.revit, scan: async () => [], listTools: async () => [], callTool: async () => ({}) } as unknown as HostConnection;
  const running = (server: HostToolServer, capabilities?: string[]) => {
    (server as unknown as { instances: unknown[] }).instances = [{ port: 48910, version: "1.0.0", protocol: 1, supported: true, ...(capabilities ? { capabilities } : {}) }];
  };

  it("is the add-in's own snapshot, unchanged (the SHA-256 the README records), and the lock does not name it", () => {
    const readme = readFileSync(fileURLToPath(new URL("README.md", dir)), "utf8");
    const row = readme.split("\n").find((l) => l.includes("revit-r01-5057a38.tools_snapshot.json"))!;
    expect(row).toMatch(/from unreleased branch claude\/revit-r01-preview-token, commit 5057a38/);
    expect(row).toContain(createHash("sha256").update(raw).digest("hex"));
    expect(HOST_ADDIN_LOCK.revit.snapshotFixture).not.toBe("revit-r01-5057a38.tools_snapshot.json");
  });

  it("the tools with preview_token are the 18 of the contract; the Harness stages exactly those, only while health lists \"dry_run\"", () => {
    const previewable = snap.tools.filter(supportsPreview).map((t) => t.name).sort();
    expect(previewable).toEqual([
      "create_annotation", "create_floor", "create_grids", "create_levels", "create_rooms", "create_walls", "delete_elements", "edit_text_notes", "join_geometry",
      "place_family_instance", "place_line_based", "rehost_to_level", "rename_elements", "set_element_workset", "set_parameter", "split_element", "tag_all_in_view", "transform_elements",
    ]);
    // Each of them lists both arguments of the contract.
    for (const t of snap.tools.filter(supportsPreview)) expect(Object.keys((t.inputSchema as { properties: object }).properties), t.name).toContain("dry_run");
    // Report-only dry runs without a token, and the code tool, stay direct writes that ask.
    for (const n of ["purge_unused", "schedule_roundtrip", "manage_types", "manage_sheets", "send_code_to_revit"]) expect(previewable).not.toContain(n);
    for (const t of snap.tools.filter(supportsPreview)) expect(t.annotations?.readOnlyHint, t.name).not.toBe(true);

    const server = new HostToolServer(connection);
    server.setTools(snap.tools);
    // No running add-in, or one without "dry_run" in health: nothing is staged.
    expect(server.listTools().filter((t) => t.staged)).toEqual([]);
    running(server, []);
    expect(server.listTools().filter((t) => t.staged)).toEqual([]);
    running(server, ["dry_run"]);
    const staged = server.listTools().filter((t) => t.staged);
    expect(staged.map((t) => t.name).sort()).toEqual(previewable);
    for (const t of staged) {
      const props = Object.keys((t.inputSchema as { properties: object }).properties);
      expect(props, t.name).not.toContain("dry_run");
      expect(props, t.name).not.toContain("preview_token");
    }
    // A report-only dry_run stays the add-in's own argument, offered as it is.
    const purge = server.listTools().find((t) => t.name === "purge_unused")!;
    expect(Object.keys((purge.inputSchema as { properties: object }).properties)).toContain("dry_run");
  });

  it("the 1.0.0 snapshot has no preview_token: nothing is staged even if health listed \"dry_run\"", () => {
    const old = pinnedSnapshot("revit");
    expect(old.filter(supportsPreview)).toEqual([]);
    const server = new HostToolServer(connection);
    server.setTools(old);
    running(server, ["dry_run"]);
    expect(server.listTools().filter((t) => t.staged)).toEqual([]);
  });

  it("has the tools of 1.0.0, each with the same read class (set_selection and set_active_view ask, as in 1.0.0)", () => {
    const old = new Map(pinnedSnapshot("revit").map((t) => [t.name, t]));
    expect(snap.tools.map((t) => t.name).sort()).toEqual([...old.keys()].sort());
    const names = new Set(snap.tools.map((t) => t.name));
    expect(USED.revit!.filter((n) => !names.has(n))).toEqual([]);
    const risk = (t: WireTool) => classifyHostTool(HOST_ADDINS.revit.executeTools, t);
    for (const t of snap.tools) expect(risk(t), t.name).toBe(risk(old.get(t.name)!));
    expect(snap.tools.filter((t) => risk(t) === "read").map((t) => t.name).sort()).toEqual(READ.revit);
    for (const n of ["set_selection", "set_active_view"]) expect(risk(snap.tools.find((t) => t.name === n)!), n).toBe("write");
  });
});
