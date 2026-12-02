import { MAX_IMAGES, type DrawingRef, type ImageAttachment, type Project } from "@t3lab/protocol";
import { LogoMark } from "./views/Brand";
import { WindowControls } from "./views/WindowControls";
import { RailIcon, type RailIconName } from "./views/RailIcons";
import { applyTheme, loadTheme, nextTheme, saveTheme, type ThemePref } from "./core/theme";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { AppStateContext, type AppState, type Draft, type ProjectDialogRequest, type SkillDraft, type View } from "./core/appState";
import { updates } from "./core/updates";
import { DRAFT_SAVE_DELAY_MS, draftKeyFor, fromStored, isEmptyDraft, toStored } from "./core/draftJournal";
import { CoreContext, OpenChatContext, useCoreConnection } from "./core/useCore";
import { ApprovalsDock } from "./views/ApprovalsDock";
import { ChatView } from "./views/ChatView";
import { StartupError } from "./views/StartupError";
import { ProjectCrumb } from "./views/ProjectBar";
import { ProjectDialog } from "./views/ProjectDialog";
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

const RAIL: { id: View & RailIconName; label: MessageKey }[] = [
  { id: "chat", label: "app.railChat" },
  { id: "drawings", label: "app.railDrawings" },
  { id: "models", label: "app.railModels" },
  { id: "knowledge", label: "app.railKnowledge" },
  { id: "memory", label: "app.railMemory" },
  { id: "batch", label: "app.railBatch" },
  { id: "skills", label: "app.railSkills" },
  { id: "agents", label: "app.railAgents" },
  { id: "improve", label: "app.railImprove" },
  { id: "connections", label: "app.railConnections" },
];

const THEME_LABEL: Record<ThemePref, MessageKey> = { system: "app.themeSystem", light: "app.themeLight", dark: "app.themeDark" };

/** Light, dark or as the OS: applied to <html data-theme>, kept per PC, following the OS live for "system". */
function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [theme, set] = useState<ThemePref>(loadTheme);
  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system" || typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => applyTheme("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [theme]);
  return [theme, (p) => (saveTheme(p), set(p))];
}

