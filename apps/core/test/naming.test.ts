import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ContainerNamingSchema,
  DEFAULT_CONTAINER_NAMING,
  DEFAULT_PERMISSION_SETTINGS,
  cdeStateOf,
  decidePermission,
  parseProjectFile,
  serializeProjectFile,
  type BusEvent,
  type CdeSettings,
  type ChatRequest,
  type ContainerNaming,
  type PermissionCall,
  type ProviderAdapter,
  type StreamEvent,
  type ToolCallPayload,
  type ToolResultPayload,
} from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { ChangeSets } from "../src/changesets/changesets.js";
import { openDatabase } from "../src/db/database.js";
import { projectRelativePaths, Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { cdeLockFor, checkContainerName, reviewCde, suggestContainerName } from "../src/rules/naming.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { NamingToolServer } from "../src/tools/naming.js";
import { PermissionEngine } from "../src/tools/permissions.js";

/** A project's own template, with code tables (codes made up for the test). */
const PROJECT: ContainerNaming = ContainerNamingSchema.parse({
  separator: "-",
  fields: [
    { name: "Project", type: "list", values: ["RVO"] },
    { name: "Originator", type: "table", table: "originators" },
    { name: "Functional breakdown", type: "pattern", pattern: "^(ZZ|XX|[A-Z]\\d)$" },
    { name: "Spatial breakdown", type: "pattern", pattern: "^(ZZ|XX|B\\d|\\d{2})$" },
    { name: "Form", type: "table", table: "forms" },
    { name: "Discipline", type: "table", table: "disciplines" },
    { name: "Number", type: "number", digits: 4 },
  ],
  tables: { originators: ["T3L: T3Lab", "ACM"], forms: ["DR: drawing", "M3: 3D model", "SH: schedule"], disciplines: ["A: architect", "S: structure", "M"] },
  example: "RVO-T3L-ZZ-02-DR-A-0102",
});

describe("container naming: 20 names against a project template (BK10)", () => {
  // [name, fits, the field the problem names (or the count problem), suggestion]
  const rows: [string, boolean, string?, string?][] = [
    ["RVO-T3L-ZZ-02-DR-A-0102", true],
    ["RVO-T3L-ZZ-02-DR-A-0102.pdf", true],
    ["Issued/RVO-ACM-XX-B1-M3-S-0001.rvt", true],
    ["RVO-T3L-A1-ZZ-SH-M-0420", true],
    ["RVO-T3L-ZZ-00-DR-A-9999", true],
    ["rvo-t3l-zz-02-dr-a-0102", false, "Project", "RVO-T3L-ZZ-02-DR-A-0102"],
    ["RVO_T3L_ZZ_02_DR_A_0102", false, "fields", "RVO-T3L-ZZ-02-DR-A-0102"],
    ["RVO-T3L-ZZ-02-DR-A-102", false, "Number", "RVO-T3L-ZZ-02-DR-A-0102"],
    ["RVO T3L ZZ 02 DR A 0102", false, "fields", "RVO-T3L-ZZ-02-DR-A-0102"],
    ["RVO--T3L-ZZ-02-DR-A-0102", false, "fields", "RVO-T3L-ZZ-02-DR-A-0102"],
    ["RVO-T3L-ZZ-02-DR-A-12", false, "Number", "RVO-T3L-ZZ-02-DR-A-0012"],
    ["RVO.T3L.ZZ.02.DR.A.0102.pdf", false, "fields", "RVO-T3L-ZZ-02-DR-A-0102"],
    ["RVO-XYZ-ZZ-02-DR-A-0102", false, "Originator"],
    ["RVO-T3L-ZZ-02-PX-A-0102", false, "Form"],
    ["RVO-T3L-ZZ-02-DR-Q-0102", false, "Discipline"],
    ["ABC-T3L-ZZ-02-DR-A-0102", false, "Project"],
    ["RVO-T3L-ZZZ-02-DR-A-0102", false, "Functional breakdown"],
    ["RVO-T3L-ZZ-02-DR-A", false, "fields"],
    ["RVO-T3L-ZZ-02-DR-A-0102-X", false, "fields"],
    ["RVO-T3L-ZZ-02-DR-A-01O2", false, "Number"],
  ];
  it("has 20 names", () => expect(rows).toHaveLength(20));
  for (const [name, fits, field, suggestion] of rows) {
    it(`${name}: ${fits ? "fits" : `does not fit (${field})`}`, () => {
      const r = checkContainerName(name, PROJECT);
      expect(r.ok).toBe(fits);
      if (!fits) {
        expect(r.problem).toBeTruthy();
        if (field === "fields") expect(r.problem).toMatch(/fields?, expected 7/);
        else expect(r.problem).toContain(`Field "${field}"`);
      }
      expect(r.suggestion).toBe(suggestion);
    });
  }

  it("gives each field's result and never suggests a code the team did not choose", () => {
    const r = checkContainerName("RVO-XYZ-ZZ-02-DR-A-0102", PROJECT);
    expect(r.fields.map((f) => f.ok)).toEqual([true, false, true, true, true, true, true]);
    expect(r.fields[1]).toMatchObject({ name: "Originator", value: "XYZ", problem: "is not a code of table originators" });
    expect(suggestContainerName("rvo-xyz-zz-02-dr-a-1", PROJECT)).toBeUndefined();
  });

  it("the default template has patterns only, no code lists, and fits its own example", () => {
    expect(ContainerNamingSchema.parse(DEFAULT_CONTAINER_NAMING)).toEqual(DEFAULT_CONTAINER_NAMING);
    expect(DEFAULT_CONTAINER_NAMING.fields.every((f) => f.type === "pattern" || f.type === "number")).toBe(true);
    expect(DEFAULT_CONTAINER_NAMING.tables).toBeUndefined();
    expect(checkContainerName(DEFAULT_CONTAINER_NAMING.example!).ok).toBe(true);
  });

  it("a template that names a missing table does not parse", () => {
    const bad = ContainerNamingSchema.safeParse({ separator: "-", fields: [{ name: "Form", type: "table", table: "forms" }] });
    expect(bad.success).toBe(false);
  });
});

describe("the project file keeps the template and the CDE settings", () => {
  const file = {
    version: 1,
    naming: { containers: PROJECT },
    cde: { folders: [{ folder: "01 WIP", state: "wip" }, { folder: "03 Published", state: "published" }], statusCodes: [{ code: "S2", state: "shared" }] },
  };
  it("parses without warnings (table ids and field names are the team's own) and round-trips", () => {
    const p = parseProjectFile(JSON.stringify(file));
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.warnings).toEqual([]);
    expect(p.file.naming?.containers?.tables?.originators).toContain("T3L: T3Lab");
    const again = parseProjectFile(serializeProjectFile(p.file));
    expect(again.ok && again.file).toEqual(p.file);
  });
  it("a bad CDE folder (outside the project) is an error", () => {
    const p = parseProjectFile(JSON.stringify({ cde: { folders: [{ folder: "../x", state: "published" }] } }));
    expect(p.ok).toBe(false);
  });
});

