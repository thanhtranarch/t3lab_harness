import { ContainerNamingSchema, DEFAULT_CONTAINER_NAMING, PROJECT_FILE_PATH, PROJECT_SHEET_CHECK_ID, PROJECT_VIEW_CHECK_ID, FEATURES, isProjectSwitch, type AgentPreset, type DisciplineProfile, type ProjectFileInput, type ProjectFileState, type SettingSource } from "@t3lab/protocol";
import { useEffect, useRef, useState } from "react";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { Dot } from "./Dots";
import { NAME as FEATURE_NAME } from "./FeaturesSettings";
import { Info } from "./Sections";

/**
 * "Project settings" in the project menu (F03): where each value of the project comes from (the
 * project file, the user's own setting or the default), and a button that writes
 * `.t3lab/project.json`. Nothing is written until the person clicks it.
 */

export interface ProjectDraft {
  discipline: string;
  agentPreset: string;
  sheetPattern: string;
  sheetExample: string;
  viewPattern: string;
  viewExample: string;
  /** The container naming template (naming.containers) as JSON text; empty: none (the default applies). */
  containers: string;
  /** The wanted state of each check (by id), from the resolved list. */
  checks: Record<string, boolean>;
  /** The ids the project turns off (features.disable), also those this version does not know. */
  off: string[];
}

const NAMING_IDS = new Set([PROJECT_SHEET_CHECK_ID, PROJECT_VIEW_CHECK_ID]);

/** The form's start values: what the project file says now (a value from the user or the default stays empty here). */
export function draftFromState(s: ProjectFileState): ProjectDraft {
  const f = s.file;
  return {
    discipline: f?.discipline ?? "",
    agentPreset: f?.agentPreset ?? "",
    sheetPattern: f?.naming?.sheets?.pattern ?? "",
    sheetExample: f?.naming?.sheets?.example ?? "",
    viewPattern: f?.naming?.views?.pattern ?? "",
    viewExample: f?.naming?.views?.example ?? "",
    containers: f?.naming?.containers ? JSON.stringify(f.naming.containers, null, 2) : "",
    checks: Object.fromEntries(s.resolved.checks.filter((c) => !NAMING_IDS.has(c.id)).map((c) => [c.id, c.enabled])),
    off: f?.features?.disable ?? [],
  };
}

const validPattern = (p: string) => {
  if (!p.trim()) return true;
  try {
    new RegExp(p);
    return true;
  } catch {
    return false;
  }
};
/** Why the container template text is not valid, or undefined (empty is valid: no template). */
export function containersProblem(text: string): string | undefined {
  if (!text.trim()) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  const r = ContainerNamingSchema.safeParse(raw);
  return r.success ? undefined : r.error.issues.map((i) => `${i.path.join(".") || "template"}: ${i.message}`).join("; ");
}
export const DEFAULT_CONTAINERS_TEXT = JSON.stringify(DEFAULT_CONTAINER_NAMING, null, 2);
export const draftValid = (d: ProjectDraft) => validPattern(d.sheetPattern) && validPattern(d.viewPattern) && !containersProblem(d.containers);

/** The file the draft stands for. A check is written only where it differs from what it would be without the project file. */
export function fileFromDraft(d: ProjectDraft, s: ProjectFileState): ProjectFileInput {
  const was = s.file?.checks;
  const enable: string[] = [];
  const disable: string[] = [];
  for (const [id, want] of Object.entries(d.checks)) {
    // What the check is without the project file: the opposite of what the file now says, else what it shows.
    const shown = s.resolved.checks.find((c) => c.id === id)?.enabled ?? want;
    const base = was?.enable.includes(id) ? false : was?.disable.includes(id) ? true : shown;
    if (want !== base) (want ? enable : disable).push(id);
  }
  // A naming check the person switched off before stays off.
  for (const id of was?.disable ?? []) if (NAMING_IDS.has(id) && !disable.includes(id)) disable.push(id);
  const rule = (pattern: string, example: string) => (pattern.trim() ? { pattern: pattern.trim(), ...(example.trim() ? { example: example.trim() } : {}) } : undefined);
  const sheets = rule(d.sheetPattern, d.sheetExample);
  const views = rule(d.viewPattern, d.viewExample);
  const containers = d.containers.trim() && !containersProblem(d.containers) ? ContainerNamingSchema.parse(JSON.parse(d.containers)) : undefined;
  return {
    version: 1,
    ...(d.discipline ? { discipline: d.discipline } : {}),
    ...(sheets || views || containers ? { naming: { ...(sheets ? { sheets } : {}), ...(views ? { views } : {}), ...(containers ? { containers } : {}) } } : {}),
    ...(enable.length || disable.length ? { checks: { enable, disable } } : {}),
    ...(d.agentPreset ? { agentPreset: d.agentPreset } : {}),
    ...(d.off.length ? { features: { disable: d.off } } : {}),
    // The CDE settings (BK11) have no form here yet: they are kept as the file has them.
    ...(s.file?.cde ? { cde: s.file.cde } : {}),
  };
}

