import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { APS_MAX_DOWNLOAD_BYTES, type ApsNode } from "@t3lab/protocol";
import { insideRoot } from "../tools/files.js";
import { ApsError, type ApsAuth } from "./auth.js";

/** Pages of 200 rows followed per listing (Data Management pages with links.next). */
const MAX_PAGES = 10;

interface JsonApiResource {
  type: string;
  id: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: { type?: string; id?: string } | null; meta?: { link?: { href?: string } } }>;
}
interface JsonApiDoc {
  data?: JsonApiResource | JsonApiResource[];
  included?: JsonApiResource[];
  links?: { next?: { href?: string } | string };
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const EXTENSION: Record<string, string> = {
  "hubs:autodesk.bim360:Account": "ACC / BIM 360",
  "hubs:autodesk.core:Hub": "Fusion Team",
  "hubs:autodesk.a360:PersonalHub": "Personal",
  "projects:autodesk.bim360:Project": "ACC / BIM 360",
  "projects:autodesk.core:Project": "Fusion Team",
};

/** File name safe on Windows: no path, no reserved characters, no trailing dots or spaces. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").trim();
  return clean && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? clean.slice(0, 200) : "download";
}

/** `urn:adsk.objects:os.object:<bucket>/<object>` → bucket and object key. */
export function parseStorageUrn(urn: string): { bucket: string; object: string } | undefined {
  const m = /^urn:adsk\.objects:os\.object:([^/]+)\/(.+)$/.exec(urn);
  return m ? { bucket: m[1]!, object: m[2]! } : undefined;
}

/**
 * Read-only Data Management browsing (hubs → projects → folders → items → versions) and the
 * download of one version into the project folder. Every call needs a signed-in user.
 */
export class ApsData {
  constructor(private readonly auth: ApsAuth) {}

  private async get(path: string, purpose: string, retried = false): Promise<JsonApiDoc> {
    const url = path.startsWith("http") ? path : `${this.auth.baseUrl}${path}`;
    // Only the APS host gets the token, also for a links.next that points elsewhere.
    if (new URL(url).origin !== new URL(this.auth.baseUrl).origin) throw new ApsError("internal", "Autodesk returned a link to another host; it was not followed.");
    const token = await this.auth.accessToken();
    const res = await this.auth.request("GET", url, purpose, { token });
    if (res.status === 401 && !retried) {
      this.auth.expire();
      return this.get(path, purpose, true);
    }
    if (res.status === 403) throw new ApsError("forbidden", "Autodesk refused access. For ACC, an account admin must add your APS app as a custom integration (Account Admin → Custom Integrations).");
    if (res.status === 404) throw new ApsError("not_found", "Autodesk did not find this hub, project, folder or file.");
    if (!res.ok) throw new ApsError("internal", `Autodesk answered HTTP ${res.status}.`);
    return (await res.json()) as JsonApiDoc;
  }

  /** All pages of a listing, data and included merged. */
  private async getAll(path: string, purpose: string): Promise<{ data: JsonApiResource[]; included: JsonApiResource[] }> {
    const data: JsonApiResource[] = [];
    const included: JsonApiResource[] = [];
    let next: string | undefined = path;
    for (let i = 0; i < MAX_PAGES && next; i++) {
      const doc = await this.get(next, purpose);
      data.push(...(Array.isArray(doc.data) ? doc.data : doc.data ? [doc.data] : []));
      included.push(...(doc.included ?? []));
      const n = doc.links?.next;
      next = typeof n === "string" ? n : n?.href;
    }
    return { data, included };
  }

  async hubs(): Promise<ApsNode[]> {
    const { data } = await this.getAll("/project/v1/hubs", "browse");
    return data.map((h) => ({ kind: "hub", id: h.id, name: str(h.attributes?.name) ?? h.id, hubId: h.id, ...ext(h) }));
  }

  async projects(hubId: string): Promise<ApsNode[]> {
    const { data } = await this.getAll(`/project/v1/hubs/${enc(hubId)}/projects?page%5Blimit%5D=200`, "browse");
    return data.map((p) => ({ kind: "project", id: p.id, name: str(p.attributes?.name) ?? p.id, hubId, projectId: p.id, ...ext(p) }));
  }