describe("CDE states (BK11)", () => {
  const cde: CdeSettings = {
    folders: [
      { folder: "WIP", state: "wip" },
      { folder: "Shared", state: "shared" },
      { folder: "Published", state: "published" },
      { folder: "Published/Superseded", state: "archived" },
    ],
    statusCodes: [{ code: "S0", state: "wip" }, { code: "S2", state: "shared" }, { code: "A1", state: "published" }],
    revisions: { published: "^C\\d{2}$", shared: "^P\\d{2}$" },
    statusField: "Status",
    revisionField: "Revision",
  };
  const T: ContainerNaming = { separator: "-", fields: [{ name: "Number", type: "number", digits: 4 }, { name: "Status", type: "pattern", pattern: "^[A-Z]\\d$" }, { name: "Revision", type: "pattern", pattern: "^[PC]\\d{2}$" }] };

  it("the longest folder wins; case and slashes do not matter", () => {
    expect(cdeStateOf("published/a.pdf", cde.folders)?.state).toBe("published");
    expect(cdeStateOf("Published\\Superseded\\a.pdf", cde.folders)?.state).toBe("archived");
    expect(cdeStateOf("PublishedX/a.pdf", cde.folders)).toBeUndefined();
    expect(cdeLockFor(cde, ["WIP/a.pdf", "Published/b.pdf"])).toEqual({ path: "Published/b.pdf", state: "published", folder: "published" });
    expect(cdeLockFor(cde, ["WIP/a.pdf", "Shared/b.pdf"])).toBeUndefined();
    expect(cdeLockFor(undefined, ["Published/b.pdf"])).toBeUndefined();
  });

  it("status codes and revisions are checked against the folder's state", () => {
    const rows = reviewCde(["Published/0001-A1-C01.pdf", "Published/0002-S2-P03.pdf", "Shared/0003-S2-P01.pdf", "Other/x.pdf"], cde, T);
    expect(rows[0]!.problems).toEqual([]);
    expect(rows[1]!.problems.join(" ")).toMatch(/status "S2" belongs to shared.*revision "P03" does not have the published form/);
    expect(rows[2]!.problems).toEqual([]);
    expect(rows[3]).toMatchObject({ state: null, problems: [] });
  });

  it("decidePermission denies a write to a Published file in every mode, Auto included", () => {
    const call: PermissionCall = { toolId: "files__write", server: "files", name: "write", risk: "write", conversationId: "c", projectId: "p", inProject: true, cdeLocked: { path: "Published/a.md", state: "published", folder: "published" } };
    for (const mode of ["auto", "accept-edits"] as const) {
      const v = decidePermission(call, { ...DEFAULT_PERMISSION_SETTINGS, mode });
      expect(v).toMatchObject({ decision: "deny", source: "guard" });
      expect(v.reason).toMatch(/Published folder of the CDE.*never changes a Published file/);
    }
    expect(decidePermission({ ...call, risk: "read" }, DEFAULT_PERMISSION_SETTINGS).decision).toBe("allow");
  });

  it("projectRelativePaths leaves out paths outside the project", () => {
    const root = mkdtempSync(join(tmpdir(), "t3-cde-"));
    expect(projectRelativePaths(["Published/a.md", "../x.md", join(root, "WIP", "b.md")], root)).toEqual(["Published/a.md", "WIP/b.md"]);
    expect(projectRelativePaths(["a.md"], null)).toEqual([]);
  });
});

