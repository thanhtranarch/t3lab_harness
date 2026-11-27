/**
 * "Add a command agent (JSON)" (docs/architecture.md 5.5 step 7): a CLI without ACP, run once
 * per message, read as one JSON result. Starts from a template checked against the vendor's
 * docs; the user edits the command. Saved in process-agents.json by the Core.
 */
import { PROCESS_LIMITED_NOTE, PROCESS_TEMPLATES, PROMPT_PLACEHOLDER, ProcessAgentConfigSchema, type AgentDescriptor, type ProcessAgentConfig } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";

/** Splits a typed argument line into arguments: spaces separate, "double quotes" keep spaces. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2]!);
  return out;
}

export const joinArgs = (args: string[]) => args.map((a) => (/[\s"]/.test(a) || a === "" ? `"${a.replace(/(["\\])/g, "\\$1")}"` : a)).join(" ");

export function ProcessAgentForm({ initial, onSaved, onClose }: { initial?: ProcessAgentConfig; onSaved: (a: AgentDescriptor) => void; onClose: () => void }) {
  const core = useCore();
  const [template, setTemplate] = useState(initial ? "" : PROCESS_TEMPLATES[0]!.id);
  const base = initial ?? { id: "", name: "", type: "process" as const, ...PROCESS_TEMPLATES[0]!.config };
  const [id, setId] = useState(base.id);
  const [name, setName] = useState(base.name);
  const [command, setCommand] = useState(base.command);
  const [args, setArgs] = useState(joinArgs(base.args ?? []));
  const [output, setOutput] = useState<"json" | "stream-json">(base.output ?? "json");
  const [promptVia, setPromptVia] = useState<"arg" | "stdin">(base.promptVia ?? "arg");
  const [resultPath, setResultPath] = useState(base.resultPath ?? "result");
  const [errorPath, setErrorPath] = useState(base.errorPath ?? "");
  const [textPath, setTextPath] = useState(base.textPath ?? "");
  const [resultType, setResultType] = useState(base.resultType ?? "");
  const [timeout, setTimeoutS] = useState(String(Math.round((base.timeoutMs ?? 600_000) / 1000)));
  const [error, setError] = useState<string>();
  const t = PROCESS_TEMPLATES.find((x) => x.id === template);

  const pick = (tid: string) => {
    setTemplate(tid);
    const x = PROCESS_TEMPLATES.find((y) => y.id === tid);
    if (!x) return;
    setCommand(x.config.command);
    setArgs(joinArgs(x.config.args ?? []));
    setOutput(x.config.output ?? "json");
    setPromptVia(x.config.promptVia ?? "arg");
    setResultPath(x.config.resultPath ?? "result");
    setErrorPath(x.config.errorPath ?? "");
    setTextPath(x.config.textPath ?? "");
    setResultType(x.config.resultType ?? "");
  };

  const save = async () => {
    setError(undefined);
    const parsed = ProcessAgentConfigSchema.safeParse({
      id: id.trim(), name: name.trim(), type: "process", command: command.trim(), args: splitArgs(args), promptVia, output, resultPath: resultPath.trim() || "result",
      ...(errorPath.trim() ? { errorPath: errorPath.trim() } : {}), ...(output === "stream-json" && textPath.trim() ? { textPath: textPath.trim() } : {}), ...(output === "stream-json" && resultType.trim() ? { resultType: resultType.trim() } : {}),
      timeoutMs: Math.round(Number(timeout) * 1000), enabled: false,
    });
    if (!parsed.success) return setError(parsed.error.issues.map((i) => `${i.path.join(".") || "form"}: ${i.message}`).join("; "));
    try {
      onSaved(await core.call("agents.saveProcess", { config: parsed.data }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="proc-form t3-card" role="dialog" aria-label="Command agent">
      <h3 className="t3-title">{initial ? `Edit ${initial.name}` : "Add a command agent (JSON)"}</h3>
      <p className="t3-muted hint"><span className="t3-tag tag-write">Limited</span> {PROCESS_LIMITED_NOTE} Use it for a CLI that has no ACP mode; prefer the ACP entries above when the program has one.</p>
      {!initial && (
        <label className="t3-field">
          <span className="t3-label">Start from</span>
          <select className="t3-select" value={template} onChange={(e) => pick(e.target.value)}>
            {PROCESS_TEMPLATES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          {t?.source && <span className="t3-faint hint">Checked against <span className="t3-data">{t.source}</span>{t.note ? `. ${t.note}` : ""}</span>}
        </label>
      )}
      <div className="proc-grid">
        <label className="t3-field"><span className="t3-label">Id</span><input className="t3-input t3-data" value={id} disabled={!!initial} onChange={(e) => setId(e.target.value)} placeholder="my-cli" /></label>
        <label className="t3-field"><span className="t3-label">Name</span><input className="t3-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="My CLI" /></label>
        <label className="t3-field"><span className="t3-label">Program</span><input className="t3-input t3-data" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="tool" spellCheck={false} /></label>
        <label className="t3-field"><span className="t3-label">Timeout (seconds)</span><input className="t3-input t3-data" type="number" min={5} max={3600} value={timeout} onChange={(e) => setTimeoutS(e.target.value)} /></label>
      </div>
      <label className="t3-field">
        <span className="t3-label">Arguments</span>
        <input className="t3-input t3-data" value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
        <span className="t3-faint hint">{PROMPT_PLACEHOLDER} is replaced by your message, as one argument; no shell reads it. Without it the message is the last argument.</span>
      </label>
      <div className="proc-grid">
        <label className="t3-field">
          <span className="t3-label">Message goes to</span>
          <select className="t3-select" value={promptVia} onChange={(e) => setPromptVia(e.target.value as "arg" | "stdin")}><option value="arg">The arguments</option><option value="stdin">The program's input (stdin)</option></select>
        </label>
        <label className="t3-field">
          <span className="t3-label">Output</span>
          <select className="t3-select" value={output} onChange={(e) => setOutput(e.target.value as "json" | "stream-json")}><option value="json">One JSON result</option><option value="stream-json">JSON lines (stream)</option></select>
        </label>
        <label className="t3-field"><span className="t3-label">Answer field</span><input className="t3-input t3-data" value={resultPath} onChange={(e) => setResultPath(e.target.value)} placeholder="result" /></label>
        <label className="t3-field"><span className="t3-label">Error field (optional)</span><input className="t3-input t3-data" value={errorPath} onChange={(e) => setErrorPath(e.target.value)} placeholder="is_error" /></label>
        {output === "stream-json" && (
          <>
            <label className="t3-field"><span className="t3-label">Text piece field</span><input className="t3-input t3-data" value={textPath} onChange={(e) => setTextPath(e.target.value)} placeholder="event.delta.text" /></label>
            <label className="t3-field"><span className="t3-label">Final line type</span><input className="t3-input t3-data" value={resultType} onChange={(e) => setResultType(e.target.value)} placeholder="result" /></label>
          </>
        )}
      </div>
      <p className="t3-faint hint">It is saved turned off. Turn it on in the list after reading its notice; it runs only when you send it a message.</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()}>Save agent</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
