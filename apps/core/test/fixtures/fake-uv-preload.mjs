// Windows stand-in for an executable `uv`: a #!/bin/sh stub cannot be started there, and Node refuses to
// start a .cmd file without a shell. The tests use the node binary itself as `uv` and set
//   NODE_OPTIONS=--import <this file>
// `node venv ...` / `node pip ...` / `node sync ...` then run the fake instead of looking for a script
// of that name. Anything else (a real script as argv[1]) is left alone, so child Node programs that
// inherit NODE_OPTIONS still run.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const sub = basename(process.argv[1] ?? "");
if (sub === "venv" || sub === "pip") {
  process.argv = [process.argv[0], "fake-uv", sub, ...process.argv.slice(2)];
  await import("./fake-uv.mjs");
  process.exit(0);
}
if (sub === "sync" && process.env.FAKE_UV_SYNC_LOG) {
  // The knowledge worker's `uv sync`: record the arguments and make the venv's python.
  appendFileSync(process.env.FAKE_UV_SYNC_LOG, `${["sync", ...process.argv.slice(2)].join(" ")}\n`);
  const venv = process.env.UV_PROJECT_ENVIRONMENT;
  for (const d of ["bin", "Scripts"]) mkdirSync(join(venv, d), { recursive: true });
  writeFileSync(join(venv, "bin", "python"), "");
  writeFileSync(join(venv, "Scripts", "python.exe"), "");
  process.exit(0);
}
