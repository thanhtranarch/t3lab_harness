import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_ADDIN_LOCK, type HostAddinId, type HostAddinInstance, type HostAddinLock } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { HostAddinInstaller, HostInstallError, type Runner } from "../src/hosts/install.js";
import { checkZip, extractZip, unsafeName, ZipCheckError } from "../src/hosts/zip.js";
import { writeZip, type ZipEntry } from "../src/reports/zip.js";

const REVIT_FILES: ZipEntry[] = [
  { name: "T3LabRevitMCP/install.ps1", data: "param([switch]$NoClients)" },
  { name: "T3LabRevitMCP/manifest.json", data: JSON.stringify({ name: "T3LabRevitMCP", version: "1.2.0" }) },
  { name: "T3LabRevitMCP/bridge/bridge.py", data: "# bridge" },
  { name: "T3LabRevitMCP/addin/2026/T3LabRevit.Core.dll", data: "dll" },
];
const CAD_FILES: ZipEntry[] = [
  { name: "manifest.json", data: JSON.stringify({ name: "T3LabCAD", version: "1.6.0" }) },
  { name: "T3LabCAD.bundle/PackageContents.xml", data: '<ApplicationPackage AppVersion="1.6.0"/>' },
  { name: "T3LabCAD.bundle/Contents/R25/T3LabCAD.Core.dll", data: "dll" },
  { name: "T3LabCAD/bridge.py", data: "# bridge" },
  { name: "T3LabCAD/register_mcp.py", data: "# register" },
];

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const lockFor = (id: HostAddinId, zip: Buffer, version: string): HostAddinLock => ({ ...HOST_ADDIN_LOCK[id], tag: `v${version}`, version, sha256: sha(zip), size: zip.length, minVersion: "1.0.0", maxVersionExclusive: "2.0.0" });

/** A redirecting GitHub: the asset URL answers with the zip from an https "CDN" address. */
function fakeFetch(zip: Buffer, seen: string[]): typeof fetch {
  return (async (url: string | URL) => {
    seen.push(String(url));
    const res = new Response(new Uint8Array(zip), { status: 200, headers: { "content-length": String(zip.length) } });
    Object.defineProperty(res, "url", { value: "https://release-assets.githubusercontent.com/x" });
    return res;
  }) as unknown as typeof fetch;
}

function setup(o: { id?: HostAddinId; files?: ZipEntry[]; version?: string; allowed?: boolean; platform?: NodeJS.Platform; running?: HostAddinInstance[]; runCode?: number; zipOverride?: Buffer } = {}) {
  const id = o.id ?? "revit";
  const zip = writeZip(o.files ?? (id === "revit" ? REVIT_FILES : CAD_FILES));
  const root = mkdtempSync(join(tmpdir(), "t3-hi-"));
  const appData = join(root, "AppData");
  mkdirSync(appData, { recursive: true });
  const runs: { cmd: string; args: string[]; cwd?: string; files?: string[] }[] = [];
  const run: Runner = async (cmd, args, ro) => {
    runs.push({ cmd, args, ...(ro.cwd ? { cwd: ro.cwd, files: readdirSync(ro.cwd) } : {}) });
    // The Revit installer writes its version file, as install.ps1 does.
    if (args.includes("-File") && args.at(args.indexOf("-File") + 1)!.endsWith("install.ps1") && !args.includes("-Check") && !args.includes("-Uninstall")) {
      mkdirSync(join(appData, "T3LabRevit"), { recursive: true });
      writeFileSync(join(appData, "T3LabRevit", "version.txt"), o.version ?? "1.2.0");
      writeFileSync(join(appData, "T3LabRevit", "install.ps1"), "# installed");
    }
    return { code: o.runCode ?? 0, output: `OK done ${args.join(" ")}` };
  };
  const seen: string[] = [];
  const installer = new HostAddinInstaller({
    dir: join(root, "data", "hosts"),
    env: { APPDATA: appData },
    platform: o.platform ?? "win32",
    fetch: fakeFetch(o.zipOverride ?? zip, seen),
    run,
    scan: async () => o.running ?? [],
    allowed: () => o.allowed ?? true,
    lock: { [id]: lockFor(id, zip, o.version ?? (id === "revit" ? "1.2.0" : "1.6.0")) },
  });
  return { id, zip, root, appData, runs, seen, installer };
}

