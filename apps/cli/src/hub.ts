/**
 * `t3lab hub`: the Harness Hub (docs/architecture.md 5.4) as a stdio MCP server for an
 * agent the Harness started. It is only a relay: each line on stdin (one MCP JSON-RPC
 * message) goes as one WebSocket frame to the Hub listener, each frame comes back as one
 * line on stdout. The MCP server itself runs in the Core. The Harness puts this command
 * with T3_HUB_PORT and T3_HUB_TOKEN (a token of that agent session) in session/new.
 */
import type { Readable, Writable } from "node:stream";

export interface HubIo {
  env: NodeJS.ProcessEnv;
  stdin: Readable;
  stdout: Writable;
  err: (s: string) => void;
}

/** Relays until stdin ends or the Hub closes the connection. Returns the exit code. */
export function runHub(io: HubIo): Promise<number> {
  const port = Number(io.env.T3_HUB_PORT);
  const token = io.env.T3_HUB_TOKEN;
  if (!Number.isInteger(port) || port <= 0 || !token) {
    io.err("t3lab hub is started by the T3Lab app for the agents it runs (T3_HUB_PORT and T3_HUB_TOKEN are not set).");
    return Promise.resolve(2);
  }
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/hub?token=${encodeURIComponent(token)}`);
    const waiting: string[] = [];
    let buf = "";
    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      try {
        ws.close();
      } catch {
        // already closed
      }
      resolve(code);
    };
    const forward = (line: string) => {
      if (!line.trim()) return;
      if (ws.readyState === WebSocket.OPEN) ws.send(line);
      else waiting.push(line);
    };
    ws.onopen = () => {
      for (const l of waiting.splice(0)) ws.send(l);
    };
    ws.onmessage = (m) => {
      io.stdout.write(`${String(m.data)}\n`);
    };
    // Node's WebSocket may report a refused handshake with an error and no close: end on either.
    ws.onerror = () => {
      io.err("t3lab hub: cannot reach the T3Lab Hub (the app was closed, or this agent session ended).");
      finish(1);
    };
    ws.onclose = () => finish(done ? 0 : 1);
    io.stdin.setEncoding("utf8");
    io.stdin.on("data", (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        forward(buf.slice(0, i).replace(/\r$/, ""));
        buf = buf.slice(i + 1);
      }
    });
    io.stdin.on("end", () => {
      forward(buf);
      // Let the last frames go out before closing.
      setTimeout(() => finish(0), 50);
    });
  });
}
