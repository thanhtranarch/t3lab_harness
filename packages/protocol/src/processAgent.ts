/**
 * The limited "process (JSON)" agent type (docs/architecture.md 5.5 step 7): for a CLI without
 * ACP, the harness runs a command once per message in the project folder (for example
 * `tool -p <prompt> --output-format json`) and reads one JSON result from its output, or JSON
 * lines when the command streams. It gets no harness tools, no approval round trip and no writes
 * through the harness, so the UI marks it "Limited". The program's own tools, if it has any, run
 * under its own rules, which the harness cannot see.
 */
import { z } from "zod";

/** Placeholder in the arguments for the message text. */
export const PROMPT_PLACEHOLDER = "{{prompt}}";

export const PROCESS_TIMEOUT_DEFAULT_MS = 10 * 60_000;

export const ProcessAgentConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "lower-case letters, digits, - and _ (at most 40)").refine((s) => s !== "native", "native is the built-in agent"),
  name: z.string().trim().min(1).max(60),
  vendor: z.string().max(60).optional(),
  description: z.string().max(300).optional(),
  type: z.literal("process"),
  command: z.string().trim().min(1).max(1000),
  /** `{{prompt}}` is replaced by the message; without it (and promptVia "arg") the message is the last argument. */
  args: z.array(z.string().max(2000)).max(40).default([]),
  env: z.record(z.string()).default({}),
  enabled: z.boolean().default(true),
  /** arg: the message goes in the arguments. stdin: it is written to the program's input, which is then closed. */
  promptVia: z.enum(["arg", "stdin"]).default("arg"),
  /** json: one JSON object on stdout at the end. stream-json: one JSON object per line. */
  output: z.enum(["json", "stream-json"]).default("json"),
  /** Dot path of the answer text in the result object, e.g. "result" or "response". */
  resultPath: z.string().trim().min(1).max(200).default("result"),
  /** Dot path whose truthy value means the run failed (e.g. "is_error" or "error"). */
  errorPath: z.string().trim().max(200).optional(),
  /** stream-json: dot path of a text piece on a line, streamed into the chat (e.g. "event.delta.text"). */
  textPath: z.string().trim().max(200).optional(),
  /** stream-json: the value of the line's `type` that marks the final result line (e.g. "result"). */
  resultType: z.string().trim().max(100).optional(),
  /** The run is stopped after this long. */
  timeoutMs: z.number().int().min(5_000).max(3_600_000).default(PROCESS_TIMEOUT_DEFAULT_MS),
});
export type ProcessAgentConfig = z.infer<typeof ProcessAgentConfigSchema>;
export type ProcessAgentInput = z.input<typeof ProcessAgentConfigSchema>;

/** What the UI says about this agent type, everywhere it is shown. */
export const PROCESS_LIMITED_NOTE =
  "Limited: runs the command once per message and reads one JSON answer. It gets no harness tools, asks no approvals and writes nothing through the harness. The program's own tools, if any, run under its own rules, which the harness cannot see.";

/**
 * Starting points for the form. Each was checked against the vendor's own documentation
 * (docs/architecture.md 5.5); the user still picks and edits the command.
 */
export const PROCESS_TEMPLATES: { id: string; label: string; source: string; note?: string; config: Omit<ProcessAgentInput, "id" | "name" | "type"> }[] = [
  {
    id: "claude-print-json",
    label: "Claude Code, print mode (one JSON result)",
    source: "https://code.claude.com/docs/en/headless",
    note: "Claude Code also has an ACP adapter (pre-filled entry); prefer it for tools and approvals.",
    config: { command: "claude", args: ["-p", PROMPT_PLACEHOLDER, "--output-format", "json"], output: "json", resultPath: "result", errorPath: "is_error" },
  },
  {
    id: "claude-print-stream",
    label: "Claude Code, print mode (stream-json lines)",
    source: "https://code.claude.com/docs/en/headless",
    config: { command: "claude", args: ["-p", PROMPT_PLACEHOLDER, "--output-format", "stream-json", "--verbose", "--include-partial-messages"], output: "stream-json", textPath: "event.delta.text", resultType: "result", resultPath: "result", errorPath: "is_error" },
  },
  {
    id: "gemini-headless-json",
    label: "Gemini CLI, headless (one JSON result)",
    source: "https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md",
    note: "Only with a Gemini API key. A Google sign-in through other software breaks Google's terms (4.3 rule 9).",
    config: { command: "gemini", args: ["-p", PROMPT_PLACEHOLDER, "--output-format", "json"], output: "json", resultPath: "response", errorPath: "error" },
  },
  {
    id: "custom",
    label: "Custom command",
    source: "",
    config: { command: "", args: [PROMPT_PLACEHOLDER], output: "json", resultPath: "result" },
  },
];

