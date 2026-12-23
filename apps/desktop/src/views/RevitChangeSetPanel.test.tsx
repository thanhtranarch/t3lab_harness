import { buildReviewGuide, type ChangeSet, type ReviewStop, type RevitChangeItem, type RevitPreview } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { setLanguagePref } from "../i18n";
import { OverlapNote } from "./ChangeSetOverlap";
import { excludeStopRows, rememberGuide, ReviewGuideList, RevitChangeSetPanel, selectFailed, stopWords } from "./RevitChangeSetPanel";

const row = (elementId: number, over: Partial<RevitChangeItem> = {}): RevitChangeItem => ({
  id: `chg_${elementId}`, kind: "revit", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" },
  elementId, category: "Walls", elementName: `Wall ${elementId}`, parameter: "Comments", before: null, after: "Checked", beforeRaw: null, warnings: [], updatedAt: "", ...over,
});

const preview = (over: Partial<RevitPreview> = {}): RevitPreview => ({
  tool: "set_parameter", args: { element_ids: [1001] }, port: 48910, token: `pv1:${"0".repeat(64)}`, canApply: true, changesTotal: 2, warnings: [], errors: [], previewedAt: "", ...over,
});

const set = (p: RevitPreview, items: RevitChangeItem[] = [row(1001), row(1002, { parameter: "exists", change: "deleted", before: "true", after: "false" })]): ChangeSet => ({
  id: "cs_1", conversationId: "c", target: "revit", state: "open", items, document: { title: "A.rvt", session: "48910" }, preview: p, createdAt: "", updatedAt: "",
});

const render = (cs: ChangeSet) =>
  renderToStaticMarkup(
    <CoreContext.Provider value={{} as CoreClient}>
      <RevitChangeSetPanel changeSet={cs} onClose={() => {}} />
    </CoreContext.Provider>,
  );

const applyButton = (html: string) => html.match(/<button[^>]*>Apply [^<]*<\/button>/)?.[0] ?? "";

describe("Revit change set review of a preview (dry_run of the external add-in)", () => {
  it("shows the rows, deleted elements as such, no include boxes and no Apply to a copy", () => {
    const html = render(set(preview()));
    expect(html).toContain("the add-in ran set_parameter as a dry run and rolled it back");
    expect(html).toContain("A preview is applied whole");
    expect(html).toContain("Deleted");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("Apply to a copy");
    expect(applyButton(html)).not.toContain("disabled");
    expect(html).toContain("Preview again");
  });

  it("can_apply false: Apply is off and the reasons are listed", () => {
    const html = render(set(preview({ canApply: false, token: null, errors: [{ elementId: null, field: "Locked", message: "The parameter Locked is read-only." }] })));
    expect(applyButton(html)).toContain("disabled");
    expect(html).toContain("Revit would roll this change back, so it cannot be applied:");
    expect(html).toContain("Whole call · Locked");
    expect(html).toContain("The parameter Locked is read-only.");
  });

  it("stale: says why, offers Preview again first and turns Apply off; warnings are listed", () => {
    const html = render(set(preview({ stale: true, warnings: [{ message: "Elements have duplicate Mark values.", elementIds: [1001, 1002] }] })));
    expect(html).toContain("changed since this preview");
    expect(applyButton(html)).toContain("disabled");
    expect(html.indexOf("Preview again")).toBeLessThan(html.indexOf(applyButton(html)));
    expect(html).toContain("Elements have duplicate Mark values.");
  });

  it("stale with Revit's reason: says it in words; a code it does not know is shown as it is", () => {
    const html = render(set(preview({ stale: true, staleReason: "model_changed" })));
    expect(html).toContain("Revit said: the model changed since the preview (an edit, Undo, Redo, reload or sync).");
    expect(applyButton(html)).toContain("disabled");
    expect(render(set(preview({ stale: true, staleReason: "other_document" })))).toContain("the preview was made in another model; open that model first");
    expect(render(set(preview({ stale: true, staleReason: "lock_lost" })))).toContain("Revit said: the preview can no longer be used (lock_lost).");
    // No reason from the add-in: only the general text.
    expect(render(set(preview({ stale: true })))).not.toContain("Revit said:");
  });

  it("says how many changes are shown when the add-in sent fewer than it counted", () => {
    expect(render(set(preview({ changesTotal: 6000 })))).toContain("2 of 6000 changes shown.");
  });
});

