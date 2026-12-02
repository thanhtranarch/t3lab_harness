/**
 * The A2A 1.0 server routes of published agents (docs/architecture.md 9.8), on the Core's
 * loopback listener and, when Wi-Fi access is on, its LAN listener (same Host checks as 9.7):
 *
 *   GET  /a2a/<id>/.well-known/agent-card.json   the Agent Card (no key needed, spec 8.2)
 *   GET  /.well-known/agent-card.json            the card of the first published agent
 *   POST /a2a/<id>/rpc                           JSON-RPC: SendMessage, SendStreamingMessage (SSE), GetTask, CancelTask
 *
 * Every JSON-RPC call needs `Authorization: Bearer t3a_…` (a key made in the app). Nothing
 * here answers while publishing is off, the agent is not published, or the IT policy says off.
 * The UI, CLI and device tokens open nothing here, and a caller key opens nothing else.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { A2A_MAX_REQUEST_BYTES, A2A_PROTOCOL_VERSION, POLICY_OFF_MESSAGE, isA2aTerminal, parsePublishPath, publishedAgentCard, type A2aCallerKey, type PublishedAgent } from "@t3lab/protocol";
import { A2A_SEND_WAIT_MS, A2aRpcError, type A2aPublishStore, type A2aTaskHost, type HostedTask } from "../agents/a2aPublish.js";
import type { SecretMasker } from "../security/masker.js";
import { SECURITY_HEADERS, originAllowed, safeUrl, type Caller } from "./web.js";

export interface A2aRouteDeps {
  publish: A2aPublishStore;
  host: A2aTaskHost;
  version: string;
  /** The IT policy allows publishing. */
  allowed: () => boolean;
  /** The caller's address (forwarded one through tailscale serve). */
  address: (req: IncomingMessage) => string;
  /** The base URL callers use, from the listener they came in on. */
  base: (caller: Extract<Caller, { ok: true }>) => string;
  masker?: SecretMasker;
}

const JSON_HEADERS = { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" };

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, { ...JSON_HEADERS, ...extra }).end(JSON.stringify(body));
}

const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > A2A_MAX_REQUEST_BYTES) {
        reject(new A2aRpcError(-32600, `The request is larger than ${A2A_MAX_REQUEST_BYTES / 1_000_000} MB.`));
        req.resume();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Handles the request when it is an A2A route; returns false otherwise. */
export function handleA2aRoute(req: IncomingMessage, res: ServerResponse, caller: Extract<Caller, { ok: true }>, d: A2aRouteDeps): boolean {
  const path = safeUrl(req)?.pathname;
  if (path === undefined) return false;
  const route = parsePublishPath(path);
  if (!route) return false;
  const on = d.allowed() && d.publish.settings().enabled;
  const agent = on ? d.publish.agent(route.id) : undefined;

  if (route.kind === "card") {
    if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "GET only" }), true;
    if (!agent) return sendJson(res, 404, { error: "No agent is published here." }), true;
    sendJson(res, 200, publishedAgentCard(agent, d.base(caller), d.version));
    return true;
  }

  const address = d.address(req);
  const t0 = Date.now();
  const refuse = (status: number, why: string, key?: A2aCallerKey, extra: Record<string, string> = {}) => {
    d.publish.audit({ method: "refused", outcome: `http ${status}`, address, error: why, ...(key ? { keyId: key.id, keyName: key.name } : {}), ...(route.id ? { agentId: route.id } : {}) });
    sendJson(res, status, rpcError(null, -32600, why), extra);
  };
  if (req.method !== "POST") return refuse(405, "POST only."), true;
  if (!d.allowed()) return refuse(403, POLICY_OFF_MESSAGE), true;
  if (!agent) return refuse(404, "No agent is published here."), true;
  // A browser page on another site may not call it (DNS rebinding is stopped by the Host check before).
  if (!originAllowed(req, caller)) return refuse(403, "Cross-site request refused."), true;
  const auth = req.headers.authorization;
  const given = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const key = given ? d.publish.authenticate(given) : undefined;
  if (!key) return refuse(401, given ? "This key is not valid or was revoked." : "An API key is needed: Authorization: Bearer <key>.", undefined, { "www-authenticate": 'Bearer realm="t3lab-a2a"' }), true;
  d.masker?.add(given);
  if (key.agentIds.length && !key.agentIds.includes(agent.id)) return refuse(403, "This key may not call this agent.", key), true;
  const wait = d.host.rateWait(key);
  if (wait) return refuse(429, `Too many requests for this key (at most ${key.perMinute} a minute).`, key, { "retry-after": String(Math.ceil(wait / 1000)) }), true;
  void rpc(req, res, d, key, agent, address, t0).catch((err) => {
    if (!res.headersSent) sendJson(res, 400, rpcError(null, -32600, err instanceof Error ? err.message : String(err)));
    else res.end();
  });
  return true;
}

