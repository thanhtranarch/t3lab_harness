/**
 * The project menu (title bar): openers and project scripts. No real program starts: the platform,
 * the "is this program there" check and the spawner are fakes.
 */
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEVICE_NEVER_METHODS, POLICY_OFF_MESSAGE, PROJECT_SCRIPT_LIMITS, deviceMayCall, type Device, type ItPolicy, type Project, type ProjectOpener, type ProjectScript, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FilesServer } from "../src/tools/files.js";
import { ToolHost } from "../src/tools/host.js";
import { ProjectScriptStore, openerLaunch, openersFor, quoteWinArg, scriptLaunch, type Launch, type ProgramCheck } from "../src/projects/menu.js";

const METHODS = ["project.openers", "project.openIn", "project.scripts", "project.saveScript", "project.removeScript", "project.runScript"] as const;
const tmp = () => mkdtempSync(join(tmpdir(), "t3-pmenu-"));
const present = (...names: string[]): ProgramCheck => (n) => names.includes(n);
const WIN_ENV = { LOCALAPPDATA: "C:\\Users\\Ann\\AppData\\Local", ProgramFiles: "C:\\Program Files" };
const WT_LOCAL = "C:\\Users\\Ann\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe";
const CODE_LOCAL = "C:\\Users\\Ann\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe";
const CODE_PF = "C:\\Program Files\\Microsoft VS Code\\Code.exe";
const DET = { detached: true, stdio: "ignore" };

describe("openers per platform", () => {
  const folder = "C:\\Projects\\Tower A";

  it("windows: File Explorer is always found; the folder is one argument", () => {
    expect(openerLaunch("win32", "files", folder, present(), WIN_ENV)).toEqual({ file: "explorer.exe", args: [folder], options: DET });
  });

  it("windows: Visual Studio Code from the user install, Program Files, or code.cmd on PATH", () => {
    expect(openerLaunch("win32", "vscode", folder, present(CODE_LOCAL, CODE_PF, "code.cmd"), WIN_ENV)).toEqual({ file: CODE_LOCAL, args: [folder], options: DET });
    expect(openerLaunch("win32", "vscode", folder, present(CODE_PF), WIN_ENV)).toEqual({ file: CODE_PF, args: [folder], options: DET });
    // code.cmd is a batch file: only cmd.exe runs it, with the folder still its own argument.
    expect(openerLaunch("win32", "vscode", folder, present("code.cmd"), WIN_ENV)).toEqual({ file: "cmd.exe", args: ["/d", "/c", "code.cmd", folder], options: { ...DET, windowsHide: true } });
    // ... and not for a folder name cmd could read as syntax.
    expect(openerLaunch("win32", "vscode", "C:\\a&calc", present("code.cmd"), WIN_ENV)).toBeNull();
    expect(openerLaunch("win32", "vscode", folder, present(), WIN_ENV)).toBeNull();
  });

  it("windows: Windows Terminal from PATH or WindowsApps, else Command Prompt in the folder (always found)", () => {
    expect(openerLaunch("win32", "terminal", folder, present("wt.exe"), WIN_ENV)).toEqual({ file: "wt.exe", args: ["-d", folder], options: DET });
    expect(openerLaunch("win32", "terminal", folder, present(WT_LOCAL), WIN_ENV)).toEqual({ file: WT_LOCAL, args: ["-d", folder], options: DET });
    expect(openerLaunch("win32", "terminal", folder, present(), WIN_ENV)).toEqual({ file: "cmd.exe", args: [], options: { ...DET, cwd: folder } });
    expect(openersFor("win32", folder, present(), WIN_ENV)).toEqual<ProjectOpener[]>([{ id: "files", found: true }, { id: "vscode", found: false }, { id: "terminal", found: true }]);
    expect(openersFor("win32", folder, present(CODE_PF), WIN_ENV).find((o) => o.id === "vscode")!.found).toBe(true);
  });

  it("macOS: open, open -a with the app name as one argument", () => {
    const f = "/Users/ann/My Projects/Tower";
    expect(openerLaunch("darwin", "files", f, present(), {})).toEqual({ file: "open", args: [f], options: DET });
    expect(openerLaunch("darwin", "vscode", f, present("/Applications/Visual Studio Code.app"), {})).toEqual({ file: "open", args: ["-a", "Visual Studio Code", f], options: DET });
    expect(openerLaunch("darwin", "vscode", f, present("code"), {})).not.toBeNull();
    expect(openerLaunch("darwin", "vscode", f, present(), {})).toBeNull();
    expect(openerLaunch("darwin", "terminal", f, present(), {})).toEqual({ file: "open", args: ["-a", "Terminal", f], options: DET });
    expect(openersFor("darwin", f, present(), {})).toEqual([{ id: "files", found: true }, { id: "vscode", found: false }, { id: "terminal", found: true }]);
  });

  it("linux: found when the program is on PATH", () => {
    const f = "/home/ann/my projects/tower";
    expect(openerLaunch("linux", "files", f, present("xdg-open"), {})).toEqual({ file: "xdg-open", args: [f], options: DET });
    expect(openerLaunch("linux", "vscode", f, present("code"), {})).toEqual({ file: "code", args: [f], options: DET });
    expect(openerLaunch("linux", "terminal", f, present("x-terminal-emulator"), {})).toEqual({ file: "x-terminal-emulator", args: [], options: { ...DET, cwd: f } });
    expect(openersFor("linux", f, present(), {})).toEqual([{ id: "files", found: false }, { id: "vscode", found: false }, { id: "terminal", found: false }]);
  });
});

