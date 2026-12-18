// A stand-in for `python -m t3lab_knowledge.llm_server` (LM15): same ready line, token check and
// OpenAI-compatible endpoints, with scripted answers. Models are the sub-folders of --models-dir
// that hold genai_config.json, as in the real server. Records requests in globalThis for nothing:
// the test reads them back from GET /debug/requests.
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[process.argv.indexOf("--models-dir") + 1];
const token = process.env.T3_LLM_TOKEN ?? "";
if (process.env.FAKE_LLM_FAIL) {
  process.stderr.write("boom: no runtime\n");
  process.exit(3);
}
const requests = [];
let loaded = null;

function models() {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((d) => existsSync(join(dir, d, "genai_config.json"))).map((id) => {
    const cfg = JSON.parse(readFileSync(join(dir, id, "genai_config.json"), "utf8"));
    return { id, ctx: cfg.model?.context_length ?? 0 };
  });
}

const sse = (res, obj) => res.write(`data: ${typeof obj === "string" ? obj : JSON.stringify(obj)}\n\n`);

createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) {
    res.writeHead(401, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: { message: "missing or wrong token" } }));
  }
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : {};
    const json = (code, obj) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    if (req.url === "/debug/requests") return json(200, requests);
    requests.push({ url: req.url, body });
    if (req.url === "/v1/models") {
      return json(200, { object: "list", data: models().map((m) => ({ id: m.id, object: "model", owned_by: "t3lab-builtin", capabilities: ["tools", "structured_outputs"], meta: { n_ctx_train: m.ctx, ...(loaded === m.id ? { n_ctx: m.ctx } : {}) } })) });
    }
    if (req.url === "/v1/load") {
      const was = loaded === body.model;
      if (!models().some((m) => m.id === body.model)) return json(404, { error: { message: `model not found: ${body.model}` } });
      loaded = body.keep_alive === 0 ? null : body.model;
      return json(200, { model: body.model, loaded: loaded === body.model, alreadyLoaded: was, ms: was ? 0 : 42 });
    }
    if (req.url === "/v1/unload") {
      const was = loaded;
      loaded = null;
      return json(200, { unloaded: was });
    }
    if (req.url === "/v1/chat/completions") {
      loaded = body.model;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const base = { id: "c1", object: "chat.completion.chunk", model: body.model };
      if (body.tools?.length) {
        sse(res, { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: body.tools[0].function.name, arguments: "{\"category\":\"Rooms\"}" } }] }, finish_reason: null }] });
        sse(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
      } else {
        sse(res, { ...base, choices: [{ index: 0, delta: { content: "Xin chào" }, finish_reason: null }] });
        sse(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
      }
      sse(res, { ...base, choices: [], usage: { prompt_tokens: 12, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 8 } } });
      sse(res, "[DONE]");
      return res.end();
    }
    json(404, { error: { message: "not found" } });
  });
}).listen(0, "127.0.0.1", function () {
  process.stdout.write(`${JSON.stringify({ ready: true, port: this.address().port })}\n`);
});
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();
