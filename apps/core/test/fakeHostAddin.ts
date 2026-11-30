/**
 * A fake external add-in on 127.0.0.1 speaking the T3Lab Revit / CAD MCP wire: one JSON object per
 * line, methods health, tools/list and tools/call (MCP-shaped results).
 * - Protocol 1 (with `token`): every request carries "auth"; health answers the full record with
 *   protocol 1, auth_required and authorized: true for the right token, and only app, version, pid,
 *   port, protocol, auth_required, authorized: false otherwise; other methods answer
 *   {code: -32001, error_code: "unauthorized"} without the right token.
 * - Protocol 0 (no `token`): no `protocol` field and no auth, as add-ins before 1.2.0 / 1.6.0.
 */
import net from "node:net";
import type { WireTool } from "../src/hosts/client.js";

export interface FakeCall {
  method: string;
  params?: Record<string, unknown>;
  auth?: string;
}

export interface FakeAddinOptions {
  app?: "T3LabRevit" | "T3LabCAD";
  version?: string;
  activeDocument?: string;
  tools?: WireTool[];
  /** Answer of a tool call (JSON value → text block), or throw for an error result. */
  onCall?: (name: string, args: Record<string, unknown>) => unknown;
  /** Protocol 1: require this token on every request (health answers a short record without it). */
  token?: string;
  /** Called when a request is refused for its token (e.g. to write a new token file, as a restarted add-in does). */
  onRefuse?: () => void;
  /** Never answer tools/call (a busy Revit). */
  hang?: boolean;
}

export interface FakeAddin {
  port: number;
  /** Change the token (an add-in restart). */
  setToken(t: string): void;
  calls: FakeCall[];
  close(): Promise<void>;
}

/** Starts one fake add-in on `port` (0 = any free port). */
export async function fakeAddin(port: number, o: FakeAddinOptions = {}): Promise<FakeAddin> {
  const calls: FakeCall[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on("close", () => sockets.delete(sock));
    let buf = "";
    sock.on("data", (b) => {
      buf += b.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const req = JSON.parse(line) as { id: unknown; method: string; params?: Record<string, unknown>; auth?: string };
        calls.push({ method: req.method, ...(req.params ? { params: req.params } : {}), ...(req.auth ? { auth: req.auth } : {}) });
        const reply = (body: Record<string, unknown>) => sock.write(JSON.stringify({ id: req.id, ...body }) + "\n");
        const authorized = !o.token || req.auth === o.token;
        if (!authorized) o.onRefuse?.();
        if (req.method === "health") {
          const base = { app: o.app ?? "T3LabRevit", version: o.version ?? (o.token ? "1.2.0" : "1.1.0"), pid: 4242, port: (server.address() as net.AddressInfo).port };
          if (o.token && !authorized) reply({ result: { ...base, protocol: 1, auth_required: true, authorized: false } });
          else reply({ result: { ...base, revit: "2026 (test)", autocad: "R25.1 (test)", active_document: o.activeDocument ?? "A.rvt", calls: 0, queue: { busy: false, waiting: 0 }, ...(o.token ? { protocol: 1, auth_required: true, authorized: true } : {}) } });
          continue;
        }
        if (!authorized) {
          reply({ error: { code: -32001, error_code: "unauthorized", message: "Missing or wrong auth token." } });
          continue;
        }
        if (req.method === "tools/list") reply({ result: { tools: o.tools ?? [] } });
        else if (req.method === "tools/call") {
          if (o.hang) continue;
          const name = String(req.params?.name ?? "");
          const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
          try {
            const v = o.onCall ? o.onCall(name, args) : { echo: args, tool: name };
            reply({ result: { content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] } });
          } catch (err) {
            reply({ result: { content: [{ type: "text", text: JSON.stringify({ error_code: "revit_busy", message: err instanceof Error ? err.message : String(err), nothing_ran: true }) }], isError: true } });
          }
        } else reply({ error: { code: -32601, error_code: "unknown_method", message: `Unknown method: ${req.method}` } });
      }
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    setToken: (t: string) => {
      o.token = t;
    },
    calls,
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
}

/** A free range of `n` ports on 127.0.0.1 (best effort: probed now, used right after). */
export async function freePorts(n: number): Promise<{ min: number; max: number }> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const min = 20000 + Math.floor(Math.random() * 30000);
    const ok = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        new Promise<boolean>((resolve) => {
          const s = net.createServer();
          s.once("error", () => resolve(false));
          s.listen(min + i, "127.0.0.1", () => s.close(() => resolve(true)));
        }),
      ),
    );
    if (ok.every(Boolean)) return { min, max: min + n - 1 };
  }
  throw new Error("no free port range");
}
