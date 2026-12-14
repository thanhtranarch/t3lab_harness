import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BusEvent, PermissionRequestedPayload, ServerMessage } from "@t3lab/protocol";
// The CLI does not depend on the Core; the test starts a real one from the workspace.
import { startCore, type Core } from "../../core/src/app.js";
import { loadConfig } from "../../core/src/config.js";
import { ProviderRegistry } from "../../core/src/providers/registry.js";
import { FilesServer } from "../../core/src/tools/files.js";
import { ToolHost } from "../../core/src/tools/host.js";
import { connect } from "../src/connect.js";
import { run } from "../src/run.js";

let core: Core;
const root = mkdtempSync(join(tmpdir(), "t3-cli-"));
writeFileSync(join(root, "spec.txt"), "x".repeat(5000));

const exec = async (...argv: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, {
    out: (s) => out.push(s), err: (s) => err.push(s), stdin: async () => '{"path":"from-stdin.txt","text":"hi"}', env: {},
    rpc: () => connect({ port: core.port, token: "cli-token" }),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

beforeAll(async () => {
  const tools = new ToolHost();
  tools.add(new FilesServer());
  // Ask (an IT policy cap): the default, Auto, would run the CLI's write without asking.
  core = await startCore({ ...loadConfig({}), port: 0, token: "t", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers: new ProviderRegistry(), tools, policy: { maxMode: "ask" } });
  const [p] = core.store.listProjects();
  core.store.updateProject(p!.id, { rootFolder: root });
});
afterAll(() => core.close());

/** Plays the user in the app: approves (or denies) the next write call from any chat. */
function approver(decision: "allow_once" | "deny") {
  const ws = new WebSocket(`ws://127.0.0.1:${core.port}/ws?token=t`);
  const seen: BusEvent[] = [];
  const ready = new Promise<void>((resolve) => {
    ws.onmessage = (m) => {
      if ((JSON.parse(String(m.data)) as { id?: number }).id === 1) resolve();
      onMessage(m);
    };
  });
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "approvals.subscribe", params: {} }));
  const onMessage = (m: MessageEvent) => {
    const msg = JSON.parse(String(m.data)) as ServerMessage;
    if ("type" in msg && msg.type === "approval") {
      seen.push(msg.event);
      if (msg.event.type === "permission.requested") {
        ws.send(JSON.stringify({ id: 2, method: "permission.respond", params: { requestId: (msg.event.payload as PermissionRequestedPayload).requestId, decision } }));
      }
    }
  };
  return { seen, ready, close: () => ws.close() };
}

describe("t3lab CLI against a real Core", () => {
  it("prints the guide without a Core", async () => {
    const r = await run(["guide"], { out: (s) => expect(s).toMatch(/t3lab tools/), err: () => {}, stdin: async () => "", env: {} });
    expect(r).toBe(0);
  });

  it("lists tools and shows help", async () => {
    const tools = await exec("tools");
    expect(tools.code).toBe(0);
    expect(tools.out).toMatch(/^files\.list +read /m);
    expect(tools.out).toMatch(/^files\.write +ASKS /m);
    expect((await exec("help", "read")).out).toMatch(/^Run: t3lab call files\.read path=…$/m);
    expect((await exec("help", "nope")).code).toBe(2);
  });

  it("runs a read tool and cuts long output", async () => {
    const r = await exec("call", "files.read", "path=spec.txt", "--max-chars", "100");
    expect(r.code).toBe(0);
    expect(r.out).toBe(`${"x".repeat(100)}\n[showing characters 0-100 of 5000; next: --offset 100]`);
  });

  it("asks the user before a write, and records the call in the Agent CLI chat", async () => {
    const user = approver("allow_once");
    await user.ready;
    const r = await exec("call", "files.write", "--input", "-", "--client", "claude-code");
    user.close();
    expect(r.err).toMatch(/Waiting for approval/);
    expect(r.out).toMatch(/^Wrote 2 characters to from-stdin\.txt$/);
    expect(readFileSync(join(root, "from-stdin.txt"), "utf8")).toBe("hi");
    expect(user.seen.map((e) => e.type)).toEqual(["permission.requested", "permission.resolved"]);
    const chat = core.store.listConversations().find((c) => c.title === "Agent CLI")!;
    const events = core.store.events(chat.id).slice(-4); // the read call from the test above is in the same chat
    expect(events.map((e) => e.type)).toEqual(["tool.call", "permission.requested", "permission.resolved", "tool.result"]);
    expect(events[0]!.from).toMatchObject({ kind: "agent", label: "claude-code (CLI)" });
  });

  it("exits 1 when the user denies", async () => {
    const user = approver("deny");
    await user.ready;
    const r = await exec("call", "write", "path=no.txt", "text=x");
    user.close();
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/did not allow/);
  });

  it("exits 3 with a hint when the Core cannot be found", async () => {
    const err: string[] = [];
    const code = await run(["tools"], { out: () => {}, err: (s) => err.push(s), stdin: async () => "", env: { T3_DATA_DIR: root } });
    expect(code).toBe(3);
    expect(err[0]).toMatch(/T3_CLI_ACCESS=1/);
  });

  it("gives the CLI token tools only, so an agent cannot approve its own calls", async () => {
    const rpc = await connect({ port: core.port, token: "cli-token" });
    await expect(rpc.call("tools.list", {})).resolves.toBeInstanceOf(Array);
    await expect(rpc.call("permission.respond", { requestId: "x", decision: "allow_once" })).rejects.toThrow(/CLI token cannot call permission.respond/);
    await expect(rpc.call("chat.send", { conversationId: "c", accountId: "a", model: "m", text: "hi" })).rejects.toThrow(/cannot call chat.send/);
    await expect(rpc.call("approvals.subscribe", {})).rejects.toThrow(/cannot call/);
    rpc.close();
  });
});
