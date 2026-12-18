import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { ChatRequest, ProviderAdapter, StreamEvent } from "@t3lab/protocol";
import { checkArtifactText, NO_CAPS } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { ProviderRegistry } from "../providers/registry.js";
import { answerScope, argsMatch, bimDrafts, buildRequest, compareBimRuns, compareLines, hasToken, loadBimSet, packLines, packScores, parseNumbers, resultsTable, runBimChecks, runBimItem, summarizeBim, validateBimSet, type BimItem, type BimItemResult, type BimRunFile } from "./bim.js";
import { bimToolSpecs } from "./bimTools.js";

const setDir = join(fileURLToPath(new URL("../../../../", import.meta.url)), "evals", "bim");
const set = loadBimSet(setDir);
const specs = bimToolSpecs();
/** The task groups of the first 100 items, and the groups per knowledge pack and for family requests (BK19, BH09). */
const TASK_GROUPS = ["spec-lookup", "naming", "schedules", "model-data", "clashes", "rfi", "tool-use", "vietnamese", "disciplines", "daily-work", "ocr", "tool-exact"];
const PACK_GROUPS = ["iso19650", "naming-containers", "health-rules", "ids", "vietnam-bim", "revit-family"];

/** A model that answers every item with its reference, in small chunks, with usage. */
class ReferenceModel implements ProviderAdapter {
  readonly kind = "mock" as const;
  requests: ChatRequest[] = [];
  constructor(private readonly items: BimItem[]) {}
  async listModels() {
    return [{ id: "reference", displayName: "Reference", caps: { ...NO_CAPS, tools: true }, source: "user" as const }];
  }
  async healthCheck() {
    return { ok: true };
  }
  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    this.requests.push(req);
    const user = req.messages.at(-1)!.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    const item = this.items.find((i) => user.endsWith(i.prompt) && (!i.context || user.startsWith(i.context)))!;
    yield { type: "start" };
    if (typeof item.reference === "string") {
      for (let i = 0; i < item.reference.length; i += 7) yield { type: "text_delta", text: item.reference.slice(i, i + 7) };
    } else {
      const { name, args } = item.reference.toolCall;
      yield { type: "tool_call_start", id: "c1", name };
      yield { type: "tool_call_end", id: "c1", args };
    }
    yield { type: "usage", inputTokens: 500, outputTokens: 40 };
    yield { type: "finish", reason: typeof item.reference === "string" ? "stop" : "tool_calls" };
  }
}

