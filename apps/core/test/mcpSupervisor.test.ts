import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { McpStdioServer } from "../src/tools/mcp.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-mcp-flaky.mjs", import.meta.url));
const FAST = { backoffMs: [20, 20, 20, 20, 20], pingEveryMs: 0, waitReadyMs: 5000 };
const ctx = { signal: new AbortController().signal } as never;

const servers: McpStdioServer[] = [];
const dirs: string[] = [];
function make(env: Record<string, string>, opts: ConstructorParameters<typeof McpStdioServer>[1] = FAST) {
  const dir = mkdtempSync(join(tmpdir(), "t3-mcp-"));
  dirs.push(dir);
  const s = new McpStdioServer({ id: "flaky", command: process.execPath, args: [FAKE], env: { FAKE_STATE: join(dir, "starts"), ...env } }, opts);
  servers.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
async function until(f: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  expect(f()).toBe(true);
}

describe("MCP supervisor", () => {
  it("answers although the server wrote 2 MB to stderr first, and keeps only the tail", async () => {
    const s = make({ FAKE_STDERR_MB: "2" });
    await s.start();
    expect(s.info().status).toBe("ready");
    const r = await s.call("a", {}, ctx);
    expect(r.text).toMatch(/a ok/);
    // stdout and stderr are separate pipes: the answer can arrive before the last stderr line is read.
    await until(() => /started/.test(s.info().stderrTail?.at(-1) ?? ""));
    const tail = s.info().stderrTail ?? [];
    expect(tail.length).toBeGreaterThan(0);
    expect(tail.length).toBeLessThanOrEqual(20);
    expect(tail.every((l) => l.length <= 500)).toBe(true);
    expect(tail.at(-1)).toMatch(/started/);
  });

  it("starts a server again that exited, and the next call runs", async () => {
    const s = make({ FAKE_DIE_AFTER_CALLS: "1", FAKE_ONLY_FIRST_START: "1" });
    await s.start();
    expect((await s.call("a", {}, ctx)).text).toMatch(/start 1/);
    await until(() => s.info().restarts === 1 && s.info().status === "ready");
    expect(s.info().restarts).toBe(1);
    expect((await s.call("a", {}, ctx)).text).toMatch(/start 2/);
  });

  it("a call made while the server restarts waits for it", async () => {
    const s = make({ FAKE_DIE_AFTER_CALLS: "1", FAKE_ONLY_FIRST_START: "1" }, { ...FAST, backoffMs: [300] });
    await s.start();
    await s.call("a", {}, ctx);
    await until(() => s.info().status !== "ready");
    expect((await s.call("a", {}, ctx)).text).toMatch(/start 2/);
  });

  it("gives up after 5 restarts and says why", async () => {
    const s = make({ FAKE_DIE_ON_START: "1" });
    await s.start();
    await until(() => /stopped restarting/i.test(s.info().detail ?? ""));
    expect(s.info().status).toBe("error");
    expect(s.info().restarts).toBe(5);
    const r = await s.call("a", {}, ctx);
    expect(r.isError).toBe(true);
  });

  it("stop() cancels a pending restart", async () => {
    const s = make({ FAKE_DIE_ON_START: "1" }, { ...FAST, backoffMs: [200] });
    await s.start();
    await s.stop();
    await new Promise((r) => setTimeout(r, 500));
    expect(s.info().status).toBe("stopped");
    expect(s.info().restarts ?? 0).toBe(0);
  });

  it("lists the tools again on notifications/tools/list_changed", async () => {
    const s = make({});
    await s.start();
    expect(s.info().toolCount).toBe(1);
    await s.call("grow", {}, ctx);
    await until(() => s.info().toolCount === 3);
  });

  it("starts a server again that stops answering pings", async () => {
    const s = make({ FAKE_IGNORE_PING: "1" }, { ...FAST, pingEveryMs: 60, pingTimeoutMs: 60 });
    await s.start();
    await until(() => s.info().restarts === 1 && s.info().status === "ready");
    expect((await s.call("a", {}, ctx)).text).toMatch(/start 2/);
    await until(() => s.info().pingMs !== undefined);
  });

  it("restart() stops the server and starts it again", async () => {
    const s = make({});
    await s.start();
    await s.restart();
    expect(s.info().status).toBe("ready");
    expect((await s.call("a", {}, ctx)).text).toMatch(/start 2/);
  });
});
