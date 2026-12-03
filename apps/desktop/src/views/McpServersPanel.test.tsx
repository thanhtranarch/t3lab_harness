import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolPerms, isInstalledEntry } from "./McpCatalogPanel";
import { mcpCounts } from "./McpServersPanel";

describe("MCP servers: Installed and Browse", () => {
  it("puts connected servers, found bridges and installed packages under Installed, the rest under Browse", () => {
    expect(isInstalledEntry({ state: "connected", runtime: "uvx", installed: true })).toBe(true);
    expect(isInstalledEntry({ state: "ready", runtime: "bridge" })).toBe(true);
    expect(isInstalledEntry({ state: "error", runtime: "bridge" })).toBe(true);
    expect(isInstalledEntry({ state: "ready", runtime: "npx", installed: true })).toBe(true);
    expect(isInstalledEntry({ state: "not-installed", runtime: "npx", installed: false })).toBe(false);
    expect(isInstalledEntry({ state: "not-installed", runtime: "bridge" })).toBe(false);
    expect(isInstalledEntry({ state: "unsupported", runtime: "bridge" })).toBe(false);
    // A package whose install failed stays in Browse.
    expect(isInstalledEntry({ state: "error", runtime: "uvx", installed: false })).toBe(false);
  });

  it("counts the user's own servers as installed", () => {
    const catalog = [
      { state: "connected" as const, runtime: "bridge" as const },
      { state: "not-installed" as const, runtime: "uvx" as const },
      { state: "unsupported" as const, runtime: "bridge" as const },
    ];
    expect(mcpCounts(catalog, [{}, {}])).toEqual({ installed: 3, browse: 2 });
    expect(mcpCounts([], [])).toEqual({ installed: 0, browse: 0 });
  });

  it("list a server's tools with whether each runs at once or asks first", () => {
    const html = renderToStaticMarkup(<ToolPerms tools={[
      { id: "git__status", name: "status", risk: "read", description: "Shows the status" },
      { id: "git__commit", name: "commit", risk: "write", description: "Commits" },
    ]} />);
    expect(html).toContain("2 tools");
    expect(html).toMatch(/status<\/span><span class="t3-faint">Runs at once/);
    expect(html).toMatch(/commit<\/span><span class="tool-perms-ask">Asks first/);
    expect(renderToStaticMarkup(<ToolPerms tools={[]} />)).toContain("show here while it is on");
  });
});
