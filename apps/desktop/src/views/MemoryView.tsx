import type { ContextSettings, Memory, MemoryStatus, Project } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { groupMemories } from "../core/context";
import { useCore } from "../core/useCore";
import { MEMORY_KIND_KEY, MemoryForm, type MemoryDraft } from "./MemoryForm";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { Lead } from "./Sections";

const SECTIONS: { status: MemoryStatus; title: MessageKey; empty?: MessageKey }[] = [
  { status: "proposed", title: "memory.waiting" },
  { status: "active", title: "memory.active", empty: "memory.emptyActive" },
  { status: "archived", title: "memory.archived" },
];

function MemoryRow({ m, projects, currentProjectId, onChange, onOpenChat }: { m: Memory; projects: Project[]; currentProjectId: string; onChange: () => void; onOpenChat: (conversationId: string) => void }) {
  const t = useT();
  const core = useCore();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const project = projects.find((p) => p.id === m.projectId);
  const target = project ?? projects.find((p) => p.id === currentProjectId);
  const run = (p: Promise<unknown>) => p.then(onChange, (e: Error) => setError(e.message));
  if (editing) {
    return (
      <li className="mem-item">
        <MemoryForm initial={{ body: m.body, kind: m.kind, inProject: !!m.projectId }} {...(target ? { projectName: target.name } : {})} submitLabel={t("common.save")}
          onCancel={() => setEditing(false)}
          onSave={async (d) => {
            await core.call("memory.update", { id: m.id, body: d.body, kind: d.kind, projectId: d.inProject ? (target?.id ?? null) : null });
            setEditing(false);
            onChange();
          }} />
      </li>
    );
  }
  return (
    <li className="mem-item">
      <div className="mem-head">
        <span className="t3-tag">{t(MEMORY_KIND_KEY[m.kind])}</span>
        <span className="t3-faint mem-scope">{project ? project.name : t("memory.allProjects")}</span>
        {m.source && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("memory.openSource")} onClick={() => onOpenChat(m.source!.conversationId)}>
            <i className="codicon codicon-comment" aria-hidden="true" /> {t("memory.fromChat")}
          </button>
        )}
        <span className="grow" />
        {m.status === "proposed" && <button className="t3-btn t3-btn--sm" onClick={() => void run(core.call("memory.update", { id: m.id, status: "active" }))}>{t("hub.accept")}</button>}
        <button className="t3-icon-btn" title={t("common.edit")} onClick={() => setEditing(true)}><i className="codicon codicon-edit" aria-hidden="true" /></button>
        {m.status === "active" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void run(core.call("memory.update", { id: m.id, status: "archived" }))}>{t("memory.archive")}</button>}
        {m.status === "archived" && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void run(core.call("memory.update", { id: m.id, status: "active" }))}>{t("memory.restore")}</button>}
        <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => void run(core.call("memory.delete", { id: m.id }))}>{m.status === "proposed" ? t("hub.reject") : t("common.delete")}</button>
      </div>
      <p className="mem-body">{m.body}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
    </li>
  );
}

