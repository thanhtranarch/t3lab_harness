/**
 * The last step before a request goes out (docs/architecture.md 7.3): PDFs become document
 * parts with their bytes for a model that reads PDFs, within the provider's page and size
 * limits, and older images are left out when the model takes fewer than the chat holds. The
 * newest content wins: the walk goes from the last message back.
 */
import type { ChatMessage, ContentPart } from "@t3lab/protocol";

export interface NativeOptions {
  /** The model reads PDFs, and the user did not turn it off. */
  nativePdf: boolean;
  maxPdfPages?: number;
  maxPdfBytes?: number;
  maxImages?: number;
  /** false: the model does not read images, so an image in a tool result becomes a short note. */
  toolImages?: boolean;
}

export const toolImageNotRead = (mediaType: string) => `[The tool returned an image (${mediaType}); this model does not read images, so it was not sent.]`;

export const imageLeftOut = (max: number) => `[An earlier image was left out: this model takes at most ${max} images per request.]`;

export function materialize(messages: ChatMessage[], o: NativeOptions, readBlob: (id: string) => Buffer | undefined): ChatMessage[] {
  let pages = 0;
  let bytes = 0;
  let images = 0;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i]!;
    if (!m.parts.some((p) => p.type === "document" || p.type === "image" || p.type === "tool_result")) continue;
    const mapPart = (p: ContentPart): ContentPart => {
      if (p.type === "image") {
        images++;
        return o.maxImages !== undefined && images > o.maxImages ? { type: "text", text: imageLeftOut(o.maxImages) } : p;
      }
      if (p.type === "tool_result") {
        const content = o.toolImages === false ? p.content.map((c): ContentPart => (c.type === "image" ? { type: "text", text: toolImageNotRead(c.mediaType) } : c)) : p.content;
        return { ...p, content: [...content].reverse().map(mapPart).reverse() };
      }
      if (p.type !== "document") return p;
      const asText: ContentPart = { type: "text", text: p.fallbackText };
      if (!o.nativePdf || !p.blob) return asText;
      const n = p.pages ?? 1;
      if (o.maxPdfPages !== undefined && pages + n > o.maxPdfPages) return asText;
      const buf = p.data ? undefined : readBlob(p.blob);
      const size = p.data ? Math.floor((p.data.length * 3) / 4) : (buf?.length ?? 0);
      if (!p.data && !buf) return asText;
      if (o.maxPdfBytes !== undefined && bytes + size > o.maxPdfBytes) return asText;
      pages += n;
      bytes += size;
      return { ...p, data: p.data || buf!.toString("base64") };
    };
    // Parts of one message also from the end, so the last image of a message is the one kept.
    out[i] = { ...m, parts: [...m.parts].reverse().map(mapPart).reverse() };
  }
  return out;
}
