#!/usr/bin/env node
import { runHub } from "./hub.js";
import { runMcp } from "./mcp.js";
import { run } from "./run.js";

const readStdin = async () => {
  let s = "";
  for await (const chunk of process.stdin) s += chunk;
  return s;
};

const argv = process.argv.slice(2);
if (argv[0] === "hub") {
  // `t3lab hub` is a long-running stdio MCP relay for agents the app starts (5.4).
  // It exits when the relay ends, even though stdin may still be open.
  process.exit(await runHub({ env: process.env, stdin: process.stdin, stdout: process.stdout, err: (s) => process.stderr.write(`${s}\n`) }));
}
if (argv[0] === "mcp") {
  // `t3lab mcp` is a stdio MCP server for apps outside the Harness (Claude Desktop, Codex, Antigravity).
  process.exit(await runMcp({ env: process.env, stdin: process.stdin, stdout: process.stdout, err: (s) => process.stderr.write(`${s}\n`) }));
}
process.exitCode = await run(argv, {
  out: (s) => process.stdout.write(`${s}\n`),
  err: (s) => process.stderr.write(`${s}\n`),
  stdin: readStdin,
  env: process.env,
});
