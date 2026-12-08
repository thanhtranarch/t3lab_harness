// BCF import (F02): BCF 2.1 and 3.0 zips into the issue store, the round trip with the export,
// updating by topic GUID, and the safety limits (zip, names, XML).
import { describe, expect, it } from "vitest";
import { ISSUE_TITLE_MAX, projectIssueRows, type Issue } from "@t3lab/protocol";
import { BcfImportError, parseBcf } from "../src/issues/bcfImport.js";
import { IssueStore } from "../src/issues/store.js";
import { ReportService } from "../src/reports/reports.js";
import { readZip, writeZip, type ZipEntry } from "../src/reports/zip.js";
import { parseXmlSafe, XmlError } from "../src/util/safeXml.js";

const IFC1 = "2GQr2XAwz2MuCrN8ARBKq7";
const IFC2 = "1kTvXnbbzCWw8lcMd1dR4o";
const G1 = "11111111-1111-4111-8111-111111111111";
const G2 = "22222222-2222-4222-8222-222222222222";

const vi21 = (guid: string, body = "") => `<?xml version="1.0"?><VisualizationInfo Guid="${guid}"><Components><Selection><Component IfcGuid="${IFC1}"><OriginatingSystem>Autodesk Revit</OriginatingSystem><AuthoringToolId>4711</AuthoringToolId></Component><Component IfcGuid="${IFC2}"/></Selection></Components>${body}</VisualizationInfo>`;
const CAM = `<PerspectiveCamera><CameraViewPoint><X>1</X><Y>2</Y><Z>3</Z></CameraViewPoint><CameraDirection><X>0</X><Y>1</Y><Z>0</Z></CameraDirection><CameraUpVector><X>0</X><Y>0</Y><Z>1</Z></CameraUpVector><FieldOfView>60</FieldOfView></PerspectiveCamera>`;

function bcf21(): Buffer {
  return writeZip([
    { name: "bcf.version", data: `<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>` },
    {
      name: `${G1}/markup.bcf`,
      data: `<Markup><Topic Guid="${G1}" TopicType="Issue" TopicStatus="Active"><Title>Duct vs beam</Title><Priority>Major</Priority><Labels>Clash</Labels><Labels>MEP</Labels><CreationDate>2026-03-01T10:00:00Z</CreationDate><CreationAuthor>a@x.vn</CreationAuthor><DueDate>2026-12-31T00:00:00Z</DueDate><AssignedTo>b@x.vn</AssignedTo><Description>Hard clash &amp; more</Description></Topic><Comment Guid="${G2}"><Date>2026-03-02T09:00:00Z</Date><Author>b@x.vn</Author><Comment>Will fix</Comment></Comment><Viewpoints Guid="${G2}"><Viewpoint>vp1.bcfv</Viewpoint><Snapshot>snap.png</Snapshot></Viewpoints></Markup>`,
    },
    { name: `${G1}/vp1.bcfv`, data: vi21(G2, CAM) },
    { name: `${G1}/snap.png`, data: Buffer.from([1, 2, 3]) },
  ]);
}

function bcf30(): Buffer {
  return writeZip([
    { name: "bcf.version", data: `<Version VersionId="3.0"><DetailedVersion>3.0</DetailedVersion></Version>` },
    {
      name: `${G1}/markup.bcf`,
      data: `<Markup><Topic Guid="${G1}" TopicType="Clash" TopicStatus="Resolved"><Title>Wall</Title><Priority>Critical</Priority><Labels><Label>Arch</Label></Labels><DueDate>2026-05-01T12:00:00+07:00</DueDate><AssignedTo>c</AssignedTo><Description>d</Description><Comments><Comment Guid="${G2}"><Date>2026-03-02T09:00:00Z</Date><Author>c</Author><Comment>Done</Comment></Comment></Comments><Viewpoints><ViewPoint Guid="${G2}"><Viewpoint>v.bcfv</Viewpoint><Snapshot>s.png</Snapshot></ViewPoint></Viewpoints></Topic></Markup>`,
    },
    { name: `${G1}/v.bcfv`, data: vi21(G2, CAM.replace("Perspective", "Orthogonal").replace("Perspective", "Orthogonal").replace("<FieldOfView>60</FieldOfView>", "<ViewToWorldScale>2</ViewToWorldScale>")) },
  ]);
}