/** The draft after the file changed on disk: the new values when the person had changed nothing, else their edits stay. */
export function refreshDraft(draft: ProjectDraft | undefined, prev: ProjectFileState | undefined, next: ProjectFileState): ProjectDraft {
  const untouched = !draft || !prev || JSON.stringify(draft) === JSON.stringify(draftFromState(prev));
  return untouched ? draftFromState(next) : draft;
}

/** The switches a project can turn off: the two main ones always, a part or a source when the file names it. */
const offRows = (off: readonly string[]) => FEATURES.map((f) => f.id).filter((id) => isProjectSwitch(id) && (id === "assistant" || id === "schedules" || off.includes(id)));

const SOURCE_KEY: Record<SettingSource, MessageKey> = { project: "projectFile.sourceProject", user: "projectFile.sourceUser", default: "projectFile.sourceDefault" };

export function SourceTag({ source }: { source: SettingSource }) {
  const t = useT();
  return <span className={`t3-tag pfile-src pfile-src--${source}`} data-source={source}>{t(SOURCE_KEY[source])}</span>;
}

export interface ProjectSettingsViewProps {
  /** undefined while loading. */
  state?: ProjectFileState;
  draft?: ProjectDraft;
  disciplines?: Pick<DisciplineProfile, "id" | "code" | "name">[];
  presets?: Pick<AgentPreset, "id" | "name">[];
  replace?: boolean;
  busy?: boolean;
  note?: { text: string; error?: boolean };
  on?: {
    change?: (patch: Partial<ProjectDraft>) => void;
    toggleCheck?: (id: string, on: boolean) => void;
    replace?: (v: boolean) => void;
    save?: () => void;
    back?: () => void;
  };
}

