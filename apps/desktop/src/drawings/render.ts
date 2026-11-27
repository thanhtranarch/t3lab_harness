import { MAX_IMAGE_BASE64, type ImageAttachment, type SheetBox } from "@t3lab/protocol";
import type { PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { Camera, Size } from "./camera";
import { regionScale } from "./camera";

/** The drawing sheet stays white with print colours in every theme (DESIGN.md). */
export const PAPER = "#FFFFFF";

/**
 * Draws the part of the page the camera sees into `target` (device pixels),
 * through an offscreen canvas so the screen never shows a half-drawn frame.
 */
export function renderView(page: PDFPageProxy, cam: Camera, view: Size, dpr: number, target: HTMLCanvasElement): { task: RenderTask; done: Promise<boolean> } {
  const w = Math.max(1, Math.round(view.w * dpr));
  const h = Math.max(1, Math.round(view.h * dpr));
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const ctx = off.getContext("2d", { alpha: true })!;
  const vp = page.getViewport({ scale: cam.scale * dpr });
  ctx.fillStyle = PAPER;
  ctx.fillRect(cam.x * dpr, cam.y * dpr, vp.width, vp.height);
  const task = page.render({ canvas: off, canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, cam.x * dpr, cam.y * dpr], background: "rgba(0,0,0,0)" });
  const done = task.promise.then(
    () => {
      if (target.width !== w || target.height !== h) {
        target.width = w;
        target.height = h;
      }
      const t = target.getContext("2d")!;
      t.clearRect(0, 0, w, h);
      t.drawImage(off, 0, 0);
      return true;
    },
    () => false, // cancelled by a newer frame
  );
  return { task, done };
}

const base64 = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(",") + 1);

/** Renders a region of a page as an image for a vision model: PNG, or JPEG if the PNG is too big. */
export async function renderRegion(page: PDFPageProxy, box: SheetBox, label: string): Promise<ImageAttachment> {
  const scale = regionScale(box);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box.w * scale));
  canvas.height = Math.max(1, Math.round(box.h * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: page.getViewport({ scale }), transform: [1, 0, 0, 1, -box.x * scale, -box.y * scale], background: PAPER }).promise;
  let data = base64(canvas.toDataURL("image/png"));
  let mediaType: ImageAttachment["mediaType"] = "image/png";
  for (const q of [0.9, 0.75, 0.6]) {
    if (data.length <= MAX_IMAGE_BASE64) break;
    data = base64(canvas.toDataURL("image/jpeg", q));
    mediaType = "image/jpeg";
  }
  if (data.length > MAX_IMAGE_BASE64) throw new Error("The region is too large to send. Mark a smaller region.");
  return { mediaType, data, label };
}
