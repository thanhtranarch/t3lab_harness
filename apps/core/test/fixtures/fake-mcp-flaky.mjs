// A hand-written MCP server over stdio (JSON-RPC, one message per line) that misbehaves on purpose.
// Env: FAKE_STDERR_MB (write that much stderr before answering tools/list), FAKE_DIE_AFTER_CALLS (exit after N tools/call
// replies), FAKE_DIE_ON_START (exit at once), FAKE_STATE (a file: counts the starts, so a later start can behave), FAKE_MARK (a file
// written when the server starts).
import { appendFileSync, existsSync, readFileSync } from "node:fs";

if (process.env.FAKE_DIE_ON_START === "1") process.exit(3);
const starts = (() => {
  const f = process.env.FAKE_STATE;
  if (!f) return 1;
  appendFileSync(f, "x");
  return readFileSync(f, "utf8").length;
})();
const mb = Number(process.env.FAKE_STDERR_MB ?? 0);
if (mb > 0) {
  const line = `${"e".repeat(1023)}\n`;
  for (let i = 0; i < mb * 1024; i++) process.stderr.write(line);
}
process.stderr.write(`started ${starts}\n`);
let calls = 0;
let extra = false;
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const tool = (name) => ({ name, description: name, inputSchema: { type: "object" }, annotations: { readOnlyHint: true } });
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: "flaky", version: "1" } } });
    else if (m.method === "ping" && process.env.FAKE_IGNORE_PING === "1" && starts === 1) continue;
    else if (m.method === "ping") send({ jsonrpc: "2.0", id: m.id, result: {} });
    else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: extra ? [tool("a"), tool("b"), tool("c")] : [tool("a")] } });
    else if (m.method === "tools/call") {
      calls++;
      send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `${m.params.name} ok (start ${starts}, call ${calls})` }] } });
      if (m.params.name === "grow") {
        extra = true;
        send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      }
      const die = Number(process.env.FAKE_DIE_AFTER_CALLS ?? 0);
      if (die && calls >= die && !(process.env.FAKE_ONLY_FIRST_START === "1" && starts > 1)) setTimeout(() => process.exit(1), 20);
    }
  }
});
void existsSync;
