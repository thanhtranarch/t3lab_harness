#!/usr/bin/env node
import { startCore } from "./app.js";
import { agentOwnTools } from "./agents/ownToolsConfig.js";
import { appendPath } from "./agents/ownTools.js";
import { loadConfig } from "./config.js";

// A stray error in one request, socket or timer must not end every run in flight: log it and go on.
process.on("uncaughtException", (err) => console.error("[core] uncaught exception:", err));
process.on("unhandledRejection", (reason) => console.error("[core] unhandled rejection:", reason));

const cfg = loadConfig();
// Agents installed with the app's own npm or uv are found, and start, like the ones on the user's PATH.
const own = agentOwnTools(cfg);
if (own) process.env.PATH = appendPath(process.env.PATH, own.binDirs());
const core = await startCore(cfg);

// The Shell reads this one line from stdout to learn where the Core listens.
// It is the only stdout output; logs go to stderr.
// `web`: the web shell's id and token, for the pairing link the Shell opens (roadmap/ws-web-shell.md).
process.stdout.write(`T3_CORE_READY ${JSON.stringify({ port: core.port, token: core.token, web: core.webShell })}\n`);
console.error(`[core] listening on 127.0.0.1:${core.port}, data in ${cfg.dataDir}`);
console.error(`[core] providers: ${core.providers.list().map((p) => p.id).join(", ")}`);

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await core.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
// The Shell closes stdin when it exits, so the Core never outlives the app.
process.stdin.on("end", shutdown);
process.stdin.resume();
