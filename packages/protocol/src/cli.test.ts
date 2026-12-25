import { describe, expect, it } from "vitest";
import { AGENT_CLI_GUIDE, HOST_DRAWING_RULE, HOST_DRAWING_SERVERS, dataDirFor, isHostDrawingTool } from "./cli.js";

describe("dataDirFor", () => {
  it("matches the Core's data folder on each platform", () => {
    expect(dataDirFor({ LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, "win32", "C:\\Users\\a")).toBe("C:\\Users\\a\\AppData\\Local\\T3Lab\\Harness\\data");
    expect(dataDirFor({}, "linux", "/home/a")).toBe("/home/a/.local/share/t3lab-harness/data");
    expect(dataDirFor({ T3_DATA_DIR: "/x" }, "linux", "/home/a")).toBe("/x");
  });
});

describe("AGENT_CLI_GUIDE", () => {
  it("names only the real command, t3lab", () => {
    expect(AGENT_CLI_GUIDE).not.toMatch(/`t3`|`t3 /);
    expect(AGENT_CLI_GUIDE).toContain("`t3lab` command");
  });

  it("tells agents to draw in the open Revit, AutoCAD, SketchUp, Archicad or Tekla model, never through files", () => {
    expect(AGENT_CLI_GUIDE).toContain(HOST_DRAWING_RULE);
    expect(HOST_DRAWING_RULE).toMatch(/directly in the model or drawing that is open/);
    expect(HOST_DRAWING_RULE).toMatch(/Never create DXF, DWG, RVT, SKP or PLN files/);
    expect(HOST_DRAWING_RULE).toMatch(/never open such files in AutoCAD, Revit, SketchUp, Archicad or Tekla/);
    for (const host of ["Revit", "AutoCAD", "SketchUp", "Archicad", "Tekla Structures"]) expect(HOST_DRAWING_RULE).toContain(host);
  });
});

describe("isHostDrawingTool", () => {
  it("matches the add-ins' tools and the catalogue's T3Lab bridges, nothing else", () => {
    for (const id of ["revit__create_walls", "autocad__add_entities", "t3lab-revit-mcp__set_parameter", "t3lab-autocad__add_entities", "t3lab-sketchup__create_group", "t3lab-archicad__create_slabs", "t3lab-tekla__create_beam", "t3lab-lite__bulk_set_parameter"]) expect(isHostDrawingTool(id)).toBe(true);
    for (const id of ["files__read", "dxf__inspect", "drawings__find", "sketchup", "revitx__a", "__revit", "my-sketchup__x"]) expect(isHostDrawingTool(id)).toBe(false);
  });

  it("lists every T3Lab host server", () => {
    expect([...HOST_DRAWING_SERVERS]).toEqual(expect.arrayContaining(["t3lab-sketchup", "t3lab-archicad", "t3lab-tekla"]));
  });
});