describe("the BIM eval set (evals/bim)", () => {
  it("has 12 task groups of about 10 items (120), 6 groups of 5 for the knowledge packs and family requests, and is valid: every reference passes, an empty reply fails", () => {
    expect(set.groups.map((g) => g.group)).toEqual([...TASK_GROUPS, ...PACK_GROUPS]);
    const task = set.groups.filter((g) => TASK_GROUPS.includes(g.group));
    expect(task.reduce((n, g) => n + g.items.length, 0)).toBe(120);
    for (const g of task) expect(g.items.length).toBeGreaterThanOrEqual(8);
    for (const g of set.groups.filter((x) => PACK_GROUPS.includes(x.group))) expect(g.items, g.group).toHaveLength(5);
    expect(set.groups.reduce((n, g) => n + g.items.length, 0)).toBe(150);
    expect(validateBimSet(set, new Set(specs.map((s) => s.name)))).toEqual([]);
  });

  it("marks the daily-work items as drafts for the owner, one team each, all four teams", () => {
    const daily = set.groups.find((g) => g.group === "daily-work")!;
    expect(daily.items).toHaveLength(10);
    expect(bimDrafts(set)).toEqual([...daily.items, ...set.groups.filter((g) => PACK_GROUPS.includes(g.group)).flatMap((g) => g.items)].map((i) => i.id));
    expect(set.groups.filter((g) => PACK_GROUPS.includes(g.group)).every((g) => g.draft === true)).toBe(true);
    expect(daily.items.every((i) => i.draft === true)).toBe(true);
    expect(new Set(daily.items.map((i) => i.team))).toEqual(new Set(["ARC", "CnS", "MEP", "Prefab"]));
  });

  it("sends the OCR group's scans as images; a missing or unknown image is a problem (LM22)", () => {
    const ocr = set.groups.find((g) => g.group === "ocr")!;
    expect(ocr.slot).toBe("vision");
    expect(ocr.items.filter((i) => i.lang === "vi").length).toBeGreaterThanOrEqual(6);
    const req = buildRequest(set, ocr.items[0]!, "m", specs);
    const parts = req.messages[1]!.parts;
    expect(parts[0]).toMatchObject({ type: "image", mediaType: "image/png" });
    expect(Buffer.from((parts[0] as { data: string }).data, "base64").subarray(1, 4).toString()).toBe("PNG");
    expect(parts[1]).toEqual({ type: "text", text: ocr.items[0]!.prompt });
    const broken = { ...set, groups: [{ ...ocr, items: [{ ...ocr.items[0]!, image: "ocr/none.png" }, { ...ocr.items[1]!, id: "x2", image: "ocr/a.gif" }] }] };
    expect(validateBimSet(broken)).toEqual(["ocr/ocr-01: image ocr/none.png not found", "ocr/x2: the image must be PNG or JPEG"]);
  });

  it("offers the real tool schemas of the Harness", () => {
    const item = set.groups.find((g) => g.group === "tool-use")!.items.find((i) => i.id === "tool-03")!;
    const req = buildRequest(set, item, "m", specs);
    expect(req.tools?.map((t) => t.name)).toEqual(["revit__query_elements", "revit__list_datums", "revit__get_schedule_data"]);
    expect(JSON.stringify(req.tools?.[0]?.inputSchema)).toContain("fields");
    expect(req.messages[0]).toEqual({ role: "system", parts: [{ type: "text", text: set.system }] });
  });

  it("runs every item through the queue and scores a perfect model at 100 %", async () => {
    const items = set.groups.flatMap((g) => g.items);
    const model = new ReferenceModel(items);
    const providers = new ProviderRegistry();
    providers.add({ id: "ref", kind: "mock", label: "Reference", credential: "none", where: "this-pc" }, model);
    const results = [];
    for (const g of set.groups) for (const it of g.items) results.push(await runBimItem(providers, "ref", "reference", set, g, it, specs));
    expect(results.filter((r) => r.score !== 1).map((r) => `${r.id}: ${r.checks.filter((c) => !c.ok).map((c) => c.label).join("; ")} ${r.error ?? ""}`)).toEqual([]);
    expect(results.every((r) => r.ttftMs !== undefined && r.outputTokens === 40)).toBe(true);
    const summary = summarizeBim(set, results);
    expect(summary).toMatchObject({ items: items.length, passed: items.length, score: 1, errors: 0 });
    expect(summary.groups).toHaveLength(18);
    // One score per knowledge pack (BK19): naming-containers counts for the ISO 19650 pack.
    expect(summary.packs).toEqual([
      { pack: "iso19650", groups: ["iso19650", "naming-containers"], items: 10, passed: 10, score: 1 },
      { pack: "core-bim", groups: ["health-rules"], items: 5, passed: 5, score: 1 },
      { pack: "vietnam", groups: ["vietnam-bim"], items: 5, passed: 5, score: 1 },
    ]);
    // A score per slot: naming for the helper, the scans for vision, the rest for the main model.
    expect(summary.slots).toEqual([
      { slot: "main", items: 128, passed: 128, score: 1 },
      { slot: "helper", items: 10, passed: 10, score: 1 },
      { slot: "vision", items: 12, passed: 12, score: 1 },
    ]);
    // Tool items send tools; the others send none.
    expect(model.requests.filter((r) => r.tools?.length)).toHaveLength(items.filter((i) => i.tools?.length).length);

    const run: BimRunFile = {
      set: { name: set.name, version: set.version },
      account: { id: "ref", kind: "mock", label: "Reference", where: "this-pc" },
      model: "reference",
      note: "test | pipe",
      machine: { os: "linux", cpu: "Test CPU", cores: 8, ramGb: 16 },
      startedAt: "2026-11-28T00:00:00Z",
      finishedAt: "2026-11-28T00:01:00Z",
      partial: false,
      summary,
      results,
    };
    const table = resultsTable(set, [run]);
    expect(table.split("\n")).toHaveLength(3);
    expect(table).toContain("| `reference` | Reference | this-pc | test / pipe; Test CPU (8 threads), 16 GB RAM | 2026-11-28 | 100 % (150/150) | main 100 %, helper 100 %, vision 100 % |");
  });

  it("scores per pack and warns beside a pack whose sources are stale or not confirmed", () => {
    const r = (id: string, group: string, score: number) => ({ id, group, lang: "en" as const, score, checks: [], durationMs: 1, answer: "" });
    const packs = packScores(set, [r("iso-01", "iso19650", 1), r("iso-02", "iso19650", 0), r("nc-01", "naming-containers", 0.5), r("hr-01", "health-rules", 1), r("spec-01", "spec-lookup", 1)]);
    expect(packs).toEqual([
      { pack: "iso19650", groups: ["iso19650", "naming-containers"], items: 3, passed: 1, score: 0.5 },
      { pack: "core-bim", groups: ["health-rules"], items: 1, passed: 1, score: 1 },
    ]);
    const lines = packLines(packs, (id) => (id === "iso19650" ? { version: "0.1.0", review: "draft", stale: true, dueOn: "2027-12-17", unconfirmed: ["UK annex"] } : undefined));
    expect(lines[0]).toMatch(/^ {2}iso19650 +50 % {2}1\/3 {2}\(iso19650, naming-containers\) {2}0\.1\.0, draft$/);
    expect(lines[1]).toContain("WARNING: the pack's sources are due a new check (since 2027-12-17)");
    expect(lines[2]).toContain("not confirmed: UK annex");
    expect(lines[3]).toMatch(/core-bim .* not installed$/);
  });

  it("the family requests (BH09) offer the artifact tools, and every reference opens a valid family form", () => {
    const fam = set.groups.find((g) => g.group === "revit-family")!;
    for (const it of fam.items) {
      expect(it.tools).toContain("artifacts__create");
      expect(it.checks).toEqual([expect.objectContaining({ kind: "tool_call", name: "artifacts__create", args: { type: "family" } })]);
      const ref = it.reference as { toolCall: { args: { type: string; text: string } } };
      expect(checkArtifactText("family", ref.toolCall.args.text), it.id).toBeNull();
    }
    expect(fam.items.filter((i) => i.lang === "vi")).toHaveLength(1);
    const req = buildRequest(set, fam.items[0]!, "m", specs);
    expect(JSON.stringify(req.tools?.find((t) => t.name === "artifacts__create")?.inputSchema)).toContain("family");
  });

  it("reports an error as score 0 and keeps going", async () => {
    const providers = new ProviderRegistry();
    const broken: ProviderAdapter = {
      kind: "mock",
      listModels: async () => [],
      healthCheck: async () => ({ ok: false }),
      // eslint-disable-next-line require-yield
      async *chat() {
        throw new Error("connection refused");
      },
    };
    providers.add({ id: "b", kind: "mock", label: "Broken", credential: "none" }, broken);
    const g = set.groups[0]!;
    const r = await runBimItem(providers, "b", "m", set, g, g.items[0]!, specs);
    expect(r).toMatchObject({ score: 0, error: "connection refused" });
  });
});

