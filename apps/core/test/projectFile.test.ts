/**
 * The project file (F03): the loader reads, watches and reports errors without throwing; it never
 * widens permissions; the RPCs write only when asked; the file overlays the checks that run.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_METHODS } from "../src/api/server.js";
import { DEFAULT_CHECKS, DEVICE_NEVER_METHODS, type Project, type ProjectFileState } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { ChecksStore } from "../src/checks/checks.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ProjectFileLoader } from "../src/projects/projectFile.js";
import { ToolHost } from "../src/tools/host.js";

const tmp = () => mkdtempSync(join(tmpdir(), "t3-pfile-"));
const put = (folder: string, text: string) => {
  mkdirSync(join(folder, ".t3lab"), { recursive: true });
  writeFileSync(join(folder, ".t3lab", "project.json"), text);
};

function loader(folder: string | null, user: { discipline?: string; agentPreset?: string } = {}, watch = false) {
  const checks = new ChecksStore(null);
  const changed: string[] = [];
  const l = new ProjectFileLoader({ folderOf: () => folder, userChecks: (id) => checks.get(id), user: () => user, onChange: (id) => void changed.push(id), watch });
  checks.overlay = (id, base) => l.checks(id, base);
  return { l, checks, changed };
}

describe("ProjectFileLoader events", () => {
  it("subscribers hear a write and a change on disk; a bad listener does not break the others", async () => {
    const f = tmp();
    const { l } = loader(f, {}, true);
    const heard: (string | null)[] = [];
    const off = l.subscribe((id) => void heard.push(id));
    l.subscribe(() => {
      throw new Error("boom");
    });
    l.state("p"); // starts the watcher
    l.write("p", { discipline: "arc" });
    expect(heard).toEqual(["p"]);
    l.state("p");
    await new Promise((r) => setTimeout(r, 50));
    put(f, JSON.stringify({ version: 1, discipline: "mep" }));
    for (let i = 0; i < 100 && heard.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    expect(heard.length).toBeGreaterThan(1);
    expect(heard.every((x) => x === "p")).toBe(true);
    expect(l.state("p").resolved.discipline).toEqual({ value: "mep", source: "project" });
    off();
    l.notify(null);
    expect(heard.includes(null)).toBe(false);
    l.close();
  });
});

describe("ProjectFileLoader", () => {
  it("keeps the people block on a write that has none (RL07)", () => {
    const f = tmp();
    put(f, JSON.stringify({ people: { viewers: ["pm@company.com"] } }));
    const { l } = loader(f);
    expect(l.write("p", { discipline: "arc" }).file?.people?.viewers).toEqual(["pm@company.com"]);
    expect(l.write("p", { people: {} }).file?.people).toBeUndefined();
  });

  it("no folder, no file", () => {
    expect(loader(null).l.state("p").status).toBe("no_folder");
    const f = tmp();
    const s = loader(f, { discipline: "mep" }).l.state("p");
    expect(s.status).toBe("none");
    expect(s.resolved.discipline).toEqual({ value: "mep", source: "user" });
  });

  it("reads the file and resolves project over user over default", () => {
    const f = tmp();
    put(f, JSON.stringify({ discipline: "arc", agentPreset: "preset-a", naming: { sheets: { pattern: "^A-\\d+$" } } }));
    const s = loader(f, { discipline: "mep", agentPreset: "mine" }).l.state("p");
    expect(s.status).toBe("ok");
    expect(s.resolved.discipline).toEqual({ value: "arc", source: "project" });
    expect(s.resolved.agentPreset).toEqual({ value: "preset-a", source: "project" });
    expect(s.resolved.viewNaming).toEqual({ value: null, source: "default" });
  });

  it("an invalid file is an error state, not a crash; the user's settings apply", () => {
    const f = tmp();
    put(f, "{ not json");
    const { l } = loader(f, { discipline: "mep" });
    const s = l.state("p");
    expect(s.status).toBe("error");
    expect(s.errors[0]).toMatch(/Not valid JSON/);
    expect(s.resolved.discipline).toEqual({ value: "mep", source: "user" });
    expect(l.settings("p")).toBeUndefined();
    put(f, JSON.stringify({ discipline: "BAD" }));
    expect(l.state("p").errors[0]).toMatch(/discipline/);
  });

  it("reloads when the file changes (size/mtime check, no watcher)", () => {
    const f = tmp();
    put(f, JSON.stringify({ discipline: "arc" }));
    const { l } = loader(f);
    expect(l.state("p").resolved.discipline.value).toBe("arc");
    put(f, JSON.stringify({ discipline: "structure-and-more" }));
    expect(l.state("p").resolved.discipline.value).toBe("structure-and-more");
  });

  it("the watcher reports a change", async () => {
    const f = tmp();
    mkdirSync(join(f, ".t3lab"));
    const { l, changed } = loader(f, {}, true);
    expect(l.state("p").status).toBe("none");
    put(f, JSON.stringify({ discipline: "cns" }));
    // macOS (FSEvents) can drop the first event right after the watch starts: write again each second, up to 6 s.
    for (let i = 0; i < 150 && changed.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 40));
      if (i % 25 === 24) put(f, JSON.stringify({ discipline: "cns" }));
    }
    expect(changed.length).toBeGreaterThan(0);
    expect(l.state("p").resolved.discipline.value).toBe("cns");
    l.close();
  });

  it("a file with permission or tool keys keeps its safe settings and warns", () => {
    const f = tmp();
    put(f, JSON.stringify({ discipline: "arc", autoApprove: true, permissions: { mode: "bypass" }, tools: { allow: ["*"] } }));
    const s = loader(f).l.state("p");
    expect(s.status).toBe("ok");
    expect(s.file).toEqual({ version: 1, discipline: "arc" });
    expect(s.warnings.length).toBe(3);
  });

  it("write creates .t3lab, replaces atomically, and refuses to replace a broken file without consent", () => {
    const f = tmp();
    const { l } = loader(f);
    const s = l.write("p", { discipline: "mep", checks: { enable: [], disable: ["json"] } });
    expect(s.status).toBe("ok");
    expect(JSON.parse(readFileSync(join(f, ".t3lab", "project.json"), "utf8"))).toEqual({ version: 1, discipline: "mep", checks: { enable: [], disable: ["json"] } });
    expect(existsSync(join(f, ".t3lab", "project.json.tmp"))).toBe(false);
    put(f, "garbage");
    expect(() => l.write("p", { discipline: "arc" })).toThrow(/Confirm to replace/);
    expect(readFileSync(join(f, ".t3lab", "project.json"), "utf8")).toBe("garbage");
    expect(l.write("p", { discipline: "arc" }, true).status).toBe("ok");
    expect(() => loader(null).l.write("p", {})).toThrow(/no folder/);
    expect(() => l.write("p", { naming: { sheets: { pattern: "(" } } })).toThrow();
  });

  it("only reads checks; it overlays the checks that run and leaves the user's own list as it is", () => {
    const f = tmp();
    put(f, JSON.stringify({ checks: { disable: ["json"] }, naming: { sheets: { pattern: "^A" } } }));
    const { checks } = loader(f);
    const files = checks.enabled("p", "files").map((c) => c.id);
    expect(files).not.toContain("json");
    expect(files).toContain("yaml");
    expect(checks.enabled("p", "revit").map((c) => c.id)).toEqual(["revit-warnings", "project-sheet-naming"]);
    expect(checks.get("p").checks).toEqual(DEFAULT_CHECKS);
  });
});

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

async function boot() {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  core = await startCore(
    { ...loadConfig({}), port: 0, preferredPort: undefined, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" },
    { db: ":memory:", providers, tools: new ToolHost(), remote: { env: { T3_LAN_HOST: "127.0.0.2", PATH: "" } } },
  );
  const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=ui-token`);
  const inbox: Record<string, unknown>[] = [];
  ws.on("message", (d) => void inbox.push(JSON.parse(String(d))));
  await new Promise<void>((r) => ws.once("open", () => r()));
  let next = 1;
  const call = async <T = unknown>(method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 200; i++) {
      const m = inbox.find((x) => x.id === id) as { result?: T; error?: { code: string; message: string } } | undefined;
      if (m) {
        if (m.error) throw Object.assign(new Error(m.error.message), { code: m.error.code });
        return m.result as T;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("no answer");
  };
  return { call, ws, inbox };
}

describe("projectFile RPCs", () => {
  it("get and write; UI only", async () => {
    const { call, ws, inbox } = await boot();
    const dir = tmp();
    const p = await call<Project>("project.create", { name: "P", rootFolder: dir });
    const none = await call<ProjectFileState>("projectFile.get", { projectId: p.id });
    expect(none.status).toBe("none");
    expect(none.path).toBe(join(dir, ".t3lab", "project.json"));
    expect(existsSync(none.path!)).toBe(false); // reading never writes
    const w = await call<ProjectFileState>("projectFile.write", { projectId: p.id, file: { discipline: "arc" } });
    expect(w.resolved.discipline).toEqual({ value: "arc", source: "project" });
    await call("ui.setSettings", { settings: { defaultAgentPreset: "mine" } });
    expect((await call<ProjectFileState>("projectFile.get", { projectId: p.id })).resolved.agentPreset).toEqual({ value: "mine", source: "user" });
    await expect(call("projectFile.get", { projectId: "proj_x" })).rejects.toMatchObject({ code: "not_found" });
    const bare = await call<Project>("project.create", { name: "No folder" });
    await expect(call("projectFile.write", { projectId: bare.id, file: {} })).rejects.toMatchObject({ code: "bad_request" });
    // The desktop UI is told when a file changes (write here; a hand edit goes through the same notify) and when its own defaults change.
    const pushed = () => inbox.filter((x) => x.type === "projectFile");
    expect(pushed()).toContainEqual({ type: "projectFile", projectId: p.id });
    await call("ui.setSettings", { settings: { defaultDiscipline: "mep" } });
    await new Promise((r) => setTimeout(r, 30));
    expect(pushed()).toContainEqual({ type: "projectFile", projectId: null });
    // An empty value clears the user's own default.
    await call("ui.setSettings", { settings: { defaultAgentPreset: "" } });
    expect((await call<ProjectFileState>("projectFile.get", { projectId: p.id })).resolved.agentPreset).toEqual({ value: null, source: "default" });
    for (const m of ["projectFile.get", "projectFile.write"]) {
      expect(CLI_METHODS.has(m as never), m).toBe(false);
      expect(DEVICE_NEVER_METHODS, m).toContain(m);
    }
    ws.close();
  });
});
