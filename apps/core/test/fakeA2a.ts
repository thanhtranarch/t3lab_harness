/**
 * A small fake A2A 1.0 agent for tests (node http on 127.0.0.1): the Agent Card at the
 * well-known place and the JSON-RPC binding (SendMessage, SendStreamingMessage with SSE,
 * GetTask, CancelTask). What it does depends on the message text:
 *
 *   direct …   answers with a Message (no task)
 *   ask …      INPUT_REQUIRED "Which level?"; the follow-up (same taskId) completes it
 *   fail …     FAILED "No access to the model"
 *   reject …   REJECTED "Not my job"
 *   auth …     AUTH_REQUIRED
 *   rpcerror   JSON-RPC error -32005 (ContentTypeNotSupportedError)
 *   echo key   the artifact repeats the Authorization header it got
 *   slow …     the task keeps WORKING until it is cancelled (stream) or polled 3 times (send)
 *   anything   COMPLETED with the artifact "Echo: <text>"
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeA2aOptions {
  streaming?: boolean;
  /** "bearer": needs Authorization: Bearer <token>; "apiKey": needs X-API-Key: <token>. */
  auth?: "bearer" | "apiKey";
  token?: string;
  /** Replaces the card (to test bad cards). */
  card?: (base: string) => unknown;
  /** The card is served at this path instead of the well-known one. */
  cardPath?: string;
}

export interface FakeRequest {
  method: string;
  params: Record<string, unknown>;
  headers: IncomingMessage["headers"];
}

interface Task {
  id: string;
  contextId: string;
  status: { state: string; message?: unknown };
  artifacts?: unknown[];
  polls?: number;
}

export interface FakeA2a {
  url: string;
  rpcUrl: string;
  requests: FakeRequest[];
  cardRequests: IncomingMessage["headers"][];
  close(): Promise<void>;
}

const text = (t: string) => [{ text: t }];
const agentMsg = (t: string, ctx: string, task?: string) => ({ messageId: `m-${Math.random().toString(36).slice(2)}`, role: "ROLE_AGENT", parts: text(t), contextId: ctx, ...(task ? { taskId: task } : {}) });

export function fakeCard(base: string, o: FakeA2aOptions = {}): Record<string, unknown> {
  return {
    name: "Fake Spec Checker",
    description: "Checks specifications against the drawings.",
    supportedInterfaces: [
      { url: `${base}/grpc`, protocolBinding: "GRPC", protocolVersion: "1.0" },
      { url: `${base}/rpc`, protocolBinding: "JSONRPC", protocolVersion: "1.0" },
    ],
    provider: { organization: "Fake Office", url: base },
    version: "2.1.0",
    capabilities: { streaming: !!o.streaming, pushNotifications: false },
    ...(o.auth === "bearer" ? { securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: "Bearer" } } }, securityRequirements: [{ schemes: { bearer: { list: [] } } }] } : {}),
    ...(o.auth === "apiKey" ? { securitySchemes: { key: { apiKeySecurityScheme: { location: "header", name: "X-API-Key" } } }, securityRequirements: [{ schemes: { key: { list: [] } } }] } : {}),
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: [{ id: "spec-check", name: "Spec check", description: "Compares a spec section with sheets.", tags: ["spec", "bim"], examples: ["Check section 08 71 00"] }],
    unknownField: "ignored",
  };
}

