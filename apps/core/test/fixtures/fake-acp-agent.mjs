// A small ACP agent for tests, written with the official SDK. What it does depends on
// the prompt text: "hello", "write", "escape", "wait", "silent", "slowtool", "quota", "crash", "image".
// FAKE_ACP_AUTH=1 makes session/new ask for a login; FAKE_ACP_VERSION sets the protocol version.
import { Readable, Writable } from "node:stream";
import { join } from "node:path";
import * as acp from "@agentclientprotocol/sdk";

const sessions = new Map();
let cancelled = () => {};

const update = (client, sessionId, u) => client.notify(acp.methods.client.session.update, { sessionId, update: u });

const app = acp
  .agent({ name: "fake-acp" })
  .onRequest(acp.methods.agent.initialize, () => ({
    protocolVersion: Number(process.env.FAKE_ACP_VERSION ?? acp.PROTOCOL_VERSION),
    agentCapabilities: { promptCapabilities: { image: process.env.FAKE_ACP_NO_IMAGE !== "1" } },
    authMethods: [],
  }))
  .onRequest(acp.methods.agent.session.new, ({ params }) => {
    if (process.env.FAKE_ACP_AUTH === "1") throw acp.RequestError.authRequired();
    const sessionId = `s${sessions.size + 1}`;
    sessions.set(sessionId, { cwd: params.cwd, turns: 0, mcp: params.mcpServers.map((m) => m.name) });
    return { sessionId };
  })
  .onNotification(acp.methods.agent.session.cancel, () => cancelled())
  .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
    const s = sessions.get(params.sessionId);
    s.turns++;
    const text = params.prompt.filter((b) => b.type === "text").map((b) => b.text).join(" ");
    const say = (t) => update(client, params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });

    if (text.includes("crash")) process.exit(2);
    if (text.includes("what do you have")) {
      const blocks = params.prompt.filter((b) => b.type === "text").length;
      await say(JSON.stringify({ port: process.env.T3_CORE_PORT ?? null, token: process.env.T3_CORE_TOKEN ? "set" : null, mcp: s.mcp, guide: blocks > 1 && params.prompt[0].text.includes("t3lab") }));
      return { stopReason: "end_turn" };
    }
    if (text.includes("quota")) throw new acp.RequestError(-32603, "You have hit your usage limit. Try again at 5pm.");
    if (text.includes("silent")) {
      // Sends nothing at all until it is cancelled (an agent that hangs).
      await new Promise((r) => (cancelled = r));
      return { stopReason: "cancelled" };
    }
    if (text.includes("slowtool")) {
      // Starts an action that never finishes, and sends nothing more until it is cancelled.
      await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "b1", title: "Run the full model check", kind: "execute", status: "in_progress", rawInput: { command: "check --all" } });
      await new Promise((r) => (cancelled = r));
      return { stopReason: "cancelled" };
    }
    if (text.includes("wait")) {
      await say("Working");
      await new Promise((r) => (cancelled = r));
      return { stopReason: "cancelled" };
    }
    if (text.includes("image")) {
      await say(`I got ${params.prompt.filter((b) => b.type === "image").length} image(s).`);
      return { stopReason: "end_turn" };
    }
    if (text.includes("escape")) {
      try {
        await client.request(acp.methods.client.fs.readTextFile, { sessionId: params.sessionId, path: "/etc/hostname" });
        await say("read it");
      } catch (e) {
        await say(`refused: ${e.message}`);
      }
      return { stopReason: "end_turn" };
    }
    if (text.includes("write")) {
      await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "w1", title: "Write report.md", kind: "edit", status: "pending", rawInput: { path: "report.md" } });
      const answer = await client.request(acp.methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: { toolCallId: "w1" },
        options: [
          { optionId: "yes", name: "Allow", kind: "allow_once" },
          { optionId: "always", name: "Always allow", kind: "allow_always" },
          { optionId: "no", name: "Reject", kind: "reject_once" },
        ],
      });
      if (answer.outcome.outcome === "selected" && answer.outcome.optionId === "yes") {
        await client.request(acp.methods.client.fs.writeTextFile, { sessionId: params.sessionId, path: join(s.cwd, "report.md"), content: "# Report\n14 clashes" });
        await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w1", status: "completed", content: [{ type: "content", content: { type: "text", text: "report.md written" } }] });
        await say(`Wrote the report (option ${answer.outcome.optionId}).`);
      } else {
        await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w1", status: "failed" });
        await say(`Not allowed (${answer.outcome.outcome === "selected" ? answer.outcome.optionId : "cancelled"}).`);
      }
      return { stopReason: "end_turn" };
    }
    // "hello": think, plan, read a file through the client, answer in two chunks.
    await update(client, params.sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Read the notes first." } });
    await update(client, params.sessionId, { sessionUpdate: "plan", entries: [{ content: "Read notes.txt", priority: "high", status: "in_progress" }] });
    await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "r1", title: "Read notes.txt", kind: "read", status: "in_progress", rawInput: { path: "notes.txt" } });
    const { content } = await client.request(acp.methods.client.fs.readTextFile, { sessionId: params.sessionId, path: join(s.cwd, "notes.txt"), line: 2, limit: 1 });
    await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "r1", status: "completed", content: [{ type: "content", content: { type: "text", text: content } }] });
    await say("Hel");
    await say(`lo. Turn ${s.turns}. Line 2 says: ${content}`);
    return { stopReason: "end_turn" };
  });

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
