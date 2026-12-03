// A stand-in for `npm install -g <pkg>` (agentInstall.test.ts). FAKE_NPM_MODE: ok (prints and puts
// FAKE_NPM_PROVIDES on PATH, in FAKE_NPM_BIN), fail (exit 3) or hang (waits until killed).
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const mode = process.env.FAKE_NPM_MODE ?? "ok";
if (process.env.FAKE_NPM_CALLS) appendFileSync(process.env.FAKE_NPM_CALLS, `${JSON.stringify(args)}\n`);
console.log(`added 1 package: ${args.at(-1)}`);
if (mode === "fail") {
  console.error("npm ERR! code E404");
  process.exit(3);
}
if (mode === "hang") {
  if (process.env.FAKE_NPM_PID) writeFileSync(process.env.FAKE_NPM_PID, String(process.pid));
  setInterval(() => {}, 1000);
} else {
  const name = process.env.FAKE_NPM_PROVIDES;
  const bin = process.env.FAKE_NPM_BIN;
  if (name && bin) {
    if (process.platform === "win32") writeFileSync(join(bin, `${name}.cmd`), "@echo off\r\n");
    else writeFileSync(join(bin, name), "#!/bin/sh\n", { mode: 0o755 });
  }
}