/** Value at a dot path ("event.delta.text", "items.0.text"). */
export function atPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split(".").filter(Boolean)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

/** The arguments with the message in place; with promptVia "arg" and no placeholder, it goes last. */
export function processArgs(cfg: Pick<ProcessAgentConfig, "args" | "promptVia">, prompt: string): string[] {
  if (cfg.promptVia === "stdin") return cfg.args.filter((a) => a !== PROMPT_PLACEHOLDER).map((a) => a.replaceAll(PROMPT_PLACEHOLDER, ""));
  const has = cfg.args.some((a) => a.includes(PROMPT_PLACEHOLDER));
  const args = cfg.args.map((a) => a.replaceAll(PROMPT_PLACEHOLDER, prompt));
  return has ? args : [...args, prompt];
}

export interface ProcessResult {
  text: string;
  error?: string;
}

const errText = (v: unknown, fallback: string): string => (typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { message?: unknown }).message === "string" ? (v as { message: string }).message : fallback);

/** Reads one result object: the answer at resultPath, or the error. */
export function readResult(cfg: Pick<ProcessAgentConfig, "resultPath" | "errorPath">, obj: unknown): ProcessResult {
  const err = cfg.errorPath ? atPath(obj, cfg.errorPath) : undefined;
  const value = atPath(obj, cfg.resultPath);
  const text = typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value);
  if (err) return { text, error: errText(err, text || "The program reported an error") };
  if (value === undefined) return { text: "", error: `The JSON result has no "${cfg.resultPath}" field` };
  return { text };
}

/** Parses the output of a json-mode run: the whole output, else its last line that is JSON. */
export function parseJsonOutput(cfg: Pick<ProcessAgentConfig, "resultPath" | "errorPath">, stdout: string): ProcessResult {
  const whole = stdout.trim();
  if (!whole) return { text: "", error: "The program printed nothing" };
  const tryParse = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  let obj = tryParse(whole);
  if (obj === undefined) {
    const lines = whole.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0 && obj === undefined; i--) obj = tryParse(lines[i]!);
  }
  if (obj === undefined || obj === null || typeof obj !== "object") return { text: "", error: `The output is not JSON: ${whole.slice(0, 200)}` };
  return readResult(cfg, obj);
}

/** One line of a stream-json run: a text piece to stream, and/or the final result. */
export function parseStreamLine(cfg: Pick<ProcessAgentConfig, "resultPath" | "errorPath" | "textPath" | "resultType">, line: string): { delta?: string; final?: ProcessResult } {
  const t = line.trim();
  if (!t) return {};
  let obj: unknown;
  try {
    obj = JSON.parse(t);
  } catch {
    return {};
  }
  if (!obj || typeof obj !== "object") return {};
  const out: { delta?: string; final?: ProcessResult } = {};
  if (cfg.textPath) {
    const d = atPath(obj, cfg.textPath);
    if (typeof d === "string" && d) out.delta = d;
  }
  const type = (obj as { type?: unknown }).type;
  if (cfg.resultType ? type === cfg.resultType : atPath(obj, cfg.resultPath) !== undefined) out.final = readResult(cfg, obj);
  return out;
}
