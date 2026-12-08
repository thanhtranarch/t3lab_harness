/**
 * BCF import: reads a BCF 2.1 or 3.0 zip into topic drafts and writes them to the IssueStore.
 * The file is untrusted: the zip is read with size limits and safe names (reports/zipSafe.ts), the
 * XML with no DTD or entities (util/safeXml.ts), and nothing is written to disk but the issues.
 * Topics keep their GUID in `source` ({ kind: "bcf", topicGuid }), so importing the same topic
 * again updates the issue and never makes a second one.
 */
import {
  BCF_IMPORT_MAX_BYTES, ISSUE_ASSIGNEE_MAX, ISSUE_COMMENT_MAX, ISSUE_COMMENTS_MAX, ISSUE_DESCRIPTION_MAX, ISSUE_LABEL_MAX, ISSUE_LABELS_MAX, ISSUE_TITLE_MAX,
  isIfcGuid, isIssueDueDate,
  type BcfImportResult, type IssueCamera, type IssueComment, type IssueElement, type IssuePriority, type IssueStatus,
} from "@t3lab/protocol";
import { openZipSafe, safeZipName, ZipLimitError } from "../reports/zipSafe.js";
import { child, childrenOf, childText, parseXmlSafe, XmlError, type XNode } from "../util/safeXml.js";

export class BcfImportError extends Error {}

/** Limits of one import. */
export const BCF_LIMITS = {
  maxZipBytes: BCF_IMPORT_MAX_BYTES,
  maxEntries: 20_000,
  /** One XML file (a markup or a viewpoint). */
  maxEntryBytes: 8 * 1024 * 1024,
  /** All the XML files read. */
  maxTotalBytes: 256 * 1024 * 1024,
  maxTopics: 5000,
  /** Elements kept per issue. */
  maxElements: 500,
} as const;

export interface BcfTopic {
  guid: string;
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  labels: string[];
  assignee?: string;
  dueDate?: string;
  createdAt?: string;
  createdBy?: string;
  comments: IssueComment[];
  elements: IssueElement[];
  camera?: IssueCamera;
}

export interface ParsedBcf {
  version: string;
  topics: BcfTopic[];
  skipped: number;
  snapshotsIgnored: number;
  warnings: string[];
}

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** BCF TopicStatus is free text per project; the usual words map onto the board's four columns. */
export function mapStatus(raw: string | undefined): IssueStatus | undefined {
  const k = (raw ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  if (!k) return "open";
  if (["open", "new", "active", "reopened", "assigned", "todo", "info"].includes(k)) return "open";
  if (["inprogress", "started", "doing", "wip", "underreview", "inreview"].includes(k)) return "in_progress";
  if (["resolved", "fixed", "done", "solved", "readyforreview"].includes(k)) return "resolved";
  if (["closed", "completed", "rejected", "wontfix", "cancelled", "canceled", "approved"].includes(k)) return "closed";
  return undefined;
}

export function mapPriority(raw: string | undefined): IssuePriority {
  const k = (raw ?? "").toLowerCase().trim();
  if (["low", "minor", "trivial"].includes(k)) return "low";
  if (["high", "major", "important"].includes(k)) return "high";
  if (["critical", "urgent", "blocker", "severe", "showstopper"].includes(k)) return "critical";
  return "normal";
}

const num = (n: XNode | undefined, name: string): number | undefined => {
  const t = childText(n, name);
  if (t === undefined || t === "") return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
};

function vec(n: XNode | undefined): [number, number, number] | undefined {
  if (!n) return undefined;
  const x = num(n, "X"), y = num(n, "Y"), z = num(n, "Z");
  return x === undefined || y === undefined || z === undefined ? undefined : [x, y, z];
}

function cameraOf(vi: XNode): IssueCamera | undefined {
  for (const tag of ["PerspectiveCamera", "OrthogonalCamera"] as const) {
    const c = child(vi, tag);
    if (!c) continue;
    const position = vec(child(c, "CameraViewPoint"));
    const direction = vec(child(c, "CameraDirection"));
    const up = vec(child(c, "CameraUpVector"));
    if (!position || !direction || !up) continue;
    const fov = num(c, "FieldOfView");
    const scale = num(c, "ViewToWorldScale");
    return tag === "PerspectiveCamera"
      ? { type: "perspective", position, direction, up, ...(fov !== undefined ? { fieldOfView: fov } : {}) }
      : { type: "orthogonal", position, direction, up, ...(scale !== undefined ? { viewToWorldScale: scale } : {}) };
  }
  return undefined;
}

/** A selected component as an element: IfcGuid when it is a real IFC GlobalId, a numeric AuthoringToolId as a Revit ElementId. */
function elementOf(c: XNode): IssueElement | undefined {
  const guid = c.attrs.IfcGuid;
  const el: IssueElement = {};
  if (guid && isIfcGuid(guid)) el.guid = guid;
  const tool = childText(c, "AuthoringToolId");
  const system = childText(c, "OriginatingSystem");
  if (tool && /^\d{1,12}$/.test(tool) && (!system || /revit/i.test(system))) {
    const id = Number(tool);
    if (Number.isSafeInteger(id) && id > 0) el.elementId = id;
  }
  return el.guid || el.elementId !== undefined ? el : undefined;
}

function componentsOf(vi: XNode): IssueElement[] {
  const comps = child(vi, "Components");
  const selection = childrenOf(child(comps, "Selection"), "Component");
  // A viewpoint that only colours elements still says which ones it is about.
  const list = selection.length ? selection : childrenOf(comps, "Coloring").flatMap((c) => childrenOf(c, "Color")).flatMap((c) => childrenOf(c, "Component"));
  return list.flatMap((c) => {
    const e = elementOf(c);
    return e ? [e] : [];
  });
}

export const sameElement = (a: IssueElement, b: IssueElement): boolean =>
  a.guid && b.guid ? a.guid === b.guid : a.elementId !== undefined && a.elementId === b.elementId;

/** The viewpoint file names a markup lists: 2.1 `Viewpoints/Viewpoint`, 3.0 `Topic/Viewpoints/ViewPoint/Viewpoint`. */
function viewpointFiles(markup: XNode, topic: XNode | undefined): { files: string[]; snapshots: number } {
  const files: string[] = [];
  let snapshots = 0;
  for (const vps of [...childrenOf(markup, "Viewpoints"), ...childrenOf(topic, "Viewpoints")]) {
    const entries = childrenOf(vps, "ViewPoint");
    if (entries.length) {
      for (const e of entries) {
        const f = childText(e, "Viewpoint");
        if (f) files.push(f);
        if (childText(e, "Snapshot")) snapshots++;
      }
    } else {
      const f = childText(vps, "Viewpoint");
      if (f) files.push(f);
      if (childText(vps, "Snapshot")) snapshots++;
    }
  }
  return { files, snapshots };
}

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);
const isoOrUndefined = (s: string | undefined) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : undefined);

