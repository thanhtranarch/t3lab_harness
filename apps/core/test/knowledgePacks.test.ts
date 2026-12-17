import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditCsv, buildAuditLog, KNOWLEDGE_PACK_SCHEMA, RULES_SCHEMA, type BusEvent, type CheckResult, type RulesRunPayload } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { issuesBcf } from "../src/reports/bcf.js";
import { readZip } from "../src/reports/zip.js";
import { fileRuleIssues } from "../src/issues/fromRules.js";
import { IssueStore } from "../src/issues/store.js";
import { PackRegistry } from "../src/packs/loader.js";
import { rulesRunPayloads } from "../src/rules/audit.js";
import { RulePackStore, runRulePackChecks } from "../src/rules/run.js";
import { RulesToolServer } from "../src/tools/rules.js";
import { projectIssueRows } from "@t3lab/protocol";
import type { RevitRead } from "../src/checks/checks.js";

/** Knowledge packs and rule tools (BK04, BK05), issues from rules (BK09) and the audit mapping (BK13). */

const own = { kind: "own", ref: "BEP 4.2" };
const rule = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `Rule ${id}`, host: "revit", reads: "list_sheets.sheets", field: "number", test: { op: "regex", pattern: "^A\\d{3}$" }, severity: "major", source: own, why: "Sheets are found by number.", fix: "Renumber the sheet.", ...extra });
const rulePack = (pack: string, version: string, rules: unknown[] = [rule("MH-052")]) => ({ schema: RULES_SCHEMA, pack, version, title: `Pack ${pack}`, rules });
const manifest = (id: string, version: string, over: Record<string, unknown> = {}) => ({ schema: KNOWLEDGE_PACK_SCHEMA, id, version, title: `Knowledge ${id}`, licence: "CC-BY-4.0", rules: ["rules/model.json"], ...over });

function writePack(dir: string, folder: string, man: unknown, rules: unknown, files: Record<string, string> = {}): void {
  mkdirSync(join(dir, folder, "rules"), { recursive: true });
  writeFileSync(join(dir, folder, "pack.json"), JSON.stringify(man));
  writeFileSync(join(dir, folder, "rules", "model.json"), JSON.stringify(rules));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, folder, f, ".."), { recursive: true });
    writeFileSync(join(dir, folder, f), text);
  }
}
const tmp = () => mkdtempSync(join(tmpdir(), "t3-packs-"));

const SHEETS = { sheets: [{ id: 1, name: "Plan", number: "A101" }, { id: 2, name: "Sect", number: "X1" }, { id: 3, name: "Elev", number: "Y9" }] };
const readOf = (sheets: unknown = SHEETS): RevitRead => async (name) => (name === "list_sheets" ? { content: [{ type: "text", text: JSON.stringify(sheets) }] } : { isError: true, content: [{ type: "text", text: `No tool ${name}` }] });

