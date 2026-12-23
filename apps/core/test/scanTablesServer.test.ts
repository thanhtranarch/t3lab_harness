/**
 * Scanned tables through the Core's API: the UI drives OCR, settings, stage 2 and review; the CLI
 * token gets the read tool, and tables.verify only after the user approves the call; a paired
 * phone may list, accept and reject, never edit or run stage 2.
 */
import { request } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PermissionRequestedPayload, ScanTablesFile, ServerMessage, TableSettingsView, WorkerScanTable } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { readZip } from "../src/reports/zip.js";
import { startCore, type Core } from "../src/app.js";
import { CLI_METHODS, USER_ONLY_METHODS } from "../src/api/server.js";
import { loadConfig } from "../src/config.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { makePdf } from "../src/drawings/makePdf.js";
import { Formats } from "../src/knowledge/formats.js";
import { OpenAICompatibleAdapter } from "../src/providers/openaiCompatible.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolHost } from "../src/tools/host.js";
import { TablesServer } from "../src/tools/tables.js";
import type { KnowledgeWorker } from "../src/worker/knowledge.js";

const DRAFTS = (JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/scan-tables/drafts.json", import.meta.url)), "utf8")) as { fixtures: { draft: WorkerScanTable }[] }).fixtures.map((f) => f.draft);
const fakeVisionUrl = pathToFileURL(fileURLToPath(new URL("./fixtures/fake-vision-server.mjs", import.meta.url))).href;
type FakeVision = { port: number; log: { method: string; url: string }[]; close(): Promise<void> };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  const { startFakeVision } = (await import(fakeVisionUrl)) as { startFakeVision(port: number, c: Record<string, string>): Promise<FakeVision> };
  vision = await startFakeVision(0, { "Rông": "Rộng", "Bêp": "Bếp" });
  const url = `http://127.0.0.1:${vision.port}/v1`;
  const providers = new ProviderRegistry();
  providers.add({ id: "lm", kind: "openai-compatible", label: "LM Studio", credential: "none", baseUrl: url, where: "this-pc", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  providers.add({ id: "cloud", kind: "openai-compatible", label: "Vision cloud", credential: "env", baseUrl: url, where: "cloud", custom: true }, new OpenAICompatibleAdapter({ kind: "openai-compatible", baseUrl: url }));
  // The knowledge worker: OCR'd pages come with the worker's draft tables; crops are a stub image.
  const worker = {
    stop: async () => {},
    hasExtra: () => false,
    installedExtras: () => [],
    extras: () => [],
    status: () => ({ state: "ready" as const }),
    async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
      if (method === "ocr_page") return { page: params.page, width: 595, height: 842, dpi: 200, ms: 1, items: [], tables: [DRAFTS[0]!] } as T;
      if (method === "table_crop") return { mediaType: "image/png", data: "iVBORw0KGgo=", width: 10, height: 10 } as T;
      throw new Error(`unknown method: ${method}`);
    },
  };
  const drawings = new DrawingIndex({ ocr: worker });
  const tools = new ToolHost();
  // Ask (an IT policy cap now): tables.verify from the CLI asks, as it does in Accept edits (Auto would ask nothing).
  core = await startCore({ ...loadConfig({}), port: 0, token: "ui-token", cliToken: "cli-token", dataDir: ":memory:" }, { db: ":memory:", providers, tools, drawings, knowledge: worker as unknown as KnowledgeWorker, hubRelay: null, policy: { maxMode: "ask" } });
  const c = core;
  tools.add(new TablesServer(new Formats({ worker: { request: async () => ({}) as never, hasExtra: () => false } }), c.scanTables, (root) => c.store.listProjects().find((p) => p.rootFolder === root)?.id));
  const root = mkdtempSync(join(tmpdir(), "t3-scan-srv-"));
  writeFileSync(join(root, "scan.pdf"), makePdf([{ width: 595, height: 842, texts: [] }]));
  const ui = connect(c.port, "token=ui-token");
  await ui.open;
  const project = await ui.call<{ id: string }>("project.create", { name: "Riverside", rootFolder: root });
  return { c, ui, project, root };
}

describe("scanned tables over the API", () => {
  it("UI: OCR brings the draft, a local reader checks it, the user accepts; the CLI token only reads, and verify asks", async () => {
    const { c, ui, project } = await boot();
    await ui.call("drawings.ocr", { projectId: project.id, path: "scan.pdf", pages: [1] });
    const listed = await ui.call<ScanTablesFile>("tables.scan.list", { projectId: project.id, path: "scan.pdf" });
    expect(listed.tables.map((t) => [t.id, t.method])).toEqual([["p1-t1", "ocr"]]);

    // Every scanned-table RPC is refused to the CLI token; the settings and runs are the desktop's.
    const cli = connect(c.port, "token=cli-token");
    await cli.open;
    for (const m of ["tables.scan.list", "tables.scan.verify", "tables.scan.setSettings", "tables.scan.review"]) await expect(cli.call(m, { projectId: project.id, path: "scan.pdf" }), m).rejects.toMatchObject({ code: "forbidden" });
    for (const m of ["tables.scan.verify", "tables.scan.setSettings", "tables.scan.readers", "tables.scan.detect"] as const) expect(USER_ONLY_METHODS.has(m), m).toBe(true);
    expect([...CLI_METHODS].some((m) => m.startsWith("tables."))).toBe(false);

    // The read tool works for the CLI token.
    const read = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "tables.extract", args: { path: "scan.pdf" }, projectId: project.id });
    expect(read.isError, read.text).toBe(false);
    expect(read.text).toMatch(/\[scan\.pdf, p\. 1, table 1\]/);

    // A cloud reader without consent is refused with the host named.
    await expect(ui.call("tables.scan.setSettings", { projectId: project.id, scope: { path: "scan.pdf" }, settings: { reader: { accountId: "cloud", model: "fake-vision" }, enabled: true } })).rejects.toThrow(/forbidden: Page images leave this PC: table crops go to 127\.0\.0\.1:\d+/);
    const v = await ui.call<TableSettingsView>("tables.scan.setSettings", { projectId: project.id, scope: { path: "scan.pdf" }, settings: { reader: { accountId: "lm", model: "fake-vision" }, enabled: true } });
    expect(v.where).toBe("this-pc");

    // tables.verify from the CLI waits for the user: denied first (nothing sent), then allowed.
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
    const denied = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "tables.verify", args: { path: "scan.pdf" }, projectId: project.id });
    expect(denied).toMatchObject({ isError: true, text: expect.stringMatching(/did not allow/) });
    expect(vision!.log.filter((l) => l.method === "POST")).toEqual([]);
    decision = "allow_once";
    const ran = await cli.call<{ isError: boolean; text: string }>("tools.call", { toolId: "tables.verify", args: { path: "scan.pdf" }, projectId: project.id });
    expect(ran.isError, ran.text).toBe(false);
    expect(ran.text).toMatch(/^Checked 1 of 1 table/);
    expect(asked.map((a) => [a.toolId, a.risk])).toEqual([["tables__verify", "network"], ["tables__verify", "network"]]);
    expect(vision!.log.filter((l) => l.method === "POST")).toHaveLength(1);

    const after = await ui.call<ScanTablesFile>("tables.scan.list", { projectId: project.id, path: "scan.pdf" });
    expect(after.tables[0]).toMatchObject({ method: "ocr+ai" });
    expect(after.tables[0]!.cells.some((x) => x.text === "Rộng" && x.changed === "ai" && x.alt === "Rông")).toBe(true);
    const csv = await ui.call<{ text: string }>("tables.scan.export", { projectId: project.id, path: "scan.pdf", id: "p1-t1" });
    expect(csv.text).toContain("Rộng");
    // All accepted tables in one workbook: only after the user accepted one.
    const at = { projectId: project.id, path: "scan.pdf" };
    await expect(ui.call("tables.scan.exportAccepted", at)).rejects.toMatchObject({ code: "bad_request" });
    await ui.call("tables.scan.review", { ...at, id: "p1-t1", action: "edit", cell: { r: 0, c: 0, text: "=1+1" } });
    await ui.call("tables.scan.review", { ...at, id: "p1-t1", action: "accept" });
    const book = await ui.call<{ name: string; base64: string; tables: number; leftOut: number }>("tables.scan.exportAccepted", at);
    expect(book).toMatchObject({ name: "scan tables.xlsx", tables: 1, leftOut: 0 });
    const parts = readZip(Buffer.from(book.base64, "base64"));
    expect(parts.get("xl/workbook.xml")!.toString("utf8")).toContain('<sheet name="Table 1 (p. 1)"');
    const sheet = parts.get("xl/worksheets/sheet1.xml")!.toString("utf8");
    expect(sheet).toContain("Rộng");
    expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1</t>');
    expect(sheet).not.toContain("<f>");
  }, 30_000);

  it("a paired phone lists, accepts and rejects; it never edits cells or runs the reader", async () => {
    const { c, ui, project } = await boot();
    await ui.call("drawings.ocr", { projectId: project.id, path: "scan.pdf", pages: [1] });
    const { code } = await ui.call<{ code: string }>("devices.pairStart");
    const paired = JSON.parse((await http({ port: c.port, path: "/api/pair", body: { code, name: "Phone" } })).body) as { token: string };
    const ticket = JSON.parse((await http({ port: c.port, path: "/api/ticket", headers: { authorization: `Bearer ${paired.token}` } })).body) as { ticket: string };
    const phone = connect(c.port, `ticket=${ticket.ticket}`);
    await phone.open;
    const at = { projectId: project.id, path: "scan.pdf" };
    expect((await phone.call<ScanTablesFile>("tables.scan.list", at)).tables).toHaveLength(1);
    // The export of accepted tables follows the one-table export (read scope).
    await expect(phone.call("tables.scan.exportAccepted", at)).rejects.toMatchObject({ code: "bad_request" });
    expect((await phone.call<ScanTablesFile>("tables.scan.review", { ...at, id: "p1-t1", action: "accept" })).tables[0]!.status).toBe("accepted");
    expect((await phone.call<ScanTablesFile>("tables.scan.review", { ...at, id: "p1-t1", action: "reject" })).tables[0]!.status).toBe("rejected");
    await expect(phone.call("tables.scan.review", { ...at, id: "p1-t1", action: "edit", cell: { r: 0, c: 0, text: "x" } })).rejects.toMatchObject({ code: "forbidden" });
    for (const m of ["tables.scan.verify", "tables.scan.setSettings", "tables.scan.plan"]) await expect(phone.call(m, at), m).rejects.toMatchObject({ code: "forbidden" });
  }, 30_000);
});
