import { MAX_SKILL_CHARS, renderSkill, type Skill, type SkillArgument, type SkillSource } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppState, type SkillDraft } from "../core/appState";
import { useCore } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { NoFolderButton } from "./ProjectBar";
import { ScanFlags, WaitingSkillProposals, flagsOf, isFlaggedError } from "./LearningParts";
import { SkillVersionsList } from "./SkillVersionsList";
import { ViewBody, ViewEmpty, ViewHeader, ViewShell } from "./ViewShell";
import { T3Icon } from "./T3Icon";
import { useRoleLock } from "../core/roles";
import { LockText } from "./RoleChip";

const SOURCE_LABEL: Record<SkillSource, MessageKey> = { project: "labels.ruleProject", user: "skills.mine", "built-in": "skills.builtIn" };

interface Draft {
  slug: string;
  source: "user" | "project";
  name: string;
  description: string;
  agent: string;
  arguments: SkillArgument[];
  body: string;
}

const NO_SKILLS: Skill[] = [];
const empty: Draft = { slug: "", source: "user", name: "", description: "", agent: "", arguments: [], body: "" };
const slugOf = (name: string) => name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63);

/**
 * Skills (Commands screen, docs/architecture.md 11 row 14): reusable instructions picked with `$` in
 * the composer. A skill is a Markdown file with front matter in the project's `.t3lab/skills/`
 * folder (shared through the project folder) or in the user's data folder. Built-in ones are
 * examples: copy one to change it. Only this desktop app edits skills; a paired phone can use them.
 */
export function SkillsView() {
  const { projectId, skillDraft } = useAppState();
  return <ProjectSkills key={projectId} projectId={projectId} initial={skillDraft?.projectId === projectId ? skillDraft : undefined} />;
}

