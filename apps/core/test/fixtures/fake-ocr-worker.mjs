// Speaks the knowledge worker protocol. Every page "reads" as a small title block.
import { createInterface } from "node:readline";
console.log(JSON.stringify({ ready: true, worker: "fake" }));
let calls = 0;
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (body) => console.log(JSON.stringify({ id, ...body }));
  if (method === "crash") process.exit(3);
  if (method === "calls") return reply({ result: calls });
  if (method !== "ocr_page") return reply({ error: { message: `unknown method: ${method}` } });
  calls++;
  if (params.page > 5) return reply({ error: { message: `page ${params.page} is outside 1..5` } });
  // Sizes in points; the Core scales them if pdf.js reports another page size.
  const W = 2384, H = 1684;
  reply({ result: { page: params.page, width: W, height: H, dpi: 200, ms: 5, items: [
    { str: "DRAWING NO", x: 1950, y: 1570, w: 60, h: 10, conf: 0.99 },
    { str: `S-${100 + params.page}`, x: 1950, y: 1590, w: 80, h: 30, conf: 0.99 },
    { str: "GHI CHÚ: KÍCH THUC TÍNH BĂNG MM", x: 200, y: 300, w: 300, h: 14, conf: 0.9 },
  ] } });
});
