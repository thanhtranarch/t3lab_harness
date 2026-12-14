import type { ChangeSet, ChangeSetTarget, HostChangeItem, HostPreview, RevitChangeItem } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { ChangeBars } from "./ChangeBars";
import { ChangeSetPanel } from "./ChangeSetPanel";
import { HostChangeSetPanel } from "./HostChangeSetPanel";
import { setLanguagePref } from "../i18n";

const row = (objectId: string, over: Partial<HostChangeItem> = {}): HostChangeItem => ({
  id: `chg_${objectId}`, kind: "host", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" },
  objectId, category: "Beam", elementName: `B-${objectId}`, parameter: "Phase", before: "1", after: "2", beforeRaw: "1", warnings: [], updatedAt: "", ...over,
});

const preview = (over: Partial<HostPreview> = {}): HostPreview => ({
  tool: "set_phase", args: { ids: ["101"] }, token: `pv1:${"0".repeat(64)}`, canApply: true, changesTotal: 2, warnings: [], errors: [], previewedAt: "",
  fidelity: "executed", via: "mcp", server: "t3lab-tekla", ...over,
});

const set = (target: Exclude<ChangeSetTarget, "files" | "revit">, p: HostPreview, items: HostChangeItem[] = [row("101"), row("102", { parameter: "exists", change: "deleted", before: "true", after: "false" })], over: Partial<ChangeSet> = {}): ChangeSet => ({
  id: "cs_1", conversationId: "c", target, state: "open", items, document: { title: "Tower", path: "C:\\Models\\Tower" }, preview: p, createdAt: "", updatedAt: "", ...over,
});

const wrap = (node: React.ReactNode) => renderToStaticMarkup(<CoreContext.Provider value={{} as CoreClient}>{node}</CoreContext.Provider>);
const render = (cs: ChangeSet) => wrap(<HostChangeSetPanel changeSet={cs} onClose={() => {}} />);
const applyButton = (html: string) => html.match(/<button[^>]*>Apply [^<]*<\/button>/)?.[0] ?? "";

