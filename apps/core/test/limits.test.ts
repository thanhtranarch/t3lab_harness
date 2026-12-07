/**
 * Model-aware limits (decisions, 2026-11): capabilities from each provider's model list,
 * attachment and history limits derived from the window, native PDF input with a text
 * fallback, and the TypeScript PCA against numpy.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { MAX_ATTACHMENTS_HARD, MIN_FILE_TOKENS, adaptiveKeepTurns, attachmentLimits, attachmentModelText, toolsWindowWarning, type ChatMessage, type ContentPart, type MessageAttachment } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { toAnthropicMessages, toModelInfo as anthropicInfo } from "../src/providers/anthropic.js";
import { toGeminiContents, toModelInfo as geminiInfo } from "../src/providers/gemini.js";
import { toOpenAIMessages, toOpenAIModelInfo } from "../src/providers/openaiCompatible.js";
import { BlobStore } from "../src/composer/blobs.js";
import { Composer } from "../src/composer/attachments.js";
import { eventToMessage, documentsAsText } from "../src/context/assembly.js";
import { imageLeftOut, materialize } from "../src/context/native.js";
import { coreVecmap, jacobiEigen, pca2, unitRows } from "../src/knowledge/pca.js";
import { openDatabase } from "../src/db/database.js";
import { Store } from "../src/bus/store.js";
import { DrawingIndex } from "../src/drawings/index.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { makeDocx, makeXlsx } from "./fixtures/makeOffice.js";
import { makePdf } from "./fixtures/makePdf.js";

type SdkModel = Anthropic.Models.ModelInfo;

/** Recorded from GET /v1/models (Anthropic Models API reference example shape). */
const ANTHROPIC_MODEL = {
  type: "model", id: "model-a", display_name: "Model A", created_at: "2026-09-21T00:00:00Z",
  max_input_tokens: 1_000_000, max_tokens: 128_000,
  capabilities: { image_input: { supported: true }, pdf_input: { supported: true }, thinking: { supported: true, types: { adaptive: { supported: true } } }, structured_outputs: { supported: true } },
} as unknown as SdkModel;

describe("capabilities from the provider's model list", () => {
  it("Anthropic: window, output, image and PDF input from the Models API; images and pages from the docs", () => {
    const m = anthropicInfo(ANTHROPIC_MODEL);
    expect(m).toMatchObject({ contextWindow: 1_000_000, maxOutput: 128_000, windowFrom: "api", inputModalities: ["text", "image", "pdf"], maxImages: 600, pdfLimits: { maxPages: 600 } });
    expect(m.caps).toMatchObject({ vision: true, pdfInput: true });
    const small = anthropicInfo({ ...ANTHROPIC_MODEL, max_input_tokens: 200_000, capabilities: { ...ANTHROPIC_MODEL.capabilities, pdf_input: { supported: false } } } as unknown as SdkModel);
    expect(small.caps.pdfInput).toBe(false);
    expect(small.pdfLimits).toBeUndefined();
    expect(anthropicInfo({ ...ANTHROPIC_MODEL, max_input_tokens: 200_000 } as SdkModel).pdfLimits?.maxPages).toBe(100);
  });

  it("Gemini: inputTokenLimit and outputTokenLimit from models.list", () => {
    const m = geminiInfo({ name: "models/g-1", displayName: "G", inputTokenLimit: 1_048_576, outputTokenLimit: 65_536, supportedGenerationMethods: ["generateContent", "countTokens"], thinking: true });
    expect(m).toMatchObject({ id: "g-1", contextWindow: 1_048_576, maxOutput: 65_536, maxImages: 3_600, pdfLimits: { maxPages: 1_000 } });
    expect(m.caps).toMatchObject({ pdfInput: true, reasoning: true });
  });

  it("llama.cpp: meta.n_ctx_train, the router's loaded n_ctx and architecture.input_modalities", () => {
    // Recorded shape of GET /v1/models (llama.cpp tools/server/README.md).
    const llama = { id: "qwen.gguf", object: "model", owned_by: "llamacpp", architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] }, meta: { vocab_type: 2, n_vocab: 151936, n_ctx_train: 32768, n_embd: 4096 } };
    expect(toOpenAIModelInfo("openai-compatible", llama)).toMatchObject({ contextWindow: 32768, windowFrom: "train", inputModalities: ["text", "image"], caps: { vision: true, pdfInput: false } });
    expect(toOpenAIModelInfo("openai-compatible", { ...llama, memory: { status: "measured", effective: { n_ctx: 8192 } } })).toMatchObject({ contextWindow: 8192, windowFrom: "api" });
    expect(toOpenAIModelInfo("openai-compatible", { id: "m", n_ctx: 4096 }).contextWindow).toBe(4096);
  });

  it("vLLM max_model_len, OpenRouter context_length and modalities, Groq and Mistral fields", () => {
    expect(toOpenAIModelInfo("openai-compatible", { id: "Qwen/Qwen3-8B", object: "model", owned_by: "vllm", max_model_len: 40960 }).contextWindow).toBe(40960);
    const or = toOpenAIModelInfo("openai-compatible", { id: "x/y", name: "X: Y", context_length: 200000, architecture: { input_modalities: ["text", "image", "file"] }, top_provider: { context_length: 200000, max_completion_tokens: 64000 } });
    expect(or).toMatchObject({ displayName: "X: Y", contextWindow: 200000, maxOutput: 64000, inputModalities: ["text", "image", "pdf"] });
    // A gateway that says "file" still gets the text layer: only the OpenAI API takes file parts here.
    expect(or.caps.pdfInput).toBe(false);
    expect(toOpenAIModelInfo("openai-compatible", { id: "g", context_window: 131072, max_completion_tokens: 32768 })).toMatchObject({ contextWindow: 131072, maxOutput: 32768 });
    expect(toOpenAIModelInfo("openai-compatible", { id: "mi", max_context_length: 128000, capabilities: { vision: true } })).toMatchObject({ contextWindow: 128000, caps: { vision: true } });
  });

  it("the OpenAI API reports no window: nothing is invented", () => {
    const m = toOpenAIModelInfo("openai", { id: "some-model", object: "model", created: 1, owned_by: "openai" });
    expect(m.contextWindow).toBeUndefined();
    expect(m.caps.pdfInput).toBe(false);
  });
});