export function App() {
  const t = useT();
  const [theme, setTheme] = useTheme();
  const { client, state, error } = useCoreConnection();
  const [view, setView] = useState<View>("chat");
  const ActiveView = VIEWS[view];
  const [openChat, setOpenChat] = useState<string>();
  const openChatCtx = useMemo(() => [openChat, setOpenChat] as [string | undefined, (id: string | undefined) => void], [openChat]);
  const [projectId, setProjectId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectDialog, setProjectDialog] = useState<ProjectDialogRequest>();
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

  // Draft journal (P4): each chat keeps its own draft in the Core. Opening a chat saves the draft
  // being left at once and gives back the one the Core kept for the chat; each change is saved
  // after a short pause.
  const draftLoaded = useRef(false);
  const draftKey = useRef<string>();
  const draftNow = useRef(draft);
  draftNow.current = draft;
  useEffect(() => {
    if (!client) return;
    const key = draftKeyFor(conversationId);
    if (draftKey.current === key) return;
    if (draftKey.current !== undefined && draftLoaded.current) void client.call("draft.save", { key: draftKey.current, draft: toStored(draftNow.current) }).catch(() => {});
    const first = draftKey.current === undefined;
    draftKey.current = key;
    draftLoaded.current = false;
    if (!first) setDraftState({ text: "", images: [], attachments: [] });
    // An answer for a chat that is no longer open is dropped.
    void client.call("draft.get", { key }).then((r) => {
      if (draftKey.current !== key) return;
      draftLoaded.current = true;
      const saved = fromStored(r?.draft);
      if (saved) setDraftState((d) => (isEmptyDraft(d) ? saved : d));
    }).catch(() => { if (draftKey.current === key) draftLoaded.current = true; });
  }, [client, conversationId]);
  useEffect(() => {
    if (!client || !draftLoaded.current || !draftKey.current) return;
    const key = draftKey.current;
    const timer = setTimeout(() => void client.call("draft.save", { key, draft: toStored(draft) }).catch(() => {}), DRAFT_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [client, draft]);

  // The project list, read once the Core is there; the project bar picks from it.
  const refreshProjects = useCallback(async () => {
    if (!client) return;
    setProjects(await client.call("project.list", {}));
  }, [client]);
  useEffect(() => {
    void refreshProjects().catch(() => {});
  }, [refreshProjects]);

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
  // The first project when none is chosen yet, or when the chosen one was deleted.
  useEffect(() => {
    if (projects.length && !projects.some((p) => p.id === projectId)) switchProject(projects[0]!.id);
  }, [projects, projectId, switchProject]);
  const project = projects.find((p) => p.id === projectId);
  const openProjectDialog = useCallback((request: ProjectDialogRequest = { mode: "edit" }) => setProjectDialog(request), []);
  const appState = useMemo<AppState>(
    () => ({
      view, setView, projectId, setProjectId: switchProject, projects, project, refreshProjects, openProjectDialog,
      conversationId, setConversationId, draft, setDraft, skillDraft, setSkillDraft, drawing, openDrawing, attachToChat,
    }),
    [view, projectId, switchProject, projects, project, refreshProjects, openProjectDialog, conversationId, draft, setDraft, skillDraft, drawing, openDrawing, attachToChat],
  );

  return (
    <div className="app" data-view={view}>
      {/* Also the window's title bar on Windows: empty space drags the window, a double click maximises. */}
      <header className="titlebar" data-tauri-drag-region>
        <div className="titlebar-start" data-tauri-drag-region>
          <div className="brand" data-tauri-drag-region>
            <LogoMark />
            <span className="brand-name" data-tauri-drag-region>T3Lab Harness</span>
          </div>
          {/* The current project as a breadcrumb: every view works on it. */}
          {client && (
            <AppStateContext.Provider value={appState}>
              <ProjectCrumb />
            </AppStateContext.Provider>
          )}
        </div>
        <div className="titlebar-end" data-tauri-drag-region>
          <span className={`t3-status ${state === "open" ? "t3-status--ok" : state === "connecting" ? "t3-status--warn" : "t3-status--err"}`}>
            {error ? t("startup.coreTitle") : state === "open" ? t("app.coreConnected") : state === "connecting" ? t("app.coreConnecting") : t("app.coreRetrying")}
          </span>
          <WindowControls />
        </div>
      </header>

      <nav className="rail" aria-label={t("app.views")}>
        {RAIL.map((r) => (
          <button key={r.id} className="rail-btn" aria-current={view === r.id} title={t(r.label)} onClick={() => setView(r.id)}>
            <RailIcon name={r.id} />
            <span className="sr-only">{t(r.label)}</span>
          </button>
        ))}
        <span className="grow" />
        <button className="rail-btn" title={t("app.themeTitle", { theme: t(THEME_LABEL[theme]) })} onClick={() => setTheme(nextTheme(theme))}>
          <RailIcon name={theme} />
          <span className="sr-only">{t("app.themeTitle", { theme: t(THEME_LABEL[theme]) })}</span>
        </button>
        <button className="rail-btn" aria-current={view === "settings"} title={t("app.railSettings")} onClick={() => setView("settings")}>
          <RailIcon name="settings" />
          <span className="sr-only">{t("app.railSettings")}</span>
        </button>
      </nav>

      <CoreContext.Provider value={client}>
      <OpenChatContext.Provider value={openChatCtx}>
      <AppStateContext.Provider value={appState}>
        {client ? (
          <>
            {/* Chat stays mounted while another view shows: its chat, picks, draft, tab, scroll and
                running answer are there on return. display: contents keeps its tiles in the grid. */}
            <div className="view-keep" style={{ display: view === "chat" ? "contents" : "none" }}>
              <ChatView />
            </div>
            {view !== "chat" && (
              <Suspense fallback={<main className="main-span t3-tile empty" role="status">{t(view === "drawings" ? "app.loadingViewer" : "common.loading")}</main>}>
                <ActiveView />
              </Suspense>
            )}
            <ApprovalsDock />
            {projectDialog && <ProjectDialog key={`${projectDialog.mode}:${projectId}`} request={projectDialog} onClose={() => setProjectDialog(undefined)} />}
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
