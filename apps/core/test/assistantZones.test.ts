/**
 * "Propose zones" and the zone map (roadmap/ab-bim-assistant.md BA10, BA11): with a fake Revit host
 * the levels become zones, nothing is saved until Save, a saved tree keeps the other settings of the
 * project file and is read back by the assistant; the map counts open cards and issues per cell.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ChecksStore } from "../src/checks/checks.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assistantRpc } from "../src/api/assistantRpc.js";
import { readAndPropose, REVIT_ZONE_TOOLS, type RevitZoneReader } from "../src/assistant/proposeZones.js";
import { ProjectFileLoader } from "../src/projects/projectFile.js";
import { setup, tempFolder } from "./assistantHelpers.js";
import type { AssistantZoneMap, AssistantZoneProposal } from "@t3lab/protocol";

let dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

/** A fake Revit add-in: lists its tools, answers reads, records every call. */
function fakeRevit(tools: string[], answers: Record<string, unknown>): RevitZoneReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    tools: async () => tools,
    call: async (name) => {
      calls.push(name);
      return { content: [{ type: "text", text: JSON.stringify(answers[name] ?? {}) }] };
    },
  };
}

function loader(folder: string) {
  const checks = new ChecksStore(null);
  return new ProjectFileLoader({ folderOf: () => folder, userChecks: (id) => checks.get(id), user: () => ({}), watch: false });
}

describe("propose zones (BA10)", () => {
  it("with a fake host: levels become zones, scope boxes areas, worksets disciplines; only listed tools are called", async () => {
    const revit = fakeRevit(["list_datums", "list_worksets", "delete_elements"], {
      list_datums: { levels: [{ name: "Level 1", elevation: 0 }, { name: "Level 12", elevation: 40 }, { name: "B1", elevation: -3.5 }], grids: [{ name: "A" }] },
      list_worksets: { worksets: [{ name: "MEP-HVAC" }, { name: "STR_Core" }] },
    });
    const p = await readAndPropose({ revit, folder: null });
    expect(revit.calls).toEqual(["list_datums", "list_worksets"]);
    expect(p.read).toEqual({ revit: true, folder: false, tools: ["list_datums", "list_worksets"] });
    expect(p.zones.tree.map((n) => [n.id, n.children?.map((c) => c.name)])).toEqual([["b", ["B1"]], ["bldg", ["L1", "L12"]]]);
    expect(p.zones.disciplines).toEqual(["mep-hvac", "str"]);
    for (const t of revit.calls) expect([...REVIT_ZONE_TOOLS.levels, ...REVIT_ZONE_TOOLS.scopeBoxes, ...REVIT_ZONE_TOOLS.worksets]).toContain(t);
  });

  it("no Revit: the folder still gives disciplines, and the note says why Revit gave nothing", async () => {
    const root = tempFolder();
    dirs.push(root);
    mkdirSync(join(root, "04_MEP", "L12"), { recursive: true });
    mkdirSync(join(root, "03_STR"), { recursive: true });
    mkdirSync(join(root, ".t3lab"), { recursive: true });
    const p = await readAndPropose({ folder: root });
    expect(p.revitNote).toBe("Revit is not connected.");
    expect(p.zones.disciplines).toEqual(expect.arrayContaining(["mep", "str"]));
    const broken: RevitZoneReader = { tools: async () => { throw new Error("Revit is not open"); }, call: async () => ({ content: [] }) };
    expect((await readAndPropose({ revit: broken, folder: null })).revitNote).toMatch(/Revit is not open/);
  });

  it("RPC: propose saves nothing; Save writes the zones and keeps the file's other settings; the assistant reads them back", async () => {
    const root = tempFolder();
    dirs.push(root);
    mkdirSync(join(root, ".t3lab"), { recursive: true });
    writeFileSync(join(root, ".t3lab", "project.json"), JSON.stringify({ version: 1, discipline: "mep", agentPreset: "p1" }));
    const file = loader(root);
    const { service, project } = setup({ folder: root });
    const revit = fakeRevit(["list_levels"], { list_levels: [{ name: "Level 3" }, { name: "Level 4" }] });
    const deps = { assistant: service, zones: { file, folderOf: () => root, revit } };
    const before = readFileSync(join(root, ".t3lab", "project.json"), "utf8");
    const proposal = (await assistantRpc(deps, "assistant.zones.propose", { projectId: project.id })) as AssistantZoneProposal;
    expect(proposal.added).toEqual(["bldg", "bldg-l3", "bldg-l4"]);
    expect(readFileSync(join(root, ".t3lab", "project.json"), "utf8")).toBe(before);
    expect(await assistantRpc(deps, "assistant.zones.get", { projectId: project.id })).toEqual({ status: "ok", zones: { tree: [], disciplines: [], packages: [], milestones: [] } });

    // The user renames L3 and saves.
    proposal.zones.tree[0]!.children![0]!.name = "Level 3 (podium)";
    const saved = (await assistantRpc(deps, "assistant.zones.save", { projectId: project.id, zones: proposal.zones })) as { zones: { tree: { children: { name: string }[] }[] } };
    expect(saved.zones.tree[0]!.children[0]!.name).toBe("Level 3 (podium)");
    const onDisk = JSON.parse(readFileSync(join(root, ".t3lab", "project.json"), "utf8"));
    expect(onDisk).toMatchObject({ version: 1, discipline: "mep", agentPreset: "p1" });
    expect(onDisk.zones.tree[0].children.map((c: { id: string }) => c.id)).toEqual(["bldg-l3", "bldg-l4"]);

    // A bad tree is refused and the file stays as it was.
    const bad = { ...proposal.zones, tree: [...proposal.zones.tree, { id: "bldg", name: "Twice" }] };
    await expect(assistantRpc(deps, "assistant.zones.save", { projectId: project.id, zones: bad })).rejects.toMatchObject({ code: "bad_request" });
    expect(JSON.parse(readFileSync(join(root, ".t3lab", "project.json"), "utf8")).zones.tree).toHaveLength(1);
    expect(existsSync(join(root, ".t3lab", "project.json.tmp"))).toBe(false);
  });
});

describe("zone map (BA11)", () => {
  it("counts open task cards and open issues per level × discipline", async () => {
    const { service, project, issues } = setup();
    issues.add(project.id, [{ title: "Sprinkler clash at L12", description: "", status: "open", priority: "normal", labels: [], elements: [], source: { kind: "manual" }, createdBy: "You", discipline: "mep-fp", location: { level: "L12" } } as never]);
    service.ingest([
      { input: { projectId: project.id, source: "manual", externalId: "m1", time: "2026-12-14T08:00:00.000Z", title: "Re-route the sprinkler main at tầng 12", kind: "request" }, hints: {} },
      { input: { projectId: project.id, source: "manual", externalId: "m2", time: "2026-12-14T08:00:00.000Z", title: "FYI: lobby ceiling finish chosen", kind: "fyi" }, hints: {} },
    ]);
    const map = (await assistantRpc({ assistant: service }, "assistant.zoneMap", { projectId: project.id })) as AssistantZoneMap;
    const r = map.rows.findIndex((x) => x.zoneId === "t-l12");
    const c = map.columns.indexOf("mep-fp");
    expect(r).toBeGreaterThanOrEqual(0);
    expect(map.cells[r]![c]).toMatchObject({ cards: 1, issues: 1, total: 2 });
    // The update (not a task) is not counted.
    expect(map.total).toBe(2);
  });
});