function scripted(turns: { name: string; args: unknown }[][]): ProviderAdapter {
  let n = 0;
  return {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(_req: ChatRequest) {
      const calls = turns[n++];
      if (!calls) {
        yield { type: "text_delta", text: "done" };
        yield { type: "finish", reason: "stop" } as StreamEvent;
        return;
      }
      for (const [i, c] of calls.entries()) {
        yield { type: "tool_call_start", id: `t${n}_${i}`, name: c.name };
        yield { type: "tool_call_end", id: `t${n}_${i}`, args: c.args };
      }
      yield { type: "finish", reason: "tool_calls" };
    },
  };
}

describe("the Runner refuses a write to a Published file (BK11)", () => {
  it("in Auto: the write to Published is refused with a clear message, the write to WIP runs", async () => {
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const reg = new ProviderRegistry();
    reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, scripted([[{ name: "files__write", args: { path: "Published/a.md", text: "new" } }, { name: "files__write", args: { path: "WIP/b.md", text: "new" } }]]));
    const tools = new ToolHost();
    tools.add(new FilesServer());
    const permissions = new PermissionEngine({});
    const root = mkdtempSync(join(tmpdir(), "t3-cde-run-"));
    mkdirSync(join(root, "Published"));
    writeFileSync(join(root, "Published", "a.md"), "issued");
    const project = store.createProject("P", "", root);
    const conv = store.createConversation("C", project.id);
    const changes = new ChangeSets({ dir: null, bus, rootFor: () => root });
    changes.setSettings({ stageWrites: false });
    const cde: CdeSettings = { folders: [{ folder: "Published", state: "published" }, { folder: "WIP", state: "wip" }] };
    const runner = new Runner(store, bus, reg, tools, permissions, { changes, cdeGuard: (projectId, paths) => (projectId === project.id ? cdeLockFor(cde, paths) : undefined) });
    permissions.setMode("auto", conv.id);
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" }).done;
    const ev = <P>(type: string) => store.events(conv.id).filter((e) => e.type === type) as BusEvent<P>[];
    const calls = ev<ToolCallPayload>("tool.call").map((e) => e.payload);
    expect(calls[0]!.permission).toMatchObject({ decision: "deny" });
    const errors = ev<ToolResultPayload>("tool.error").map((e) => e.payload);
    expect(errors[0]!.isError).toBe(true);
    expect(errors[0]!.text).toMatch(/Not allowed: Published\/a\.md is in a Published folder of the CDE \(published\): T3Lab never changes a Published file/);
    expect(readFileSync(join(root, "Published", "a.md"), "utf8")).toBe("issued");
    expect(existsSync(join(root, "WIP", "b.md"))).toBe(true);
  }, 30_000);
});

