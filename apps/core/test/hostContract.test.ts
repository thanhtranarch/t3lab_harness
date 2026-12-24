/**
 * Contract between T3Lab Harness and a known release of each add-in: the fallback in
 * addins.lock.json. Install takes the newest GitHub release; these snapshots are a recent known
 * release, not what users get. The tools the Harness relies on exist in that release's
 * tools_snapshot.json (copied under fixtures/addins, named after its tag and asset SHA-256), and every tool gets
 * the read / write class the Harness expects. When the fallback moves to a newer release
 * (scripts/addins-bump.mjs), this test shows what changed.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOST_ADDIN_IDS, HOST_ADDIN_LOCK, HOST_ADDINS, HOST_DRAWING_SERVERS, compareVersions, hostAddinProtocolSupported, hostAddinSupported, hostAddinUrl, webExposedTools } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { classifyHostTool, HostToolServer, type HostConnection } from "../src/hosts/tools.js";
import { mcpPreviewHost, STATUS_TOOLS } from "../src/hosts/mcpPreview.js";
import { supportsPreview } from "../src/hosts/preview.js";
import type { WireTool } from "../src/hosts/client.js";
import { pinnedSnapshot } from "../src/hosts/snapshot.js";
import { McpStdioServer } from "../src/tools/mcp.js";
import type { ToolDef } from "../src/tools/types.js";
import { SAMPLE_TOOLS } from "../src/improve/sampleRevit.js";

/** Tools that features of the Harness call by name (knowledge export, change set selection, evals, skills). */
const USED: Record<string, string[]> = {
  revit: ["get_revit_context", "list_datums", "query_elements", "list_sheets", "list_views", "list_types", "get_element_info", "get_selection", "set_selection", "get_schedule_data", "set_parameter", "rename_elements", "get_warnings"],
  autocad: ["get_status", "list_layouts", "list_layers", "list_blocks", "query_entities", "get_texts", "update_entities", "rename_object"],
};

/** The tools of each pinned release that run without asking (read). Anything else asks. */
const READ: Record<string, string[]> = {
  revit: ["get_element_info", "get_material_quantities", "get_revit_context", "get_selection", "get_warnings", "list_datums", "list_links", "list_materials", "list_project_parameters", "list_sheets", "list_types", "list_view_filters", "list_views", "list_worksets", "model_overview", "query_elements", "read_back", "t3lab_narrate"],
  autocad: ["civil_query", "get_status", "get_sysvars", "get_texts", "list_blocks", "list_drawing_files", "list_layers", "list_layouts", "list_named_objects", "measure", "query_entities", "screenshot", "t3lab_narrate"],
};

