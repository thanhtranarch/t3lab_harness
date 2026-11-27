import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { runHub } from "../src/hub.js";

describe("t3lab hub", () => {
  it("refuses to start without the port and token the app gives its agents", async () => {
    const errs: string[] = [];
    const code = await runHub({ env: {}, stdin: new PassThrough(), stdout: new PassThrough(), err: (s) => errs.push(s) });
    expect(code).toBe(2);
    expect(errs.join(" ")).toMatch(/started by the T3Lab app/);
  });

  it("ends with an error when the Hub refuses the token", async () => {
    // A listener that refuses every upgrade, like the Hub does for a token it does not know.
    const http = createServer((_q, res) => res.writeHead(404).end());
    http.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"));
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
    const errs: string[] = [];
    const code = await runHub({ env: { T3_HUB_PORT: String((http.address() as AddressInfo).port), T3_HUB_TOKEN: "x" }, stdin: new PassThrough(), stdout: new PassThrough(), err: (s) => errs.push(s) });
    http.close();
    expect(code).toBe(1);
    expect(errs.join(" ")).toMatch(/cannot reach the T3Lab Hub/);
  });
});
