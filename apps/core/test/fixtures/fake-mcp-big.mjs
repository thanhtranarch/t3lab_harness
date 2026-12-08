// A hand-written MCP server over stdio (JSON-RPC, one message per line): tool "big" answers with a text of args.mb megabytes
// (one single line on stdout), tool "small" with "small ok". Used for the large-result tests.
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
    if (m.id === undefined) continue;
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "big", version: "1" } } });
    else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [tool("big"), tool("small")] } });
    else if (m.method === "tools/call") {
      const mb = m.params.name === "big" ? Number(m.params.arguments?.mb ?? 1) : 0;
      const text = m.params.name === "big" ? "x".repeat(mb * 1024 * 1024) : "small ok";
      send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } });
    } else send({ jsonrpc: "2.0", id: m.id, result: {} });
  }
});
