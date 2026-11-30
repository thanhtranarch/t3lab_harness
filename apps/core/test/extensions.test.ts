import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionInput } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { USER_ONLY_METHODS } from "../src/api/server.js";
import { ExtensionStore } from "../src/tools/extensions.js";
import { ToolHost } from "../src/tools/host.js";

const demo = fileURLToPath(new URL("./fixtures/demo-mcp-server.mjs", import.meta.url));
const input = (patch: Partial<ExtensionInput> = {}): ExtensionInput => ({
  id: "my-revit", label: "My Revit MCP", host: "revit", command: process.execPath, args: [demo], env: {}, readTools: [], ...patch,
});

describe("Extensions", () => {
  it("tests a server without saving it: lists its tools with their risk, then stops it", async () => {
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file: null, reservedIds: () => [] });
    const r = await ext.test(input());
    expect(r.ok).toBe(true);
    expect(r.tools.map((t) => [t.name, t.risk])).toEqual([["get_value", "read"], ["set_value", "write"]]);
    expect(tools.serverInfo()).toEqual([]);
    expect(ext.list()).toEqual([]);
  });

  it("reports a command that fails, and one that never answers within the time limit", async () => {
    const ext = new ExtensionStore({ tools: new ToolHost(), file: null, reservedIds: () => [], testTimeoutMs: 1500 });
    const bad = await ext.test(input({ command: join(tmpdir(), "no-such-program-t3") }));
    expect(bad.ok).toBe(false);
    expect(bad.error).toBeTruthy();
    const silent = await ext.test(input({ args: ["-e", "setInterval(() => {}, 1000)"] }));
    expect(silent).toMatchObject({ ok: false, error: expect.stringMatching(/did not answer within 2 s/) });
  }, 20_000);

  it("saves, starts, trusts the ticked tools, keeps the file private, restarts and removes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3-ext-"));
    const file = join(dir, "extensions.json");
    const tools = new ToolHost();
    const ext = new ExtensionStore({ tools, file, reservedIds: () => [] });
    const saved = await ext.save(input({ readTools: ["set_value"] }));
    expect(saved).toMatchObject({ id: "my-revit", host: "revit", status: "ready", toolCount: 2 });
    expect(tools.list().find((t) => t.id === "my-revit__set_value")?.risk).toBe("read");
    expect(JSON.parse(readFileSync(file, "utf8")).extensions[0]).toMatchObject({ id: "my-revit", readTools: ["set_value"] });
    if (process.platform !== "win32") expect(statSync(file).mode & 0o077).toBe(0);
    expect(ext.agentServers()).toEqual([expect.objectContaining({ id: "my-revit", command: process.execPath, trustedReadTools: ["set_value"] })]);

    // A new Core reads the file and starts it with the others.
    const tools2 = new ToolHost();
    const ext2 = new ExtensionStore({ tools: tools2, file, reservedIds: () => [] });
    ext2.load();
    await tools2.startAll();
    expect(ext2.list()).toMatchObject([{ id: "my-revit", status: "ready", toolCount: 2 }]);
    await tools2.stopAll();

    expect((await ext.restart("my-revit")).status).toBe("ready");
    await ext.remove("my-revit");
    expect(tools.serverInfo()).toEqual([]);
    expect(JSON.parse(readFileSync(file, "utf8")).extensions).toEqual([]);
  }, 30_000);

  it("refuses ids that mcp.json or the catalogue use, and unknown ids", async () => {
    const ext = new ExtensionStore({ tools: new ToolHost(), file: null, reservedIds: () => ["t3lab-revit-mcp"] });
    await expect(ext.save(input({ id: "t3lab-revit-mcp" }))).rejects.toThrow(/already used/);
    await expect(ext.remove("nope")).rejects.toThrow(/No extension/);
  });

  it("only the desktop app may manage extensions", () => {
    for (const m of ["extensions.list", "extensions.parse", "extensions.test", "extensions.save", "extensions.remove", "extensions.restart"] as const) expect(USER_ONLY_METHODS.has(m)).toBe(true);
  });
});