describe("knowledge pack loader (BK04)", () => {
  it("loads a pack from a folder with its licence, rule packs, glossary and skills", () => {
    const dir = tmp();
    writePack(dir, "vn-core", manifest("vn-core", "1.2.0", { glossary: ["glossary.json"], skills: ["skills/a.md"] }), rulePack("vn-model", "2.0.1"), { "glossary.json": "{}", "skills/a.md": "# A" });
    const reg = new PackRegistry({ builtin: dir });
    const [p] = reg.list();
    expect(p).toMatchObject({ id: "vn-core", version: "1.2.0", licence: "CC-BY-4.0", layer: "builtin", glossary: ["glossary.json"], skills: ["skills/a.md"], problems: [], rulePacks: [{ pack: "vn-model", version: "2.0.1", rules: 1 }] });
    expect(reg.get("vn-model")?.version).toBe("2.0.1");
    expect(reg.get("nope")).toBeUndefined();
  });

  it("a later layer replaces an earlier pack with the same id: built-in < team < project", () => {
    const [b, t, pr] = [tmp(), tmp(), tmp()];
    writePack(b, "core", manifest("core", "1.0.0"), rulePack("model", "1.0.0"));
    writePack(t, "core", manifest("core", "1.1.0"), rulePack("model", "1.1.0", [rule("MH-052"), rule("MH-053")]));
    writePack(join(pr, ".t3lab", "packs"), "core", manifest("core", "9.0.0"), rulePack("model", "9.0.0"));
    const reg = new PackRegistry({ builtin: b, team: () => t });
    expect(reg.get("model")?.version).toBe("1.1.0");
    expect(reg.list()[0]!.overrides).toEqual([{ layer: "builtin", version: "1.0.0" }]);
    expect(reg.get("model", { projectRoot: pr })?.version).toBe("9.0.0");
    const [top] = reg.list({ projectRoot: pr });
    expect(top).toMatchObject({ layer: "project", version: "9.0.0" });
    expect(top!.overrides.map((o) => o.layer)).toEqual(["builtin", "team"]);
    // The project's pack is not there for another project.
    expect(reg.get("model", { projectRoot: tmp() })?.version).toBe("1.1.0");
  });

  it("a file that does not load is listed as a problem; the rest of the pack loads", () => {
    const dir = tmp();
    writePack(dir, "p", manifest("p", "1.0.0", { rules: ["rules/model.json", "rules/missing.json", "rules/bad.json"], skills: ["skills/gone.md"] }), rulePack("ok-pack", "1.0.0"), { "rules/bad.json": JSON.stringify({ schema: RULES_SCHEMA, pack: "x", version: "1", rules: [] }) });
    const [p] = new PackRegistry({ builtin: dir }).list();
    expect(p!.rulePacks.map((r) => r.pack)).toEqual(["ok-pack"]);
    expect(p!.problems.map((x) => x.split(":")[0])).toEqual(["rules/missing.json", "rules/bad.json", "skills/gone.md"]);
  });

  it("refuses a manifest without a licence and skips folders without a manifest", () => {
    const dir = tmp();
    writePack(dir, "nolicence", { ...manifest("a", "1.0.0"), licence: "" }, rulePack("a-pack", "1.0.0"));
    mkdirSync(join(dir, "empty"));
    writeFileSync(join(dir, "stray.json"), "{}");
    expect(new PackRegistry({ builtin: dir }).list()).toEqual([]);
  });

  it("keeps the interim data/rules store as a fallback, and a pack wins over it", () => {
    const dir = tmp();
    writePack(dir, "core", manifest("core", "1.0.0"), rulePack("model", "3.0.0"));
    const interim = new RulePackStore(null);
    interim.add(rulePack("model", "0.1.0"));
    interim.add(rulePack("old-pack", "0.2.0"));
    const reg = new PackRegistry({ builtin: dir, fallback: interim });
    expect(reg.get("model")?.version).toBe("3.0.0");
    expect(reg.resolve("old-pack")).toMatchObject({ layer: "data", pack: { version: "0.2.0" } });
    expect(reg.ruleSources().map((s) => `${s.pack.pack}:${s.layer}`)).toEqual(["model:builtin", "old-pack:data"]);
  });

  it("serves rule_pack checks, and a project's own pack is found through projectRoot", async () => {
    const pr = tmp();
    writePack(join(pr, ".t3lab", "packs"), "mine", manifest("mine", "1.0.0"), rulePack("model", "1.0.0"));
    const reg = new PackRegistry({});
    const def = { id: "c", name: "c", enabled: true, kind: "rule_pack", pack: "model", scope: "document" } as const;
    expect((await runRulePackChecks([def], { packs: reg, read: readOf() }))[0]).toMatchObject({ status: "error", message: expect.stringMatching(/not installed/) });
    const out = await runRulePackChecks([def], { packs: reg, read: readOf(), projectRoot: pr });
    expect(out[0]).toMatchObject({ status: "failed", rule: { pack: "model", version: "1.0.0", ruleId: "MH-052" } });
  });
});

