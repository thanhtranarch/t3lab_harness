import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CheckResult, PermissionRule, RunSummary, ToolPermissionRow } from "@t3lab/protocol";
import { summaryRows } from "../core/runView";
import { CheckResults, ExportButtonsView, SET_STATE } from "./IssueExport";
import { inputOf, PermissionsSettingsView, type PermissionsViewProps } from "./PermissionsSettings";
import { checkOf, ProjectChecksView } from "./ProjectChecks";
import { issuesAddSummary, PermissionCard } from "./PermissionCard";
import { t } from "../i18n";

const noop = () => {};
const rules: PermissionRule[] = [
  { id: "r1", effect: "deny", scope: "project", projectId: "p1", tool: "files__write", arg: { name: "path", pattern: "models/**" }, source: "user", createdAt: "2026-11-27T00:00:00Z" },
  { id: "r2", effect: "allow", scope: "chat", conversationId: "c1", tool: "files__write", source: "prompt", createdAt: "2026-11-27T00:00:00Z" },
];
const tools: ToolPermissionRow[] = [
  { toolId: "files__read", server: "files", name: "read", risk: "read", verdict: { decision: "allow", source: "default", reason: "Reads run without asking." } },
  { toolId: "mcp__delete", server: "mcp", name: "delete", risk: "destructive", verdict: { decision: "ask", source: "default", reason: "Destructive: asks every time, unless you add an explicit rule for it in Settings." } },
];
const props = (p: Partial<PermissionsViewProps> = {}): PermissionsViewProps => ({
  mode: "ask", policy: {}, rules, tools, projects: [{ id: "p1", name: "Riverside" }], projectId: "", file: "/data/permissions.json",
  onProject: noop, onMode: noop, onSave: noop, onDelete: noop, ...p,
});

describe("Settings → Permissions", () => {
  it("shows the mode, the rules with edit and delete, and why for every tool", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props()} />);
    expect(html).toContain(">Auto-approve<");
    expect(html).toMatch(/<input type="radio" name="perm-mode" checked=""[^>]*\/><span><span class="perm-mode-name">Ask/);
    expect(html).toContain("Project Riverside");
    expect(html).toContain("path matches models/**");
    expect(html).toContain("Approval card");
    expect(html.match(/>Edit</g)).toHaveLength(2);
    expect(html.match(/>Delete</g)).toHaveLength(2);
    expect(html).toContain("Destructive: asks every time");
    expect(html).toContain("Reads run without asking.");
    // One primary button on the page: Add rule.
    expect(html.match(/t3-btn--primary/g)).toHaveLength(1);
    expect(html).toContain(">Add rule<");
    expect(html).toContain("not the CLI token, not a phone");
  });

  it("shows until when an approval-card rule counts, and why one no longer does", () => {
    const card = rules[1]!;
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props({ rules: [
      { ...card, id: "a", expiresAt: "2027-01-10T00:00:00Z" },
      { ...card, id: "b", expiresAt: "2026-12-01T00:00:00Z", off: "expired" },
      { ...card, id: "c", tool: "revit__set_parameter", expiresAt: "2027-01-10T00:00:00Z", addinVersion: "1.4.2", off: "addin_changed" },
      { ...card, id: "d", tool: "revit__set_parameter", expiresAt: "2027-01-10T00:00:00Z", addinVersion: "1.4.2", off: "addin_unknown" },
    ] })} />);
    expect(html.match(/until /g)).toHaveLength(3);
    expect(html).toContain(">Expired<");
    expect(html).toContain(">Off: add-in updated<");
    expect(html).toContain("Made for add-in 1.4.2.");
    expect(html).toContain("counts while add-in 1.4.2 runs");
  });

  it("an IT policy disables looser modes", () => {
    const html = renderToStaticMarkup(<PermissionsSettingsView {...props({ policy: { maxMode: "ask", source: "policy.json" } })} />);
    expect(html).toMatch(/aria-disabled="true"><input type="radio" name="perm-mode" disabled=""[^>]*\/><span><span class="perm-mode-name">Auto-approve</);
    expect(html).toContain("IT policy: at most Ask.");
  });

  it("turns the form into a rule input", () => {
    expect(inputOf({ effect: "deny", scope: "project", projectId: "p1", tool: " revit__* ", risk: "", argName: "category", argPattern: "Walls", note: "" })).toEqual({ effect: "deny", scope: "project", projectId: "p1", tool: "revit__*", arg: { name: "category", pattern: "Walls" } });
    expect(inputOf({ effect: "allow", scope: "global", projectId: "p1", tool: "", risk: "destructive", argName: "", argPattern: "", note: "" })).toEqual({ effect: "allow", scope: "global", risk: "destructive" });
  });

  it("the approval card offers 'Always allow in this project' for writes, and only Allow once for destructive tools", () => {
    const w = renderToStaticMarkup(<PermissionCard tool={{ server: "files", name: "write", args: {}, risk: "write", reason: "Writes ask first." }} onDecide={noop} />);
    expect(w).toContain("Allow for this chat");
    expect(w).toContain("Always allow in this project");
    expect(w).toContain("Writes ask first.");
    const d = renderToStaticMarkup(<PermissionCard tool={{ server: "mcp", name: "delete", args: {}, risk: "destructive" }} onDecide={noop} />);
    expect(d).toContain(">Destructive<");
    expect(d).not.toContain("Allow for this chat");
    expect(d).not.toContain("Always allow");
    const phone = renderToStaticMarkup(<PermissionCard tool={{ server: "files", name: "write", args: {}, risk: "write" }} inProject={false} onDecide={noop} />);
    expect(phone).not.toContain("Always allow");
  });

  it("an issues.add card names the count and the first three titles", () => {
    const issues = ["Door 1 too narrow", "Door 2 too narrow", "Wall & door clash", "Door 4"].map((title) => ({ title }));
    expect(issuesAddSummary({ server: "issues", name: "add", args: { issues } })).toEqual({ count: 4, titles: "“Door 1 too narrow”, “Door 2 too narrow”, “Wall & door clash”", more: 1 });
    expect(issuesAddSummary({ server: "files", name: "add", args: { issues } })).toBeUndefined();
    expect(issuesAddSummary({ server: "issues", name: "add", args: {} })).toBeUndefined();
    const html = renderToStaticMarkup(<PermissionCard tool={{ server: "issues", name: "add", args: { issues }, risk: "write" }} onDecide={noop} />);
    expect(html).toContain("Files 4 issues in this project: “Door 1 too narrow”, “Door 2 too narrow”, “Wall &amp; door clash”");
    expect(html).toContain("and 1 more");
    expect(renderToStaticMarkup(<PermissionCard tool={{ server: "issues", name: "add", args: { issues: issues.slice(0, 1) }, risk: "write" }} onDecide={noop} />)).toContain("Files 1 issue in this project: “Door 1 too narrow”</p>");
  });
});

