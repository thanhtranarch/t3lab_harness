import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acpKindRisk, capMode, decidePermission, DEFAULT_PERMISSION_SETTINGS, globMatch, mcpToolRisk, TOOL_RISKS,
  type BusEvent, type ChatRequest, type PermissionCall, type PermissionPolicy, type PermissionRule, type PermissionSettings, type ProviderAdapter, type StreamEvent, type ToolCallPayload, type ToolResultPayload,
} from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { openDatabase } from "../src/db/database.js";
import { HUB_TOOL_DEFS } from "../src/hub/tools.js";
import { Runner } from "../src/orchestrator/runner.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { KnowledgeServer } from "../src/tools/knowledge.js";
import { PermissionEngine } from "../src/tools/permissions.js";
import { pinnedSnapshotServer } from "../src/hosts/snapshot.js";

const rule = (r: Partial<PermissionRule> & Pick<PermissionRule, "effect" | "scope">): PermissionRule => ({ id: `r${Math.random().toString(36).slice(2, 8)}`, source: "user", createdAt: "2026-11-27T00:00:00Z", ...r });
const settings = (rules: PermissionRule[], patch: Partial<PermissionSettings> = {}): PermissionSettings => ({ ...DEFAULT_PERMISSION_SETTINGS, rules, ...patch });
/** Rules decide in Ask, which only the IT policy's cap imposes now (Auto skips every rule but deny). */
const ASK: PermissionPolicy = { maxMode: "ask" };
const decideAsk = (call: PermissionCall, s: PermissionSettings) => decidePermission(call, s, ASK);
const write: PermissionCall = { toolId: "files__write", server: "files", name: "write", risk: "write", args: { path: "docs/a.md" }, conversationId: "c1", projectId: "p1", inProject: true };

