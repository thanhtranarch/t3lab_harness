/**
 * The page reader (vision OCR of pages and title blocks) through the Core's API: settings,
 * consent, plan and runs are the desktop's (USER_ONLY); the CLI token gets no drawings.vision.*
 * method, and drawings.read_page only after the user approves the call; a paired phone gets none.
 */
import { request } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DrawingSet, PageReaderView, PermissionRequestedPayload, ServerMessage, VisionPlan, VisionReadResult } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { makePdf } from "../src/drawings/makePdf.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DrawingsServer } from "../src/tools/drawings.js";
import { ToolHost } from "../src/tools/host.js";
import type { KnowledgeWorker } from "../src/worker/knowledge.js";

const fakeVisionUrl = pathToFileURL(fileURLToPath(new URL("./fixtures/fake-vision-server.mjs", import.meta.url))).href;
type FakeVision = { port: number; log: { method: string; url: string }[]; close(): Promise<void> };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PAGES = { "1:page": { lines: [{ text: "GHI CHÚ VIẾT TAY", handwritten: true }], titleBlock: { number: "S-101", name: "FOUNDATION PLAN" } } };

let core: Core | undefined;
let vision: FakeVision | undefined;
afterEach(async () => {
  await core?.close();
  await vision?.close();
  core = undefined;
  vision = undefined;
});

function connect(port: number, query: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
  const inbox: ServerMessage[] = [];
  let next = 1;
  ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
  const call = async <T = unknown>(method: string, params: unknown = {}): Promise<T> => {
    const id = next++;
    ws.send(JSON.stringify({ id, method, params }));
    for (let i = 0; i < 4000; i++) {
      const m = inbox.find((x) => "id" in x && x.id === id);
      if (m) {
        if ("error" in m) throw Object.assign(new Error(`${m.error.code}: ${m.error.message}`), { code: m.error.code });
        return (m as { result: T }).result;
      }
      await sleep(5);
    }
    throw new Error(`no answer to ${method}`);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, call, open };
}

