import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { MAX_ATTACHMENT_CHARS, attachmentModelText, summarizeRun, type BusEvent, type MessageCreatedPayload, type ServerMessage } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startCore, type Core } from "../src/app.js";
import { EventBus } from "../src/bus/bus.js";
import { Store } from "../src/bus/store.js";
import { Composer, capText, rankPaths } from "../src/composer/attachments.js";
import { loadConfig } from "../src/config.js";
import { ContextEngine, ContextSettingsStore } from "../src/context/engine.js";
import { MemoryStore } from "../src/context/memories.js";
import { extractSummary, turnsFromEvents } from "../src/context/assembly.js";
import { openDatabase } from "../src/db/database.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { Runner } from "../src/orchestrator/runner.js";
import { MockAdapter } from "../src/providers/mock.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { attachmentBlocks } from "../src/agents/acp.js";
import { makeDocx, makeXlsx } from "./fixtures/makeOffice.js";
import { makePdf } from "./fixtures/makePdf.js";

function folder(files: Record<string, string | Buffer>) {
  const root = mkdtempSync(join(tmpdir(), "t3-comp-"));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}

const specPdf = () =>
  makePdf([
    { width: 595, height: 842, texts: [{ x: 60, y: 780, size: 18, text: "3 Fire safety" }, { x: 60, y: 740, size: 10, text: "Fire walls shall have a rating of EI 60." }, { x: 60, y: 726, size: 10, text: "Doors in fire walls shall be self-closing." }] },
    { width: 595, height: 842, texts: [] },
  ]);
const scanPdf = () => makePdf([{ width: 595, height: 842, texts: [] }]);

function setup(files: Record<string, string | Buffer>) {
  const root = folder(files);
  const db = openDatabase(":memory:");
  const store = new Store(db);
  const bus = new EventBus(store);
  const drawings = new DrawingIndex();
  const kb = new KnowledgeService(db, store, drawings);
  const project = store.createProject("Tower", "Units are mm.", root);
  const composer = new Composer(store, drawings, kb);
  const providers = new ProviderRegistry();
  providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
  const memories = new MemoryStore(db);
  const settings = new ContextSettingsStore();
  const context = new ContextEngine({ store, bus, memories, providers, settings: () => settings.get() });
  const runner = new Runner(store, bus, providers, undefined, undefined, { context });
  return { root, db, store, bus, kb, project, composer, context, runner };
}