describe("parseBcf", () => {
  it("reads a BCF 2.1 topic: fields, comments, viewpoint components and camera", () => {
    const p = parseBcf(bcf21());
    expect(p.version).toBe("2.1");
    expect(p.topics).toHaveLength(1);
    const t = p.topics[0]!;
    expect(t).toMatchObject({ guid: G1, title: "Duct vs beam", description: "Hard clash & more", status: "open", priority: "high", labels: ["Clash", "MEP"], assignee: "b@x.vn", dueDate: "2026-12-31", createdBy: "a@x.vn" });
    expect(t.comments).toEqual([{ author: "b@x.vn", date: "2026-03-02T09:00:00.000Z", text: "Will fix" }]);
    expect(t.elements).toEqual([{ guid: IFC1, elementId: 4711 }, { guid: IFC2 }]);
    expect(t.camera).toEqual({ type: "perspective", position: [1, 2, 3], direction: [0, 1, 0], up: [0, 0, 1], fieldOfView: 60 });
    expect(p.snapshotsIgnored).toBe(1);
  });

  it("reads BCF 3.0: Labels/Label, Topic/Comments, Topic/Viewpoints/ViewPoint, orthogonal camera", () => {
    const p = parseBcf(bcf30());
    expect(p.version).toBe("3.0");
    const t = p.topics[0]!;
    expect(t).toMatchObject({ title: "Wall", status: "resolved", priority: "critical", labels: ["Arch"], dueDate: "2026-05-01", assignee: "c" });
    expect(t.comments.map((c) => c.text)).toEqual(["Done"]);
    expect(t.elements).toHaveLength(2);
    expect(t.camera).toMatchObject({ type: "orthogonal", viewToWorldScale: 2 });
  });

  it("skips a topic without a title or with a repeated GUID, and warns", () => {
    const zip = writeZip([
      { name: `${G1}/markup.bcf`, data: `<Markup><Topic Guid="${G1}"><Title>A</Title></Topic></Markup>` },
      { name: `x/${G1}/markup.bcf`, data: `<Markup><Topic Guid="${G1}"><Title>A again</Title></Topic></Markup>` },
      { name: `${G2}/markup.bcf`, data: `<Markup><Topic Guid="${G2}"><Title> </Title></Topic></Markup>` },
      { name: "bad/markup.bcf", data: "<Markup><Topic" },
    ]);
    const p = parseBcf(zip);
    expect(p.topics.map((t) => t.title)).toEqual(["A"]);
    expect(p.skipped).toBe(3);
    expect(p.warnings.length).toBe(3);
  });

  it("maps unknown statuses to open with a warning and caps long text", () => {
    const zip = writeZip([{ name: `${G1}/markup.bcf`, data: `<Markup><Topic Guid="${G1}" TopicStatus="Weird"><Title>${"x".repeat(ISSUE_TITLE_MAX + 50)}</Title></Topic></Markup>` }]);
    const p = parseBcf(zip);
    expect(p.topics[0]!.status).toBe("open");
    expect(p.topics[0]!.title).toHaveLength(ISSUE_TITLE_MAX);
    expect(p.warnings[0]).toMatch(/not known/);
  });

  it("refuses a file that is not BCF, and a BCF version it does not know", () => {
    expect(() => parseBcf(writeZip([{ name: "a.txt", data: "x" }]))).toThrow(BcfImportError);
    expect(() => parseBcf(Buffer.from("not a zip at all"))).toThrow(BcfImportError);
    expect(() => parseBcf(writeZip([{ name: "bcf.version", data: `<Version VersionId="4.0"/>` }, { name: `${G1}/markup.bcf`, data: `<Markup/>` }]))).toThrow(/not supported/);
  });
});

