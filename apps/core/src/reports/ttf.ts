/**
 * The bits of a TrueType font the PDF writer needs (pdf.ts): the cmap (Unicode → glyph id), the
 * advance widths, and the metrics of the FontDescriptor. Only what the vendored Noto Sans subsets
 * have (apps/core/assets/fonts/README.md): a format 4 cmap for the Basic Multilingual Plane.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface TrueTypeFont {
  /** The whole font file, embedded as FontFile2. */
  data: Buffer;
  postScriptName: string;
  unitsPerEm: number;
  /** Unicode code point → glyph id. */
  cmap: Map<number, number>;
  /** Advance width per glyph id, in font units. */
  advance: number[];
  bbox: [number, number, number, number];
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
  bold: boolean;
}

export function parseTrueType(data: Buffer): TrueTypeFont {
  if (data.readUInt32BE(0) !== 0x00010000) throw new Error("Not a TrueType font (glyf outlines)");
  const tables = new Map<string, { off: number; len: number }>();
  const n = data.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    tables.set(data.toString("latin1", r, r + 4), { off: data.readUInt32BE(r + 8), len: data.readUInt32BE(r + 12) });
  }
  const t = (tag: string) => {
    const x = tables.get(tag);
    if (!x) throw new Error(`The font has no ${tag} table`);
    return x.off;
  };
  const head = t("head");
  const unitsPerEm = data.readUInt16BE(head + 18);
  const bbox: [number, number, number, number] = [data.readInt16BE(head + 36), data.readInt16BE(head + 38), data.readInt16BE(head + 40), data.readInt16BE(head + 42)];
  const hhea = t("hhea");
  const numberOfHMetrics = data.readUInt16BE(hhea + 34);
  const numGlyphs = data.readUInt16BE(t("maxp") + 4);
  const hmtx = t("hmtx");
  const advance: number[] = [];
  for (let g = 0; g < numGlyphs; g++) advance.push(data.readUInt16BE(hmtx + 4 * Math.min(g, numberOfHMetrics - 1)));
  const os2 = t("OS/2");
  const os2Version = data.readUInt16BE(os2);
  const ascent = data.readInt16BE(os2 + 68);
  const descent = data.readInt16BE(os2 + 70);
  const capHeight = os2Version >= 2 ? data.readInt16BE(os2 + 88) : ascent;
  const weight = data.readUInt16BE(os2 + 4);
  const post = t("post");
  const italicAngle = data.readInt32BE(post + 4) / 65536;

  // cmap: the Windows Unicode BMP subtable (3,1) or Unicode (0,3), format 4.
  const cmapOff = t("cmap");
  let sub = -1;
  for (let i = 0; i < data.readUInt16BE(cmapOff + 2); i++) {
    const r = cmapOff + 4 + i * 8;
    const pid = data.readUInt16BE(r);
    const eid = data.readUInt16BE(r + 2);
    if ((pid === 3 && eid === 1) || (pid === 0 && eid === 3 && sub < 0)) sub = cmapOff + data.readUInt32BE(r + 4);
  }
  if (sub < 0 || data.readUInt16BE(sub) !== 4) throw new Error("The font has no format 4 Unicode cmap");
  const cmap = new Map<number, number>();
  const segX2 = data.readUInt16BE(sub + 6);
  const ends = sub + 14;
  const starts = ends + segX2 + 2;
  const deltas = starts + segX2;
  const ranges = deltas + segX2;
  for (let s = 0; s < segX2 / 2; s++) {
    const end = data.readUInt16BE(ends + 2 * s);
    const start = data.readUInt16BE(starts + 2 * s);
    const delta = data.readInt16BE(deltas + 2 * s);
    const ro = data.readUInt16BE(ranges + 2 * s);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let g: number;
      if (ro === 0) g = (c + delta) & 0xffff;
      else {
        g = data.readUInt16BE(ranges + 2 * s + ro + 2 * (c - start));
        if (g) g = (g + delta) & 0xffff;
      }
      if (g) cmap.set(c, g);
    }
  }

  // name id 6 (PostScript name), Windows Unicode record.
  const name = t("name");
  const count = data.readUInt16BE(name + 2);
  const strings = name + data.readUInt16BE(name + 4);
  let postScriptName = "Font";
  for (let i = 0; i < count; i++) {
    const r = name + 6 + i * 12;
    if (data.readUInt16BE(r + 6) !== 6) continue;
    const len = data.readUInt16BE(r + 8);
    const off = strings + data.readUInt16BE(r + 10);
    const raw = Buffer.from(data.subarray(off, off + len)); // a copy: swap16 works in place
    postScriptName = data.readUInt16BE(r) === 3 ? raw.swap16().toString("utf16le") : raw.toString("latin1");
    break;
  }
  return { data, postScriptName: postScriptName.replace(/[^\x21-\x7e]/g, ""), unitsPerEm, cmap, advance, bbox, ascent, descent, capHeight, italicAngle, bold: weight >= 600 };
}

/** The vendored fonts, pinned by SHA-256 (apps/core/assets/fonts/README.md). */
export const REPORT_FONTS = {
  regular: { file: "NotoSans-Regular-LatinVi.ttf", sha256: "a56d835e02cb60ddb98d6704acb455977b6bc06394224b27ae96ba3b5943e553" },
  bold: { file: "NotoSans-Bold-LatinVi.ttf", sha256: "99ac6d7ffb3ab15edebf733b1c77789505f2914519bcb8ec424c3e00b847cc75" },
} as const;

/** Where the fonts are: T3_FONTS_DIR, next to the bundled Core (resources/core/fonts), or apps/core/assets/fonts. */
export function fontDirs(): string[] {
  const here = (rel: string) => {
    try {
      return fileURLToPath(new URL(rel, import.meta.url));
    } catch {
      return undefined;
    }
  };
  return [process.env.T3_FONTS_DIR, here("./fonts/"), here("../../assets/fonts/"), here("../assets/fonts/")].filter((d): d is string => !!d);
}

const cache = new Map<string, TrueTypeFont>();

/** Loads one of the report fonts and checks its SHA-256. Throws when it is missing or changed. */
export function reportFont(kind: keyof typeof REPORT_FONTS): TrueTypeFont {
  const hit = cache.get(kind);
  if (hit) return hit;
  const { file, sha256 } = REPORT_FONTS[kind];
  const path = fontDirs().map((d) => join(d, file)).find((p) => existsSync(p));
  if (!path) throw new Error(`The PDF font ${file} is missing (looked in ${fontDirs().join(", ")}).`);
  const data = readFileSync(path);
  const got = createHash("sha256").update(data).digest("hex");
  if (got !== sha256) throw new Error(`The PDF font ${path} has SHA-256 ${got}, expected ${sha256}.`);
  const font = parseTrueType(data);
  cache.set(kind, font);
  return font;
}
