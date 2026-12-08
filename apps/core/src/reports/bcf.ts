/**
 * The issue report as a BCF 2.1 zip (buildingSMART BCF-XML 2.1): bcf.version, project.bcfp, and one
 * folder per topic with markup.bcf and viewpoint.bcfv. A viewpoint has the topic's element as a
 * selected component (IfcGuid when known, the Revit element id as AuthoringToolId) and no snapshot,
 * since there is no image. Element order follows the 2.1 schemas (markup.xsd, visinfo.xsd,
 * version.xsd, project.xsd).
 */
import { createHash } from "node:crypto";
import { isIfcGuid, type IssueRow, type IssueReport } from "@t3lab/protocol";

import { writeZip, type ZipEntry } from "./zip.js";

/** A GUID made from a seed (name-based, like UUID v5), so the same report gives the same topics. */
export function guidFrom(seed: string): string {
  const h = createHash("sha1").update(seed).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** The topic GUID of a stored issue in a project's issue export (so an import can find the issue again). */
export function exportTopicGuid(projectId: string, issueId: string): string {
  return guidFrom(`topic:issues-${projectId}:${issueId}`);
}

/** Text for XML: escaped, without characters XML 1.0 does not allow. */
export function xml(s: string): string {
  return s
    .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

export function versionXml(): string {
  return `${HEAD}<Version VersionId="2.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="version.xsd">\n  <DetailedVersion>2.1</DetailedVersion>\n</Version>\n`;
}

export function projectXml(r: IssueReport): string {
  return `${HEAD}<ProjectExtension xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="project.xsd">\n  <Project ProjectId="${guidFrom(`project:${r.id}`)}">\n    <Name>${xml(r.title)}</Name>\n  </Project>\n  <ExtensionSchema></ExtensionSchema>\n</ProjectExtension>\n`;
}

export function markupXml(r: IssueReport, i: IssueRow, topic: string, viewpoint: string): string {
  const st = i.stored;
  const header = i.where ? `  <Header>\n    <File isExternal="true">\n      <Filename>${xml(i.where)}</Filename>\n      <Date>${r.createdAt}</Date>\n    </File>\n  </Header>\n` : "";
  const labelList = st ? st.labels : [i.category, i.type].filter((x): x is string => !!x);
  const labels = labelList.map((l) => `    <Labels>${xml(l)}</Labels>\n`).join("");
  const desc = st
    ? st.description
    : [i.description, i.path ? `File: ${i.path}${i.line ? `:${i.line}` : ""}` : "", i.elementId !== undefined ? `Revit element id: ${i.elementId}` : ""].filter(Boolean).join("\n");
  const comments = (st?.comments ?? [])
    .map(
      (c, n) =>
        `  <Comment Guid="${guidFrom(`comment:${topic}:${n}`)}">\n    <Date>${xml(c.date ?? st!.createdAt)}</Date>\n    <Author>${xml(c.author)}</Author>\n    <Comment>${xml(c.text)}</Comment>\n  </Comment>\n`,
    )
    .join("");
  return (
    `${HEAD}<Markup xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="markup.xsd">\n${header}` +
    `  <Topic Guid="${topic}" TopicType="${xml(i.type)}" TopicStatus="${xml(st?.topicStatus ?? i.status)}">\n` +
    `    <Title>${xml(i.title)}</Title>\n` +
    (st ? `    <Priority>${xml(st.priority)}</Priority>\n` : "") +
    `${labels}` +
    `    <CreationDate>${st?.createdAt ?? r.createdAt}</CreationDate>\n    <CreationAuthor>${xml(st?.createdBy ?? r.author)}</CreationAuthor>\n` +
    // A task's due day and owner, in the 2.1 order (after ModifiedAuthor, before Stage). DueDate is
    // an xs:dateTime: the day at 00:00 UTC.
    (i.dueDate ? `    <DueDate>${xml(i.dueDate)}T00:00:00Z</DueDate>\n` : "") +
    (i.assignee ? `    <AssignedTo>${xml(i.assignee)}</AssignedTo>\n` : "") +
    (desc ? `    <Description>${xml(desc)}</Description>\n` : "") +
    `  </Topic>\n${comments}  <Viewpoints Guid="${viewpoint}">\n    <Viewpoint>viewpoint.bcfv</Viewpoint>\n  </Viewpoints>\n</Markup>\n`
  );
}

export function viewpointXml(i: IssueRow, viewpoint: string): string {
  const component = (e: { elementId?: number; ifcGuid?: string }) => {
    const ifc = e.ifcGuid && isIfcGuid(e.ifcGuid) ? ` IfcGuid="${e.ifcGuid}"` : "";
    if (e.elementId === undefined && !ifc) return "";
    const tool = e.elementId !== undefined ? `        <OriginatingSystem>Autodesk Revit</OriginatingSystem>\n        <AuthoringToolId>${e.elementId}</AuthoringToolId>\n` : "";
    return `      <Component${ifc}>\n${tool}      </Component>\n`;
  };
  // The issue's element, then the others of the same issue (a clash has two).
  const comps = [i, ...(i.more ?? [])].map(component).join("");
  const selection = comps ? `    <Selection>\n${comps}    </Selection>\n` : "";
  const cam = i.stored?.viewpoint?.camera;
  const vec = (tag: string, v: [number, number, number]) => `      <${tag}><X>${v[0]}</X><Y>${v[1]}</Y><Z>${v[2]}</Z></${tag}>\n`;
  const camera = cam
    ? cam.type === "orthogonal"
      ? `  <OrthogonalCamera>\n${vec("CameraViewPoint", cam.position)}${vec("CameraDirection", cam.direction)}${vec("CameraUpVector", cam.up)}      <ViewToWorldScale>${cam.viewToWorldScale ?? 1}</ViewToWorldScale>\n  </OrthogonalCamera>\n`
      : `  <PerspectiveCamera>\n${vec("CameraViewPoint", cam.position)}${vec("CameraDirection", cam.direction)}${vec("CameraUpVector", cam.up)}      <FieldOfView>${cam.fieldOfView ?? 60}</FieldOfView>\n  </PerspectiveCamera>\n`
    : "";
  return `${HEAD}<VisualizationInfo Guid="${viewpoint}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="visinfo.xsd">\n  <Components>\n${selection}    <Visibility DefaultVisibility="true" />\n  </Components>\n${camera}</VisualizationInfo>\n`;
}

/** The whole .bcfzip. */
export function issuesBcf(r: IssueReport): Buffer {
  const entries: ZipEntry[] = [
    { name: "bcf.version", data: versionXml() },
    { name: "project.bcfp", data: projectXml(r) },
  ];
  for (const i of r.issues) {
    const topic = i.stored?.topicGuid ?? guidFrom(`topic:${r.id}:${i.key}`);
    const vp = guidFrom(`viewpoint:${r.id}:${i.key}`);
    entries.push({ name: `${topic}/markup.bcf`, data: markupXml(r, i, topic, vp) });
    entries.push({ name: `${topic}/viewpoint.bcfv`, data: viewpointXml(i, vp) });
  }
  return writeZip(entries, new Date(r.createdAt));
}