describe("safety", () => {
  it("ignores entries with path-traversal names and never reads them", () => {
    const entries: ZipEntry[] = [
      { name: `${G1}/markup.bcf`, data: `<Markup><Topic Guid="${G1}"><Title>A</Title></Topic><Viewpoints><Viewpoint>../../evil.bcfv</Viewpoint></Viewpoints></Markup>` },
      { name: "../../evil.bcfv", data: vi21(G2) },
      { name: "/abs/markup.bcf", data: `<Markup><Topic Guid="${G2}"><Title>B</Title></Topic></Markup>` },
      { name: "C:\\win\\markup.bcf", data: `<Markup><Topic Guid="${G2}"><Title>C</Title></Topic></Markup>` },
    ];
    const p = parseBcf(writeZip(entries));
    expect(p.topics.map((t) => t.title)).toEqual(["A"]);
    expect(p.topics[0]!.elements).toEqual([]);
    expect(p.warnings.join("\n")).toMatch(/unsafe/);
  });

  it("refuses an entry over the size limit, a zip bomb that lies about its size, and too many entries", () => {
    const big = writeZip([{ name: `${G1}/markup.bcf`, data: Buffer.alloc(9 * 1024 * 1024, 0x20) }]);
    expect(big.length).toBeLessThan(100_000);
    expect(parseBcf(big).skipped).toBe(1); // the entry is refused, the topic is skipped
    expect(parseBcf(big).warnings[0]).toMatch(/larger than 8 MB/);

    const lie = writeZip([{ name: `${G1}/markup.bcf`, data: Buffer.alloc(100_000, 0x20) }]);
    lie.writeUInt32LE(10, lie.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
    expect(parseBcf(lie).warnings[0]).toMatch(/could not be unpacked|damaged/);

    const many = writeZip(Array.from({ length: 20_001 }, (_, i) => ({ name: `f${i}.txt`, data: "" })));
    expect(() => parseBcf(many)).toThrow(/more than 20000 entries/);
  });

  it("refuses an XML with a DOCTYPE or ENTITY (no external entities, no expansion)", () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE m [<!ENTITY x SYSTEM "file:///etc/passwd">]><Markup><Topic Guid="${G1}"><Title>&x;</Title></Topic></Markup>`;
    expect(() => parseXmlSafe(xxe)).toThrow(XmlError);
    const p = parseBcf(writeZip([{ name: `${G1}/markup.bcf`, data: xxe }]));
    expect(p.topics).toEqual([]);
    expect(p.skipped).toBe(1);
    expect(() => parseXmlSafe(`<a>${"<b>".repeat(100)}</a>`)).toThrow(/nested/);
  });

  it("decodes only the predefined entities, CDATA and numeric references", () => {
    const n = parseXmlSafe(`<a x="1 &amp; 2"><b>&lt;t&gt; &#65;&#x42; <![CDATA[<raw & ok>]]></b><c/></a>`);
    expect(n.attrs.x).toBe("1 & 2");
    expect(n.children[0]!.text).toBe("<t> AB <raw & ok>");
    expect(n.children[1]!.name).toBe("c");
  });
});

describe("IssueStore.importBcf", () => {
  it("makes issues, with the BCF source and the topic GUID", () => {
    const s = new IssueStore(null);
    const r = s.importBcf("p", bcf21());
    expect(r).toMatchObject({ version: "2.1", topics: 1, created: 1, updated: 0, unchanged: 0, skipped: 0, snapshotsIgnored: 1 });
    const [i] = s.list("p");
    expect(i).toMatchObject({ title: "Duct vs beam", status: "open", priority: "high", assignee: "b@x.vn", dueDate: "2026-12-31", createdBy: "a@x.vn", createdAt: "2026-03-01T10:00:00.000Z", source: { kind: "bcf", topicGuid: G1 } });
    expect(i!.elements).toEqual([{ guid: IFC1, elementId: 4711 }, { guid: IFC2 }]);
    expect(i!.viewpoint?.camera?.position).toEqual([1, 2, 3]);
    expect(i!.comments).toHaveLength(1);
  });

  it("importing the same topic again updates the issue and never duplicates it", () => {
    const s = new IssueStore(null);
    s.importBcf("p", bcf21());
    const [first] = s.list("p");
    s.update("p", first!.id, { discipline: "mep" });
    expect(s.importBcf("p", bcf21())).toMatchObject({ created: 0, updated: 0, unchanged: 1 }); // an edit of the discipline (not in BCF) is not a BCF change
    // A changed topic: a new zip with the same GUID and another title and status.
    const zip = writeZip([
      { name: `${G1}/markup.bcf`, data: `<Markup><Topic Guid="${G1}" TopicStatus="Closed"><Title>Duct vs beams</Title></Topic></Markup>` },
    ]);
    const r = s.importBcf("p", zip);
    expect(r).toMatchObject({ created: 0, updated: 1 });
    const all = s.list("p");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: first!.id, title: "Duct vs beams", status: "closed", discipline: "mep", createdAt: first!.createdAt });
    expect(all[0]!.assignee).toBeUndefined();
    expect(s.importBcf("p", zip)).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
  });

  it("does not save when nothing changes, and a bad file changes nothing", () => {
    const s = new IssueStore(null);
    s.importBcf("p", bcf30());
    const before = JSON.stringify(s.list("p"));
    expect(s.importBcf("p", bcf30())).toMatchObject({ unchanged: 1, updated: 0 });
    expect(JSON.stringify(s.list("p"))).toBe(before);
    expect(() => s.importBcf("p", Buffer.from("zip? no"))).toThrow(BcfImportError);
    expect(s.list("p")).toHaveLength(1);
  });
});

