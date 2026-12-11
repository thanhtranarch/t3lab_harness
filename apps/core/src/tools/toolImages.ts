/**
 * Images in a tool's MCP-style result (an add-in's export_image, an MCP server's image block):
 * which go to the model with the result, and what the text says about each. Only PNG, JPEG and
 * WebP (what every provider with image input takes), at most TOOL_IMAGE_MAX of
 * TOOL_IMAGE_MAX_BYTES each; the rest are named in the text, so the model knows they exist.
 */
import { TOOL_IMAGE_MAX, TOOL_IMAGE_MAX_BYTES, type ImageAttachment } from "@t3lab/protocol";

export interface ResultBlock {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

const MEDIA_TYPES: readonly ImageAttachment["mediaType"][] = ["image/png", "image/jpeg", "image/webp"];

/** Decoded size of base64 text, without decoding it. */
export function base64Bytes(data: string): number {
  const s = data.replace(/\s/g, "");
  const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((s.length * 3) / 4) - pad);
}

const mb = (n: number) => `${(n / 1_000_000).toFixed(1)} MB`;

/**
 * The text of a result (its text blocks, with a line for each image and other block) and the
 * images that go to the model. `source` names who returned them in the lines ("the add-in").
 */
export function resultContent(blocks: readonly ResultBlock[] | undefined, source: string): { text: string; images: ImageAttachment[] } {
  const parts: string[] = [];
  const images: ImageAttachment[] = [];
  for (const b of blocks ?? []) {
    if (b.type === "text") {
      if (typeof b.text === "string") parts.push(b.text);
      continue;
    }
    if (b.type !== "image") {
      parts.push(`[${b.type} block${b.mimeType ? ` ${b.mimeType}` : ""}]`);
      continue;
    }
    const mime = (b.mimeType ?? "").toLowerCase();
    const data = typeof b.data === "string" ? b.data.replace(/\s/g, "") : "";
    const size = base64Bytes(data);
    const kind = mime === "image/jpg" ? "image/jpeg" : mime;
    let why = "";
    if (!data) why = "it came without data";
    else if (!(MEDIA_TYPES as readonly string[]).includes(kind)) why = `only PNG, JPEG and WebP are sent`;
    else if (size > TOOL_IMAGE_MAX_BYTES) why = `it is ${mb(size)}, over the ${mb(TOOL_IMAGE_MAX_BYTES)} limit; ask for a smaller image`;
    else if (images.length >= TOOL_IMAGE_MAX) why = `only ${TOOL_IMAGE_MAX} images of one result are sent`;
    if (why) {
      parts.push(`[image ${mime || "of unknown type"} returned by ${source}; not sent: ${why}]`);
      continue;
    }
    images.push({ mediaType: kind as ImageAttachment["mediaType"], data });
    parts.push(`[image ${images.length} (${kind}, ${mb(size)}) returned by ${source}: attached to this result]`);
  }
  return { text: parts.join("\n"), images };
}