describe("mention resolution", () => {
  it("gives a text file's content, with its size and a token estimate", async () => {
    const { composer, project } = setup({ "Notes/brief.md": "# Brief\nLevels are L01 to L05." });
    const a = await composer.resolve(project.id, { kind: "file", path: "Notes\\brief.md" });
    expect(a).toMatchObject({ kind: "file", format: "text", name: "brief.md", path: "Notes/brief.md", size: 30, truncated: false });
    expect(a.text).toContain("L01 to L05");
    expect(a.tokens).toBe(Math.ceil(attachmentModelText(a).length / 4));
    expect(attachmentModelText(a)).toMatch(/^<attachment name="brief.md" path="Notes\/brief.md" type="text">/);
  });

  it("refuses a path outside the project folder, also through a link", async () => {
    const outside = folder({ "secret.txt": "password" });
    const { composer, project, root } = setup({ "a.txt": "a" });
    await expect(composer.resolve(project.id, { kind: "file", path: "../secret.txt" })).rejects.toThrow(/outside the project folder/);
    await expect(composer.resolve(project.id, { kind: "file", path: join(outside, "secret.txt") })).rejects.toThrow(/outside the project folder/);
    // A directory junction needs no privilege on Windows (a file symlink needs Developer Mode or admin); the type is ignored elsewhere.
    symlinkSync(outside, join(root, "linkdir"), "junction");
    await expect(composer.resolve(project.id, { kind: "file", path: "linkdir/secret.txt" })).rejects.toThrow(/outside the project folder/);
  });

  it("cuts long text at the cap and says so; refuses binary and very large files", async () => {
    const { composer, project } = setup({ "long.log": "x".repeat(MAX_ATTACHMENT_CHARS + 500), "model.ifc": Buffer.from([0x49, 0, 0x46, 0x43]), "big.txt": "y".repeat(6 * 1024 * 1024) });
    const a = await composer.resolve(project.id, { kind: "file", path: "long.log" });
    expect(a.truncated).toBe(true);
    expect(a.text).toHaveLength(MAX_ATTACHMENT_CHARS);
    expect(a.chars).toBe(MAX_ATTACHMENT_CHARS + 500);
    expect(attachmentModelText(a)).toContain("Cut at 20,000 of 20,500 characters");
    await expect(composer.resolve(project.id, { kind: "file", path: "model.ifc" })).rejects.toThrow(/binary/);
    await expect(composer.resolve(project.id, { kind: "file", path: "big.txt" })).rejects.toThrow(/6\.0 MB\. Files up to 5\.0 MB/);
    expect(capText("abc", 2)).toEqual({ text: "ab", chars: 3, truncated: true });
  });

  it("gives a PDF's text layer through the drawing index, and says when pages are scans", async () => {
    const { composer, project } = setup({ "Specs/fire.pdf": specPdf(), "Scans/old.pdf": scanPdf() });
    const a = await composer.resolve(project.id, { kind: "file", path: "Specs/fire.pdf" });
    expect(a).toMatchObject({ kind: "file", format: "pdf", pages: 2, scannedPages: 1, refs: [{ path: "Specs/fire.pdf", page: 1 }] });
    expect(a.text).toContain("--- Page 1 ---");
    expect(a.text).toContain("EI 60");
    expect(a.note).toMatch(/1 of 2 pages have no text layer/);
    const s = await composer.resolve(project.id, { kind: "file", path: "Scans/old.pdf" });
    expect(s.text).toBe("");
    expect(s.note).toMatch(/no text layer \(a scan\).*OCR in the Drawings view/);
  });

  it("reads a PDF picked from disk as text", async () => {
    const { composer } = setup({});
    const { attachment: a, ref } = await composer.pdfUpload("fire.pdf", specPdf().toString("base64"));
    expect(ref).toMatchObject({ kind: "text", origin: "pdf", pages: 2 });
    expect(a).toMatchObject({ kind: "text", format: "pdf", origin: "pdf", name: "fire.pdf", pages: 2, scannedPages: 1 });
    expect(a.text).toContain("self-closing");
    await expect(composer.pdfUpload("bad.pdf", Buffer.from("not a pdf").toString("base64"))).rejects.toThrow(/could not be read as a PDF/);
  });

  it("gives an Excel workbook as Markdown tables per sheet and a Word file as text", async () => {
    const xlsx = makeXlsx([
      { name: "Door schedule", rows: [[null, "Mark", "Level", "Fire rating"], [null, "D-01", "L01", "EI 60"], [null, "D-02", "L02", "EI 30|S"]], startRow: 3 },
      { name: "Empty", rows: [] },
    ]);
    const docx = makeDocx([{ style: "Title", text: "Specification" }, { style: "Heading1", text: "3 Doors" }, { text: "Doors in fire walls shall be self-closing." }, { table: [["Mark", "Rating"], ["D-01", "EI 60"]] }]);
    const { composer, project } = setup({ "Schedules/Doors.xlsx": xlsx, "Specs/Doors.docx": docx, "Old.xls": Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0]), "Broken.xlsx": "not a zip" });
    const x = await composer.resolve(project.id, { kind: "file", path: "Schedules/Doors.xlsx" });
    expect(x).toMatchObject({ kind: "file", format: "xlsx", name: "Doors.xlsx", path: "Schedules/Doors.xlsx", size: xlsx.length, truncated: false });
    expect(x.text).toBe(['## Sheet "Door schedule" (2 rows)', "| Mark | Level | Fire rating |", "| --- | --- | --- |", "| D-01 | L01 | EI 60 |", "| D-02 | L02 | EI 30\\|S |", "", '## Sheet "Empty" (0 rows)', "(empty)"].join("\n"));
    expect(attachmentModelText(x)).toMatch(/^<attachment name="Doors.xlsx" path="Schedules\/Doors.xlsx" type="excel workbook">/);
    const w = await composer.resolve(project.id, { kind: "file", path: "Specs/Doors.docx" });
    expect(w).toMatchObject({ kind: "file", format: "docx", name: "Doors.docx", truncated: false });
    expect(w.text).toBe(["# Specification", "# 3 Doors", "Doors in fire walls shall be self-closing.", "| Mark | Rating |\n| --- | --- |\n| D-01 | EI 60 |"].join("\n\n"));
    expect(attachmentModelText(w)).toContain('type="word document"');
    await expect(composer.resolve(project.id, { kind: "file", path: "Broken.xlsx" })).rejects.toThrow(/Broken.xlsx could not be read as an Excel workbook/);
    // The old binary .xls is not read.
    await expect(composer.resolve(project.id, { kind: "file", path: "Old.xls" })).rejects.toThrow(/binary file.*\.xlsx.*\.docx/);
    // Both show in the @ picker.
    expect((await composer.suggest(project.id, "doors", 10)).map((s) => s.kind === "file" && `${s.path}:${s.format}`)).toEqual(expect.arrayContaining(["Schedules/Doors.xlsx:xlsx", "Specs/Doors.docx:docx"]));
  });

  it("reads an Excel or Word file picked from disk, and refuses other files and broken ones", async () => {
    const { composer } = setup({});
    const docx = makeDocx([{ style: "Heading1", text: "Brief" }, { text: "Levels are L01 to L05." }]);
    const { attachment: a, ref } = await composer.officeUpload("Brief.docx", docx.toString("base64"));
    expect(ref).toEqual({ kind: "text", name: "Brief.docx", origin: "docx", text: "# Brief\n\nLevels are L01 to L05.", size: docx.length });
    expect(a).toMatchObject({ kind: "text", format: "docx", origin: "docx", name: "Brief.docx", size: docx.length, truncated: false });
    // Sent again as a text reference (chat.send), it resolves the same way.
    expect(await composer.resolve(null, ref)).toEqual(a);
    await expect(composer.officeUpload("Brief.doc", docx.toString("base64"))).rejects.toThrow(/not an Excel workbook \(.xlsx\) or a Word file \(.docx\)/);
    await expect(composer.officeUpload("Bad.docx", Buffer.from("nope").toString("base64"))).rejects.toThrow(/Bad.docx could not be read as a Word document/);
    // A workbook renamed .docx is not a Word document.
    await expect(composer.officeUpload("Wrong.docx", makeXlsx([{ name: "S", rows: [["a"]] }]).toString("base64"))).rejects.toThrow(/could not be read as a Word document.*word\/document.xml is missing/);
  });

  it("gives a knowledge document as a reference with its citation, only in its own project", async () => {
    const { composer, project, kb, store } = setup({ "Specs/fire.pdf": specPdf() });
    const base = kb.create(project.id, "Specs");
    await kb.addSources(base.id, ["Specs/fire.pdf"]);
    await kb.idle();
    const doc = kb.get(base.id).documents[0]!;
    const a = await composer.resolve(project.id, { kind: "knowledge", documentId: doc.id });
    expect(a).toMatchObject({ kind: "knowledge", format: "reference", name: "fire.pdf", kbName: "Specs", citation: "[fire.pdf]", refs: [{ path: "Specs/fire.pdf", page: 1 }] });
    expect(a.text).toContain('knowledge.search (document: "Specs/fire.pdf")');
    expect(a.text).toContain("[fire.pdf, p. N]");
    expect(a.text).not.toContain("EI 60"); // a reference, not the content
    const other = store.createProject("Other", "", folder({}));
    await expect(composer.resolve(other.id, { kind: "knowledge", documentId: doc.id })).rejects.toThrow(/not in the chat's project/);
    await kb.close();
  });

  it("suggests files with the files tool's ignore list, best match first, and knowledge documents", async () => {
    const { composer, project, kb } = setup({ "Sheets/A-101.pdf": specPdf(), "notes/a101-notes.md": "n", "zz/more/a101.txt": "t", ".git/a101.txt": "x", "node_modules/a101.md": "x", "model.rvt": "x" });
    const base = kb.create(project.id, "Specs");
    await kb.addSources(base.id, ["Sheets/A-101.pdf"]);
    await kb.idle();
    const s = await composer.suggest(project.id, "a101", 12);
    expect(s.filter((x) => x.kind === "file").map((x) => x.path)).toEqual(["zz/more/a101.txt", "notes/a101-notes.md"]);
    const all = await composer.suggest(project.id, "", 12);
    expect(all.map((x) => ("path" in x ? x.path : undefined))).not.toContain("model.rvt");
    expect(all.some((x) => x.kind === "knowledge" && x.kbName === "Specs")).toBe(true);
    expect((await composer.suggest(project.id, "a-101", 12)).map((x) => x.kind)).toEqual(["file", "knowledge"]);
    expect(rankPaths(["b/Phòng.md", "phong-x/a.md"], "phong", (x) => x, 5)).toEqual(["b/Phòng.md", "phong-x/a.md"]);
    await kb.close();
  });
});

