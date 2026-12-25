import { createHash, generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { McpCatalogItem, McpCatalogSources } from "@t3lab/protocol";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { CatalogFileSchema, PackageEntrySchema, builtinPackages, type PackageEntry } from "../src/tools/catalogEntries.js";
import { keyId, newCatalogKeyPair, publicKeyFrom, signCatalog, verifyCatalog } from "../src/tools/catalogSign.js";
import { ToolHost } from "../src/tools/host.js";
import { McpCatalog, findNpmCli, showCommand } from "../src/tools/mcpCatalog.js";

const fakeUvScript = fileURLToPath(new URL("./fixtures/fake-uv.mjs", import.meta.url));
const fakeNpm = fileURLToPath(new URL("./fixtures/fake-npm-cli.mjs", import.meta.url));
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const G = "g" + "it";

function tmp(prefix = "t3-pkg-") {
  // The real path: on macOS tmpdir() is under /var, a link to /private/var, which a child's cwd reports.
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

const WIN = process.platform === "win32";
const preload = fileURLToPath(new URL("./fixtures/fake-uv-preload.mjs", import.meta.url));
// On Windows the fake uv is the node binary with fixtures/fake-uv-preload.mjs preloaded: a sh stub cannot be
// spawned there. The server the fake installs is a sh script too, so the steps that start it are skipped on Windows.
let savedNodeOptions: string | undefined;
beforeAll(() => {
  if (!WIN) return;
  savedNodeOptions = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `--import ${pathToFileURL(preload).href}`;
});
afterAll(() => {
  if (!WIN) return;
  if (savedNodeOptions === undefined) delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS = savedNodeOptions;
});

/** A uv executable that runs the fake. */
function fakeUv(dir: string): string {
  if (WIN) return process.execPath;
  const exe = join(dir, "uv");
  writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${fakeUvScript}" "$@"\n`);
  chmodSync(exe, 0o755);
  return exe;
}

const WHEEL = "a".repeat(64);
function uvxEntry(over: Partial<PackageEntry> = {}): PackageEntry {
  const text = `demo-server==1.2.3 \\\n    --hash=sha256:${WHEEL}\nanyio==4.16.0 \\\n    --hash=sha256:${"b".repeat(64)}\n`;
  return PackageEntrySchema.parse({
    id: "demo-py", name: "Demo (Python)", publisher: "Test", description: "A demo server", needs: "", platforms: ["linux", "win32", "darwin"],
    repoUrl: "https://example.test/demo", trust: "verified", license: "MIT", network: "none", scope: "project",
    runtime: { kind: "uvx", package: "demo-server", version: "1.2.3", python: "3.12", wheel: { file: "demo_server-1.2.3-py3-none-any.whl", sha256: WHEEL }, command: "demo-server", requirements: { sha256: sha(text), text } },
    args: ["--root", "{project}"], env: { DEMO_WHERE: "1" }, verified: "test",
    ...over,
  });
}
function npxEntry(over: Partial<PackageEntry> = {}): PackageEntry {
  const integrity = `sha512-${Buffer.alloc(64, 7).toString("base64")}`;
  const text = JSON.stringify({ name: "t3lab-mcp-server", lockfileVersion: 3, packages: { "": { dependencies: { "@demo/server": "2.0.0" } }, "node_modules/@demo/server": { version: "2.0.0", resolved: "https://registry.npmjs.org/@demo/server/-/server-2.0.0.tgz", integrity } } }, null, 2);
  return PackageEntrySchema.parse({
    id: "demo-js", name: "Demo (Node)", publisher: "Test", description: "A demo server", needs: "", platforms: ["linux", "win32", "darwin"],
    repoUrl: "https://example.test/demo", trust: "verified", license: "MIT", network: "internet", scope: "global",
    runtime: { kind: "npx", package: "@demo/server", version: "2.0.0", integrity, bin: "dist/index.js", lock: { sha256: sha(text), text } },
    args: [], env: { DEMO_WHERE: "1" }, verified: "test",
    ...over,
  });
}

const hosts: ToolHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.stopAll()));
});
function host() {
  const h = new ToolHost();
  hosts.push(h);
  return h;
}

