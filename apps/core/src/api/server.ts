import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_GUARDS, DRAWING_FILE_ROUTE, RequestSchemas, type BusEvent, type ContextSettings, type Method, type RpcError, type ServerMessage } from "@t3lab/protocol";
import { WebSocketServer, type WebSocket } from "ws";
import type { DrawingIndex } from "../drawings/index.js";
import type { KnowledgeWorker } from "../worker/knowledge.js";
import { KnowledgeError, type KnowledgeService } from "../knowledge/service.js";
import type { ImproveService } from "../improve/service.js";
import type { EventBus } from "../bus/bus.js";
import type { Store } from "../bus/store.js";
import type { GuardStore } from "../orchestrator/guards.js";
import { ChangeSetError, type ChangeSets } from "../changesets/changesets.js";
import { SendError, type Runner } from "../orchestrator/runner.js";
import type { ProviderRegistry } from "../providers/registry.js";
import { ServerInputError, type CustomServers } from "../providers/servers.js";
import type { ToolHost } from "../tools/host.js";
import { CatalogError, type McpCatalog } from "../tools/mcpCatalog.js";
import type { PermissionEngine } from "../tools/permissions.js";
import { serveDrawingFile } from "./drawingFile.js";
import type { MemoryStore } from "../context/memories.js";
import type { ContextEngine, ContextSettingsStore } from "../context/engine.js";
import { ComposerError, type Composer } from "../composer/attachments.js";

export interface ServerDeps {
  host: string;
  port: number;
  token: string;
  /** Token with the CLI scope (CLI_METHODS only). */
  cliToken?: string;
  version: string;
  dataDir: string;
  mcpConfig?: { path: string; error?: string };
  agentsConfig?: { path: string; error?: string };
  cli?: { enabled: boolean; discoveryFile?: string };
  store: Store;
  bus: EventBus;
  runner: Runner;
  providers: ProviderRegistry;
  /** Custom model servers. Account editing is for the UI token only, never in CLI_METHODS. */
  servers?: CustomServers;
  tools: ToolHost;
  /** Built-in MCP catalogue. Connect and disconnect are for the UI token only, never in CLI_METHODS. */
  catalog?: McpCatalog;
  permissions: PermissionEngine;
  drawings: DrawingIndex;
  knowledge: KnowledgeWorker;
  /** Knowledge bases. Changes are for the UI token only, never in CLI_METHODS. */
  kb: KnowledgeService;
  improve: ImproveService;
  guards: GuardStore;
  /** Change sets. Apply, discard, exclude, undo and select are the user's actions: never in CLI_METHODS. */
  changes?: ChangeSets;
  /** Memories. Every change is the user's action: never in CLI_METHODS (7.5). */
  memories?: MemoryStore;
  context?: ContextEngine;
  contextSettings?: ContextSettingsStore;
  /** `@` mentions and attachments (step 17). Its RPCs are for the UI token only, never in CLI_METHODS. */
  composer?: Composer;
}

/** What an agent holding the CLI token may do: read the catalogue and call tools (which still ask the user). */
export const CLI_METHODS: ReadonlySet<Method> = new Set<Method>(["core.info", "project.list", "tools.list", "tools.servers", "tools.call"]);

class RpcFailure extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

/** Constant-time compare so the token cannot be guessed byte by byte. */
function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function tokenFrom(req: IncomingMessage): string {
  const url = new URL(req.url ?? "/", "http://localhost");
  const auth = req.headers.authorization;
  return url.searchParams.get("token") ?? (auth?.startsWith("Bearer ") ? auth.slice(7) : "");
}

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

