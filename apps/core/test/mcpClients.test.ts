import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { appInstalled, INSTALLS, lmStudioHome, McpClients, removeToml, setToml, targetFor } from "../src/clients/mcpClients.js";

const entry = (client: string) => ({ command: "/app/node", args: ["/app/cli/t3lab.mjs", "mcp"], env: { T3_MCP_CLIENT: client, T3_DATA_DIR: "/data" } });

function setup(withEntry = true, installed: (id: string) => boolean = () => true) {
  const home = mkdtempSync(join(tmpdir(), "t3-mcp-home-"));
  const c = new McpClients({ home, env: {}, platform: "linux", entry: (n) => (withEntry ? entry(n) : undefined), installed });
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
    expect(c.info("antigravity").connected).toBe(false);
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
    expect(targetFor("claude-desktop", { home: "/Users/u", env: {}, platform: "darwin" }).file).toBe(join("/Users/u", "Library", "Application Support", "Claude", "claude_desktop_config.json"));
    expect(targetFor("codex", { home: "/h", env: { CODEX_HOME: "/c" }, platform: "linux" }).file).toBe(join("/c", "config.toml"));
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

  it("Claude Desktop from the Microsoft Store: its private copy of the config gets the entry too", () => {
    const home = mkdtempSync(join(tmpdir(), "t3-mcp-msix-"));
    const env = { APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local") };
    const c = new McpClients({ home, env, platform: "win32", entry, installed: () => true });
    const shared = join(env.APPDATA, "Claude", "claude_desktop_config.json");
    const store = join(env.LOCALAPPDATA, "Packages", "Claude_pzs8sxrjxfjjc", "LocalCache", "Roaming", "Claude", "claude_desktop_config.json");
    // Only the Store build ran: only its copy is written.
    mkdirSync(dirname(store), { recursive: true });
    expect(c.connect("claude-desktop")).toMatchObject({ connected: true, configPath: store });
    expect(existsSync(shared)).toBe(false);
    // Both folders: an entry in one of them is not "connected" yet; Connect writes both, Disconnect clears both.
    mkdirSync(dirname(shared), { recursive: true });
    expect(c.info("claude-desktop").connected).toBe(false);
    expect(c.connect("claude-desktop").connected).toBe(true);
    for (const f of [shared, store]) expect(JSON.parse(readFileSync(f, "utf8")).mcpServers.t3lab).toEqual(entry("Claude Desktop"));
    c.disconnect("claude-desktop");
    for (const f of [shared, store]) expect(JSON.parse(readFileSync(f, "utf8")).mcpServers).toEqual({});
    // One broken file: nothing is written to the other.
    writeFileSync(store, "{ broken");
    const before = readFileSync(shared, "utf8");
    expect(() => c.connect("claude-desktop")).toThrow(/not valid JSON/);
    expect(readFileSync(shared, "utf8")).toBe(before);
  });

  it("VS Code Insiders, a moved Copilot folder and other Antigravity builds", () => {
    const { home, c } = setup();
    const o = { home, env: {}, platform: "linux" as const };
    mkdirSync(join(home, ".config", "Code - Insiders", "User"), { recursive: true });
    expect(targetFor("vscode", o).files).toEqual([join(home, ".config", "Code - Insiders", "User", "mcp.json")]);
    mkdirSync(join(home, ".config", "Code", "User"), { recursive: true });
    c.connect("vscode");
    for (const n of ["Code", "Code - Insiders"]) expect(readFileSync(join(home, ".config", n, "User", "mcp.json"), "utf8")).toContain("t3lab");
    expect(targetFor("copilot-cli", { ...o, env: { COPILOT_HOME: "/cp" } }).file).toBe(join("/cp", "mcp-config.json"));
    mkdirSync(join(home, ".antigravity"), { recursive: true });
    expect(targetFor("antigravity", o).file).toBe(join(home, ".antigravity", "mcp_config.json"));
  });

  it("keeps the file as it was in .t3lab.bak", () => {
    const { home, c } = setup();
    const file = join(home, ".cursor", "mcp.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '{"mcpServers":{"other":{"command":"x"}}}');
    c.connect("cursor");
    expect(readFileSync(`${file}.t3lab.bak`, "utf8")).toBe('{"mcpServers":{"other":{"command":"x"}}}');
    // Connecting again changes nothing, so the copy from before the first Connect stays.
    c.connect("cursor");
    expect(readFileSync(`${file}.t3lab.bak`, "utf8")).toBe('{"mcpServers":{"other":{"command":"x"}}}');
  });

  it.skipIf(process.platform === "win32")("keeps a linked config a link, and its access rights", () => {
    const { home, c } = setup();
    const real = join(home, "dotfiles.json");
    writeFileSync(real, "{}", { mode: 0o600 });
    symlinkSync(real, join(home, ".claude.json"));
    c.connect("claude-code");
    expect(lstatSync(join(home, ".claude.json")).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toContain("t3lab");
    expect(statSync(real).mode & 0o777).toBe(0o600);
    expect(statSync(`${real}.t3lab.bak`).mode & 0o777).toBe(0o600);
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

  it("offers Connect only for apps that are installed; a leftover entry of a removed app is not 'connected'", () => {
    let present = false;
    const { home, c } = setup(true, () => present);
    // A config folder alone (Antigravity creates ~/.gemini, which Gemini CLI also uses) is not an install.
    mkdirSync(join(home, ".gemini"), { recursive: true });
    expect(c.info("gemini-cli")).toMatchObject({ found: false, connected: false });
    expect(() => c.connect("gemini-cli")).toThrow(/Gemini CLI is not installed on this PC/);
    present = true;
    expect(c.connect("gemini-cli")).toMatchObject({ found: true, connected: true });
    present = false; // uninstalled afterwards: the entry stays in the file, the app is not "connected"
    expect(c.info("gemini-cli")).toMatchObject({ found: false, connected: false, leftover: true });
    expect(c.disconnect("gemini-cli")).toMatchObject({ connected: false });
    expect(c.info("gemini-cli").leftover).toBeUndefined();
  });

  it("finds apps by their program: PATH, install folders, MSIX packages, VS Code extensions", () => {
    const home = mkdtempSync(join(tmpdir(), "t3-mcp-inst-"));
    const local = join(home, "AppData", "Local");
    const bin = join(home, "bin");
    mkdirSync(bin, { recursive: true });
    const env = { LOCALAPPDATA: local, ProgramFiles: join(home, "PF"), PATH: bin, PATHEXT: ".EXE;.CMD" };
    const o = { home, env, platform: "win32" as const };
    for (const id of ["claude-desktop", "codex", "cursor", "gemini-cli", "lm-studio", "cline", "vscode"] as const) expect(appInstalled(id, o), id).toBe(false);
    // npm puts an extensionless sh shim next to the .cmd: only the .cmd counts on Windows.
    writeFileSync(join(bin, "gemini"), "#!/bin/sh\n");
    expect(appInstalled("gemini-cli", o)).toBe(false);
    writeFileSync(join(bin, "gemini.cmd"), "@echo off\r\n");
    expect(appInstalled("gemini-cli", o)).toBe(true);
    mkdirSync(join(local, "Packages", "Claude_pzs8sxrjxfjjc"), { recursive: true });
    mkdirSync(join(local, "Packages", "OpenAI.Codex_2p2nqsd0c76g0"), { recursive: true });
    expect(appInstalled("claude-desktop", o)).toBe(true);
    expect(appInstalled("codex", o)).toBe(true);
    mkdirSync(join(local, "Programs", "LM Studio"), { recursive: true });
    writeFileSync(join(local, "Programs", "LM Studio", "LM Studio.exe"), "");
    expect(appInstalled("lm-studio", o)).toBe(true);
    // Cline needs VS Code and its extension.
    mkdirSync(join(home, ".vscode", "extensions", "saoudrizwan.claude-dev-3.40.0"), { recursive: true });
    expect(appInstalled("cline", o)).toBe(false);
    mkdirSync(join(local, "Programs", "Microsoft VS Code"), { recursive: true });
    writeFileSync(join(local, "Programs", "Microsoft VS Code", "Code.exe"), "");
    expect(appInstalled("vscode", o)).toBe(true);
    expect(appInstalled("cline", o)).toBe(true);
    // Cursor's old ~/.cursor folder is not Cursor.
    mkdirSync(join(home, ".cursor"), { recursive: true });
    expect(appInstalled("cursor", o)).toBe(false);
    // VS Code's bin\copilot-shim\copilot.exe only says the Copilot CLI is missing: it is not the CLI.
    const shim = join(local, "Programs", "Microsoft VS Code", "bin", "copilot-shim");
    mkdirSync(shim, { recursive: true });
    writeFileSync(join(shim, "copilot.exe"), "");
    const withShim = { ...o, env: { ...env, PATH: [bin, shim].join(delimiter) } };
    expect(appInstalled("copilot-cli", withShim)).toBe(false);
    writeFileSync(join(bin, "copilot.cmd"), "@echo off\r\n");
    expect(appInstalled("copilot-cli", withShim)).toBe(true);
    // Every app has at least one way to be found.
    for (const [id, i] of Object.entries(INSTALLS)) expect(Object.keys(i).length, id).toBeGreaterThan(0);
  });

  it("LM Studio follows ~/.lmstudio-home-pointer when the user moved its folder", () => {
    const { home } = setup();
    expect(lmStudioHome(home)).toBe(join(home, ".lmstudio"));
    const moved = join(home, "elsewhere", "lmstudio");
    writeFileSync(join(home, ".lmstudio-home-pointer"), `${moved}\n`);
    expect(targetFor("lm-studio", { home, env: {}, platform: "linux" }).file).toBe(join(moved, "mcp.json"));
    writeFileSync(join(home, ".lmstudio-home-pointer"), "relative/path");
    expect(lmStudioHome(home)).toBe(join(home, ".lmstudio"));
  });

  it("a build without the CLI says so instead of writing a broken entry", () => {
    const { home, c } = setup(false);
    expect(() => c.connect("codex")).toThrow(/no t3lab command/);
    expect(c.info("codex").connected).toBe(false);
    void home;
  });
});