describe("round trip: export then import", () => {
  const draft = (o: Partial<Issue>): Omit<Issue, "id" | "createdAt" | "projectId"> => ({
    title: "T", description: "", status: "open", priority: "normal", labels: [], elements: [], source: { kind: "manual" }, createdBy: "You", ...o,
  });

  it("gives the same issues in a new project, and updates them (no copies) in the same project", () => {
    const src = new IssueStore(null);
    src.add("p", [
      draft({ title: "Duct vs beam <&>", description: "Line 1\nLine 2 — Điều 5", status: "in_progress", priority: "critical", labels: ["Clash", "MEP, level 2"], assignee: "Lê Văn A <a@x.vn>", dueDate: "2026-12-31", elements: [{ guid: IFC1, elementId: 7 }, { guid: IFC2 }, { elementId: 9 }], createdBy: "Người A",
        comments: [{ author: "B", date: "2026-03-02T09:00:00.000Z", text: "First\nSecond" }], viewpoint: { camera: { type: "perspective", position: [1.5, 2, 3], direction: [0, 1, 0], up: [0, 0, 1], fieldOfView: 45 } } }),
      draft({ title: "Resolved one", status: "resolved", priority: "low" }),
      draft({ title: "Closed one", status: "closed", priority: "high", source: { kind: "clash", clashSetId: "s", clashId: "c", test: "t" } }),
    ]);
    const file = Buffer.from(new ReportService({ dir: null, issues: src }).export({ kind: "issues", id: "p" }, "bcf").base64, "base64");
    expect(readZip(file).size).toBe(2 + 3 * 2);

    const dst = new IssueStore(null);
    const r = dst.importBcf("q", file);
    expect(r).toMatchObject({ topics: 3, created: 3, skipped: 0, warnings: [] });
    const pick = (i: Issue) => ({ title: i.title, description: i.description, status: i.status, priority: i.priority, labels: i.labels, assignee: i.assignee, dueDate: i.dueDate, createdBy: i.createdBy, createdAt: i.createdAt, elements: i.elements.map(({ guid, elementId }) => ({ guid, elementId })), comments: i.comments ?? [], camera: i.viewpoint?.camera });
    const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);
    const want = src.list("p").map(pick).sort(byTitle);
    expect(dst.list("q").map(pick).sort(byTitle)).toEqual(want);

    // Same project: the export's topic GUIDs match the issues, so they update and nothing is copied.
    expect(src.importBcf("p", file)).toMatchObject({ created: 0, topics: 3 });
    expect(src.list("p")).toHaveLength(3);
    // Importing the result a second time, into the project it was imported to, changes nothing.
    expect(dst.importBcf("q", file)).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    // And exporting an imported issue keeps its topic GUID.
    const again = Buffer.from(new ReportService({ dir: null, issues: dst }).export({ kind: "issues", id: "q" }, "bcf").base64, "base64");
    expect([...readZip(again).keys()].sort()).toEqual([...readZip(file).keys()].sort());
    expect(projectIssueRows(dst.list("q"))[0]!.stored?.topicGuid).toMatch(/^[0-9a-f-]{36}$/);
  });
});
