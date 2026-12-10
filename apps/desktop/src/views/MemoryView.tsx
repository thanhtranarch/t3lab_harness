import { memoryChars, type ContextSettings, type Memory, type MemoryConsolidation, type MemoryStatus, type Project } from "@t3lab/protocol";
import { useCallback, useEffect, useState } from "react";
import { useAppState } from "../core/appState";
import { groupMemories } from "../core/context";
import { useCore } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import { SkeletonRows } from "./ViewSkeleton";
import { MEMORY_KIND_KEY, MemoryForm, type MemoryDraft } from "./MemoryForm";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { SideNav } from "./Sections";
import { ViewBody, ViewEmpty, ViewHeader, ViewShell } from "./ViewShell";
import { ScanFlags } from "./LearningParts";

const SECTIONS: { status: MemoryStatus; title: MessageKey }[] = [
  { status: "active", title: "memory.active" },
  { status: "proposed", title: "memory.waiting" },
  { status: "archived", title: "memory.archived" },
];

/** The pages of the side list: one per state of a memory, then the context settings. */
type Page = MemoryStatus | "context";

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
        {m.pinned && <span className="t3-tag" title={t("learn.pinHint")}><i className="codicon codicon-pinned" aria-hidden="true" /> {t("learn.pinned")}</span>}
        <span className="t3-faint mem-scope">{project ? project.name : t("memory.allProjects")}</span>
        {m.source && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("memory.openSource")} onClick={() => onOpenChat(m.source!.conversationId)}>
            <i className="codicon codicon-comment" aria-hidden="true" /> {t("memory.fromChat")}
          </button>
        )}
        <span className="grow" />
        {m.status === "proposed" && (m.flags?.length
          ? <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => void run(core.call("memory.update", { id: m.id, status: "active", acceptFlagged: true }))}>{t("learn.acceptAnyway")}</button>
          : <button className="t3-btn t3-btn--sm" onClick={() => void run(core.call("memory.update", { id: m.id, status: "active" }))}>{t("hub.accept")}</button>)}
        {m.status === "active" && (
          <button className="t3-icon-btn" aria-pressed={!!m.pinned} title={`${m.pinned ? t("learn.unpin") : t("learn.pin")}: ${t("learn.pinHint")}`} onClick={() => void run(core.call("memory.update", { id: m.id, pinned: !m.pinned }))}>
            <i className={`codicon codicon-${m.pinned ? "pinned" : "pin"}`} aria-hidden="true" />
          </button>
        )}
        <button className="t3-icon-btn" title={t("common.edit")} onClick={() => setEditing(true)}><i className="codicon codicon-edit" aria-hidden="true" /></button>
        {m.status === "active" && <button className="t3-icon-btn" title={t("memory.archive")} onClick={() => void run(core.call("memory.update", { id: m.id, status: "archived" }))}><i className="codicon codicon-archive" aria-hidden="true" /><span className="sr-only">{t("memory.archive")}</span></button>}
        {m.status === "archived" && <button className="t3-icon-btn" title={t("memory.restore")} onClick={() => void run(core.call("memory.update", { id: m.id, status: "active" }))}><i className="codicon codicon-discard" aria-hidden="true" /><span className="sr-only">{t("memory.restore")}</span></button>}
        {m.status === "proposed"
          ? <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => void run(core.call("memory.delete", { id: m.id }))}>{t("hub.reject")}</button>
          : <button className="t3-icon-btn" title={t("common.delete")} onClick={() => void run(core.call("memory.delete", { id: m.id }))}><i className="codicon codicon-trash" aria-hidden="true" /><span className="sr-only">{t("common.delete")}</span></button>}
      </div>
      <p className="mem-body">{m.body}</p>
      {m.status === "proposed" && <ScanFlags flags={m.flags ?? []} />}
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
      <div className="ctx-rows">
        <label className="ctx-row">
          <span className="ctx-label">{t("ctx.summariseAt")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={10} max={95} step={5} aria-label={t("ctx.summariseAt")} value={Math.round(draft.compactAt * 100)} onChange={(e) => set({ compactAt: Math.min(95, Math.max(10, Number(e.target.value) || 80)) / 100 })} />
                <span className="t3-faint">%</span>
                </span>
          <i className="codicon codicon-info t3-faint ctx-info" title={t("memory.shareWindow")} aria-hidden="true" />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.recentTurns")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={5} max={80} step={5} aria-label={t("memory.recentAria")} value={Math.round(draft.keepShare * 100)} onChange={(e) => set({ keepShare: Math.min(80, Math.max(5, Number(e.target.value) || 30)) / 100 })} />
                <span className="t3-faint">%</span>
                </span>
          <i className="codicon codicon-info t3-faint ctx-info" title={t("memory.recentHint")} aria-hidden="true" />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.turnsKept")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={1} max={20} aria-label={t("memory.turnsKept")} value={draft.keepTurns} onChange={(e) => set({ keepTurns: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
                <span className="t3-faint">{t("memory.turnsUnit")}</span>
                </span>
          <i className="codicon codicon-info t3-faint ctx-info" title={t("memory.turnsKeptHint2")} aria-hidden="true" />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.ctxWindow")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={256} step={1024} aria-label={t("memory.ctxWindow")} placeholder={t("common.model")} value={draft.windowOverride ?? ""} onChange={(e) => set({ windowOverride: Math.round(Number(e.target.value)) >= 256 ? Math.round(Number(e.target.value)) : null })} />
                <span className="t3-faint">{t("memory.tokensUnit")}</span>
                </span>
          <i className="codicon codicon-info t3-faint ctx-info" title={t("memory.ctxWindowHint")} aria-hidden="true" />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("learn.capChars")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={500} max={50000} step={500} aria-label={t("learn.capChars")} value={draft.memoryCapChars} onChange={(e) => set({ memoryCapChars: Math.min(50_000, Math.max(500, Math.round(Number(e.target.value)) || 3000)) })} />
                <span className="t3-faint">{t("learn.charsUnit")}</span>
                </span>
          <i className="codicon codicon-info t3-faint ctx-info" title={t("learn.capCharsHint")} aria-hidden="true" />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("learn.topK")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={1} max={100} aria-label={t("learn.topK")} value={draft.memoryTopK} onChange={(e) => set({ memoryTopK: Math.min(100, Math.max(1, Math.round(Number(e.target.value)) || 10)) })} />
                <span className="t3-faint">{t("learn.memUnit")}</span>
                </span>
          <i className="codicon codicon-info t3-faint ctx-info" title={t("learn.topKHint")} aria-hidden="true" />
        </label>
        <label className="ctx-row">
          <span className="ctx-label">{t("memory.attShare")}</span>
          <span className="guard-num">
                <input className="t3-input t3-data" type="number" min={10} max={90} step={5} aria-label={t("memory.attShare")} value={Math.round(draft.attachmentShare * 100)} onChange={(e) => set({ attachmentShare: Math.min(90, Math.max(10, Number(e.target.value) || 50)) / 100 })} />
                <span className="t3-faint">%</span>
                </span>
          <i className="codicon codicon-info t3-faint ctx-info" title={t("memory.attShareHint")} aria-hidden="true" />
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

/** Characters of active memories against the budget, and "Consolidate" when over it (7.3, 7.5). */
function MemoryBudget({ projectId, active, onChange }: { projectId: string; active: Memory[]; onChange: () => void }) {
  const t = useT();
  const core = useCore();
  const [cap, setCap] = useState<number>();
  const [plan, setPlan] = useState<MemoryConsolidation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => void core.call("context.settings", {}).then((r) => setCap(r.settings.memoryCapChars), () => setCap(undefined)), [core, active.length]);
  if (cap === undefined) return null;
  const used = memoryChars(active);
  const over = used > cap;
  const consolidate = () => {
    setBusy(true);
    setError(undefined);
    core.call("memory.consolidate", { projectId }).then(setPlan, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const flagged = (plan?.merged ?? []).some((m) => m.flags?.length);
  const apply = () => {
    if (!plan) return;
    setBusy(true);
    core.call("memory.applyConsolidation", { projectId, merged: plan.merged.map((m) => ({ kind: m.kind, body: m.body, scope: "project" as const })), archive: plan.archive, ...(flagged ? { acceptFlagged: true } : {}) })
      .then(() => (setPlan(undefined), onChange()), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const bodyOf = (id: string) => active.find((m) => m.id === id)?.body ?? id;
  return (
    <section className={`mem-budget${over ? " mem-budget--over" : ""}`} aria-label={t("learn.capChars")}>
      <div className="mem-head">
        <span className={over ? "hint warn" : "t3-faint"}>{t("learn.usage", { used: used.toLocaleString(), cap: cap.toLocaleString() })}</span>
        <span className="grow" />
        <button className="t3-btn t3-btn--sm" disabled={busy || active.length < 2} onClick={consolidate}>{t("learn.consolidate")}</button>
      </div>
      {over && <p className="t3-faint hint">{t("learn.overCap")}</p>}
      {busy && !plan && <p className="t3-faint hint" role="status">{t("learn.consolidating")}</p>}
      {plan && (
        <div className="t3-card mem-plan">
          <p className="t3-muted hint">{t("learn.consolidateLead")} {t("learn.chars", { before: plan.beforeChars.toLocaleString(), after: plan.afterChars.toLocaleString() })}</p>
          {plan.merged.length > 0 && (
            <>
              <span className="t3-label">{t("learn.merged")}</span>
              <ul className="mem-list">{plan.merged.map((m, i) => <li key={i} className="mem-item"><span className="t3-tag">{t(MEMORY_KIND_KEY[m.kind])}</span> <span className="mem-body">{m.body}</span>{m.flags?.length ? <ScanFlags flags={m.flags} /> : null}</li>)}</ul>
            </>
          )}
          {plan.archive.length > 0 && (
            <>
              <span className="t3-label">{t("learn.toArchive")}</span>
              <ul className="mem-list">{plan.archive.map((id) => <li key={id} className="mem-item t3-faint">{bodyOf(id)}</li>)}</ul>
            </>
          )}
          {!plan.merged.length && !plan.archive.length ? <p className="t3-muted hint">{t("learn.nothingToMerge")}</p> : null}
          <div className="perm-actions">
            {(plan.merged.length > 0 || plan.archive.length > 0) && (
              <button className={`t3-btn t3-btn--sm ${flagged ? "t3-btn--danger" : "t3-btn--primary"}`} disabled={busy} onClick={apply}>{flagged ? t("learn.applyAnyway") : t("common.apply")}</button>
            )}
            <button className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={() => setPlan(undefined)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      {error && <p className="hint err" role="alert">{error}</p>}
    </section>
  );
}

/** Memory (screen 5): what the app remembers, per project and for all projects (7.5). */
export function MemoryView() {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const { projectId, projects, project } = app;
  // The last known list at once (read at start), asked again in the background.
  const memList = useCoreData("memory.list", projectId ? { projectId } : undefined);
  const memories = memList.data;
  const error = memList.error;
  const [formKey, setFormKey] = useState(0);

  const refreshList = memList.refresh;
  const load = useCallback(() => void refreshList(), [refreshList]);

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

  const [page, setPage] = useState<Page>("active");
  const count = (st: MemoryStatus) => groups[st].length;
  const side = (
    <SideNav
      title={t("app.railMemory")} current={page} onPick={(id) => setPage(id as Page)}
      items={[
        ...SECTIONS.map((sec) => ({
          id: sec.status, label: t(sec.title),
          ...(count(sec.status) ? { meta: sec.status === "proposed" ? <b className="sched-count t3-data">{count(sec.status)}</b> : <span className="t3-data">{count(sec.status)}</span> } : {}),
        })),
        { id: "context", label: t("ctx.title"), group: t("memory.settings") },
      ]}
    />
  );
  const sec = SECTIONS.find((x) => x.status === page);

  return (
    <ViewShell view="memory" label={t("app.railMemory")} className="memory-view" side={side}>
      {page === "context" ? (
        <>
          <ViewHeader title={t("ctx.title")} lead={t("memory.ctxLead")} />
          <ViewBody>
            <section className="t3-card mem-ctx" aria-label={t("ctx.title")}>
              <ContextSettingsForm />
            </section>
          </ViewBody>
        </>
      ) : (
        <>
          <ViewHeader title={t(sec!.title)} lead={t("memory.lead")} />
          <ViewBody>
          {page === "active" && (
            <section className="t3-card mem-add" aria-label={t("memory.addMemoryAria")}>
              <MemoryForm key={formKey} initial={{ body: "", kind: "fact", inProject: true }} projectName={project?.name ?? ""} submitLabel={t("memory.addMemory")} primary onSave={add} />
            </section>
          )}
          {error && <p className="hint err" role="alert">{error}</p>}
          {page === "active" && projectId && <MemoryBudget projectId={projectId} active={groups.active} onChange={load} />}
          {memList.loading ? <SkeletonRows rows={4} /> : groups[page].length === 0 ? (
            <ViewEmpty>
              <i className={`codicon codicon-${page === "archived" ? "archive" : page === "proposed" ? "inbox" : "lightbulb"}`} aria-hidden="true" />
              <p>{page === "active" ? t("memory.emptyActive") : t("inbox.emptyKind")}</p>
            </ViewEmpty>
          ) : (
            <ul className="mem-list">
              {groups[page].map((m) => <MemoryRow key={m.id} m={m} projects={projects} currentProjectId={projectId} onChange={load} onOpenChat={openChat} />)}
            </ul>
          )}
          </ViewBody>
        </>
      )}
    </ViewShell>
  );
}
