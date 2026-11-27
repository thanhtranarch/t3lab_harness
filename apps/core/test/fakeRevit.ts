import net from "node:net";
import { batchDialogAnswer, type BatchDialog } from "@t3lab/protocol";
import { encodeFrame, FrameDecoder } from "../src/bridge/framing.js";

type Params = Record<string, unknown>;

/** A fake T3Lab add-in: says hello like Revit, then answers requests from `answers`. */
export async function fakeRevit(path: string, doc: string, answers: Record<string, (p: Params) => unknown>, opts: { silent?: string[] } = {}) {
  const sock = net.connect(path);
  await new Promise((r) => sock.once("connect", r));
  const dec = new FrameDecoder();
  const seen: { method: string; params: Params }[] = [];
  sock.on("data", (chunk) => {
    for (const m of dec.push(chunk) as { id?: number; method?: string; params?: Params }[]) {
      if (m.id === undefined || !m.method) continue;
      seen.push({ method: m.method, params: m.params ?? {} });
      if (opts.silent?.includes(m.method)) continue; // simulate a busy Revit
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
  sock.write(encodeFrame({ type: "hello", app: "Revit", version: "2025", pid: 4242, addinVersion: "0.1.0", document: { title: doc, path: `C:\\Projects\\${doc}.rvt` } }));
  return { sock, seen, setDocument: (title: string) => sock.write(encodeFrame({ type: "document", document: { title } })) };
}

interface FakeParam {
  value: string | null;
  readOnly?: boolean;
  /** A warning Revit raises when this parameter changes. */
  warning?: string;
}
export interface FakeElement {
  category: string;
  name: string;
  params: Record<string, FakeParam>;
  /** Revit's UniqueId (elements.values), and an IfcGUID parameter value when the model has one. */
  uniqueId?: string;
  ifcGuid?: string;
}

/**
 * A tiny Revit model behind changes.preview / changes.apply / selection.set, with the
 * same rules as Changes.cs: unknown or read-only parameters are refused, a dry run leaves
 * the model as it was, apply skips a row whose value is no longer the expected one.
 */
export function fakeModel(elements: Record<number, FakeElement>, doc = "Riverside-ARC") {
  const field = (op: Params) => (op.kind === "rename" ? (op.field === "number" ? "Sheet Number" : "Sheet Name") : String(op.parameter));
  const target = (op: Params) => {
    const e = elements[Number(op.elementId)];
    if (!e) throw new Error(`No element with id ${String(op.elementId)}.`);
    const name = field(op);
    const p = e.params[name];
    if (!p) throw new Error(`No parameter "${name}" on this element.`);
    if (p.readOnly) throw new Error(`"${name}" is read-only.`);
    return { e, p, name };
  };
  const answers = {
    "changes.preview": (prm: Params) => ({
      document: { title: doc, path: `C:\\Projects\\${doc}.rvt` },
      rows: (prm.ops as Params[]).map((op, index) => {
        try {
          const { e, p, name } = target(op);
          const after = op.value === null ? null : String(op.value);
          if (after === p.value) return { index, ok: false, elementId: op.elementId, error: "It already has this value." };
          return { index, ok: true, elementId: op.elementId, category: e.category, elementName: e.name, parameter: name, before: p.value, after, beforeRaw: p.value, warnings: p.warning ? [p.warning] : [] };
        } catch (err) {
          return { index, ok: false, elementId: op.elementId, error: (err as Error).message };
        }
      }),
    }),
    "changes.apply": (prm: Params) => {
      if (Number(prm.notAfter) < Date.now()) throw new Error("Revit was busy for too long, so these changes were not applied.");
      let applied = 0;
      const rows = (prm.ops as Params[]).map((op, index) => {
        try {
          const { p } = target(op);
          if (p.value !== op.expected) return { index, status: "conflict", message: `The value in the model is now "${p.value}".` };
          p.value = op.value === null ? null : String(op.value);
          applied++;
          return { index, status: "applied", after: p.value, warnings: p.warning ? [p.warning] : [] };
        } catch (err) {
          return { index, status: "failed", message: (err as Error).message };
        }
      });
      return { rows, applied, undoName: applied ? prm.label : null };
    },
    "selection.set": (prm: Params) => ({ selected: (prm.ids as number[]).filter((id) => elements[id]).length, missing: (prm.ids as number[]).filter((id) => !elements[id]) }),
  };
  return { elements, answers, doc };
}

export const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
};

/* ---------- a Revit window with many documents, and closed files for batch runs ---------- */

export interface FakeDoc {
  title: string;
  path?: string;
  workshared?: boolean;
  readOnly?: boolean;
  family?: boolean;
  /** A linked model: open in Revit, but not reported and never written. */
  linked?: boolean;
  active?: boolean;
  /** A workshared document opened detached from its central model. */
  detached?: boolean;
  /** Has unsaved changes. */
  modified?: boolean;
  elements: Record<number, FakeElement>;
  warnings?: { text: string; count: number }[];
}

/** A closed .rvt file on disk, as the add-in sees it through BasicFileInfo and when it opens it. */
export interface FakeFile {
  /** Revit version it was saved in. */
  format: string;
  workshared?: boolean;
  central?: boolean;
  elements: Record<number, FakeElement>;
  warnings?: { text: string; count: number }[];
  /** batch.open throws this. */
  fail?: string;
  /** batch.open never answers (a stuck Revit). */
  hang?: boolean;
  /**
   * Revit dialogs and failure messages this file raises, answered like BatchDialogs.cs does
   * (batchDialogAnswer). "open": while it opens (a cancelled one makes batch.open fail, as
   * OpenDocumentFile throws then); "run": during changes.apply (a cancelled one rolls the
   * transaction back: no row is applied); "save": while batch.close saves.
   */
  dialogs?: FakeDialog[];
}

export interface FakeDialog {
  id: string;
  kind?: "dialog" | "failure";
  text: string;
  severity?: "warning" | "error";
  deletesElements?: boolean;
  stage?: "open" | "run" | "save";
}

const clone = <T>(v: T): T => structuredClone(v);

/**
 * A fake add-in for one Revit window with several open documents (the same rules as
 * Methods.cs and Changes.cs: a `document` param picks a document by path, file name or title,
 * linked / read-only / family documents refuse writes, selection works in the active document
 * only) and closed files that batch.open opens in the background as "batch:<n>" handles.
 */
export async function fakeRevitApp(path: string, init: { version?: string; docs: FakeDoc[]; files?: Record<string, FakeFile>; silent?: string[] }) {
  const version = init.version ?? "2025";
  const docs = init.docs;
  const files = init.files ?? {};
  const background = new Map<string, { path: string; doc: FakeDoc }>();
  const saved: { from: string; mode: "copy" | "inPlace" | "applyToCopy" | "newCentral"; to: string; elements: Record<number, FakeElement> }[] = [];
  /** The dialog log per file path, handed over (and cleared) by batch.dialogs. */
  const dialogLog = new Map<string, BatchDialog[]>();
  /** Shows the file's dialogs of one stage; true when one was cancelled. */
  const raise = (path: string, stage: "open" | "run" | "save"): BatchDialog | undefined => {
    let cancelled: BatchDialog | undefined;
    for (const d of files[path]?.dialogs ?? []) {
      if ((d.stage ?? "open") !== stage) continue;
      const kind = d.kind ?? "dialog";
      const entry: BatchDialog = { id: d.id, kind, text: d.text, stage, ...batchDialogAnswer({ id: d.id, kind, ...(d.severity ? { severity: d.severity } : {}), ...(d.deletesElements ? { deletesElements: true } : {}) }) };
      const log = dialogLog.get(path) ?? [];
      log.push(entry);
      dialogLog.set(path, log);
      if (entry.outcome === "cancelled") cancelled ??= entry;
    }
    return cancelled;
  };
  const pathOfHandle = (h: unknown) => (typeof h === "string" ? background.get(h)?.path : undefined);
  let nextHandle = 1;
  const listed = () => docs.filter((d) => !d.linked).map((d) => ({ title: d.title, path: d.path ?? "", workshared: !!d.workshared, readOnly: !!d.readOnly, family: !!d.family, active: !!d.active }));
  const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();

  const resolve = (p: Params): FakeDoc => {
    const name = typeof p.document === "string" ? p.document : undefined;
    if (!name) {
      const a = docs.find((d) => d.active);
      if (!a) throw new Error("No document is open in Revit.");
      return a;
    }
    const bg = background.get(name);
    if (bg) return bg.doc;
    const d = docs.find((x) => (x.path && norm(x.path) === norm(name)) || x.title === name);
    if (!d) throw new Error(`The document "${name}" is not open in this Revit window. Open documents: ${listed().map((x) => x.title).join(", ")}.`);
    return d;
  };
  const writable = (d: FakeDoc) => {
    if (d.linked) throw new Error(`"${d.title}" is a linked model. Open it on its own in Revit to change it. Nothing was changed.`);
    if (d.readOnly) throw new Error(`The document "${d.title}" is read-only in Revit. Nothing was changed.`);
    if (d.family) throw new Error(`"${d.title}" is a family document. These changes are for project documents. Nothing was changed.`);
  };
  const field = (e: FakeElement, op: Params) => (op.kind === "rename" ? (op.field === "number" ? "Sheet Number" : e.category === "Views" ? "View Name" : "Sheet Name") : String(op.parameter));
  const target = (d: FakeDoc, op: Params) => {
    const e = d.elements[Number(op.elementId)];
    if (!e) throw new Error(`No element with id ${String(op.elementId)}.`);
    const name = field(e, op);
    const p = e.params[name];
    if (!p) throw new Error(`No parameter "${name}" on this element.`);
    if (p.readOnly) throw new Error(`"${name}" is read-only.`);
    return { e, p, name };
  };
  const byCategory = (d: FakeDoc, cat: string) => Object.entries(d.elements).filter(([, e]) => e.category === cat).map(([id, e]) => ({ id: Number(id), e }));
  const page = <T>(items: T[], p: Params) => {
    const offset = Number(p.offset ?? 0), limit = Number(p.limit ?? 100);
    return { total: items.length, items: items.slice(offset, offset + limit) };
  };
  const pv = (e: FakeElement, n: string) => e.params[n]?.value ?? null;
  /** Like Inspect.cs: elements of the categories (OST_Sheets = Sheets, OST_Views = Views) or the ids, with names and values. */
  const inspect = (d: FakeDoc, q: Params) => {
    const cats = ((q.categories as string[] | undefined) ?? []).map((c) => c.replace(/^OST_/, ""));
    const ids = q.ids as number[] | undefined;
    if (!cats.length && !ids) throw new Error("categories or ids are required");
    for (const c of cats) if (!Object.values(d.elements).some((e) => e.category === c) && !["Sheets", "Views"].includes(c)) throw new Error(`No category "${c}".`);
    return Object.entries(d.elements)
      .filter(([id, e]) => (!cats.length || cats.includes(e.category)) && (!ids || ids.includes(Number(id))))
      .map(([id, e]) => ({
        id: Number(id), category: e.category,
        name: e.category === "Sheets" ? pv(e, "Sheet Name") : e.category === "Views" ? pv(e, "View Name") : e.name,
        ...(e.category === "Sheets" ? { number: pv(e, "Sheet Number") } : {}),
        uniqueId: e.uniqueId ?? null, ifcGuid: e.ifcGuid ?? null,
        values: Object.fromEntries(((q.parameters as string[] | undefined) ?? []).map((n) => [n, pv(e, n)])),
      }));
  };

  const answers: Record<string, (p: Params) => unknown> = {
    "document.info": (p) => {
      const d = resolve(p);
      return { title: d.title, path: d.path ?? "", workshared: !!d.workshared };
    },
    "levels.list": (p) => ({ items: byCategory(resolve(p), "Levels").map(({ id, e }) => ({ id, name: e.name, elevationMm: Number(pv(e, "Elevation") ?? 0) })) }),
    "categories.list": (p) => {
      const counts = new Map<string, number>();
      for (const e of Object.values(resolve(p).elements)) if (!["Sheets", "Views", "Levels"].includes(e.category)) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
      return { items: [...counts].map(([name, count]) => ({ name, builtIn: `OST_${name}`, count })) };
    },
    "warnings.list": (p) => {
      const w = resolve(p).warnings ?? [];
      return { total: w.reduce((n, x) => n + x.count, 0), items: w.map((x) => ({ count: x.count, text: x.text, elements: "" })) };
    },
    "sheets.list": (p) => page(byCategory(resolve(p), "Sheets").map(({ id, e }) => ({ id, number: pv(e, "Sheet Number"), name: pv(e, "Sheet Name") })), p),
    "views.list": (p) => page(byCategory(resolve(p), "Views").map(({ id, e }) => ({ id, name: pv(e, "View Name"), viewType: "FloorPlan" })), p),
    "elements.query": (p) => {
      const names = (p.parameters as string[] | undefined) ?? [];
      return page(byCategory(resolve(p), String(p.category)).map(({ id, e }) => ({ id, family: e.category, type: e.name, level: null, params: Object.fromEntries(names.map((n) => [n, pv(e, n)])) })), p);
    },
    "changes.preview": (p) => {
      const d = resolve(p);
      writable(d);
      return {
        document: { title: d.title, path: d.path ?? "" },
        rows: (p.ops as Params[]).map((op, index) => {
          try {
            const { e, p: prm, name } = target(d, op);
            const after = op.value === null ? null : String(op.value);
            if (after === prm.value) return { index, ok: false, elementId: op.elementId, error: "It already has this value." };
            return { index, ok: true, elementId: op.elementId, category: e.category, elementName: e.name, parameter: name, before: prm.value, after, beforeRaw: prm.value, warnings: prm.warning ? [prm.warning] : [], ...(e.uniqueId ? { uniqueId: e.uniqueId } : {}), ...(e.ifcGuid ? { ifcGuid: e.ifcGuid } : {}) };
          } catch (err) {
            return { index, ok: false, elementId: op.elementId, error: (err as Error).message };
          }
        }),
      };
    },
    "changes.apply": (p) => {
      if (Number(p.notAfter) < Date.now()) throw new Error("Revit was busy for too long, so these changes were not applied.");
      const d = resolve(p);
      writable(d);
      const bgPath = pathOfHandle(p.document);
      // A failure the add-in cancels rolls the whole transaction back.
      const rolledBack = bgPath ? raise(bgPath, "run") : undefined;
      if (rolledBack) return { rows: (p.ops as Params[]).map((_, index) => ({ index, status: "failed", message: rolledBack.text })), applied: 0, undoName: null };
      let applied = 0;
      const rows = (p.ops as Params[]).map((op, index) => {
        try {
          const { p: prm } = target(d, op);
          if (prm.value !== op.expected) return { index, status: "conflict", message: `The value in the model is now "${prm.value}".` };
          prm.value = op.value === null ? null : String(op.value);
          applied++;
          // A change that raises a Revit warning leaves it in the model's warning list.
          if (prm.warning) (d.warnings ??= []).push({ text: prm.warning, count: 1 });
          return { index, status: "applied", after: prm.value, warnings: prm.warning ? [prm.warning] : [] };
        } catch (err) {
          return { index, status: "failed", message: (err as Error).message };
        }
      });
      return { rows, applied, undoName: applied ? p.label : null };
    },
    "elements.values": (p) => {
      const items = inspect(resolve(p), p);
      return { items, total: items.length };
    },
    /** Like Changes.ApplyToCopy: the open document stays as it is; a copy gets the changes, is checked, saved and closed. */
    "changes.applyToCopy": (p) => {
      if (Number(p.notAfter) < Date.now()) throw new Error("Revit was busy for too long, so no copy was made.");
      const d = resolve(p);
      writable(d);
      if (d.workshared && !d.detached) throw new Error(`"${d.title}" is workshared. A copy of a local or central file still belongs to its central model, so Apply to a copy is refused for it. Open the model detached (Open → Detach from Central), save it, and try again. Nothing was changed.`);
      if (!d.path) throw new Error(`"${d.title}" was never saved, so there is no file to copy.`);
      if (d.modified) throw new Error(`"${d.title}" has unsaved changes. The copy is made from the file on disk, so save the document first. Nothing was changed.`);
      const to = String(p.path);
      if (saved.some((s) => s.to === to)) throw new Error(`${to} already exists. Nothing was overwritten.`);
      const copy: FakeDoc = { title: d.title, path: to, elements: clone(d.elements), warnings: clone(d.warnings ?? []) };
      const before = (copy.warnings ?? []).reduce((n, w) => n + w.count, 0);
      let applied = 0;
      const rows = (p.ops as Params[]).map((op, index) => {
        try {
          const { p: prm } = target(copy, op);
          if (prm.value !== op.expected) return { index, status: "conflict", message: `The value in the model is now "${prm.value}".` };
          prm.value = op.value === null ? null : String(op.value);
          applied++;
          if (prm.warning) copy.warnings!.push({ text: prm.warning, count: 1 });
          return { index, status: "applied", after: prm.value, warnings: prm.warning ? [prm.warning] : [] };
        } catch (err) {
          return { index, status: "failed", message: (err as Error).message };
        }
      });
      const after = copy.warnings!.reduce((n, w) => n + w.count, 0);
      const inspected: Record<string, unknown> = {};
      for (const q of (p.inspect as Params[] | undefined) ?? []) {
        try {
          inspected[String(q.key)] = inspect(copy, q);
        } catch (err) {
          inspected[String(q.key)] = { error: (err as Error).message };
        }
      }
      if (applied) saved.push({ from: d.path, mode: "applyToCopy", to, elements: copy.elements });
      return { rows, savedTo: applied ? to : null, inspected, ...(p.warnings ? { warningsBefore: before, warningsAfter: after } : {}) };
    },
    "selection.set": (p) => {
      const d = resolve(p);
      if (!d.active) throw new Error(`"${d.title}" is not the active document.`);
      return { selected: (p.ids as number[]).filter((id) => d.elements[id]).length, missing: (p.ids as number[]).filter((id) => !d.elements[id]) };
    },
    "batch.inspect": (p) => {
      const f = files[String(p.path)];
      if (!f) throw new Error(`No file at ${String(p.path)}`);
      return { format: f.format, workshared: !!f.workshared, central: !!f.central, currentVersion: f.format === version, laterVersion: Number(f.format) > Number(version) };
    },
    "batch.open": (p) => {
      const f = files[String(p.path)]!;
      if (f.fail) throw new Error(f.fail);
      // Like Batch.cs: a workshared file opens only detached (worksets kept), for checks and writes.
      if (f.workshared && !p.detach) throw new Error("A workshared model opens for a batch only detached from its central model.");
      if (f.format !== version && !p.allowUpgrade) throw new Error("Opening it would upgrade it.");
      const cancelled = raise(String(p.path), "open");
      if (cancelled) throw new Error(`Revit showed ${cancelled.id}: ${cancelled.text}. It was cancelled, so the file did not open.`);
      const handle = `batch:${nextHandle++}`;
      const title = String(p.path).split(/[\\/]/).pop()!.replace(/\.rvt$/i, "");
      background.set(handle, { path: String(p.path), doc: { title, path: String(p.path), workshared: !!f.workshared, ...(f.workshared ? { detached: true } : {}), elements: clone(f.elements), ...(f.warnings ? { warnings: f.warnings } : {}) } });
      return { handle, title };
    },
    "batch.dialogs": (p) => {
      const path = String(p.path);
      const out = dialogLog.get(path) ?? [];
      dialogLog.delete(path);
      return { dialogs: out };
    },
    "batch.close": (p) => {
      const bg = background.get(String(p.handle));
      if (!bg) throw new Error("Not open");
      background.delete(String(p.handle));
      if ((p.save === "copy" || p.save === "inPlace") && raise(bg.path, "save")) throw new Error("A dialog while saving was cancelled, so the file was not saved.");
      if (p.save === "copy" && bg.doc.workshared) {
        // Like Batch.cs: SaveAs with WorksharingSaveAsOptions.SaveAsCentral = true, from the detached document only.
        if (!bg.doc.detached) throw new Error("A workshared model is saved by a batch only as a new central model from a detached copy.");
        if (!p.asCentral) throw new Error("A detached workshared model must be saved as a new central model.");
        saved.push({ from: bg.path, mode: "newCentral", to: String(p.path), elements: bg.doc.elements });
        return { savedTo: p.path, savedAs: "newCentral" };
      }
      if (p.save === "copy") {
        saved.push({ from: bg.path, mode: "copy", to: String(p.path), elements: bg.doc.elements });
        return { savedTo: p.path, savedAs: "copy" };
      }
      if (p.save === "inPlace" && bg.doc.workshared) throw new Error("A workshared model is never saved in place by a batch.");
      if (p.save === "inPlace") {
        files[bg.path]!.elements = bg.doc.elements;
        saved.push({ from: bg.path, mode: "inPlace", to: bg.path, elements: bg.doc.elements });
        return { savedTo: bg.path };
      }
      return {};
    },
    "batch.closeAll": () => {
      const n = background.size;
      background.clear();
      return { closed: n };
    },
  };

  const sock = net.connect(path);
  await new Promise((r) => sock.once("connect", r));
  const dec = new FrameDecoder();
  const seen: { method: string; params: Params }[] = [];
  sock.on("data", (chunk) => {
    for (const m of dec.push(chunk) as { id?: number; method?: string; params?: Params }[]) {
      if (m.id === undefined || !m.method) continue;
      seen.push({ method: m.method, params: m.params ?? {} });
      if (init.silent?.includes(m.method)) continue;
      if (m.method === "batch.open" && files[String(m.params?.path)]?.hang) continue;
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
  const announce = () => sock.write(encodeFrame({ type: "documents", documents: listed() }));
  const a = docs.find((d) => d.active);
  sock.write(encodeFrame({ type: "hello", app: "Revit", version, pid: 4243, addinVersion: "0.2.0", document: a ? { title: a.title, path: a.path ?? "" } : null, documents: listed() }));
  return {
    sock, seen, docs, files, saved, background,
    methods: () => seen.map((s) => s.method),
    /** The user switches to another open document. */
    activate(title: string) {
      for (const d of docs) d.active = d.title === title;
      announce();
    },
    /** The user closes a document. */
    close(title: string) {
      const i = docs.findIndex((d) => d.title === title);
      if (i >= 0) docs.splice(i, 1);
      announce();
    },
  };
}
