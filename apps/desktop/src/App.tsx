import { MAX_IMAGES, type DrawingRef, type ImageAttachment } from "@t3lab/protocol";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { AppStateContext, type AppState, type Draft, type SkillDraft, type View } from "./core/appState";
import { updates } from "./core/updates";
import { DRAFT_KEY, DRAFT_SAVE_DELAY_MS, fromStored, isEmptyDraft, toStored } from "./core/draftJournal";
import { CoreContext, OpenChatContext, useCoreConnection } from "./core/useCore";
import { ApprovalsDock } from "./views/ApprovalsDock";
import { ChatView } from "./views/ChatView";
import { StartupError } from "./views/StartupError";
import { setLanguagePref, useT, type MessageKey } from "./i18n";

const VIEWS = {
  chat: ChatView,
  drawings: lazy(() => import("./views/DrawingsView").then(({ DrawingsView }) => ({ default: DrawingsView }))),
  models: lazy(() => import("./views/ModelsView").then(({ ModelsView }) => ({ default: ModelsView }))),
  knowledge: lazy(() => import("./views/KnowledgeView").then(({ KnowledgeView }) => ({ default: KnowledgeView }))),
  memory: lazy(() => import("./views/MemoryView").then(({ MemoryView }) => ({ default: MemoryView }))),
  batch: lazy(() => import("./views/BatchView").then(({ BatchView }) => ({ default: BatchView }))),
  skills: lazy(() => import("./views/SkillsView").then(({ SkillsView }) => ({ default: SkillsView }))),
  agents: lazy(() => import("./views/BuilderView").then(({ BuilderView }) => ({ default: BuilderView }))),
  improve: lazy(() => import("./views/ImproveView").then(({ ImproveView }) => ({ default: ImproveView }))),
  connections: lazy(() => import("./views/ConnectionsView").then(({ ConnectionsView }) => ({ default: ConnectionsView }))),
  settings: lazy(() => import("./views/SettingsView").then(({ SettingsView }) => ({ default: SettingsView }))),
} satisfies Record<View, ComponentType>;

const RAIL: { id: View; icon: string; label: MessageKey }[] = [
  { id: "chat", icon: "comment-discussion", label: "app.railChat" },
  { id: "drawings", icon: "layers", label: "app.railDrawings" },
  { id: "models", icon: "symbol-structure", label: "app.railModels" },
  { id: "knowledge", icon: "library", label: "app.railKnowledge" },
  { id: "memory", icon: "bookmark", label: "app.railMemory" },
  { id: "batch", icon: "checklist", label: "app.railBatch" },
  { id: "skills", icon: "wand", label: "app.railSkills" },
  { id: "agents", icon: "type-hierarchy-sub", label: "app.railAgents" },
  { id: "improve", icon: "pulse", label: "app.railImprove" },
  { id: "connections", icon: "plug", label: "app.railConnections" },
];