const ctx = { conversationId: "c1", rootFolder: null as string | null, actorLabel: "Claude", runId: "r1" };
function tool() {
  const dir = tmp();
  writePack(dir, "core", manifest("core", "1.0.0"), rulePack("model", "1.0.0", [rule("MH-052", { severity: "blocker" }), rule("MH-060", { reads: "list_sheets.sheets", field: "name", test: { op: "filled" }, severity: "minor" })]));
  const issues = new IssueStore(null);
  const audit: { conversationId: string; payload: RulesRunPayload }[] = [];
  let sheets: unknown = SHEETS;
  const server = new RulesToolServer({
    packs: new PackRegistry({ builtin: dir }),
    issues,
    projectOf: (c) => (c === "c1" ? "p1" : null),
    revit: () => (name, args) => readOf(sheets)(name, args),
    audit: (conversationId, _runId, payload) => audit.push({ conversationId, payload }),
  });
  return { server, issues, audit, setSheets: (s: unknown) => (sheets = s) };
}

describe("rules tools (BK05)", () => {
  it("has list, explain and run as read tools; filing issues is the one write", () => {
    const { server } = tool();
    expect(server.listTools().map((t) => [t.name, t.risk])).toEqual([["list", "read"], ["explain", "read"], ["run", "read"], ["health", "read"], ["documents", "read"], ["import_preview", "read"], ["import", "write"], ["file_issues", "write"]]);
  });

  it("list shows packs with licence and layer, and the rules of one pack", async () => {
    const { server } = tool();
    const all = await server.call("list", {}, ctx);
    expect(all.text).toMatch(/\| core \| 1\.0\.0 \| builtin \| CC-BY-4\.0 \| model 1\.0\.0 \(2\)/);
    const one = await server.call("list", { pack: "model" }, ctx);
    expect(one.text).toMatch(/\| MH-052 \| blocker \| revit \| yes \| Rule MH-052/);
    expect((await server.call("list", { pack: "nope" }, ctx)).isError).toBe(true);
  });

  it("explain gives the source, why and fix, and how the rule did in this chat's last run", async () => {
    const { server } = tool();
    const before = await server.call("explain", { rule: "MH-052" }, ctx);
    expect(before.text).toMatch(/Pack: model 1\.0\.0/);
    expect(before.text).toMatch(/Source: own, BEP 4\.2/);
    expect(before.text).toMatch(/Fix: Renumber the sheet\./);
    expect(before.text).not.toMatch(/Last run/);
    await server.call("run", { pack: "model" }, ctx);
    const after = await server.call("explain", { rule: "MH-052", pack: "model" }, ctx);
    expect(after.text).toMatch(/Last run in this chat: fail/);
    expect(after.text).toMatch(/\[2\] Sect/);
    expect((await server.call("explain", { rule: "ZZ-1" }, ctx)).isError).toBe(true);
  });

  it("run reads the model, returns one row per rule with element ids, and writes the audit event", async () => {
    const { server, audit } = tool();
    const out = await server.call("run", { pack: "model" }, ctx);
    expect(out.isError, out.text).toBe(false);
    expect(out.text).toMatch(/model 1\.0\.0 \(builtin\): 2 rule\(s\), 1 passed, 1 failed/);
    expect(out.text).toMatch(/\| MH-052 \| fail \| blocker \| 2\/3 \|.*\| 2, 3 \|/);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.payload).toMatchObject({ pack: "model", packVersion: "1.0.0", knowledgePack: "core", layer: "builtin", trigger: "tool", rules: 2, passed: 1, failed: 1 });
  });

  it("run picks rules, refuses an unknown pack or rule and says when Revit is missing", async () => {
    const { server } = tool();
    expect((await server.call("run", { pack: "model", rules: ["MH-060"] }, ctx)).text).toMatch(/1 rule\(s\), 1 passed/);
    expect((await server.call("run", { pack: "nope" }, ctx)).isError).toBe(true);
    expect((await server.call("run", { pack: "model", rules: ["X"] }, ctx)).text).toMatch(/no rule X/);
    expect((await server.call("run", { pack: "model", write: true }, ctx)).isError).toBe(true);
    const noRevit = new RulesToolServer({ packs: new PackRegistry({}), issues: new IssueStore(null), projectOf: () => "p1" });
    expect((await noRevit.call("run", { pack: "model" }, ctx)).isError).toBe(true);
  });
});

