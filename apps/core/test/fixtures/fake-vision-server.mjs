// A fake OpenAI-compatible vision model for scanned-table tests and the browser check.
//   node fake-vision-server.mjs [port] [corrections.json]
// GET /v1/models lists "fake-vision" (image input, as OpenRouter-style servers say) and "fake-text".
// POST /v1/chat/completions (streamed) reads the draft cells from the request, needs an image part,
// and answers the strict JSON with known corrections applied: corrections.json maps OCR text to the
// true text ({"Rông": "Rộng"}). A draft text "INVALID" makes it answer prose instead (invalid JSON).
// Page reads (drawings/vision.ts: "Page N: read all text." / "Page N: read the title block.") are
// answered from `pages` ({"1:page": <answer object or raw string>, "2:title-block": …}); a page not
// listed gets an empty answer.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

export function answerFor(body, corrections, pages = {}) {
  const user = body.messages.find((m) => m.role === "user");
  const parts = Array.isArray(user?.content) ? user.content : [{ type: "text", text: String(user?.content ?? "") }];
  const hasImage = parts.some((p) => p.type === "image_url" && String(p.image_url?.url ?? "").startsWith("data:image/"));
  const text = parts.filter((p) => p.type === "text").map((p) => p.text).join("\n");
  // A part of a large sheet: "Page N, part i of k: read all text in this part." answers "N:page:i", else "N:page".
  const pageRead = /^Page (\d+)(?:, part (\d+) of \d+)?: read (all text|the title block)/.exec(text);
  if (pageRead) {
    if (!hasImage) return "I need the image of the page.";
    const key = `${pageRead[1]}:${pageRead[3] === "all text" ? "page" : "title-block"}`;
    const a = (pageRead[2] ? pages[`${key}:${pageRead[2]}`] : undefined) ?? pages[key] ?? { lines: [], titleBlock: {} };
    return typeof a === "string" ? a : JSON.stringify(a);
  }
  const json = text.slice(text.lastIndexOf("Cells as JSON:") + "Cells as JSON:".length).trim();
  const draft = JSON.parse(json);
  if (!hasImage) return "I need the image of the table.";
  if (draft.cells.some((c) => c.text === "INVALID")) return "Here is the corrected table: it looks fine to me.";
  const cells = draft.cells.map((c) => {
    const fixed = Object.prototype.hasOwnProperty.call(corrections, c.text) ? corrections[c.text] : c.text;
    return fixed === c.text ? { ...c, changed: false } : { ...c, text: fixed, changed: true, reason: "The image shows the diacritics and symbols OCR missed" };
  });
  return JSON.stringify({ rows: draft.rows, cols: draft.cols, cells });
}

export function startFakeVision(port = 0, corrections = {}, pages = {}) {
  const log = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      log.push({ method: req.method, url: req.url });
      if (req.method === "GET" && req.url?.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "fake-vision", architecture: { input_modalities: ["text", "image"] } }, { id: "fake-text" }] }));
        return;
      }
      if (req.method === "POST" && req.url?.endsWith("/chat/completions")) {
        const body = JSON.parse(raw);
        let content;
        try {
          content = answerFor(body, corrections, pages);
        } catch (err) {
          content = `error: ${err.message}`;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const half = Math.ceil(content.length / 2);
        for (const piece of [content.slice(0, half), content.slice(half)]) res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1200, completion_tokens: Math.ceil(content.length / 4) } })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ port: server.address().port, log, close: () => new Promise((r) => server.close(() => r())) })));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const port = Number(process.argv[2] ?? 0);
  const corrections = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], "utf8")) : {};
  startFakeVision(port, corrections).then((s) => console.log(`fake vision model on http://127.0.0.1:${s.port}/v1`));
}