describe("naming tools", () => {
  const server = (t?: ContainerNaming, cde?: CdeSettings) =>
    new NamingToolServer({ projectOf: () => "p1", template: () => t, cde: () => cde });
  it("naming.check with names uses the project's template and lists the fixes", async () => {
    const out = await server(PROJECT).call("check", { names: ["RVO-T3L-ZZ-02-DR-A-0102", "rvo_t3l_zz_02_dr_a_102", "RVO-XYZ-ZZ-02-DR-A-0102"] }, { conversationId: "c", rootFolder: null });
    expect(out.isError).toBe(false);
    expect(out.text).toMatch(/3 name\(s\) checked against the project's template.*1 fit, 2 do not \(1 with a suggested fix\)/);
    expect(out.text).toContain("RVO-T3L-ZZ-02-DR-A-0102 |");
  });
  it("naming.check over the project's files, and the default template when the project has none", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-naming-"));
    mkdirSync(join(root, "Shared"));
    writeFileSync(join(root, "Shared", "RVO-T3L-ZZ-02-DR-A-0102.pdf"), "x");
    writeFileSync(join(root, "Shared", "plan final v2.pdf"), "x");
    const out = await server().call("check", { source: "files", folder: "Shared" }, { conversationId: "c", rootFolder: root });
    expect(out.text).toMatch(/2 name\(s\) checked against the default template.*1 fit, 1 do not/);
    expect(out.text).toMatch(/Add the project's codes in naming.containers/);
  });
  it("naming.check needs names or a source, not both", async () => {
    expect((await server().call("check", {}, { conversationId: "c", rootFolder: null })).isError).toBe(true);
    expect((await server().call("check", { names: ["a"], source: "files" }, { conversationId: "c", rootFolder: null })).isError).toBe(true);
  });
  it("naming.cde lists files by state and says Published files are locked", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-cde-tool-"));
    for (const d of ["WIP", "Published"]) mkdirSync(join(root, d));
    writeFileSync(join(root, "WIP", "a.pdf"), "x");
    writeFileSync(join(root, "Published", "b.pdf"), "x");
    const out = await server(undefined, { folders: [{ folder: "WIP", state: "wip" }, { folder: "Published", state: "published" }] }).call("cde", {}, { conversationId: "c", rootFolder: root });
    expect(out.text).toMatch(/2 file\(s\): WIP 1, Shared 0, Published 1, Archived 0/);
    expect(out.text).toMatch(/locked/);
    const none = await server().call("cde", {}, { conversationId: "c", rootFolder: root });
    expect(none.text).toMatch(/maps no folder/);
  });
  it("naming.template says when the default is used", async () => {
    expect((await server().call("template", {}, { conversationId: "c", rootFolder: null })).text).toMatch(/default is used/);
    expect((await server(PROJECT).call("template", {}, { conversationId: "c", rootFolder: null })).text).toMatch(/a code of table originators \(2 codes\)/);
  });
});