describe("MCP catalogue package entries (6.2)", () => {
  it("ships filesystem, fetch and git with exact versions, hashes and network marks", () => {
    const b = builtinPackages();
    expect(b.error).toBeUndefined();
    const byId = Object.fromEntries(b.entries.map((e) => [e.id, e]));
    expect(Object.keys(byId).sort()).toEqual(["fetch", "filesystem", G]);
    expect(byId.filesystem!.runtime).toMatchObject({ kind: "npx", package: "@modelcontextprotocol/server-filesystem", version: "1.0.0", integrity: expect.stringMatching(/^sha512-/) });
    expect(byId.fetch!.runtime).toMatchObject({ kind: "uvx", package: "mcp-server-fetch", version: "2026.11.11" });
    expect(byId[G]!.runtime).toMatchObject({ kind: "uvx", package: `mcp-server-${G}`, version: "2026.11.11" });
    expect(byId.fetch!.network).toBe("internet");
    expect(byId.filesystem!.network).toBe("none");
    expect(byId.filesystem!.scope).toBe("project");
    expect(byId.filesystem!.args).toEqual(["{project}"]);
    for (const e of b.entries) expect(e.license).not.toMatch(/AGPL|GPL-3/);
  });

  it("refuses ranges, a lock that does not match its hash or pin, and packages from other registries", () => {
    const good = uvxEntry();
    const parse = (e: unknown) => PackageEntrySchema.safeParse(e);
    expect(parse({ ...good, runtime: { ...good.runtime, version: "^1.2.3" } }).success).toBe(false);
    expect(parse({ ...good, runtime: { ...good.runtime, requirements: { sha256: "0".repeat(64), text: (good.runtime as { requirements: { text: string } }).requirements.text } } }).success).toBe(false);
    const other = "other==1.0 \\\n    --hash=sha256:" + WHEEL + "\n";
    expect(parse({ ...good, runtime: { ...good.runtime, requirements: { sha256: sha(other), text: other } } }).error?.issues[0]?.message).toMatch(/do not pin demo-server==1.2.3/);
    const js = npxEntry();
    const r = js.runtime as Extract<PackageEntry["runtime"], { kind: "npx" }>;
    const evil = r.lock.text.replace("https://registry.npmjs.org/", "https://evil.example.test/");
    expect(parse({ ...js, runtime: { ...r, lock: { sha256: sha(evil), text: evil } } }).error?.issues[0]?.message).toMatch(/not from registry.npmjs.org/);
    expect(parse({ ...js, runtime: { ...r, integrity: `sha512-${Buffer.alloc(64, 1).toString("base64")}` } }).success).toBe(false);
    expect(parse({ ...js, scope: "global", args: ["{project}"] }).success).toBe(false);
  });

  it("shows the exact install commands for uvx (hash-pinned requirements) and npx (npm ci from the lock)", () => {
    const dir = tmp();
    const uv = fakeUv(dir);
    const c = new McpCatalog({ tools: host(), file: null, platform: "linux", entries: [], packages: [uvxEntry(), npxEntry()], runtimesDir: join(dir, "rt"), uv, npmCli: fakeNpm, node: "/opt/node/node" });
    const py = c.installCommands("demo-py");
    expect(py).toEqual([
      showCommand(uv, ["venv", join(dir, "rt", "mcp", "demo-py", "1.2.3", "venv"), "--python", "3.12", "--managed-python"]),
      showCommand(uv, ["pip", "install", "--require-hashes", "-r", join(dir, "rt", "mcp", "demo-py", "1.2.3", "requirements.txt"), "--python", join(dir, "rt", "mcp", "demo-py", "1.2.3", "venv")]),
    ]);
    // Built with showCommand: the repo path may have spaces, and then the shown command quotes it.
    expect(c.installCommands("demo-js")).toEqual([showCommand("/opt/node/node", [fakeNpm, "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--omit=dev", "--prefix", join(dir, "rt", "mcp", "demo-js", "2.0.0")])]);
    const items = c.list();
    expect(items.find((i) => i.id === "demo-py")).toMatchObject({ runtime: "uvx", state: "not-installed", installed: false, projectScoped: true, installCommands: py, package: { name: "demo-server", version: "1.2.3", wheelSha256: WHEEL, lockedPackages: 2 } });
    expect(items.find((i) => i.id === "demo-js")).toMatchObject({ runtime: "npx", network: "internet", package: { integrity: expect.stringMatching(/^sha512-/), lockedPackages: 1 } });
    expect(showCommand("C:\\Program Files\\uv.exe", ["a b"])).toBe('"C:\\Program Files\\uv.exe" "a b"');
  });

  it("finds npm next to a Node binary in both layouts", () => {
    const d = tmp();
    mkdirSync(join(d, "win", "node_modules", "npm", "bin"), { recursive: true });
    writeFileSync(join(d, "win", "node_modules", "npm", "bin", "npm-cli.js"), "");
    mkdirSync(join(d, "unix", "lib", "node_modules", "npm", "bin"), { recursive: true });
    mkdirSync(join(d, "unix", "bin"), { recursive: true });
    writeFileSync(join(d, "unix", "lib", "node_modules", "npm", "bin", "npm-cli.js"), "");
    expect(findNpmCli(join(d, "win", "node.exe"), {})).toBe(join(d, "win", "node_modules", "npm", "bin", "npm-cli.js"));
    expect(findNpmCli(join(d, "unix", "bin", "node"), {})).toBe(join(d, "unix", "lib", "node_modules", "npm", "bin", "npm-cli.js"));
    expect(findNpmCli("/nowhere/node", {})).toBeUndefined();
  });

  it("installs with a stub uv only on install(), then runs in the project folder with the entry's env", async () => {
    const dir = tmp();
    const uv = fakeUv(dir);
    const log = join(dir, "uv.log");
    const project = join(dir, "My Project");
    mkdirSync(project);
    const tools = host();
    const c = new McpCatalog({ tools, file: join(dir, "mcp-catalog.json"), platform: "linux", env: { ...process.env, FAKE_UV_LOG: log, FAKE_UV_COMMAND: "demo-server" }, entries: [], packages: [uvxEntry()], runtimesDir: join(dir, "rt"), uv, projectFolder: (id) => (id === "p1" ? project : null) });
    expect(() => readFileSync(log)).toThrow(); // nothing ran while listing
    await expect(c.connect("demo-py", { projectId: "p1" })).rejects.toThrow(/not installed/);
    const done = await c.install("demo-py");
    expect(done).toMatchObject({ installed: true, state: "ready" });
    const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; cache: string; python: string });
    expect(calls.map((x) => x.args[0])).toEqual(["venv", "pip"]);
    expect(calls[0]!.cache).toBe(join(dir, "rt", "uv-cache"));
    expect(calls[0]!.python).toBe(join(dir, "rt", "python"));
    expect(readFileSync(join(dir, "rt", "mcp", "demo-py", "1.2.3", "requirements.txt"), "utf8")).toContain(`--hash=sha256:${WHEEL}`);
    // The installed server is a #!/bin/sh script (fixtures/fake-uv.mjs): it cannot be started on Windows.
    if (WIN) return;
    await expect(c.connect("demo-py")).rejects.toThrow(/Choose a project/);
    const on = await c.connect("demo-py", { projectId: "p1" });
    expect(on).toMatchObject({ state: "connected", projectId: "p1", cwd: project });
    const where = JSON.parse((await tools.call("demo-py__where", {}, { conversationId: "c", rootFolder: null })).text) as { cwd: string; argv: string[]; env: string };
    expect(where).toEqual({ cwd: project, argv: ["--root", project], env: "1" });
    expect(JSON.parse(readFileSync(join(dir, "mcp-catalog.json"), "utf8"))).toEqual({ connected: [{ id: "demo-py", projectId: "p1" }] });
    await expect(c.uninstall("demo-py")).rejects.toThrow(/Disconnect/);
    await c.disconnect("demo-py");
    expect((await c.uninstall("demo-py")).installed).toBe(false);
  });

  it("reports a failed install with its output and keeps the server not installed", async () => {
    const dir = tmp();
    const c = new McpCatalog({ tools: host(), file: null, platform: "linux", env: { ...process.env, FAKE_UV_FAIL: "1" }, entries: [], packages: [uvxEntry()], runtimesDir: join(dir, "rt"), uv: fakeUv(dir) });
    const r = await c.install("demo-py");
    expect(r).toMatchObject({ state: "not-installed", installed: false, detail: expect.stringMatching(/exit code 1.*Hash mismatch/) });
  });

  it("installs an npx entry with npm ci, checks the version, and makes internet tools ask", async () => {
    const dir = tmp();
    const tools = host();
    const c = new McpCatalog({ tools, file: null, platform: "linux", entries: [], packages: [npxEntry()], runtimesDir: join(dir, "rt"), npmCli: fakeNpm });
    expect(await c.install("demo-js")).toMatchObject({ installed: true });
    expect(readFileSync(join(dir, "rt", "mcp", "demo-js", "2.0.0", "package.json"), "utf8")).toContain('"@demo/server": "2.0.0"');
    expect(await c.connect("demo-js")).toMatchObject({ state: "connected" });
    // readOnlyHint alone is not enough for a server that uses the internet.
    expect(tools.list().filter((t) => t.server === "demo-js").map((t) => [t.name, t.risk])).toEqual([["get_value", "network"], ["set_value", "write"], ["where", "network"]]);
    // A package that installs another version is refused.
    const c2 = new McpCatalog({ tools: host(), file: null, platform: "linux", env: { ...process.env, FAKE_NPM_VERSION: "2.0.1" }, entries: [], packages: [npxEntry()], runtimesDir: join(dir, "rt2"), npmCli: fakeNpm });
    expect(await c2.install("demo-js")).toMatchObject({ installed: false, detail: expect.stringMatching(/not the pinned 2.0.0/) });
  });
});

