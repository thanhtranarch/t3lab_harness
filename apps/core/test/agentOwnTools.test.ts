/** Agent installs on a PC without npm or uv, and the sign-in terminal (UX05). */
import type { AgentDescriptor, AgentInstallStep } from "@t3lab/protocol";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentInstallService } from "../src/agents/install.js";
import { KNOWN_AGENTS } from "../src/agents/known.js";
import { OwnTools, appendPath } from "../src/agents/ownTools.js";
import { openSignInTerminal, signInLaunch, terminalStep } from "../src/agents/signInTerminal.js";
import { agentInstallRpc } from "../src/api/agentInstallRpc.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { AcpAgent } from "../src/agents/acp.js";
import type { Launch } from "../src/projects/menu.js";

const win = process.platform === "win32";
const steps: AgentInstallStep[] = [{ label: "Fake CLI", kind: "run", command: "npm", args: ["install", "-g", "@fake/agent"], provides: "fakeagent" }];
const bare = () => ({ PATH: mkdtempSync(join(tmpdir(), "t3 empty ")), ...(win ? { PATHEXT: ".COM;.EXE;.BAT;.CMD", SystemRoot: process.env.SystemRoot ?? "C:\\Windows" } : {}) });

describe("the app's own npm and uv", () => {
  it("installs with the bundled npm into the data folder when the PC has none", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t3 own "));
    const calls = join(dir, "calls.json");
    const npmCli = join(dir, "npm-cli.cjs");
    writeFileSync(npmCli, `require("fs").writeFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)));`);
    const own = new OwnTools({ dir: join(dir, "agent-tools"), node: process.execPath, npmCli });
    const svc = new AgentInstallService({ own, env: bare, target: () => ({ name: "Fake", steps, found: () => false, recheck: () => ({ id: "fake", program: "x" }) as AgentDescriptor }) });
    expect(svc.tools()).toEqual({ npm: npmCli, uv: null });
    svc.start("fake");
    const job = (await svc.wait("fake"))!;
    expect(job.error).toBeUndefined();
    expect(job.state).toBe("done");
    expect(JSON.parse(readFileSync(calls, "utf8"))).toEqual(["install", "-g", "@fake/agent", "--prefix", join(dir, "agent-tools", "npm")]);
    expect(job.log.join("\n")).toContain("comes with T3Lab Harness");
  }, 30_000);

  it("the npm beside the bundled Node is not taken for the user's: its global folder is the app's", () => {
    const own = new OwnTools({ dir: "/data", node: "/app/node/node", npmCli: "/app/node/node_modules/npm/bin/npm-cli.js" });
    expect(own.isOwn("/app/node/npm")).toBe(true);
    expect(own.isOwn("/usr/bin/npm")).toBe(false);
  });

  it("uv puts its tools and programs in the data folder", () => {
    const own = new OwnTools({ dir: "/data/agent-tools", node: "/app/node/node", uv: "/app/uv/uv", platform: "linux" });
    expect(own.step("uv", ["tool", "install", "mistral-vibe"])).toEqual({ program: "/app/uv/uv", args: ["tool", "install", "mistral-vibe"], env: { UV_TOOL_DIR: join("/data/agent-tools", "uv", "tools"), UV_TOOL_BIN_DIR: join("/data/agent-tools", "uv", "bin") } });
    expect(own.step("npm", [])).toBeUndefined();
    expect(own.binDirs()).toEqual([join("/data/agent-tools", "npm", "bin"), join("/data/agent-tools", "uv", "bin"), dirname("/app/node/node")]);
  });

  it("its folders go last on PATH, once: the user's programs win", () => {
    expect(appendPath(["/usr/bin", "/a"].join(delimiter), ["/a", "/b"])).toBe(["/usr/bin", "/a", "/b"].join(delimiter));
    expect(appendPath(undefined, ["/b"])).toBe("/b");
  });
});

describe("Open terminal for the sign-in step", () => {
  const codex = KNOWN_AGENTS.find((k) => k.config.id === "codex")!;
  const step = terminalStep(codex.meta.installSteps)!;

  it("shows the command and never starts it", () => {
    const l = signInLaunch("win32", step, ["C:\\Users\\Nguyen Van A\\data\\npm"], (p) => p === "wt.exe", {}, "C:\\Users\\A")!;
    expect(l.file).toBe("wt.exe");
    expect(l.args.at(-1)).toBe('"set "PATH=%PATH%\\;C:\\Users\\Nguyen Van A\\data\\npm" & echo Sign in to Codex & echo Type this and press Enter:  codex login"');
    const linux = signInLaunch("linux", step, ["/data/bin"], () => true, {}, "/home/a")!;
    expect(linux.args.at(-1)).toBe(`export PATH="$PATH:/data/bin"; echo 'Sign in to Codex'; echo 'Type this and press Enter:  codex login'`);
  });

  it("every known sign-in command is only echoed, with nothing a shell reads as syntax", () => {
    for (const k of KNOWN_AGENTS) {
      const s = terminalStep(k.meta.installSteps);
      if (!s) continue;
      const parts = signInLaunch("win32", s, [], () => false, {}, "C:\\x")!.args.at(-1)!.replace(/^.*\/k "/, "").replace(/""$/, "").split(" & ");
      expect(parts, k.config.id).toHaveLength(2);
      expect(parts.every((x) => /^echo [^&|<>^"%]+$/.test(x)), `${k.config.id}: ${parts.join(" / ")}`).toBe(true);
      expect(parts[1]).toContain(s.text);
    }
  });

  it("gives the window no secrets of the Core, and tells when there is no terminal", () => {
    const seen: Launch[] = [];
    expect(openSignInTerminal(step, [], { platform: "linux", env: { PATH: "/usr/bin", OPENAI_API_KEY: "x" }, found: () => true, spawn: (l) => void seen.push(l) })).toBe(true);
    expect(seen[0]!.options.env).toEqual({ PATH: "/usr/bin" });
    expect(openSignInTerminal(step, [], { platform: "linux", env: {}, found: () => false, spawn: (l) => void seen.push(l) })).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it("the RPC takes the step from the known list, by agent id", async () => {
    const reg = new AgentRegistry();
    for (const id of ["codex", "gemini-cli"]) {
      const k = KNOWN_AGENTS.find((x) => x.config.id === id)!;
      reg.add(new AcpAgent(k.config, { clientVersion: "test", meta: k.meta }));
    }
    const shown: AgentInstallStep[] = [];
    const deps = { agents: reg, openTerminal: (s: AgentInstallStep) => (shown.push(s), true) };
    const sig = new AbortController().signal;
    expect(await agentInstallRpc(deps, "agents.openTerminal", { id: "codex", text: "rm -rf /" }, sig)).toEqual({ opened: true });
    expect(shown.map((s) => s.text)).toEqual(["codex login"]);
    await expect(agentInstallRpc(deps, "agents.openTerminal", { id: "gemini-cli" }, sig)).rejects.toMatchObject({ code: "bad_request" });
    await expect(agentInstallRpc(deps, "agents.openTerminal", { id: "nope" }, sig)).rejects.toMatchObject({ code: "not_found" });
  });
});
