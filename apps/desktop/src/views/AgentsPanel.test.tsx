import type { AgentDescriptor, McpClientInfo } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreContext } from "../core/useCore";
import type { CoreClient } from "../core/client";
import { AgentDetail, TurnOn, acceptNotice, inBatches } from "./AgentsPanel";
import { AgentPickCard } from "./AgentPicker";
import { AgentModelMenu, agentModelSections } from "./ComposerFoot";
import { t } from "../i18n";
import { MORE_APPS, agentGroup, groupAgents, otherApps, parsePick } from "./agentGroups";

const codex = { id: "codex", name: "Codex", kind: "acp", status: "unavailable", caps: {}, notice: "Codex uses your own OpenAI sign-in and plan.", warning: "Sends the chat to OpenAI." } as unknown as AgentDescriptor;

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "x", name: "X", kind: "acp", status: "unavailable", caps: { choosesModel: false, tools: true, images: true, reasoning: true }, ...over });
const native = agent({ id: "native", name: "Assistant", kind: "native", status: "ready", source: "builtin" });
const claude = agent({ id: "claude-code", name: "Your Claude Code", status: "ready", program: "C:\\npm\\claude-agent-acp.cmd", enabled: true, source: "known" });
const qwen = agent({ id: "qwen-code", name: "Your Qwen Code", program: "C:\\npm\\qwen.cmd", enabled: false, source: "known", detail: "turned off" });
const gemini = agent({ id: "gemini-cli", name: "Your Gemini CLI", source: "known", install: "Install Gemini CLI (npm install -g @google/gemini-cli)." });
const remote = agent({ id: "a2a-x", name: "Office agent", kind: "remote" });
const app = (id: McpClientInfo["id"], name: string, found: boolean, connected = false): McpClientInfo => ({ id, name, found, connected, configPath: "" });
const apps = [app("claude-code", "Claude Code", true), app("antigravity", "Antigravity", true), app("cursor", "Cursor", false), app("vscode", "VS Code", true, true)];
const fakeCore = { call: () => Promise.resolve({}) } as unknown as CoreClient;
const render = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={fakeCore}>{node}</CoreContext.Provider>);

describe("every known agent, grouped", () => {
  it("puts an agent under ready, installed but off, or not installed", () => {
    expect([native, claude, qwen, gemini, remote].map(agentGroup)).toEqual(["ready", "ready", "off", "missing", "off"]);
    const g = groupAgents([native, qwen, gemini, claude]);
    expect(g.ready.map((a) => a.id)).toEqual(["native", "claude-code"]);
    expect(g.off.map((a) => a.id)).toEqual(["qwen-code"]);
    expect(g.missing.map((a) => a.id)).toEqual(["gemini-cli"]);
  });

  it("lists the apps that use T3Lab from outside: installed or connected, not the ones started as agents", () => {
    expect(otherApps(apps).map((a) => a.id)).toEqual(["vscode", "antigravity"]);
  });

  it("reads a picker value as an agent, an action, or the apps page", () => {
    expect(parsePick("claude-code")).toEqual({ agent: "claude-code" });
    expect(parsePick("on:qwen-code")).toEqual({ ask: { kind: "on", id: "qwen-code" } });
    expect(parsePick("install:gemini-cli")).toEqual({ ask: { kind: "install", id: "gemini-cli" } });
    expect(parsePick("app:antigravity")).toEqual({ ask: { kind: "app", id: "antigravity" } });
    expect(parsePick(MORE_APPS)).toEqual({ moreApps: true });
  });
});