describe("script launch", () => {
  const folder = "C:\\Projects\\Tower A";
  const script = { name: "Run pyRevit", command: 'pyrevit run "My Tool.py" --arg "a b"' };
  const VERBATIM = { ...DET, windowsVerbatimArguments: true };

  it("windows with Windows Terminal: wt -d <folder> cmd.exe /d /s /k \"<command>\", sent verbatim", () => {
    expect(scriptLaunch("win32", folder, script, present("wt.exe"), WIN_ENV)).toEqual({
      file: "wt.exe",
      args: ["-d", '"C:\\Projects\\Tower A"', "cmd.exe", "/d", "/s", "/k", '"pyrevit run "My Tool.py" --arg "a b""'],
      options: VERBATIM,
    });
    expect(scriptLaunch("win32", folder, script, present(WT_LOCAL), WIN_ENV)!.file).toBe(WT_LOCAL);
    // A folder that ends in a backslash does not swallow the closing quote; ";" is not Windows Terminal's separator.
    const l = scriptLaunch("win32", "D:\\Work Dir\\", { name: "x", command: "a; b" }, present("wt.exe"), WIN_ENV)!;
    expect(l.args.slice(0, 2)).toEqual(["-d", '"D:\\Work Dir\\\\"']);
    expect(l.args.at(-1)).toBe('"a\\; b"');
  });

  it("windows without Windows Terminal: cmd /d /s /c \"start \"<name>\" /D <folder> cmd.exe /d /s /k \"<command>\"\"", () => {
    expect(scriptLaunch("win32", folder, script, present(), WIN_ENV)).toEqual({
      file: "cmd.exe",
      args: ["/d", "/s", "/c", '"start "Run pyRevit" /D "C:\\Projects\\Tower A" cmd.exe /d /s /k "pyrevit run "My Tool.py" --arg "a b"""'],
      options: { ...VERBATIM, windowsHide: true },
    });
    // The window title cannot carry syntax.
    expect(scriptLaunch("win32", folder, { name: 'a"&b%c', command: "dir" }, present(), WIN_ENV)!.args[3]).toContain('start "abc" /D');
  });

  it("quoteWinArg follows the CommandLineToArgvW rules", () => {
    expect(quoteWinArg("plain")).toBe("plain");
    expect(quoteWinArg("a b")).toBe('"a b"');
    expect(quoteWinArg('a "b" c')).toBe('"a \\"b\\" c"');
    expect(quoteWinArg("C:\\x y\\")).toBe('"C:\\x y\\\\"');
    expect(quoteWinArg("")).toBe('""');
  });

  it("macOS: osascript with the folder shell-quoted and the line escaped for AppleScript", () => {
    const l = scriptLaunch("darwin", "/Users/ann/Ann's Work", { name: "n", command: 'echo "hi" \\ there' }, present(), {})!;
    expect(l.file).toBe("osascript");
    expect(l.args[0]).toBe("-e");
    expect(l.args[1]).toBe(`tell application "Terminal" to do script "cd '/Users/ann/Ann'\\\\''s Work' && echo \\"hi\\" \\\\ there"`);
    expect(l.options).toEqual(DET);
  });

  it("linux: x-terminal-emulator with the folder and the command as their own arguments; null without a terminal", () => {
    expect(scriptLaunch("linux", "/home/ann/a b", { name: "n", command: "make all" }, present("x-terminal-emulator"), {})).toEqual({
      file: "x-terminal-emulator",
      args: ["-e", "sh", "-c", 'cd "$1" && eval "$2"; exec sh', "sh", "/home/ann/a b", "make all"],
      options: DET,
    });
    expect(scriptLaunch("linux", "/home/ann", { name: "n", command: "make" }, present(), {})).toBeNull();
  });
});