describe("signed catalogue files (6.2)", () => {
  const file = (entries: PackageEntry[]) => Buffer.from(JSON.stringify({ format: "t3lab-mcp-catalog", version: 1, issued: "2026-11-27", entries }, null, 1));

  it("signs and verifies Ed25519 over the exact bytes", () => {
    const k = newCatalogKeyPair();
    const data = file([uvxEntry()]);
    const sig = signCatalog(data, k.privateKeyPem);
    const pub = publicKeyFrom(k.publicKey);
    expect(verifyCatalog(data, sig, [pub])).toBe(pub);
    expect(verifyCatalog(Buffer.concat([data, Buffer.from(" ")]), sig, [pub])).toBeUndefined();
    expect(verifyCatalog(data, sig, [publicKeyFrom(newCatalogKeyPair().publicKey)])).toBeUndefined();
    expect(verifyCatalog(data, "not base64!", [pub])).toBeUndefined();
    expect(keyId(pub)).toMatch(/^[0-9a-f]{16}$/);
    const pem = generateKeyPairSync("ed25519").publicKey.export({ format: "pem", type: "spki" }).toString();
    expect(() => publicKeyFrom(pem)).not.toThrow();
    expect(() => publicKeyFrom("AAAA")).toThrow(/32 bytes/);
  });

  it("loads a signed file, refuses unsigned, tampered and unknown-key files, and keeps the built-in entries", () => {
    const dir = tmp();
    const cats = join(dir, "catalogs");
    mkdirSync(cats);
    const k = newCatalogKeyPair();
    const good = file([npxEntry(), uvxEntry({ id: "fetch", name: "Fetch (newer)" } as Partial<PackageEntry>)]);
    writeFileSync(join(cats, "a-office.json"), good);
    writeFileSync(join(cats, "a-office.json.sig"), signCatalog(good, k.privateKeyPem));
    writeFileSync(join(cats, "b-unsigned.json"), file([npxEntry({ id: "x1" } as Partial<PackageEntry>)]));
    const tampered = file([npxEntry({ id: "x2" } as Partial<PackageEntry>)]);
    writeFileSync(join(cats, "c-tampered.json"), Buffer.concat([tampered, Buffer.from("\n")]));
    writeFileSync(join(cats, "c-tampered.json.sig"), signCatalog(tampered, k.privateKeyPem));
    const clash = file([npxEntry({ id: "t3lab-revit-mcp" } as Partial<PackageEntry>)]);
    writeFileSync(join(cats, "d-clash.json"), clash);
    writeFileSync(join(cats, "d-clash.json.sig"), signCatalog(clash, k.privateKeyPem));
    const keysFile = join(dir, "catalog-keys.json");
    writeFileSync(keysFile, JSON.stringify({ keys: [k.publicKey, "garbage"] }));

    // Without a trusted key every signed file is refused and only the built-in entries are listed.
    const none = new McpCatalog({ tools: host(), file: null, platform: "linux", catalogDir: cats });
    expect(none.sources().files.filter((f) => f.source === "signed").every((f) => f.state === "refused")).toBe(true);
    expect(none.list().map((i) => i.id)).toEqual(["t3lab-revit-mcp", "t3lab-autocad", "t3lab-sketchup", "t3lab-archicad", "t3lab-tekla", "t3lab-lite", "filesystem", "fetch", G]);

    const c = new McpCatalog({ tools: host(), file: null, platform: "linux", catalogDir: cats, keysFile });
    const s: McpCatalogSources = c.sources();
    expect(s.keys).toEqual([keyId(publicKeyFrom(k.publicKey))]);
    expect(s.files.map((f) => [f.name, f.state])).toEqual([["built-in", "loaded"], ["a-office.json", "loaded"], ["b-unsigned.json", "refused"], ["c-tampered.json", "refused"], ["d-clash.json", "refused"]]);
    expect(s.files.find((f) => f.name === "b-unsigned.json")?.detail).toMatch(/No signature/);
    expect(s.files.find((f) => f.name === "c-tampered.json")?.detail).toMatch(/does not match/);
    const items = c.list();
    expect(items.find((i) => i.id === "demo-js")).toMatchObject({ source: "signed" });
    // A signed entry replaces the built-in one with the same id.
    expect(items.filter((i) => i.id === "fetch")).toEqual([expect.objectContaining({ name: "Fetch (newer)", source: "signed" })]);
    expect(items.find((i) => i.id === "filesystem")).toMatchObject({ source: "built-in" });
    expect(CatalogFileSchema.safeParse(JSON.parse(good.toString())).success).toBe(true);
  });
});

