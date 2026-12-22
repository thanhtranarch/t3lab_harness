import type { AgentDescriptor, AgentInstallJob } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { canInstall, installInOrder } from "../core/agentInstall";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { AgentInstallDialog, InstallList } from "./AgentInstallDialog";
import { AgentDetail } from "./AgentsPanel";

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "x", name: "X", kind: "acp", status: "unavailable", source: "known", enabled: false, caps: { choosesModel: false, tools: true, images: true, reasoning: true }, ...over });
const codex = agent({
  id: "codex", name: "Your Codex",
  installSteps: [
    { label: "Codex CLI", kind: "run", command: "npm", args: ["install", "-g", "@openai/codex"], provides: "codex" },
    { label: "Codex ACP adapter", kind: "run", command: "npm", args: ["install", "-g", "@agentclientprotocol/codex-acp"], provides: "codex-acp" },
    { label: "Sign in to Codex", kind: "manual", text: "codex login" },
  ],
});
const goose = agent({ id: "goose", name: "Your goose", installSteps: [{ label: "Install the goose CLI", kind: "manual", url: "https://goose-docs.ai" }, { label: "Set up a provider", kind: "manual", text: "goose configure" }] });
const job = (id: string, over: Partial<AgentInstallJob>): AgentInstallJob => ({ id, state: "running", step: 0, steps: 2, log: [], startedAt: "2026-12-03T00:00:00Z", ...over });
const fakeCore = { call: () => new Promise(() => {}) } as unknown as CoreClient;
const render = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={fakeCore}>{node}</CoreContext.Provider>);

describe("installing agents one after another", () => {
  it("installs in order, polls each until it ends, and keeps going after a failure", async () => {
    const calls: string[] = [];
    const polls: Record<string, number> = { a: 0 };
    const core = {
      call: async (method: string, p: { id?: string }) => {
        calls.push(`${method} ${p.id ?? ""}`.trim());
        if (method === "agents.install" && p.id === "b") throw new Error("npm was not found");
        if (method === "agents.install") return job(p.id!, {});
        if (method === "agents.installStatus") return job(p.id!, (polls[p.id!] = (polls[p.id!] ?? 0) + 1) < 2 ? { step: 1 } : { state: "done", agent: agent({ id: p.id!, program: "C:\\npm\\x.cmd" }) });
        throw new Error(method);
      },
    } as unknown as CoreClient;
    const seen: string[] = [];
    const run = installInOrder(core, ["a", "b", "c"], (id, j) => seen.push(`${id}:${j.state}`), { sleep: async () => {} });
    const out = await run.done;
    expect(calls).toEqual(["agents.install a", "agents.installStatus a", "agents.installStatus a", "agents.install b", "agents.install c", "agents.installStatus c", "agents.installStatus c"]);
    expect(out.a?.state).toBe("done");
    expect(out.b?.state).toBe("failed");
    expect(out.b?.error).toBe("npm was not found");
    expect(out.c?.state).toBe("done");
    expect(seen).toEqual(["a:running", "a:running", "a:done", "b:failed", "c:running", "c:running", "c:done"]);
  });

  it("Cancel stops the running install and the next ones never start", async () => {
    const calls: string[] = [];
    let cancelled = false;
    const core = {
      call: async (method: string, p: { id?: string }) => {
        calls.push(`${method} ${p.id ?? ""}`.trim());
        if (method === "agents.installCancel") cancelled = true;
        if (method === "agents.install") return job(p.id!, {});
        if (method === "agents.installStatus") return job(p.id!, cancelled ? { state: "cancelled" } : {});
        return null;
      },
    } as unknown as CoreClient;
    let run: ReturnType<typeof installInOrder> | undefined;
    run = installInOrder(core, ["a", "b"], (_id, j) => { if (j.state === "running") run?.cancel(); }, { sleep: async () => {} });
    const out = await run.done;
    expect(calls).toContain("agents.installCancel a");
    expect(calls).not.toContain("agents.install b");
    expect(out.a?.state).toBe("cancelled");
    expect(out.b).toBeNull();
  });

  it("Install all (stopOnError) stops cleanly at the first failure: the agents after it never start", async () => {
    const calls: string[] = [];
    const core = {
      call: async (method: string, p: { id?: string }) => {
        calls.push(`${method} ${p.id ?? ""}`.trim());
        if (method === "agents.install") return job(p.id!, {});
        if (method === "agents.installStatus") return job(p.id!, p.id === "b" ? { state: "failed", error: "npm exited with code 1" } : { state: "done" });
        return null;
      },
    } as unknown as CoreClient;
    const out = await installInOrder(core, ["a", "b", "c"], () => {}, { sleep: async () => {}, stopOnError: true }).done;
    expect(calls).toEqual(["agents.install a", "agents.installStatus a", "agents.install b", "agents.installStatus b"]);
    expect(out.a?.state).toBe("done");
    expect(out.b?.error).toBe("npm exited with code 1");
    expect(out.c).toBeNull();
    // A refused start counts as a failure too.
    const refusing = { call: async (m: string) => { if (m === "agents.install") throw new Error("npm was not found"); return null; } } as unknown as CoreClient;
    const out2 = await installInOrder(refusing, ["a", "b"], () => {}, { sleep: async () => {}, stopOnError: true }).done;
    expect(out2.a?.state).toBe("failed");
    expect(out2.b).toBeNull();
  });

  it("only agents with steps the app runs can be installed here", () => {
    expect(canInstall(codex)).toBe(true);
    expect(canInstall(goose)).toBe(false);
    expect(canInstall({ ...codex, managed: true })).toBe(false);
  });
});

