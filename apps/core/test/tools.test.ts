import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadMcpConfig } from "../src/tools/config.js";
import { FilesServer, insideRoot } from "../src/tools/files.js";
import { ToolHost, toolId } from "../src/tools/host.js";
import { McpStdioServer } from "../src/tools/mcp.js";
import { PermissionEngine } from "../src/tools/permissions.js";

const root = mkdtempSync(join(tmpdir(), "t3-files-"));
mkdirSync(join(root, "Sheets"));
writeFileSync(join(root, "Sheets", "M-L3-101 notes.txt"), "Corridor clear height 2.6 m");
writeFileSync(join(root, "model.rvt"), Buffer.from([0, 1, 2, 3]));
const ctx = { conversationId: "c", rootFolder: root };

describe("Files tools", () => {
  const files = new FilesServer();

  it("refuses paths outside the project folder", () => {
    expect(() => insideRoot(root, "../secret.txt")).toThrow(/outside/);
    expect(() => insideRoot(root, "/etc/passwd")).toThrow(/outside/);
    expect(insideRoot(root, "Sheets/a.txt")).toBe(join(root, "Sheets", "a.txt"));
  });

  it("lists, reads and finds", async () => {
    expect((await files.call("list", {}, ctx)).text).toContain("[dir] Sheets");
    expect((await files.call("read", { path: "Sheets/M-L3-101 notes.txt" }, ctx)).text).toBe("Corridor clear height 2.6 m");
    expect((await files.call("find", { text: "m-l3" }, ctx)).text).toBe(join("Sheets", "M-L3-101 notes.txt"));
  });

  it("does not read binary files as text", async () => {
    const r = await files.call("read", { path: "model.rvt" }, ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/binary/);
  });

  it("writes inside the folder, and the write tool is marked as a write", async () => {
    expect(files.listTools().find((t) => t.name === "write")?.risk).toBe("write");
    const r = await files.call("write", { path: "Reports/clash.md", text: "14 clashes" }, ctx);
    expect(r.isError).toBe(false);
    expect(readFileSync(join(root, "Reports", "clash.md"), "utf8")).toBe("14 clashes");
    expect((await files.call("write", { path: "../x.md", text: "no" }, ctx)).isError).toBe(true);
  });

  it("asks for a project folder when none is set", async () => {
    expect((await files.call("list", {}, { conversationId: "c", rootFolder: null })).text).toMatch(/No project folder/);
  });
});

describe("ToolHost", () => {
  it("gives every tool a model-safe unique name", () => {
    expect(toolId("revit bridge", "get.elements")).toBe("revit_bridge__get_elements");
    const host = new ToolHost();
    host.add(new FilesServer());
    expect(host.specs().map((s) => s.name)).toEqual(["files__list", "files__read", "files__find", "files__write"]);
  });
});

describe("PermissionEngine", () => {
  const read = { id: "files__read", server: "files", name: "read", description: "", inputSchema: {}, risk: "read" as const };
  const write = { ...read, id: "files__write", name: "write", risk: "write" as const };

  it("never asks for read tools and asks for write tools until allowed for the chat", async () => {
    // Ask (an IT policy cap now; a user picks Accept edits or Auto).
    const p = new PermissionEngine({ policy: { maxMode: "ask" } });
    expect(p.needsAsk("c1", read)).toBe(false);
    expect(p.needsAsk("c1", write)).toBe(true);
    const { requestId, decision } = p.ask("c1", write.id);
    p.respond(requestId, "allow_conversation");
    expect(await decision).toBe("allow_conversation");
    expect(p.needsAsk("c1", write)).toBe(false);
    expect(p.needsAsk("c2", write)).toBe(true);
  });

  it("denies a pending request when the run is cancelled", async () => {
    const p = new PermissionEngine();
    const ac = new AbortController();
    const { decision } = p.ask("c1", write.id, ac.signal);
    ac.abort();
    expect(await decision).toBe("deny");
  });
});

describe("McpStdioServer", () => {
  const fixture = fileURLToPath(new URL("./fixtures/demo-mcp-server.mjs", import.meta.url));
  const server = new McpStdioServer({ id: "demo", label: "Demo", command: process.execPath, args: [fixture] });
  afterAll(() => server.stop());

  it("starts a real MCP server, reads its tools and their risk, and calls them", async () => {
    await server.start();
    expect(server.info()).toMatchObject({ status: "ready", toolCount: 2 });
    const risk = Object.fromEntries(server.listTools().map((t) => [t.name, t.risk]));
    expect(risk).toEqual({ get_value: "read", set_value: "write" });
    expect(await server.call("set_value", { value: "L3" }, ctx)).toEqual({ text: "stored L3", isError: false });
    expect(await server.call("get_value", {}, ctx)).toEqual({ text: "value=L3", isError: false });
  });

  it("reports a server that cannot start instead of crashing", async () => {
    const bad = new McpStdioServer({ id: "bad", command: "definitely-not-a-command-t3" });
    await bad.start();
    expect(bad.info().status).toBe("error");
  });
});

describe("loadMcpConfig", () => {
  it("returns no servers for a missing file and reports a broken one", () => {
    expect(loadMcpConfig(join(root, "none.json"))).toEqual({ servers: [] });
    const bad = join(root, "bad.json");
    writeFileSync(bad, JSON.stringify({ servers: [{ id: "has space", command: "x" }] }));
    expect(loadMcpConfig(bad).error).toMatch(/letters, digits/);
    const good = join(root, "good.json");
    writeFileSync(good, JSON.stringify({ servers: [{ id: "pdf", command: "uvx", args: ["pdf-mcp"] }, { id: "off", command: "x", disabled: true }] }));
    expect(loadMcpConfig(good).servers.map((s) => s.id)).toEqual(["pdf"]);
  });
});