export async function startFakeA2a(o: FakeA2aOptions = {}): Promise<FakeA2a> {
  const tasks = new Map<string, Task>();
  const requests: FakeRequest[] = [];
  const cardRequests: IncomingMessage["headers"][] = [];
  const open = new Set<ServerResponse>();
  let n = 0;
  let base = "";

  const authorized = (req: IncomingMessage) => {
    if (!o.auth) return true;
    const want = o.token ?? "secret-token-123";
    return o.auth === "bearer" ? req.headers.authorization === `Bearer ${want}` : req.headers["x-api-key"] === want;
  };

  /** The task a message starts or continues, after the agent "worked" on it. */
  const handle = (params: Record<string, unknown>, headers: IncomingMessage["headers"]): { task?: Task; message?: unknown; error?: { code: number; message: string } } => {
    const m = params.message as { taskId?: string; contextId?: string; parts: { text?: string }[] };
    const all = m.parts.map((p) => p.text ?? "").join("");
    const said = m.parts.at(-1)?.text ?? "";
    const ctx = m.contextId ?? `ctx-${++n}`;
    if (m.taskId) {
      const t = tasks.get(m.taskId);
      if (!t) return { error: { code: -32001, message: "Task not found" } };
      if (t.contextId !== ctx && m.contextId) return { error: { code: -32602, message: "contextId does not match the task" } };
      t.status = { state: "TASK_STATE_COMPLETED" };
      t.artifacts = [{ artifactId: "a1", parts: text(`Checked level ${said}.`) }];
      return { task: t };
    }
    if (said === "rpcerror") return { error: { code: -32005, message: "Images only" } };
    if (said.startsWith("direct")) return { message: agentMsg(`Direct: ${said}`, ctx) };
    const id = `task-${++n}`;
    const t: Task = { id, contextId: ctx, status: { state: "TASK_STATE_COMPLETED" } };
    if (said.startsWith("ask")) t.status = { state: "TASK_STATE_INPUT_REQUIRED", message: agentMsg("Which level?", ctx, id) };
    else if (said.startsWith("fail")) t.status = { state: "TASK_STATE_FAILED", message: agentMsg("No access to the model", ctx, id) };
    else if (said.startsWith("reject")) t.status = { state: "TASK_STATE_REJECTED", message: agentMsg("Not my job", ctx, id) };
    else if (said.startsWith("auth")) t.status = { state: "TASK_STATE_AUTH_REQUIRED", message: agentMsg("Sign in to the drawing store", ctx, id) };
    else if (said.startsWith("slow")) {
      t.status = { state: "TASK_STATE_WORKING" };
      t.polls = 0;
    } else if (said === "echo key") t.artifacts = [{ artifactId: "a1", parts: text(`You sent ${headers.authorization ?? headers["x-api-key"] ?? "nothing"}`) }];
    else t.artifacts = [{ artifactId: "a1", parts: text(`Echo: ${said}`) }, ...(all.includes("Earlier messages") ? [{ artifactId: "a2", parts: text("(I got the chat so far.)") }] : [])];
    tasks.set(id, t);
    return { task: t };
  };

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET") {
      if (url.pathname === (o.cardPath ?? "/.well-known/agent-card.json")) {
        cardRequests.push(req.headers);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(o.card ? o.card(base) : fakeCard(base, o)));
      }
      res.writeHead(404);
      return res.end("not found");
    }
    if (req.method !== "POST" || url.pathname !== "/rpc") {
      res.writeHead(404);
      return res.end();
    }
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString("utf8")));
    req.on("end", () => {
      const rpc = JSON.parse(body) as { id: number; method: string; params: Record<string, unknown> };
      requests.push({ method: rpc.method, params: rpc.params, headers: req.headers });
      const reply = (result: unknown) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      };
      const fail = (error: { code: number; message: string }) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, error }));
      };
      if (!authorized(req)) {
        res.writeHead(401, { "Content-Type": "application/json", "WWW-Authenticate": "Bearer" });
        return res.end(JSON.stringify({ error: "unauthorized" }));
      }
      if (req.headers["a2a-version"] !== "1.0") return fail({ code: -32009, message: "Version not supported" });
      switch (rpc.method) {
        case "SendMessage": {
          const r = handle(rpc.params, req.headers);
          if (r.error) return fail(r.error);
          return reply(r.message ? { message: r.message } : { task: r.task });
        }
        case "GetTask": {
          const t = tasks.get(String(rpc.params.id));
          if (!t) return fail({ code: -32001, message: "Task not found" });
          if (t.polls !== undefined && t.status.state === "TASK_STATE_WORKING" && ++t.polls >= 3) {
            t.status = { state: "TASK_STATE_COMPLETED" };
            t.artifacts = [{ artifactId: "a1", parts: text("Slow answer.") }];
          }
          return reply(t);
        }
        case "CancelTask": {
          const t = tasks.get(String(rpc.params.id));
          if (!t) return fail({ code: -32001, message: "Task not found" });
          t.status = { state: "TASK_STATE_CANCELED" };
          return reply(t);
        }
        case "SendStreamingMessage": {
          if (!o.streaming) return fail({ code: -32004, message: "Streaming is not supported" });
          const r = handle(rpc.params, req.headers);
          if (r.error) return fail(r.error);
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          open.add(res);
          res.on("close", () => open.delete(res));
          const send = (result: unknown) => res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result })}\n\n`);
          if (r.message) {
            send({ message: r.message });
            return res.end();
          }
          const t = r.task!;
          const final = { ...t.status };
          const arts = (t.artifacts ?? []) as { artifactId: string; parts: { text: string }[] }[];
          send({ task: { id: t.id, contextId: t.contextId, status: { state: "TASK_STATE_SUBMITTED" } } });
          send({ statusUpdate: { taskId: t.id, contextId: t.contextId, status: { state: "TASK_STATE_WORKING", message: agentMsg("Reading the sheets", t.contextId, t.id) } } });
          if (final.state === "TASK_STATE_WORKING") return; // slow: stays open until cancelled
          for (const a of arts) {
            const words = a.parts.map((p) => p.text).join("").split(/(?<= )/);
            words.forEach((w, i) => send({ artifactUpdate: { taskId: t.id, contextId: t.contextId, artifact: { artifactId: a.artifactId, parts: text(w) }, append: i > 0, lastChunk: i === words.length - 1 } }));
          }
          send({ statusUpdate: { taskId: t.id, contextId: t.contextId, status: final } });
          return res.end();
        }
        default:
          return fail({ code: -32601, message: "Method not found" });
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base,
    rpcUrl: `${base}/rpc`,
    requests,
    cardRequests,
    close: async () => {
      for (const r of open) r.destroy();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
