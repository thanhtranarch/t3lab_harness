import type { SheetBox } from "@t3lab/protocol";

/** screen = page * scale + (x, y), in CSS pixels of the viewer. */
export interface Camera {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  w: number;
  h: number;
}

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 40;
const clamp = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** Shows the whole box (page points) centred in the view, with a margin in pixels. */
export function fitBox(box: SheetBox, view: Size, margin = 24): Camera {
  const scale = clamp(Math.min((view.w - margin * 2) / Math.max(box.w, 1), (view.h - margin * 2) / Math.max(box.h, 1)));
  return { scale, x: view.w / 2 - (box.x + box.w / 2) * scale, y: view.h / 2 - (box.y + box.h / 2) * scale };
}

export const fitPage = (page: Size, view: Size): Camera => fitBox({ x: 0, y: 0, w: page.w, h: page.h }, view);

/**
 * Frames a highlight: the box with room around it, but never closer than
 * 4 px per point, so a small tag still shows where on the sheet it is.
 */
export function frameHighlight(box: SheetBox, view: Size): Camera {
  const pad = Math.max(box.w, box.h) * 1.5 + 40;
  const cam = fitBox({ x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 }, view);
  if (cam.scale <= 4) return cam;
  return { scale: 4, x: view.w / 2 - (box.x + box.w / 2) * 4, y: view.h / 2 - (box.y + box.h / 2) * 4 };
}

/** Zooms by `factor`, keeping the page point under (sx, sy) where it is on screen. */
export function zoomAt(c: Camera, factor: number, sx: number, sy: number): Camera {
  const scale = clamp(c.scale * factor);
  const k = scale / c.scale;
  return { scale, x: sx - (sx - c.x) * k, y: sy - (sy - c.y) * k };
}

export const toPage = (c: Camera, sx: number, sy: number) => ({ x: (sx - c.x) / c.scale, y: (sy - c.y) / c.scale });
export const toScreen = (c: Camera, b: SheetBox): SheetBox => ({ x: b.x * c.scale + c.x, y: b.y * c.scale + c.y, w: b.w * c.scale, h: b.h * c.scale });

/** The box between two page points, clipped to the page. */
export function boxBetween(a: { x: number; y: number }, b: { x: number; y: number }, page: Size): SheetBox {
  const x0 = Math.max(0, Math.min(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const x1 = Math.min(page.w, Math.max(a.x, b.x));
  const y1 = Math.min(page.h, Math.max(a.y, b.y));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/**
 * CSS transform that moves a bitmap drawn with camera `drawn` to where camera
 * `now` would draw it, so pan and zoom follow the pointer before the re-render.
 */
export function bitmapTransform(drawn: Camera, now: Camera): string {
  const k = now.scale / drawn.scale;
  return `translate(${now.x - k * drawn.x}px, ${now.y - k * drawn.y}px) scale(${k})`;
}

/**
 * Render scale for sending a region to a model: the long edge near `target`
 * pixels (what vision models read best), never above 6 px per point.
 */
export function regionScale(box: SheetBox, target = 1568): number {
  return Math.min(6, target / Math.max(box.w, box.h, 1));
}
