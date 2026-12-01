import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { McpClients, removeToml, setToml, targetFor } from "../src/clients/mcpClients.js";

const entry = (client: string) => ({ command: "/app/node", args: ["/app/cli/t3lab.mjs", "mcp"], env: { T3_MCP_CLIENT: client, T3_DATA_DIR: "/data" } });

function setup(withEntry = true) {
  const home = mkdtempSync(join(tmpdir(), "t3-mcp-home-"));
  const c = new McpClients({ home, env: {}, platform: "linux", entry: (n) => (withEntry ? entry(n) : undefined) });
  return { home, c };
}

describe("Connect other apps (MCP config files)", () => {
  it("Claude Desktop: adds t3lab and keeps the user's other servers and settings; disconnect removes only t3lab", () => {
    const { home, c } = setup();
    const file = join(home, ".config", "Claude", "claude_desktop_config.json");
    mkdirSync(join(home, ".config", "Claude"), { recursive: true });
    writeFileSync(file, JSON.stringify({ theme: "dark", mcpServers: { other: { command: "x" } } }));
    expect(c.info("claude-desktop")).toMatchObject({ found: true, connected: false });
    expect(c.connect("claude-desktop")).toMatchObject({ connected: true, configPath: file });
    const doc = JSON.parse(readFileSync(file, "utf8"));
    expect(doc.theme).toBe("dark");
    expect(doc.mcpServers.other).toEqual({ command: "x" });
    expect(doc.mcpServers.t3lab).toEqual(entry("Claude Desktop"));
    expect(c.disconnect("claude-desktop").connected).toBe(false);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ theme: "dark", mcpServers: { other: { command: "x" } } });
  });

  it("creates the file when the app has none yet; Claude Code uses ~/.claude.json", () => {
    const { home, c } = setup();
    expect(c.info("antigravity").found).toBe(false);
    c.connect("antigravity");
    expect(JSON.parse(readFileSync(join(home, ".gemini", "antigravity", "mcp_config.json"), "utf8")).mcpServers.t3lab.env.T3_MCP_CLIENT).toBe("Antigravity");
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ numStartups: 3, projects: { "/p": {} } }));
    c.connect("claude-code");
    const doc = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
    expect(doc).toMatchObject({ numStartups: 3, projects: { "/p": {} } });
    expect(doc.mcpServers.t3lab.args).toEqual(["/app/cli/t3lab.mjs", "mcp"]);
  });

  it("never overwrites a file that is not valid JSON", () => {
    const { home, c } = setup();
    const file = join(home, ".cursor", "mcp.json");
    mkdirSync(join(home, ".cursor"), { recursive: true });
    writeFileSync(file, "{ broken");
    expect(c.info("cursor").error).toMatch(/not valid JSON/);
    expect(() => c.connect("cursor")).toThrow(/not valid JSON/);
    expect(readFileSync(file, "utf8")).toBe("{ broken");
  });

  it("Codex: one [mcp_servers.t3lab] table, replaced on reconnect; other tables and comments stay", () => {
    const { home, c } = setup();
    const file = join(home, ".codex", "config.toml");
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(file, '# my settings\nmodel_reasoning_effort = "high"\n\n[mcp_servers.t3lab]\ncommand = "old"\n\n[mcp_servers.t3lab.env]\nA = "1"\n\n[mcp_servers.other]\ncommand = "x"\n');
    c.connect("codex");
    c.connect("codex");
    const text = readFileSync(file, "utf8");
    expect(text.match(/\[mcp_servers\.t3lab\]/g)).toHaveLength(1);
    expect(text).not.toContain('"old"');
    expect(text).not.toContain("[mcp_servers.t3lab.env]");
    expect(text).toContain("# my settings");
    expect(text).toContain('[mcp_servers.other]\ncommand = "x"');
    expect(text).toContain('args = ["/app/cli/t3lab.mjs", "mcp"]');
    expect(text).toContain('env = { T3_MCP_CLIENT = "Codex", T3_DATA_DIR = "/data" }');
    expect(c.info("codex").connected).toBe(true);
    c.disconnect("codex");
    expect(readFileSync(file, "utf8")).not.toContain("t3lab");
  });

  it("Windows paths are valid TOML strings, and the app folders follow each OS", () => {
    expect(setToml(undefined, { command: "C:\\T3Lab\\node.exe", args: [], env: {} })).toContain('command = "C:\\\\T3Lab\\\\node.exe"');
    expect(removeToml("[a]\nx = 1\n")).toBe("[a]\nx = 1\n");
    expect(targetFor("claude-desktop", { home: "C:\\Users\\u", env: { APPDATA: "C:\\Users\\u\\AppData\\Roaming" }, platform: "win32" }).file).toContain("Claude");
    expect(targetFor("claude-desktop", { home: "/Users/u", env: {}, platform: "darwin" }).file).toBe("/Users/u/Library/Application Support/Claude/claude_desktop_config.json");
    expect(targetFor("codex", { home: "/h", env: { CODEX_HOME: "/c" }, platform: "linux" }).file).toBe("/c/config.toml");
  });

  it("each app gets the entry in its own shape: VS Code `servers` with type stdio, OpenCode `mcp` with one command list, Copilot CLI with every tool", () => {
    const { home, c } = setup();
    c.connect("vscode");
    expect(JSON.parse(readFileSync(join(home, ".config", "Code", "User", "mcp.json"), "utf8")).servers.t3lab).toEqual({ type: "stdio", ...entry("VS Code (Copilot)") });
    c.connect("opencode");
    expect(JSON.parse(readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8")).mcp.t3lab).toEqual({
      type: "local", command: ["/app/node", "/app/cli/t3lab.mjs", "mcp"], environment: { T3_MCP_CLIENT: "OpenCode", T3_DATA_DIR: "/data" }, enabled: true,
    });
    c.connect("copilot-cli");
    expect(JSON.parse(readFileSync(join(home, ".copilot", "mcp-config.json"), "utf8")).mcpServers.t3lab).toMatchObject({ type: "local", command: "/app/node", tools: ["*"] });
    for (const id of ["vscode", "opencode", "copilot-cli"] as const) {
      expect(c.info(id).connected).toBe(true);
      expect(c.disconnect(id).connected).toBe(false);
    }
  });

  it("every app has a config file, and Connect works for each", () => {
    const { c } = setup();
    for (const a of c.list()) {
      expect(a.configPath).toBeTruthy();
      expect(c.connect(a.id).connected, a.id).toBe(true);
    }
    // Gemini CLI and Antigravity share ~/.gemini but not a file.
    expect(targetFor("gemini-cli", { home: "/h", env: {}, platform: "linux" }).file).not.toBe(targetFor("antigravity", { home: "/h", env: {}, platform: "linux" }).file);
  });

  it("a build without the CLI says so instead of writing a broken entry", () => {
    const { home, c } = setup(false);
    expect(() => c.connect("codex")).toThrow(/no t3lab command/);
    expect(c.info("codex").connected).toBe(false);
    void home;
  });
});