describe("zip checks", () => {
  it("refuses unsafe names", () => {
    for (const n of ["../evil.dll", "a/../../b", "/etc/passwd", "C:/Windows/x", "a\\b", "x/../../y"]) expect(unsafeName(n), n).toBeDefined();
    expect(unsafeName("T3LabRevitMCP/addin/2026/a.dll")).toBeUndefined();
    const zip = writeZip([...REVIT_FILES, { name: "T3LabRevitMCP/../../evil.ps1", data: "x" }]);
    expect(() => checkZip(zip, [])).toThrow(/has a '\.\.' segment/);
  });

  it("refuses a missing expected file, too many entries, too much unpacked data and symbolic links", () => {
    const zip = writeZip(REVIT_FILES);
    expect(() => checkZip(zip, ["T3LabRevitMCP/install.ps1", "T3LabRevitMCP/nope.txt"])).toThrow(/missing T3LabRevitMCP\/nope\.txt/);
    expect(() => checkZip(zip, [], { maxEntries: 2, maxUnpackedBytes: 1e9 })).toThrow(/more than 2/);
    expect(() => checkZip(zip, [], { maxEntries: 100, maxUnpackedBytes: 10 })).toThrow(/unpacks to more than/);
    // Mark the first entry as a Unix symlink (made by host 3, mode 0120777).
    const link = Buffer.from(zip);
    const cd = link.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), link.length);
    const first = link.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    expect(cd).toBeGreaterThan(0);
    link.writeUInt16LE((3 << 8) | 20, first + 4);
    link.writeUInt32LE((0o120777 << 16) >>> 0, first + 38);
    expect(() => checkZip(link, [])).toThrow(/symbolic link/);
    expect(() => checkZip(Buffer.from("not a zip at all, just text that is long enough"), [])).toThrow(ZipCheckError);
  });

  it("extracts only inside the folder and checks each CRC", () => {
    const zip = writeZip(REVIT_FILES);
    const dir = mkdtempSync(join(tmpdir(), "t3-zx-"));
    expect(extractZip(zip, checkZip(zip, []), dir)).toBe(4);
    expect(readFileSync(join(dir, "T3LabRevitMCP", "bridge", "bridge.py"), "utf8")).toBe("# bridge");
    const bad = Buffer.from(zip);
    const at = 30 + "T3LabRevitMCP/install.ps1".length + 2; // inside the first entry's compressed data
    bad[at] = bad[at]! ^ 0xff;
    expect(() => extractZip(bad, checkZip(bad, []), mkdtempSync(join(tmpdir(), "t3-zx-")))).toThrow();
  });
});