describe("project scripts store", () => {
  const input = (name: string, command = "echo hi", id?: string) => ({ name, command, ...(id ? { id } : {}) });

  it("adds, replaces by id, removes; keeps the order; kept across a new store from the same file", () => {
    const file = join(tmp(), "project-scripts.json");
    const s = new ProjectScriptStore(file);
    expect(s.list("p1")).toEqual([]);
    const a = s.save("p1", input("Build", "make"));
    expect(a).toEqual([{ id: expect.stringMatching(/^ps-[A-Za-z0-9]{8}$/), name: "Build", command: "make" }]);
    const b = s.save("p1", input("Test", "make test"));
    expect(b.map((x) => x.name)).toEqual(["Build", "Test"]);
    const replaced = s.save("p1", input("Build all", "make all", a[0]!.id));
    expect(replaced).toEqual([{ id: a[0]!.id, name: "Build all", command: "make all" }, b[1]]);
    s.save("p2", input("Other"));
    expect(new ProjectScriptStore(file).list("p1")).toEqual(replaced);
    expect(new ProjectScriptStore(file).list("p2")).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, "utf8"))["p1"]).toHaveLength(2);
    expect(s.remove("p1", a[0]!.id).map((x) => x.name)).toEqual(["Test"]);
    expect(new ProjectScriptStore(file).list("p1").map((x) => x.name)).toEqual(["Test"]);
    // Removing something that is not there changes nothing.
    expect(s.remove("p1", "nope")).toHaveLength(1);
    expect(() => s.save("p1", input("Ghost", "x", "ps-gone"))).toThrow(/no longer exists/);
  });

  it("names are unique per project, ignoring case; a script may keep its own name; the limit", () => {
    const s = new ProjectScriptStore();
    const [first] = s.save("p1", input("Build"));
    expect(() => s.save("p1", input("  build "))).toThrow(/already has a script named/);
    expect(s.save("p2", input("build"))).toHaveLength(1);
    expect(s.save("p1", input("BUILD", "other", first!.id))[0]).toMatchObject({ name: "BUILD", command: "other" });
    for (let i = 1; i < PROJECT_SCRIPT_LIMITS.maxPerProject; i++) s.save("p1", input(`s${i}`));
    expect(s.list("p1")).toHaveLength(PROJECT_SCRIPT_LIMITS.maxPerProject);
    expect(() => s.save("p1", input("one more"))).toThrow(/up to 20 scripts/);
    // Replacing at the limit is fine.
    expect(s.save("p1", input("renamed", "x", first!.id))).toHaveLength(PROJECT_SCRIPT_LIMITS.maxPerProject);
    expect(() => s.save("p1", input("multi", "a\nb", first!.id))).toThrow(/one command line/);
  });
});

// ---- Through the server ----

interface Fake {
  spawned: Launch[];
  log: string[];
}

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot(o: { platform?: NodeJS.Platform; found?: ProgramCheck; policy?: ItPolicy; file?: string } = {}) {
  const fake: Fake = { spawned: [], log: [] };
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const tools = new ToolHost();
  tools.add(new FilesServer());
  core = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" },
    {
      db: ":memory:", providers, tools, ...(o.policy ? { policy: o.policy } : {}),
      remote: { env: { T3_LAN_HOST: "127.0.0.2", PATH: "" } },
      projectMenu: { platform: o.platform ?? "win32", env: WIN_ENV, found: o.found ?? present(), spawn: (l) => void fake.spawned.push(l), log: (l) => void fake.log.push(l), ...(o.file ? { file: o.file } : {}) },
    },
  );
  return { c: core, fake };
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.on("message", (d) => {
    inbox.push(JSON.parse(String(d)));
    waiters.splice(0).forEach((w) => w());
  });
  let next = 1;
  const call = <T = unknown>(method: string, params: unknown = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      const check = () => {
        const m = inbox.find((x) => "id" in x && x.id === id);
        if (!m) return void waiters.push(check);
        "error" in m ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve((m as { result: T }).result);
      };
      ws.send(JSON.stringify({ id, method, params }));
      check();
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once("error", reject);
  });
  return { ws, call, open };
}