describe("permission rules (9.3)", () => {
  it("chat beats project beats global; deny beats ask beats allow in one scope", () => {
    const g = rule({ effect: "deny", scope: "global", tool: "files__write" });
    const p = rule({ effect: "ask", scope: "project", projectId: "p1", tool: "files__*" });
    const c = rule({ effect: "allow", scope: "chat", conversationId: "c1", risk: "write" });
    expect(decideAsk(write, settings([g]))).toMatchObject({ decision: "deny", ruleId: g.id, source: "rule" });
    expect(decideAsk(write, settings([g, p]))).toMatchObject({ decision: "ask", ruleId: p.id });
    expect(decideAsk(write, settings([g, p, c]))).toMatchObject({ decision: "allow", ruleId: c.id });
    // Another chat and another project fall back to the wider scopes.
    expect(decideAsk({ ...write, conversationId: "c2" }, settings([g, p, c])).ruleId).toBe(p.id);
    expect(decideAsk({ ...write, conversationId: "c2", projectId: "p2" }, settings([g, p, c])).ruleId).toBe(g.id);
    // In one scope: deny > ask > allow, whatever the order.
    const a = rule({ effect: "allow", scope: "project", projectId: "p1", tool: "files__write" });
    const d = rule({ effect: "deny", scope: "project", projectId: "p1", risk: "write" });
    const k = rule({ effect: "ask", scope: "project", projectId: "p1", tool: "files.write" });
    expect(decideAsk(write, settings([a, k])).decision).toBe("ask");
    expect(decideAsk(write, settings([a, k, d])).decision).toBe("deny");
    expect(decideAsk(write, settings([a])).reason).toBe("Rule: Allow files__write in this project.");
  });

  it("argument patterns: path globs and every value of a list", () => {
    const docs = rule({ effect: "allow", scope: "global", tool: "files__write", arg: { name: "path", pattern: "docs/**" } });
    expect(decideAsk(write, settings([docs])).decision).toBe("allow");
    expect(decideAsk({ ...write, args: { path: "docs\\sub\\b.md" } }, settings([docs])).decision).toBe("allow");
    expect(decideAsk({ ...write, args: { path: "models/a.rvt" } }, settings([docs])).decision).toBe("ask");
    expect(decideAsk({ ...write, args: {} }, settings([docs])).decision).toBe("ask");
    const walls = rule({ effect: "deny", scope: "global", tool: "revit__*", arg: { name: "categories", pattern: "Walls" } });
    const call: PermissionCall = { toolId: "mcp__purge", risk: "write", args: { categories: ["Walls", "walls"] } };
    expect(decideAsk({ ...call, toolId: "revit__purge" }, settings([walls])).decision).toBe("deny");
    expect(decideAsk({ ...call, toolId: "revit__purge", args: { categories: ["Walls", "Doors"] } }, settings([walls])).decision).toBe("ask");
    expect(globMatch("**/*.{yml,yaml}", "a.yaml")).toBe(true);
    expect(globMatch("**/*.{yml,yaml}", "x/y/a.yml")).toBe(true);
    expect(globMatch("*.json", "x/a.json")).toBe(false);
  });

  it("the destructive guard: only an explicit rule the user made in Settings auto-approves destructive", () => {
    const del: PermissionCall = { toolId: "mcp__delete_elements", server: "mcp", name: "delete_elements", risk: "destructive", conversationId: "c1" };
    expect(decideAsk(del, settings([])).decision).toBe("ask");
    // A wildcard, a class rule for another class, an "any tool" rule or an approval-card rule never does.
    for (const r of [
      rule({ effect: "allow", scope: "global", tool: "mcp__*" }),
      rule({ effect: "allow", scope: "global", tool: "*" }),
      rule({ effect: "allow", scope: "chat", conversationId: "c1", tool: "mcp__delete_elements", source: "prompt" }),
    ]) expect(decideAsk(del, settings([r]))).toMatchObject({ decision: "ask", source: "guard" });
    // Explicit: the exact tool, or the class destructive, made by the user.
    expect(decideAsk(del, settings([rule({ effect: "allow", scope: "global", tool: "mcp__delete_elements" })])).decision).toBe("allow");
    expect(decideAsk(del, settings([rule({ effect: "allow", scope: "global", risk: "destructive" })])).decision).toBe("allow");
    // Auto's hard list (2026-12-11): destructive still asks, as in Ask, and in Accept edits.
    for (const mode of ["auto", "accept-edits"] as const) {
      expect(decidePermission(del, settings([], { mode }))).toMatchObject({ decision: "ask" });
      expect(decidePermission(del, settings([rule({ effect: "allow", scope: "global", tool: "mcp__delete_elements" })], { mode })).decision).toBe("allow");
    }
  });

  it("modes: Auto runs every call, Accept edits runs edits, a Read-only cap denies; the IT policy caps the mode", () => {
    const undoable = { ...write, undoable: true };
    expect(decideAsk(write, settings([]))).toMatchObject({ decision: "ask", source: "default" });
    const RO = { maxMode: "read-only" } as const;
    expect(decidePermission({ ...write, risk: "read" }, settings([]), RO).decision).toBe("allow");
    const ro = decidePermission(write, settings([rule({ effect: "allow", scope: "chat", conversationId: "c1", tool: "files__write" })], { chatModes: { c1: "auto" } }), RO);
    expect(ro).toMatchObject({ decision: "deny", source: "mode" });
    // The default for every chat is Auto.
    expect(decidePermission(undoable, settings([]))).toMatchObject({ decision: "allow", auto: true });
    // No undo snapshot, outside the project, execute and network all run; destructive is on the hard list.
    expect(decidePermission(write, settings([], { mode: "auto" })).decision).toBe("allow");
    expect(decidePermission({ ...undoable, inProject: false }, settings([], { mode: "auto" })).decision).toBe("allow");
    for (const risk of ["execute", "network"] as const) expect(decidePermission({ ...undoable, risk }, settings([], { mode: "auto" })).decision).toBe("allow");
    expect(decidePermission({ ...undoable, risk: "destructive" }, settings([], { mode: "auto" })).decision).toBe("ask");
    // Accept edits: the edit runs; outside the project, execute and network ask.
    const accept = settings([], { chatModes: { c1: "accept-edits" } });
    expect(decidePermission({ ...undoable, writesFiles: true }, accept)).toMatchObject({ decision: "allow", auto: true });
    expect(decidePermission({ ...undoable, writesFiles: true, inProject: false }, accept).decision).toBe("ask");
    for (const risk of ["execute", "network", "destructive"] as const) expect(decidePermission({ ...undoable, risk }, accept).decision).toBe("ask");
    // Hook for an IT policy: no mode looser than its cap.
    expect(capMode("auto", { maxMode: "ask" })).toBe("ask");
    expect(capMode("auto", { maxMode: "accept-edits" })).toBe("accept-edits");
    expect(decidePermission(undoable, settings([], { mode: "auto" }), { maxMode: "ask" }).decision).toBe("ask");
    expect(decidePermission(undoable, settings([], { mode: "auto" }), { maxMode: "read-only" }).decision).toBe("deny");
    expect(decidePermission({ ...undoable, risk: "execute" }, settings([], { mode: "auto" }), { maxMode: "accept-edits" }).decision).toBe("ask");
  });

  it("staged and self-approving tools do not ask, but a deny rule still stops them", () => {
    const staged = { ...write, staged: true };
    expect(decideAsk(staged, settings([rule({ effect: "ask", scope: "global", tool: "files__write" })])).decision).toBe("allow");
    expect(decideAsk(staged, settings([rule({ effect: "deny", scope: "global", tool: "files__write" })])).decision).toBe("deny");
    // Staged Python code (question 10) still runs to preview it: it asks first, and a rule naming the tool can allow the dry run.
    const code: PermissionCall = { toolId: "revit__send_code_to_revit", server: "revit", name: "send_code_to_revit", risk: "execute", staged: true, args: { code: "x" }, conversationId: "c1" };
    expect(decideAsk(code, settings([]))).toMatchObject({ decision: "ask", reason: expect.stringMatching(/before the dry run/) });
    expect(decideAsk(code, settings([rule({ effect: "allow", scope: "global", tool: "revit__send_code_to_revit" })])).decision).toBe("allow");
    expect(decideAsk(code, settings([rule({ effect: "deny", scope: "global", tool: "revit__*" })])).decision).toBe("deny");
    const hub: PermissionCall = { toolId: "hub__agent_delegate", risk: "execute", selfApproval: true, conversationId: "c1" };
    expect(decideAsk(hub, settings([])).decision).toBe("allow");
    expect(decidePermission(hub, settings([]), { maxMode: "read-only" }).decision).toBe("allow");
    expect(decideAsk(hub, settings([rule({ effect: "deny", scope: "global", tool: "hub__*" })])).decision).toBe("deny");
  });

  it("approval-card answers store rules; destructive, execute and phones never store a project rule", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-perm-"));
    const file = join(dir, "permissions.json");
    const e = new PermissionEngine({ file });
    const a = e.ask("c1", "files__write", undefined, { projectId: "p1", risk: "write" });
    e.respond(a.requestId, "allow_project");
    expect(await a.decision).toBe("allow_project");
    expect(e.rules()).toMatchObject([{ effect: "allow", scope: "project", projectId: "p1", tool: "files__write", source: "prompt" }]);
    const b = e.ask("c1", "mcp__delete", undefined, { projectId: "p1", risk: "destructive" });
    e.respond(b.requestId, "allow_conversation");
    expect(await b.decision).toBe("allow_once");
    const c = e.ask("c1", "mcp__fetch", undefined, { projectId: "p1", risk: "network" });
    e.respond(c.requestId, "allow_project", "device");
    expect(await c.decision).toBe("allow_once");
    expect(e.rules()).toHaveLength(1);
    // Saved as JSON in the data folder and read back at start.
    e.setMode("accept-edits", "c9");
    const again = new PermissionEngine({ file });
    expect(again.rules()).toHaveLength(1);
    expect(again.mode("c9")).toBe("accept-edits");
    expect(JSON.parse(readFileSync(file, "utf8")).version).toBe(1);
    // A user edit makes it the user's rule.
    const id = again.rules()[0]!.id;
    expect(again.updateRule(id, { effect: "deny", scope: "global", tool: "files__write" })).toMatchObject({ source: "user", effect: "deny" });
    expect(() => again.addRule({ effect: "allow", scope: "global" } as never)).toThrow(/tool or a risk class/);
    expect(again.deleteRule(id)).toBe(true);
    expect(again.rules()).toHaveLength(0);
  });

  it("a policy file caps the modes the user can pick; a broken one is read-only", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-pol-"));
    writeFileSync(join(dir, "policy.json"), JSON.stringify({ maxMode: "ask" }));
    const e = new PermissionEngine({ policyFile: join(dir, "policy.json") });
    expect(e.policy.maxMode).toBe("ask");
    expect(() => e.setMode("auto")).toThrow(/IT policy/);
    expect(() => e.setMode("accept-edits")).toThrow(/IT policy/);
    // Every chat runs at the policy's level, whatever the user picked before.
    expect(e.mode("c1")).toBe("ask");
    writeFileSync(join(dir, "broken.json"), "{");
    expect(new PermissionEngine({ policyFile: join(dir, "broken.json") }).policy.maxMode).toBe("read-only");
    expect(new PermissionEngine({ policyFile: join(dir, "none.json") }).policy).toEqual({});
    expect(existsSync(join(dir, "permissions.json"))).toBe(false);
  });

  it("per-tool choices from Connections → MCP servers (Always allow / Ask / Block) are rules the engine enforces, under the mode and the IT policy", () => {
    const tool = (name: string, risk: PermissionCall["risk"]): PermissionCall => ({ toolId: `git__${name}`, server: "git", name, risk, conversationId: "c1" });
    const status = tool("git_status", "read");
    const commit = tool("git_commit", "write");
    const reset = tool("git_reset", "destructive");
    // Ask (an IT policy cap): every rule counts. In Auto only Block does (below).
    const e = new PermissionEngine({ policy: ASK });
    // Block: a deny rule for every chat that names the tool exactly. The call is refused, with the rule as the reason.
    const block = e.addRule({ effect: "deny", scope: "global", tool: status.toolId });
    expect(e.decide(status)).toMatchObject({ decision: "deny", source: "rule", ruleId: block.id, reason: "Rule: Deny git__git_status everywhere." });
    // Ask on a read tool asks; Always allow on a plain write skips the approval card.
    e.deleteRule(block.id);
    e.addRule({ effect: "ask", scope: "global", tool: status.toolId });
    expect(e.decide(status).decision).toBe("ask");
    e.addRule({ effect: "allow", scope: "global", tool: commit.toolId });
    expect(e.decide(commit)).toMatchObject({ decision: "allow", source: "rule" });
    // No rule: today's defaults (read runs, write asks, destructive asks every time).
    expect(e.decide(tool("git_log", "read")).decision).toBe("allow");
    expect(e.decide(reset)).toMatchObject({ decision: "ask", source: "default" });
    e.addRule({ effect: "deny", scope: "global", tool: reset.toolId });
    expect(e.decide(reset).decision).toBe("deny");
    // Auto (the default) runs past Ask and Always allow, but Block still stops a call.
    e.setPolicy({});
    expect(e.decide(status).decision).toBe("allow");
    expect(e.decide(reset).decision).toBe("deny");
    // Accept edits keeps the user's Ask rules.
    e.setMode("accept-edits", "c1");
    expect(e.decide(status).decision).toBe("ask");
    e.setMode(null, "c1");
    // The IT policy comes before any rule: Read-only denies the allowed write.
    e.setPolicy({ maxMode: "read-only" });
    expect(e.decide(commit)).toMatchObject({ decision: "deny", source: "mode" });
    const capped = new PermissionEngine({ policy: { maxMode: "read-only" } });
    capped.addRule({ effect: "allow", scope: "global", tool: commit.toolId });
    expect(capped.decide(commit)).toMatchObject({ decision: "deny", source: "mode" });
  });
});