describe("one-click install of the add-ins", () => {
  it("Revit: downloads the pinned tag, checks the SHA-256, runs install.ps1 -NoClients from the extracted release", async () => {
    const s = setup();
    const before = await s.installer.statusOf("revit");
    expect(before).toMatchObject({ installed: null, canInstall: true, allowed: true, updateAvailable: false });
    expect(before.pinned.url).toBe("https://github.com/thanhtranarch/t3lab_mcp-revit/releases/download/v1.2.0/T3LabRevitMCP.zip");
    const r = await s.installer.install("revit");
    expect(r.ok).toBe(true);
    expect(r.sha256).toBe(sha(s.zip));
    expect(r.restartHost).toBe(true);
    expect(s.seen).toEqual([before.pinned.url]);
    const run = s.runs[0]!;
    expect(run.cmd).toBe("powershell.exe");
    expect(run.args).toEqual(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(run.cwd!, "install.ps1"), "-NoClients"]);
    expect(run.files!.sort()).toEqual(["addin", "bridge", "install.ps1", "manifest.json"]);
    expect(existsSync(run.cwd!)).toBe(false); // the temporary folder is removed
    expect(r.status).toMatchObject({ installed: { version: "1.2.0" }, job: { action: "install", stage: "done" } });
    const log = readFileSync(join(s.root, "data", "hosts", "installs.jsonl"), "utf8");
    expect(JSON.parse(log.trim())).toMatchObject({ id: "revit", action: "install", tag: "v1.2.0", sha256: sha(s.zip), ok: true });
  });

  it("connects the other AI apps only when asked", async () => {
    const s = setup();
    await s.installer.install("revit", { connectClients: true });
    expect(s.runs[0]!.args).not.toContain("-NoClients");
  });

  it("refuses a download whose SHA-256 is not the pinned one, and runs nothing", async () => {
    const s = setup({ zipOverride: writeZip([...REVIT_FILES, { name: "T3LabRevitMCP/extra.txt", data: "tampered" }]) });
    await expect(s.installer.install("revit")).rejects.toThrow(/has SHA-256 [0-9a-f]{64}, not the [0-9a-f]{64} this version of T3Lab Harness was tested with.*published again under the same tag.*Nothing was installed. Update T3Lab Harness/);
    expect(s.runs).toEqual([]);
    expect((await s.installer.statusOf("revit")).job).toMatchObject({ stage: "error" });
  });

  it("refuses a release with the right hash but the wrong content or version", async () => {
    const s = setup({ files: REVIT_FILES.filter((f) => !f.name.endsWith("install.ps1")) });
    const r = await s.installer.install("revit");
    expect(r.ok).toBe(false);
    expect(r.output).toMatch(/missing T3LabRevitMCP\/install\.ps1/);
    const v = setup({ version: "1.3.0" }); // the zip's manifest says 1.2.0
    expect((await v.installer.install("revit")).output).toMatch(/says version 1\.2\.0, the lock 1\.3\.0/);
    expect(v.runs).toEqual([]);
  });

  it("uses a copy IT put in data/hosts/downloads/<tag> without the network", async () => {
    const s = setup();
    const dir = join(s.root, "data", "hosts", "downloads", "v1.2.0");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "T3LabRevitMCP.zip"), s.zip);
    const r = await s.installer.install("revit");
    expect(r.ok).toBe(true);
    expect(s.seen).toEqual([]);
  });

  it("respects the IT policy and the platform", async () => {
    const p = setup({ allowed: false });
    expect(await p.installer.statusOf("revit")).toMatchObject({ allowed: false, canInstall: false, detail: "Turned off by your organization's policy." });
    await expect(p.installer.install("revit")).rejects.toBeInstanceOf(HostInstallError);
    expect(p.seen).toEqual([]);
    const l = setup({ platform: "linux" });
    expect(await l.installer.statusOf("revit")).toMatchObject({ canInstall: false, windowsOnly: true, detail: "The Revit add-in installs on Windows only." });
    expect((await l.installer.statusOf("autocad")).windowsOnly).toBe(true);
    expect((await setup().installer.statusOf("revit")).windowsOnly).toBeUndefined();
    await expect(l.installer.install("revit")).rejects.toThrow(/Windows only/);
  });

  it("reports an update when a newer release is pinned, and an add-in outside the supported range", async () => {
    const s = setup({ running: [{ port: 48910, version: "0.9.0", supported: false }] });
    mkdirSync(join(s.appData, "T3LabRevit"), { recursive: true });
    writeFileSync(join(s.appData, "T3LabRevit", "version.txt"), "1.1.0");
    const st = await s.installer.statusOf("revit");
    expect(st.updateAvailable).toBe(true);
    expect(st.versionNote).toMatch(/running Revit add-in \(0\.9\.0, protocol 0\) is not supported.*Update the add-in/);
    const p0 = setup({ running: [{ port: 48910, version: "1.1.0", protocol: 0, supported: true }] });
    expect((await p0.installer.statusOf("revit")).versionNote).toMatch(/older wire protocol \(no auth token\): update the add-in/);
    const p1 = setup({ running: [{ port: 48910, version: "1.2.0", protocol: 1, supported: true, authRequired: true, authMissing: true }] });
    expect((await p1.installer.statusOf("revit")).versionNote).toMatch(/refuses this app.s requests.*Restart Revit/);
  });

  it("answers at once without probing the running windows when asked (probe: false)", async () => {
    const s = setup({ running: [{ port: 48910, version: "1.2.0", protocol: 1, supported: true }] });
    let scans = 0;
    (s.installer as unknown as { o: { scan: () => Promise<unknown[]> } }).o.scan = async () => (scans++, []);
    mkdirSync(join(s.appData, "T3LabRevit"), { recursive: true });
    writeFileSync(join(s.appData, "T3LabRevit", "version.txt"), "1.1.0");
    const fast = await s.installer.statusOf("revit", { probe: false });
    expect(scans).toBe(0);
    expect(fast).toMatchObject({ probed: false, running: [], installed: { version: "1.1.0" }, updateAvailable: true });
    const full = await s.installer.statusOf("revit");
    expect(scans).toBe(1);
    expect(full.probed).toBeUndefined();
  });

  describe("the newest release on GitHub", () => {
    const newerZip = writeZip(REVIT_FILES.map((f) => (f.name.endsWith("manifest.json") ? { ...f, data: JSON.stringify({ name: "T3LabRevitMCP", version: "1.3.0" }) } : f)));
    /** GitHub: the releases API answers JSON, an asset URL answers the zip. */
    const github = (release: unknown, zip: Buffer, seen: string[]) => (async (url: string | URL, init?: RequestInit) => {
      seen.push(`${String(url)} ${JSON.stringify(init?.headers ?? {})}`);
      if (String(url).startsWith("https://api.github.com/")) return new Response(JSON.stringify(release), { status: 200 });
      const res = new Response(new Uint8Array(zip), { status: 200, headers: { "content-length": String(zip.length) } });
      Object.defineProperty(res, "url", { value: "https://release-assets.githubusercontent.com/x" });
      return res;
    }) as unknown as typeof fetch;
    const withFetch = (s: ReturnType<typeof setup>, f: typeof fetch, allowed = true) => {
      const o = (s.installer as unknown as { o: { fetch?: typeof fetch; releaseCheckAllowed?: () => boolean } }).o;
      o.fetch = f;
      o.releaseCheckAllowed = () => allowed;
    };

    it("finds a newer release and installs it only against GitHub's SHA-256 digest", async () => {
      const s = setup();
      const seen: string[] = [];
      withFetch(s, github({ tag_name: "v1.3.0", assets: [{ name: "T3LabRevitMCP.zip", size: newerZip.length, digest: `sha256:${sha(newerZip)}` }] }, newerZip, seen));
      const [revit] = await s.installer.latest();
      expect(revit).toMatchObject({ id: "revit", state: "checked", tag: "v1.3.0", version: "1.3.0", newer: true, inRange: true, digest: true });
      expect(seen[0]).toContain("api.github.com/repos/thanhtranarch/t3lab_mcp-revit/releases/latest");
      expect(seen[0]).toContain("T3Lab-Harness");
      // Kept for an hour: no second call.
      await s.installer.latest();
      expect(seen.filter((u) => u.includes("api.github.com/repos/thanhtranarch/t3lab_mcp-revit"))).toHaveLength(1);
      const r = await s.installer.install("revit", { release: "latest" });
      expect(r.ok).toBe(true);
      expect(r.sha256).toBe(sha(newerZip));
      expect(seen.some((u) => u.startsWith("https://github.com/thanhtranarch/t3lab_mcp-revit/releases/download/v1.3.0/T3LabRevitMCP.zip"))).toBe(true);
    });

    it("refuses a newer release whose digest is missing or does not match", async () => {
      const s = setup();
      withFetch(s, github({ tag_name: "v1.3.0", assets: [{ name: "T3LabRevitMCP.zip", size: newerZip.length, digest: null }] }, newerZip, []));
      expect((await s.installer.latest({ force: true }))[0]).toMatchObject({ newer: true, digest: false });
      await expect(s.installer.install("revit", { release: "latest" })).rejects.toThrow(/no SHA-256/);
      const t = setup();
      withFetch(t, github({ tag_name: "v1.3.0", assets: [{ name: "T3LabRevitMCP.zip", size: newerZip.length, digest: `sha256:${"0".repeat(64)}` }] }, newerZip, []));
      await t.installer.latest();
      await expect(t.installer.install("revit", { release: "latest" })).rejects.toThrow(/SHA-256/);
    });

    it("refuses a major version outside the supported range", async () => {
      const s = setup();
      withFetch(s, github({ tag_name: "v2.0.0", assets: [{ name: "T3LabRevitMCP.zip", size: 10, digest: `sha256:${"a".repeat(64)}` }] }, newerZip, []));
      expect((await s.installer.latest())[0]).toMatchObject({ newer: true, inRange: false });
      await expect(s.installer.install("revit", { release: "latest" })).rejects.toThrow(/outside the versions/);
    });

    it("asks nothing when the IT policy turns update checks off", async () => {
      const s = setup();
      const seen: string[] = [];
      withFetch(s, github({}, newerZip, seen), false);
      expect((await s.installer.latest())[0]).toMatchObject({ state: "off" });
      expect(seen).toEqual([]);
    });
  });

  it("Revit check and uninstall run the installed install.ps1", async () => {
    const s = setup({ running: [{ port: 48911, version: "1.2.0", supported: true, activeDocument: "A.rvt" }] });
    await s.installer.install("revit");
    const c = await s.installer.check("revit");
    expect(s.runs.at(-1)!.args.slice(-2)).toEqual([join(s.appData, "T3LabRevit", "install.ps1"), "-Check"]);
    expect(c.output).toMatch(/Revit answering on port 48911: add-in 1\.2\.0, A\.rvt/);
    const u = await s.installer.uninstall("revit");
    expect(u.ok).toBe(true);
    expect(s.runs.at(-1)!.args.at(-1)).toBe("-Uninstall");
  });

  it("AutoCAD: copies the bundle and the bridge (the release has no installer), then removes them", async () => {
    const s = setup({ id: "autocad" });
    const r = await s.installer.install("autocad");
    expect(r.ok).toBe(true);
    expect(s.runs).toEqual([]); // no AI apps connected unless asked
    const bundle = join(s.appData, "Autodesk", "ApplicationPlugins", "T3LabCAD.bundle");
    expect(readFileSync(join(bundle, "Contents", "R25", "T3LabCAD.Core.dll"), "utf8")).toBe("dll");
    expect(readFileSync(join(s.appData, "T3LabCAD", "bridge.py"), "utf8")).toBe("# bridge");
    expect(r.status.installed).toEqual({ version: "1.6.0", folder: bundle });
    const conn = await s.installer.install("autocad", { connectClients: true });
    expect(conn.ok).toBe(true);
    expect(s.runs.at(-1)!.args).toEqual(expect.arrayContaining(["-I", join(s.appData, "T3LabCAD", "register_mcp.py"), "--bridge", join(s.appData, "T3LabCAD", "bridge.py")]));
    const u = await s.installer.uninstall("autocad");
    expect(u.ok).toBe(true);
    expect(s.runs.at(-1)!.args).toContain("--remove");
    expect(existsSync(bundle)).toBe(false);
    expect(existsSync(join(s.appData, "T3LabCAD", "bridge.py"))).toBe(false);
    expect((await s.installer.statusOf("autocad")).installed).toBeNull();
  });

  it("runs one job per add-in at a time", async () => {
    const s = setup();
    const a = s.installer.install("revit");
    await expect(s.installer.check("revit")).rejects.toThrow(/already being installed/);
    await a;
  });
});
