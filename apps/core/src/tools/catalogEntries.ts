/**
 * MCP catalogue entries (docs/architecture.md 6.2). Plain data: one generic manager
 * (mcpCatalog.ts) reads them, there is no code per server.
 *
 * - Bridge entries (T3Lab Revit, CAD, SketchUp, Archicad and Tekla MCP, and T3Lab Lite for pyRevit) are installed by their own
 *   installers; the app finds the bridge and a Python and connects. An entry whose repository has no
 *   release yet is marked `planned` (none today).
 * - Package entries run through the bundled runtimes: `uvx` (a PyPI package in a private venv
 *   made by the bundled uv) or `npx` (an npm package installed by the bundled Node's npm). Each
 *   pins the exact version and a hash of the package (the wheel's sha256, or npm's sha512
 *   integrity) and carries a lock file in which every dependency is pinned with a hash too:
 *   requirements with `--hash` lines (`uv pip install --require-hashes`) or a package-lock.json
 *   (`npm ci`). The built-in ones are in catalog/builtin.json; signed files can add more.
 * - Remote entries are a server on the internet that signs the user in with OAuth (CN08): only the
 *   address, nothing typed and nothing installed. They are a catalogue file's `remote` list.
 */
import { z } from "zod";
import builtinCatalog from "./catalog/builtin.json" with { type: "json" };
import { sha256 } from "./catalogSign.js";

interface EntryBase {
  /** MCP server id. For bridge entries, the name the server's own installer registers in AI apps. */
  id: string;
  name: string;
  publisher: string;
  description: string;
  needs: string;
  /** Operating systems the server runs on. */
  platforms: NodeJS.Platform[];
  repoUrl: string;
  trust: "first-party" | "verified" | "community";
  license?: string;
  network: "none" | "localhost" | "internet";
}

export interface BridgeEntry extends EntryBase {
  runtime: { kind: "bridge" };
  /** From the server's README. Shown with a Copy button; the app never runs it. "" while `planned`. */
  install: { command: string; note?: string };
  /**
   * The repository has no release yet: no install command, the note says what is coming. The app
   * still connects a bridge that is already in place (a development build of the add-in).
   */
  planned?: true;
  /** The part inside the host program (extension, add-on) and how the user installs it there. */
  hostPart?: string;
  /** Where the installer puts the bridge, as path parts under %APPDATA%. */
  bridge: string[];
  /** Python to look for, in order: a file under %APPDATA% (with `newestOf`, in the newest version folder there) or %LOCALAPPDATA%, or a program on PATH (with fixed leading args). */
  python: ({ appData: string[] } | { localAppData: string[] } | { newestOf: string[]; file: string[] } | { program: string; args?: string[] })[];
  /** Arguments after the Python command; "{bridge}" is the bridge path. */
  args: string[];
}

const exactVersion = z.string().regex(/^\d+(\.\d+){1,3}([-.+][0-9A-Za-z.-]+)?$/, "an exact version, not a range");
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const lock = z.object({ sha256: sha256Hex, text: z.string().min(1).max(500_000) });