describe("catalogue install RPCs", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });
  const client = (port: number, token: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    let id = 0;
    const pending = new Map<number, (m: { result?: unknown; error?: { code: string; message: string } }) => void>();
    ws.on("message", (d) => {
      const m = JSON.parse(String(d)) as { id?: number };
      if (m.id !== undefined) pending.get(m.id)?.(m as never);
    });
    return {
      ws,
      open: new Promise((r) => ws.once("open", r)),
      call: <T>(method: string, params: unknown = {}) =>
        new Promise<T>((resolve, reject) => {
          const my = ++id;
          pending.set(my, (m) => (m.error ? reject(new Error(`${m.error.code}: ${m.error.message}`)) : resolve(m.result as T)));
          ws.send(JSON.stringify({ id: my, method, params }));
        }),
    };
  };

  it("installs and connects a package for a project from the UI token only", async () => {
    const dir = tmp();
    const project = join(dir, "proj");
    mkdirSync(project);
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", providers: new ProviderRegistry(), tools: new ToolHost(), catalog: { platform: "linux", file: null, env: { ...process.env, FAKE_UV_COMMAND: `mcp-server-${G}` } }, catalogRuntimes: { dir: join(dir, "rt"), uv: fakeUv(dir), catalogDir: null } });
    const p = core.store.createProject("Tower", "", project);
    const ui = client(core.port, "ui");
    const cli = client(core.port, "cli");
    await Promise.all([ui.open, cli.open]);
    try {
      for (const m of ["mcpCatalog.install", "mcpCatalog.uninstall", "mcpCatalog.sources", "hostAddins.install", "skills.save"]) await expect(cli.call(m, { id: G })).rejects.toThrow(/forbidden/);
      const before = (await ui.call<McpCatalogItem[]>("mcpCatalog.list")).find((i) => i.id === G)!;
      expect(before).toMatchObject({ state: "not-installed", runtime: "uvx", license: "MIT", installCommands: [expect.stringContaining(" venv "), expect.stringContaining("--require-hashes")] });
      expect(await ui.call("mcpCatalog.install", { id: G })).toMatchObject({ installed: true });
      // The installed server is a #!/bin/sh script (fixtures/fake-uv.mjs): it cannot be started on Windows.
      if (WIN) return;
      await expect(ui.call("mcpCatalog.connect", { id: G, projectId: "nope" })).rejects.toThrow(/not_found/);
      expect(await ui.call("mcpCatalog.connect", { id: G, projectId: p.id })).toMatchObject({ state: "connected", cwd: project, projectId: p.id });
      expect(await ui.call<McpCatalogSources>("mcpCatalog.sources")).toMatchObject({ files: [{ name: "built-in", state: "loaded" }] });
    } finally {
      ui.ws.close();
      cli.ws.close();
    }
  }, 20_000);
});
