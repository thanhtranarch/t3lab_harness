// A small ACP agent for tests, written with the official SDK. What it does depends on
// the prompt text: "hello", "write", "escape", "wait", "silent", "slowtool", "longtool", "quota", "crash", "image".
// FAKE_ACP_AUTH=1 makes session/new ask for a login; FAKE_ACP_VERSION sets the protocol version.
import { writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import { join } from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// "hub {json}" calls a tool of the Harness Hub over the MCP server it got in session/new
// ({"tool": "agent_delegate", "args": {...}}); "hub tools" lists the Hub's tools.
async function hubClient(s) {
  if (s.hub) return s.hub;
  const cfg = s.servers.find((m) => m.name === "t3lab-hub");
  if (!cfg) throw new Error("no t3lab-hub server in session/new");
  const transport = new StdioClientTransport({ command: cfg.command, args: cfg.args, env: { ...Object.fromEntries(cfg.env.map((e) => [e.name, e.value])), PATH: process.env.PATH ?? "" }, stderr: "pipe" });
  const c = new Client({ name: "fake-acp", version: "1.0.0" });
  await c.connect(transport);
  s.hub = c;
  return c;
}

const sessions = new Map();
let cancelled = () => {};
// Listen for session/cancel before telling the client anything: a client that cancels as soon as
// it sees an update must never find the agent still deaf to the cancel.
const untilCancelled = () => new Promise((r) => (cancelled = r));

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
    sessions.set(sessionId, { cwd: params.cwd, turns: 0, mcp: params.mcpServers.map((m) => m.name), servers: params.mcpServers, mode: "agent" });
    // FAKE_ACP_MODES=1 offers session modes like codex-acp does.
    if (process.env.FAKE_ACP_MODES === "1") return { sessionId, modes: { currentModeId: "agent", availableModes: [{ id: "read-only", name: "Read only" }, { id: "agent", name: "Auto review" }, { id: "agent-full-access", name: "Full access" }] } };
    return { sessionId };
  })
  .onRequest(acp.methods.agent.session.setMode, ({ params }) => {
    sessions.get(params.sessionId).mode = params.modeId;
    return {};
  })
  .onNotification(acp.methods.agent.session.cancel, () => cancelled())
  .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
    const s = sessions.get(params.sessionId);
    s.turns++;
    const text = params.prompt.filter((b) => b.type === "text").map((b) => b.text).join(" ");
    const say = (t) => update(client, params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });

    if (text.includes("crash")) process.exit(2);
    if (text === "mode?") {
      await say(`mode=${s.mode}`);
      return { stopReason: "end_turn" };
    }
    if (text === "own edit" || text.includes("own-edit")) {
      // An edit with the agent's own tools, not fs/write_text_file (as Codex and Claude Code do): only the read-only mode asks first.
      await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "oe", title: "Edit own.md", kind: "edit", status: "pending", rawInput: { path: "own.md" } });
      let ok = s.mode !== "read-only";
      if (!ok) {
        const answer = await client.request(acp.methods.client.session.requestPermission, { sessionId: params.sessionId, toolCall: { toolCallId: "oe", title: "Edit own.md", kind: "edit", locations: [{ path: join(s.cwd, "own.md") }] }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
        ok = answer.outcome.outcome === "selected" && answer.outcome.optionId === "yes";
      }
      if (ok) writeFileSync(join(s.cwd, "own.md"), "# Own\n");
      await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "oe", status: ok ? "completed" : "failed" });
      await say(ok ? "edited" : "not allowed");
      return { stopReason: "end_turn" };
    }
    // Hub 2 test behaviours. FAKE_NAME tells two copies of this agent apart.
    const me = process.env.FAKE_NAME ?? "fake";
    if (text.startsWith("Handoff in T3Lab Harness")) {
      const note = text.split("\n---\n").at(-1).trim();
      await say(`${me} continues after the handoff (summary of ${text.split("\n---\n")[0].length} characters). Message: ${note}`);
      return { stopReason: "end_turn" };
    }
    if (text.includes("Reply with one line: CHOICE:")) {
      // The judge: "pick X" in the rubric names the answer; "merge X" merges on X.
      const pick = /\bpick ([A-D])\b/.exec(text)?.[1];
      const merge = /\bmerge ([A-D])\b/.exec(text)?.[1];
      if (merge) await say(`CHOICE: MERGE BASE ${merge}\nREASON: Both are useful; ${merge} is the better base.\nMerged answer from ${me}.`);
      else if (pick) await say(`CHOICE: ${pick}\nREASON: The rubric asked for ${pick}.`);
      else await say("I cannot decide.");
      return { stopReason: "end_turn" };
    }
    if (text.includes("Reply with one line: NEXT:")) {
      // A group chat's moderator: "mod=a,b,DONE" in the task lists its answers by turn ("bad" is not
      // a usable answer); past the end of the list it says DONE.
      const turn = Number(/Turns so far: (\d+)/.exec(text)?.[1] ?? 0);
      const plan = /\bmod=([\w,-]+)/.exec(text)?.[1]?.split(",") ?? [];
      const next = plan[turn];
      await say(!next ? "NEXT: DONE" : next === "bad" ? "I think the second agent should talk now." : `NEXT: ${next}`);
      return { stopReason: "end_turn" };
    }
    if (text.includes("of a group chat in T3Lab Harness")) {
      // A group chat speaker: says its turn and the last turn of the transcript it saw
      // (a native speaker's echo quotes the transcript, so count turn numbers, not lines).
      const turn = /^Turn (\d+) of at most/m.exec(text)?.[1] ?? "?";
      const seen = Math.max(0, ...[...text.matchAll(/^Turn (\d+), /gm)].map((m) => Number(m[1])));
      if (text.includes(`fail-${me}`)) throw new acp.RequestError(-32603, `${me} failed on purpose`);
      if (text.includes(`hold-${me}`)) {
        await say("Working");
        await new Promise((r) => (cancelled = r));
        return { stopReason: "cancelled" };
      }
      // "slow-<id>": takes a moment, so a test can write to the group chat during the turn.
      if (text.includes(`slow-${me} `)) await new Promise((r) => setTimeout(r, 1500));
      await say(`[${me}] turn ${turn}, saw ${seen}`);
      return { stopReason: "end_turn" };
    }
    if (text.includes("of the pipeline") && text.includes("pipe-write")) {
      await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "pw1", title: "Write step.md", kind: "edit", status: "pending", rawInput: { path: "step.md" } });
      const answer = await client.request(acp.methods.client.session.requestPermission, { sessionId: params.sessionId, toolCall: { toolCallId: "pw1" }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
      if (answer.outcome.outcome === "selected" && answer.outcome.optionId === "yes") await client.request(acp.methods.client.fs.writeTextFile, { sessionId: params.sessionId, path: join(s.cwd, "step.md"), content: `# Step by ${me}\n` });
      await say(`[${me}] wrote step.md`);
      return { stopReason: "end_turn" };
    }
    if (text.includes("of the pipeline")) {
      const task = /Original task:\n(.*)/.exec(text)?.[1] ?? "";
      const prev = /Output of step \d+ \([^)]*\):\n(.*)/.exec(text)?.[1] ?? "";
      if (text.includes(`fail-${me}`)) throw new acp.RequestError(-32603, `${me} failed on purpose`);
      if (text.includes(`hold-${me}`)) {
        const stop = untilCancelled();
        await say("Working");
        await stop;
        return { stopReason: "cancelled" };
      }
      await say(`[${me}] task=${task} previous=${prev || "-"}`);
      return { stopReason: "end_turn" };
    }
    if (text.includes("agents at once through T3Lab Harness")) {
      if (text.includes(`fail-${me}`)) throw new acp.RequestError(-32603, `${me} failed on purpose`);
      if (text.includes("par-write")) {
        await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "pw", title: `Write ${me}.md`, kind: "edit", status: "pending", rawInput: { path: `${me}.md` } });
        try {
          await client.request(acp.methods.client.fs.writeTextFile, { sessionId: params.sessionId, path: join(s.cwd, "shared.md"), content: `# From ${me}\n` });
        } catch (e) {
          // A read-only agent of a several-agent message: the refusal is the answer.
          await say(`Write refused: ${e.message}`);
          return { stopReason: "end_turn" };
        }
        await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "pw", status: "completed" });
      }
      if (text.includes("multi-hold")) {
        // A lane that keeps running until it is stopped (a test calls tools for it meanwhile).
        const stop = untilCancelled();
        await say("Working");
        await stop;
        return { stopReason: "cancelled" };
      }
      if (text.includes("multi-hub")) {
        // A several-agent lane that calls a Hub tool: a read-only one is refused by its tool scope.
        const c = await hubClient(s);
        const r = await c.callTool({ name: "memory_save", arguments: { kind: "fact", body: `fact from ${me}` } }, undefined, { timeout: 60_000 });
        await say(`HUB${r.isError ? "(error)" : ""}: ${r.content.map((x) => x.text).join("")}`);
        return { stopReason: "end_turn" };
      }
      // "par-hub-<id> {tool, args}" on its own line: this child calls a Hub tool (a delegate, subagents of its own).
      const own = new RegExp(`^par-hub-${me} (\\{.*\\})$`, "m").exec(text);
      if (own) {
        const c = await hubClient(s);
        const { tool, args } = JSON.parse(own[1]);
        const r = await c.callTool({ name: tool, arguments: args ?? {} }, undefined, { timeout: 60_000 });
        await say(`HUB${r.isError ? "(error)" : ""}: ${r.content.map((x) => x.text).join("")}`);
        return { stopReason: "end_turn" };
      }
      await say(`Answer from ${me}.`);
      return { stopReason: "end_turn" };
    }
    if (/as subagent \d+ of \d+ through T3Lab Harness/.test(text)) {
      // A subagent (subagents_run): its own task is the line after the first; "fail-<id>", "hold-<id>" and "sub-write" as above.
      const task = text.split("\n")[1] ?? "";
      if (task.includes(`fail-${me}`)) throw new acp.RequestError(-32603, `${me} failed on purpose`);
      if (task.includes(`hold-${me}`)) {
        const stop = untilCancelled();
        await say("Working");
        await stop;
        return { stopReason: "cancelled" };
      }
      if (task.includes("sub-write")) {
        await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "sw", title: `Write ${me}.md`, kind: "edit", status: "pending", rawInput: { path: "shared.md" } });
        await client.request(acp.methods.client.fs.writeTextFile, { sessionId: params.sessionId, path: join(s.cwd, "shared.md"), content: `# From ${me}\n` });
        await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "sw", status: "completed" });
      }
      const others = text.includes("The other subagents work on") ? "others listed" : "alone";
      await say(`Subagent ${me} did: ${task} (${others}).`);
      return { stopReason: "end_turn" };
    }
    if (/(?:^|\n)hub env\s*$/m.test(text)) {
      const cfg = s.servers.find((m) => m.name === "t3lab-hub");
      await say(JSON.stringify(cfg ?? null));
      return { stopReason: "end_turn" };
    }
    const twice = /(?:^|\n)hub([2-9]) (\{.*\})\s*$/m.exec(text);
    if (twice) {
      // Two calls at once (one delegate at a time is allowed).
      const c = await hubClient(s);
      const { tool, args } = JSON.parse(twice[2]);
      const rs = await Promise.all(Array.from({ length: Number(twice[1]) }, (_, i) => i).map(() => c.callTool({ name: tool, arguments: args ?? {} }, undefined, { timeout: 120_000 })));
      await say(rs.map((r, i) => `HUB${i}${r.isError ? "(error)" : ""}: ${r.content.map((x) => x.text).join("")}`).join("\n"));
      return { stopReason: "end_turn" };
    }
    const hub = /(?:^|\n)hub (tools|\{.*\})\s*$/m.exec(text);
    if (hub) {
      try {
        const c = await hubClient(s);
        if (hub[1] === "tools") {
          await say((await c.listTools()).tools.map((t) => t.name).join(","));
          return { stopReason: "end_turn" };
        }
        const { tool, args } = JSON.parse(hub[1]);
        const stop = new Promise((r) => (cancelled = () => r("cancelled")));
        const r = await Promise.race([c.callTool({ name: tool, arguments: args ?? {} }, undefined, { timeout: 120_000 }), stop]);
        if (r === "cancelled") return { stopReason: "cancelled" };
        await say(`HUB${r.isError ? "(error)" : ""}: ${r.content.map((x) => x.text).join("")}`);
      } catch (e) {
        await say(`HUB failed: ${e.message}`);
      }
      return { stopReason: "end_turn" };
    }
    if (text.includes("runtime env")) {
      await say(JSON.stringify({ var: process.env.FAKE_RUNTIME_VAR ?? null }));
      return { stopReason: "end_turn" };
    }
    if (text.includes("what do you have")) {
      const blocks = params.prompt.filter((b) => b.type === "text").length;
      await say(JSON.stringify({ port: process.env.T3_CORE_PORT ?? null, token: process.env.T3_CORE_TOKEN ? "set" : null, mcp: s.mcp, guide: blocks > 1 && params.prompt[0].text.includes("t3lab") }));
      return { stopReason: "end_turn" };
    }
    if (text.includes("quota")) throw new acp.RequestError(-32603, "You have hit your usage limit. Try again at 5pm.");
    const long = /longtool (\d+)( quiet)?/.exec(text);
    if (long) {
      // An action that runs for a while with no update at all (an install, a scan of a folder), then
      // ends. "quiet": after it the agent sends nothing more until it is cancelled.
      const stop = untilCancelled();
      await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "l1", title: "pip install ezdxf", kind: "execute", status: "in_progress", rawInput: { command: "pip install ezdxf" } });
      const ended = await Promise.race([stop.then(() => "cancelled"), new Promise((r) => setTimeout(() => r("done"), Number(long[1])))]);
      if (ended === "cancelled") return { stopReason: "cancelled" };
      await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "l1", status: "completed", content: [{ type: "content", content: { type: "text", text: "Successfully installed ezdxf" } }] });
      if (long[2]) {
        await stop;
        return { stopReason: "cancelled" };
      }
      await say("Installed.");
      return { stopReason: "end_turn" };
    }
    if (text.includes("silent")) {
      // Sends nothing at all until it is cancelled (an agent that hangs).
      await untilCancelled();
      return { stopReason: "cancelled" };
    }
    if (text.includes("slowtool")) {
      // Starts an action that never finishes, and sends nothing more until it is cancelled.
      const stop = untilCancelled();
      await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: "b1", title: "Run the full model check", kind: "execute", status: "in_progress", rawInput: { command: "check --all" } });
      await stop;
      return { stopReason: "cancelled" };
    }
    if (text.includes("wait")) {
      const stop = untilCancelled();
      await say("Working");
      await stop;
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