export function parseBcf(zip: Buffer): ParsedBcf {
  if (zip.length > BCF_LIMITS.maxZipBytes) throw new BcfImportError(`The BCF file is larger than ${Math.round(BCF_LIMITS.maxZipBytes / 1024 / 1024)} MB`);
  const warnings: string[] = [];
  const warn = (m: string) => {
    if (warnings.length < 20) warnings.push(m);
  };
  try {
    const z = openZipSafe(zip, { maxEntries: BCF_LIMITS.maxEntries, maxEntryBytes: BCF_LIMITS.maxEntryBytes, maxTotalBytes: BCF_LIMITS.maxTotalBytes });
    if (z.unsafe) warn(`${z.unsafe} file(s) with unsafe names were ignored`);
    const have = new Set(z.names);
    let version = "2.1";
    if (have.has("bcf.version")) {
      try {
        const v = parseXmlSafe(z.read("bcf.version").toString("utf8"));
        const id = v.attrs.VersionId ?? childText(v, "DetailedVersion") ?? "";
        const m = /^(\d+)\.(\d+)/.exec(id);
        if (m) version = `${m[1]}.${m[2]}`;
      } catch {
        warn("bcf.version could not be read; assuming BCF 2.1");
      }
    } else if (!z.names.some((n) => /(^|\/)markup\.bcf$/i.test(n))) {
      throw new BcfImportError("This is not a BCF file: there is no bcf.version and no markup.bcf");
    }
    if (!/^[23]\./.test(version)) throw new BcfImportError(`BCF ${version} is not supported (2.1 and 3.0 are)`);

    const markups = z.names.filter((n) => /(^|\/)markup\.bcf$/i.test(n)).sort();
    if (markups.length > BCF_LIMITS.maxTopics) throw new BcfImportError(`The file has more than ${BCF_LIMITS.maxTopics} topics`);
    const topics: BcfTopic[] = [];
    const seen = new Set<string>();
    let skipped = 0;
    let snapshotsIgnored = 0;
    for (const file of markups) {
      const folder = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
      let markup: XNode;
      try {
        markup = parseXmlSafe(z.read(file).toString("utf8"));
      } catch (e) {
        skipped++;
        warn(`${file}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      const topic = child(markup, "Topic");
      const guid = topic?.attrs.Guid?.toLowerCase();
      const title = clip(childText(topic, "Title") ?? "", ISSUE_TITLE_MAX).trim();
      if (!topic || !guid || !GUID_RE.test(guid)) {
        skipped++;
        warn(`${file}: no topic GUID`);
        continue;
      }
      if (!title) {
        skipped++;
        warn(`${guid}: the topic has no title`);
        continue;
      }
      if (seen.has(guid)) {
        skipped++;
        warn(`${guid}: the topic is in the file twice`);
        continue;
      }
      seen.add(guid);
      const rawStatus = topic.attrs.TopicStatus;
      let status = mapStatus(rawStatus);
      if (!status) {
        warn(`${title}: status "${clip(rawStatus ?? "", 40)}" is not known; imported as Open`);
        status = "open";
      }
      // Labels: 2.1 has `Labels` elements with text, 3.0 a `Labels` element holding `Label`s.
      const labels: string[] = [];
      for (const l of childrenOf(topic, "Labels")) {
        const inner = childrenOf(l, "Label");
        for (const t of inner.length ? inner.map((x) => x.text) : [l.text]) {
          const v = clip(t.trim(), ISSUE_LABEL_MAX);
          if (v && !labels.includes(v) && labels.length < ISSUE_LABELS_MAX) labels.push(v);
        }
      }
      const due = (childText(topic, "DueDate") ?? "").slice(0, 10);
      const assignee = clip((childText(topic, "AssignedTo") ?? "").trim(), ISSUE_ASSIGNEE_MAX);
      const createdAt = isoOrUndefined(childText(topic, "CreationDate"));
      const createdBy = (childText(topic, "CreationAuthor") ?? "").trim();

      // Comments sit in the markup (2.1) or in Topic/Comments (3.0).
      const commentNodes = [...childrenOf(markup, "Comment"), ...childrenOf(child(topic, "Comments"), "Comment"), ...childrenOf(child(markup, "Comments"), "Comment")];
      const comments: IssueComment[] = [];
      for (const c of commentNodes) {
        const text = clip(childText(c, "Comment") ?? "", ISSUE_COMMENT_MAX);
        if (!text.trim() || comments.length >= ISSUE_COMMENTS_MAX) continue;
        const date = isoOrUndefined(childText(c, "Date"));
        comments.push({ author: clip((childText(c, "Author") ?? "").trim(), ISSUE_ASSIGNEE_MAX) || "BCF", ...(date ? { date } : {}), text });
      }

      // Viewpoints: components and the first camera.
      const vp = viewpointFiles(markup, topic);
      snapshotsIgnored += vp.snapshots;
      const names = vp.files.length ? vp.files : ["viewpoint.bcfv"];
      const elements: IssueElement[] = [];
      let camera: IssueCamera | undefined;
      for (const n of names) {
        const safe = safeZipName(n);
        const path = safe ? `${folder}${safe}` : undefined;
        if (!path || !have.has(path)) {
          if (vp.files.length) warn(`${title}: viewpoint ${clip(n, 60)} is not in the file`);
          continue;
        }
        try {
          const vi = parseXmlSafe(z.read(path).toString("utf8"));
          for (const e of componentsOf(vi)) if (elements.length < BCF_LIMITS.maxElements && !elements.some((x) => sameElement(x, e))) elements.push(e);
          camera ??= cameraOf(vi);
        } catch (e) {
          warn(`${title}: viewpoint ${clip(n, 60)} could not be read (${e instanceof Error ? e.message : String(e)})`);
        }
      }
      topics.push({
        guid,
        title,
        description: clip(childText(topic, "Description") ?? "", ISSUE_DESCRIPTION_MAX),
        status,
        priority: mapPriority(childText(topic, "Priority")),
        labels,
        ...(assignee ? { assignee } : {}),
        ...(due && isIssueDueDate(due) ? { dueDate: due } : {}),
        ...(createdAt ? { createdAt } : {}),
        ...(createdBy ? { createdBy: clip(createdBy, ISSUE_ASSIGNEE_MAX) } : {}),
        comments,
        elements,
        ...(camera ? { camera } : {}),
      });
    }
    // Pictures inside the zip that no viewpoint named still count as ignored.
    const pictures = z.names.filter((n) => /\.(png|jpe?g)$/i.test(n)).length;
    snapshotsIgnored = Math.max(snapshotsIgnored, pictures);
    return { version, topics, skipped, snapshotsIgnored, warnings };
  } catch (e) {
    if (e instanceof BcfImportError) throw e;
    if (e instanceof ZipLimitError || e instanceof XmlError) throw new BcfImportError(e.message);
    throw e;
  }
}

export type { BcfImportResult };