describe("review guide (T28)", () => {
  const staged = (items: RevitChangeItem[]): ChangeSet => ({ id: "cs_2", conversationId: "c", target: "revit", state: "open", items, document: { title: "A.rvt" }, createdAt: "", updatedAt: "" });
  const renames = Array.from({ length: 30 }, (_, k) => row(2000 + k, { id: `rn_${k}`, category: "Sheets", elementName: `Sheet ${k}`, parameter: "Sheet Name", before: "Plan", after: "Floor Plan" }));
  const removed = row(9, { id: "del_9", parameter: "exists", change: "deleted", before: "true", after: "false" });
  const duct = row(77, { id: "duct_77", category: "Ducts", elementName: "Duct 77", parameter: "Comments", before: null, after: "Moved" });
  const cs = staged([...renames, removed, duct]);
  const list = (stops: ReviewStop[], over: { focus?: string | null; canExclude?: boolean } = {}) =>
    renderToStaticMarkup(<ReviewGuideList stops={stops} rows={cs.items as RevitChangeItem[]} focus={over.focus ?? null} canExclude={over.canExclude ?? true} busy={false} onFocus={() => {}} onExclude={() => {}} />);

  afterEach(() => setLanguagePref("en", { remember: false }));

  it("the panel has a Guide switch above the table, off at first", () => {
    const html = render(cs);
    expect(html).toMatch(/<button[^>]*role="switch"[^>]*aria-checked="false"[^>]*aria-label="Guide"/);
    expect(html.indexOf('role="switch"')).toBeLessThan(html.indexOf("<table"));
    expect(html).not.toContain("Look closely");
  });

  it("lists the stops, look closely first, each with its mark, why, examples and Exclude this stop", () => {
    const stops = buildReviewGuide(cs);
    const html = list(stops);
    expect(stops.map((s) => s.rule)).toEqual(["deleted", "group", "group"]);
    const look = html.indexOf("Look closely");
    expect(look).toBeGreaterThan(-1);
    expect(look).toBeLessThan(html.indexOf("Routine"));
    expect(html).toContain("1 deleted element");
    expect(html).toContain("Walls. Deleting also removes what is hosted on or tagged to them.");
    expect(html).toContain("Sheets · Sheet Name");
    expect(html).toContain("The same change on 30 elements: Plan → Floor Plan. A few examples are enough.");
    expect(html).toContain("Ducts · Comments");
    expect(html).toContain("1 change · 1 element. All — → Moved.");
    expect(html).toContain("2000 Sheet 0: Sheet Name Plan → Floor Plan");
    expect(html.match(/Exclude this stop/g)).toHaveLength(3);
  });

  it("no Exclude for a preview; the picked stop is marked; an empty set says so", () => {
    const stops = buildReviewGuide(cs);
    const html = list(stops, { canExclude: false, focus: JSON.stringify(["deleted", null, null]) });
    expect(html).not.toContain("Exclude this stop");
    expect(html).toMatch(/<li class="rv-stop" aria-current="true"><button[^>]*aria-pressed="true"[^>]*title="Show all"/);
    expect(list([])).toContain("Nothing to review.");
  });

  it("a stop whose rows are all left out offers Include this stop", () => {
    const out = staged(renames.map((r) => ({ ...r, excluded: true })));
    const html = renderToStaticMarkup(<ReviewGuideList stops={buildReviewGuide(out)} rows={out.items as RevitChangeItem[]} focus={null} canExclude busy={false} onFocus={() => {}} onExclude={() => {}} />);
    expect(html).toContain("Include this stop");
    expect(html).not.toContain("Exclude this stop");
  });

  it("with the chat's discipline categories, another discipline's elements get their own stop; without, none", () => {
    const own = buildReviewGuide(cs, { ownCategories: ["Sheets", "Walls"] });
    const other = own.find((s) => s.rule === "other_discipline")!;
    expect(other.itemIds).toEqual(["duct_77"]);
    expect(stopWords(other, cs.items as RevitChangeItem[])).toEqual({ title: "1 element of another discipline", why: "Ducts: not in this chat's discipline. Check with the discipline that owns them." });
    expect(buildReviewGuide(cs).some((s) => s.rule === "other_discipline")).toBe(false);
  });

  it("words each stop in Vietnamese from its fields", async () => {
    await setLanguagePref("vi", { remember: false });
    const stops = buildReviewGuide(cs, { ownCategories: ["Sheets", "Walls"] });
    const rows = cs.items as RevitChangeItem[];
    expect(stops.map((s) => stopWords(s, rows).title)).toEqual(["1 đối tượng bị xóa", "1 đối tượng của bộ môn khác", "Sheets · Sheet Name"]);
    expect(stopWords(stops[2]!, rows).why).toBe("Cùng một thay đổi trên 30 đối tượng: Plan → Floor Plan. Xem vài ví dụ là đủ.");
    const html = list(stops);
    for (const s of ["Xem kỹ", "Lặp lại", "Bỏ qua điểm dừng này"]) expect(html).toContain(s);
    expect(html).not.toContain("Look closely");
  });
});