async function rpc(req: IncomingMessage, res: ServerResponse, d: A2aRouteDeps, key: A2aCallerKey, agent: PublishedAgent, address: string, t0: number): Promise<void> {
  let id: unknown = null;
  let method = "?";
  const audit = (outcome: string, extra: { taskId?: string; inputTokens?: number; outputTokens?: number; chars?: number; error?: string } = {}) =>
    d.publish.audit({ keyId: key.id, keyName: key.name, agentId: agent.id, method, outcome, address, durationMs: Date.now() - t0, ...extra, ...(extra.error ? { error: d.masker?.mask(extra.error) ?? extra.error } : {}) });
  const reply = (result: unknown) => sendJson(res, 200, { jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string) => {
    audit("error", { error: message });
    sendJson(res, 200, rpcError(id, code, message));
  };
  try {
    let msg: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    try {
      msg = JSON.parse(await readBody(req)) as typeof msg;
    } catch (err) {
      if (err instanceof A2aRpcError) throw err;
      throw new A2aRpcError(-32700, "The body is not JSON.");
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) throw new A2aRpcError(-32600, "Not a JSON-RPC request.");
    id = msg.id ?? null;
    if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") throw new A2aRpcError(-32600, "Not a JSON-RPC 2.0 request.");
    method = msg.method.slice(0, 60);
    const version = req.headers["a2a-version"];
    if (typeof version === "string" && version.trim() && Number.parseInt(version, 10) !== Number.parseInt(A2A_PROTOCOL_VERSION, 10)) {
      throw new A2aRpcError(-32009, `A2A-Version ${version} is not supported. This agent speaks A2A ${A2A_PROTOCOL_VERSION}.`);
    }
    const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;
    switch (method) {
      case "SendMessage": {
        const t = d.host.start(key, agent, params.message);
        const cfg = (params.configuration ?? {}) as { returnImmediately?: unknown; blocking?: unknown };
        if (cfg.returnImmediately !== true && cfg.blocking !== false) await d.host.wait(t, A2A_SEND_WAIT_MS);
        reply({ task: d.host.toTask(t) });
        if (isA2aTerminal(t.state)) audit(t.state, taskStats(t));
        else void t.ended.then(() => audit(t.state, taskStats(t)));
        return;
      }
      case "SendStreamingMessage": {
        const t = d.host.start(key, agent, params.message);
        stream(res, d, t, id);
        void t.ended.then(() => audit(t.state, taskStats(t)));
        return;
      }
      case "GetTask": {
        const t = d.host.get(key, String(params.id ?? ""));
        const n = typeof params.historyLength === "number" ? params.historyLength : undefined;
        reply(d.host.toTask(t, n));
        audit(t.state, { taskId: t.id });
        return;
      }
      case "CancelTask": {
        const t = d.host.cancel(key, String(params.id ?? ""));
        reply(d.host.toTask(t));
        audit(t.state, { taskId: t.id });
        return;
      }
      case "SubscribeToTask":
      case "ListTasks":
      case "GetExtendedAgentCard":
        throw new A2aRpcError(-32004, `${method} is not supported by this agent.`);
      case "CreateTaskPushNotificationConfig":
      case "GetTaskPushNotificationConfig":
      case "ListTaskPushNotificationConfigs":
      case "DeleteTaskPushNotificationConfig":
        throw new A2aRpcError(-32003, "Push notifications are not supported by this agent.");
      default:
        throw new A2aRpcError(-32601, `Unknown method ${method}. This agent speaks A2A ${A2A_PROTOCOL_VERSION}: SendMessage, SendStreamingMessage, GetTask, CancelTask.`);
    }
  } catch (err) {
    if (err instanceof A2aRpcError) return fail(err.code, err.message);
    return fail(-32603, err instanceof Error ? err.message : String(err));
  }
}

const taskStats = (t: HostedTask) => ({
  taskId: t.id,
  chars: t.userMessage.parts.reduce((n, p) => n + (typeof p.text === "string" ? p.text.length : 0), 0),
  ...(t.inputTokens !== undefined ? { inputTokens: t.inputTokens } : {}),
  ...(t.outputTokens !== undefined ? { outputTokens: t.outputTokens } : {}),
  ...(t.state === "TASK_STATE_FAILED" && t.statusText ? { error: t.statusText } : {}),
});

/** SendStreamingMessage (spec 3.1.2, 9.4.2): the task first, then status and artifact updates, one JSON-RPC response per SSE event. */
function stream(res: ServerResponse, d: A2aRouteDeps, t: HostedTask, id: unknown): void {
  res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
  const write = (result: unknown) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`);
  };
  write({ task: d.host.toTask(t) });
  if (isA2aTerminal(t.state)) return void res.end();
  const off = d.host.subscribe(t, (ev) => {
    write(ev);
    if (ev.statusUpdate && isA2aTerminal(ev.statusUpdate.status.state)) {
      off();
      res.end();
    }
  });
  // The caller closing the stream does not cancel the task (spec 3.1.2); it can still GetTask or CancelTask.
  res.on("close", off);
}
