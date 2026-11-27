import net from "node:net";
import { encodeFrame, FrameDecoder } from "../src/bridge/framing.js";

type Params = Record<string, unknown>;

/** A tiny drawing: title blocks with attributes, layers and some text. */
export interface FakeDrawing {
  title: string;
  path: string;
  layers: Record<string, { on: boolean; frozen: boolean; locked: boolean; entities: number }>;
  refs: Record<string, { block: string; layout: string; attributes: Record<string, string>; lockedLayer?: boolean }>;
  texts: { handle: string; kind: string; layout: string; layer: string; text: string }[];
  undoMarks: string[];
}

export function sampleDrawing(): FakeDrawing {
  return {
    title: "A-101.dwg",
    path: "C:\\Projects\\Tower\\A-101.dwg",
    layers: { "0": { on: true, frozen: false, locked: false, entities: 3 }, "A-WALL": { on: true, frozen: false, locked: false, entities: 120 }, "A-DOOR": { on: true, frozen: false, locked: false, entities: 14 }, "X-REF|A-GRID": { on: true, frozen: false, locked: false, entities: 0 } },
    refs: {
      "2F1": { block: "TB-A1", layout: "A-101", attributes: { SHEET_NO: "A-101", TITLE: "GROUND FLOOR PLAN", REV: "B" } },
      "3A0": { block: "TB-A1", layout: "A-102", attributes: { SHEET_NO: "A-102", TITLE: "first floor plan", REV: "A" } },
    },
    texts: [
      { handle: "4B2", kind: "MText", layout: "Model", layer: "A-ANNO", text: "FIRE RATED DOOR 60 MIN" },
      { handle: "4B3", kind: "Text", layout: "A-101", layer: "A-ANNO", text: "Door schedule" },
    ],
    undoMarks: [],
  };
}

/**
 * A fake T3Lab AutoCAD plug-in: says hello with app "AutoCAD" and answers the plug-in's
 * methods with the same rules as the C# Changes code: unknown handles, tags or layers and
 * protected layers are refused; a dry run changes nothing; apply skips a row whose value is
 * no longer the expected one and records one undo mark.
 */
