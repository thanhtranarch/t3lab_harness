// An ACP agent for the spawn tests (agentSpawn.test.ts). At start it writes FAKE_REPORT (JSON): its
// arguments, whether it sees ANTHROPIC_API_KEY and T3_CORE_TOKEN, and the pid of the child it
// started when FAKE_GRANDCHILD=1. FAKE_HANG=1: never answers initialize.
// Prompts: "hello" answers with its arguments; "wait" waits for session/cancel; "deaf" never ends
// and ignores session/cancel.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

const report = { argv: process.argv.slice(2), apiKey: process.env.ANTHROPIC_API_KEY ?? null, token: process.env.T3_CORE_TOKEN ?? null, pid: process.pid };
if (process.env.FAKE_GRANDCHILD === "1") {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  report.grandchild = child.pid;
}
if (process.env.FAKE_REPORT) writeFileSync(process.env.FAKE_REPORT, JSON.stringify(report));

let cancelled = () => {};
const update = (client, sessionId, u) => client.notify(acp.methods.client.session.update, { sessionId, update: u });

const app = acp
  .agent({ name: "fake-acp-spawn" })
  .onRequest(acp.methods.agent.initialize, () =>
    process.env.FAKE_HANG === "1" ? new Promise(() => {}) : { protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: {}, authMethods: [] },
  )
  .onRequest(acp.methods.agent.session.new, () => ({ sessionId: "s1" }))
  .onNotification(acp.methods.agent.session.cancel, () => cancelled())
  .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
    const text = params.prompt.filter((b) => b.type === "text").map((b) => b.text).join(" ");
    const say = (t) => update(client, params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });
    if (text.includes("deaf")) {
      await say("Working");
      return new Promise(() => {});
    }
    if (text.includes("wait")) {
      const stop = new Promise((r) => (cancelled = r));
      await say("Working");
      await stop;
      return { stopReason: "cancelled" };
    }
    await say(`argv ${JSON.stringify(report.argv)}`);
    return { stopReason: "end_turn" };
  });

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
