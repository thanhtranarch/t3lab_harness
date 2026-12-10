import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { cleanRemote, discoverProjects } from "../src/projects/discover.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";

const SECRET = "SECRET-PROMPT-MARKER-4711";
const now = Date.now();

/** A fake home with `.claude` and `.codex` histories. */
function fakeHome() {
  const home = mkdtempSync(join(tmpdir(), "t3-disc-"));
  const claudeDir = join(home, ".claude", "projects");
  const codexDir = join(home, ".codex", "sessions", "2026", "12", "01");
  let n = 0;
  const put = (file: string, lines: string[], ageMin: number) => {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, lines.join("\n") + "\n");
    const t = new Date(now - ageMin * 60_000);
    utimesSync(file, t, t);
  };
  const user = { type: "user", message: { role: "user", content: SECRET } };
  return {
    home,
    claude: (cwd: string, ageMin: number, slug = "p") => put(join(claudeDir, slug, `s${n++}.jsonl`), [JSON.stringify({ type: "summary", summary: SECRET }), JSON.stringify({ ...user, cwd })], ageMin),
    codex: (cwd: string, ageMin: number, git?: string) =>
      put(join(codexDir, `rollout-${n++}.jsonl`), [JSON.stringify({ type: "session_meta", payload: { cwd, ...(git ? { git: { repository_url: git } } : {}), instructions: SECRET } }), JSON.stringify(user)], ageMin),
    putRaw: put,
    claudeDir,
    codexDir,
  };
}

const run = (h: { home: string }, extra: Partial<Parameters<typeof discoverProjects>[0]> = {}) =>
  discoverProjects({ home: h.home, env: {}, platform: "linux", projects: [], ...extra });

function folder(name: string, gitConfig?: string) {
  const dir = mkdtempSync(join(tmpdir(), `t3-${name}-`));
  if (gitConfig !== undefined) {
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, ".git", "config"), gitConfig);
  }
  return dir;
}

