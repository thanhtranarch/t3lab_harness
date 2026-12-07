import { HOST_DRAWING_RULE } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { hostDrawingRule } from "../src/agents/native.js";

describe("Host drawing rule in the Assistant's instructions", () => {
  it("is added when the run has Revit or AutoCAD tools, and only then", () => {
    expect(hostDrawingRule([{ name: "autocad__add_entities" }, { name: "files__read" }])).toBe(HOST_DRAWING_RULE);
    expect(hostDrawingRule([{ name: "revit__create_walls" }])).toBe(HOST_DRAWING_RULE);
    expect(hostDrawingRule([{ name: "files__read" }, { name: "drawings__find" }, { name: "dxf__inspect" }])).toBe("");
    expect(hostDrawingRule([])).toBe("");
  });

  it("is added for the catalogue's T3Lab bridges too: Revit, AutoCAD, SketchUp, Archicad and Tekla", () => {
    for (const name of ["t3lab-revit-mcp__set_parameter", "t3lab-autocad__add_entities", "t3lab-sketchup__create_group", "t3lab-archicad__create_slabs", "t3lab-tekla__create_beam"]) {
      expect(hostDrawingRule([{ name: "files__read" }, { name }])).toBe(HOST_DRAWING_RULE);
    }
    expect(hostDrawingRule([{ name: "some-sketchup-server__eval" }])).toBe("");
  });
});