describe("risk classes on every tool", () => {
  it("built-in, Revit and Hub tools each declare one of the doc's classes", () => {
    const host = new ToolHost();
    host.add(new FilesServer());
    host.add(new DrawingsServer({} as never));
    host.add(new KnowledgeServer({} as never, {} as never));
    host.add(pinnedSnapshotServer("revit"));
    const all = [...host.list(), ...HUB_TOOL_DEFS.map((t) => ({ ...t, id: `hub__${t.name}`, server: "hub" }))];
    expect(all.length).toBeGreaterThan(25);
    for (const t of all) expect(TOOL_RISKS, t.id).toContain(t.risk);
    const risk = Object.fromEntries(all.map((t) => [t.id, t.risk]));
    expect(risk).toMatchObject({
      files__read: "read", files__write: "write", revit__set_parameter: "write", revit__rename_elements: "write", revit__query_elements: "read", revit__delete_elements: "destructive", revit__send_code_to_revit: "execute", drawings__find: "read", knowledge__search: "read",
      hub__agents_list: "read", hub__agent_delegate: "execute", hub__pipeline_run: "execute", hub__parallel_judge: "execute", hub__group_chat: "execute", hub__handoff: "execute", hub__memory_save: "write", hub__ask_user: "read",
    });
    for (const t of HUB_TOOL_DEFS.filter((x) => x.risk !== "read")) expect(t.selfApproval, t.name).toBe(true);
  });

  it("MCP tools: from annotations, else the conservative default; ACP kinds map too", () => {
    expect(mcpToolRisk(undefined)).toBe("write");
    expect(mcpToolRisk({ readOnlyHint: true })).toBe("read");
    expect(mcpToolRisk({ readOnlyHint: false, destructiveHint: true })).toBe("destructive");
    expect(mcpToolRisk({ openWorldHint: true, destructiveHint: false })).toBe("network");
    expect(mcpToolRisk({ destructiveHint: false })).toBe("write");
    expect(mcpToolRisk({ destructiveHint: true }, "read")).toBe("read");
    expect(["read", "search", "think", "edit", "delete", "execute", "fetch", "other"].map(acpKindRisk)).toEqual(["read", "read", "read", "write", "destructive", "execute", "network", "write"]);
  });
});