function http(o: { port: number; path: string; headers?: Record<string, string>; body?: unknown }) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = o.body === undefined ? undefined : JSON.stringify(o.body);
    const req = request({ host: "127.0.0.1", port: o.port, path: o.path, method: "POST", headers: { ...(data ? { "content-type": "application/json" } : {}), ...o.headers } }, (res) => {
      let body = "";
      res.on("data", (x) => (body += String(x)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function boot() {
  const { startFakeVision } = (await import(fakeVisionUrl)) as { startFakeVision(port: number, c: Record<string, string>, pages: unknown): Promise<FakeVision> };
  vision = await startFakeVision(0, {}, PAGES);
  const url = `http://127.0.0.1:${vision.port}/v1`;
  const providers = new ProviderRegistry();
  providers.add({ id: "lm", kind: "openai-compatible", label: "LM Studio", credential: "none", baseUrl: url, where: "this-pc", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  providers.add({ id: "cloud", kind: "openai-compatible", label: "Vision cloud", credential: "env", baseUrl: url, where: "cloud", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  const worker = {
    stop: async () => {},
    hasExtra: () => false,
    installedExtras: () => [],
    extras: () => [],
    status: () => ({ state: "ready" as const }),
    async request<T>(method: string): Promise<T> {
      if (method === "table_crop") return { mediaType: "image/png", data: "iVBORw0KGgo=", width: 10, height: 10 } as T;
      throw new Error(`unknown method: ${method}`);
    },
  };
  const drawings = new DrawingIndex({ ocr: worker });
  const tools = new ToolHost();
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", policy: { maxMode: "ask" } /* Ask, an IT policy cap: writes ask as these tests expect */, providers, tools, drawings, knowledge: worker as unknown as KnowledgeWorker, hubRelay: null });
  const c = core;
  tools.add(new DrawingsServer(drawings, { reader: c.pageReader, projectOf: (root) => c.store.listProjects().find((p) => p.rootFolder === root)?.id }));
  const root = mkdtempSync(join(tmpdir(), "t3-vision-srv-"));
  writeFileSync(join(root, "scan.pdf"), makePdf([{ width: 595, height: 842, texts: [] }]));
  const ui = connect(c.port, "token=ui-token");
  await ui.open;
  const project = await ui.call<{ id: string }>("project.create", { name: "Riverside", rootFolder: root });
  return { c, ui, project, root };
}

const posts = () => vision!.log.filter((l) => l.method === "POST").length;

describe("page reader over the API", () => {
  it("UI: consent for a cloud reader, a local reader reads the scan; the CLI token has no vision RPC and read_page asks", async () => {
    const { c, ui, project } = await boot();
    const at = { projectId: project.id, path: "scan.pdf", mode: "page" };
    expect((await ui.call<VisionPlan>("drawings.vision.plan", at)).blocked).toMatch(/No page reader/);
    await expect(ui.call("drawings.vision.setSettings", { projectId: project.id, settings: { reader: { accountId: "cloud", model: "fake-vision" }, enabled: true } })).rejects.toThrow(/forbidden: Page images leave this PC: pages go to 127\.0\.0\.1:\d+/);
    const v = await ui.call<PageReaderView>("drawings.vision.setSettings", { projectId: project.id, settings: { reader: { accountId: "lm", model: "fake-vision" }, enabled: true } });
    expect(v).toMatchObject({ where: "this-pc", settings: { enabled: true } });

    // Every vision RPC is refused to the CLI token; they are the desktop's.
    const cli = connect(c.port, "token=cli-token");
    await cli.open;
    for (const m of ["drawings.vision.settings", "drawings.vision.setSettings", "drawings.vision.plan", "drawings.vision.read"] as const) {
      await expect(cli.call(m, at), m).rejects.toMatchObject({ code: "forbidden" });
      expect(USER_ONLY_METHODS.has(m), m).toBe(true);
    }
    expect([...CLI_METHODS].some((m) => m.startsWith("drawings.vision"))).toBe(false);

    // drawings.read_page from the CLI waits for the user: denied first (nothing sent), then allowed.
    await ui.call("approvals.subscribe");
    let decision: "deny" | "allow_once" = "deny";
    const asked: PermissionRequestedPayload[] = [];
    ui.ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      if ("type" in m && m.type === "approval" && m.event.type === "permission.requested") {
        const p = m.event.payload as PermissionRequestedPayload;
        asked.push(p);
        void ui.call("permission.respond", { requestId: p.requestId, decision });
      }
    });
    const denied = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "drawings.read_page", args: { path: "scan.pdf" }, projectId: project.id });
    expect(denied).toMatchObject({ isError: true, text: expect.stringMatching(/did not allow/) });
    expect(posts()).toBe(0);
    decision = "allow_once";
    const ran = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "drawings.read_page", args: { path: "scan.pdf" }, projectId: project.id });
    expect(ran.isError, ran.text).toBe(false);
    expect(asked.map((a) => [a.toolId, a.risk])).toEqual([["drawings__read_page", "network"], ["drawings__read_page", "network"]]);
    expect(posts()).toBe(1);

    // The UI sees the sheet as read by the model; a second run is answered from the cache.
    const set = await ui.call<DrawingSet>("drawings.open", { projectId: project.id, path: "scan.pdf" });
    expect(set.sheets[0]).toMatchObject({ number: "S-101", name: "FOUNDATION PLAN", source: "vision", text: "vision", visionModel: "fake-vision" });
    const again = await ui.call<VisionReadResult>("drawings.vision.read", { ...at, pages: [1] });
    expect(again).toMatchObject({ read: 0, cached: 1 });
    expect(posts()).toBe(1);
  }, 30_000);

  it("a paired phone gets no page reader method", async () => {
    const { c, ui, project } = await boot();
    const { code } = await ui.call<{ code: string }>("devices.pairStart");
    const paired = JSON.parse((await http({ port: c.port, path: "/api/pair", body: { code, name: "Phone" } })).body) as { token: string };
    const ticket = JSON.parse((await http({ port: c.port, path: "/api/ticket", headers: { authorization: `Bearer ${paired.token}` } })).body) as { ticket: string };
    const phone = connect(c.port, `ticket=${ticket.ticket}`);
    await phone.open;
    const at = { projectId: project.id, path: "scan.pdf", mode: "page" };
    for (const m of ["drawings.vision.settings", "drawings.vision.setSettings", "drawings.vision.plan", "drawings.vision.read"]) await expect(phone.call(m, at), m).rejects.toMatchObject({ code: "forbidden" });
  }, 30_000);
});