/** The panel's content with no state of its own, so every case can be rendered and tested. */
export function ProjectSettingsView(p: ProjectSettingsViewProps) {
  const t = useT();
  const on = p.on ?? {};
  const s = p.state;
  const d = p.draft;
  const title = (
    <div className="pfile-head">
      <button type="button" role="menuitem" className="fmenu-icon" tabIndex={-1} title={t("projectFile.back")} aria-label={t("projectFile.back")} onClick={on.back}>
        <i className="codicon codicon-arrow-left" aria-hidden="true" />
      </button>
      <span className="pfile-title">{t("projectFile.title")}</span>
    </div>
  );
  if (!s || !d) return <>{title}<p className="fmenu-hint t3-muted">{t("projectFile.loading")}</p></>;
  const noFolder = s.status === "no_folder";
  const r = s.resolved;
  const nameOf = (list: { id: string; name: string; code?: string }[] | undefined, id: string | null) => (id ? (list?.find((x) => x.id === id)?.name ?? id) : t("projectFile.notSet"));
  const disciplineName = r.discipline.value ? (p.disciplines?.find((x) => x.id === r.discipline.value)?.name ?? r.discipline.value) : t("projectFile.notSet");
  const mine = (v: string) => t("projectFile.mineValue", { value: v });
  const patternBad = (v: string) => !validPattern(v);
  const containersBad = containersProblem(d.containers);
  return (
    <>
      {title}
      <p className="fmenu-hint t3-muted">{t("projectFile.intro")}</p>
      <div className="pfile-body">
        <label className="fmenu-field">
          <span className="pfile-label">{t("projectFile.discipline")} <SourceTag source={r.discipline.source} /></span>
          <select className="t3-select" value={d.discipline} disabled={noFolder} onChange={(e) => on.change?.({ discipline: e.target.value })}>
            <option value="">{r.discipline.source === "user" ? mine(disciplineName) : t("projectFile.notSet")}</option>
            {(p.disciplines ?? []).map((x) => <option key={x.id} value={x.id}>{x.code}<Dot />{x.name}</option>)}
            {d.discipline && !p.disciplines?.some((x) => x.id === d.discipline) && <option value={d.discipline}>{d.discipline}</option>}
          </select>
        </label>
        <label className="fmenu-field">
          <span className="pfile-label">{t("projectFile.agentPreset")} <SourceTag source={r.agentPreset.source} /></span>
          <select className="t3-select" value={d.agentPreset} disabled={noFolder} onChange={(e) => on.change?.({ agentPreset: e.target.value })}>
            <option value="">{r.agentPreset.source === "user" ? mine(nameOf(p.presets, r.agentPreset.value)) : t("projectFile.notSet")}</option>
            {(p.presets ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            {d.agentPreset && !p.presets?.some((x) => x.id === d.agentPreset) && <option value={d.agentPreset}>{d.agentPreset}</option>}
          </select>
        </label>
        <div className="fmenu-field" role="group" aria-label={t("projectFile.sheetNaming")}>
          <span className="pfile-label">{t("projectFile.sheetNaming")} <SourceTag source={r.sheetNaming.source} /></span>
          <input className="t3-input t3-data" value={d.sheetPattern} spellCheck={false} disabled={noFolder} placeholder={t("projectFile.patternPh")} aria-label={t("projectFile.patternLabel")} aria-invalid={patternBad(d.sheetPattern)} onChange={(e) => on.change?.({ sheetPattern: e.target.value })} />
          <input className="t3-input" value={d.sheetExample} disabled={noFolder} maxLength={120} placeholder={t("projectFile.examplePh")} aria-label={t("projectFile.exampleLabel")} onChange={(e) => on.change?.({ sheetExample: e.target.value })} />
          {patternBad(d.sheetPattern) && <span className="fmenu-note fmenu-note--error" role="alert">{t("projectFile.patternInvalid")}</span>}
        </div>
        <div className="fmenu-field" role="group" aria-label={t("projectFile.viewNaming")}>
          <span className="pfile-label">{t("projectFile.viewNaming")} <SourceTag source={r.viewNaming.source} /></span>
          <input className="t3-input t3-data" value={d.viewPattern} spellCheck={false} disabled={noFolder} placeholder="^ARC_" aria-label={t("projectFile.patternLabel")} aria-invalid={patternBad(d.viewPattern)} onChange={(e) => on.change?.({ viewPattern: e.target.value })} />
          {patternBad(d.viewPattern) && <span className="fmenu-note fmenu-note--error" role="alert">{t("projectFile.patternInvalid")}</span>}
        </div>
        <div className="fmenu-field" role="group" aria-label={t("projectFile.containerNaming")}>
          <span className="pfile-label">{t("projectFile.containerNaming")}<Info text={t("projectFile.containerHint")} /> <SourceTag source={s.file?.naming?.containers ? "project" : "default"} /></span>
          <textarea className="t3-input t3-data pfile-json" rows={6} value={d.containers} spellCheck={false} disabled={noFolder} aria-label={t("projectFile.containerNaming")} aria-invalid={!!containersBad} onChange={(e) => on.change?.({ containers: e.target.value })} />
          {!d.containers.trim() && !noFolder && (
            <button type="button" className="t3-btn t3-btn--sm" onClick={() => on.change?.({ containers: DEFAULT_CONTAINERS_TEXT })}>{t("projectFile.containerDefault")}</button>
          )}
          {containersBad && <span className="fmenu-note fmenu-note--error" role="alert">{t("projectFile.containerInvalid", { error: containersBad })}</span>}
          {s.file?.cde?.folders.length ? <span className="fmenu-hint t3-muted">{t("projectFile.cdeKept", { count: s.file.cde.folders.length })}</span> : null}
        </div>
        <div className="fmenu-field" role="group" aria-labelledby="pfile-checks">
          <span className="pfile-label" id="pfile-checks">{t("projectFile.checks")}</span>
          {r.checks.length === 0 && <span className="fmenu-hint t3-muted">{t("projectFile.noChecks")}</span>}
          <div className="pfile-checks">
            {r.checks.map((c) => {
              const naming = NAMING_IDS.has(c.id);
              return (
                <label key={c.id} className="pfile-check">
                  <input type="checkbox" checked={naming ? c.enabled : (d.checks[c.id] ?? c.enabled)} disabled={noFolder || naming} onChange={(e) => on.toggleCheck?.(c.id, e.target.checked)} />
                  <span className="pfile-check-name">{c.name}</span>
                  <SourceTag source={c.source} />
                </label>
              );
            })}
          </div>
        </div>
        <div className="fmenu-field" role="group" aria-labelledby="pfile-off">
          <span className="pfile-label" id="pfile-off">{t("projectFile.offHere")}</span>
          <div className="pfile-checks">
            {offRows([...(s.file?.features?.disable ?? []), ...d.off]).map((id) => (
              <label key={id} className="pfile-check">
                <input type="checkbox" data-feature={id} checked={d.off.includes(id)} disabled={noFolder} onChange={(e) => on.change?.({ off: e.target.checked ? [...d.off, id] : d.off.filter((x) => x !== id) })} />
                <span className="pfile-check-name">{t(FEATURE_NAME[id])}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
      {noFolder ? (
        <p className="fmenu-hint t3-muted" role="note">{t("projectFile.noFolder")}</p>
      ) : (
        <div className="pfile-foot">
          <p className="fmenu-hint t3-muted t3-data" title={s.path ?? undefined}>{t("projectFile.fileAt", { path: s.path ?? PROJECT_FILE_PATH })}</p>
          {s.status === "none" && <p className="fmenu-hint t3-muted">{t("projectFile.noFile")}</p>}
          {s.status === "ok" && <p className="fmenu-hint t3-muted">{t("projectFile.fileOk")}</p>}
          {s.status === "error" && (
            <div role="alert" className="fmenu-note fmenu-note--error">
              <div>{t("projectFile.fileError")}</div>
              <ul className="pfile-list">{s.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          )}
          {s.warnings.length > 0 && (
            <div className="fmenu-note" role="status">
              <div>{t("projectFile.warningsTitle")}</div>
              <ul className="pfile-list">{s.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}
          {s.status === "error" && (
            <label className="pfile-check">
              <input type="checkbox" checked={!!p.replace} onChange={(e) => on.replace?.(e.target.checked)} />
              <span className="pfile-check-name">{t("projectFile.replaceBad")}</span>
            </label>
          )}
          <p className="fmenu-hint t3-muted">{t("projectFile.saveNote", { path: PROJECT_FILE_PATH })}</p>
          {p.note && <p className={`fmenu-note${p.note.error ? " fmenu-note--error" : ""}`} role={p.note.error ? "alert" : "status"}>{p.note.text}</p>}
          <div className="fmenu-form-actions">
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={p.busy || !draftValid(d) || (s.status === "error" && !p.replace)} onClick={on.save}>
              {s.status === "none" ? t("projectFile.saveCreate") : t("projectFile.saveUpdate")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Loads the state, the discipline list and the agent presets, and writes the file on Save. */
export function ProjectSettingsPanel({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const core = useCore();
  const [state, setState] = useState<ProjectFileState>();
  const [draft, setDraft] = useState<ProjectDraft>();
  const [disciplines, setDisciplines] = useState<DisciplineProfile[]>();
  const [presets, setPresets] = useState<AgentPreset[]>();
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const t = useT();
  const stateRef = useRef<ProjectFileState>();
  stateRef.current = state;

  useEffect(() => {
    let live = true;
    void core.call("projectFile.get", { projectId }).then(
      (s) => { if (live) { setState(s); setDraft(draftFromState(s)); } },
      (e) => live && setNote({ text: messageOf(e), error: true }),
    );
    // The file changed on disk (or the user's own defaults did): show it without reopening the panel, keeping unsaved edits.
    const off = core.onProjectFile?.((id) => {
      if (id !== null && id !== projectId) return;
      void core.call("projectFile.get", { projectId }).then((s) => {
        if (!live) return;
        const prev = stateRef.current;
        setState(s);
        setDraft((d) => refreshDraft(d, prev, s));
      }, () => {});
    });
    void core.call("disciplines.list", {}).then((l) => live && setDisciplines(l), () => {});
    void core.call("agentPresets.list", {}).then((l) => live && setPresets(l), () => {});
    return () => { live = false; off?.(); };
  }, [core, projectId]);

  const save = async () => {
    if (!state || !draft) return;
    setBusy(true);
    setNote(undefined);
    try {
      const next = await core.call("projectFile.write", { projectId, file: fileFromDraft(draft, state) as never, ...(replace ? { replaceInvalid: true } : {}) });
      setState(next);
      setDraft(draftFromState(next));
      setReplace(false);
      setNote({ text: t("projectFile.saved") });
    } catch (e) {
      setNote({ text: messageOf(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ProjectSettingsView
      {...(state ? { state } : {})} {...(draft ? { draft } : {})} {...(disciplines ? { disciplines } : {})} {...(presets ? { presets } : {})}
      replace={replace} busy={busy} {...(note ? { note } : {})}
      on={{
        change: (patch) => setDraft((d) => d && { ...d, ...patch }),
        toggleCheck: (id, v) => setDraft((d) => d && { ...d, checks: { ...d.checks, [id]: v } }),
        replace: setReplace,
        save: () => void save(),
        back: onBack,
      }}
    />
  );
}