export async function fakeAutocad(path: string, d: FakeDrawing, opts: { silent?: string[]; readOnly?: boolean } = {}) {
  const sock = net.connect(path);
  await new Promise((r) => sock.once("connect", r));
  const dec = new FrameDecoder();
  const seen: { method: string; params: Params }[] = [];
  const check = (op: Params): { target: string; objectType: string; objectName: string; field: string; before: string } => {
    if (op.kind === "setAttribute") {
      const r = d.refs[String(op.handle)];
      if (!r) throw new Error(`No block reference with handle ${String(op.handle)}.`);
      const tag = String(op.tag).toUpperCase();
      if (!(tag in r.attributes)) throw new Error(`${r.block} has no attribute ${tag}.`);
      return { target: String(op.handle), objectType: "Block reference", objectName: r.block, field: tag, before: r.attributes[tag]! };
    }
    const name = String(op.name);
    if (!(name in d.layers)) throw new Error(`No layer ${name}.`);
    if (name === "0" || name.includes("|")) throw new Error(`Layer ${name} cannot be renamed.`);
    if (String(op.newName) in d.layers) throw new Error(`A layer named ${String(op.newName)} already exists.`);
    return { target: name, objectType: "Layer", objectName: name, field: "Name", before: name };
  };
  const set = (op: Params) => {
    if (op.kind === "setAttribute") d.refs[String(op.handle)]!.attributes[String(op.tag).toUpperCase()] = String(op.value);
    else {
      d.layers[String(op.newName)] = d.layers[String(op.name)]!;
      delete d.layers[String(op.name)];
    }
  };
  const after = (op: Params) => (op.kind === "setAttribute" ? String(op.value) : String(op.newName));
  const answers: Record<string, (p: Params) => unknown> = {
    "document.info": () => ({ title: d.title, path: d.path, version: "AC1032", units: "Millimeters", layout: "Model", layers: Object.keys(d.layers).length, blocks: 1, layouts: 2, xrefs: 1, entities: 137 }),
    "layers.list": () => ({ items: Object.entries(d.layers).map(([name, l]) => ({ name, ...l, plot: true, color: 7, linetype: "Continuous", current: name === "0" })) }),
    "blocks.list": (p) => ({ items: [{ name: "TB-A1", references: 2, attributes: "SHEET_NO, TITLE, REV", dynamic: false }, ...(p.withAttributes ? [] : [{ name: "DOOR-900", references: 14, attributes: "", dynamic: true }])] }),
    "attributes.query": (p) => {
      const items = Object.entries(d.refs)
        .filter(([, r]) => (!p.block || r.block.toLowerCase() === String(p.block).toLowerCase()) && (!p.layout || r.layout === p.layout))
        .map(([handle, r]) => ({ handle, block: r.block, layout: r.layout, attributes: { ...r.attributes } }));
      return { total: items.length, items: items.slice(Number(p.offset ?? 0), Number(p.offset ?? 0) + Number(p.limit ?? 100)) };
    },
    "text.search": (p) => {
      const q = String(p.query);
      const re = p.regex ? new RegExp(q, p.matchCase ? "" : "i") : undefined;
      const hit = (t: string) => (re ? re.test(t) : p.matchCase ? t.includes(q) : t.toLowerCase().includes(q.toLowerCase()));
      const fromAttrs = Object.entries(d.refs).flatMap(([handle, r]) => Object.entries(r.attributes).map(([tag, text]) => ({ handle, kind: "Attribute", layout: r.layout, layer: "TB", block: r.block, tag, text })));
      const items = [...d.texts, ...fromAttrs].filter((t) => hit(t.text));
      return { total: items.length, items };
    },
    "layouts.list": () => ({ items: [{ name: "Model", tabOrder: 0, current: true, device: "", paper: "", viewports: 0, entities: 120 }, { name: "A-101", tabOrder: 1, device: "DWG To PDF.pc3", paper: "ISO A1", viewports: 1, entities: 9 }] }),
    "xrefs.list": () => ({ items: [{ name: "A-GRID", status: "Resolved", type: "Overlay", path: "..\\xref\\A-GRID.dwg", foundPath: "C:\\Projects\\Tower\\xref\\A-GRID.dwg", nested: false }] }),
    "entities.count": (p) => ({ total: 137, items: p.by === "layer" ? Object.entries(d.layers).map(([layer, l]) => ({ layer, count: l.entities })) : [{ type: "Line", count: 100 }, { type: "BlockReference", count: 16 }, { type: "MText", count: 21 }] }),
    "changes.preview": (p) => ({
      document: { title: d.title, path: d.path },
      rows: (p.ops as Params[]).map((op, index) => {
        try {
          const c = check(op);
          return { index, ok: true, ...c, after: after(op), warnings: op.kind === "renameLayer" ? [] : [] };
        } catch (err) {
          return { index, ok: false, error: (err as Error).message };
        }
      }),
    }),
    "changes.apply": (p) => {
      if (typeof p.notAfter === "number" && Date.now() > p.notAfter) throw new Error("The request came too late; nothing was changed.");
      const rows = (p.ops as Params[]).map((op, index) => {
        try {
          const c = check(op);
          if (op.expected !== undefined && op.expected !== null && c.before !== op.expected) return { index, status: "conflict" };
          set(op);
          return { index, status: "applied", after: after(op) };
        } catch (err) {
          return { index, status: "failed", message: (err as Error).message };
        }
      });
      d.undoMarks.push(String(p.label));
      return { rows, undoName: String(p.label) };
    },
  };
  sock.on("data", (chunk) => {
    for (const m of dec.push(chunk) as { id?: number; method?: string; params?: Params }[]) {
      if (m.id === undefined || !m.method) continue;
      seen.push({ method: m.method, params: m.params ?? {} });
      if (opts.silent?.includes(m.method)) continue;
      const fn = answers[m.method];
      let reply: unknown;
      try {
        reply = fn ? { id: m.id, result: fn(m.params ?? {}) } : { id: m.id, error: { message: `No handler for ${m.method}` } };
      } catch (err) {
        reply = { id: m.id, error: { message: (err as Error).message } };
      }
      sock.write(encodeFrame(reply));
    }
  });
  sock.write(encodeFrame({ type: "hello", app: "AutoCAD", version: "2026", pid: 5151, addinVersion: "0.1.0", document: { title: d.title, path: d.path }, documents: [{ title: d.title, path: d.path, readOnly: !!opts.readOnly, active: true }] }));
  return { sock, seen };
}
