/**
 * Builder → Tools: HTTP and script tools the user makes. Each tool has a title and description the
 * model reads, a JSON input schema, and either an HTTP request (URL, headers and body templates with
 * {{input.x}} and {{secret.NAME}}) or a Python / Node script (JSON on stdin, answer on stdout).
 * Test runs the form's tool once with sample input. Keys go to the OS keychain (desktop) or the
 * Core's memory (browser); never into the tool file.
 */
import { USER_TOOL_BODY_TYPES, USER_TOOL_HTTP_METHODS, USER_TOOL_NETWORK, USER_TOOL_RUNTIMES, USER_TOOL_SANDBOX, sampleInput, userToolKeyRef, type UserTool, type UserToolSandboxGuard, type UserToolSandboxReport, type UserToolTestResult } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { keychain } from "../core/secrets";
import { useCore } from "../core/useCore";
import { SCRIPT_STARTERS, defToForm, emptyForm, formToInput, parseObject, splitNames, toToolId, type ToolForm } from "../core/userTools";
import { useT, type MessageKey } from "../i18n";

const GUARD_KEY: Record<UserToolSandboxGuard, MessageKey> = {
  heap: "utool.guardHeap", memory: "utool.guardMemory", cpu: "utool.guardCpu", processes: "utool.guardProcesses",
  network: "utool.guardNetwork", files: "utool.guardFiles", clipboard: "utool.guardClipboard",
};

/** What isolated a script run: the mechanisms, what they enforced and what they did not. */
function SandboxReport({ s }: { s: UserToolSandboxReport }) {
  const t = useT();
  const list = (gs: UserToolSandboxGuard[]) => gs.map((g) => t(GUARD_KEY[g])).join(", ");
  return (
    <ul className="utool-sandbox t3-faint hint">
      <li>{s.via.length ? t("utool.isolation", { via: s.via.join(" + ") }) : t("utool.isolationNone")}</li>
      {s.enforced.length > 0 && <li>{t("utool.enforced", { list: list(s.enforced) })}</li>}
      {s.notEnforced.length > 0 && <li>{t("utool.notEnforced", { list: list(s.notEnforced) })}</li>}
      {s.hit && <li className="err">{t("utool.limitHit", { limit: t(GUARD_KEY[s.hit]) })}</li>}
    </ul>
  );
}

