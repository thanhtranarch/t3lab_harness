// A stand-in for the bundled uv in the catalogue install tests. Records each call, then:
//   venv <dir> ...                         makes <dir>/bin
//   pip install --require-hashes -r <req> --python <venv>
//                                          checks the flags and writes <venv>/bin/<FAKE_UV_COMMAND>,
//                                          a script that starts the demo MCP server.
import { appendFileSync, chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (process.env.FAKE_UV_LOG) appendFileSync(process.env.FAKE_UV_LOG, `${JSON.stringify({ args, cache: process.env.UV_CACHE_DIR, python: process.env.UV_PYTHON_INSTALL_DIR })}\n`);
const demo = fileURLToPath(new URL("./demo-mcp-server.mjs", import.meta.url));
if (args[0] === "venv") {
  mkdirSync(join(args[1], "bin"), { recursive: true });
} else if (args[0] === "pip" && args[1] === "install") {
  if (!args.includes("--require-hashes")) {
    console.error("refusing: no --require-hashes");
    process.exit(3);
  }
  const req = args[args.indexOf("-r") + 1];
  const venv = args[args.indexOf("--python") + 1];
  if (!req || !existsSync(req)) {
    console.error(`no requirements file ${req}`);
    process.exit(4);
  }
  if (process.env.FAKE_UV_FAIL) {
    console.error("ERROR: Hash mismatch for some-package");
    process.exit(1);
  }
  const exe = join(venv, "bin", process.env.FAKE_UV_COMMAND ?? "server");
  writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${demo}" "$@"\n`);
  chmodSync(exe, 0o755);
} else {
  console.error(`fake uv: unknown ${args.join(" ")}`);
  process.exit(2);
}
