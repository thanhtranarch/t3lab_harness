import type { ChangeSet, RevitChangeItem, RevitPreview } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { RevitChangeSetPanel } from "./RevitChangeSetPanel";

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
    expect(html).toContain("The add-in ran set_parameter as a dry run and rolled it back");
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
