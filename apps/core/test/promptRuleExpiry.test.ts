// Question 24: rules made from the approval card count for 30 days, and for an add-in tool only
// while the same add-in version runs.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROMPT_RULE_DAYS, ruleOff, type PermissionCall } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { addinVersionOf } from "../src/app.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { ToolHost } from "../src/tools/host.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-11T00:00:00Z");
/** Ask, where a write asks until a rule allows it: an IT policy cap now (a user picks Accept edits or Auto). */
const ASK = { maxMode: "ask" as const };
const write = (toolId: string, server: string): PermissionCall => ({ toolId, server, name: toolId.split("__")[1]!, risk: "write", conversationId: "c1" });

/** Answers "Allow for this chat" on a card for the tool. */
function allowForChat(pe: PermissionEngine, toolId: string): void {
  const { requestId } = pe.ask("c1", toolId, undefined, { risk: "write" });
  pe.respond(requestId, "allow_conversation");
}

describe("approval-card rules expire (question 24)", () => {
  it("a card rule counts for 30 days, then the tool asks again; a rule made in Settings does not expire", () => {
    let now = T0;
    const pe = new PermissionEngine({ now: () => now, policy: ASK });
    allowForChat(pe, "files__write");
    const [rule] = pe.rules();
    expect(rule).toMatchObject({ source: "prompt", createdAt: new Date(T0).toISOString(), expiresAt: new Date(T0 + PROMPT_RULE_DAYS * DAY).toISOString() });
    expect(rule!.addinVersion).toBeUndefined();
    expect(pe.decide(write("files__write", "files")).decision).toBe("allow");

    now = T0 + PROMPT_RULE_DAYS * DAY - 1;
    expect(pe.decide(write("files__write", "files")).decision).toBe("allow");
    now = T0 + PROMPT_RULE_DAYS * DAY;
    expect(pe.decide(write("files__write", "files")).decision).toBe("ask");
    expect(pe.rules()[0]).toMatchObject({ off: "expired" });

    const user = pe.addRule({ effect: "allow", scope: "chat", conversationId: "c1", tool: "files__write" });
    expect(user.expiresAt).toBeUndefined();
    now = T0 + 400 * DAY;
    expect(pe.decide(write("files__write", "files")).decision).toBe("allow");
  });

  it("an expired card rule is dropped when a new one is stored; editing a card rule in Settings makes it the user's, with no end", () => {
    let now = T0;
    const pe = new PermissionEngine({ now: () => now, policy: ASK });
    allowForChat(pe, "files__write");
    now = T0 + 31 * DAY;
    allowForChat(pe, "files__move");
    expect(pe.rules().map((r) => r.tool)).toEqual(["files__move"]);
    const id = pe.rules()[0]!.id;
    const edited = pe.updateRule(id, { effect: "allow", scope: "chat", conversationId: "c1", tool: "files__move" });
    expect(edited).toMatchObject({ source: "user" });
    expect(edited.expiresAt).toBeUndefined();
  });

  it("a card rule for an add-in tool keeps the add-in version and stops counting when it changes or the add-in is not running", () => {
    let version: string | undefined = "1.4.2";
    const pe = new PermissionEngine({ now: () => T0, policy: ASK, addinVersion: (tool) => (tool.startsWith("revit__") ? version : undefined) });
    allowForChat(pe, "revit__set_parameter");
    expect(pe.rules()[0]).toMatchObject({ addinVersion: "1.4.2" });
    expect(pe.decide(write("revit__set_parameter", "revit")).decision).toBe("allow");
    version = "1.5.0";
    expect(pe.decide(write("revit__set_parameter", "revit")).decision).toBe("ask");
    expect(pe.rules()[0]).toMatchObject({ off: "addin_changed" });
    version = undefined;
    expect(pe.decide(write("revit__set_parameter", "revit")).decision).toBe("ask");
    expect(pe.rules()[0]).toMatchObject({ off: "addin_unknown" });
    version = "1.4.2";
    expect(pe.decide(write("revit__set_parameter", "revit")).decision).toBe("allow");
    expect(pe.rules()[0]!.off).toBeUndefined();
  });

  it("card rules stored before this change count 30 days from when they were made; the computed `off` is never stored", () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-perm-"));
    const file = join(dir, "permissions.json");
    writeFileSync(file, JSON.stringify({
      version: 1, mode: "ask", chatModes: {}, projectModes: {}, rules: [
        { id: "old", effect: "allow", scope: "chat", conversationId: "c1", tool: "files__write", source: "prompt", createdAt: new Date(T0 - 40 * DAY).toISOString() },
        { id: "recent", effect: "allow", scope: "chat", conversationId: "c1", tool: "files__move", source: "prompt", createdAt: new Date(T0 - 5 * DAY).toISOString(), off: "expired" },
        { id: "mine", effect: "allow", scope: "chat", conversationId: "c1", tool: "files__copy", source: "user", createdAt: new Date(T0 - 400 * DAY).toISOString(), expiresAt: new Date(T0 - DAY).toISOString() },
      ],
    }));
    const pe = new PermissionEngine({ file, now: () => T0 });
    expect(pe.rules().map((r) => [r.id, r.off])).toEqual([["old", "expired"], ["recent", undefined], ["mine", undefined]]);
    expect(pe.rules().find((r) => r.id === "recent")!.expiresAt).toBe(new Date(T0 + 25 * DAY).toISOString());
    // A rule made in Settings has no end, even if the file says otherwise.
    expect(pe.rules().find((r) => r.id === "mine")!.expiresAt).toBeUndefined();
    allowForChat(pe, "files__rename");
    const stored = JSON.parse(readFileSync(file, "utf8")) as { rules: Record<string, unknown>[] };
    expect(stored.rules.map((r) => r.id)).toEqual(["recent", "mine", expect.any(String)]);
    expect(stored.rules.some((r) => "off" in r)).toBe(false);
  });

  it("ruleOff on its own", () => {
    const base = { id: "r", effect: "allow" as const, scope: "global" as const, tool: "revit__x", source: "prompt" as const, createdAt: "" };
    expect(ruleOff(base, T0)).toBeUndefined();
    expect(ruleOff({ ...base, expiresAt: new Date(T0).toISOString() }, T0)).toBe("expired");
    expect(ruleOff({ ...base, addinVersion: "1" }, T0)).toBe("addin_unknown");
    expect(ruleOff({ ...base, addinVersion: "1" }, T0, () => "1")).toBeUndefined();
  });
});

describe("addinVersionOf", () => {
  it("gives the versions of the running supported add-ins of the tool's app, sorted; none for other tools or when none runs", () => {
    const tools = new ToolHost();
    const instances = [
      { port: 1, version: "1.5.0", protocol: 1, supported: true },
      { port: 2, version: "1.4.2", protocol: 1, supported: true },
      { port: 3, version: "0.9.0", protocol: 0, supported: false },
      { port: 4, version: "1.5.0", protocol: 1, supported: true },
    ];
    const server = new HostToolServer({ id: "revit", spec: { app: "Revit" }, scan: async () => instances } as never, { cacheFile: null, pollMs: 0 });
    (server as unknown as { instances: unknown[] }).instances = instances;
    tools.add(server);
    expect(addinVersionOf(tools, "revit__set_parameter")).toBe("1.4.2, 1.5.0");
    expect(addinVersionOf(tools, "revit__*")).toBe("1.4.2, 1.5.0");
    expect(addinVersionOf(tools, "files__write")).toBeUndefined();
    expect(addinVersionOf(tools, "autocad__draw")).toBeUndefined();
    (server as unknown as { instances: unknown[] }).instances = [];
    expect(addinVersionOf(tools, "revit__set_parameter")).toBeUndefined();
  });
});