  async topFolders(hubId: string, projectId: string): Promise<ApsNode[]> {
    const { data } = await this.getAll(`/project/v1/hubs/${enc(hubId)}/projects/${enc(projectId)}/topFolders`, "browse");
    return data.map((f) => folderNode(f, hubId, projectId));
  }

  async contents(projectId: string, folderId: string, hubId?: string): Promise<ApsNode[]> {
    const { data, included } = await this.getAll(`/data/v1/projects/${enc(projectId)}/folders/${enc(folderId)}/contents?page%5Blimit%5D=200`, "browse");
    const byId = new Map(included.map((r) => [r.id, r]));
    return data.flatMap((r): ApsNode[] => {
      if (r.type === "folders") return [folderNode(r, hubId, projectId)];
      if (r.type !== "items") return [];
      const tip = byId.get(r.relationships?.tip?.data?.id ?? "");
      const v = tip ? versionNode(tip, hubId, projectId) : undefined;
      return [{ kind: "item", id: r.id, name: str(r.attributes?.displayName) ?? v?.name ?? r.id, projectId, ...(hubId ? { hubId } : {}), itemId: r.id, ...pick(v) }];
    });
  }

  async versions(projectId: string, itemId: string, hubId?: string): Promise<ApsNode[]> {
    const { data } = await this.getAll(`/data/v1/projects/${enc(projectId)}/items/${enc(itemId)}/versions`, "browse");
    return data.filter((r) => r.type === "versions").map((r) => ({ ...versionNode(r, hubId, projectId), itemId }));
  }

  /** Search a folder and its subfolders by file name (Data Management folder search). */
  async search(projectId: string, folderId: string, text: string): Promise<ApsNode[]> {
    const q = new URLSearchParams({ "filter[displayName]-contains": text });
    const { data } = await this.getAll(`/data/v1/projects/${enc(projectId)}/folders/${enc(folderId)}/search?${q.toString()}`, "browse");
    return data.filter((r) => r.type === "versions").map((r) => versionNode(r, undefined, projectId));
  }

  private async version(projectId: string, versionId: string): Promise<{ node: ApsNode; storage?: { bucket: string; object: string } }> {
    const doc = await this.get(`/data/v1/projects/${enc(projectId)}/versions/${enc(versionId)}`, "download");
    const r = Array.isArray(doc.data) ? doc.data[0] : doc.data;
    if (!r) throw new ApsError("not_found", "Autodesk did not find this version.");
    const urn = r.relationships?.storage?.data?.id;
    const storage = urn ? parseStorageUrn(urn) : undefined;
    return { node: versionNode(r, undefined, projectId), ...(storage ? { storage } : {}) };
  }

  /** Name, size and the target path in the project folder, for the confirm step. */
  async downloadInfo(projectId: string, versionId: string, rootFolder: string): Promise<{ name: string; size: number | null; target: string; exists: boolean }> {
    const { node } = await this.version(projectId, versionId);
    const target = join("aps", safeFileName(node.name));
    const exists = await stat(insideRoot(rootFolder, target)).then(() => true, () => false);
    return { name: node.name, size: node.size ?? null, target: target.split("\\").join("/"), exists };
  }

