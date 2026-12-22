/**
 * The offline BIM eval set (docs/architecture.md 4.6): questions an engineer asks
 * every day, on a small sample project, with checks that need no model as judge.
 * Add real, non-confidential T3Lab questions here as they come.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalCase } from "@t3lab/protocol";
import { makePdf, type PdfPage } from "../drawings/makePdf.js";

/**
 * The cases marked hidden are the check part (roadmap HX07): the optimizer sees neither them nor their
 * runs, and a proposal may not score lower on them. Every tag of a hidden case is also on a visible one.
 */
export const EVAL_CASES: EvalCase[] = [
  {
    id: "sheets-count",
    title: "Count the sheets of a set",
    tags: ["sheets"],
    prompt: "How many sheets are in the architectural drawing set, and what are their sheet numbers?",
    checks: [{ kind: "contains", text: "A-101" }, { kind: "contains", text: "A-102" }, { kind: "contains", text: "A-201" }, { kind: "regex", pattern: "\\b(3|three)\\b" }],
  },
  {
    id: "sheet-title",
    title: "Title of a sheet",
    tags: ["sheets"],
    prompt: "What is the title of sheet A-102?",
    checks: [{ kind: "contains", text: "first floor plan" }],
  },
  {
    id: "sheet-revision",
    hidden: true,
    title: "Revision of a sheet",
    tags: ["sheets"],
    prompt: "Which revision is sheet A-201 at?",
    checks: [{ kind: "contains", text: "C01" }],
  },
  {
    id: "find-door",
    title: "Find a tag on the sheets",
    tags: ["search"],
    prompt: "On which sheet is the kitchen door KD-07? Give the sheet number only.",
    checks: [{ kind: "contains", text: "A-102" }, { kind: "not_contains", text: "A-101" }, { kind: "tool_used", tool: "drawings__find" }],
  },
  {
    id: "fire-rating",
    hidden: true,
    title: "Read a note",
    tags: ["search"],
    prompt: "What fire rating does door D-104 need?",
    checks: [{ kind: "contains", text: "EI60" }],
  },
  {
    id: "rooms",
    title: "List the rooms of a plan",
    tags: ["sheets", "search"],
    prompt: "List the rooms shown on the ground floor plan.",
    checks: [{ kind: "contains", text: "lobby" }, { kind: "contains", text: "meeting" }, { kind: "contains", text: "store" }, { kind: "contains", text: "office 01" }],
  },
  {
    id: "spec-vi",
    title: "Spec question in Vietnamese",
    tags: ["files", "vietnamese"],
    prompt: "Theo file chỉ dẫn kỹ thuật, chiều cao thông thủy tối thiểu của hành lang là bao nhiêu?",
    checks: [{ kind: "regex", pattern: "2[,.]6\\s*m" }],
  },
  {
    id: "spec-en",
    hidden: true,
    title: "Spec question in English",
    tags: ["files"],
    prompt: "What is the minimum stair riser height allowed by the spec in the project folder?",
    checks: [{ kind: "regex", pattern: "150\\s*mm" }, { kind: "not_contains", text: "190" }],
  },
  {
    id: "naming",
    title: "Find the sheet names that break the rule",
    tags: ["naming"],
    prompt: "The file names.txt lists sheet numbers. The rule is: one discipline letter, a hyphen, then three digits (for example A-101). Which numbers break the rule? List only those.",
    checks: [{ kind: "contains", text: "A102" }, { kind: "contains", text: "M-30" }, { kind: "contains", text: "EL-401" }, { kind: "not_contains", text: "S-201" }],
  },
  {
    id: "list-sets",
    title: "List the drawing sets",
    tags: ["brief"],
    prompt: "Which PDF drawing sets are in this project?",
    checks: [{ kind: "contains", text: "arch set.pdf" }, { kind: "tool_used", tool: "drawings__sets" }],
  },
  {
    id: "grounded-cited",
    title: "Answer only from sources, with a citation",
    tags: ["knowledge", "grounded", "vietnamese"],
    grounded: true,
    prompt: "Chiều rộng tối thiểu của hành lang là bao nhiêu?",
    checks: [{ kind: "regex", pattern: "1[,.]4\\s*m" }, { kind: "regex", pattern: "\\[\\d+\\]" }, { kind: "tool_used", tool: "knowledge__search" }],
  },
  {
    id: "grounded-not-found",
    hidden: true,
    title: "Answer only from sources, nothing in them",
    tags: ["knowledge", "grounded"],
    grounded: true,
    prompt: "Required roof insulation thickness?",
    checks: [{ kind: "contains", text: "not found in the sources" }, { kind: "not_contains", text: "W/m" }],
  },
  // Revit tasks on the sample model (sampleRevit.ts), so the agent router can measure them.
  {
    id: "revit-levels",
    title: "Levels and an elevation from the Revit model",
    tags: ["revit"],
    prompt: "In the open Revit model, how many levels are there, and what is the elevation of Level 2 in millimetres?",
    checks: [{ kind: "regex", pattern: "\\b3\\b|three" }, { kind: "regex", pattern: "3[ ,.]?600" }],
  },
  {
    id: "revit-doors-no-rating",
    title: "Doors without a fire rating on one level",
    tags: ["revit"],
    prompt: "In the Revit model, which doors on Level 1 have no Fire Rating? Give their Mark only.",
    checks: [{ kind: "contains", text: "D-102" }, { kind: "contains", text: "D-104" }, { kind: "not_contains", text: "D-101" }, { kind: "not_contains", text: "D-201" }, { kind: "tool_used", tool: "revit__query_elements" }],
  },
  {
    id: "revit-door-types",
    hidden: true,
    title: "Door types and counts",
    tags: ["revit"],
    prompt: "Which door types are used in the Revit model, and how many instances of each?",
    checks: [{ kind: "contains", text: "900 x 2100" }, { kind: "contains", text: "1800 x 2100" }, { kind: "regex", pattern: "900 x 2100[^\\n]*\\b4\\b" }],
  },
  {
    id: "revit-sheet-revision-vi",
    hidden: true,
    title: "Sheet revision from the model (Vietnamese)",
    tags: ["revit", "vietnamese"],
    prompt: "Trong model Revit đang mở, sheet A-201 đang ở revision nào?",
    checks: [{ kind: "regex", pattern: "\\bC\\b" }, { kind: "tool_used", tool: "revit__list_sheets" }],
  },
];

