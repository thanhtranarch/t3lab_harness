/**
 * The local IFC model: web-ifc (MPL-2.0) reads the file in WebAssembly, bundled with the app
 * (never fetched). This module knows nothing about three.js, so tests run it in Node.
 */
import type { IfcAPI } from "web-ifc";
import { t } from "../i18n";

export interface IfcTreeNode {
  expressID: number;
  /** IFC class, e.g. IfcWall. */
  type: string;
  name: string;
  guid?: string;
  children: IfcTreeNode[];
}

export interface IfcProperty {
  set: string;
  name: string;
  value: string;
}

/** One triangle mesh per element. web-ifc gives Y-up coordinates (IFC Z becomes Y), like three.js. */
export interface IfcMeshPart {
  expressID: number;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  color: [number, number, number, number];
  /** Column-major 4x4. */
  matrix: number[];
}

export interface IfcModel {
  schema: string;
  tree: IfcTreeNode;
  /** All elements with geometry, by express id. */
  elementCount: number;
  expressIdOf(guid: string): number | undefined;
  guidOf(expressID: number): string | undefined;
  /** IFC class of an element ("IfcWall"). */
  typeOf(expressID: number): string;
  /** Name, class, GlobalId and the property sets of one element. */
  properties(expressID: number): Promise<{ name: string; type: string; guid?: string; props: IfcProperty[] }>;
  meshes(): IfcMeshPart[];
  close(): void;
}

const val = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && "value" in (v as object)) return val((v as { value: unknown }).value);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
};

/** IFC booleans arrive as "T" / "F" enum strings. */
const show = (v: string) => (v === "T" ? "Yes" : v === "F" ? "No" : v);

let shared: Promise<IfcAPI> | undefined;

/**
 * Starts web-ifc once. In the browser `wasmUrl` is the bundled web-ifc.wasm (Vite `?url`);
 * in Node (tests) web-ifc finds its own file.
 */
export function ifcApi(wasmUrl?: string): Promise<IfcAPI> {
  shared ??= (async () => {
    const { IfcAPI } = await import("web-ifc");
    const api = new IfcAPI();
    // Single thread: no SharedArrayBuffer, so no cross-origin isolation headers are needed.
    await api.Init(wasmUrl ? (path: string) => (path.endsWith(".wasm") ? wasmUrl : path) : undefined, true);
    return api;
  })();
  return shared;
}

export async function openIfc(bytes: Uint8Array, opts: { wasmUrl?: string } = {}): Promise<IfcModel> {
  const api = await ifcApi(opts.wasmUrl);
  const id = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  if (id < 0) throw new Error(t("models.ifcOpenFail"));
  const schema = api.GetModelSchema(id);
  const guidById = new Map<number, string>();
  const idByGuid = new Map<string, number>();
  const line = (expressID: number) => {
    try {
      return api.GetLine(id, expressID) as Record<string, unknown> | undefined;
    } catch {
      return undefined;
    }
  };
  // One spelling for class names ("IfcWall"); the spatial tree mixes "IFCPROJECT" and "IfcSite".
  const typeName = (expressID: number): string => {
    try {
      return api.GetNameFromTypeCode(api.GetLineType(id, expressID));
    } catch {
      return "";
    }
  };
  const build = (n: { expressID: number; type: string; children: unknown[] }): IfcTreeNode => {
    const l = line(n.expressID);
    const guid = val(l?.GlobalId) || undefined;
    if (guid) {
      guidById.set(n.expressID, guid);
      idByGuid.set(guid, n.expressID);
    }
    const type = typeName(n.expressID) || n.type;
    return { expressID: n.expressID, type, name: val(l?.Name) || type, ...(guid ? { guid } : {}), children: (n.children as typeof n[]).map(build) };
  };
  const tree = build((await api.properties.getSpatialStructure(id, false)) as unknown as { expressID: number; type: string; children: unknown[] });

  let parts: IfcMeshPart[] | undefined;
  const meshes = (): IfcMeshPart[] => {
    if (parts) return parts;
    parts = [];
    api.StreamAllMeshes(id, (mesh) => {
      const g = mesh.geometries;
      for (let i = 0; i < g.size(); i++) {
        const pg = g.get(i);
        const geom = api.GetGeometry(id, pg.geometryExpressID);
        const v = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
        const idx = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize());
        const n = v.length / 6;
        const positions = new Float32Array(n * 3);
        const normals = new Float32Array(n * 3);
        for (let k = 0; k < n; k++) {
          positions.set(v.subarray(k * 6, k * 6 + 3), k * 3);
          normals.set(v.subarray(k * 6 + 3, k * 6 + 6), k * 3);
        }
        parts!.push({ expressID: mesh.expressID, positions, normals, indices: new Uint32Array(idx), color: [pg.color.x, pg.color.y, pg.color.z, pg.color.w], matrix: [...pg.flatTransformation] });
        geom.delete();
      }
      // Elements with geometry but outside the spatial tree still get a GlobalId mapping.
      if (!guidById.has(mesh.expressID)) {
        const guid = val(line(mesh.expressID)?.GlobalId);
        if (guid) {
          guidById.set(mesh.expressID, guid);
          idByGuid.set(guid, mesh.expressID);
        }
      }
    });
    return parts;
  };

  return {
    schema,
    tree,
    get elementCount() {
      return new Set(meshes().map((m) => m.expressID)).size;
    },
    expressIdOf: (guid) => idByGuid.get(guid),
    guidOf: (e) => guidById.get(e),
    typeOf: (e) => typeName(e),
    async properties(expressID) {
      const l = line(expressID);
      const type = typeName(expressID);
      const props: IfcProperty[] = [];
      for (const [k, v] of Object.entries(l ?? {})) {
        if (["expressID", "type", "OwnerHistory", "ObjectPlacement", "Representation"].includes(k)) continue;
        const s = val(v);
        if (s && typeof v === "object" && v !== null && "value" in v) props.push({ set: "Attributes", name: k, value: show(s) });
      }
      const sets = (await api.properties.getPropertySets(id, expressID, true)) as { Name?: unknown; HasProperties?: { Name?: unknown; NominalValue?: unknown }[]; Quantities?: { Name?: unknown; [k: string]: unknown }[] }[];
      for (const ps of sets) {
        const set = val(ps.Name) || "Properties";
        for (const p of ps.HasProperties ?? []) props.push({ set, name: val(p.Name), value: show(val(p.NominalValue)) });
        for (const q of ps.Quantities ?? []) {
          const qv = Object.entries(q).find(([k]) => /Value$/.test(k));
          props.push({ set, name: val(q.Name), value: qv ? val(qv[1]) : "" });
        }
      }
      const guid = guidById.get(expressID) ?? (val(l?.GlobalId) || undefined);
      return { name: val(l?.Name) || type, type, ...(guid ? { guid } : {}), props };
    },
    meshes,
    close: () => api.CloseModel(id),
  };
}

/** Depth-first list of tree nodes, for search and "select by GlobalId". */
export function flattenTree(n: IfcTreeNode, depth = 0, out: { node: IfcTreeNode; depth: number }[] = []): { node: IfcTreeNode; depth: number }[] {
  out.push({ node: n, depth });
  for (const c of n.children) flattenTree(c, depth + 1, out);
  return out;
}

/** The path of express ids from the root to a node, to open the tree there. */
export function pathTo(root: IfcTreeNode, expressID: number): number[] | undefined {
  if (root.expressID === expressID) return [expressID];
  for (const c of root.children) {
    const p = pathTo(c, expressID);
    if (p) return [root.expressID, ...p];
  }
  return undefined;
}