describe("limits derived from the window", () => {
  it("attachments: about 50% of the free window together, 25% of the window per file", () => {
    const big = attachmentLimits({ window: 200_000, usedTokens: 20_000 });
    expect(big).toMatchObject({ totalTokens: 90_000, perFileTokens: 50_000, perFileChars: 200_000, maxAttachments: MAX_ATTACHMENTS_HARD });
    const small = attachmentLimits({ window: 8_192, usedTokens: 3_000 });
    expect(small.totalTokens).toBe(2_596);
    expect(small.perFileTokens).toBe(2_048);
    expect(small.maxAttachments).toBe(2);
    // A full window still lets the start of one file through.
    expect(attachmentLimits({ window: 4_096, usedTokens: 9_000 })).toMatchObject({ perFileTokens: MIN_FILE_TOKENS, maxAttachments: 1 });
    expect(attachmentLimits({ window: 100_000, usedTokens: 0, share: 0.2, fileShare: 0.1 })).toMatchObject({ totalTokens: 20_000, perFileTokens: 10_000 });
  });

  it("keepTurns: as many recent turns as fit in 30% of the window, at least 2", () => {
    expect(adaptiveKeepTurns([1000, 1000, 1000, 1000, 1000, 1000], 10_000)).toBe(3);
    expect(adaptiveKeepTurns(Array(40).fill(500), 200_000)).toBe(39);
    expect(adaptiveKeepTurns([5000, 5000, 5000], 8_000)).toBe(2);
    expect(adaptiveKeepTurns([100, 100, 100], 8_000, { min: 1 })).toBe(2);
  });

  it("warns about tool definitions only for windows under 16K", () => {
    expect(toolsWindowWarning(8_192, 3_000, 40)).toMatch(/small window.*40 tool definitions.*37%/);
    expect(toolsWindowWarning(32_000, 3_000, 40)).toBeUndefined();
    expect(toolsWindowWarning(8_192, 0, 0)).toBeUndefined();
  });
});

const pdfPart = (data: string): Extract<ContentPart, { type: "document" }> => ({ type: "document", mediaType: "application/pdf", data, name: "Spec.pdf", pages: 2, blob: "a".repeat(64), fallbackText: '<attachment name="Spec.pdf" type="pdf text">\nFire walls EI 60\n</attachment>' });
const userWith = (...parts: ContentPart[]): ChatMessage[] => [{ role: "user", parts: [...parts, { type: "text", text: "What rating?" }] }];