describe("project.discover: Find my projects", () => {
  it("merges both histories for one folder: sources, sessions summed, newest time", async () => {
    const h = fakeHome();
    const f = folder("both");
    h.claude(f, 120);
    h.claude(f, 60);
    h.codex(f, 10);
    const r = await run(h);
    expect(r.projects).toHaveLength(1);
    const p = r.projects[0]!;
    expect(p.folder).toBe(f);
    expect(p.sources.sort()).toEqual(["claude-code", "codex"]);
    expect(p.sessions).toBe(3);
    expect(p.exists).toBe(true);
    expect(p.name).toBe(basename(f));
    expect(Math.abs(Date.parse(p.lastUsed) - (now - 10 * 60_000))).toBeLessThan(2000);
    expect(r.scanned.map((s) => [s.source, s.found, s.files, s.truncated])).toEqual([["claude-code", true, 2, false], ["codex", true, 1, false]]);
  });

  it("uses CLAUDE_CONFIG_DIR and CODEX_HOME when set", async () => {
    const h = fakeHome();
    const other = mkdtempSync(join(tmpdir(), "t3-cfg-"));
    h.putRaw(join(other, "cl", "projects", "x", "a.jsonl"), [JSON.stringify({ cwd: "/work/alpha" })], 5);
    h.putRaw(join(other, "cx", "sessions", "2026", "01", "02", "rollout-a.jsonl"), [JSON.stringify({ type: "session_meta", payload: { cwd: "/work/beta" } })], 5);
    const r = await run(h, { env: { CLAUDE_CONFIG_DIR: join(other, "cl"), CODEX_HOME: join(other, "cx") } });
    expect(r.projects.map((p) => p.folder).sort()).toEqual(["/work/alpha", "/work/beta"]);
    expect(r.scanned.map((s) => s.dir)).toEqual([join(other, "cl", "projects"), join(other, "cx", "sessions")]);
  });

  it("on Windows, folders differing in case, separators or a trailing separator are one; the newest spelling shows", async () => {
    const h = fakeHome();
    h.claude("C:\\Users\\Anna\\Work\\Tower", 100);
    h.codex("c:/users/anna/work/tower/", 50);
    h.claude("C:\\Users\\Anna\\Work\\TOWER\\", 10);
    h.claude("C:\\Users\\Anna\\Work\\Other", 5);
    const win = await run(h, { platform: "win32" });
    expect(win.projects.map((p) => [p.folder, p.sessions])).toEqual([["C:\\Users\\Anna\\Work\\Other", 1], ["C:\\Users\\Anna\\Work\\TOWER\\", 3]]);
    expect(win.projects[1]!.name).toBe("TOWER");
    expect(win.projects[1]!.exists).toBe(false);
    // Case matters elsewhere.
    const lin = await run(h, { platform: "linux" });
    expect(lin.projects.filter((p) => /tower/i.test(p.folder)).length).toBeGreaterThan(1);
  });

  it("reads the git remote from .git/config and takes user name and password out of URLs", async () => {
    const h = fakeHome();
    const a = folder("a", `[core]\n\turl = nope\n[remote "upstream"]\n\turl = https://example.com/up.git\n[remote "origin"]\n\turl = https://user:secret@github.com/acme/tower.git\n`);
    const b = folder("b", `[remote "origin"]\n\turl = git@github.com:acme/scp.git\n`);
    const c = folder("c", `[remote "first"]\n\turl = https://tok@host.example/x.git\n[remote "second"]\n\turl = https://other\n`);
    for (const f of [a, b, c]) h.claude(f, 5, basename(f));
    const r = await run(h);
    const by = (f: string) => r.projects.find((p) => p.folder === f)!.gitRemote;
    expect(by(a)).toBe("https://github.com/acme/tower.git");
    expect(by(b)).toBe("git@github.com:acme/scp.git");
    expect(by(c)).toBe("https://host.example/x.git");
    expect(JSON.stringify(r)).not.toContain("secret");
    expect(JSON.stringify(r)).not.toContain("user:");
  });

  it("follows a .git file (worktree) to the common git folder", async () => {
    const h = fakeHome();
    const main = folder("main", `[remote "origin"]\n\turl = https://u:p@host/r.git\n`);
    const wt = mkdtempSync(join(tmpdir(), "t3-wt-"));
    const gitDir = join(main, ".git", "worktrees", "w");
    mkdirSync(gitDir, { recursive: true });
    writeFileSync(join(gitDir, "commondir"), "../..\n");
    writeFileSync(join(wt, ".git"), `gitdir: ${gitDir}\n`);
    h.claude(wt, 5);
    expect((await run(h)).projects[0]!.gitRemote).toBe("https://host/r.git");
  });

  it("uses Codex repository_url, cleaned, before the folder's own config", async () => {
    const h = fakeHome();
    const f = folder("cx", `[remote "origin"]\n\turl = https://from-config/x.git\n`);
    h.codex(f, 5, "https://bot:ghp_tokentoken@github.com/acme/cx.git");
    const r = await run(h);
    expect(r.projects[0]!.gitRemote).toBe("https://github.com/acme/cx.git");
    expect(JSON.stringify(r)).not.toContain("ghp_");
  });

  it("an old Codex file with cwd at the top level counts", async () => {
    const h = fakeHome();
    h.putRaw(join(h.codexDir, "rollout-old.jsonl"), [JSON.stringify({ id: "x" }), JSON.stringify({ cwd: "/old/place" })], 5);
    expect((await run(h)).projects.map((p) => p.folder)).toEqual(["/old/place"]);
  });

  it("a line cut at maxBytesPerFile does not break parsing", async () => {
    const h = fakeHome();
    const long = JSON.stringify({ type: "user", cwd: "/cut/me", text: "x".repeat(500) });
    // The cwd line ends before the cut; the next line is cut in the middle.
    h.putRaw(join(h.claudeDir, "p", "cut.jsonl"), [JSON.stringify({ cwd: "/cut/ok" }), long, long], 5);
    const r = await run(h, { limits: { maxBytesPerFile: 80 } });
    expect(r.projects.map((p) => p.folder)).toEqual(["/cut/ok"]);
    // The only cwd line is cut off: no folder, and no failure.
    h.putRaw(join(h.claudeDir, "q", "cut2.jsonl"), [long], 5);
    const r2 = await run(h, { limits: { maxBytesPerFile: 80 } });
    expect(r2.projects.map((p) => p.folder)).toEqual(["/cut/ok"]);
    expect(r2.scanned[0]!.files).toBe(2);
  });

  it("maxFiles reads the newest files only and sets truncated", async () => {
    const h = fakeHome();
    h.claude("/w/old", 300);
    h.claude("/w/mid", 200);
    h.claude("/w/new", 100);
    const r = await run(h, { limits: { maxFiles: 2 } });
    expect(r.projects.map((p) => p.folder)).toEqual(["/w/new", "/w/mid"]);
    expect(r.scanned[0]).toMatchObject({ source: "claude-code", files: 2, truncated: true });
    expect(r.scanned[1]!.truncated).toBe(false);
    expect((await run(h, { limits: { maxProjects: 1 } })).projects).toHaveLength(1);
  });

  it("leaves out the home folder and drive or filesystem roots", async () => {
    const h = fakeHome();
    h.claude(h.home, 5);
    h.claude(h.home + "/", 5);
    h.claude("/", 5);
    h.claude("C:\\", 5);
    h.claude("D:", 5);
    h.claude("/real/project", 5);
    expect((await run(h)).projects.map((p) => p.folder)).toEqual(["/real/project"]);
    const win = fakeHome();
    win.claude("C:\\Users\\Me", 5);
    win.claude("c:/users/me/", 5);
    win.claude("C:\\Users\\Me\\Sub", 5);
    expect((await run(win, { platform: "win32", env: { CLAUDE_CONFIG_DIR: join(win.home, ".claude") }, home: "C:\\Users\\Me" })).projects.map((p) => p.folder)).toEqual(["C:\\Users\\Me\\Sub"]);
  });

  it("an existing project is marked with its id, compared the same way", async () => {
    const h = fakeHome();
    h.claude("C:\\Work\\Tower", 5);
    h.claude("C:\\Work\\Free", 6);
    const r = await run(h, { platform: "win32", projects: [{ id: "p1", rootFolder: "c:/work/tower/" }, { id: "p2", rootFolder: null }, { id: "p3" }] });
    expect(r.projects.find((p) => p.name === "Tower")!.projectId).toBe("p1");
    expect(r.projects.find((p) => p.name === "Free")!.projectId).toBeUndefined();
  });

  it("never returns prompt or answer text, or any other field of the history", async () => {
    const h = fakeHome();
    const f = folder("priv");
    h.claude(f, 5);
    h.codex(f, 6, "https://github.com/a/b.git");
    const text = JSON.stringify(await run(h));
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("instructions");
    expect(text).not.toContain("summary");
    expect(text).toContain(JSON.stringify(f).slice(1, -1));
  });

  it("a missing history folder is not an error", async () => {
    const h = fakeHome();
    const r = await run(h);
    expect(r.projects).toEqual([]);
    expect(r.scanned.map((s) => [s.source, s.found, s.files])).toEqual([["claude-code", false, 0], ["codex", false, 0]]);
    expect(r.scanned[0]!.dir).toBe(join(h.home, ".claude", "projects"));
    expect(r.scanned[1]!.dir).toBe(join(h.home, ".codex", "sessions"));
  });

  it("skips unreadable and non-JSON files", async () => {
    const h = fakeHome();
    h.putRaw(join(h.claudeDir, "p", "bad.jsonl"), ["not json", "{", "[1,2]"], 5);
    h.claude("/ok/one", 6);
    expect((await run(h)).projects.map((p) => p.folder)).toEqual(["/ok/one"]);
  });
});