  /** Downloads one version into <project folder>/aps/<name> through a signed S3 URL. */
  async download(projectId: string, versionId: string, rootFolder: string, opts: { overwrite?: boolean; signal?: AbortSignal } = {}): Promise<{ path: string; size: number }> {
    const { node, storage } = await this.version(projectId, versionId);
    if (!storage) throw new ApsError("bad_request", "This version has no stored file to download (it may be a link or still processing).");
    const rel = join("aps", safeFileName(node.name));
    const file = insideRoot(rootFolder, rel);
    if (!opts.overwrite && (await stat(file).then(() => true, () => false))) throw new ApsError("bad_request", `${rel} already exists in the project folder.`);
    const signed = (await this.get(`/oss/v2/buckets/${enc(storage.bucket)}/objects/${enc(storage.object)}/signeds3download`, "download")) as unknown as { url?: string; size?: number };
    if (!signed.url) throw new ApsError("internal", "Autodesk gave no download address.");
    if ((signed.size ?? node.size ?? 0) > APS_MAX_DOWNLOAD_BYTES) throw new ApsError("bad_request", "The file is larger than 2 GB; download it with Autodesk Docs.");
    // The signed URL carries its own permission: no Authorization header to the storage host.
    const res = await this.auth.request("GET", signed.url, "download");
    if (!res.ok || !res.body) throw new ApsError("internal", `The file download failed (HTTP ${res.status}).`);
    await mkdir(dirname(file), { recursive: true });
    const part = `${file}.part`;
    let size = 0;
    const counter = new TransformCounter((n) => {
      size += n;
      if (size > APS_MAX_DOWNLOAD_BYTES) throw new ApsError("bad_request", "The file is larger than 2 GB.");
    });
    try {
      const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
      await (opts.signal ? pipeline(body, counter, createWriteStream(part), { signal: opts.signal }) : pipeline(body, counter, createWriteStream(part)));
      await rename(part, file);
    } catch (err) {
      await rm(part, { force: true });
      throw err instanceof ApsError ? err : new ApsError("internal", `The download stopped: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { path: rel.split("\\").join("/"), size };
  }
}

class TransformCounter extends Transform {
  constructor(private readonly onBytes: (n: number) => void) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    try {
      this.onBytes(chunk.length);
      cb(null, chunk);
    } catch (err) {
      cb(err as Error);
    }
  }
}

const enc = encodeURIComponent;

function ext(r: JsonApiResource): { extension?: string } {
  const t = str((r.attributes?.extension as { type?: unknown } | undefined)?.type);
  return t ? { extension: EXTENSION[t] ?? t } : {};
}

function folderNode(r: JsonApiResource, hubId: string | undefined, projectId: string): ApsNode {
  return { kind: "folder", id: r.id, name: str(r.attributes?.displayName) ?? str(r.attributes?.name) ?? r.id, projectId, ...(hubId ? { hubId } : {}), ...(str(r.attributes?.lastModifiedTime) ? { modified: str(r.attributes?.lastModifiedTime)! } : {}) };
}

function versionNode(r: JsonApiResource, hubId: string | undefined, projectId: string): ApsNode {
  const a = r.attributes ?? {};
  const name = str(a.displayName) ?? str(a.name) ?? r.id;
  const fileType = str(a.fileType) ?? (/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase());
  const derivative = r.relationships?.derivatives?.data?.id;
  const item = r.relationships?.item?.data?.id;
  return {
    kind: "version", id: r.id, name, projectId, ...(hubId ? { hubId } : {}),
    ...(fileType ? { fileType } : {}),
    ...(num(a.storageSize) !== undefined ? { size: num(a.storageSize)! } : {}),
    ...(num(a.versionNumber) !== undefined ? { versionNumber: num(a.versionNumber)! } : {}),
    ...(str(a.lastModifiedTime) ? { modified: str(a.lastModifiedTime)! } : {}),
    ...(str(a.lastModifiedUserName) ? { modifiedBy: str(a.lastModifiedUserName)! } : {}),
    ...(item ? { itemId: item } : {}),
    ...(derivative ? { derivativeUrn: derivative } : {}),
  };
}

/** The tip version's details shown on its item row. */
function pick(v: ApsNode | undefined): Partial<ApsNode> {
  if (!v) return {};
  const { fileType, size, versionNumber, modified, modifiedBy, derivativeUrn } = v;
  return { ...(fileType ? { fileType } : {}), ...(size !== undefined ? { size } : {}), ...(versionNumber !== undefined ? { versionNumber } : {}), ...(modified ? { modified } : {}), ...(modifiedBy ? { modifiedBy } : {}), ...(derivativeUrn ? { derivativeUrn } : {}), tipVersionId: v.id };
}