describe("scoring rules", () => {
  it("reads the part after the last ANSWER:", () => {
    expect(answerScope("Passage [2] says so.\n**ANSWER:** REI120 [2]")).toBe("REI120 [2]");
    expect(answerScope("no answer line")).toBe("no answer line");
    expect(answerScope("ANSWER: a\nmore\nANSWER: `b`")).toBe("b");
  });

  it("parses numbers with a decimal comma or point and thousands separators", () => {
    expect(parseNumbers("70,5 m²")).toEqual([70.5]);
    expect(parseNumbers("1,234.5 and 1.234.567 and -89")).toEqual([1234.5, 1234567, -89]);
    expect(parseNumbers("1,234")).toEqual([1234]);
    expect(parseNumbers("12.5")).toEqual([12.5]);
  });

  it("numbers: the first of the answer line, else the last of the reply", () => {
    const c = [{ kind: "number" as const, value: 6 }];
    expect(runBimChecks(c, { text: "Level 2 has these.\nANSWER: 6 doors", toolCalls: [] })[0]!.ok).toBe(true);
    expect(runBimChecks(c, { text: "On Level 2 there are 6.", toolCalls: [] })[0]!.ok).toBe(true);
    expect(runBimChecks(c, { text: "ANSWER: Level 2: 6", toolCalls: [] })[0]!.ok).toBe(false);
  });

  it("sets: whole tokens only, exactly the expected ones", () => {
    const c = [{ kind: "set" as const, among: ["C-001", "C-0011", "C-002", "D-104"], expected: ["C-001", "C-002"] }];
    expect(runBimChecks(c, { text: "ANSWER: C-002, C-001", toolCalls: [] })[0]!.ok).toBe(true);
    expect(runBimChecks(c, { text: "ANSWER: C-0011, C-002", toolCalls: [] })[0]!.ok).toBe(false);
    expect(runBimChecks(c, { text: "ANSWER: C-001, C-002, D-104", toolCalls: [] })[0]!.ok).toBe(false);
    expect(hasToken("GUIDs: 3m$DVXQp6j4yD6ecLYJUMK.", "3m$DVXQp6j4yD6ecLYJUMK")).toBe(true);
    expect(hasToken("310017x", "310017")).toBe(false);
  });

  it("exact: case matters, quotes and a final full stop do not", () => {
    const c = [{ kind: "exact" as const, text: "RVO-T3L-ZZ-02-DR-A-0102" }];
    expect(runBimChecks(c, { text: 'ANSWER: "RVO-T3L-ZZ-02-DR-A-0102".', toolCalls: [] })[0]!.ok).toBe(true);
    expect(runBimChecks(c, { text: "ANSWER: rvo-t3l-zz-02-dr-a-0102", toolCalls: [] })[0]!.ok).toBe(false);
  });

  it("tool arguments: subset, arrays as sets, text without case, ids sent as text", () => {
    expect(argsMatch({ category: "Doors", parameters: ["Mark", "Fire Rating"] }, { category: "doors", parameters: ["fire rating", "Mark"], limit: 100 })).toBe(true);
    expect(argsMatch({ parameters: ["Mark", "Fire Rating"] }, { parameters: ["Mark"] })).toBe(false);
    expect(argsMatch({ items: [{ id: 401122, number: "A-103" }] }, { items: [{ id: "401122", number: "A-103", name: "x" }] })).toBe(true);
    expect(argsMatch({ text: { $contains: "KD-07" } }, { text: "door KD-07" })).toBe(true);
    expect(argsMatch({}, undefined)).toBe(true);
    expect(argsMatch({ ids: [1, 2] }, { ids: [1, 2, 3] })).toBe(false);
  });
});