describe("host change set review (AutoCAD, SketchUp, Archicad, Tekla)", () => {
  it.each([
    ["tekla", "Tekla Structures", "Object", "2 objects", "model"],
    ["sketchup", "SketchUp", "Entity", "2 entities", "model"],
    ["archicad", "Archicad", "Element", "2 elements", "project"],
    ["autocad", "AutoCAD", "Entity handle", "2 entities", "drawing"],
  ] as const)("%s: names the program, its word for the objects and its file", (target, app, column, count, doc) => {
    const html = render(set(target, preview()));
    expect(html).toContain(`${app} changes`);
    expect(html).toContain(`<th>${column}</th>`);
    expect(html).toContain(count);
    expect(html).toContain(`Nothing below is in the ${doc} yet. ${app} ran set_phase as a dry run and rolled it back.`);
    expect(html).toContain("Run and rolled back");
    expect(html).not.toContain("Computed, not run");
    expect(html).toContain("Deleted");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("Apply to a copy");
    expect(applyButton(html)).not.toContain("disabled");
    expect(applyButton(html)).toContain(`Apply 2 changes to ${count}`);
    expect(html).toContain("Preview again");
  });

  it("computed: says the change was worked out, not run, and that its warnings are not known", () => {
    const html = render(set("tekla", preview({ fidelity: "computed" })));
    expect(html).toContain("Computed, not run");
    expect(html).toContain("Tekla Structures worked out what set_phase would change from the current values, without running it.");
    expect(html).toContain("warnings that Tekla Structures gives only on a real run are not known yet");
    expect(html).not.toContain("Run and rolled back");
  });

  it("a fingerprint host (Archicad, Tekla) says only the touched objects are checked; SketchUp does not", () => {
    expect(render(set("archicad", preview()))).toContain("Before Apply, Archicad checks only the elements this change touches.");
    expect(render(set("tekla", preview()))).toContain("checks only the objects this change touches");
    expect(render(set("sketchup", preview()))).not.toContain("checks only the");
  });

  it("stale: Preview again comes first and Apply is off", () => {
    const html = render(set("sketchup", preview({ stale: true })));
    expect(html).toContain("changed since this preview");
    expect(applyButton(html)).toContain("disabled");
    expect(html.indexOf("Preview again")).toBeLessThan(html.indexOf(applyButton(html)));
  });

  it("can_apply false: Apply is off and the reasons name the object ids", () => {
    const html = render(set("archicad", preview({ canApply: false, token: null, errors: [{ elementId: null, objectId: "3F2A-GUID", field: "Reserved", message: "Not reserved by you." }] })));
    expect(applyButton(html)).toContain("disabled");
    expect(html).toContain("Archicad would roll this change back, so it cannot be applied:");
    expect(html).toContain("3F2A-GUID, Reserved");
    expect(html).toContain("Not reserved by you.");
  });

  it("lists host warnings with text ids", () => {
    const html = render(set("tekla", preview({ warnings: [{ message: "Numbering is out of date.", elementIds: [], objectIds: ["101", "102"] }] })));
    expect(html).toContain("Tekla Structures warnings");
    expect(html).toContain("Numbering is out of date.");
    expect(html).toContain("(101, 102)");
  });

  it("applied by the chat's mode after a clean dry run: says so; an Apply by the user does not", () => {
    const rows = [row("7", { status: "applied" })];
    expect(render(set("sketchup", preview(), rows, { state: "applied", autoApplied: true }))).toContain("The chat&#x27;s mode (Auto or Accept edits) applied it after a clean dry run");
    expect(render(set("sketchup", preview(), rows, { state: "applied" }))).not.toContain("applied it after a clean dry run");
  });

  it("applied and verified: says the undo name in the program and that the read-back matched", () => {
    const html = render(set("sketchup", preview({ verify: { checked: 2, matched: 2, mismatched: [], outcome: "verified" }, undoName: "T3Lab: Set tag" }), [row("7", { status: "applied" }), row("8", { status: "applied" })], { state: "applied", undoName: "T3Lab: Set tag" }));
    expect(html).toContain("Applied set_phase in SketchUp as one undo step.");
    expect(html).toContain("Undo it in SketchUp: <span class=\"t3-data\">T3Lab: Set tag</span>");
    expect(html).toContain("Read back after Apply: all 2 values match the preview.");
    expect(applyButton(html)).toBe("");
    expect(html).not.toContain("Preview again");
    expect(html).not.toContain("Discard");
  });

  it("applied with a partial read-back: the rows that did not land are Failed and listed", () => {
    const failed = row("102", { status: "failed", message: "Read back after Apply: expected \"2\", found \"1\"." });
    const html = render(set("tekla", preview({ verify: { checked: 2, matched: 1, mismatched: [{ id: "102", field: "Phase", expected: "2", actual: "1" }], outcome: "partial" } }), [row("101", { status: "applied" }), failed], { state: "applied", note: "Tekla Structures applied the change, but reading it back found 1 value that did not land." }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Read back after Apply: 1 of 2 values did not land. Those rows are marked Failed. Check the model in Tekla Structures.");
    expect(html).toContain("102, Phase");
    expect(html).toContain("expected 2, found 1");
    expect(html).toContain("t3-status--err");
    expect(html).toContain("Undo it in Tekla Structures (one undo step).");
    expect(html).toContain("reading it back found 1 value");
  });

  it("applied without a read-back: asks to check the model", () => {
    const html = render(set("archicad", preview(), [row("1", { status: "applied" })], { state: "applied" }));
    expect(html).toContain("Archicad did not read the change back after Apply. Check the project in Archicad.");
  });
});

describe("routing and change bars", () => {
  it("ChangeSetPanel shows host sets in the host panel and keeps Revit and the old AutoCAD sets", () => {
    expect(wrap(<ChangeSetPanel changeSet={set("tekla", preview())} onClose={() => {}} />)).toContain("Tekla Structures changes");
    const revitRow: RevitChangeItem = { id: "r", kind: "revit", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" }, elementId: 5, category: "Walls", elementName: "W", parameter: "Comments", before: null, after: "x", beforeRaw: null, warnings: [], updatedAt: "" };
    const revit: ChangeSet = { id: "cs_r", conversationId: "c", target: "revit", state: "open", items: [revitRow], document: { title: "A.rvt" }, preview: preview({ via: "wire" }), createdAt: "", updatedAt: "" };
    expect(wrap(<ChangeSetPanel changeSet={revit} onClose={() => {}} />)).toContain("Revit changes");
    const acad: ChangeSet = {
      id: "cs_a", conversationId: "c", target: "autocad", state: "open", createdAt: "", updatedAt: "", document: { title: "A.dwg" },
      items: [{ id: "a", kind: "autocad", mode: "staged", status: "pending", excluded: false, from: { kind: "model", id: "m" }, op: { kind: "renameLayer", name: "A", newName: "B" }, target: "A", objectType: "Layer", objectName: "A", field: "Name", before: "A", after: "B", warnings: [], updatedAt: "" }],
    };
    expect(wrap(<ChangeSetPanel changeSet={acad} onClose={() => {}} />)).toContain("A dry run checked each row and was aborted.");
  });

  it("a K02 AutoCAD preview (wire, entity handles) opens in the host panel with AutoCAD's words; an old AutoCAD set does not", () => {
    const k02: ChangeSet = {
      id: "cs_k02", conversationId: "c", target: "autocad", state: "open", createdAt: "", updatedAt: "", document: { title: "Plan.dwg", path: "D:\\Jobs\\Plan.dwg" },
      items: [row("2F1", { category: "LINE", elementName: "0", parameter: "Layer", before: "0", after: "A-WALL", beforeRaw: "0" }), row("2F4", { category: "TEXT", elementName: "A-ANNO", parameter: "Text", before: "P.KHÁCH", after: "LOBBY", beforeRaw: "P.KHÁCH" })],
      preview: preview({ tool: "update_entities", args: { handles: ["2F1", "2F4"] }, via: "wire", server: undefined, undoName: "T3Lab: Modify entities" }),
    };
    const html = wrap(<ChangeSetPanel changeSet={k02} onClose={() => {}} />);
    expect(html).toContain("AutoCAD changes");
    expect(html).toContain("<th>Entity handle</th>");
    expect(html).toContain("2F1");
    expect(html).toContain("A-WALL");
    expect(html).toContain("Nothing below is in the drawing yet. AutoCAD ran update_entities as a dry run and rolled it back.");
    expect(applyButton(html)).toContain("Apply 2 changes to 2 entities");
    expect(html).not.toContain("A dry run checked each row and was aborted.");
    expect(html).not.toContain("Through the");
    const bar = wrap(<ChangeBars sets={[k02]} reviewing={null} onReview={() => {}} />);
    expect(bar).toContain("to 2 entities in <span");
    expect(bar).toContain("Staged, not in AutoCAD yet");
    // A preview AutoCAD refused whole (can_apply false, no rows) still opens in the host panel.
    const refused = { ...k02, items: [], preview: preview({ tool: "set_layer", via: "wire", canApply: false, token: null, changesTotal: 0, errors: [{ elementId: null, field: null, message: "Layer LOCKED is locked." }] }) } as ChangeSet;
    const r = wrap(<ChangeSetPanel changeSet={refused} onClose={() => {}} />);
    expect(r).toContain("AutoCAD would roll this change back, so it cannot be applied:");
    expect(r).toContain("Layer LOCKED is locked.");
  });

  it("the change bar of a host set counts its objects and names the program", () => {
    const html = wrap(<ChangeBars sets={[set("sketchup", preview())]} reviewing={null} onReview={() => {}} />);
    expect(html).toContain("<b>2 changes</b> to 2 entities in <span");
    expect(html).toContain("Staged, not in SketchUp yet");
    expect(html).toContain('aria-label="SketchUp changes in Tower"');
  });
});

describe("host change set review in Vietnamese", () => {
  it("translates the panel and keeps the program names", async () => {
    await setLanguagePref("vi", { remember: false });
    try {
      const html = render(set("tekla", preview({ fidelity: "computed" })));
      for (const s of ["Thay đổi Tekla Structures", "Tính toán, chưa chạy", "Áp dụng 2 thay đổi cho 2 đối tượng", "Đã xóa"]) expect(html).toContain(s);
      expect(html).not.toContain("Computed, not run");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });
});