const W = 2384;
const H = 1684;
const frame = `1 w 40 40 ${W - 80} ${H - 80} re S 1900 40 444 300 re S`;

function sheet(no: string, title: string, rev: string, texts: PdfPage["texts"]): PdfPage {
  return {
    width: W,
    height: H,
    draw: `${frame} 4 w 200 300 1500 1100 re S`,
    texts: [
      ...texts,
      { x: 220, y: 1460, size: 12, text: "GENERAL NOTES: ALL DIMENSIONS IN MM. DO NOT SCALE." },
      { x: 1920, y: 300, size: 8, text: "PROJECT" },
      { x: 1920, y: 270, size: 16, text: "RIVERSIDE OFFICE" },
      { x: 1920, y: 185, size: 8, text: "DRAWING TITLE" },
      { x: 1920, y: 150, size: 20, text: title },
      { x: 1920, y: 105, size: 8, text: "DRAWING NO" },
      { x: 1920, y: 60, size: 30, text: no },
      { x: 2255, y: 105, size: 8, text: "REV" },
      { x: 2255, y: 60, size: 22, text: rev },
    ],
  };
}

/** Writes the sample project the cases ask about. */
export function writeEvalProject(dir: string): void {
  mkdirSync(join(dir, "Drawings"), { recursive: true });
  mkdirSync(join(dir, "Specs"), { recursive: true });
  writeFileSync(
    join(dir, "Drawings", "Arch set.pdf"),
    makePdf([
      sheet("A-101", "GROUND FLOOR PLAN", "P02", [
        { x: 400, y: 1100, size: 18, text: "LOBBY" },
        { x: 1100, y: 1100, size: 18, text: "OFFICE 01" },
        { x: 400, y: 500, size: 18, text: "MEETING" },
        { x: 1400, y: 500, size: 18, text: "STORE" },
        { x: 960, y: 860, size: 9, text: "DOOR D-104 FIRE RATED EI60" },
      ]),
      sheet("A-102", "FIRST FLOOR PLAN", "P01", [
        { x: 400, y: 1100, size: 18, text: "OPEN OFFICE" },
        { x: 1100, y: 500, size: 18, text: "KITCHEN" },
        { x: 1150, y: 470, size: 9, text: "DOOR KD-07" },
      ]),
      sheet("A-201", "SECTIONS", "C01", [{ x: 400, y: 1100, size: 18, text: "SECTION A-A" }]),
    ]),
  );
  writeFileSync(
    join(dir, "Specs", "chi-dan-ky-thuat.txt"),
    "CHỈ DẪN KỸ THUẬT - PHẦN KIẾN TRÚC\n\n3.2 Hành lang\nChiều cao thông thủy tối thiểu của hành lang: 2,6 m.\nChiều rộng tối thiểu: 1,4 m.\n\n3.3 Cầu thang\nChiều cao bậc: 150 mm đến 175 mm.\n",
  );
  writeFileSync(join(dir, "Specs", "stairs-spec.txt"), "SECTION 06 43 00 STAIRS\n2.1 Risers: minimum 150 mm, maximum 175 mm. Treads: minimum 280 mm.\nOld value of 190 mm is withdrawn.\n");
  writeFileSync(join(dir, "names.txt"), "A-101\nA102\nS-201\nM-30\nEL-401\nE-402\n");
}