describe("issues from rules (BK09)", () => {
  it("files one grouped issue per failed rule with the element ids, severity as priority", async () => {
    const { server, issues } = tool();
    await server.call("run", { pack: "model" }, ctx);
    const out = await server.call("file_issues", {}, ctx);
    expect(out.text).toMatch(/filed iss_/);
    const [i] = issues.list("p1");
    expect(issues.list("p1")).toHaveLength(1);
    expect(i).toMatchObject({ title: "MH-052 Rule MH-052", priority: "critical", status: "open", createdBy: "Claude", labels: ["rule", "model", "MH-052"], source: { kind: "rule", pack: "model", packVersion: "1.0.0", ruleId: "MH-052", conversationId: "c1" } });
    expect(i!.elements.map((e) => e.elementId)).toEqual([2, 3]);
    expect(i!.description).toMatch(/Fix: Renumber the sheet\./);
    expect(i!.description).toMatch(/Rule MH-052, pack model 1\.0\.0, source own: BEP 4\.2/);
  });

  it("a re-run updates the issue and does not copy it; a pass resolves it; a new failure opens it again", async () => {
    const { server, issues, setSheets } = tool();
    await server.call("run", { pack: "model" }, ctx);
    await server.call("file_issues", {}, ctx);
    const id = issues.list("p1")[0]!.id;
    // Same result again: nothing changes.
    await server.call("run", { pack: "model" }, ctx);
    expect((await server.call("file_issues", {}, ctx)).text).toMatch(/No issue was filed or changed/);
    // Fewer failures: the same issue is updated.
    setSheets({ sheets: [{ id: 1, name: "Plan", number: "A101" }, { id: 2, name: "Sect", number: "X1" }] });
    await server.call("run", { pack: "model" }, ctx);
    expect((await server.call("file_issues", {}, ctx)).text).toMatch(new RegExp(`updated ${id}`));
    expect(issues.list("p1")).toHaveLength(1);
    expect(issues.list("p1")[0]!.elements.map((e) => e.elementId)).toEqual([2]);
    // Fixed: resolved.
    setSheets({ sheets: [{ id: 1, name: "Plan", number: "A101" }] });
    await server.call("run", { pack: "model" }, ctx);
    expect((await server.call("file_issues", {}, ctx)).text).toMatch(new RegExp(`resolved ${id}`));
    expect(issues.list("p1")[0]!.status).toBe("resolved");
    // Broken again: the same issue opens again.
    setSheets(SHEETS);
    await server.call("run", { pack: "model" }, ctx);
    await server.call("file_issues", {}, ctx);
    expect(issues.list("p1")).toHaveLength(1);
    expect(issues.list("p1")[0]).toMatchObject({ id, status: "open" });
  });

  it("an issue the user closed stays closed, and a warning files nothing", () => {
    const store = new IssueStore(null);
    const res = (outcome: "fail" | "warn", id = "R1"): CheckResult => ({ checkId: `c:${id}`, name: `${id} t`, kind: "rule_pack", status: "failed", message: "m", failures: [{ message: "x", elementId: 7 }], failed: 1, checked: 3, rule: { pack: "p", version: "1.0.0", ruleId: id, severity: "minor", outcome }, ranAt: "" });
    expect(fileRuleIssues(store, "p1", [res("warn")], { by: "T" })).toMatchObject({ created: [], skipped: ["R1 (warning only)"] });
    const made = fileRuleIssues(store, "p1", [res("fail")], { by: "T" }).created[0]!;
    store.update("p1", made.id, { status: "closed" });
    expect(fileRuleIssues(store, "p1", [res("fail")], { by: "T" })).toMatchObject({ created: [], updated: [], skipped: ["R1 (issue closed)"] });
    expect(store.list("p1")).toHaveLength(1);
  });

  it("a changed-scope run does not resolve issues of rules it did not fully check", async () => {
    const store = new IssueStore(null);
    const failed: CheckResult = { checkId: "c:R1", name: "R1 t", kind: "rule_pack", status: "failed", message: "m", failures: [{ message: "x", elementId: 7 }], failed: 1, checked: 3, rule: { pack: "p", version: "1.0.0", ruleId: "R1", severity: "major", outcome: "fail" }, ranAt: "" };
    fileRuleIssues(store, "p1", [failed], { by: "T" });
    const passed: CheckResult = { ...failed, status: "passed", failures: [], failed: 0, rule: { ...failed.rule!, outcome: "pass" } };
    expect(fileRuleIssues(store, "p1", [passed], { by: "T", resolvePassed: false }).resolved).toEqual([]);
    expect(fileRuleIssues(store, "p1", [passed], { by: "T", resolvePassed: true }).resolved).toHaveLength(1);
  });

  it("exports to BCF with the element ids", async () => {
    const { server, issues } = tool();
    await server.call("run", { pack: "model" }, ctx);
    await server.call("file_issues", {}, ctx);
    const report = { id: "issues-p1", title: "Issues", source: { kind: "issues", id: "p1" } as never, createdAt: "2026-12-14T00:00:00Z", author: "T3Lab", issues: projectIssueRows(issues.list("p1")) };
    const zip = readZip(issuesBcf(report));
    const files = [...zip.entries()];
    const markup = files.find(([k]) => k.endsWith("markup.bcf"))![1].toString("utf8");
    const view = files.find(([k]) => k.endsWith(".bcfv"))![1].toString("utf8");
    expect(markup).toContain("MH-052 Rule MH-052");
    expect(markup).toContain("<Labels>MH-052</Labels>");
    expect(view).toContain("<AuthoringToolId>2</AuthoringToolId>");
    expect(view).toContain("<AuthoringToolId>3</AuthoringToolId>");
  });
});

