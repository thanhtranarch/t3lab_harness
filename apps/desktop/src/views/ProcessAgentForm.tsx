/**
 * "Add a command agent (JSON)" (docs/architecture.md 5.5 step 7): a CLI without ACP, run once
 * per message, read as one JSON result. Starts from a template checked against the vendor's
 * docs; the user edits the command. Saved in process-agents.json by the Core.
 */
import { PROCESS_LIMITED_NOTE, PROCESS_TEMPLATES, PROMPT_PLACEHOLDER, ProcessAgentConfigSchema, type AgentDescriptor, type ProcessAgentConfig } from "@t3lab/protocol";
import { useState } from "react";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";

/** Splits a typed argument line into arguments: spaces separate, "double quotes" keep spaces. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2]!);
  return out;
}

export const joinArgs = (args: string[]) => args.map((a) => (/[\s"]/.test(a) || a === "" ? `"${a.replace(/(["\\])/g, "\\$1")}"` : a)).join(" ");

export function ProcessAgentForm({ initial, onSaved, onClose }: { initial?: ProcessAgentConfig; onSaved: (a: AgentDescriptor) => void; onClose: () => void }) {
  const t = useT();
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
  const tpl = PROCESS_TEMPLATES.find((x) => x.id === template);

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
    <div className="proc-form t3-card" role="dialog" aria-label={t("proc.cmdAgent")}>
      <h3 className="t3-title">{initial ? t("proc.editName", { name: initial.name }) : t("agents.addCmd")}</h3>
      <p className="t3-muted hint"><span className="t3-tag tag-write">{t("agents.limited")}</span> {t("labels.processLimited")} {t("proc.useFor")}</p>
      {!initial && (
        <label className="t3-field">
          <span className="t3-label">{t("proc.startFrom")}</span>
          <select className="t3-select" value={template} onChange={(e) => pick(e.target.value)}>
            {PROCESS_TEMPLATES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          {tpl?.source && <span className="t3-faint hint">{t.rich("proc.checkedAgainst", { src: <span className="t3-data">{tpl.source}</span> })}{tpl.note ? `. ${tpl.note}` : ""}</span>}
        </label>
      )}
      <div className="proc-grid">
        <label className="t3-field"><span className="t3-label">Id</span><input className="t3-input t3-data" value={id} disabled={!!initial} onChange={(e) => setId(e.target.value)} placeholder="my-cli" /></label>
        <label className="t3-field"><span className="t3-label">{t("common.name")}</span><input className="t3-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="My CLI" /></label>
        <label className="t3-field"><span className="t3-label">{t("agents.program")}</span><input className="t3-input t3-data" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="tool" spellCheck={false} /></label>
        <label className="t3-field"><span className="t3-label">{t("proc.timeout")}</span><input className="t3-input t3-data" type="number" min={5} max={3600} value={timeout} onChange={(e) => setTimeoutS(e.target.value)} /></label>
      </div>
      <label className="t3-field">
        <span className="t3-label">{t("proc.args")}</span>
        <input className="t3-input t3-data" value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
        <span className="t3-faint hint">{t("proc.placeholder", { ph: PROMPT_PLACEHOLDER })}</span>
      </label>
      <div className="proc-grid">
        <label className="t3-field">
          <span className="t3-label">{t("proc.goesTo")}</span>
          <select className="t3-select" value={promptVia} onChange={(e) => setPromptVia(e.target.value as "arg" | "stdin")}><option value="arg">{t("proc.theArgs")}</option><option value="stdin">{t("proc.stdin")}</option></select>
        </label>
        <label className="t3-field">
          <span className="t3-label">{t("proc.output")}</span>
          <select className="t3-select" value={output} onChange={(e) => setOutput(e.target.value as "json" | "stream-json")}><option value="json">{t("proc.oneJson")}</option><option value="stream-json">{t("proc.jsonLines")}</option></select>
        </label>
        <label className="t3-field"><span className="t3-label">{t("proc.answerField")}</span><input className="t3-input t3-data" value={resultPath} onChange={(e) => setResultPath(e.target.value)} placeholder="result" /></label>
        <label className="t3-field"><span className="t3-label">{t("proc.errorField")}</span><input className="t3-input t3-data" value={errorPath} onChange={(e) => setErrorPath(e.target.value)} placeholder="is_error" /></label>
        {output === "stream-json" && (
          <>
            <label className="t3-field"><span className="t3-label">{t("proc.textField")}</span><input className="t3-input t3-data" value={textPath} onChange={(e) => setTextPath(e.target.value)} placeholder="event.delta.text" /></label>
            <label className="t3-field"><span className="t3-label">{t("proc.finalType")}</span><input className="t3-input t3-data" value={resultType} onChange={(e) => setResultType(e.target.value)} placeholder="result" /></label>
          </>
        )}
      </div>
      <p className="t3-faint hint">{t("proc.savedOff")}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()}>{t("proc.saveAgent")}</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}
