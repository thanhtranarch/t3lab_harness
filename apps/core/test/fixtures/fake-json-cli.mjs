// A fake non-interactive CLI for the process (JSON) agent tests (5.5). The prompt is the last
// argument, or stdin with FAKE_STDIN=1. What it does depends on the prompt:
// "sleep" waits (and starts a child that writes its pid to FAKE_PID_FILE), "fail" reports an
// error, "garbage" prints text that is not JSON, "exit" ends with code 3; anything else answers.
// FAKE_STREAM=1 prints stream-json lines instead of one result.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const readStdin = () => new Promise((resolve) => {
  let s = "";
  process.stdin.on("data", (d) => (s += d));
  process.stdin.on("end", () => resolve(s));
});

const prompt = process.env.FAKE_STDIN === "1" ? await readStdin() : process.argv.at(-1);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

if (prompt.includes("sleep")) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  if (process.env.FAKE_PID_FILE) writeFileSync(process.env.FAKE_PID_FILE, String(child.pid));
  setInterval(() => {}, 1000);
} else if (prompt.includes("garbage")) {
  process.stdout.write("this is not json\n");
} else if (prompt.includes("exit")) {
  process.stderr.write("fake-cli: something broke\n");
  process.exit(3);
} else if (process.env.FAKE_STREAM === "1") {
  out({ type: "system", subtype: "init" });
  for (const piece of ["Hello ", "from ", "the stream."]) out({ type: "stream_event", event: { delta: { type: "text_delta", text: piece } } });
  out({ type: "result", result: "Hello from the stream.", is_error: false });
} else if (prompt.includes("fail")) {
  out({ type: "result", result: "Not signed in. Run fake-cli login.", is_error: true });
} else {
  process.stdout.write("starting up\n");
  out({ type: "result", result: `Fake CLI answer to: ${prompt}`, is_error: false, cwd: process.cwd() });
}