/** A model that calls one tool per turn from `calls`, then says done. */
function scripted(calls: { name: string; args: unknown }[]) {
  let n = 0;
  const adapter: ProviderAdapter = {
    kind: "mock",
    listModels: async () => [],
    healthCheck: async () => ({ ok: true }),
    async *chat(_req: ChatRequest) {
      const c = calls[n++];
      if (!c) {
        yield { type: "text_delta", text: "done" };
        yield { type: "finish", reason: "stop" } as StreamEvent;
        return;
      }
      yield { type: "tool_call_start", id: `t${n}`, name: c.name };
      yield { type: "tool_call_end", id: `t${n}`, args: c.args };
      yield { type: "finish", reason: "tool_calls" };
    },
  };
  return adapter;
}

describe("the Runner uses the rules", () => {
  it("records why on each tool call, denies by rule and by a Read-only policy, and stores Allow for this chat", async () => {
    const root = mkdtempSync(join(tmpdir(), "t3-run-"));
    const store = new Store(openDatabase(":memory:"));
    const bus = new EventBus(store);
    const reg = new ProviderRegistry();
    reg.add({ id: "p", kind: "mock", label: "P", credential: "none" }, scripted([
      { name: "files__read", args: { path: "a.txt" } },
      { name: "files__write", args: { path: "notes/a.txt", text: "x" } },
      { name: "files__write", args: { path: "b.txt", text: "y" } },
    ]));
    const tools = new ToolHost();
    tools.add(new FilesServer());
    const permissions = new PermissionEngine({ policy: ASK });
    const project = store.createProject("P", "", root);
    const conv = store.createConversation("C", project.id);
    permissions.addRule({ effect: "deny", scope: "project", projectId: project.id, tool: "files__write", arg: { name: "path", pattern: "notes/**" } });
    const events: BusEvent[] = [];
    bus.subscribe(conv.id, (e) => {
      events.push(e);
      if (e.type === "permission.requested") permissions.respond((e.payload as { requestId: string }).requestId, "allow_conversation");
    });
    const runner = new Runner(store, bus, reg, tools, permissions, {});
    await runner.send({ conversationId: conv.id, accountId: "p", model: "m", text: "go" }).done;
    const calls = events.filter((e) => e.type === "tool.call").map((e) => (e.payload as ToolCallPayload).permission);
    expect(calls.map((c) => c?.decision)).toEqual(["allow", "deny", "ask"]);
    expect(calls[1]!.reason).toMatch(/Deny files__write in this project, path matches notes\/\*\*/);
    const results = events.filter((e) => e.type === "tool.result" || e.type === "tool.error").map((e) => e.payload as ToolResultPayload);
    expect(results[1]!.text).toMatch(/^Not allowed: Rule: Deny files__write/);
    expect(readFileSync(join(root, "b.txt"), "utf8")).toBe("y");
    const asked = events.find((e) => e.type === "permission.requested")!.payload as { reason?: string; risk: string };
    expect(asked).toMatchObject({ risk: "write", reason: "Writes ask first." });
    expect(permissions.rules().filter((r) => r.scope === "chat")).toMatchObject([{ conversationId: conv.id, tool: "files__write", source: "prompt" }]);

    // A Read-only policy: writes are denied without asking.
    permissions.setPolicy({ maxMode: "read-only" });
    expect(permissions.decide({ toolId: "files__write", risk: "write", conversationId: conv.id }).decision).toBe("deny");
  });
});

describe("permission ask with a cancelled run (P1)", () => {
  it("denies at once when the signal is already aborted, and leaves nothing pending", async () => {
    const engine = new PermissionEngine({});
    const ac = new AbortController();
    ac.abort();
    const { requestId, decision } = engine.ask("c1", "files__write", ac.signal);
    expect(await Promise.race([decision, new Promise((r) => setTimeout(() => r("hung"), 200))])).toBe("deny");
    expect(engine.respond(requestId, "allow_once")).toBe(false);
  });
});
