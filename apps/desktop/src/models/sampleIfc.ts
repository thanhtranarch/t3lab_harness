/**
 * A tiny, valid IFC4 file written by code (no third-party sample): a site, building and one
 * storey with a wall, a column and a slab that clash. Used by tests and the browser check.
 * The element GlobalIds match the clash report fixtures in apps/core/test/fixtures/clash.
 */
export const SAMPLE_GUIDS = { wall: "2O2Fr$t4X7Zf8NOew3FLOH", column: "1hOSvn6df7F8_7GcBWlRGQ", slab: "3vB2YO$MX4xv5uCqZZG05x" } as const;

const B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
/** A deterministic 22-character GlobalId for helper objects. */
const gid = (n: number) => `0${Array.from({ length: 21 }, (_, i) => B64[(n * 7 + i * 13) % 64]).join("")}`;

export function sampleIfc(): string {
  const lines: string[] = [];
  const box = (id: number, cls: string, guid: string, name: string, x: number, y: number, z: number, w: number, d: number, h: number, extra = ".NOTDEFINED.") => {
    lines.push(
      `#${id}=IFCCARTESIANPOINT((0.,0.,${z.toFixed(2)}));`,
      `#${id + 1}=IFCAXIS2PLACEMENT3D(#${id},#21,#22);`,
      `#${id + 2}=IFCLOCALPLACEMENT(#35,#${id + 1});`,
      `#${id + 3}=IFCCARTESIANPOINT((${x.toFixed(2)},${y.toFixed(2)}));`,
      `#${id + 4}=IFCAXIS2PLACEMENT2D(#${id + 3},$);`,
      `#${id + 5}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#${id + 4},${w.toFixed(2)},${d.toFixed(2)});`,
      `#${id + 6}=IFCEXTRUDEDAREASOLID(#${id + 5},#23,#21,${h.toFixed(2)});`,
      `#${id + 7}=IFCSHAPEREPRESENTATION(#25,'Body','SweptSolid',(#${id + 6}));`,
      `#${id + 8}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${id + 7}));`,
      `#${id + 9}=${cls}('${guid}',#5,'${name}',$,$,#${id + 2},#${id + 8},$,${extra});`,
    );
    return id + 9;
  };
  lines.push(
    "#1=IFCPERSON($,'Tester',$,$,$,$,$,$);",
    "#2=IFCORGANIZATION($,'T3Lab',$,$,$);",
    "#3=IFCPERSONANDORGANIZATION(#1,#2,$);",
    "#4=IFCAPPLICATION(#2,'0.1','T3Lab Harness test file','T3LabTest');",
    "#5=IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,1764201600);",
    "#10=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);",
    "#11=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);",
    "#12=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);",
    "#13=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);",
    "#14=IFCUNITASSIGNMENT((#10,#11,#12,#13));",
    "#20=IFCCARTESIANPOINT((0.,0.,0.));",
    "#21=IFCDIRECTION((0.,0.,1.));",
    "#22=IFCDIRECTION((1.,0.,0.));",
    "#23=IFCAXIS2PLACEMENT3D(#20,#21,#22);",
    "#24=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#23,$);",
    "#25=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#24,$,.MODEL_VIEW.,$);",
    `#30=IFCPROJECT('${gid(1)}',#5,'Hospital sample',$,$,$,$,(#24),#14);`,
    "#31=IFCLOCALPLACEMENT($,#23);",
    `#32=IFCSITE('${gid(2)}',#5,'Site',$,$,#31,$,$,.ELEMENT.,$,$,$,$,$);`,
    "#33=IFCLOCALPLACEMENT(#31,#23);",
    `#34=IFCBUILDING('${gid(3)}',#5,'Hospital',$,$,#33,$,$,.ELEMENT.,$,$,$);`,
    "#35=IFCLOCALPLACEMENT(#33,#23);",
    `#36=IFCBUILDINGSTOREY('${gid(4)}',#5,'Level 1',$,$,#35,$,$,.ELEMENT.,0.);`,
    `#40=IFCRELAGGREGATES('${gid(5)}',#5,$,$,#30,(#32));`,
    `#41=IFCRELAGGREGATES('${gid(6)}',#5,$,$,#32,(#34));`,
    `#42=IFCRELAGGREGATES('${gid(7)}',#5,$,$,#34,(#36));`,
  );
  const wall = box(100, "IFCWALL", SAMPLE_GUIDS.wall, "Basic Wall: Exterior 200", 2.5, 0.1, 0, 5, 0.2, 3, ".STANDARD.");
  const column = box(120, "IFCCOLUMN", SAMPLE_GUIDS.column, "Concrete Column 400", 2.5, 0.1, 0, 0.4, 0.4, 3.2, ".COLUMN.");
  const slab = box(140, "IFCSLAB", SAMPLE_GUIDS.slab, "Floor: Slab 250", 2.5, 2, 3, 5, 4, 0.25, ".FLOOR.");
  lines.push(
    `#200=IFCRELCONTAINEDINSPATIALSTRUCTURE('${gid(8)}',#5,$,$,(#${wall},#${column},#${slab}),#36);`,
    "#210=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('EI 60'),$);",
    "#211=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);",
    `#212=IFCPROPERTYSET('${gid(9)}',#5,'Pset_WallCommon',$,(#210,#211));`,
    `#213=IFCRELDEFINESBYPROPERTIES('${gid(10)}',#5,$,$,(#${wall}),#212);`,
    "#220=IFCPROPERTYSINGLEVALUE('LoadBearing',$,IFCBOOLEAN(.T.),$);",
    `#221=IFCPROPERTYSET('${gid(11)}',#5,'Pset_ColumnCommon',$,(#220));`,
    `#222=IFCRELDEFINESBYPROPERTIES('${gid(12)}',#5,$,$,(#${column}),#221);`,
  );
  return [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    "FILE_NAME('sample.ifc','2026-11-27T00:00:00',('T3Lab'),('T3Lab'),'','T3Lab Harness','');",
    "FILE_SCHEMA(('IFC4'));",
    "ENDSEC;",
    "DATA;",
    ...lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
}