function ProjectSkills({ projectId, initial }: { projectId: string; initial?: SkillDraft }) {
  const t = useT();
  const lock = useRoleLock("editOwnSkills");
  const core = useCore();
  const { setSkillDraft, project, setDraft: setChatDraft, setView } = useAppState();
  // The last known list at once (read at start), asked again in the background.
  const skillList = useCoreData("skills.list", { ...(projectId ? { projectId } : {}) });
  const skills = skillList.data ?? NO_SKILLS;
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<Draft | undefined>(() => initial && { ...empty, body: initial.body, ...(initial.name ? { name: initial.name, slug: slugOf(initial.name) } : {}), ...(initial.description ? { description: initial.description } : {}) });
  // A copy of a Claude Code skill is an import: the safety scanner (9.5) checks it before it is saved.
  const [imported, setImported] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [fromChat, setFromChat] = useState(initial);
  const [editingId, setEditingId] = useState<string>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [testArgs, setTestArgs] = useState<Record<string, string>>({});

  const refreshSkills = skillList.refresh;
  const load = useCallback(() => void refreshSkills(), [refreshSkills]);
  useEffect(() => { if (skillList.error) setError(skillList.error); }, [skillList.error]);

  const current = skills.find((s) => s.id === selected) ?? skills[0];
  const clearSource = () => {
    if (!fromChat) return;
    setSkillDraft(undefined);
    setFromChat(undefined);
  };
  const edit = (s?: Skill, copy = false) => {
    clearSource();
    setError(undefined);
    setEditingId(s && !copy && s.source !== "built-in" ? s.id : undefined);
    setImported(!!(s && copy && s.claude));
    setFlagged(false);
    setDraft(s ? { slug: s.slug, source: s.source === "project" ? "project" : "user", name: copy ? `${s.name}` : s.name, description: s.description, agent: s.agent ?? "", arguments: s.arguments.map((a) => ({ ...a })), body: s.body } : { ...empty });
  };
  const save = async (acceptFlagged = false) => {
    if (!draft || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const saved = await core.call("skills.save", {
        createOnly: !editingId,
        ...(imported ? { imported: true } : {}),
        ...(acceptFlagged ? { acceptFlagged: true } : {}),
        skill: {
          slug: draft.slug || slugOf(draft.name), source: draft.source, ...(draft.source === "project" && projectId ? { projectId } : {}),
          name: draft.name, description: draft.description, ...(draft.agent.trim() ? { agent: draft.agent.trim() } : {}),
          arguments: draft.arguments.filter((a) => a.name.trim()).map((a) => ({ name: a.name.trim(), ...(a.description ? { description: a.description } : {}), ...(a.default !== undefined && a.default !== "" ? { default: a.default } : {}), ...(a.required ? { required: true } : {}) })),
          body: draft.body,
        },
      });
      clearSource();
      setDraft(undefined);
      setImported(false);
      setFlagged(false);
      setSelected(saved.id);
      load();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setFlagged(isFlaggedError(message));
      setError(message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const remove = async (s: Skill) => {
    try {
      await core.call("skills.delete", { id: s.id, ...(projectId ? { projectId } : {}) });
      setSelected(undefined);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  let preview = "";
  let previewError: string | undefined;
  if (current) {
    try {
      preview = renderSkill(current, Object.fromEntries(Object.entries(testArgs).filter(([, v]) => v !== "")));
    } catch (e) {
      previewError = e instanceof Error ? e.message : String(e);
    }
  }
  const setArg = (i: number, patch: Partial<SkillArgument>) => setDraft((d) => d && { ...d, arguments: d.arguments.map((a, j) => (j === i ? { ...a, ...patch } : a)) });

  // `/name ` at the start of the chat box (slashSkill); what was already written there stays after it.
  const openInChat = (s: Skill) => {
    setChatDraft((d) => ({ ...d, text: `/${s.slug} ${d.text}` }));
    setView("chat");
  };
  const pick = (s: Skill) => { clearSource(); setSelected(s.id); setDraft(undefined); setTestArgs({}); };
  const side = (
    <>
      <div className="side-head">
        <span className="t3-label">{t("composer.skills")}</span>
        <button className="t3-icon-btn" title={t("skills.newSkill")} aria-label={t("skills.newSkill")} aria-pressed={!!draft && !editingId} disabled={!!lock} onClick={() => edit()}>
          <i className="codicon codicon-add" aria-hidden="true" />
        </button>
      </div>
      <nav className="side-body" aria-label={t("composer.skills")}>
        {skills.length === 0 && !skillList.loading && <p className="t3-muted side-empty">{t("skills.noSkills")}</p>}
        {(["project", "user", "built-in"] as SkillSource[]).map((src) => {
          const list = skills.filter((s) => s.source === src);
          if (!list.length) return null;
          return (
            <div key={src} className="sect-group" role="group" aria-label={t(SOURCE_LABEL[src])}>
              <span className="t3-label side-section">{t(SOURCE_LABEL[src])}</span>
              {list.map((s) => (
                <button key={s.id} type="button" className="item skills-item" aria-current={current?.id === s.id && !draft} title={s.description} onClick={() => pick(s)}>
                  <span className="item-title">{s.name}</span>
                  <span className="item-sub t3-data t3-faint">/{s.slug}</span>
                </button>
              ))}
            </div>
          );
        })}
      </nav>
    </>
  );
  const headerTitle = draft ? (editingId ? draft.name || t("skills.newSkill") : t("skills.newSkill")) : current ? current.name : t("composer.skills");

  return (
    <ViewShell view="skills" label={t("composer.skills")} className="skills-view" side={side}>
      <ViewHeader title={headerTitle} lead={draft || !current ? t("nav.skillsLead") : `/${current.slug}  ${t("nav.skillsLead")}`} more={t.rich("skills.lead", { key: <span className="t3-kbd">$</span>, path: <span className="t3-data">{project?.rootFolder ? `${project.rootFolder}/.t3lab/skills/` : t("skills.ofFolder")}</span> })}
        actions={!draft && current && (<>
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => openInChat(current)}><i className="codicon codicon-comment" aria-hidden="true" /> {t("skills.useInChat")}</button>
          {current.source === "built-in" || current.claude ? (
          <button className="t3-btn t3-btn--sm" title={t("skills.copyMineHint")} disabled={!!lock} onClick={() => edit(current, true)}><i className="codicon codicon-copy" aria-hidden="true" /> {t("skills.copyMine")}</button>
        ) : (
          <>
            <button className="t3-btn t3-btn--sm" disabled={!!lock} onClick={() => edit(current)}><i className="codicon codicon-edit" aria-hidden="true" /> {t("common.edit")}</button>
            <button className="t3-icon-btn" title={t("common.delete")} disabled={!!lock} onClick={() => void remove(current)}><i className="codicon codicon-trash" aria-hidden="true" /><span className="sr-only">{t("common.delete")}</span></button>
          </>
        )}
          <LockText lock={lock} />
        </>)}
      />
      <ViewBody>
      {error && !flagged && <div className="run-error notice" role="alert">{error}</div>}
      <WaitingSkillProposals projectId={projectId} onApplied={load} />
        <section className="t3-card skills-detail">
          {draft ? (
            <form className="skills-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              {fromChat && <p className="t3-muted hint">{fromChat.fromRun ? t("learn.fromRun") : t("skills.reviewFromChat")}{fromChat.truncated && ` ${t("skills.draftTruncated", { limit: MAX_SKILL_CHARS })}`}</p>}
              <div className="skills-grid">
                <label className="t3-field"><span className="t3-label">{t("common.name")}</span><input className="t3-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value, ...(editingId ? {} : { slug: slugOf(e.target.value) }) })} required /></label>
                <label className="t3-field"><span className="t3-label">{t("skills.pickedAs")}</span><input className="t3-input t3-data" value={`$${draft.slug}`} onChange={(e) => setDraft({ ...draft, slug: slugOf(e.target.value.replace(/^\$/, "")) })} disabled={!!editingId} /></label>
                <label className="t3-field"><span className="t3-label">{t("skills.savedIn")}</span>
                  <select className="t3-select" value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value as Draft["source"] })} disabled={!!editingId}>
                    <option value="user">{t("skills.mySkills")}</option>
                    <option value="project" disabled={!project?.rootFolder}>{t("labels.ruleProject")}{project?.rootFolder ? "" : ` ${t("skills.noFolder")}`}</option>
                  </select>
                  {!project?.rootFolder && !editingId && <NoFolderButton className="t3-btn t3-btn--sm t3-btn--ghost skills-folder-btn" />}
                </label>
                <label className="t3-field"><span className="t3-label">{t("skills.forAgent")}</span><input className="t3-input" value={draft.agent} onChange={(e) => setDraft({ ...draft, agent: e.target.value })} placeholder={t("skills.anyAgent")} /></label>
              </div>
              <label className="t3-field"><span className="t3-label">{t("skills.description")}</span><input className="t3-input" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
              <div className="t3-field">
                <span className="t3-label">{t("skills.argsLabel")} {"{{name}}"}</span>
                {draft.arguments.map((a, i) => (
                  <div key={i} className="skills-arg">
                    <input className="t3-input t3-data" value={a.name} onChange={(e) => setArg(i, { name: e.target.value })} placeholder={t("skills.namePh")} aria-label={t("skills.argName")} />
                    <input className="t3-input" value={a.description ?? ""} onChange={(e) => setArg(i, { description: e.target.value })} placeholder={t("skills.whatItIs")} aria-label={t("skills.argDesc")} />
                    <input className="t3-input" value={a.default ?? ""} onChange={(e) => setArg(i, { default: e.target.value })} placeholder={t("skills.default")} aria-label={t("skills.defaultValue")} />
                    <label className="skills-req"><input type="checkbox" checked={!!a.required} onChange={(e) => setArg(i, { required: e.target.checked })} /> {t("skills.required")}</label>
                    <button type="button" className="t3-icon-btn" title={t("skills.removeArg")} onClick={() => setDraft({ ...draft, arguments: draft.arguments.filter((_, j) => j !== i) })}><i className="codicon codicon-close" aria-hidden="true" /></button>
                  </div>
                ))}
                <div><button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setDraft({ ...draft, arguments: [...draft.arguments, { name: "" }] })}>{t("skills.addArg")}</button></div>
              </div>
              <label className="t3-field"><span className="t3-label">{t("skills.body")}</span><textarea className="t3-textarea skills-body" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} maxLength={MAX_SKILL_CHARS} rows={12} required /></label>
              {flagged && <ScanFlags flags={flagsOf([draft.name, draft.description, draft.body].join("\n"))} />}
              <div className="row-actions">
                <button className="t3-btn t3-btn--sm t3-btn--primary" type="submit" disabled={saving || !!lock || !draft.name.trim() || !draft.body.trim()}>{t("skills.saveSkill")}</button>
                <LockText lock={lock} />
                {flagged && <button className="t3-btn t3-btn--sm t3-btn--danger" type="button" disabled={saving} onClick={() => void save(true)}>{t("learn.saveAnyway")}</button>}
                <button className="t3-btn t3-btn--sm t3-btn--ghost" type="button" disabled={saving} onClick={() => { clearSource(); setDraft(undefined); }}>{t("common.cancel")}</button>
              </div>
            </form>
          ) : current ? (
            <>
              <div className="skills-head">
                <p className="skills-meta">
                  {current.command && <span className="t3-tag" title={t("skills.commandNote", { slug: current.slug })}>{t("skills.commandTag")}</span>}
                  {current.claude && <span className="t3-tag skills-claude" title={t("skills.claudeNote")}>Claude Code</span>}
                  {current.team && <span className="t3-tag" title={t("learn.teamNote")}>{t("learn.teamTag")}</span>}
                  {current.agent && <span className="t3-tag" title={t("skills.forAgent")}><T3Icon name="agent" /> {current.agent}</span>}
                  {current.path && <span className="t3-faint t3-data skills-path" title={current.path}>{current.path}</span>}
                </p>
                {current.description && <p className="t3-muted">{current.description}</p>}
                {current.warning && <p className="hint err">{current.warning}</p>}
                {current.files?.length ? <p className="t3-faint hint">{t("skills.files")} <span className="t3-data">{current.files.join(", ")}</span></p> : null}
              </div>
              {current.arguments.length > 0 && (
                <div className="skills-test">
                  <span className="t3-label">{t("skills.tryArgs")}</span>
                  {current.arguments.map((a) => (
                    <label key={a.name} className="t3-field">
                      <span className="t3-data">{a.name}{a.required ? " *" : ""}</span>
                      <input className="t3-input" value={testArgs[a.name] ?? ""} placeholder={a.default ?? a.description ?? ""} onChange={(e) => setTestArgs((t) => ({ ...t, [a.name]: e.target.value }))} />
                    </label>
                  ))}
                </div>
              )}
              <span className="t3-label">{t("skills.whatGets")}</span>
              {previewError ? <p className="hint err">{previewError}</p> : <pre className="skills-preview">{preview}</pre>}
              {current.source !== "built-in" && !current.claude && !current.command && <SkillVersionsList skill={current} {...(projectId ? { projectId } : {})} onRestored={load} />}
            </>
          ) : (
            <ViewEmpty>
              <T3Icon name="models" />
              <p>{t("skills.noSkills")}</p>
            </ViewEmpty>
          )}
        </section>
      </ViewBody>
    </ViewShell>
  );
}
