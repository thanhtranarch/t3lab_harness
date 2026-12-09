import { afterEach, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { McpStdioServer } from "../src/tools/mcp.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-mcp-big.mjs", import.meta.url));
const FAST = { backoffMs: [20, 20, 20], pingEveryMs: 0, waitReadyMs: 5000 };
const ctx = { signal: new AbortController().signal } as never;
const servers: McpStdioServer[] = [];
function make(opts: ConstructorParameters<typeof McpStdioServer>[1] = FAST) {
  const s = new McpStdioServer({ id: "big", command: process.execPath, args: [FAKE] }, opts);
  servers.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

describe("MCP large results", () => {
  it("a 20 MB result comes back cut at the call's limit, and the next call works on the same connection", async () => {
    const s = make();
    await s.start();
    const r = await s.call("big", { mb: 20 }, { signal: new AbortController().signal, maxResultChars: 5000 } as never);
    expect(r.isError).toBe(false);
    expect(r.text.length).toBeLessThan(5200);
    expect(r.text).toMatch(/cut at 5000 of 20971520 characters/);
    expect((await s.call("small", {}, ctx)).text).toBe("small ok");
    expect(s.info().restarts).toBe(0);
  }, 30_000);

  it("without a call limit the text is cut at the fixed ceiling", async () => {
    const s = make();
    await s.start();
    const r = await s.call("big", { mb: 12 }, ctx);
    expect(r.text.length).toBeLessThan(100_100);
    expect(r.text).toMatch(/cut at 100000 of 12582912 characters/);
  }, 30_000);

  it("a message over the buffer limit is an error on that call with a clear text, and the server serves the next call", async () => {
    const s = make({ ...FAST, maxMessageBytes: 4 * 1024 * 1024 });
    await s.start();
    const r = await s.call("big", { mb: 20 }, ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/ReadBuffer exceeded maximum size of 4194304 bytes/);
    expect(r.text).toMatch(/larger than 4 MB/);
    expect((await s.call("small", {}, ctx)).text).toBe("small ok");
  }, 30_000);
});
