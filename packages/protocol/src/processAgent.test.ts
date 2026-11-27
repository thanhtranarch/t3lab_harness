import { describe, expect, it } from "vitest";
import { fallbackNeedsConsent, fallbackReasonFor, fallbackNote } from "./fallback.js";
import { PROCESS_TEMPLATES, ProcessAgentConfigSchema, parseJsonOutput, parseStreamLine, processArgs } from "./processAgent.js";

describe("process (JSON) agents (5.5)", () => {
  it("puts the message into the arguments, never through a shell", () => {
    expect(processArgs({ args: ["-p", "{{prompt}}", "--output-format", "json"], promptVia: "arg" }, "it's \"quoted\"; rm -rf /")).toEqual(["-p", "it's \"quoted\"; rm -rf /", "--output-format", "json"]);
    expect(processArgs({ args: ["--json"], promptVia: "arg" }, "hi")).toEqual(["--json", "hi"]);
    expect(processArgs({ args: ["-p", "{{prompt}}"], promptVia: "stdin" }, "hi")).toEqual(["-p"]);
  });

  it("reads one JSON result, or its last JSON line, and the error flag", () => {
    const cfg = { resultPath: "result", errorPath: "is_error" };
    expect(parseJsonOutput(cfg, '{"type":"result","result":"Done.","is_error":false}')).toEqual({ text: "Done." });
    expect(parseJsonOutput(cfg, 'warming up\n{"result":"Last line"}\n')).toEqual({ text: "Last line" });
    expect(parseJsonOutput(cfg, '{"result":"Not signed in","is_error":true}')).toEqual({ text: "Not signed in", error: "Not signed in" });
    expect(parseJsonOutput(cfg, "plain text")).toMatchObject({ error: expect.stringMatching(/^The output is not JSON/) });
    expect(parseJsonOutput(cfg, '{"answer":"x"}')).toEqual({ text: "", error: 'The JSON result has no "result" field' });
    expect(parseJsonOutput({ resultPath: "response", errorPath: "error" }, '{"response":"ok","error":{"message":"quota"}}')).toEqual({ text: "ok", error: "quota" });
    expect(parseJsonOutput(cfg, "")).toEqual({ text: "", error: "The program printed nothing" });
  });

  it("streams text pieces from JSON lines and takes the final line by its type", () => {
    const cfg = { resultPath: "result", textPath: "event.delta.text", resultType: "result", errorPath: "is_error" };
    expect(parseStreamLine(cfg, '{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"Hel"}}}')).toEqual({ delta: "Hel" });
    expect(parseStreamLine(cfg, '{"type":"result","result":"Hello","is_error":false}')).toEqual({ final: { text: "Hello" } });
    expect(parseStreamLine(cfg, "not json")).toEqual({});
  });

  it("templates are valid configs", () => {
    for (const t of PROCESS_TEMPLATES.filter((x) => x.id !== "custom")) {
      expect(ProcessAgentConfigSchema.safeParse({ id: "x", name: "X", type: "process", ...t.config }).success).toBe(true);
      expect(t.source).toMatch(/^https:\/\//);
    }
  });
});

describe("fallback rules (4.5)", () => {
  it("only local → cloud needs consent", () => {
    expect(fallbackNeedsConsent("this-pc", "cloud")).toBe(true);
    expect(fallbackNeedsConsent("lan", "cloud")).toBe(true);
    expect(fallbackNeedsConsent("this-pc", "lan")).toBe(false);
    expect(fallbackNeedsConsent("cloud", "cloud")).toBe(false);
    expect(fallbackNeedsConsent("cloud", "this-pc")).toBe(false);
    // An account whose place is not known counts as cloud, the safe side.
    expect(fallbackNeedsConsent("this-pc", undefined)).toBe(true);
  });

  it("moves on unreachable servers and retryable errors only", () => {
    expect(fallbackReasonFor({ code: "network", retryable: true })).toBe("unreachable");
    expect(fallbackReasonFor({ code: "http_503", retryable: true })).toBe("error");
    expect(fallbackReasonFor({ code: "auth", retryable: false })).toBeUndefined();
  });

  it("tells the user what happened", () => {
    const base = { requestId: "r", reason: "unreachable" as const, detail: "", consent: "chat" as const };
    expect(fallbackNote({ ...base, from: { accountId: "o", model: "m", label: "Ollama", where: "this-pc" }, to: { accountId: "a", model: "c", label: "Anthropic", where: "cloud" } })).toBe("Local server is down — answered by Anthropic (cloud).");
    expect(fallbackNote({ ...base, toLocal: true, consent: "not_needed", from: { accountId: "a", model: "c", label: "Anthropic", where: "cloud" }, to: { accountId: "o", model: "m", label: "Ollama", where: "this-pc" } })).toMatch(/answered by Ollama on this PC\. Answers may differ\.$/);
  });
});