function ContextSettingsForm() {
  const t = useT();
  const core = useCore();
  const [draft, setDraft] = useState<ContextSettings>();
  const [defaults, setDefaults] = useState<ContextSettings>();
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  useEffect(() => {
    core.call("context.settings", {}).then((r) => (setDraft(r.settings), setDefaults(r.defaults)), (e: Error) => setStatus({ ok: false, text: e.message }));
  }, [core]);
  if (!draft) return status ? <p className="hint err">{status.text}</p> : null;
  const set = (p: Partial<ContextSettings>) => (setDraft({ ...draft, ...p }), setStatus(undefined));
  const save = () => core.call("context.setSettings", { settings: draft }).then((s) => (setDraft(s), setStatus({ ok: true, text: t("common.saved") })), (e: Error) => setStatus({ ok: false, text: e.message }));
  return (
    <>
      <Lead text={t("memory.ctxLead")} />
      <div className="ctx-rows">
        <label className="ctx-row">
          <span className="ctx-label">{t("ctx.summariseAt")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={10} max={95} step={5} aria-label={t("ctx.summariseAt")} value={Math.round(draft.compactAt * 100)} onChange={(e) => set({ compactAt: Math.min(95, Math.max(10, Number(e.target.value) || 80)) / 100 })} />
                <span className="t3-faint">%</span>
                </span>
          <span className="t3-faint ctx-hint" title={t("memory.shareWindow")}>{t("memory.shareWindow")}</span>
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.recentTurns")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={5} max={80} step={5} aria-label={t("memory.recentAria")} value={Math.round(draft.keepShare * 100)} onChange={(e) => set({ keepShare: Math.min(80, Math.max(5, Number(e.target.value) || 30)) / 100 })} />
                <span className="t3-faint">%</span>
                </span>
          <span className="t3-faint ctx-hint" title={t("memory.recentHint")}>{t("memory.recentHint")}</span>
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.turnsKept")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={1} max={20} aria-label={t("memory.turnsKept")} value={draft.keepTurns} onChange={(e) => set({ keepTurns: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
                <span className="t3-faint">{t("memory.turnsUnit")}</span>
                </span>
          <span className="t3-faint ctx-hint" title={t("memory.turnsKeptHint2")}>{t("memory.turnsKeptHint2")}</span>
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.ctxWindow")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={256} step={1024} aria-label={t("memory.ctxWindow")} placeholder={t("common.model")} value={draft.windowOverride ?? ""} onChange={(e) => set({ windowOverride: Math.round(Number(e.target.value)) >= 256 ? Math.round(Number(e.target.value)) : null })} />
                <span className="t3-faint">{t("memory.tokensUnit")}</span>
                </span>
          <span className="t3-faint ctx-hint" title={t("memory.ctxWindowHint")}>{t("memory.ctxWindowHint")}</span>
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.attShare")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={10} max={90} step={5} aria-label={t("memory.attShare")} value={Math.round(draft.attachmentShare * 100)} onChange={(e) => set({ attachmentShare: Math.min(90, Math.max(10, Number(e.target.value) || 50)) / 100 })} />
                <span className="t3-faint">%</span>
                </span>
          <span className="t3-faint ctx-hint" title={t("memory.attShareHint")}>{t("memory.attShareHint")}</span>
        </label>
      </div>
      <div className="perm-actions mem-actions">
        <button className="t3-btn t3-btn--sm" onClick={() => void save()}>{t("memory.saveCtx")}</button>
        {defaults && <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => set(defaults)}>{t("memory.defaults")}</button>}
        {status && <span className={`hint${status.ok ? " t3-faint" : " err"}`} role="status">{status.text}</span>}
      </div>
    </>
  );
}

/** Memory (screen 5): what the app remembers, per project and for all projects (7.5). */
export function MemoryView() {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const { projectId, setProjectId } = app;
  const [projects, setProjects] = useState<Project[]>([]);
  const [memories, setMemories] = useState<Memory[]>();
  const [error, setError] = useState<string>();
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);
  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId, setProjectId]);

  const load = useCallback(() => {
    if (!projectId) return;
    core.call("memory.list", { projectId }).then((m) => (setMemories(m), setError(undefined)), (e: Error) => setError(e.message));
  }, [core, projectId]);
  useEffect(load, [load]);

  const project = projects.find((p) => p.id === projectId);
  const groups = groupMemories(memories ?? []);
  const add = async (d: MemoryDraft) => {
    await core.call("memory.create", { projectId: d.inProject ? projectId : null, kind: d.kind, body: d.body });
    setFormKey((k) => k + 1);
    load();
  };
  const openChat = (conversationId: string) => {
    app.setConversationId(conversationId);
    app.setView("chat");
  };

  return (
    <main className="main-span t3-tile scroll-view memory-view" aria-label={t("app.railMemory")}>
      <h1 className="t3-display">{t("app.railMemory")}</h1>
      <Lead text={t("memory.lead")} />
      <div className="mem-cols">
      <div className="mem-main">
      <div className="mem-project">
        <label className="t3-field">
          <span className="t3-label">{t("chat.project")}</span>
          <select className="t3-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <section className="t3-card mem-add" aria-label={t("memory.addMemoryAria")}>
        <MemoryForm key={formKey} initial={{ body: "", kind: "fact", inProject: true }} projectName={project?.name ?? ""} submitLabel={t("memory.addMemory")} primary onSave={add} />
      </section>
      {error && <p className="hint err" role="alert">{error}</p>}
      {SECTIONS.map((s) => {
        const list = groups[s.status];
        if (!list.length && !s.empty) return null;
        if (!list.length) return <p key={s.status} className="t3-muted hint mem-empty">{t(s.empty!)}</p>;
        return (
          <section key={s.status}>
            <h2 className="t3-title section">{t(s.title)} <span className="t3-faint t3-data">{list.length}</span></h2>
            <ul className="mem-list">
              {list.map((m) => <MemoryRow key={m.id} m={m} projects={projects} currentProjectId={projectId} onChange={load} onOpenChat={openChat} />)}
            </ul>
          </section>
        );
      })}
      </div>
      <section className="mem-ctx" aria-label={t("ctx.title")}>
        <h2 className="t3-title section">{t("ctx.title")}</h2>
        <ContextSettingsForm />
      </section>
      </div>
    </main>
  );
}
