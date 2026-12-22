/**
 * Install for known agents (agents.install): only the agent's fixed steps run, through a fake
 * npm here; a failing step stops that agent's install with the reason; Cancel stops the running
 * step; the agent is looked up again afterwards; sign-in steps never run.
 */
import type { AgentDescriptor, AgentInstallStep } from "@t3lab/protocol";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AcpAgent, findProgram } from "../src/agents/acp.js";
import { AgentInstallService, type AgentInstallTarget } from "../src/agents/install.js";
import { KNOWN_AGENTS } from "../src/agents/known.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { agentInstallRpc, safeSignInUrl } from "../src/api/agentInstallRpc.js";

const fakeNpm = fileURLToPath(new URL("./fixtures/fake-npm.mjs", import.meta.url));
const win = process.platform === "win32";

/** A folder holding only an `npm` that runs fake-npm.mjs with this test's Node. */
function binWithNpm(): string {
  const dir = mkdtempSync(join(tmpdir(), "t3 npm "));
  if (win) writeFileSync(join(dir, "npm.cmd"), `@echo off\r\n"${process.execPath}" "${fakeNpm}" %*\r\n`);
  else writeFileSync(join(dir, "npm"), `#!/bin/sh\nexec "${process.execPath}" "${fakeNpm}" "$@"\n`, { mode: 0o755 });
  return dir;
}

const steps: AgentInstallStep[] = [
  { label: "Fake CLI", kind: "run", command: "npm", args: ["install", "-g", "@fake/agent"], provides: "fakeagent" },
  { label: "Sign in", kind: "manual", text: "fakeagent login" },
];