describe("the chat's agent picker", () => {
  it("shows every agent in its group, and the apps that can use T3Lab last", () => {
    const picked: string[] = [];
    const sections = agentModelSections({ agents: { value: "native", all: [native, claude, qwen, gemini], apps, label: (a) => a.name, onPick: (v) => picked.push(v) } }, t);
    const html = render(<AgentModelMenu sections={sections} />);
    const groups = [...html.matchAll(/role="group" aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(groups).toEqual(["Ready", "Installed, turned off", "Not installed", "Use T3Lab from another app"]);
    for (const s of sections) for (const r of s.rows) r.act();
    expect(picked).toContain("on:qwen-code");
    expect(picked).toContain("install:gemini-cli");
    expect(picked).toContain("app:antigravity");
    expect(html).toContain("Antigravity · Not connected");
    expect(html).toContain("VS Code · Connected");
    expect(html).toContain("All apps…");
  });

  it("offers the action for an agent that is off or missing, never a run", () => {
    const off = render(<AgentPickCard ask={{ kind: "on", id: "qwen-code" }} all={[qwen]} apps={[]} onClose={() => {}} onAgent={() => {}} onApp={() => {}} onOpenConnections={() => {}} />);
    expect(off).toContain("Your Qwen Code is turned off.");
    expect(off).toContain(">Turn on<");
    const missing = render(<AgentPickCard ask={{ kind: "install", id: "gemini-cli" }} all={[gemini]} apps={[]} onClose={() => {}} onAgent={() => {}} onApp={() => {}} onOpenConnections={() => {}} />);
    expect(missing).toContain("Your Gemini CLI is not installed on this PC.");
    expect(missing).toContain("How to install");
    const notice = render(<AgentPickCard ask={{ kind: "on", id: "codex" }} all={[codex]} apps={[]} onClose={() => {}} onAgent={() => {}} onApp={() => {}} onOpenConnections={() => {}} />);
    expect(notice).toContain("I understand, turn on");
  });

  it("connects an app that can use T3Lab from the composer", () => {
    const html = render(<AgentPickCard ask={{ kind: "app", id: "antigravity" }} all={[]} apps={apps} onClose={() => {}} onAgent={() => {}} onApp={() => {}} onOpenConnections={() => {}} />);
    expect(html).toContain("Antigravity cannot be started from here, but it can use T3Lab");
    expect(html).toContain(">Connect<");
    expect(html).toContain("Open in Connections");
  });
});

describe("Connections → Agents detail pane", () => {
  const detail = (a: AgentDescriptor, over: Partial<Parameters<typeof AgentDetail>[0]> = {}) =>
    render(<AgentDetail a={a} onToggle={() => {}} onCheck={() => {}} onDelegatable={() => {}} {...over} />);

  it("gives an installed agent a switch, and a missing one How to install with its steps", () => {
    expect(detail(qwen)).toContain('role="switch" aria-checked="false"');
    expect(detail(claude)).toContain('aria-checked="true"');
    const missing = detail(gemini);
    expect(missing).toContain("Not installed");
    expect(missing).toContain("How to install");
    expect(missing).not.toContain(`aria-label="Your Gemini CLI: on or off"`);
    expect(missing).not.toContain("Can be delegated to");
    expect(missing).toContain("npm install -g @google/gemini-cli");
  });

  it("shows the status, the program, the version check and the delegation switch", () => {
    const html = detail(claude);
    expect(html).toContain("Ready");
    expect(html).toContain("claude-agent-acp.cmd");
    expect(html).toContain("Check version");
    expect(html).toContain("Can be delegated to");
  });

  it("locks the delegation switch of a Google sign-in agent and the switch of an agent IT turned off", () => {
    const google = detail(agent({ id: "g", name: "G", program: "g", delegationLocked: "Never delegated to." }));
    expect(google).toMatch(/aria-label="G can be delegated to"[^>]*disabled=""|disabled=""[^>]*aria-label="G can be delegated to"/);
    const managed = detail(agent({ id: "m", name: "M", program: "m", managed: true }));
    expect(managed).toContain("Turned off by IT policy");
    expect(managed).toMatch(/aria-label="M: on or off"[^>]*disabled=""|disabled=""[^>]*aria-label="M: on or off"/);
  });

  it("shows the notice form passed in, the actions, and a remote agent's facts", () => {
    const withFacts = { ...remote, remote: { url: "http://10.0.0.5:9000", host: "10.0.0.5:9000", where: "local", streaming: true, skills: [{ id: "s", name: "Quantities" }], auth: "none", keyRef: "k", keySet: false } } as unknown as AgentDescriptor;
    const html = detail(withFacts, { under: <TurnOn agent={codex} onDone={() => {}} onCancel={() => {}} />, actions: <button>Remove</button> });
    expect(html).toContain("I understand, turn on");
    expect(html).toContain("Remote agent");
    expect(html).toContain("10.0.0.5:9000");
    expect(html).toContain("Quantities");
    expect(html).toContain(">Remove<");
  });

  it("offers Install for an agent T3Lab can install", () => {
    const installable = agent({ id: "i", name: "I", installSteps: [{ label: "CLI", kind: "run", command: "npm", args: ["install", "-g", "x"], provides: "x" }] });
    expect(detail(installable, { onInstall: () => {} })).toMatch(/>Install<\/button>/);
    expect(detail(gemini, { onInstall: () => {} })).not.toMatch(/>Install<\/button>/);
  });
});

describe("Check all", () => {
  it("runs at most four checks at once, and keeps going when one fails", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await inBatches([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 2));
      running--;
      done.push(n);
      if (n === 3) throw new Error("x");
    });
    expect(peak).toBe(4);
    expect(done).toHaveLength(9);
  });
});

describe("Turning on an external agent", () => {
  it("shows the notice and the warning with one button that accepts and turns the agent on", () => {
    const core = { call: () => Promise.resolve(codex) } as unknown as CoreClient;
    const html = renderToStaticMarkup(
      <CoreContext.Provider value={core}><TurnOn agent={codex} onDone={() => {}} onCancel={() => {}} /></CoreContext.Provider>,
    );
    expect(html).toContain("Codex uses your own OpenAI sign-in and plan.");
    expect(html).toContain("Sends the chat to OpenAI.");
    expect(html).toContain("I understand, turn on");
    expect(html).not.toContain('type="checkbox"');
  });

  it("accepting sends the switch with the notice accepted", async () => {
    const calls: unknown[] = [];
    const core = { call: (method: string, params: unknown) => (calls.push([method, params]), Promise.resolve({ ...codex, enabled: true, noticeAccepted: true })) };
    const on = await acceptNotice(core as unknown as CoreClient, "codex");
    expect(calls).toEqual([["agents.setEnabled", { id: "codex", enabled: true, acceptNotice: true }]]);
    expect(on.enabled).toBe(true);
  });
});