describe("project.discover over the API", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  function call(ws: WebSocket, method: string, params: unknown = {}) {
    return new Promise<unknown>((resolve, reject) => {
      const id = Math.floor(Math.random() * 1e9);
      const on = (d: WebSocket.RawData) => {
        const m = JSON.parse(String(d)) as { id?: number; result?: unknown; error?: { code: string; message: string } };
        if (m.id !== id) return;
        ws.off("message", on);
        m.error ? reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : resolve(m.result);
      };
      ws.on("message", on);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  const open = (url: string) => new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });

  it("answers the UI token and is refused for a device token", async () => {
    const h = fakeHome();
    const f = folder("rpc");
    h.claude(f, 5);
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    core = await startCore(
      { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" },
      { db: ":memory:", providers, tools: new ToolHost(), discover: { home: h.home, env: {}, platform: process.platform }, remote: { env: { T3_LAN_HOST: "127.0.0.2", PATH: "" } } },
    );
    const base = `127.0.0.1:${core.port}`;
    const ui = await open(`ws://${base}/ws?token=ui-token`);
    const r = (await call(ui, "project.discover")) as { projects: { folder: string }[]; scanned: unknown[] };
    expect(r.projects.map((p) => p.folder)).toEqual([f]);
    expect(r.scanned).toHaveLength(2);

    const { code } = (await call(ui, "devices.pairStart")) as { code: string };
    const pair = await fetch(`http://${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name: "Phone" }) });
    expect(pair.status).toBe(200);
    const { token } = (await pair.json()) as { token: string };
    const t = await fetch(`http://${base}/api/ticket`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    const { ticket } = (await t.json()) as { ticket: string };
    const phone = await open(`ws://${base}/ws?ticket=${ticket}`);
    await expect(call(phone, "project.discover")).rejects.toMatchObject({ code: "forbidden" });
    const cli = await open(`ws://${base}/ws?token=cli-token`);
    await expect(call(cli, "project.discover")).rejects.toMatchObject({ code: "forbidden" });
    for (const ws of [ui, phone, cli]) ws.close();
  });
});

describe("cleanRemote", () => {
  it("drops user names, passwords, tokens, queries and fragments; keeps scp-style URLs", () => {
    expect(cleanRemote("https://user:secret@github.com/acme/tower.git")).toBe("https://github.com/acme/tower.git");
    expect(cleanRemote("https://x-access-token:ghs_abc@github.com/acme/t.git")).toBe("https://github.com/acme/t.git");
    expect(cleanRemote("https://dev.azure.com/acme/_git/t?access_token=abc#x")).toBe("https://dev.azure.com/acme/_git/t");
    expect(cleanRemote("ssh://git@host:22/acme/t.git")).toBe("ssh://host:22/acme/t.git");
    expect(cleanRemote("git@github.com:acme/t.git")).toBe("git@github.com:acme/t.git");
    expect(cleanRemote("  //server/share/repo  ")).toBe("//server/share/repo");
  });
});