describe("audit mapping of rule runs (BK13)", () => {
  it("groups a run's results per rule pack and version and counts the outcomes", async () => {
    const def = { id: "c", name: "c", enabled: true, kind: "rule_pack", pack: "model", scope: "document" } as const;
    const dir = tmp();
    writePack(dir, "core", manifest("core", "1.0.0"), rulePack("model", "1.0.0", [rule("MH-052"), rule("MH-060", { field: "name", test: { op: "filled" } })]));
    const reg = new PackRegistry({ builtin: dir });
    const results = await runRulePackChecks([def], { packs: reg, read: readOf() });
    const [p, ...more] = rulesRunPayloads(results, { trigger: "check", target: "Tower.rvt", origin: () => ({ knowledgePack: "core", layer: "builtin" }), issues: { created: 1, updated: 0, resolved: 0 } });
    expect(more).toEqual([]);
    expect(p).toMatchObject({ pack: "model", packVersion: "1.0.0", knowledgePack: "core", layer: "builtin", trigger: "check", target: "Tower.rvt", rules: 2, passed: 1, failed: 1, errors: 0, schemaHash: expect.stringMatching(/^sha256:/), issues: { created: 1, updated: 0, resolved: 0 } });
    expect(rulesRunPayloads([], { trigger: "tool" })).toEqual([]);
  });

  it("the audit log and its CSV carry rules_run with the pack version", () => {
    const payload: RulesRunPayload = { pack: "model", packVersion: "1.0.0", layer: "builtin", trigger: "tool", target: "Tower.rvt", rules: 2, passed: 1, warned: 0, failed: 1, errors: 0, skipped: 0 };
    const ev: BusEvent = { id: "1", seq: 1, ts: "2026-12-14T09:00:00.000Z", conversationId: "c1", from: { kind: "system", id: "rules", label: "Rules" }, type: "rules.run", payload };
    const rows = buildAuditLog([ev]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "rules_run", who: { kind: "system" } });
    expect(rows[0]!.detail).toContain("model 1.0.0 (builtin)");
    expect(auditCsv(rows)).toContain("model 1.0.0");
  });
});
