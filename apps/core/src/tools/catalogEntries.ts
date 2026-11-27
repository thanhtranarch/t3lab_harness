/**
 * Built-in MCP catalogue entries (docs/architecture.md 6.2). Plain data: one generic
 * manager (mcpCatalog.ts) reads them, there is no code per server.
 */
export interface CatalogEntry {
  /** MCP server id: the name the server's own installer registers in AI apps. */
  id: string;
  name: string;
  publisher: string;
  description: string;
  needs: string;
  /** Operating systems the server runs on. */
  platforms: NodeJS.Platform[];
  repoUrl: string;
  /** From the server's README. Shown with a Copy button; the app never runs it. */
  install: { command: string; note?: string };
  /** Where the installer puts the bridge, as path parts under %APPDATA%. */
  bridge: string[];
  /** Python to look for, in order: a file under %APPDATA%, or a program on PATH (with fixed leading args). */
  python: ({ appData: string[] } | { program: string; args?: string[] })[];
  /** Arguments after the Python command; "{bridge}" is the bridge path. */
  args: string[];
}

export const T3LAB_CATALOG: CatalogEntry[] = [
  {
    id: "t3lab-revit-mcp",
    name: "T3Lab Revit MCP",
    publisher: "T3Lab",
    description: "Reads and edits the model open in Revit: query elements, views, sheets, schedules, parameters, exports.",
    needs: "Revit 2022–2027 with the T3Lab Revit MCP add-in",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-revit",
    install: {
      command: "irm https://raw.githubusercontent.com/thanhtranarch/t3lab_revitmcp/main/install.ps1 | iex",
      note: "Run in PowerShell, then restart Revit. It installs the add-in, the bridge and Python if needed.",
    },
    bridge: ["T3LabRevitMCP", "bridge.py"],
    python: [{ appData: ["T3LabRevitMCP", "python", "python.exe"] }, { program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
  {
    id: "t3lab-autocad",
    name: "T3Lab CAD MCP",
    publisher: "T3Lab",
    description: "Reads, measures and edits the drawing open in AutoCAD or Civil 3D: entities, layers, blocks, layouts, PDF export.",
    needs: "AutoCAD or Civil 3D 2022–2027 with the T3Lab CAD add-in",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/t3lab_mcp-cad",
    install: {
      command: "powershell -ExecutionPolicy Bypass -File scripts/install.ps1",
      note: "Run in a copy of the repo (needs .NET SDK 10 and Python 3), then restart AutoCAD. Or in Revit with T3Lab Revit MCP: T3Lab › MCP Control › Connect › AutoCAD.",
    },
    bridge: ["T3LabCAD", "bridge.py"],
    python: [{ program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
];
