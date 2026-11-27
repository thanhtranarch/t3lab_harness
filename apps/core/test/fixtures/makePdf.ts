/**
 * Writes small but valid PDFs for tests: pages with positioned text, optional
 * page labels and bookmarks. Enough to look like a drawing set to pdf.js.
 */
export interface PdfText {
  x: number;
  y: number;
  size: number;
  text: string;
}

export interface PdfPage {
  /** Points; an A1 sheet is 2384 x 1684. */
  width: number;
  height: number;
  texts: PdfText[];
  rotate?: 0 | 90 | 180 | 270;
  /** Raw PDF drawing operators (lines, rectangles), painted before the text. */
  draw?: string;
}

export interface PdfOptions {
  /** One label per page, written as /PageLabels with a prefix only (no numbering style). */
  labels?: string[];
  /** Bookmarks: title and 0-based page index. */
  outline?: { title: string; page: number }[];
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

export function makePdf(pages: PdfPage[], opts: PdfOptions = {}): Buffer {
  const objs: string[] = [];
  const add = (body: string) => {
    objs.push(body);
    return objs.length;
  };
  const reserve = () => add("");
  const set = (n: number, body: string) => {
    objs[n - 1] = body;
  };

  const catalog = reserve();
  const pagesObj = reserve();
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const pageIds: number[] = [];
  for (const p of pages) {
    const content = (p.draw ? `${p.draw}\n` : "") + p.texts.map((t) => `BT /F1 ${t.size} Tf ${t.x} ${t.y} Td (${esc(t.text)}) Tj ET`).join("\n");
    const stream = add(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
    pageIds.push(
      add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${p.width} ${p.height}]${p.rotate ? ` /Rotate ${p.rotate}` : ""} /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`),
    );
  }
  set(pagesObj, `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);

  let extra = "";
  if (opts.labels) extra += ` /PageLabels << /Nums [${opts.labels.map((l, i) => `${i} << /P (${esc(l)}) >>`).join(" ")}] >>`;
  if (opts.outline?.length) {
    const root = reserve();
    const items = opts.outline.map(() => reserve());
    opts.outline.forEach((o, i) => {
      const links = `${i > 0 ? ` /Prev ${items[i - 1]} 0 R` : ""}${i < items.length - 1 ? ` /Next ${items[i + 1]} 0 R` : ""}`;
      set(items[i]!, `<< /Title (${esc(o.title)}) /Parent ${root} 0 R /Dest [${pageIds[o.page]} 0 R /Fit]${links} >>`);
    });
    set(root, `<< /Type /Outlines /First ${items[0]} 0 R /Last ${items[items.length - 1]} 0 R /Count ${items.length} >>`);
    extra += ` /Outlines ${root} 0 R`;
  }
  set(catalog, `<< /Type /Catalog /Pages ${pagesObj} 0 R${extra} >>`);

  let out = "%PDF-1.7\n";
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