describe("faster review", () => {
  const cs: ChangeSet = {
    id: "cs_3", conversationId: "c3", target: "revit", state: "open", document: { title: "A.rvt" }, createdAt: "", updatedAt: "",
    items: [row(1), row(1, { id: "chg_1b", parameter: "Mark" }), row(2), row(3, { excluded: true })],
  };
  const fake = (result: unknown) => {
    const calls: [string, unknown][] = [];
    const core = { call: async (method: string, params: unknown) => (calls.push([method, params]), result) } as unknown as CoreClient;
    return { core, calls };
  };
  afterEach(() => vi.unstubAllGlobals());

  it("selects elements a check failed on through changeset.select when the set has their rows", async () => {
    const { core, calls } = fake({ selected: 2, missing: [] });
    expect(await selectFailed(core, cs, [1, 2, 1])).toBe("Selected 2 elements in Revit.");
    expect(calls).toEqual([["changeset.select", { changeSetId: "cs_3", itemIds: ["chg_1", "chg_2"] }]]);
  });

  it("an element outside the set goes through tools.call (permission rules), and a refusal is shown", async () => {
    const ok = fake({ text: "done", isError: false });
    await selectFailed(ok.core, cs, [1, 99]);
    expect(ok.calls).toEqual([["tools.call", { toolId: "revit__set_selection", args: { element_ids: [1, 99], zoom: true }, conversationId: "c3", client: "chat" }]]);
    await expect(selectFailed(fake({ text: "Not allowed: read only.", isError: true }).core, cs, [99])).rejects.toThrow("Not allowed: read only.");
  });

  it("failed elements of the checks are buttons in the panel", () => {
    const html = render({ ...cs, state: "applied", checks: [{ checkId: "k", name: "Marks", kind: "revit_parameters", status: "failed", message: "2 empty", failed: 2, checked: 2, ranAt: "", failures: [{ elementId: 1, message: "empty" }, { elementId: 2, message: "empty" }] }] });
    expect(html).toMatch(/<button[^>]*title="Select in Revit"[^>]*>2<\/button>/);
    expect(html).toContain("Select 2");
  });

  it("leaves a stop out with one call, for the pending rows that change", async () => {
    const stop = { itemIds: ["chg_1", "chg_2", "chg_3"] } as ReviewStop;
    const { core, calls } = fake({});
    await excludeStopRows(core, cs, stop, true);
    await excludeStopRows(core, cs, { itemIds: ["chg_3"] } as ReviewStop, true);
    expect(calls).toEqual([["changeset.exclude", { changeSetId: "cs_3", itemIds: ["chg_1", "chg_2"], excluded: true }]]);
  });

  it("leaves a stop out row by row with an older Core, and shows its reason when that fails too", async () => {
    const cs = set(preview(), [row(1), row(2)]);
    const stop = { itemIds: ["chg_1", "chg_2"] } as ReviewStop;
    const one: unknown[] = [];
    const older = { call: vi.fn(async (_m: string, p: { itemId?: string }) => {
      if (!p.itemId) throw new Error("itemId: Required");
      one.push(p.itemId);
    }) } as never;
    await excludeStopRows(older, cs, stop, true);
    expect(one).toEqual(["chg_1", "chg_2"]);
    const refuses = { call: vi.fn(async () => { throw new Error("already applied"); }) } as never;
    await expect(excludeStopRows(refuses, cs, stop, true)).rejects.toThrow("already applied");
  });

  it("remembers the Guide switch on this PC; storage that fails leaves it off", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) });
    const on = () => /role="switch"[^>]*aria-checked="true"/.test(render(cs));
    expect(on()).toBe(false);
    rememberGuide(true);
    expect(on()).toBe(true);
    expect(render(cs)).toContain("<table");
    rememberGuide(false);
    expect(on()).toBe(false);
    const fail = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: fail, setItem: fail });
    expect(() => rememberGuide(true)).not.toThrow();
    expect(on()).toBe(false);
  });
});

describe("overlap with other open change sets (T26)", () => {
  const overlaps = [
    { key: "element:revit:path:a#1001", kind: "element" as const, setIds: ["cs_1", "cs_2"], conversations: [{ id: "c2", title: "Structure" }] },
    { key: "element:revit:path:a#1002", kind: "element" as const, setIds: ["cs_1", "cs_2", "cs_3"], conversations: [{ id: "c2", title: "Structure" }, { id: "c3", title: "MEP" }] },
  ];
  const note = (asking: boolean, list = overlaps) => renderToStaticMarkup(<OverlapNote overlaps={list} asking={asking} busy={false} onApplyAnyway={() => {}} onCancel={() => {}} />);

  it("names each other chat once and counts the shared elements", () => {
    const html = note(false);
    expect(html).toContain("Also changed in: Structure, MEP.");
    expect(html).toContain("2 elements");
    expect(html).not.toContain("Apply anyway");
  });

  it("asks before Apply: Apply anyway and Cancel", () => {
    const html = note(true);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Apply anyway");
    expect(html).toContain("Cancel");
  });

  it("shows nothing without an overlap, and the panel renders without one", () => {
    expect(note(true, [])).toBe("");
    expect(render(set(preview()))).not.toContain("Also changed in");
  });
});