describe("baseline compare", () => {
  // Fixture runs: made-up scores for the compare logic, not measurements.
  const item = (id: string, group: string, score: number, error?: string): BimItemResult => ({ id, group, lang: "en", score, checks: [], durationMs: 1, answer: "", ...(error ? { error } : {}) });
  const fixture = (results: BimItemResult[], over: Partial<BimRunFile> = {}): BimRunFile => ({
    set: { name: set.name, version: set.version },
    account: { id: "fx", kind: "mock", label: "Fixture" },
    model: "fixture-model",
    machine: { os: "linux", cpu: "Test CPU", cores: 4, ramGb: 8 },
    startedAt: "2026-12-01T00:00:00Z",
    finishedAt: "2026-12-01T00:01:00Z",
    partial: false,
    summary: summarizeBim(set, results),
    results,
    ...over,
  });
  const base = [item("spec-01", "spec-lookup", 1), item("spec-02", "spec-lookup", 1), item("name-01", "naming", 1), item("name-02", "naming", 0.5)];

  it("equal runs: no change, nothing dropped", () => {
    const c = compareBimRuns(fixture(base), fixture(base));
    expect(c).toMatchObject({ ok: true, newFails: [], newPasses: [], dropped: [], onlyNow: 0, onlyBefore: 0 });
    if (!c.ok) throw new Error("not ok");
    expect(c.groups.map((g) => [g.group, g.now, g.before, g.change])).toEqual([
      ["spec-lookup", 100, 100, 0],
      ["naming", 75, 75, 0],
    ]);
    expect(compareLines(c).at(-1)).toBe("No item that passed before fails now.");
  });

  it("one drop: names the item that passed before, flags the group past --max-drop", () => {
    const now = [item("spec-01", "spec-lookup", 1), item("spec-02", "spec-lookup", 0, "Timed out"), item("name-01", "naming", 1), item("name-02", "naming", 1)];
    const c = compareBimRuns(fixture(now), fixture(base));
    if (!c.ok) throw new Error(c.reason);
    expect(c.newFails).toEqual(["spec-02"]);
    expect(c.newPasses).toEqual(["name-02"]);
    expect(c.groups.find((g) => g.group === "spec-lookup")).toMatchObject({ now: 50, before: 100, change: -50 });
    expect(c.groups.find((g) => g.group === "naming")).toMatchObject({ change: 25 });
    expect(c.dropped).toEqual(["spec-lookup"]);
    expect(compareBimRuns(fixture(now), fixture(base), { maxDrop: 50 })).toMatchObject({ dropped: [] });
    const lines = compareLines(c);
    expect(lines.some((l) => l.includes("Spec") && l.includes("-50 points") && l.includes("DROPPED"))).toBe(true);
    expect(lines).toContain("Passed before, fail now: spec-02");
  });

  it("a drop of exactly --max-drop points is allowed", () => {
    const before = Array.from({ length: 10 }, (_, i) => item(`x-${i}`, "naming", 1));
    const now = before.map((r, i) => (i === 0 ? { ...r, score: 0.5 } : r));
    const c = compareBimRuns(fixture(now), fixture(before));
    expect(c).toMatchObject({ ok: true, dropped: [], newFails: ["x-0"] });
  });

  it("compares only the items both runs have", () => {
    const c = compareBimRuns(fixture([item("spec-01", "spec-lookup", 1), item("tool-01", "tool-use", 1)], { partial: true }), fixture(base));
    if (!c.ok) throw new Error(c.reason);
    expect(c.groups).toEqual([{ group: "spec-lookup", title: set.groups[0]!.title, items: 1, now: 100, before: 100, change: 0 }]);
    expect([c.onlyNow, c.onlyBefore]).toEqual([1, 3]);
  });

  it("refuses another set version or another model", () => {
    const other = compareBimRuns(fixture(base), fixture(base, { set: { name: set.name, version: set.version - 1 } }));
    expect(other).toMatchObject({ ok: false });
    expect(!other.ok && other.reason).toContain("different set versions");
    const model = compareBimRuns(fixture(base), fixture(base, { model: "other-model" }));
    expect(!model.ok && model.reason).toContain("different models");
    expect(compareLines(model)[0]).toMatch(/^Not compared: different models/);
  });
});
