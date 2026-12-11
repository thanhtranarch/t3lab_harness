import type { HostAddinInstance, HostAddinStatus, McpCatalogItem } from "@t3lab/protocol";

/**
 * The first-run setup (proposal 37): four steps in the sidebar, the current one in the main pane.
 * Everything here is pure (tested in setupSteps.test.ts); WelcomeView.tsx holds the state.
 */

export const SETUP_STEPS = ["ai", "apps", "project", "start"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** What is already set up, per step (Start has nothing to set up). */
export type StepsDone = Record<Exclude<SetupStep, "start">, boolean>;

/** The step after this one; Start is the last. */
export function nextStep(step: SetupStep): SetupStep {
  const i = SETUP_STEPS.indexOf(step);
  return SETUP_STEPS[Math.min(i + 1, SETUP_STEPS.length - 1)]!;
}

/** The step before this one; AI is the first. */
export function prevStep(step: SetupStep): SetupStep {
  const i = SETUP_STEPS.indexOf(step);
  return SETUP_STEPS[Math.max(i - 1, 0)]!;
}

/** Where the setup opens: the first step that is not set up yet, else Start (the screen opened again from Settings). */
export function firstOpenStep(done: StepsDone): SetupStep {
  return SETUP_STEPS.find((s) => s !== "start" && !done[s]) ?? "start";
}

/** How a step shows in the sidebar: its number, or a check once it is set up. */
export type StepMark = { kind: "done" } | { kind: "number"; n: number };

export function stepMark(step: SetupStep, done: StepsDone): StepMark {
  if (step !== "start" && done[step]) return { kind: "done" };
  return { kind: "number", n: SETUP_STEPS.indexOf(step) + 1 };
}

/* ---- Design apps ---------------------------------------------------------------------------- */

/** The design apps T3Lab connects to, in the order they are listed. */
export const DESIGN_APPS = ["revit", "autocad", "sketchup", "archicad", "tekla"] as const;
export type DesignAppId = (typeof DESIGN_APPS)[number];

/** AutoCAD reports its release number ("R25.0s (LMS Tech)"), not its year. */
const AUTOCAD_RELEASE: Record<string, string> = {
  "22.0": "2018", "23.0": "2019", "23.1": "2020", "24.0": "2021", "24.1": "2022", "24.2": "2023", "24.3": "2024", "25.0": "2025", "25.1": "2026", "25.2": "2027",
};

/**
 * The year of the program a running add-in answers from, as people name it: "2026 (26.0.4.409)" is
 * 2026, AutoCAD's "R25.0s" is 2025. Anything else keeps its first word; nothing for no version.
 */
export function hostYear(hostVersion: string | undefined): string | undefined {
  const v = hostVersion?.trim();
  if (!v) return undefined;
  const year = /\b(20\d\d)\b/.exec(v);
  if (year) return year[1];
  const release = /^R(\d+\.\d)/i.exec(v);
  if (release && AUTOCAD_RELEASE[release[1]!]) return AUTOCAD_RELEASE[release[1]!];
  return v.split(/\s+/)[0];
}

/** The versions answering now, each once, in order: ["2024", "2025"]. Windows whose add-in is too old do not count. */
export function answeringVersions(running: Pick<HostAddinInstance, "hostVersion" | "supported">[]): string[] {
  const years = running.filter((r) => r.supported).map((r) => hostYear(r.hostVersion)).filter((y): y is string => !!y);
  return [...new Set(years)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/**
 * One design app in the setup, in a few states:
 * - `answering`: open now and connected (`versions` names them, when the program says);
 * - `waiting`: set up; it answers once the program is open (add-in installed, or bridge connected);
 * - `checking`: set up, the running windows are not checked yet;
 * - `update`: a running add-in is too old: Connections says what to do;
 * - `connect`: Connect all installs the add-in or connects the bridge;
 * - `missing`: not on this PC (a bridge that is not installed): set it up in Connections;
 * - `planned`: no release yet; `unavailable`: not here (Windows only, the IT policy, or `detail`).
 */
export type DesignAppState = "answering" | "waiting" | "checking" | "update" | "connect" | "missing" | "planned" | "unavailable";

export interface DesignAppLine {
  /** The add-in id ("revit") or the catalogue id ("t3lab-sketchup"): what the install or connect call takes. */
  id: string;
  app: DesignAppId;
  /** Revit and AutoCAD come with a T3Lab add-in; the others are MCP bridges from the catalogue. */
  kind: "addin" | "bridge";
  /** The name as the program calls itself. */
  name: string;
  state: DesignAppState;
  /** `answering`: the versions open now. */
  versions: string[];
  /** Windows answering now (also when they do not say their version). */
  count: number;
  /** Why it is not available here, in the Core's words. */
  detail?: string;
}

/** "t3lab-sketchup" → "sketchup"; anything that is not one of ours → undefined. */
export function catalogApp(id: string): DesignAppId | undefined {
  const app = id.replace(/^t3lab-/, "");
  return (DESIGN_APPS as readonly string[]).includes(app) ? (app as DesignAppId) : undefined;
}

const BRIDGE_NAME: Record<DesignAppId, string> = { revit: "Revit", autocad: "AutoCAD", sketchup: "SketchUp", archicad: "Archicad", tekla: "Tekla" };

function addinLine(h: HostAddinStatus): DesignAppLine {
  const base = { id: h.id, app: h.id, kind: "addin" as const, name: h.app, versions: [] as string[], count: 0 };
  if (h.windowsOnly) return { ...base, state: "unavailable", ...(h.detail ? { detail: h.detail } : {}) };
  if (h.running.some((r) => !r.supported) || (h.installed && h.versionNote)) return { ...base, state: "update" };
  const on = h.running.filter((r) => r.supported);
  if (on.length) return { ...base, state: "answering", versions: answeringVersions(on), count: on.length };
  if (h.installed) return { ...base, state: h.probed === false ? "checking" : "waiting" };
  if (h.allowed && h.canInstall) return { ...base, state: "connect" };
  return { ...base, state: "unavailable", ...(h.detail ? { detail: h.detail } : {}) };
}

function bridgeLine(s: McpCatalogItem, app: DesignAppId): DesignAppLine {
  const base = { id: s.id, app, kind: "bridge" as const, name: BRIDGE_NAME[app], versions: [] as string[], count: 0 };
  if (s.state === "connected") return { ...base, state: "waiting" };
  if (s.state === "unsupported") return { ...base, state: "unavailable", ...(s.detail ? { detail: s.detail } : {}) };
  if (s.managed) return { ...base, state: "unavailable" };
  if (s.planned) return { ...base, state: "planned" };
  if (s.state === "ready" || (s.state === "error" && !s.fromMcpJson)) return { ...base, state: "connect", ...(s.state === "error" && s.detail ? { detail: s.detail } : {}) };
  return { ...base, state: "missing" };
}

/**
 * Every design app, one line each, in the fixed order: Revit and AutoCAD from the add-in status,
 * SketchUp, Archicad and Tekla from the MCP catalogue. A program the Core does not list is left out.
 */
export function designAppLines(hosts: HostAddinStatus[], catalog: McpCatalogItem[]): DesignAppLine[] {
  const lines: DesignAppLine[] = [];
  for (const app of DESIGN_APPS) {
    const h = hosts.find((x) => x.id === app);
    if (h) {
      lines.push(addinLine(h));
      continue;
    }
    const s = catalog.find((x) => x.runtime === "bridge" && x.publisher === "T3Lab" && catalogApp(x.id) === app);
    if (s) lines.push(bridgeLine(s, app));
  }
  return lines;
}

/** What Connect all does, in order: install each add-in that is missing, connect each bridge that is on this PC. */
export function connectPlan(lines: DesignAppLine[]): { id: string; kind: DesignAppLine["kind"] }[] {
  return lines.filter((l) => l.state === "connect").map((l) => ({ id: l.id, kind: l.kind }));
}

/** The design apps that are set up (answering, or waiting for the program to open). */
export const readyApps = (lines: DesignAppLine[]): DesignAppId[] =>
  lines.filter((l) => l.state === "answering" || l.state === "waiting" || l.state === "checking").map((l) => l.app);

/* ---- Start: three things to ask first ------------------------------------------------------ */

/** A suggestion on the Start step: its label and its prompt are i18n keys `welcome.idea<Id>` and `welcome.idea<Id>Prompt`. */
export type IdeaId =
  | "RevitDoors" | "RevitSheets" | "RevitWalls"
  | "CadLayers" | "CadBlocks"
  | "SketchupTags" | "ArchicadZones" | "TeklaParts"
  | "Drawings" | "Rfi" | "Knowledge";

const IDEAS: Record<DesignAppId, IdeaId[]> = {
  revit: ["RevitDoors", "RevitSheets", "RevitWalls"],
  autocad: ["CadLayers", "CadBlocks"],
  sketchup: ["SketchupTags"],
  archicad: ["ArchicadZones"],
  tekla: ["TeklaParts"],
};
/** When no design app is set up: work on the project's files. */
const GENERAL: IdeaId[] = ["Drawings", "Rfi", "Knowledge"];

/**
 * Three suggestions from the design apps that are set up: one from each app in turn (Revit first),
 * then more from the same apps, then general ones, so there are always three and none twice.
 */
export function setupIdeas(apps: DesignAppId[], count = 3): IdeaId[] {
  const lists = DESIGN_APPS.filter((a) => apps.includes(a)).map((a) => [...IDEAS[a]]);
  const out: IdeaId[] = [];
  while (out.length < count && lists.some((l) => l.length)) {
    for (const l of lists) {
      const next = l.shift();
      if (next && out.length < count) out.push(next);
    }
  }
  for (const g of GENERAL) if (out.length < count) out.push(g);
  return out;
}