describe("addins.lock.json", () => {
  for (const id of HOST_ADDIN_IDS) {
    const l = HOST_ADDIN_LOCK[id];
    it(`${id}: the fallback is an exact tag with a SHA-256, and its version is supported`, () => {
      expect(l.repo).toBe("thanhtranarch/t3lab_mcp");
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
 * Review before apply in each host (roadmap K06; Appendix K, K.5 item 6). The add-ins' contract:
 * hosts/<app>/docs/review-before-apply.md of thanhtranarch/t3lab_mcp. A write tool that lists `preview_token`
 * also lists `dry_run`; the Harness stages exactly the tools that list `preview_token`, and only
 * while the running add-in (Revit, AutoCAD: wire health) or the bridge (SketchUp, Archicad, Tekla:
 * its status tool over MCP) lists the "dry_run" capability. Revit and AutoCAD stage over their own
 * wire (HostToolServer), SketchUp, Archicad and Tekla over MCP (McpStdioServer + mcpPreviewHost).
 *
 * The snapshots are byte-for-byte copies of each app's bridge/tools_snapshot.json in the
 * v1.3.0 release of thanhtranarch/t3lab_mcp (fixtures/addins/README.md). The Revit and AutoCAD ones
 * are the fallback the lock names.
 */
const FIXTURES = new URL("./fixtures/addins/", import.meta.url);

type Host = "revit" | "autocad" | "sketchup" | "archicad" | "tekla";

/** Per host: the snapshot, how the Harness reaches it, and the tools that list preview_token. */
const HOSTS: Record<Host, { file: string; via: "wire" | "mcp"; server: string; previewable: string[] }> = {
  revit: {
    file: "revit-v1.3.0-1cb046d.tools_snapshot.json",
    via: "wire",
    server: "revit",
    previewable: [
      "create_annotation", "create_floor", "create_grids", "create_levels", "create_rooms", "create_walls", "delete_elements", "edit_text_notes", "join_geometry",
      "place_family_instance", "place_line_based", "rehost_to_level", "rename_elements", "send_code_to_revit", "set_element_workset", "set_parameter", "split_element", "tag_all_in_view", "transform_elements",
    ],
  },
  autocad: {
    file: "autocad-v1.3.0-5b8361b.tools_snapshot.json",
    via: "wire",
    server: "autocad",
    previewable: [
      "add_entities", "create_block", "delete_entities", "delete_layer", "edit_geometry", "entity_data", "explode_entities", "purge", "replace_text", "set_group", "set_layer",
      "sync_block_attributes", "transform_entities", "update_entities",
    ],
  },
  sketchup: {
    file: "sketchup-v1.3.0-9eca4d3.tools_snapshot.json",
    via: "mcp",
    server: "t3lab-sketchup",
    previewable: [
      "copy_entities", "create_box", "create_face", "create_group", "create_material", "create_tag", "create_text", "delete_entities", "draw_edges", "edit_entities",
      "manage_materials", "manage_tags", "place_component", "purge_unused", "push_pull", "set_attribute", "set_properties", "transform_entities",
    ],
  },
  archicad: {
    file: "archicad-v1.3.0-4b67694.tools_snapshot.json",
    via: "mcp",
    server: "t3lab-archicad",
    previewable: ["create_columns", "create_slabs", "delete_elements", "move_elements", "set_classifications", "set_element_details", "set_property_values"],
  },
  tekla: {
    file: "tekla-v1.3.0-fa4f769.tools_snapshot.json",
    via: "mcp",
    server: "t3lab-tekla",
    previewable: ["delete_objects", "modify_parts", "set_phase", "set_user_properties"],
  },
};

const fixtureRaw = (file: string) => readFileSync(fileURLToPath(new URL(file, FIXTURES)));
const fixtureTools = (file: string) => (JSON.parse(fixtureRaw(file).toString("utf8")) as { tools: WireTool[] }).tools;
const props = (t: { inputSchema?: unknown }) => Object.keys(((t.inputSchema ?? {}) as { properties?: object }).properties ?? {});

/** A wire tool server (Revit, AutoCAD) with the snapshot's tools and one running add-in with these health capabilities. */
function wireServer(id: "revit" | "autocad", tools: WireTool[], capabilities?: string[]): HostToolServer {
  const connection = { id, spec: HOST_ADDINS[id], scan: async () => [], listTools: async () => [], callTool: async () => ({}) } as unknown as HostConnection;
  const server = new HostToolServer(connection);
  server.setTools(tools);
  if (capabilities) (server as unknown as { instances: unknown[] }).instances = [{ port: HOST_ADDINS[id].portMin, version: "1.0.0", protocol: 1, supported: true, capabilities }];
  return server;
}

/** An MCP server (not started) with the snapshot's tools mapped as tools/list would map them, and this status answer. */
async function mcpServer(id: string, tools: WireTool[], capabilities?: string[]): Promise<McpStdioServer> {
  const server = new McpStdioServer({ id, command: process.execPath }, { pingEveryMs: 0 });
  const s = server as unknown as { fetchTools(c: unknown): Promise<ToolDef[]>; tools: ToolDef[]; hostStatus: unknown };
  s.tools = await s.fetchTools({ listTools: async () => ({ tools }) });
  if (capabilities) s.hostStatus = { capabilities };
  return server;
}

async function listed(host: Host, capabilities?: string[]): Promise<ToolDef[]> {
  const h = HOSTS[host];
  const tools = fixtureTools(h.file);
  if (h.via === "wire") return wireServer(host as "revit" | "autocad", tools, capabilities).listTools().filter((t) => t.name !== "status");
  return (await mcpServer(h.server, tools, capabilities)).listTools();
}

describe("review before apply per host: the v1.3.0 snapshots", () => {
  it("each file is the add-in's own snapshot, unchanged (the SHA-256 in fixtures/addins/README.md)", () => {
    const readme = readFileSync(fileURLToPath(new URL("README.md", FIXTURES)), "utf8");
    for (const h of Object.values(HOSTS)) {
      const row = readme.split("\n").find((l) => l.startsWith(`| \`${h.file}\``));
      expect(row, h.file).toBeDefined();
      expect(row!.trim().endsWith(`\`${createHash("sha256").update(fixtureRaw(h.file)).digest("hex")}\` |`), h.file).toBe(true);
      // <host>-<tag>-<first 7 of the asset's SHA-256>, as scripts/addins-bump.mjs names it.
      expect(row, h.file).toContain(`SHA-256 \`${h.file.match(/-v1\.3\.0-([0-9a-f]{7})\./)![1]}`);
    }
  });

  it("the lock's Revit and AutoCAD fallback is this snapshot", () => {
    expect(HOST_ADDIN_LOCK.revit.snapshotFixture).toBe(HOSTS.revit.file);
    expect(HOST_ADDIN_LOCK.autocad.snapshotFixture).toBe(HOSTS.autocad.file);
    for (const id of HOST_ADDIN_IDS) expect(HOST_ADDIN_LOCK[id].snapshotFixture).toContain(HOST_ADDIN_LOCK[id].sha256.slice(0, 7));
  });

  for (const host of Object.keys(HOSTS) as Host[]) {
    const h = HOSTS[host];
    const tools = fixtureTools(h.file);

    it(`${host}: a tool that lists preview_token also lists dry_run, and is a write`, () => {
      const previewable = tools.filter(supportsPreview);
      expect(previewable.map((t) => t.name).sort()).toEqual(h.previewable);
      for (const t of previewable) {
        expect(props(t), t.name).toContain("dry_run");
        expect(t.annotations?.readOnlyHint, t.name).not.toBe(true);
      }
      // A tool without preview_token may still have a report-only dry_run (Revit: purge_unused …); never the other way round.
      for (const t of tools) if (props(t).includes("preview_token")) expect(props(t), t.name).toContain("dry_run");
    });

    it(`${host}: the Harness stages exactly the tools that list preview_token, only while "dry_run" is advertised`, async () => {
      expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
      // No status answer, or one without "dry_run": nothing is staged.
      expect((await listed(host)).filter((t) => t.staged)).toEqual([]);
      expect((await listed(host, [])).filter((t) => t.staged)).toEqual([]);
      const all = await listed(host, ["dry_run"]);
      const staged = all.filter((t) => t.staged);
      expect(staged.map((t) => t.name).sort()).toEqual(h.previewable);
      // Every staged tool lists preview_token in the snapshot.
      const byName = new Map(tools.map((t) => [t.name, t]));
      for (const t of staged) expect(supportsPreview(byName.get(t.name)!), t.name).toBe(true);
      // The Harness owns dry_run / preview_token on a staged tool: the model is never offered them.
      for (const t of all.filter((x) => h.previewable.includes(x.name))) {
        expect(props(t), t.name).not.toContain("dry_run");
        expect(props(t), t.name).not.toContain("preview_token");
      }
      // A staged tool asks (never read), changes the open document (not a file operation).
      for (const t of staged) {
        expect(t.risk, t.name).not.toBe("read");
        expect(t.risk, t.name).not.toBe("network");
        expect(t.hostScope ?? "document", t.name).toBe("document");
      }
    });

    it(`${host}: the web connector's write set offers exactly the staged tools, never the code tool`, async () => {
      expect(HOST_DRAWING_SERVERS as readonly string[]).toContain(h.server);
      const infos = (await listed(host, ["dry_run"])).map((t) => ({ ...t, id: `${h.server}__${t.name}`, server: h.server }));
      const { tools: offered } = webExposedTools(infos, ["writes"], "ask");
      expect(offered.map((t) => t.name).sort()).toEqual(h.previewable.filter((n) => n !== "send_code_to_revit"));
      expect(webExposedTools(infos, ["writes"], "read-only").tools).toEqual([]);
    });
  }

  it("SketchUp, Archicad and Tekla stage over MCP and have the status tool the Harness reads capabilities from", () => {
    for (const host of ["sketchup", "archicad", "tekla"] as const) {
      expect(mcpPreviewHost(HOSTS[host].server), host).toEqual({ target: host, app: expect.any(String) });
      const names = fixtureTools(HOSTS[host].file).map((t) => t.name);
      expect(STATUS_TOOLS.some((s) => names.includes(s)), host).toBe(true);
    }
  });

  it("the Revit and AutoCAD catalogue bridges never stage over MCP (their add-ins preview over the wire)", async () => {
    for (const [id, host] of [["t3lab-revit-mcp", "revit"], ["t3lab-autocad", "autocad"]] as const) {
      expect(mcpPreviewHost(id)).toBeUndefined();
      const server = await mcpServer(id, fixtureTools(HOSTS[host].file), ["dry_run"]);
      expect(server.previewable()).toBe(false);
      expect(server.listTools().filter((t) => t.staged)).toEqual([]);
    }
  });

  it("an MCP server outside the T3Lab host bridges never stages, whatever its tools list", async () => {
    const server = await mcpServer("my-sketchup", fixtureTools(HOSTS.sketchup.file), ["dry_run"]);
    expect(server.listTools().filter((t) => t.staged)).toEqual([]);
  });

  it("Revit: report-only dry runs without a token stay direct writes that ask; the code tool is staged and still execute", async () => {
    const all = await listed("revit", ["dry_run"]);
    for (const n of ["purge_unused", "schedule_roundtrip", "manage_types", "manage_sheets"]) {
      const t = all.find((x) => x.name === n)!;
      expect(t.staged, n).toBeUndefined();
    }
    expect(all.find((t) => t.name === "send_code_to_revit")).toMatchObject({ staged: true, risk: "execute" });
    // A report-only dry_run stays the add-in's own argument, offered as it is.
    expect(props(all.find((t) => t.name === "purge_unused")!)).toContain("dry_run");
  });
});

/**
 * v1.0.0 as first published (before review before apply): no preview_token anywhere, so nothing
 * is staged even if health listed "dry_run" (an add-in without previews keeps direct writes that ask).
 * Its tools are still in the known release, each with the same read class (ControlTool became agent_cursors).
 */
describe("Revit and AutoCAD v1.0.0 as first published (no review before apply)", () => {
  const OLD = { revit: "revit-v1.0.0-3e7c5c2.tools_snapshot.json", autocad: "autocad-v1.0.0-357900a.tools_snapshot.json" } as const;
  for (const id of HOST_ADDIN_IDS) {
    it(`${id}: no preview_token, nothing staged; its tools are still there with the same read classes`, () => {
      const old = fixtureTools(OLD[id]);
      expect(old.filter(supportsPreview)).toEqual([]);
      expect(wireServer(id, old, ["dry_run"]).listTools().filter((t) => t.staged)).toEqual([]);
      const now = new Map(pinnedSnapshot(id).map((t) => [t.name, t]));
      const rename = (n: string) => (n === "ControlTool" ? "agent_cursors" : n);
      expect(old.map((t) => rename(t.name)).filter((n) => !now.has(n))).toEqual([]);
      const risk = (t: WireTool) => classifyHostTool(HOST_ADDINS[id].executeTools, t);
      for (const t of old) expect(risk(now.get(rename(t.name))!), t.name).toBe(risk(t));
    });
  }

  it("Revit: set_selection and set_active_view ask, as in the first 1.0.0", () => {
    const now = pinnedSnapshot("revit");
    for (const n of ["set_selection", "set_active_view"]) expect(classifyHostTool(HOST_ADDINS.revit.executeTools, now.find((t) => t.name === n)!), n).toBe("write");
  });
});