function KeyField({ toolId, name, set, onSaved }: { toolId: string; name: string; set: boolean; onSaved: (isSet: boolean) => void }) {
  const t = useT();
  const core = useCore();
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const save = async () => {
    setStatus(undefined);
    try {
      await core.call("userTools.setSecret", { id: toolId, name, value: value.trim() });
      // In the desktop app the key also goes to the OS keychain, so it is there after a restart.
      await keychain()?.set(userToolKeyRef(toolId, name), value.trim());
      setValue("");
      setStatus({ ok: true, text: t("common.saved") });
      onSaved(true);
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };
  const forget = async () => {
    setStatus(undefined);
    try {
      await core.call("userTools.setSecret", { id: toolId, name, value: null });
      await keychain()?.remove(userToolKeyRef(toolId, name));
      onSaved(false);
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <div className="utool-key">
      <span className="t3-data">{name}</span>
      <span className={`t3-status ${set ? "t3-status--ok" : "t3-status--ring"}`}>{set ? t("utool.keySet") : t("utool.keyMissing")}</span>
      <input className="t3-input t3-data" type="password" autoComplete="off" aria-label={t("utool.keyValue", { name })} value={value} onChange={(e) => setValue(e.target.value)} />
      <button className="t3-btn t3-btn--sm" disabled={!value.trim() || !toolId} onClick={() => void save()}>{t("utool.setKey")}</button>
      {set && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void forget()}>{t("utool.forgetKey")}</button>}
      {status && <span className={`hint${status.ok ? " t3-faint" : " err"}`} role="status">{status.text}</span>}
    </div>
  );
}

export function TestResult({ r }: { r: UserToolTestResult }) {
  const t = useT();
  return (
    <div className="utool-result" role="status">
      <p className={r.ok ? "t3-muted" : "hint err"}>
        {r.ok ? t("utool.testOk", { time: (r.durationMs / 1000).toFixed(2) }) : t("utool.testFail", { time: (r.durationMs / 1000).toFixed(2), error: r.error ?? "" })}
      </p>
      {r.http && (
        <>
          <span className="t3-label">{t("utool.request")}</span>
          <pre className="t3-data utool-pre">{[`${r.http.request.method} ${r.http.request.url}`, ...Object.entries(r.http.request.headers).map(([k, v]) => `${k}: ${v}`), ...(r.http.request.body ? ["", r.http.request.body] : [])].join("\n")}</pre>
          {r.http.status !== undefined && (
            <>
              <span className="t3-label">{t("utool.response")}</span>
              <pre className="t3-data utool-pre">{[`HTTP ${r.http.status} ${r.http.statusText ?? ""}`, ...(r.http.contentType ? [`Content-Type: ${r.http.contentType}`] : []), ...(r.http.body !== undefined ? ["", r.http.body] : [])].join("\n")}</pre>
            </>
          )}
        </>
      )}
      {r.script && (
        <>
          <span className="t3-label">{t("utool.ran", { command: r.script.command, code: r.script.exitCode ?? "–" })}</span>
          {r.script.sandbox && <SandboxReport s={r.script.sandbox} />}
          <span className="t3-label">stdout</span>
          <pre className="t3-data utool-pre">{r.script.stdout || " "}</pre>
          {r.script.stderr && (<><span className="t3-label">stderr</span><pre className="t3-data utool-pre">{r.script.stderr}</pre></>)}
        </>
      )}
      <span className="t3-label">{t("utool.modelSees")}</span>
      <pre className="t3-data utool-pre">{r.output}</pre>
    </div>
  );
}

export function ToolEditor({ initial, saved, python, onDone }: { initial: ToolForm; saved?: UserTool; python: boolean; onDone: (reload: boolean) => void }) {
  const t = useT();
  const core = useCore();
  const [f, setF] = useState(initial);
  const [sample, setSample] = useState(() => {
    const s = parseObject(initial.schema);
    return JSON.stringify(s.ok ? sampleInput(s.value) : {}, null, 2);
  });
  const [result, setResult] = useState<UserToolTestResult>();
  const [busy, setBusy] = useState<"test" | "save">();
  const [error, setError] = useState<string>();
  const [keysSet, setKeysSet] = useState<Record<string, boolean>>(saved?.secretsSet ?? {});
  const set = (p: Partial<ToolForm>) => setF((x) => {
    const next = { ...x, ...p };
    if (!next.idEdited && "title" in p) next.id = toToolId(next.title);
    return next;
  });
  const built = formToInput(f);
  const toolId = built.ok ? built.tool.id : f.id;
  const names = splitNames(f.secrets);
  const canSave = built.ok && !!f.title.trim() && !!f.description.trim() && (f.kind === "http" ? !!f.url.trim() : !!f.script.trim());

  const run = async (what: "test" | "save") => {
    if (!built.ok) return setError(t("utool.badSchema"));
    setBusy(what);
    setError(undefined);
    try {
      if (what === "test") {
        const input = parseObject(sample);
        if (!input.ok) throw new Error(t("utool.badSample", { error: input.error }));
        setResult(undefined);
        setResult(await core.call("userTools.test", { tool: built.tool, input: input.value }));
      } else {
        // A new tool must not replace a saved one with the same id (and take over its keys).
        await core.call("userTools.save", { tool: built.tool, ...(saved ? {} : { create: true }) });
        onDone(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section className="t3-card utool-edit" aria-label={saved ? t("utool.editAria", { name: saved.def.title }) : t("utool.newAria")}>
      <div className="ext-grid">
        <label className="t3-field"><span className="t3-label">{t("utool.title")}</span>
          <input className="t3-input" maxLength={100} value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder={f.kind === "http" ? t("utool.titlePhHttp") : t("utool.titlePhScript")} /></label>
        <label className="t3-field"><span className="t3-label">{t("utool.id")}</span>
          <input className="t3-input t3-data" maxLength={40} value={f.id} disabled={!!saved} onChange={(e) => set({ id: e.target.value, idEdited: true })} />
          <span className="t3-faint hint">{t("utool.idHint", { id: `user.${toolId}` })}</span></label>
        <label className="t3-field ext-wide"><span className="t3-label">{t("utool.description")}</span>
          <textarea className="t3-textarea" rows={2} maxLength={2000} value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder={t("utool.descriptionPh")} /></label>
        <label className="t3-field ext-wide"><span className="t3-label">{t("utool.schema")}</span>
          <textarea className="t3-textarea t3-data utool-code" rows={6} spellCheck={false} value={f.schema} onChange={(e) => set({ schema: e.target.value })} />
          {!built.ok && <span className="hint err">{t("utool.badSchema")}</span>}</label>
      </div>

      {f.kind === "http" ? (
        <div className="ext-grid">
          <label className="t3-field"><span className="t3-label">{t("utool.method")}</span>
            <select className="t3-select" value={f.method} onChange={(e) => set({ method: e.target.value as ToolForm["method"] })}>
              {USER_TOOL_HTTP_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select></label>
          <label className="t3-field ext-wide"><span className="t3-label">{t("utool.url")}</span>
            <input className="t3-input t3-data" value={f.url} spellCheck={false} onChange={(e) => set({ url: e.target.value })} placeholder="https://api.example.com/v1/items?q={{input.query}}" />
            <span className="t3-faint hint">{t("utool.urlHint")}</span></label>
          <label className="t3-field ext-wide"><span className="t3-label">{t("utool.headers")}</span>
            <textarea className="t3-textarea t3-data" rows={2} spellCheck={false} value={f.headers} onChange={(e) => set({ headers: e.target.value })} placeholder={"Authorization: Bearer {{secret.API_KEY}}\nAccept: application/json"} /></label>
          {f.method !== "GET" && (
            <>
              <label className="t3-field"><span className="t3-label">{t("utool.bodyType")}</span>
                <select className="t3-select" value={f.bodyType} onChange={(e) => set({ bodyType: e.target.value as ToolForm["bodyType"] })}>
                  {USER_TOOL_BODY_TYPES.map((b) => <option key={b} value={b}>{b === "json" ? "JSON" : b === "form" ? t("utool.bodyForm") : t("utool.bodyText")}</option>)}
                </select></label>
              <label className="t3-field ext-wide"><span className="t3-label">{t("utool.body")}</span>
                <textarea className="t3-textarea t3-data utool-code" rows={4} spellCheck={false} value={f.body} onChange={(e) => set({ body: e.target.value })} placeholder={'{ "query": "{{input.query}}", "limit": 10 }'} />
                <span className="t3-faint hint">{t("utool.bodyHint")}</span></label>
            </>
          )}
          <label className="t3-field"><span className="t3-label">{t("utool.pick")}</span>
            <input className="t3-input t3-data" value={f.pick} spellCheck={false} onChange={(e) => set({ pick: e.target.value })} placeholder="/data/items" /></label>
        </div>
      ) : (
        <div className="ext-grid">
          <div className="t3-field"><span className="t3-label">{t("utool.runtime")}</span>
            <div className="ext-row" role="radiogroup" aria-label={t("utool.runtime")}>
              {USER_TOOL_RUNTIMES.map((r) => (
                <button key={r} role="radio" aria-checked={f.runtime === r} className={`t3-btn t3-btn--sm${f.runtime === r ? " t3-btn--primary" : ""}`}
                  onClick={() => set({ runtime: r, ...(f.script === SCRIPT_STARTERS[f.runtime] ? { script: SCRIPT_STARTERS[r] } : {}) })}>
                  {r === "python" ? "Python" : "Node.js"}
                </button>
              ))}
            </div>
            {f.runtime === "python" && !python && <span className="hint err">{t("utool.noUv")}</span>}
          </div>
          <label className="t3-field ext-wide"><span className="t3-label">{t("utool.script")}</span>
            <textarea className="t3-textarea t3-data utool-code" rows={10} spellCheck={false} value={f.script} onChange={(e) => set({ script: e.target.value })} />
            <span className="t3-faint hint">{f.runtime === "python" ? t("utool.scriptHintPy") : t("utool.scriptHintNode")}</span></label>
          <label className="t3-field"><span className="t3-label">{t("utool.env")}</span>
            <textarea className="t3-textarea t3-data" rows={2} spellCheck={false} value={f.env} onChange={(e) => set({ env: e.target.value })} placeholder="UNITS=metric" /></label>
          <fieldset className="t3-field ext-wide utool-sandbox-fields">
            <legend className="t3-label">{t("utool.sandbox")}</legend>
            <div className="ext-row">
              <label className="t3-field"><span className="t3-label">{t("utool.memoryMb")}</span>
                <input className="t3-input t3-data" inputMode="numeric" value={f.memoryMb} onChange={(e) => set({ memoryMb: e.target.value })}
                  aria-describedby="utool-sandbox-hint" placeholder={String(USER_TOOL_SANDBOX.memoryMb.default)} /></label>
              <label className="t3-field"><span className="t3-label">{t("utool.cpuS")}</span>
                <input className="t3-input t3-data" inputMode="numeric" value={f.cpuS} onChange={(e) => set({ cpuS: e.target.value })}
                  aria-describedby="utool-sandbox-hint" placeholder={String(USER_TOOL_SANDBOX.cpuSeconds.default)} /></label>
              <label className="t3-field"><span className="t3-label">{t("utool.network")}</span>
                <select className="t3-select" value={f.network} onChange={(e) => set({ network: e.target.value as ToolForm["network"] })}>
                  {USER_TOOL_NETWORK.map((n) => <option key={n} value={n}>{n === "none" ? t("utool.networkNone") : t("utool.networkAllowed")}</option>)}
                </select></label>
            </div>
            <span id="utool-sandbox-hint" className="t3-faint hint">{t("utool.sandboxHint", { processes: USER_TOOL_SANDBOX.processes })}</span>
          </fieldset>
        </div>
      )}

      <div className="ext-grid">
        <label className="t3-field"><span className="t3-label">{t("utool.keys")}</span>
          <input className="t3-input t3-data" value={f.secrets} spellCheck={false} onChange={(e) => set({ secrets: e.target.value })} placeholder="API_KEY" />
          <span className="t3-faint hint">{f.kind === "http" ? t("utool.keysHintHttp") : t("utool.keysHintScript")}</span></label>
        <label className="t3-field"><span className="t3-label">{t("utool.timeout")}</span>
          <input className="t3-input t3-data" inputMode="decimal" value={f.timeoutS} onChange={(e) => set({ timeoutS: e.target.value })} /></label>
        <label className="t3-field"><span className="t3-label">{t("utool.maxKb")}</span>
          <input className="t3-input t3-data" inputMode="decimal" value={f.maxKb} onChange={(e) => set({ maxKb: e.target.value })} /></label>
      </div>
      {names.length > 0 && (
        <div className="utool-keys">
          {names.map((n) => <KeyField key={n} toolId={toolId} name={n} set={!!keysSet[n]} onSaved={(on) => setKeysSet((k) => ({ ...k, [n]: on }))} />)}
          <p className="t3-faint hint">{keychain() ? t("utool.keysShell") : t("utool.keysBrowser")}</p>
        </div>
      )}
      <p className="t3-faint hint">{f.kind === "http" ? t("utool.riskHttp") : t("utool.riskScript")}</p>

      <div className="utool-test">
        <label className="t3-field"><span className="t3-label">{t("utool.sample")}</span>
          <textarea className="t3-textarea t3-data utool-code" rows={4} spellCheck={false} value={sample} onChange={(e) => setSample(e.target.value)} /></label>
        {result && <TestResult r={result} />}
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="ext-row">
        <button className="t3-btn" disabled={!canSave || !!busy} onClick={() => void run("test")}>{busy === "test" ? t("utool.testing") : t("utool.test")}</button>
        <button className="t3-btn t3-btn--primary" disabled={!canSave || !!busy} onClick={() => void run("save")}>{t("common.save")}</button>
        <button className="t3-btn t3-btn--ghost" disabled={busy === "save"} onClick={() => onDone(false)}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}

export function UserToolsPanel() {
  const t = useT();
  const core = useCore();
  const [tools, setTools] = useState<UserTool[]>([]);
  const [python, setPython] = useState(true);
  const [editing, setEditing] = useState<{ form: ToolForm; saved?: UserTool }>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => core.call("userTools.list", {}).then((r) => { setTools(r.tools); setPython(r.python); }, (e: Error) => setError(e.message)), [core]);
  useEffect(() => {
    void load();
  }, [load]);
  const act = (fn: () => Promise<unknown>) => {
    setError(undefined);
    void fn().then(load, (e: Error) => setError(e.message));
  };
  const remove = (x: UserTool) => act(async () => {
    await core.call("userTools.remove", { id: x.def.id });
    const kc = keychain();
    for (const ref of Object.values(x.keyRefs)) await kc?.remove(ref).catch(() => {});
  });

  return (
    <section className="hub2-panel" aria-label={t("utool.heading")}>
      <h2 className="t3-title">{t("utool.heading")}</h2>
      <p className="t3-muted lead">{t("utool.lead")}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      {tools.length === 0 && !editing && <p className="t3-muted">{t("utool.none")}</p>}
      {tools.length > 0 && (
        <table className="t3-table">
          <thead><tr><th>{t("utool.title")}</th><th>{t("utool.kind")}</th><th>{t("utool.risk")}</th><th>{t("utool.on")}</th><th /></tr></thead>
          <tbody>
            {tools.map((x) => (
              <tr key={x.def.id}>
                <td>{x.def.title} <span className="t3-data t3-faint">user.{x.def.id}</span></td>
                <td className="t3-data">{x.def.kind === "http" ? `HTTP ${x.def.method}` : x.def.runtime === "python" ? "Python" : "Node.js"}</td>
                <td>{x.def.kind === "http" ? t("utool.riskNetwork") : t("utool.riskExecute")}</td>
                <td><input type="checkbox" aria-label={t("utool.enable", { name: x.def.title })} checked={x.def.enabled} onChange={(e) => act(() => core.call("userTools.setEnabled", { id: x.def.id, enabled: e.target.checked }))} /></td>
                <td className="ext-actions">
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!editing} onClick={() => setEditing({ form: defToForm(x.def), saved: x })}>{t("common.edit")}</button>
                  <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!editing} onClick={() => remove(x)}>{t("common.delete")}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing ? (
        <ToolEditor key={editing.saved?.def.id ?? "new"} initial={editing.form} {...(editing.saved ? { saved: editing.saved } : {})} python={python}
          onDone={(reload) => { setEditing(undefined); if (reload) void load(); }} />
      ) : (
        <div className="ext-row">
          <button className="t3-btn t3-btn--sm" onClick={() => setEditing({ form: emptyForm("http") })}><i className="codicon codicon-globe" aria-hidden="true" /> {t("utool.newHttp")}</button>
          <button className="t3-btn t3-btn--sm" onClick={() => setEditing({ form: emptyForm("script") })}><i className="codicon codicon-terminal" aria-hidden="true" /> {t("utool.newScript")}</button>
        </div>
      )}
    </section>
  );
}