describe("native PDF blocks per provider, with the text layer as fallback", () => {
  it("Anthropic: a base64 document block; without bytes, the text", () => {
    const blocks = toAnthropicMessages(userWith(pdfPart("JVBERi0="))).messages[0]!.content as unknown[];
    expect(blocks[0]).toEqual({ type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" }, title: "Spec.pdf" });
    const text = toAnthropicMessages(userWith(pdfPart(""))).messages[0]!.content as { type: string; text: string }[];
    expect(text[0]).toMatchObject({ type: "text" });
    expect(text[0]!.text).toContain("Fire walls EI 60");
  });

  it("Gemini: inlineData application/pdf; without bytes, the text", () => {
    expect(toGeminiContents(userWith(pdfPart("JVBERi0="))).contents[0]!.parts[0]).toEqual({ inlineData: { mimeType: "application/pdf", data: "JVBERi0=" } });
    expect(toGeminiContents(userWith(pdfPart(""))).contents[0]!.parts[0]!.text).toContain("Fire walls EI 60");
  });

  it("OpenAI: a file content part; other OpenAI-compatible servers get the text", () => {
    const withFile = toOpenAIMessages(userWith(pdfPart("JVBERi0=")), { files: true })[0]!.content as { type: string; file?: unknown }[];
    expect(withFile[0]).toEqual({ type: "file", file: { filename: "Spec.pdf", file_data: "data:application/pdf;base64,JVBERi0=" } });
    const plain = toOpenAIMessages(userWith(pdfPart("JVBERi0=")))[0]!;
    expect(typeof plain.content).toBe("string");
    expect(plain.content).toContain("Fire walls EI 60");
  });

  it("materialize fills the bytes for a PDF model within its page limit, else the text; drops old images", () => {
    const blob = Buffer.from("%PDF-1.4 fake");
    const read = (id: string) => (id === "a".repeat(64) ? blob : undefined);
    const msgs = userWith(pdfPart(""));
    const native = materialize(msgs, { nativePdf: true, maxPdfPages: 10, maxPdfBytes: 1_000_000 }, read)[0]!.parts[0] as { type: string; data?: string };
    expect(native).toMatchObject({ type: "document", data: blob.toString("base64") });
    expect(materialize(msgs, { nativePdf: false }, read)[0]!.parts[0]).toMatchObject({ type: "text" });
    expect(materialize(msgs, { nativePdf: true, maxPdfPages: 1 }, read)[0]!.parts[0]).toMatchObject({ type: "text" });
    expect(materialize(userWith({ ...pdfPart(""), blob: "b".repeat(64) }), { nativePdf: true }, read)[0]!.parts[0]).toMatchObject({ type: "text" });
    const img = (n: number): ContentPart => ({ type: "image", mediaType: "image/png", data: String(n) });
    const three: ChatMessage[] = [{ role: "user", parts: [img(1)] }, { role: "user", parts: [img(2), img(3)] }];
    const kept = materialize(three, { nativePdf: false, maxImages: 2 }, read);
    expect(kept[0]!.parts[0]).toEqual({ type: "text", text: imageLeftOut(2) });
    expect(kept[1]!.parts).toEqual([img(2), img(3)]);
    expect(documentsAsText(msgs)[0]!.parts[0]).toMatchObject({ type: "text" });
  });

  it("a stored attachment with a native PDF becomes a document part whose fallback is its text block", () => {
    const att: MessageAttachment = { kind: "file", format: "pdf", name: "Spec.pdf", path: "Spec.pdf", text: "Fire walls EI 60", chars: 16, truncated: false, tokens: 7736, native: { mediaType: "application/pdf", blob: "c".repeat(64), bytes: 900, pages: 2, tokens: 7736 } };
    const m = eventToMessage({ seq: 1, type: "message.created", payload: { messageId: "m", role: "user", text: "Q", attachments: [att] } } as never)!;
    expect(m.parts[0]).toMatchObject({ type: "document", data: "", blob: "c".repeat(64), pages: 2, tokens: 7736, fallbackText: attachmentModelText(att) });
  });
});

describe("composer limits from the model", () => {
  function setup(files: Record<string, string | Buffer>) {
    const root = mkdtempSync(join(tmpdir(), "t3-lim-"));
    for (const [p, body] of Object.entries(files)) {
      mkdirSync(join(root, p, ".."), { recursive: true });
      writeFileSync(join(root, p), body);
    }
    const db = openDatabase(":memory:");
    const store = new Store(db);
    const drawings = new DrawingIndex();
    const blobs = new BlobStore();
    const composer = new Composer(store, drawings, new KnowledgeService(db, store, drawings), Date.now, undefined, blobs);
    return { composer, blobs, project: store.createProject("P", "", root) };
  }
  const small = { perFileTokens: 1000, totalTokens: 1500, maxAttachments: 2, window: 8192 };

  it("cuts a file at the model's per-file limit and records both sizes for the note", async () => {
    const { composer, project } = setup({ "a.md": "a".repeat(10_000), "b.md": "b".repeat(10_000), "c.md": "c" });
    const a = await composer.resolve(project.id, { kind: "file", path: "a.md" }, undefined, small);
    expect(a).toMatchObject({ truncated: true, chars: 10_000, fullTokens: 2500, limitTokens: 1000 });
    expect(a.text).toHaveLength(4000);
    expect(attachmentModelText(a)).toContain("(Cut at 4,000 of 10,000 characters.");
    // Together: the second file gets what is left of the total.
    const both = await composer.resolveAll(project.id, [{ kind: "file", path: "a.md" }, { kind: "file", path: "b.md" }], undefined, small);
    expect(both[1]!.limitTokens).toBeLessThan(1000);
    await expect(composer.resolveAll(project.id, [{ kind: "file", path: "a.md" }, { kind: "file", path: "b.md" }, { kind: "file", path: "c.md" }], undefined, small)).rejects.toThrow(/at most 2 attachments/);
    // A large window lets the whole file through.
    expect((await composer.resolve(project.id, { kind: "file", path: "a.md" }, undefined, { ...small, perFileTokens: 50_000, totalTokens: 90_000, window: 200_000 })).truncated).toBe(false);
  });

  it("keeps a project PDF natively for a model that reads PDFs, and only the text layer otherwise", async () => {
    const pdf = makePdf([{ width: 595, height: 842, texts: [{ x: 60, y: 780, size: 12, text: "Fire walls EI 60." }] }]);
    const { composer, project, blobs } = setup({ "Spec.pdf": pdf });
    const lim = { perFileTokens: 50_000, totalTokens: 90_000, maxAttachments: 16, window: 200_000, nativePdf: { kind: "anthropic" as const, maxPages: 100, maxBytes: 20_000_000 } };
    const a = await composer.resolve(project.id, { kind: "file", path: "Spec.pdf" }, undefined, lim);
    expect(a.native).toMatchObject({ mediaType: "application/pdf", pages: 1, bytes: pdf.length });
    expect(blobs.get(a.native!.blob)!.equals(Buffer.from(pdf))).toBe(true);
    expect(a.text).toContain("Fire walls EI 60.");
    const plain = await composer.resolve(project.id, { kind: "file", path: "Spec.pdf" }, undefined, { ...lim, nativePdf: undefined });
    expect(plain.native).toBeUndefined();
    // Too many pages for the provider: the text layer.
    expect((await composer.resolve(project.id, { kind: "file", path: "Spec.pdf" }, undefined, { ...lim, nativePdf: { ...lim.nativePdf, maxPages: 0 } })).native).toBeUndefined();
    // A PDF from disk keeps its bytes by hash, so the send can go natively too.
    const up = await composer.pdfUpload("Up.pdf", Buffer.from(pdf).toString("base64"), lim);
    expect(up.ref).toMatchObject({ kind: "text", origin: "pdf", blob: a.native!.blob });
    expect(up.attachment.native?.blob).toBe(a.native!.blob);
  });

  it("cuts an Excel workbook after whole rows with a note, and a Word file at the per-file limit", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => [`D-${String(i + 1).padStart(3, "0")}`, "Single swing", 900 + i]);
    const xlsx = makeXlsx([{ name: "Doors", rows: [["Mark", "Type", "Width"], ...rows] }, { name: "Notes", rows: [["Note"], ["Check fire rating"]] }]);
    const docx = makeDocx([{ style: "Heading1", text: "Fire strategy" }, ...Array.from({ length: 200 }, (_, i) => ({ text: `Clause ${i + 1}: doors in fire walls shall be self-closing.` }))]);
    const { composer, project } = setup({ "Schedules/Doors.xlsx": xlsx, "Specs/Fire.docx": docx });
    const a = await composer.resolve(project.id, { kind: "file", path: "Schedules/Doors.xlsx" }, undefined, small);
    expect(a).toMatchObject({ kind: "file", format: "xlsx", truncated: true, limitTokens: 1000 });
    expect(a.text.length).toBeLessThanOrEqual(4000);
    // Cut at a row end: the last line is a whole table row.
    expect(a.text.split("\n").pop()).toMatch(/^\| D-\d{3} \| Single swing \| \d+ \|$/);
    const kept = a.text.split("\n").filter((l) => /^\| D-/.test(l)).length;
    expect(a.note).toBe(`Cut to fit the model: only the first ${kept} of 301 rows are given (each sheet heading says how many it has). If the workbook is in the project folder, read the rest with the Excel read tool.`);
    expect(attachmentModelText(a)).toContain('type="excel workbook"');
    // A large window gives the whole workbook, both sheets.
    const whole = await composer.resolve(project.id, { kind: "file", path: "Schedules/Doors.xlsx" }, undefined, { ...small, perFileTokens: 50_000, totalTokens: 90_000, window: 200_000 });
    expect(whole.truncated).toBe(false);
    expect(whole.text).toContain('## Sheet "Notes" (1 row)');
    expect(whole.text).toContain("| D-300 | Single swing | 1199 |");

    const d = await composer.resolve(project.id, { kind: "file", path: "Specs/Fire.docx" }, undefined, small);
    expect(d).toMatchObject({ format: "docx", truncated: true, limitTokens: 1000 });
    expect(d.text).toHaveLength(4000);
    expect(d.text.startsWith("# Fire strategy\n\nClause 1: doors")).toBe(true);
    expect(attachmentModelText(d)).toMatch(/type="word document"[\s\S]*\(Cut at 4,000 of [\d,]+ characters\./);
    // From disk: the reference keeps the whole text, so the cut is made again on send for the chosen model.
    const up = await composer.officeUpload("Doors.xlsx", xlsx.toString("base64"), small);
    expect(up.ref).toMatchObject({ kind: "text", origin: "xlsx", size: xlsx.length });
    expect(up.ref.kind === "text" && up.ref.text).toBe(whole.text);
    expect(up.attachment).toMatchObject({ kind: "text", format: "xlsx", origin: "xlsx", truncated: true, note: a.note });
  });
});

describe("PCA without the worker", () => {
  const fixture = JSON.parse(readFileSync(join(__dirname, "fixtures", "pca-numpy-384.json"), "utf8")) as { n: number; dims: number; data: number[]; coords: [number, number][]; axes: number[][]; explained: number[] };

  it("matches numpy's PCA (apps/knowledge-py vecmap.pca) up to sign", () => {
    const { n, dims } = fixture;
    const p = pca2(unitRows(Float32Array.from(fixture.data), n, dims), n, dims);
    for (let c = 0; c < 2; c++) {
      const sign = Math.sign(p.axes[c]!.reduce((s, v, j) => s + v * fixture.axes[c]![j]!, 0));
      for (let j = 0; j < dims; j++) expect(Math.abs(p.axes[c]![j]! * sign - fixture.axes[c]![j]!)).toBeLessThan(1e-4);
      for (let i = 0; i < n; i++) expect(Math.abs(p.coords[i]![c]! * sign - fixture.coords[i]![c]!)).toBeLessThan(1e-4);
      expect(p.explained[c]).toBeCloseTo(fixture.explained[c]!, 3);
    }
  });

  it("uses randomised iterations for a large 3072-dim set and still finds the planted axes", () => {
    const n = 1500;
    const dims = 3072;
    let seed = 3;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
    const e1 = new Float32Array(dims).map((_, j) => (j === 10 ? 1 : 0));
    const e2 = new Float32Array(dims).map((_, j) => (j === 2000 ? 1 : 0));
    const data = new Float32Array(n * dims);
    for (let i = 0; i < n; i++) {
      const a = rand() * 4;
      const b = rand() * 2;
      for (let j = 0; j < dims; j++) data[i * dims + j] = 0.01 * rand() + a * e1[j]! + b * e2[j]! + (j === 5 ? 6 : 0);
    }
    const t0 = Date.now();
    const p = pca2(unitRows(data, n, dims), n, dims);
    expect(Date.now() - t0).toBeLessThan(20_000);
    expect(Math.abs(p.axes[0]![10]!)).toBeGreaterThan(0.95);
    expect(Math.abs(p.axes[1]![2000]!)).toBeGreaterThan(0.95);
    expect(p.explained[0]!).toBeGreaterThan(p.explained[1]!);
  }, 60_000);

  it("gives the worker's map shape, with clusters and duplicate hints", () => {
    const { n, dims } = fixture;
    const data = Float32Array.from(fixture.data);
    data.set(data.subarray(0, dims), dims); // row 1 = row 0: a duplicate pair
    const m = coreVecmap(data, n, dims, "k".repeat(32));
    expect(m).toMatchObject({ key: "k".repeat(32), method: "pca", n, dims, engine: "core" });
    expect(m.coords).toHaveLength(n);
    expect(m.mean).toHaveLength(dims);
    expect(m.axes).toHaveLength(2);
    expect(new Set(m.clusters).size).toBeGreaterThan(1);
    expect(m.duplicates[0]!.slice(0, 2)).toEqual([0, 1]);
    expect(jacobiEigen([[2, 1], [1, 2]]).values.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([3, 1]);
  });
});
