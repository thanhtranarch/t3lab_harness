import { changeSetKey, type ChangeSet, type HostPreview, type RevitPreview } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import type { WireCallResult } from "../src/hosts/client.js";
import { parseApply, parsePreview, parseVerify, previewRows } from "../src/hosts/preview.js";

const TOKEN = `pv1:${"a".repeat(64)}`;
const result = (o: Record<string, unknown>): WireCallResult => ({ content: [{ type: "text", text: JSON.stringify(o) }] }) as WireCallResult;

describe("host preview parsing: ids", () => {
  it("keeps Revit numeric element ids and adds no objectId", () => {
    const p = parsePreview(result({ dry_run: true, preview_token: TOKEN, can_apply: true, changes: [{ elementId: 123, field: "Comments", before: "a", after: "b" }, { elementId: "456", field: "Mark", before: 1, after: 2 }] }));
    expect(p.changes.map((c) => c.elementId)).toEqual([123, 456]);
    expect(p.changes.every((c) => c.objectId === undefined)).toBe(true);
    const rows = previewRows(p.changes);
    expect(rows.map((r) => r.elementId)).toEqual([123, 456]);
    expect(rows.every((r) => !("objectId" in r))).toBe(true);
  });

  it("keeps a text id (AutoCAD handle, Archicad GUID) instead of reading it as 0", () => {
    const guid = "8D6E3A5C-0F1B-4E2A-9C77-3B1A2D4E5F60";
    const p = parsePreview(result({ dry_run: true, preview_token: TOKEN, can_apply: true, changes: [{ id: "1A2F", field: "TAG", before: "x", after: "y" }, { id: guid, field: "Name", before: "a", after: "b" }, { elementId: "2B", field: "T", before: 1, after: 2 }] }));
    expect(p.changes.map((c) => c.objectId)).toEqual(["1A2F", guid, "2B"]);
    expect(p.changes.map((c) => c.elementId)).toEqual([0, 0, 0]);
    const rows = previewRows(p.changes);
    expect(rows.map((r) => r.objectId)).toEqual(["1A2F", guid, "2B"]);
  });

  it("prefers elementId when a row has both, and keeps an all-digit text id as text", () => {
    const p = parsePreview(result({ dry_run: true, changes: [{ elementId: 7, id: "AB", field: "f" }, { id: "0042", field: "f" }, { id: 99, field: "f" }] }));
    expect(p.changes.map((c) => [c.elementId, c.objectId])).toEqual([[7, undefined], [0, "0042"], [0, "99"]]);
  });

  it("matches warnings to rows by text id, and reads error text ids", () => {
    const p = parsePreview(result({
      dry_run: true,
      changes: [{ id: "1A", field: "f", before: 1, after: 2 }, { id: "1B", field: "f", before: 1, after: 2 }],
      warnings: [{ message: "locked layer", ids: ["1A"] }],
      errors: [{ id: "1B", field: "f", message: "read only" }, { elementId: 5, message: "revit" }],
    }));
    const rows = previewRows(p.changes, p.warnings);
    expect(rows.map((r) => r.warnings)).toEqual([["locked layer"], []]);
    expect(p.errors).toEqual([{ elementId: null, objectId: "1B", field: "f", message: "read only" }, { elementId: 5, field: null, message: "revit" }]);
  });

  it("does not match a Revit warning to a text-id row", () => {
    const p = parsePreview(result({ dry_run: true, changes: [{ id: "x", field: "f" }], warnings: [{ message: "w", elementIds: [0] }] }));
    expect(previewRows(p.changes, p.warnings)[0]?.warnings).toEqual([]);
  });
});

describe("host preview parsing: fidelity, undo name, verify", () => {
  it("reads a missing preview_fidelity as executed, and computed when stated", () => {
    expect(parsePreview(result({ dry_run: true })).fidelity).toBe("executed");
    expect(parsePreview(result({ dry_run: true, preview_fidelity: "executed" })).fidelity).toBe("executed");
    expect(parsePreview(result({ dry_run: true, preview_fidelity: "computed" })).fidelity).toBe("computed");
    expect(parsePreview(result({ dry_run: true, preview_fidelity: "nonsense" })).fidelity).toBe("executed");
  });

  it("reads undo_name and verify from an apply, with safe defaults", () => {
    const a = parseApply(result({ applied_preview: true, undo_name: "T3Lab: set_parameter", verify: { checked: 3, matched: 2, outcome: "partial", mismatched: [{ id: "1A", field: "TAG", expected: "y", actual: "x" }, { field: "bad" }] } }));
    expect(a.confirmed).toBe(true);
    expect(a.undoName).toBe("T3Lab: set_parameter");
    expect(a.verify).toEqual({ checked: 3, matched: 2, outcome: "partial", mismatched: [{ id: "1A", field: "TAG", expected: "y", actual: "x" }] });

    const old = parseApply(result({ applied_preview: true }));
    expect(old.undoName).toBeUndefined();
    expect(old.verify).toEqual({ checked: 0, matched: 0, mismatched: [], outcome: "not_checked" });
  });

  it("reads a malformed verify as not_checked and caps mismatches at 200", () => {
    expect(parseVerify("yes").outcome).toBe("not_checked");
    expect(parseVerify({ outcome: "great" }).outcome).toBe("not_checked");
    const many = Array.from({ length: 300 }, (_, i) => ({ id: String(i), field: "f", expected: 1, actual: 2 }));
    expect(parseVerify({ checked: 300, matched: 0, outcome: "partial", mismatched: many }).mismatched).toHaveLength(200);
  });
});

describe("host change set types", () => {
  it("builds keys for the new targets", () => {
    const doc = { title: "B", path: "C:/x/B.dwg" };
    for (const target of ["autocad", "sketchup", "archicad", "tekla"] as const) {
      expect(changeSetKey({ target, document: doc, id: "s1", preview: {} as HostPreview })).toBe(`${target}:path:c:\\x\\b.dwg#s1`);
    }
  });

  it("loads an old stored Revit set (no fidelity, undoName, verify, via) as a HostPreview", () => {
    const stored = JSON.parse(JSON.stringify({ tool: "set_parameter", args: { a: 1 }, token: TOKEN, canApply: true, changesTotal: 1, warnings: [], errors: [], previewedAt: "2026-01-01T00:00:00Z" })) as RevitPreview;
    const cs: Pick<ChangeSet, "preview"> = { preview: stored };
    expect(cs.preview?.fidelity ?? "executed").toBe("executed");
    expect(cs.preview?.via ?? "wire").toBe("wire");
  });
});