describe("attachments in the context and the history", () => {
  it("counts sent and pending attachments, rebuilds the history and keeps summaries free of file text", async () => {
    const { composer, project, store, runner, context } = setup({ "brief.md": "Levels are L01 to L05. ".repeat(40) });
    const conv = store.createConversation("Chat", project.id);
    const a = await composer.resolve(project.id, { kind: "file", path: "brief.md" });
    await runner.send({ conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "Check the levels", attachments: [a] }).done;

    const created = store.events(conv.id, 0, ["message.created"]).map((e) => e.payload as MessageCreatedPayload);
    expect(created[0]!.attachments).toEqual([a]);
    expect(created[1]!.text).toContain('attached brief.md');
    const history = runner.history(conv.id);
    const user = history.find((m) => m.role === "user")!;
    expect(user.parts.map((p) => (p.type === "text" ? p.text.slice(0, 12) : p.type))).toEqual(["<attachment ", "Check the le"]);

    const snap = await context.inspect({ conversationId: conv.id });
    const sent = snap.blocks.find((b) => b.kind === "attachments" && !b.pending)!;
    expect(sent).toMatchObject({ label: "Attachments", count: 1, tokens: a.tokens, items: [{ text: "brief.md", tokens: a.tokens }] });
    const total = snap.tokens;
    const b = await composer.resolve(null, { kind: "text", name: "extra.txt", text: "z".repeat(4000) });
    const withDraft = await context.inspect({ conversationId: conv.id, pending: [b] });
    expect(withDraft.blocks.find((x) => x.pending)).toMatchObject({ label: "Attachments, not sent yet", tokens: b.tokens });
    expect(withDraft.tokens).toBe(total + b.tokens);

    const turns = turnsFromEvents(store.events(conv.id, 0));
    expect(turns[0]!.attachments).toHaveLength(1);
    expect(extractSummary(undefined, turns)).toContain("- User: Check the levels");
    expect(extractSummary(undefined, turns)).not.toContain("<attachment");
  });

  it("lists attached PDFs and search hits as run sources", () => {
    const ev = (seq: number, type: BusEvent["type"], payload: unknown): BusEvent => ({ id: `e${seq}`, seq, ts: new Date(1000 + seq).toISOString(), conversationId: "c", runId: "r", from: { kind: "user", id: "user" }, type, payload });
    const pdf = { kind: "file", format: "pdf", name: "fire.pdf", path: "Specs/fire.pdf", text: "", chars: 0, truncated: false, tokens: 10, refs: [{ path: "Specs/fire.pdf", page: 1 }] } as const;
    const hits = { kind: "text", format: "text", origin: "search", name: "Search: EI 60", text: "", chars: 0, truncated: false, tokens: 5, refs: [{ path: "Specs/fire.pdf", page: 3 }] } as const;
    const s = summarizeRun([
      ev(1, "message.created", { messageId: "m1", role: "user", text: "q", attachments: [pdf, hits] }),
      ev(2, "run.started", {}),
      ev(3, "run.finished", { finishReason: "stop" }),
    ], { runId: "r" });
    expect(s!.sources.map((x) => [x.kind, x.ref.page])).toEqual([["sheet", 1], ["knowledge", 3]]);
  });

  it("gives external agents resources when they take embedded context, else text", () => {
    const a = { kind: "file", format: "text", name: "brief.md", path: "Notes/brief.md", text: "L01", chars: 3, truncated: false, tokens: 20 } as const;
    const k = { kind: "knowledge", format: "reference", name: "fire.pdf", path: "Specs/fire.pdf", text: "Knowledge document", chars: 18, truncated: false, tokens: 20 } as const;
    const rich = attachmentBlocks([a, k], "/work/tower", true);
    expect(rich[0]).toEqual({ type: "resource", resource: { uri: pathToFileURL(resolve("/work/tower", "Notes/brief.md")).href, mimeType: "text/plain", text: "L01" } });
    expect(rich[1]).toMatchObject({ type: "text" });
    expect(attachmentBlocks([a], "/work/tower", false)).toEqual([{ type: "text", text: attachmentModelText(a) }]);
  });
});