function setup(mode: "ok" | "fail" | "hang", extra: Record<string, string> = {}) {
  const bin = binWithNpm();
  const calls = join(bin, "calls.txt");
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`, FAKE_NPM_MODE: mode, FAKE_NPM_BIN: bin, FAKE_NPM_PROVIDES: "fakeagent", FAKE_NPM_CALLS: calls, ...extra };
  delete (env as Record<string, string | undefined>).Path;
  const found = (name: string) => !!findProgram(name, env, process.platform, { fresh: true });
  const target: AgentInstallTarget = {
    name: "Your Fake",
    steps,
    found,
    recheck: () => ({ id: "fake", name: "Your Fake", kind: "acp", caps: { choosesModel: false, tools: true, images: true, reasoning: true }, status: "unavailable", ...(found("fakeagent") ? { program: join(bin, "fakeagent") } : {}) }) as AgentDescriptor,
  };
  const svc = new AgentInstallService({ target: (id) => (id === "fake" ? target : undefined), env: () => env });
  const ran = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]) : []);
  return { svc, bin, ran };
}

describe("agent install", () => {
  it("runs the agent's fixed npm step, logs it, and finds the program afterwards", async () => {
    const { svc, ran } = setup("ok");
    expect(svc.tools().npm).toBeTruthy();
    const started = svc.start("fake");
    expect(started.state).toBe("running");
    expect(started.steps).toBe(1); // the sign-in step is not a run step
    const job = (await svc.wait("fake"))!;
    expect(job.state).toBe("done");
    expect(job.agent?.program).toBeTruthy();
    expect(job.log.join("\n")).toContain("> npm install -g @fake/agent");
    expect(job.log.join("\n")).toContain("added 1 package: @fake/agent");
    expect(ran()).toEqual([["install", "-g", "@fake/agent"]]);
    // Again: the program is there now, so the step is skipped.
    svc.start("fake");
    const again = (await svc.wait("fake"))!;
    expect(again.state).toBe("done");
    expect(again.log.join("\n")).toContain("installed already, skipped");
    expect(ran()).toHaveLength(1);
  }, 30_000);

  it("a failing step ends the install with the reason, and the agent stays not installed", async () => {
    const { svc } = setup("fail");
    svc.start("fake");
    const job = (await svc.wait("fake"))!;
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/ended with code 3/);
    expect(job.log.join("\n")).toContain("npm ERR! code E404");
    expect(job.agent?.program).toBeUndefined();
  }, 30_000);

  it("Cancel stops the running step", async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), "t3 pid ")), "pid");
    const { svc } = setup("hang", { FAKE_NPM_PID: pidFile });
    svc.start("fake");
    // A second start while it runs returns the same job.
    expect(svc.start("fake").state).toBe("running");
    // The file exists a moment before its content does: an empty one would read as pid 0, which never goes away.
    const end = Date.now() + 10_000;
    while (!(existsSync(pidFile) && readFileSync(pidFile, "utf8")) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    const job = (await svc.cancel("fake"))!;
    expect(job.state).toBe("cancelled");
    expect(svc.status("fake")?.state).toBe("cancelled");
    const pid = Number(readFileSync(pidFile, "utf8"));
    const gone = () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    };
    const until = Date.now() + 5000;
    while (!gone() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    expect(gone()).toBe(true);
  }, 30_000);

  it("says plainly when npm is missing", async () => {
    const empty = mkdtempSync(join(tmpdir(), "t3 empty "));
    const env = { PATH: empty, ...(win ? { PATHEXT: ".COM;.EXE;.BAT;.CMD", SystemRoot: process.env.SystemRoot ?? "C:\\Windows" } : {}) };
    const target: AgentInstallTarget = { name: "Your Fake", steps, found: () => false, recheck: () => ({ id: "fake" }) as AgentDescriptor };
    const svc = new AgentInstallService({ target: () => target, env: () => env });
    expect(svc.tools()).toEqual({ npm: null, uv: null });
    svc.start("fake");
    const job = (await svc.wait("fake"))!;
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/Install Node\.js/);
  });

  it("known agents install only fixed package names; sign-in steps are shown, not run", () => {
    for (const k of KNOWN_AGENTS) {
      for (const s of k.meta.installSteps ?? []) {
        if (s.kind === "run") {
          expect(["npm", "uv"]).toContain(s.command);
          expect(s.args?.every((a) => a === "-g" || /^[@a-z0-9][\w@./-]*$/i.test(a))).toBe(true);
        } else expect(s.command).toBeUndefined();
      }
    }
    const codex = KNOWN_AGENTS.find((k) => k.config.id === "codex")!;
    const agent = new AcpAgent({ ...codex.config, command: "t3-not-installed-codex-acp" }, { clientVersion: "test", meta: codex.meta });
    const d = agent.descriptor;
    expect(d.installSteps?.filter((s) => s.kind === "run").map((s) => s.args?.at(-1))).toEqual(["@openai/codex", "@agentclientprotocol/codex-acp"]);
    expect(d.installSteps?.find((s) => s.kind === "manual")?.text).toBe("codex login");
    expect(agent.installTarget()?.recheck().program).toBeUndefined();
  });

  it("the RPC refuses unknown agents and agents without run steps", async () => {
    const reg = new AgentRegistry();
    const goose = KNOWN_AGENTS.find((k) => k.config.id === "goose")!;
    reg.add(new AcpAgent(goose.config, { clientVersion: "test", meta: goose.meta }));
    const svc = new AgentInstallService({ target: (id) => reg.get(id)?.installTarget?.() });
    const sig = new AbortController().signal;
    await expect(agentInstallRpc({ agentInstall: svc, agents: reg }, "agents.install", { id: "nope" }, sig)).rejects.toMatchObject({ code: "not_found" });
    await expect(agentInstallRpc({ agentInstall: svc, agents: reg }, "agents.install", { id: "goose" }, sig)).rejects.toMatchObject({ code: "bad_request" });
    expect(await agentInstallRpc({ agentInstall: svc, agents: reg }, "agents.installStatus", { id: "goose" }, sig)).toBeNull();
  });

  it("Open sign-in page only opens the vendor's own https page from the known list", async () => {
    const reg = new AgentRegistry();
    for (const id of ["codex", "claude-code", "gemini-cli", "goose"]) {
      const k = KNOWN_AGENTS.find((x) => x.config.id === id)!;
      reg.add(new AcpAgent(k.config, { clientVersion: "test", meta: k.meta }));
    }
    const opened: string[] = [];
    const deps = { agents: reg, openUrl: (u: string) => (opened.push(u), true) };
    const sig = new AbortController().signal;
    expect(await agentInstallRpc(deps, "agents.openSignIn", { id: "codex" }, sig)).toEqual({ url: "https://chatgpt.com/auth/login", opened: true });
    expect(await agentInstallRpc(deps, "agents.openSignIn", { id: "claude-code" }, sig)).toEqual({ url: "https://claude.ai/login", opened: true });
    // Gemini CLI uses an API key (rule 9) and goose a provider of the user's choice: no page.
    await expect(agentInstallRpc(deps, "agents.openSignIn", { id: "gemini-cli" }, sig)).rejects.toMatchObject({ code: "bad_request" });
    await expect(agentInstallRpc(deps, "agents.openSignIn", { id: "goose" }, sig)).rejects.toMatchObject({ code: "bad_request" });
    await expect(agentInstallRpc(deps, "agents.openSignIn", { id: "nope" }, sig)).rejects.toMatchObject({ code: "not_found" });
    expect(opened).toEqual(["https://chatgpt.com/auth/login", "https://claude.ai/login"]);
    // Works without the install service; a browser that does not start is reported, not hidden.
    expect(await agentInstallRpc({ agents: reg, openUrl: () => false }, "agents.openSignIn", { id: "codex" }, sig)).toMatchObject({ opened: false });
  });

  it("every known sign-in page is plain https, and only known agents have one", () => {
    for (const k of KNOWN_AGENTS) {
      if (!k.meta.signInUrl) continue;
      expect(safeSignInUrl(k.meta.signInUrl), k.config.id).toBeTruthy();
    }
    expect(KNOWN_AGENTS.find((k) => k.config.id === "gemini-cli")!.meta.signInUrl).toBeUndefined();
    expect(safeSignInUrl("http://claude.ai/login")).toBeUndefined();
    expect(safeSignInUrl("file:///etc/passwd")).toBeUndefined();
    expect(safeSignInUrl("https://user:pw@example.com")).toBeUndefined();
    expect(safeSignInUrl("not a url")).toBeUndefined();
    const custom = new AcpAgent({ id: "mine", name: "Mine", command: "mine", args: [], env: {}, enabled: false }, { clientVersion: "test", meta: { source: "config" } });
    expect(custom.descriptor.signInUrl).toBeUndefined();
  });
});
