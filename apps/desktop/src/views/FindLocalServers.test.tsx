import type { LocalServerScan } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FoundServerList } from "./FindLocalServers";

const GB = 1024 ** 3;
const scan = (servers: LocalServerScan["servers"]): LocalServerScan => ({
  servers,
  checked: [{ kind: "ollama", port: 11434, found: servers.some((s) => s.port === 11434) }, { kind: "lm-studio", port: 1234, found: false }, { kind: "llama.cpp", port: 8080, found: false }, { kind: "vllm", port: 8000, found: false }],
  at: "2026-12-11T00:00:00Z",
});
const render = (s: LocalServerScan) => renderToStaticMarkup(<FoundServerList scan={s} onAdd={() => {}} onOpen={() => {}} />);

describe("Find local servers", () => {
  it("lists each server with its models: loaded or installed, context and GPU memory", () => {
    const html = render(scan([
      { kind: "ollama", port: 11434, baseUrl: "http://127.0.0.1:11434/v1", version: "0.13.0", accountId: "ollama", models: [
        { id: "small:latest", loaded: true, contextLength: 4096, vramBytes: 3 * GB, sizeBytes: 2 * GB },
        { id: "big:70b", loaded: false, sizeBytes: 40 * GB },
      ] },
      { kind: "llama.cpp", port: 8080, baseUrl: "http://127.0.0.1:8080/v1", models: [{ id: "served.gguf", loaded: true, contextLength: 32768 }] },
    ]));
    expect(html).toContain("<b>Ollama</b>");
    expect(html).toContain("Connected");
    expect(html).toContain("Models installed: 2. Loaded now: 1.");
    expect(html).toContain("Loaded models use 3.0 GB of GPU memory.");
    expect(html).toContain("4,096 tokens");
    expect(html).toContain("3.0 GB GPU");
    expect(html).toContain("40 GB on disk");
    // llama.cpp is not connected yet: it gets the one Add button.
    expect(html).toContain("<b>llama.cpp</b>");
    expect(html.match(/>Add</g)).toHaveLength(1);
    expect(html).toContain("32,768 tokens");
  });

  it("says where it looked when nothing answered", () => {
    const html = render(scan([]));
    expect(html).toContain("No model server answered on this PC.");
    expect(html).toContain("Ollama :11434, LM Studio :1234, llama.cpp :8080, vLLM :8000");
  });

  it("names a server that does not say what it is by its port", () => {
    expect(render(scan([{ kind: "openai-compatible", port: 1234, baseUrl: "http://127.0.0.1:1234/v1", models: [] }]))).toContain("<b>Server at port 1234</b>");
  });
});