/** Local API: WebSocket JSON-RPC + a small HTTP health route, bound to 127.0.0.1 only (section 9.2). */
export async function startServer(d: ServerDeps): Promise<RunningServer> {
  const http: Server = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, version: d.version }));
      return;
    }
    if (new URL(req.url ?? "/", "http://localhost").pathname === DRAWING_FILE_ROUTE) {
      // UI token only: the CLI token is for tool calls, which have their own checks.
      void serveDrawingFile(req, res, {
        authorized: (r) => sameToken(tokenFrom(r), d.token),
        rootFolder: (id) => {
          const p = d.store.getProject(id);
          return p ? p.rootFolder : undefined;
        },
      }).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    res.writeHead(404).end();
  });
  // Big enough for a message with MAX_IMAGES images and MAX_ATTACHMENTS text attachments.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 48 * 1024 * 1024 });

  http.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const given = tokenFrom(req);
    const scope = sameToken(given, d.token) ? "ui" : d.cliToken && sameToken(given, d.cliToken) ? "cli" : undefined;
    if (path !== "/ws" || !scope) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, scope));
  });

  wss.on("connection", (ws: WebSocket, scope: "ui" | "cli") => {
    const subs = new Map<string, () => void>();
    let approvalsOff: (() => void) | undefined;
    // CLI tool calls still waiting for approval end (as denied) when their connection closes.
    const life = new AbortController();
    const send = (m: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    };
    send({ type: "hello", version: d.version });

    const handle = async (method: Method, raw: unknown): Promise<unknown> => {
      if (scope === "cli" && !CLI_METHODS.has(method)) throw new RpcFailure("forbidden", `The CLI token cannot call ${method}`);
      const schema = RequestSchemas[method];
      const parsed = schema.safeParse(raw ?? {});
      if (!parsed.success) throw new RpcFailure("bad_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      const p = parsed.data as Record<string, never>;
      switch (method) {
        case "core.info":
          return {
            version: d.version, dataDir: d.dataDir, mcpConfigPath: d.mcpConfig?.path ?? "", ...(d.mcpConfig?.error ? { mcpConfigError: d.mcpConfig.error } : {}),
            agentsConfigPath: d.agentsConfig?.path ?? "", ...(d.agentsConfig?.error ? { agentsConfigError: d.agentsConfig.error } : {}),
            ...(d.servers?.file ? { accountsPath: d.servers.file } : {}), ...(d.servers?.loadError ? { accountsError: d.servers.loadError } : {}),
            cli: d.cli ?? { enabled: false },
          };
        case "conversation.create": {
          const q = p as unknown as { title?: string; projectId?: string };
          if (q.projectId && !d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
          return d.store.createConversation(q.title, q.projectId ?? null);
        }
        case "conversation.list":
          return d.store.listConversations((p as unknown as { projectId?: string }).projectId);
        case "project.list":
          return d.store.listProjects();
        case "project.create": {
          const q = p as unknown as { name: string; instructions?: string; rootFolder?: string };
          return d.store.createProject(q.name, q.instructions ?? "", q.rootFolder ?? null);
        }
        case "project.update": {
          const q = p as unknown as { id: string; name?: string; instructions?: string; rootFolder?: string | null };
          const { id, ...patch } = q;
          const updated = d.store.updateProject(id, patch);
          if (!updated) throw new RpcFailure("not_found", "Project not found");
          return updated;
        }
        case "conversation.events": {
          const q = p as unknown as { conversationId: string; afterSeq: number };
          return d.store.events(q.conversationId, q.afterSeq);
        }
        case "events.subscribe": {
          const q = p as unknown as { conversationId: string; afterSeq: number };
          if (!d.store.getConversation(q.conversationId)) throw new RpcFailure("not_found", "Conversation not found");
          subs.get(q.conversationId)?.();
          // Replay stored events first, then stream live ones; the UI dedupes by seq.
          const replay = d.store.events(q.conversationId, q.afterSeq);
          for (const event of replay) send({ type: "event", event });
          subs.set(q.conversationId, d.bus.subscribe(q.conversationId, (event: BusEvent) => send({ type: "event", event })));
          return { ok: true, replayed: replay.length };
        }
        case "events.unsubscribe": {
          const q = p as unknown as { conversationId: string };
          subs.get(q.conversationId)?.();
          subs.delete(q.conversationId);
          return { ok: true };
        }
        case "chat.send": {
          const { attachments: refs, ...q } = RequestSchemas["chat.send"].parse(raw);
          if (q.accountId && !d.providers.get(q.accountId)) throw new RpcFailure("not_found", `Unknown provider account: ${q.accountId}`);
          const conv = d.store.getConversation(q.conversationId);
          if (!conv) throw new RpcFailure("not_found", "Conversation not found");
          // Mentions are resolved and checked here, in the Core: a path outside the project folder is refused.
          let attachments: Awaited<ReturnType<Composer["resolveAll"]>> | undefined;
          if (refs?.length) {
            if (!d.composer) throw new RpcFailure("internal", "Attachments are not available");
            try {
              attachments = await d.composer.resolveAll(conv.projectId, refs, life.signal);
            } catch (err) {
              if (err instanceof ComposerError) throw new RpcFailure(err.code, err.message);
              throw err;
            }
          }
          try {
            const { runId, messageId } = d.runner.send({ ...(q as Parameters<Runner["send"]>[0]), ...(attachments?.length ? { attachments } : {}) });
            return { runId, messageId };
          } catch (err) {
            if (err instanceof SendError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "agents.list":
          return d.runner.agents.list();
        case "agents.setEnabled":
        case "agents.check": {
          const q = p as unknown as { id: string; enabled: boolean; acceptNotice?: boolean };
          const a = d.runner.agents.get(q.id);
          if (!a) throw new RpcFailure("not_found", `Unknown agent: ${q.id}`);
          if (method === "agents.check") {
            if (!a.check) throw new RpcFailure("bad_request", "This agent has nothing to check");
            return a.check();
          }
          if (!a.setEnabled) throw new RpcFailure("bad_request", "This agent cannot be turned off");
          try {
            const desc = a.setEnabled(q.enabled, q.acceptNotice ?? false);
            // Turning an agent off ends its running sessions at once (the kill switch).
            if (!q.enabled) await d.runner.closeSessions(q.id);
            return desc;
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "run.cancel":
          return { ok: d.runner.cancel((p as unknown as { runId: string }).runId) };
        case "permission.respond": {
          const q = p as unknown as { requestId: string; decision: "allow_once" | "allow_conversation" | "deny" };
          return { ok: d.permissions.respond(q.requestId, q.decision) };
        }
        case "tools.list":
          return d.tools.list();
        case "tools.call": {
          const q = RequestSchemas["tools.call"].parse(raw);
          return d.runner.callTool({ toolId: q.toolId, args: q.args, signal: life.signal, ...(q.projectId ? { projectId: q.projectId } : {}), ...(q.conversationId ? { conversationId: q.conversationId } : {}), ...(q.client ? { client: q.client } : {}) });
        }
        case "approvals.subscribe": {
          approvalsOff ??= d.bus.subscribeAll((event) => {
            if (event.type === "permission.requested" || event.type === "permission.resolved") send({ type: "approval", event });
          });
          return { pending: d.runner.pendingApprovals() };
        }
        case "tools.servers":
          return d.tools.serverInfo();
        case "mcpCatalog.list":
        case "mcpCatalog.connect":
        case "mcpCatalog.disconnect": {
          if (!d.catalog) throw new RpcFailure("internal", "The MCP catalogue is not available");
          if (method === "mcpCatalog.list") return d.catalog.list();
          const q = p as unknown as { id: string; bridgePath?: string };
          try {
            return method === "mcpCatalog.connect" ? await d.catalog.connect(q.id, q.bridgePath) : await d.catalog.disconnect(q.id);
          } catch (err) {
            if (err instanceof CatalogError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "knowledge.list":
        case "knowledge.files":
        case "knowledge.create":
        case "knowledge.addSources":
        case "knowledge.reindex":
        case "knowledge.removeDocument":
        case "knowledge.delete":
        case "knowledge.search":
        case "knowledge.embeddingModels":
        case "knowledge.setEmbedding":
        case "knowledge.embed":
        case "knowledge.chunks": {
          const q = p as unknown as {
            projectId: string; kbId: string; name: string; paths: string[]; force?: boolean; documentId: string; query: string; limit: number; mode?: "hybrid" | "keyword";
            accountId: string; embedding?: { accountId: string; model: string } | null; text?: string; page?: number; embedded?: boolean; offset?: number;
          };
          try {
            switch (method) {
              case "knowledge.list":
                if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
                return d.kb.list(q.projectId);
              case "knowledge.files":
                return await d.kb.files(q.projectId);
              case "knowledge.create":
                return d.kb.create(q.projectId, q.name, undefined, q.embedding ?? undefined);
              case "knowledge.embeddingModels":
                return await d.kb.embeddingModels(q.accountId);
              case "knowledge.setEmbedding":
                return d.kb.setEmbedding(q.kbId, q.embedding ?? null);
              case "knowledge.embed":
                return d.kb.embedMissing(q.kbId);
              case "knowledge.chunks":
                return d.kb.chunks(q.kbId, q.documentId, {
                  ...(q.text ? { text: q.text } : {}), ...(q.page ? { page: q.page } : {}), ...(q.embedded !== undefined ? { embedded: q.embedded } : {}), offset: q.offset ?? 0, limit: q.limit,
                });
              case "knowledge.addSources":
                return await d.kb.addSources(q.kbId, q.paths);
              case "knowledge.reindex":
                return await d.kb.reindex(q.kbId, q.force ?? false);
              case "knowledge.removeDocument":
                return d.kb.removeDocument(q.kbId, q.documentId);
              case "knowledge.delete":
                return { ok: d.kb.delete(q.kbId) };
              default:
                if (!d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
                return (await d.kb.searchHybrid(q.projectId, q.query, { limit: q.limit, mode: q.mode ?? "hybrid", signal: life.signal, ...(q.kbId ? { kbId: q.kbId } : {}) })).hits;
            }
          } catch (err) {
            if (err instanceof KnowledgeError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "ocr.status":
          return d.knowledge.status();
        case "ocr.install":
          return d.knowledge.install();
        case "drawings.list":
        case "drawings.open":
        case "drawings.ocr": {
          const q = p as unknown as { projectId: string; path?: string; pages?: number[] };
          const project = d.store.getProject(q.projectId);
          if (!project) throw new RpcFailure("not_found", "Project not found");
          if (!project.rootFolder) throw new RpcFailure("bad_request", "The project has no folder. Set one in the project settings.");
          if (method === "drawings.list") return d.drawings.list(project.rootFolder);
          try {
            if (method === "drawings.ocr") return (await d.drawings.ocr(project.rootFolder, q.path!, q.pages!, life.signal)).set;
            return (await d.drawings.open(project.rootFolder, q.path!)).set;
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "improve.profile":
          return d.improve.profile();
        case "improve.cases":
          return d.improve.cases();
        case "improve.proposals":
          return d.improve.listProposals();
        case "improve.undo":
          return d.improve.profiles.undo();
        case "perf.stats":
          return d.improve.stats((p as unknown as { days: number }).days);
        case "improve.setProfile":
        case "improve.runEvals":
        case "improve.evalRun":
        case "improve.optimize":
        case "improve.proposal":
        case "improve.apply":
        case "improve.dismiss":
        case "improve.cancel": {
          const q = p as unknown as { id: string; proposalId: string; candidate: number };
          try {
            switch (method) {
              case "improve.setProfile":
                return d.improve.setProfile(RequestSchemas["improve.setProfile"].parse(raw).profile);
              case "improve.runEvals": {
                const r = RequestSchemas["improve.runEvals"].parse(raw);
                return d.improve.runEvals(r.profile, r.caseIds);
              }
              case "improve.evalRun":
                return d.improve.evalRun(q.id);
              case "improve.optimize":
                return d.improve.optimize(RequestSchemas["improve.optimize"].parse(raw));
              case "improve.proposal":
                return d.improve.proposal(q.id);
              case "improve.apply":
                return d.improve.apply(q.proposalId, q.candidate);
              case "improve.dismiss":
                return d.improve.dismiss(q.proposalId);
              default:
                return { ok: d.improve.cancel(q.id) };
            }
          } catch (err) {
            throw new RpcFailure("bad_request", err instanceof Error ? err.message : String(err));
          }
        }
        case "guards.get":
          return { settings: d.guards.get(), defaults: DEFAULT_GUARDS };
        case "guards.set":
          return d.guards.set(RequestSchemas["guards.set"].parse(raw).settings);
        case "changeset.list":
        case "changeset.content":
        case "changeset.apply":
        case "changeset.discard":
        case "changeset.exclude":
        case "changeset.undo":
        case "changeset.select":
        case "changeset.settings":
        case "changeset.setSettings": {
          if (!d.changes) throw new RpcFailure("internal", "Change sets are not available");
          const q = p as unknown as { conversationId: string; changeSetId: string; itemId: string; itemIds?: string[]; excluded: boolean; settings: { stageWrites: boolean } };
          try {
            switch (method) {
              case "changeset.list":
                return d.changes.list(q.conversationId);
              case "changeset.content":
                return d.changes.content(q.changeSetId, q.itemId);
              case "changeset.apply":
                return await d.changes.apply(q.changeSetId);
              case "changeset.discard":
                return await d.changes.discard(q.changeSetId);
              case "changeset.exclude":
                return d.changes.exclude(q.changeSetId, q.itemId, q.excluded);
              case "changeset.undo":
                return await d.changes.undo(q.changeSetId, q.itemId);
              case "changeset.select":
                return await d.changes.select(q.changeSetId, q.itemIds);
              case "changeset.settings":
                return d.changes.settings();
              default:
                return d.changes.setSettings(q.settings);
            }
          } catch (err) {
            if (err instanceof ChangeSetError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "memory.list":
        case "memory.create":
        case "memory.update":
        case "memory.delete": {
          const m = d.memories;
          if (!m) throw new RpcFailure("internal", "Memories are not available");
          const projectOk = (id: string | null | undefined) => {
            if (id && !d.store.getProject(id)) throw new RpcFailure("not_found", "Project not found");
          };
          if (method === "memory.list") {
            const q = p as unknown as { projectId?: string };
            projectOk(q.projectId);
            return m.list(q.projectId ?? null);
          }
          if (method === "memory.create") {
            const q = RequestSchemas["memory.create"].parse(raw);
            projectOk(q.projectId);
            const mem = m.create(q);
            // A memory saved from a chat message is shown in that chat's events.
            if (q.source && d.store.getConversation(q.source.conversationId)) {
              d.bus.publish({ conversationId: q.source.conversationId, type: "memory.write", from: { kind: "user", id: "user", label: "You" }, to: { kind: "memory", id: mem.id }, payload: { memory: mem } });
            }
            return mem;
          }
          if (method === "memory.update") {
            const { id, ...patch } = RequestSchemas["memory.update"].parse(raw);
            projectOk(patch.projectId);
            const mem = m.update(id, patch);
            if (!mem) throw new RpcFailure("not_found", "Memory not found");
            return mem;
          }
          return { ok: m.delete((p as unknown as { id: string }).id) };
        }
        case "context.inspect": {
          if (!d.context) throw new RpcFailure("internal", "Context is not available");
          const { attachments: refs, ...q } = RequestSchemas["context.inspect"].parse(raw);
          const conv = q.conversationId ? d.store.getConversation(q.conversationId) : undefined;
          if (q.conversationId && !conv) throw new RpcFailure("not_found", "Conversation not found");
          // Draft attachments count in the estimate; ones that would be refused at send are left out.
          const pending = refs?.length && d.composer
            ? (await d.composer.resolveEach(conv ? conv.projectId : (q.projectId ?? null), refs, life.signal)).flatMap((r) => (r.attachment ? [r.attachment] : []))
            : [];
          return d.context.inspect({ ...(q as { projectId?: string; conversationId?: string; accountId?: string; model?: string }), ...(pending.length ? { pending } : {}) });
        }
        case "composer.suggest":
        case "composer.resolve": {
          if (!d.composer) throw new RpcFailure("internal", "Attachments are not available");
          try {
            if (method === "composer.suggest") {
              const q = RequestSchemas["composer.suggest"].parse(raw);
              return await d.composer.suggest(q.projectId, q.query, q.limit);
            }
            const q = RequestSchemas["composer.resolve"].parse(raw);
            if (q.projectId && !d.store.getProject(q.projectId)) throw new RpcFailure("not_found", "Project not found");
            const attachments = await d.composer.resolveEach(q.projectId ?? null, q.attachments, life.signal);
            if (!q.pdf) return { attachments };
            try {
              return { attachments, pdf: await d.composer.pdfUpload(q.pdf.name, q.pdf.data) };
            } catch (err) {
              return { attachments, pdf: { error: err instanceof Error ? err.message : String(err) } };
            }
          } catch (err) {
            if (err instanceof ComposerError) throw new RpcFailure(err.code, err.message);
            throw err;
          }
        }
        case "context.settings":
          if (!d.contextSettings) throw new RpcFailure("internal", "Context is not available");
          return { settings: d.contextSettings.get(), defaults: DEFAULT_CONTEXT_SETTINGS };
        case "context.setSettings":
          if (!d.contextSettings) throw new RpcFailure("internal", "Context is not available");
          return d.contextSettings.set((p as unknown as { settings: ContextSettings }).settings);
        case "providers.list":
          return d.providers.list();
        case "queue.list":
          return d.providers.list().flatMap((a) => (d.providers.queue.has(a.id) ? [d.providers.queue.info(a.id)] : []));
        case "queue.set": {
          const q = RequestSchemas["queue.set"].parse(raw);
          if (!d.providers.account(q.accountId)) throw new RpcFailure("not_found", "Unknown provider account");
          if (!d.providers.queue.has(q.accountId)) throw new RpcFailure("bad_request", "Only model servers on this PC or the office network have a queue");
          return d.providers.queue.setMax(q.accountId, q.maxConcurrent);
        }
        case "provider.models": {
          const id = (p as unknown as { accountId: string }).accountId;
          const a = d.providers.get(id);
          if (!a) throw new RpcFailure("not_found", "Unknown provider account");
          const models = await a.listModels();
          d.context?.rememberModels(id, models);
          return models;
        }
        case "provider.health": {
          const a = d.providers.get((p as unknown as { accountId: string }).accountId);
          if (!a) throw new RpcFailure("not_found", "Unknown provider account");
          return a.healthCheck();
        }
        case "provider.addServer": {
          if (!d.servers) throw new RpcFailure("internal", "Custom servers are not available");
          const q = RequestSchemas["provider.addServer"].parse(raw);
          try {
            return d.servers.add(q);
          } catch (err) {
            if (err instanceof ServerInputError) throw new RpcFailure("bad_request", err.message);
            throw err;
          }
        }
        case "provider.removeServer": {
          const id = (p as unknown as { accountId: string }).accountId;
          if (!d.providers.account(id)?.custom) throw new RpcFailure("not_found", "Not a model server you added");
          return { ok: d.servers?.remove(id) ?? false };
        }
        case "provider.testServer": {
          if (!d.servers) throw new RpcFailure("internal", "Custom servers are not available");
          return d.servers.test(RequestSchemas["provider.testServer"].parse(raw));
        }
      }
    };

    ws.on("message", async (data) => {
      let msg: { id?: unknown; method?: unknown; params?: unknown };
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (typeof msg.id !== "number") return;
      const id = msg.id;
      if (typeof msg.method !== "string" || !(msg.method in RequestSchemas)) {
        send({ id, error: { code: "unknown_method", message: `Unknown method: ${String(msg.method)}` } });
        return;
      }
      try {
        send({ id, result: await handle(msg.method as Method, msg.params) });
      } catch (err) {
        const e: RpcError = err instanceof RpcFailure ? { code: err.code, message: err.message } : { code: "internal", message: err instanceof Error ? err.message : String(err) };
        send({ id, error: e });
      }
    });

    ws.on("close", () => {
      for (const off of subs.values()) off();
      subs.clear();
      approvalsOff?.();
      life.abort();
    });
  });

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(d.port, d.host, () => resolve());
  });

  return {
    port: (http.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        http.close(() => resolve());
      }),
  };
}