describe("composer API", () => {
  let core: Core | undefined;
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });

  async function connect() {
    const providers = new ProviderRegistry();
    providers.add({ id: "mock", kind: "mock", label: "Mock", credential: "none" }, new MockAdapter());
    core = await startCore({ ...loadConfig({}), port: 0, token: "ui", cliToken: "cli", dataDir: ":memory:" }, { db: ":memory:", providers });
    const open = (token: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${core!.port}/ws?token=${token}`);
      const inbox: ServerMessage[] = [];
      const waiters: (() => void)[] = [];
      ws.on("message", (d) => {
        inbox.push(JSON.parse(String(d)));
        waiters.splice(0).forEach((w) => w());
      });
      let next = 1;
      const call = (method: string, params: unknown = {}) =>
        new Promise<any>((resolve, reject) => {
          const id = next++;
          const check = () => {
            const m = inbox.find((x) => "id" in x && x.id === id);
            if (!m) return void waiters.push(check);
            "error" in m ? reject(new Error(m.error.message)) : resolve((m as { result: unknown }).result);
          };
          ws.send(JSON.stringify({ id, method, params }));
          check();
        });
      return new Promise<{ call: typeof call; ws: WebSocket }>((r) => ws.once("open", () => r({ call, ws })));
    };
    return { ui: await open("ui"), cli: await open("cli") };
  }

  it("resolves mentions on send, refuses an escape in the Core, and keeps the composer RPCs from the CLI token", async () => {
    const root = folder({ "brief.md": "Levels L01 to L05", "Specs/fire.pdf": specPdf() });
    const { ui, cli } = await connect();
    const p = await ui.call("project.create", { name: "Tower", rootFolder: root });
    const conv = await ui.call("conversation.create", { projectId: p.id });
    const s = await ui.call("composer.suggest", { projectId: p.id, query: "fire" });
    expect(s.map((x: { path: string }) => x.path)).toEqual(["Specs/fire.pdf"]);
    const r = await ui.call("composer.resolve", { projectId: p.id, attachments: [{ kind: "file", path: "brief.md" }, { kind: "file", path: "../x.txt" }], pdf: { name: "up.pdf", data: specPdf().toString("base64") } });
    expect(r.attachments[0].attachment.name).toBe("brief.md");
    expect(r.attachments[1].error).toMatch(/outside the project folder/);
    expect(r.pdf.attachment.origin).toBe("pdf");
    const office = await ui.call("composer.resolve", { attachments: [], office: { name: "Doors.xlsx", data: makeXlsx([{ name: "Doors", rows: [["Mark"], ["D-01"]] }]).toString("base64") } });
    expect(office.office.attachment).toMatchObject({ format: "xlsx", origin: "xlsx", name: "Doors.xlsx" });
    expect(office.office.ref).toMatchObject({ kind: "text", origin: "xlsx" });
    expect(office.pdf).toBeUndefined();
    const broken = await ui.call("composer.resolve", { attachments: [], office: { name: "Bad.docx", data: Buffer.from("nope").toString("base64") } });
    expect(broken.office.error).toMatch(/could not be read as a Word document/);
    await expect(ui.call("composer.resolve", { attachments: [], office: { name: "Bad.exe", data: "AAAA" } })).rejects.toThrow(/xlsx or .docx/);

    const snap = await ui.call("context.inspect", { conversationId: conv.id, attachments: [{ kind: "file", path: "brief.md" }, { kind: "file", path: "../x.txt" }] });
    expect(snap.blocks.find((b: { pending?: boolean }) => b.pending).count).toBe(1);

    await expect(ui.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "hi", attachments: [{ kind: "file", path: "../../etc/passwd" }] })).rejects.toThrow(/outside the project folder/);
    expect(core!.store.events(conv.id, 0, ["message.created"])).toHaveLength(0);
    await ui.call("chat.send", { conversationId: conv.id, accountId: "mock", model: "mock-echo", text: "Read these", attachments: [{ kind: "file", path: "brief.md" }, { kind: "file", path: "Specs/fire.pdf" }] });
    const created = core!.store.events(conv.id, 0, ["message.created"])[0]!.payload as MessageCreatedPayload;
    expect(created.attachments!.map((a) => [a.name, a.format])).toEqual([["brief.md", "text"], ["fire.pdf", "pdf"]]);

    await expect(cli.call("composer.suggest", { projectId: p.id })).rejects.toThrow(/CLI token cannot call composer.suggest/);
    await expect(cli.call("composer.resolve", {})).rejects.toThrow(/CLI token cannot/);
    ui.ws.close();
    cli.ws.close();
  });
});

