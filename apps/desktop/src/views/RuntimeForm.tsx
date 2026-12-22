import type { AgentDescriptor } from "@t3lab/protocol";
import { useState } from "react";
import type { CoreClient } from "../core/client";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { Info } from "./Sections";

/** One environment variable in the form. A stored one has no value in the form: values are write-only. */
export interface RuntimeRow {
  name: string;
  /** Typed in this session. Empty for a stored variable the user has not retyped. */
  value: string;
  /** The Core already holds a value under this name. */
  stored: boolean;
}

export interface RuntimeDraft {
  program: string;
  rows: RuntimeRow[];
}

/** The form's start: the program path and the variable names the Core holds. Never the values. */
export function initialDraft(a: Pick<AgentDescriptor, "runtime">): RuntimeDraft {
  return {
    program: a.runtime?.program ?? "",
    rows: Object.keys(a.runtime?.env ?? {}).map((name) => ({ name, value: "", stored: true })),
  };
}

/**
 * The `agents.setRuntime` request for a draft. The call replaces everything, so a stored variable
 * the user did not retype is sent with the value the Core already holds; that value is read here
 * and never shown. A row without a name is dropped.
 */
export function runtimeRequest(a: Pick<AgentDescriptor, "id" | "runtime">, draft: RuntimeDraft): { id: string; program?: string; env?: Record<string, string> } {
  const env: Record<string, string> = {};
  for (const r of draft.rows) {
    const name = r.name.trim();
    if (!name) continue;
    env[name] = r.stored && r.value === "" ? (a.runtime?.env?.[name] ?? "") : r.value;
  }
  const program = draft.program.trim();
  return { id: a.id, ...(program ? { program } : {}), ...(Object.keys(env).length ? { env } : {}) };
}

/** Saves the draft. A refusal (a bad variable name, the IT policy) rejects with the Core's own text. */
export const saveRuntime = (core: Pick<CoreClient, "call">, a: Pick<AgentDescriptor, "id" | "runtime">, draft: RuntimeDraft) =>
  core.call("agents.setRuntime", runtimeRequest(a, draft));

/** Clears the program path and every variable. */
export const resetRuntime = (core: Pick<CoreClient, "call">, id: string) => core.call("agents.setRuntime", { id });

/**
 * The Runtime group of an external agent (Appendix H.3, H.5): a program path used instead of the
 * one found, and environment variables for the agent's own program. Values are write-only: the
 * form shows the names that are stored and never a stored value.
 */
export function RuntimeForm({ agent, onSaved }: { agent: AgentDescriptor; onSaved: (a: AgentDescriptor) => void }) {
  const t = useT();
  const core = useCore();
  const [draft, setDraft] = useState(() => initialDraft(agent));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const edit = (next: RuntimeDraft) => (setDraft(next), setSaved(false));
  const setRow = (i: number, patch: Partial<RuntimeRow>) => edit({ ...draft, rows: draft.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const run = (work: Promise<AgentDescriptor>) => {
    setBusy(true);
    setError(undefined);
    work.then(
      (a) => {
        setDraft(initialDraft(a));
        setSaved(true);
        setBusy(false);
        onSaved(a);
      },
      (e: Error) => (setError(e.message), setBusy(false)),
    );
  };
  const has = !!agent.runtime;

  return (
    <section className="prov-group rt-form" aria-label={t("prov.rtTitle")} data-testid="runtime-form">
      <h3 className="t3-label">{t("prov.rtTitle")}<Info text={t("prov.rtHelp")} /></h3>
      <label className="t3-field">
        <span className="t3-label">{t("prov.rtProgram")}</span>
        <input className="t3-input t3-data" value={draft.program} placeholder={agent.program || t("prov.rtProgramFound")} autoComplete="off" spellCheck={false}
          onChange={(e) => edit({ ...draft, program: e.target.value })} />
      </label>
      <div className="rt-env">
        <span className="t3-label">{t("prov.rtEnv")}</span>
        {draft.rows.map((r, i) => (
          <div className="rt-var" key={i}>
            <input className="t3-input t3-data" aria-label={t("prov.rtName")} value={r.name} readOnly={r.stored} autoComplete="off" spellCheck={false}
              onChange={(e) => setRow(i, { name: e.target.value })} />
            <input className="t3-input t3-data" aria-label={`${t("prov.rtValue")}: ${r.name || i + 1}`} value={r.value} autoComplete="off" spellCheck={false}
              placeholder={r.stored ? t("prov.rtKept") : t("prov.rtValue")} onChange={(e) => setRow(i, { value: e.target.value })} />
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-label={t("prov.rtRemoveVar", { name: r.name || String(i + 1) })}
              onClick={() => edit({ ...draft, rows: draft.rows.filter((_, j) => j !== i) })}>
              <i className="codicon codicon-close" aria-hidden="true" />
            </button>
          </div>
        ))}
        <div>
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => edit({ ...draft, rows: [...draft.rows, { name: "", value: "", stored: false }] })}>
            <i className="codicon codicon-add" aria-hidden="true" /> {t("prov.rtAddVar")}
          </button>
        </div>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="row-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} onClick={() => run(saveRuntime(core, agent, draft))}>{t("common.save")}</button>
        {has && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => run(resetRuntime(core, agent.id))}>{t("prov.dispReset")}</button>}
        {saved && <span className="t3-faint hint" role="status">{t("prov.rtSaved")}</span>}
      </div>
    </section>
  );
}