async function ui(c: Core, token = "ui-token") {
  const s = connect(`ws://127.0.0.1:${c.port}/ws?token=${token}`);
  await s.open;
  return s;
}

function http(port: number, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
      let b = "";
      res.on("data", (x) => (b += String(x)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

describe("project menu RPCs", () => {
  it("openers lists what this PC has; openIn spawns the project's own folder once", async () => {
    const { c, fake } = await boot({ found: present(CODE_PF) });
    const s = await ui(c);
    const dir = join(tmp(), "Tower A");
    mkdirSync(dir);
    const p = await s.call<Project>("project.create", { name: "P", rootFolder: dir });
    expect(await s.call("project.openers")).toEqual([{ id: "files", found: true }, { id: "vscode", found: true }, { id: "terminal", found: true }]);
    expect(await s.call("project.openIn", { projectId: p.id, opener: "vscode" })).toEqual({ ok: true });
    expect(fake.spawned).toEqual([{ file: CODE_PF, args: [dir], options: DET }]);
    // The log names the project and the opener.
    expect(fake.log).toEqual([`project menu: opened project ${p.id} in vscode`]);
    s.ws.close();
  });

  it("openIn refuses a project without a folder, a missing folder, an unknown project and a program that is not there", async () => {
    const { c, fake } = await boot();
    const s = await ui(c);
    const none = await s.call<Project>("project.create", { name: "No folder" });
    await expect(s.call("project.openIn", { projectId: none.id, opener: "files" })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/has no folder/) });
    const gone = await s.call<Project>("project.create", { name: "Gone", rootFolder: join(tmp(), "missing") });
    await expect(s.call("project.openIn", { projectId: gone.id, opener: "files" })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/folder was not found/) });
    await expect(s.call("project.openIn", { projectId: "proj_x", opener: "files" })).rejects.toMatchObject({ code: "not_found" });
    const ok = await s.call<Project>("project.create", { name: "Ok", rootFolder: tmp() });
    await expect(s.call("project.openIn", { projectId: ok.id, opener: "vscode" })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/Visual Studio Code was not found/) });
    // A path in the request is not part of the schema: only the opener id is.
    await expect(s.call("project.openIn", { projectId: ok.id, opener: "C:\\Windows\\System32\\calc.exe" })).rejects.toMatchObject({ code: "bad_request" });
    expect(fake.spawned).toEqual([]);
    s.ws.close();
  });

  it("scripts: save, list, replace, remove, kept in project-scripts.json, dropped with the project", async () => {
    const file = join(tmp(), "project-scripts.json");
    const { c } = await boot({ file });
    const s = await ui(c);
    const keep = await s.call<Project>("project.create", { name: "Keep", rootFolder: tmp() });
    const p = await s.call<Project>("project.create", { name: "P", rootFolder: tmp() });
    const one = await s.call<ProjectScript[]>("project.saveScript", { projectId: p.id, script: { name: "Build", command: "make" } });
    await s.call("project.saveScript", { projectId: keep.id, script: { name: "Keep me", command: "x" } });
    const two = await s.call<ProjectScript[]>("project.saveScript", { projectId: p.id, script: { id: one[0]!.id, name: "Build 2", command: "make 2" } });
    expect(two).toEqual([{ id: one[0]!.id, name: "Build 2", command: "make 2" }]);
    await expect(s.call("project.saveScript", { projectId: p.id, script: { name: "build 2", command: "y" } })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/already has a script named/) });
    expect(await s.call("project.scripts", { projectId: p.id })).toEqual(two);
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))).sort()).toEqual([keep.id, p.id].sort());
    await expect(s.call("project.scripts", { projectId: "proj_x" })).rejects.toMatchObject({ code: "not_found" });
    await s.call("project.delete", { id: p.id });
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8")))).toEqual([keep.id]);
    const kept = await s.call<ProjectScript[]>("project.scripts", { projectId: keep.id });
    expect(kept).toHaveLength(1);
    expect(await s.call("project.removeScript", { projectId: keep.id, id: kept[0]!.id })).toEqual([]);
    s.ws.close();
  });

  it("runScript builds the exact Windows command, with and without Windows Terminal, and spawns once", async () => {
    for (const wt of [true, false]) {
      const { c, fake } = await boot({ found: wt ? present("wt.exe") : present() });
      const s = await ui(c);
      const dir = join(tmp(), "Tower A");
      mkdirSync(dir);
      const p = await s.call<Project>("project.create", { name: "P", rootFolder: dir });
      const [sc] = await s.call<ProjectScript[]>("project.saveScript", { projectId: p.id, script: { name: "Say hi", command: 'echo "hi there"' } });
      expect(await s.call("project.runScript", { projectId: p.id, id: sc!.id })).toEqual({ ok: true });
      expect(fake.spawned).toHaveLength(1);
      expect(fake.spawned[0]).toEqual(
        wt
          ? { file: "wt.exe", args: ["-d", quoteWinArg(dir), "cmd.exe", "/d", "/s", "/k", '"echo "hi there""'], options: { ...DET, windowsVerbatimArguments: true } }
          : { file: "cmd.exe", args: ["/d", "/s", "/c", `"start "Say hi" /D "${dir}" cmd.exe /d /s /k "echo "hi there"""`], options: { ...DET, windowsVerbatimArguments: true, windowsHide: true } },
      );
      // One line in the log: the project and the script's name, not its command.
      expect(fake.log).toEqual([`project menu: ran script "Say hi" of project ${p.id}`]);
      expect(fake.log.join()).not.toContain("hi there");
      await expect(s.call("project.runScript", { projectId: p.id, id: "ps-none" })).rejects.toMatchObject({ code: "not_found" });
      await s.call("project.update", { id: p.id, rootFolder: null });
      await expect(s.call("project.runScript", { projectId: p.id, id: sc!.id })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/has no folder/) });
      expect(fake.spawned).toHaveLength(1);
      s.ws.close();
      await c.close();
      core = undefined;
    }
  });

  it("policy userTools off: save and run are refused; listing and removing still work", async () => {
    const { c, fake } = await boot({ policy: { userTools: "off" } });
    const s = await ui(c);
    const p = await s.call<Project>("project.create", { name: "P", rootFolder: tmp() });
    const OFF = { code: "forbidden", message: POLICY_OFF_MESSAGE };
    await expect(s.call("project.saveScript", { projectId: p.id, script: { name: "a", command: "b" } })).rejects.toMatchObject(OFF);
    await expect(s.call("project.runScript", { projectId: p.id, id: "ps-x" })).rejects.toMatchObject(OFF);
    expect(await s.call("project.scripts", { projectId: p.id })).toEqual([]);
    expect(await s.call("project.removeScript", { projectId: p.id, id: "ps-x" })).toEqual([]);
    // Opening the folder is not a script.
    await s.call("project.openIn", { projectId: p.id, opener: "files" });
    expect(fake.spawned).toHaveLength(1);
    s.ws.close();
  });

  it("all six are refused to the CLI token and to paired phones, and are not CLI methods", async () => {
    const { c, fake } = await boot();
    for (const m of METHODS) {
      expect(CLI_METHODS.has(m), m).toBe(false);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
      expect(deviceMayCall(["read", "approve", "send"], m), m).toBe(false);
    }
    const s = await ui(c);
    const p = await s.call<Project>("project.create", { name: "P", rootFolder: tmp() });
    const cli = await ui(c, "cli-token");
    const { code } = await s.call<{ code: string }>("devices.pairStart");
    const r = await http(c.port, "/api/pair", { code, name: "Test phone" });
    expect(r.status).toBe(200);
    const { token } = JSON.parse(r.body) as { token: string; device: Device };
    const t = await http(c.port, "/api/ticket", undefined, { authorization: `Bearer ${token}` });
    const { ticket } = JSON.parse(t.body) as { ticket: string };
    const phone = connect(`ws://127.0.0.1:${c.port}/ws?ticket=${ticket}`);
    await phone.open;
    const params = { projectId: p.id, id: "ps-x", opener: "files", script: { name: "a", command: "b" } };
    for (const m of METHODS) {
      await expect(cli.call(m, params), `cli ${m}`).rejects.toMatchObject({ code: "forbidden" });
      await expect(phone.call(m, params), `phone ${m}`).rejects.toMatchObject({ code: "forbidden", message: expect.stringMatching(/may not call/) });
    }
    expect(fake.spawned).toEqual([]);
    cli.ws.close();
    phone.ws.close();
    s.ws.close();
  });
});