export function App() {
  const t = useT();
  const { client, state, error } = useCoreConnection();
  const [view, setView] = useState<View>("chat");
  const ActiveView = VIEWS[view];
  const [openChat, setOpenChat] = useState<string>();
  const openChatCtx = useMemo(() => [openChat, setOpenChat] as [string | undefined, (id: string | undefined) => void], [openChat]);
  const [projectId, setProjectId] = useState("");
  const [conversationId, setConversationId] = useState<string>();
  const [draft, setDraftState] = useState<Draft>({ text: "", images: [], attachments: [] });
  const [skillDraft, setSkillDraft] = useState<SkillDraft>();
  const [drawing, setDrawing] = useState<DrawingRef>();
  // Reads the update settings; checks only when "Check once a day" is on and a day has passed.
  useEffect(() => {
    const u = updates();
    void u.start();
    return () => u.stop();
  }, []);

  // The UI language is kept by the Core for the user (Settings → Language); this browser remembers it for the first paint.
  useEffect(() => {
    let active = true;
    void client?.call("ui.settings", {}).then((s) => {
      if (active) return setLanguagePref(s.language);
    }).catch(() => {});
    return () => { active = false; };
  }, [client]);

  // Draft journal (P4): give back the draft the Core kept, then save each change after a short pause.
  const draftLoaded = useRef(false);
  useEffect(() => {
    if (!client || draftLoaded.current) return;
    let active = true;
    void client.call("draft.get", { key: DRAFT_KEY }).then((r) => {
      if (!active) return;
      draftLoaded.current = true;
      const saved = fromStored(r?.draft);
      if (saved) setDraftState((d) => (isEmptyDraft(d) ? saved : d));
    }).catch(() => { if (active) draftLoaded.current = true; });
    return () => { active = false; };
  }, [client]);
  useEffect(() => {
    if (!client || !draftLoaded.current) return;
    const timer = setTimeout(() => void client.call("draft.save", { key: DRAFT_KEY, draft: toStored(draft) }).catch(() => {}), DRAFT_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [client, draft]);

  const setDraft = useCallback((update: (d: Draft) => Draft) => setDraftState(update), []);
  const openDrawing = useCallback((ref: DrawingRef) => {
    setDrawing({ ...ref });
    setView("drawings");
  }, []);
  const attachToChat = useCallback((image: ImageAttachment, text?: string) => {
    setDraftState((d) => ({ ...d, text: d.text || text || "", images: [...d.images, image].slice(-MAX_IMAGES) }));
    setView("chat");
  }, []);
  const switchProject = useCallback(
    (id: string) => {
      if (projectId && projectId !== id) {
        setConversationId(undefined);
        setDrawing(undefined);
      }
      setProjectId(id);
    },
    [projectId],
  );
  const appState = useMemo<AppState>(
    () => ({ view, setView, projectId, setProjectId: switchProject, conversationId, setConversationId, draft, setDraft, skillDraft, setSkillDraft, drawing, openDrawing, attachToChat }),
    [view, projectId, switchProject, conversationId, draft, setDraft, skillDraft, drawing, openDrawing, attachToChat],
  );

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <svg className="mark" viewBox="0 0 28 28" aria-hidden="true">
            <path d="M14 3l10 5.8v11.4L14 26 4 20.2V8.8z" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M4 8.8L14 14.6 24 8.8M14 14.6V26" fill="none" stroke="currentColor" strokeWidth="1.4" opacity=".55" />
            <circle cx="14" cy="14.6" r="2.2" fill="var(--t3-data-1)" />
          </svg>
          <span className="brand-name">T3Lab Harness</span>
        </div>
        <span className={`t3-status ${state === "open" ? "t3-status--ok" : state === "connecting" ? "t3-status--warn" : "t3-status--err"}`}>
          {error ? t("startup.coreTitle") : state === "open" ? t("app.coreConnected") : state === "connecting" ? t("app.coreConnecting") : t("app.coreRetrying")}
        </span>
      </header>

      <nav className="rail" aria-label={t("app.views")}>
        {RAIL.map((r) => (
          <button key={r.id} className="rail-btn" aria-current={view === r.id} title={t(r.label)} onClick={() => setView(r.id)}>
            <i className={`codicon codicon-${r.icon}`} aria-hidden="true" />
            <span className="sr-only">{t(r.label)}</span>
          </button>
        ))}
        <span className="grow" />
        <button className="rail-btn" aria-current={view === "settings"} title={t("app.railSettings")} onClick={() => setView("settings")}>
          <i className="codicon codicon-settings-gear" aria-hidden="true" />
          <span className="sr-only">{t("app.railSettings")}</span>
        </button>
      </nav>

      <CoreContext.Provider value={client}>
      <OpenChatContext.Provider value={openChatCtx}>
      <AppStateContext.Provider value={appState}>
        {client ? (
          <>
            <Suspense fallback={<main className="main-span t3-tile empty" role="status">{t(view === "drawings" ? "app.loadingViewer" : "common.loading")}</main>}>
              <ActiveView />
            </Suspense>
            <ApprovalsDock />
          </>
        ) : (
          error ? <StartupError kind="core" detail={error} /> : <main className="main-span t3-tile empty">{t("app.starting")}</main>
        )}
      </AppStateContext.Provider>
      </OpenChatContext.Provider>
      </CoreContext.Provider>
    </div>
  );
}
