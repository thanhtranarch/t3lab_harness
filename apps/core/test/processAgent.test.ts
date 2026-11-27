/**
 * The limited process (JSON) agent (docs/architecture.md 5.5): one command per message, one JSON
 * result (or stream-json lines), no harness tools, approvals or writes; timeout and Stop kill the
 * process and its children.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROCESS_LIMITED_NOTE, type AgentDescriptor, type BusEvent, type MessageCreatedPayload, type ProcessAgentConfig, type RunFailedPayload, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { loadAgentsConfig } from "../src/agents/config.js";
import { ProcessJsonAgent } from "../src/agents/process.js";
import { AgentRegistry } from "../src/agents/runtime.js";
import { startCore, type Core } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { writeFileSync } from "node:fs";

const fakeCli = fileURLToPath(new URL("./fixtures/fake-json-cli.mjs", import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const cfg = (patch: Partial<ProcessAgentConfig> = {}): ProcessAgentConfig => ({
  id: "fakecli", name: "Fake CLI", type: "process", command: process.execPath, args: [fakeCli, "{{prompt}}"], env: {}, enabled: true,
  promptVia: "arg", output: "json", resultPath: "result", errorPath: "is_error", timeoutMs: 20_000, ...patch,
});

let core: Core | undefined;
afterEach(async () => {
  await core?.close();
  core = undefined;
});

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw new Error(`${m.error.code}: ${m.error.message}`);
        return (m as { result: unknown }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open, inbox };
}

async function boot(agents: ProcessJsonAgent[]) {
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none", where: "this-pc" }, new MockAdapter());
  const reg = new AgentRegistry();
  for (const a of agents) reg.add(a);
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, agents: reg, tools: new ToolHost() });
  const ui = connect(core.port, "ui-token");
  await ui.open;
  const root = mkdtempSync(join(tmpdir(), "t3-proc-"));
  const project = (await ui.call("project.create", { name: "Proc", rootFolder: root })) as { id: string };
  const conv = (await ui.call("conversation.create", { projectId: project.id })) as { id: string };
  return { c: core, ui, conv, root };
}

async function until<T>(f: () => T | undefined, ms = 20_000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error("timed out waiting");
}
const ended = (c: Core, runId: string) => c.store.runEvents(runId).find((e) => e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled");
const said = (c: Core, runId: string) => c.store.runEvents(runId).filter((e) => e.type === "message.created" && (e.payload as MessageCreatedPayload).role === "assistant").map((e) => (e.payload as MessageCreatedPayload).text);
async function send(ui: ReturnType<typeof connect>, conversationId: string, text: string, agentId = "fakecli") {
  return ((await ui.call("chat.send", { conversationId, text, agentId })) as { runId: string }).runId;
}

describe("process (JSON) agent (5.5)", () => {
  it("is limited: no tools, no images, marked in its descriptor", async () => {
    const { ui } = await boot([new ProcessJsonAgent(cfg())]);
    const d = ((await ui.call("agents.list")) as AgentDescriptor[]).find((a) => a.id === "fakecli")!;
    expect(d).toMatchObject({ kind: "process", status: "ready", limited: PROCESS_LIMITED_NOTE, caps: { tools: false, images: false, choosesModel: false } });
  });

  it("runs the command once per message in the project folder and reads one JSON result", async () => {
    const { c, ui, conv } = await boot([new ProcessJsonAgent(cfg())]);
    const r = await send(ui, conv.id, 'check "walls"; and $HOME');
    expect((await until(() => ended(c, r))).type).toBe("run.finished");
    // The message reached the program as one argument, untouched by any shell.
    expect(said(c, r)).toEqual(['Fake CLI answer to: check "walls"; and $HOME']);
    // No tool calls, no approvals: the harness has nothing to give it.
    expect(c.store.runEvents(r).some((e) => e.type === "tool.call" || e.type === "permission.requested")).toBe(false);
    const f = await send(ui, conv.id, "fail please");
    const end = await until(() => ended(c, f));
    expect(end.type).toBe("run.failed");
    expect((end.payload as RunFailedPayload).message).toBe("Not signed in. Run fake-cli login.");
    const g = await send(ui, conv.id, "garbage");
    expect(((await until(() => ended(c, g))).payload as RunFailedPayload).message).toMatch(/^The output is not JSON: this is not json/);
    const x = await send(ui, conv.id, "exit now");
    expect(((await until(() => ended(c, x))).payload as RunFailedPayload).message).toMatch(/ended with exit code 3|not JSON|printed nothing/);
  });

  it("stream-json: streams text pieces and takes the final result line; the prompt can go on stdin", async () => {
    const { c, ui, conv } = await boot([new ProcessJsonAgent(cfg({ output: "stream-json", textPath: "event.delta.text", resultType: "result", env: { FAKE_STREAM: "1" } })), new ProcessJsonAgent(cfg({ id: "stdincli", name: "Stdin CLI", args: [fakeCli], promptVia: "stdin", env: { FAKE_STDIN: "1" } }))]);
    await ui.call("events.subscribe", { conversationId: conv.id });
    const r = await send(ui, conv.id, "hi");
    await until(() => ended(c, r));
    expect(said(c, r)).toEqual(["Hello from the stream."]);
    const deltas = ui.inbox.flatMap((m) => ("type" in m && m.type === "event" && (m.event as BusEvent).type === "message.delta" ? [((m.event as BusEvent).payload as { text: string }).text] : []));
    expect(deltas).toEqual(["Hello ", "from ", "the stream."]);
    const s = await send(ui, conv.id, "from stdin", "stdincli");
    await until(() => ended(c, s));
    expect(said(c, s)).toEqual(["Fake CLI answer to: from stdin"]);
  });

  it("the timeout and Stop kill the process and the processes it started", async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), "t3-pid-")), "pid");
    const { c, ui, conv } = await boot([new ProcessJsonAgent(cfg({ timeoutMs: 600, env: { FAKE_PID_FILE: pidFile } })), new ProcessJsonAgent(cfg({ id: "slowcli", name: "Slow CLI", env: { FAKE_PID_FILE: `${pidFile}2` } }))]);
    const r = await send(ui, conv.id, "sleep");
    const end = await until(() => ended(c, r));
    expect(end.type).toBe("run.failed");
    expect(end.payload as RunFailedPayload).toMatchObject({ code: "run_timeout", message: "Stopped: Fake CLI ran longer than 600 ms." });
    const child = Number(readFileSync(pidFile, "utf8"));
    await until(() => !alive(child) || undefined, 5000);

    const s = await send(ui, conv.id, "sleep", "slowcli");
    await until(() => existsSync(`${pidFile}2`) || undefined);
    await ui.call("run.cancel", { runId: s });
    expect((await until(() => ended(c, s))).type).toBe("run.cancelled");
    const child2 = Number(readFileSync(`${pidFile}2`, "utf8"));
    await until(() => !alive(child2) || undefined, 5000);
  });

  it("is added in the app with a template (UI token only) and read from agents.json", async () => {
    const { c, ui } = await boot([]);
    const added = (await ui.call("agents.saveProcess", { config: { ...cfg(), id: "mine", name: "My CLI" } })) as AgentDescriptor;
    expect(added).toMatchObject({ id: "mine", kind: "process", editable: true, limited: PROCESS_LIMITED_NOTE });
    expect((await ui.call("agents.processConfig", { id: "mine" })) as ProcessAgentConfig).toMatchObject({ args: [fakeCli, "{{prompt}}"] });
    await expect(ui.call("agents.saveProcess", { config: { ...cfg(), id: "native", name: "x" } })).rejects.toThrow(/native/);
    const cli = connect(c.port, "cli-token");
    await cli.open;
    await expect(cli.call("agents.saveProcess", { config: { ...cfg(), id: "evil", name: "x" } })).rejects.toThrow(/forbidden/);
    await expect(cli.call("agents.removeProcess", { id: "mine" })).rejects.toThrow(/forbidden/);
    expect(await ui.call("agents.removeProcess", { id: "mine" })).toEqual({ ok: true });
    expect(((await ui.call("agents.list")) as AgentDescriptor[]).some((a) => a.id === "mine")).toBe(false);

    const file = join(mkdtempSync(join(tmpdir(), "t3-ag-")), "agents.json");
    writeFileSync(file, JSON.stringify({ agents: [{ id: "acp1", name: "A", command: "x" }, { id: "p1", name: "P", type: "process", command: "tool", args: ["-p", "{{prompt}}"] }] }));
    const loaded = loadAgentsConfig(file);
    expect(loaded.agents.map((a) => a.id)).toEqual(["acp1"]);
    expect(loaded.processAgents).toEqual([expect.objectContaining({ id: "p1", type: "process", output: "json", resultPath: "result" })]);
  });
});
