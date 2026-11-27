import { afterAll, describe, expect, it } from "vitest";
import { flattenTree, openIfc, pathTo, type IfcModel } from "./ifcModel";
import { SAMPLE_GUIDS, sampleIfc } from "./sampleIfc";

/** The viewer wrapper without WebGL: web-ifc runs in Node on the generated IFC4 file. */
describe("IFC model (web-ifc)", () => {
  let model: IfcModel;
  afterAll(() => model?.close());

  it("opens a minimal IFC4 file: schema, spatial tree, GlobalIds", async () => {
    model = await openIfc(new TextEncoder().encode(sampleIfc()));
    expect(model.schema).toBe("IFC4");
    const flat = flattenTree(model.tree).map(({ node, depth }) => `${"  ".repeat(depth)}${node.type} ${node.name}`);
    expect(flat).toEqual([
      "IfcProject Hospital sample",
      "  IfcSite Site",
      "    IfcBuilding Hospital",
      "      IfcBuildingStorey Level 1",
      "        IfcWall Basic Wall: Exterior 200",
      "        IfcColumn Concrete Column 400",
      "        IfcSlab Floor: Slab 250",
    ]);
    const wall = model.expressIdOf(SAMPLE_GUIDS.wall)!;
    expect(wall).toBeGreaterThan(0);
    expect(model.guidOf(wall)).toBe(SAMPLE_GUIDS.wall);
    expect(pathTo(model.tree, wall)).toHaveLength(5);
    expect(model.expressIdOf("0000000000000000000000")).toBeUndefined();
  });

  it("reads the properties of a selected element", async () => {
    const p = await model.properties(model.expressIdOf(SAMPLE_GUIDS.wall)!);
    expect(p).toMatchObject({ name: "Basic Wall: Exterior 200", type: "IfcWall", guid: SAMPLE_GUIDS.wall });
    expect(p.props).toEqual(expect.arrayContaining([
      { set: "Pset_WallCommon", name: "FireRating", value: "EI 60" },
      { set: "Pset_WallCommon", name: "IsExternal", value: "Yes" },
      { set: "Attributes", name: "GlobalId", value: SAMPLE_GUIDS.wall },
    ]));
  });

  it("builds a triangle mesh per element", () => {
    const parts = model.meshes();
    expect(model.elementCount).toBe(3);
    const column = parts.find((m) => m.expressID === model.expressIdOf(SAMPLE_GUIDS.column))!;
    expect(column.indices.length).toBeGreaterThanOrEqual(36); // a box: 12 triangles
    expect(column.positions.length % 3).toBe(0);
    expect(column.matrix).toHaveLength(16);
    // The column's footprint is 0.4 x 0.4 around (2.5, 0.1), 3.2 m high: IFC Z is web-ifc's Y.
    const xs: number[] = [];
    const zs: number[] = [];
    for (let i = 0; i < column.positions.length; i += 3) {
      const [x, y, z] = [column.positions[i]!, column.positions[i + 1]!, column.positions[i + 2]!];
      const m = column.matrix;
      xs.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!);
      zs.push(m[1]! * x + m[5]! * y + m[9]! * z + m[13]!);
    }
    expect(Math.min(...xs)).toBeCloseTo(2.3, 3);
    expect(Math.max(...xs)).toBeCloseTo(2.7, 3);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(3.2, 3);
  });
});