describe("the Install dialog", () => {
  it("shows what will be installed, the exact commands and the sign-in step, before anything runs", () => {
    const html = render(<AgentInstallDialog agents={[codex, goose]} onClose={() => {}} />);
    expect(html).toContain("Install 2 agents");
    expect(html).toContain("npm install -g @openai/codex");
    expect(html).toContain("npm install -g @agentclientprotocol/codex-acp");
    expect(html).toContain("codex login");
    expect(html).toContain("never signs in for you");
    // goose has no step the app runs: shown as steps to do yourself, and not counted for Install.
    expect(html).toContain("Install it yourself");
    expect(html).toContain("goose configure");
    expect(html).toMatch(/>Install<\/button>/);
  });

  it("says plainly when npm is missing", () => {
    const html = render(<InstallList agents={[codex]} jobs={{}} tools={{ npm: null, uv: null }} phase="ready" />);
    expect(html).toContain("npm was not found");
  });

  it("after the install: the result, and the sign-in as a command to copy; a failure shows its reason", () => {
    const claude = agent({ id: "claude-code", name: "Your Claude Code", installSteps: [{ label: "Claude Code", kind: "run", command: "npm", args: ["install", "-g", "@anthropic-ai/claude-code"] }, { label: "Sign in", kind: "manual", text: "claude" }] });
    const html = render(<InstallList agents={[codex, claude]} phase="finished" jobs={{
      codex: job("codex", { state: "done", step: 1 }),
      "claude-code": job("claude-code", { state: "failed", error: "npm ERR! code E404" }),
    }} />);
    expect(html).toContain("Installed");
    expect(html).toContain("codex login");
    expect(html).toContain(">Copy</button>");
    expect(html).toContain("Failed");
    expect(html).toContain("npm ERR! code E404");
    // The failed one does not ask the user to sign in yet.
    expect(html.match(/>Copy<\/button>/g)).toHaveLength(1);
    // The installed one has a button for the terminal; T3Lab still does not run the sign-in.
    expect(html.match(/>Open terminal<\/button>/g)).toHaveLength(1);
  });
});

describe("Connections → Agents: Install on a missing agent's pane", () => {
  const row = (a: AgentDescriptor, j?: AgentInstallJob) => render(<AgentDetail a={a} {...(j ? { job: j } : {})} onInstall={() => {}} onToggle={() => {}} onCheck={() => {}} onDelegatable={() => {}} />);

  it("offers Install when the app can run its steps, How to install always", () => {
    expect(row(codex)).toMatch(/>Install<\/button>/);
    expect(row(codex)).toContain("How to install");
    expect(row(goose)).not.toMatch(/>Install<\/button>/);
  });

  it("shows the running step in the status line and the last log in the pane", () => {
    expect(row(codex, job("codex", { step: 1 }))).toContain("Installing… · 2/2");
    const failed = row(codex, job("codex", { state: "failed", error: "npm ERR! 404", log: ["> npm install -g @openai/codex", "npm ERR! 404"] }));
    expect(failed).toContain("Last install");
    expect(failed).toContain("&gt; npm install -g @openai/codex");
  });
});