const failed: CheckResult = {
  checkId: "filled", name: "Walls have Mark", kind: "revit_parameters", status: "failed", message: "1 of 2 elements have empty parameters",
  failures: [{ elementId: 1002, message: "Empty: Mark", ifcGuid: "2GQr2XAwz2MuCrN8ARBKq7" }], failed: 1, checked: 2, ranAt: "2026-11-27T00:00:00Z",
};
const passed: CheckResult = { checkId: "json", name: "JSON parses", kind: "json_parse", status: "passed", message: "2 files checked", failures: [], failed: 0, checked: 2, ranAt: "2026-11-27T00:00:00Z" };

describe("export buttons and check results", () => {
  it("CSV, PDF, BCF and XLSX as quiet buttons, never a second primary", () => {
    const html = renderToStaticMarkup(<ExportButtonsView onExport={noop} note="5 items" />);
    expect(html).toContain(">CSV<");
    expect(html).toContain(">PDF<");
    expect(html).toContain(">BCF<");
    expect(html).toContain(">XLSX<");
    expect(html).not.toContain("t3-btn--primary");
    expect(html).toContain("5 items");
    const busy = renderToStaticMarkup(<ExportButtonsView onExport={noop} busy="pdf" />);
    expect(busy.match(/disabled=""/g)).toHaveLength(4);
    expect(t(SET_STATE["applied-to-copy"])).toBe("Applied to a copy");
  });

  it("check results list the element ids that failed", () => {
    const html = renderToStaticMarkup(<CheckResults checks={[failed, passed]} />);
    expect(html).toContain("Walls have Mark");
    expect(html).toContain("1002");
    expect(html).toContain("Empty: Mark");
    expect(html).toContain("Passed");
    expect(html).not.toContain("t3-status--err");
  });

  it("the run summary has a Check row per result, with the failing ids", () => {
    const s = { actor: { kind: "model", id: "m", label: "M" }, wallMs: 1, turns: { count: 1, tokensIn: 0, tokensOut: 0, timeMs: 0 }, tools: { calls: 0, failed: 0, denied: 0, stopped: 0, timeMs: 0, byTool: [] }, approvals: { asked: 0, allowed: 0, denied: 0, open: 0, waitMs: 0 }, delegations: [], orchestrations: [], questions: { asked: 0, answered: 0, waitMs: 0 }, status: "finished", sources: [], timeline: [], checks: [{ kind: "changeset", changeSetId: "cs_1", name: "A.rvt", result: failed }, { kind: "changeset", changeSetId: "cs_1", result: passed }] } as unknown as RunSummary;
    const rows = summaryRows(s).filter((r) => r.label === "Check");
    expect(rows).toEqual([
      { label: "Check", value: "A.rvt: Walls have Mark: 1 of 2 elements have empty parameters (1002)", changeSetId: "cs_1", check: true },
      { label: "Check", value: "JSON parses: passed (2 checked)", changeSetId: "cs_1", check: true },
    ]);
  });
});

describe("project checks", () => {
  it("lists checks with on / off and Remove, and builds new ones from the form", () => {
    const html = renderToStaticMarkup(<ProjectChecksView checks={[{ id: "n", name: "Sheet numbers", enabled: true, kind: "revit_naming", target: "sheets", field: "number", pattern: "^A\\d{3}$", scope: "document" }]} defaults={false} onChange={noop} />);
    expect(html).toContain("Sheet numbers");
    expect(html).toContain("sheet number matches ^A\\d{3}$ · whole model");
    expect(html).toContain("Remove Sheet numbers");
    expect(html).toContain(">Add check<");
    const base = { name: "", target: "sheets" as const, category: "", field: "number", pattern: "^A", categories: "Walls, Doors", parameters: "Mark", glob: "", maxNew: "0", scope: "changed" as const };
    expect(checkOf({ ...base, kind: "revit_parameters" }, "x")).toEqual({ id: "x", name: "Parameters filled", enabled: true, kind: "revit_parameters", categories: ["Walls", "Doors"], parameters: ["Mark"], scope: "changed" });
    expect(checkOf({ ...base, kind: "revit_naming", target: "category" }, "x")).toBeUndefined();
    expect(checkOf({ ...base, kind: "yaml_parse" }, "y")).toMatchObject({ glob: "**/*.{yml,yaml}" });
  });
});
