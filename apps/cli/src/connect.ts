import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CLI_DISCOVERY_FILE, dataDirFor, type Method, type Params, type Results, type ServerMessage } from "@t3lab/protocol";

export interface Endpoint {
  port: number;
  token: string;
}

export class CoreUnreachable extends Error {}

/** The call was not sent: the connection to the Core was already closed. Safe to send again on a new connection. */
export class CoreNotSent extends CoreUnreachable {}

const HOW_TO =
  "Start the T3Lab app with Agent CLI access on (T3_CLI_ACCESS=1 for now), or set T3_CORE_PORT and T3_CORE_TOKEN. Agents started by the app get these automatically.";

/** Env first (set by the app for agents it starts), then the discovery file the Core writes when CLI access is on. */
export function findEndpoint(env: NodeJS.ProcessEnv = process.env): Endpoint {
  if (env.T3_CORE_PORT && env.T3_CORE_TOKEN) return { port: Number(env.T3_CORE_PORT), token: env.T3_CORE_TOKEN };
  const file = join(dataDirFor(env, process.platform, homedir()), CLI_DISCOVERY_FILE);
  if (!existsSync(file)) throw new CoreUnreachable(`Cannot find the T3Lab Core (no ${file}). ${HOW_TO}`);
  const d = JSON.parse(readFileSync(file, "utf8")) as { port: number; token: string; pid?: number };
  if (d.pid) {
    try {
      process.kill(d.pid, 0);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ESRCH") throw new CoreUnreachable(`The T3Lab Core is not running (stale ${file}). ${HOW_TO}`);
    }
  }
  return { port: d.port, token: d.token };
}

export interface Rpc {
  call<M extends Method>(method: M, params: Params<M>): Promise<Results[M]>;
  close(): void;
}

/** Opens one WebSocket to the Core. Node 22 has WebSocket built in, so the CLI needs no packages. */
export function connect(ep: Endpoint, timeoutMs = 5000): Promise<Rpc> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${ep.port}/ws?token=${encodeURIComponent(ep.token)}`);
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    let next = 1;
    const t = setTimeout(() => {
      ws.close();
      reject(new CoreUnreachable(`No answer from the T3Lab Core on port ${ep.port}. ${HOW_TO}`));
    }, timeoutMs);
    ws.onerror = () => {
      clearTimeout(t);
      reject(new CoreUnreachable(`Cannot connect to the T3Lab Core on port ${ep.port}. ${HOW_TO}`));
    };
    ws.onclose = () => {
      for (const p of pending.values()) p.reject(new CoreUnreachable("The connection to the T3Lab Core closed."));
      pending.clear();
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as ServerMessage;
      if ("id" in msg) {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if ("error" in msg) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      }
    };
    ws.onopen = () => {
      clearTimeout(t);
      resolve({
        call: (method, params) =>
          new Promise((res, rej) => {
            // A closed socket drops what is sent on it and nothing ever answers: say so at once.
            if (ws.readyState !== WebSocket.OPEN) return rej(new CoreNotSent("The connection to the T3Lab Core is closed."));
            const id = next++;
            pending.set(id, { resolve: res as (v: unknown) => void, reject: rej });
            ws.send(JSON.stringify({ id, method, params }));
          }),
        close: () => ws.close(),
      });
    };
  });
}
