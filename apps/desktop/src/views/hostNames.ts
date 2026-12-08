import type { ChangeSet, ChangeSetTarget } from "@t3lab/protocol";
import type { MessageKey } from "../i18n";

/**
 * How the review panel names a host program and what it changes (Appendix K, K.4): the program's
 * name, the word for one thing it changes (Revit and Archicad: element, Tekla: object, SketchUp and
 * AutoCAD: entity; AutoCAD's ids are entity handles), and the word for the open file. Names of
 * programs are not translated.
 */
export interface HostNames {
  app: string;
  /** Column header for the id column. */
  column: MessageKey;
  /** "{count} elements" and the like. */
  count: MessageKey;
  /** The plural noun alone, for sentences. */
  noun: MessageKey;
  /** model, drawing or project. */
  doc: MessageKey;
  /**
   * The host checks the document state with a fingerprint of the touched objects (K.3 rule 7), not
   * a change counter, so the panel says that only those objects are checked before Apply.
   */
  fingerprint: boolean;
}

const HOSTS: Record<Exclude<ChangeSetTarget, "files" | "issues">, HostNames> = {
  revit: { app: "Revit", column: "cs.element", count: "run.elements", noun: "cs.nounElements", doc: "cs.docModel", fingerprint: false },
  autocad: { app: "AutoCAD", column: "cs.entityHandle", count: "cs.entities", noun: "cs.nounEntities", doc: "cs.docDrawing", fingerprint: false },
  sketchup: { app: "SketchUp", column: "cs.entity", count: "cs.entities", noun: "cs.nounEntities", doc: "cs.docModel", fingerprint: false },
  archicad: { app: "Archicad", column: "cs.element", count: "run.elements", noun: "cs.nounElements", doc: "cs.docProject", fingerprint: true },
  tekla: { app: "Tekla Structures", column: "cs.object", count: "cs.objects", noun: "cs.nounObjects", doc: "cs.docModel", fingerprint: true },
};

export function hostNames(target: ChangeSetTarget): HostNames {
  return target === "files" || target === "issues" ? HOSTS.revit : HOSTS[target];
}

/**
 * A set whose rows are host-neutral (HostChangeItem): a host preview of any program but Revit. That
 * includes AutoCAD previews over the add-in's wire (K02: rows keyed by entity handle); an old AutoCAD
 * set of AutocadChangeItem rows (no preview) keeps its own panel.
 */
export function isHostSet(cs: Pick<ChangeSet, "target" | "items" | "preview">): boolean {
  if (cs.target === "files" || cs.target === "revit" || cs.target === "issues") return false;
  return cs.items.some((i) => i.kind === "host") || (!!cs.preview && !cs.items.some((i) => i.kind === "autocad"));
}