export const PackageEntrySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,62}$/),
    name: z.string().min(1).max(100),
    publisher: z.string().min(1).max(100),
    description: z.string().min(1).max(500),
    needs: z.string().max(300).default(""),
    platforms: z.array(z.enum(["win32", "linux", "darwin"])).min(1),
    repoUrl: z.string().url().startsWith("https://"),
    trust: z.enum(["first-party", "verified", "community"]),
    license: z.string().min(1).max(100),
    network: z.enum(["none", "localhost", "internet"]),
    /** project: runs with the project folder as its working folder ("{project}" in args is that folder). */
    scope: z.enum(["project", "global"]),
    runtime: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("uvx"),
        package: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
        version: exactVersion,
        python: z.string().regex(/^3\.\d{1,2}$/),
        /** The package's own wheel on PyPI. */
        wheel: z.object({ file: z.string().endsWith(".whl"), sha256: sha256Hex }),
        /** Console script the package installs, e.g. mcp-server-fetch. */
        command: z.string().regex(/^[A-Za-z0-9._-]+$/),
        /** requirements.txt with a --hash for every file (uv pip compile --generate-hashes). */
        requirements: lock,
      }),
      z.object({
        kind: z.literal("npx"),
        package: z.string().regex(/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/),
        version: exactVersion,
        /** npm registry integrity of the package tarball. */
        integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]+={0,2}$/),
        /** The bin file inside the package, e.g. dist/index.js. */
        bin: z.string().regex(/^[A-Za-z0-9._/-]+$/).refine((p) => !p.split("/").includes(".."), "no .."),
        /** package-lock.json (npm install --package-lock-only): every package with its integrity. */
        lock,
      }),
    ]),
    /** Arguments; "{project}" is the project folder. */
    args: z.array(z.string().max(500)).max(40).default([]),
    /** Non-secret environment for the server. */
    env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string().max(2000)).default({}),
    /** What was checked, e.g. "PyPI 2026-11-11, MIT, wheel sha256". */
    verified: z.string().max(1000),
  })
  .superRefine((e, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${e.id}: ${message}` });
    const r = e.runtime;
    const text = r.kind === "uvx" ? r.requirements.text : r.lock.text;
    const hash = r.kind === "uvx" ? r.requirements.sha256 : r.lock.sha256;
    if (sha256(text) !== hash) return bad("the lock file does not match its sha256");
    if (e.scope === "global" && e.args.some((a) => a.includes("{project}"))) bad("{project} needs scope project");
    if (r.kind === "uvx") {
      // PyPI names compare without case and with - . _ the same (PEP 503).
      const norm = (n: string) => n.toLowerCase().replace(/[._-]+/g, "-");
      const line = text.split(/\r?\n/).findIndex((l) => {
        const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s;\\]+)/.exec(l);
        return !!m && norm(m[1]!) === norm(r.package) && m[2] === r.version;
      });
      if (line < 0) return bad(`the requirements do not pin ${r.package}==${r.version}`);
      if (!text.includes(`--hash=sha256:${r.wheel.sha256}`)) bad("the requirements do not carry the wheel's sha256");
      // Every requirement line must carry hashes, so uv can install with --require-hashes.
      const reqs = text.split(/\r?\n/).filter((l) => /^[A-Za-z0-9]/.test(l));
      if (reqs.some((l) => !/==/.test(l))) bad("every requirement must be pinned with ==");
      if (!/--hash=sha256:/.test(text)) bad("the requirements have no hashes");
    } else {
      let parsed: { packages?: Record<string, { version?: string; integrity?: string; resolved?: string; link?: boolean }> };
      try {
        parsed = JSON.parse(text) as typeof parsed;
      } catch {
        return bad("the package-lock.json is not JSON");
      }
      const pkgs = parsed.packages ?? {};
      const top = pkgs[`node_modules/${r.package}`];
      if (!top || top.version !== r.version || top.integrity !== r.integrity) return bad(`the package-lock.json does not pin ${r.package}@${r.version} with its integrity`);
      for (const [path, p] of Object.entries(pkgs)) {
        if (!path) continue;
        if (p.link || !p.integrity || !/^sha512-/.test(p.integrity)) bad(`${path} in the package-lock.json has no sha512 integrity`);
        if (p.resolved && !p.resolved.startsWith("https://registry.npmjs.org/")) bad(`${path} is not from registry.npmjs.org`);
      }
    }
  });

export type PackageEntry = z.infer<typeof PackageEntrySchema>;

/** A remote MCP server with an OAuth sign-in (tools/mcpOAuth.ts). No key or secret belongs here. */
export const RemoteEntrySchema = z.object({
  /** At most 40 characters: the Shell keeps a sign-in only under a name that short (secrets.rs, is_mcp_oauth). */
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/),
  name: z.string().min(1).max(100),
  publisher: z.string().min(1).max(100),
  description: z.string().min(1).max(500),
  needs: z.string().max(300).default(""),
  platforms: z.array(z.enum(["win32", "linux", "darwin"])).min(1).default(["win32", "linux", "darwin"]),
  /** The publisher's own page about the server: where the address comes from. */
  repoUrl: z.string().url().startsWith("https://"),
  trust: z.enum(["first-party", "verified", "community"]),
  license: z.string().min(1).max(100).optional(),
  network: z.literal("internet"),
  runtime: z.object({ kind: z.literal("url"), url: z.string().url().startsWith("https://"), oauth: z.literal(true) }),
  /** What was checked, e.g. the page that gives the address and says OAuth, with the date. */
  verified: z.string().min(1).max(1000),
});
export type RemoteEntry = z.infer<typeof RemoteEntrySchema>;
export type CatalogEntry = BridgeEntry | PackageEntry | RemoteEntry;

/** A catalogue file: the built-in one or a signed one in the data folder. */
export const CatalogFileSchema = z.object({
  format: z.literal("t3lab-mcp-catalog"),
  version: z.literal(1),
  /** When it was made (ISO date). */
  issued: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  entries: z.array(PackageEntrySchema).max(200),
  /** Remote servers. Their own list, so an older app still reads the packages of the file. */
  remote: z.array(RemoteEntrySchema).max(200).optional(),
  /**
   * The remote kill switch of docs/architecture.md 4.3 B rule 4: ids of subscription paths that are
   * turned off now (for example "chatgpt-plan"), so T3Lab can stop one quickly if a vendor's terms
   * change. Read only from the built-in file and from signed files whose signature checks out.
   */
  killSwitches: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
});
export type CatalogFile = z.infer<typeof CatalogFileSchema>;

export const isPackageEntry = (e: CatalogEntry): e is PackageEntry => e.runtime.kind === "uvx" || e.runtime.kind === "npx";
export const isRemoteEntry = (e: CatalogEntry): e is RemoteEntry => e.runtime.kind === "url";

/** Packages pinned in an entry's lock file. */
export function lockedPackages(e: PackageEntry): number {
  if (e.runtime.kind === "uvx") return e.runtime.requirements.text.split(/\r?\n/).filter((l) => /^[A-Za-z0-9][^ ]*==/.test(l)).length;
  const p = (JSON.parse(e.runtime.lock.text) as { packages?: Record<string, unknown> }).packages ?? {};
  return Object.keys(p).filter(Boolean).length;
}

/** The common installer of the five T3Lab MCPs (thanhtranarch/t3lab_mcp, installer/), and the embeddable Pythons they set up on a PC without one. */
const T3LAB_PYTHONS = [{ appData: ["T3LabRevit", "python", "python.exe"] }, { localAppData: ["T3LabMCP", "python", "python.exe"] }];
const T3LAB_MCP_INSTALL = "irm https://github.com/thanhtranarch/t3lab_mcp/releases/latest/download/install.ps1 | iex";

export const T3LAB_CATALOG: BridgeEntry[] = [
  {
    id: "t3lab-revit-mcp",
    name: "T3Lab Revit MCP",
    publisher: "T3Lab",
    description: "Reads and edits the model open in Revit: query elements, views, sheets, schedules, parameters, exports.",
    needs: "Revit 2022–2027 with the T3Lab Revit MCP add-in",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/revit",
    trust: "first-party",
    network: "localhost",
    runtime: { kind: "bridge" },
    install: {
      command: T3LAB_MCP_INSTALL,
      note: "Easiest: Connections → Apps & MCP → Install. Or run this in PowerShell: it installs every T3Lab MCP this PC has the app for (and Python if needed) and connects the AI apps. Then restart Revit.",
    },
    // Since 1.1.0 the add-in keeps its bridge in %APPDATA%\T3LabRevit (before: T3LabRevitMCP).
    bridge: ["T3LabRevit", "bridge.py"],
    python: [...T3LAB_PYTHONS, { program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
  {
    id: "t3lab-autocad",
    name: "T3Lab CAD MCP",
    publisher: "T3Lab",
    description: "Reads, measures and edits the drawing open in AutoCAD or Civil 3D: entities, layers, blocks, layouts, PDF export.",
    needs: "AutoCAD or Civil 3D 2022–2027 with the T3Lab CAD add-in",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/autocad",
    trust: "first-party",
    network: "localhost",
    runtime: { kind: "bridge" },
    install: {
      command: T3LAB_MCP_INSTALL,
      note: "Easiest: Connections → Apps & MCP → Install. Or run this in PowerShell: it installs every T3Lab MCP this PC has the app for (and Python if needed) and connects the AI apps. Then restart AutoCAD.",
    },
    bridge: ["T3LabCAD", "bridge.py"],
    python: [...T3LAB_PYTHONS, { program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
  {
    id: "t3lab-sketchup",
    name: "T3Lab SketchUp MCP",
    publisher: "T3Lab",
    description: "Reads and edits the model open in SketchUp: entities, groups and components, tags, materials, scenes.",
    needs: "SketchUp 2021–2026 for Windows with the T3Lab SketchUp extension",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/sketchup",
    trust: "first-party",
    network: "localhost",
    runtime: { kind: "bridge" },
    install: {
      command: T3LAB_MCP_INSTALL,
      note: "Run this in PowerShell: it installs every T3Lab MCP this PC has the app for, without admin rights, and connects the AI apps. Then restart SketchUp. Or install T3LabSketchUp.rbz from the latest release with the Extension Manager (the extension only).",
    },
    hostPart: "A Ruby extension (.rbz) inside SketchUp: Extensions → Extension Manager → Install Extension…, then restart SketchUp. It answers only on 127.0.0.1 and asks for the T3Lab token. While the .rbz is not signed, SketchUp loads it only if the Extension Manager's loading policy allows unsigned extensions.",
    bridge: ["T3LabSketchUp", "bridge.py"],
    python: [...T3LAB_PYTHONS, { program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
  {
    id: "t3lab-archicad",
    name: "T3Lab Archicad MCP",
    publisher: "T3Lab",
    description: "Reads and edits the project open in Archicad through its JSON API and the Tapir add-on: elements, properties, classifications, stories, layouts.",
    needs: "Archicad for Windows with the Tapir add-on (builds for Archicad 25–29) and the T3Lab Archicad bridge",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/archicad",
    trust: "first-party",
    network: "localhost",
    runtime: { kind: "bridge" },
    install: {
      command: T3LAB_MCP_INSTALL,
      note: "Run this in PowerShell: it installs every T3Lab MCP this PC has the app for, without admin rights, and connects the AI apps. Install the Tapir add-on in Archicad yourself (see below).",
    },
    hostPart: "The Tapir add-on (MIT, one build per Archicad version) in Archicad: Options → Add-On Manager, then restart Archicad. The bridge talks to Archicad's JSON API, which answers only on 127.0.0.1 (port 19723 and up), without a sign-in: while Archicad runs, any program on this PC can use it.",
    bridge: ["T3LabArchicad", "bridge.py"],
    python: [...T3LAB_PYTHONS, { program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
  {
    id: "t3lab-tekla",
    name: "T3Lab Tekla MCP",
    publisher: "T3Lab",
    description: "Reads and edits the model open in Tekla Structures: parts, bolts, welds, grids, phases, user properties, reports and drawings list.",
    needs: "Tekla Structures 2023–2026 for Windows and the T3Lab Tekla bridge with its agent",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/t3lab_mcp/tree/main/hosts/tekla",
    trust: "first-party",
    network: "localhost",
    runtime: { kind: "bridge" },
    install: {
      command: T3LAB_MCP_INSTALL,
      note: "Run this in PowerShell: it installs every T3Lab MCP this PC has the app for, without admin rights, and connects the AI apps. No Tekla restart needed.",
    },
    hostPart: "Nothing to install inside Tekla Structures: the Open API works from outside the program. The bridge starts the T3Lab agent (T3LabTekla.exe, one build per Tekla version) next to the open model; it answers only on 127.0.0.1 (ports 48930–48938) and exits when Tekla closes.",
    bridge: ["T3LabTekla", "bridge.py"],
    python: [...T3LAB_PYTHONS, { program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
  {
    id: "t3lab-lite",
    name: "T3Lab Lite (Revit)",
    publisher: "T3Lab",
    description: "The tools of the T3Lab Lite pyRevit extension, the one with the T3Lab Assistant, on the model open in Revit.",
    needs: "Revit 2022–2027 with pyRevit and the T3Lab Lite extension",
    platforms: ["win32"],
    repoUrl: "https://github.com/thanhtranarch/T3LabLite",
    trust: "first-party",
    network: "localhost",
    runtime: { kind: "bridge" },
    install: {
      command: "git clone https://github.com/thanhtranarch/T3LabLite C:\\T3Lab; powershell -ExecutionPolicy Bypass -File C:\\T3Lab\\scripts\\Install-T3Lab.ps1",
      note: "Install pyRevit first and run this in PowerShell (needs Git). Then start Revit once: T3Lab Lite puts its bridge in %APPDATA%\\T3LabAI for this app. An older T3Lab Lite does it from MCP Control → Connect.",
    },
    hostPart: "The T3Lab Lite extension in pyRevit. It answers only on 127.0.0.1 (ports 48884–48894) while Revit is open, and finds every open Revit version by itself.",
    bridge: ["T3LabAI", "bridge.py"],
    // T3Lab Lite unpacks a private Python per version: T3LabAI\\python\\3.14.2\\tools\\python.exe.
    python: [{ newestOf: ["T3LabAI", "python"], file: ["tools", "python.exe"] }, { appData: ["T3LabRevit", "python", "python.exe"] }, { program: "py", args: ["-3"] }, { program: "python" }, { program: "python3" }],
    args: ["-I", "{bridge}"],
  },
];

/** Kill switches in the built-in catalogue (normally none). */
export function builtinKillSwitches(): string[] {
  const r = CatalogFileSchema.safeParse(builtinCatalog);
  return r.success ? (r.data.killSwitches ?? []).map((k) => k.toLowerCase()) : [];
}

/** The remote entries that ship with the app (none yet: no address is verified). */
export function builtinRemotes(): RemoteEntry[] {
  const r = CatalogFileSchema.safeParse(builtinCatalog);
  return r.success ? (r.data.remote ?? []) : [];
}

/** The package entries that ship with the app, checked at start like any other catalogue file. */
export function builtinPackages(): { entries: PackageEntry[]; error?: string } {
  const r = CatalogFileSchema.safeParse(builtinCatalog);
  return r.success ? { entries: r.data.entries } : { entries: [], error: `Built-in catalogue is not valid: ${r.error.issues.map((i) => i.message).join("; ")}` };
}
