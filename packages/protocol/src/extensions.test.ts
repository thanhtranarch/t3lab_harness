import { describe, expect, it } from "vitest";
import { ExtensionInputSchema, guessHost, parseMcpSnippet, splitCommandLine, toExtensionId } from "./extensions.js";

describe("parseMcpSnippet", () => {
  it("reads a Claude Desktop / Cursor config with several servers", () => {
    const r = parseMcpSnippet(`{
      "mcpServers": {
        "revit-mcp": { "command": "node", "args": ["C:\\\\tools\\\\revit-mcp\\\\build\\\\index.js"] },
        "autocad": { "command": "uvx", "args": ["autocad-mcp==0.3.1"], "env": { "ACAD_PORT": "7000" } },
      }
    }`);
    expect(r.warnings).toEqual([]);
    expect(r.servers).toMatchObject([
      { id: "revit-mcp", host: "revit", command: "node", args: ["C:\\tools\\revit-mcp\\build\\index.js"] },
      { id: "autocad", host: "autocad", command: "uvx", env: { ACAD_PORT: "7000" } },
    ]);
  });

  it("reads VS Code configs and this app's mcp.json", () => {
    expect(parseMcpSnippet('{"servers":{"dwg":{"type":"stdio","command":"python","args":["dwg_server.py"]}}}').servers[0]).toMatchObject({ id: "dwg", host: "autocad" });
    expect(parseMcpSnippet('{"mcp":{"servers":{"x":{"command":"x.exe"}}}}').servers[0]).toMatchObject({ id: "x", host: "other" });
    expect(parseMcpSnippet('{"servers":[{"id":"pyrevit-tools","command":"python","args":["a.py"]}]}').servers[0]).toMatchObject({ id: "pyrevit-tools", host: "revit" });
  });

  it("reads one server object and a plain command line", () => {
    expect(parseMcpSnippet('{"command":"npx","args":["-y","@acme/revit-mcp@1.2.0"]}').servers[0]).toMatchObject({ id: "revit-mcp", host: "revit" });
    expect(parseMcpSnippet('python "C:\\My Tools\\cad bridge.py" --port 8080').servers[0]).toMatchObject({ command: "python", args: ["C:\\My Tools\\cad bridge.py", "--port", "8080"], host: "autocad" });
  });

  it("reads HTTP servers with headers, and reports missing commands and broken JSON instead of guessing", () => {
    const r = parseMcpSnippet('{"mcpServers":{"revit-http":{"url":"http://127.0.0.1:8080/mcp","headers":{"Authorization":"Bearer abc"}},"bad":{"args":[]},"ftp":{"url":"ftp://x"}}}');
    expect(r.servers).toEqual([expect.objectContaining({ id: "revit-http", host: "revit", command: "", url: "http://127.0.0.1:8080/mcp", headers: { Authorization: "Bearer abc" } })]);
    expect(r.warnings.join(" ")).toMatch(/no command/);
    expect(r.warnings.join(" ")).toMatch(/not http or https/);
    expect(parseMcpSnippet("{ nope").warnings[0]).toMatch(/not valid JSON/);
    expect(parseMcpSnippet("  ").servers).toEqual([]);
  });
});

describe("ExtensionInputSchema", () => {
  it("needs a command or a URL, not both", () => {
    const base = { id: "x", label: "X", host: "other" };
    expect(ExtensionInputSchema.safeParse({ ...base, command: "a.exe" }).success).toBe(true);
    expect(ExtensionInputSchema.safeParse({ ...base, url: "http://127.0.0.1:1/mcp" }).success).toBe(true);
    expect(ExtensionInputSchema.safeParse({ ...base }).success).toBe(false);
    expect(ExtensionInputSchema.safeParse({ ...base, command: "a", url: "http://h/mcp" }).success).toBe(false);
    expect(ExtensionInputSchema.safeParse({ ...base, url: "file:///etc/passwd" }).success).toBe(false);
  });
});

describe("helpers", () => {
  it("guesses the host and makes safe ids", () => {
    expect(guessHost("Revit Server")).toBe("revit");
    expect(guessHost("uvx", "civil3d-mcp")).toBe("autocad");
    expect(guessHost("github")).toBe("other");
    expect(toExtensionId("Revit MCP (mine)")).toBe("revit-mcp-mine");
    expect(toExtensionId("Bản vẽ CAD")).toBe("ban-ve-cad");
    expect(toExtensionId("Đường ống")).toBe("duong-ong");
    expect(splitCommandLine(`a "b c" 'd' e`)).toEqual(["a", "b c", "d", "e"]);
  });
});
