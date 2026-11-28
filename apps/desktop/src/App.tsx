import { MAX_IMAGES, type DrawingRef, type ImageAttachment } from "@t3lab/protocol";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { AppStateContext, type AppState, type Draft, type View } from "./core/appState";
import { updates } from "./core/updates";
import { CoreContext, OpenChatContext, useCoreConnection } from "./core/useCore";
import { ApprovalsDock } from "./views/ApprovalsDock";
import { ChatView } from "./views/ChatView";
import { ConnectionsView } from "./views/ConnectionsView";
import { BatchView } from "./views/BatchView";
import { Placeholder } from "./views/Placeholder";
import { ImproveView } from "./views/ImproveView";
import { KnowledgeView } from "./views/KnowledgeView";
import { MemoryView } from "./views/MemoryView";
import { SettingsView } from "./views/SettingsView";
import { SkillsView } from "./views/SkillsView";
import { StartupError } from "./views/StartupError";
import { setLanguagePref, useT, type MessageKey } from "./i18n";

// pdf.js is large; load the viewer when the Drawings view first opens.
const DrawingsView = lazy(() => import("./views/DrawingsView").then((m) => ({ default: m.DrawingsView })));
// Models, Autodesk Docs and Clashes; the 3D viewer (three.js, web-ifc) loads later still, when an IFC opens.
const ModelsView = lazy(() => import("./views/ModelsView").then((m) => ({ default: m.ModelsView })));

const RAIL: { id: View; icon: string; label: MessageKey }[] = [
  { id: "chat", icon: "comment-discussion", label: "app.railChat" },
  { id: "drawings", icon: "layers", label: "app.railDrawings" },
  { id: "models", icon: "symbol-structure", label: "app.railModels" },
  { id: "knowledge", icon: "library", label: "app.railKnowledge" },
  { id: "memory", icon: "bookmark", label: "app.railMemory" },
  { id: "batch", icon: "checklist", label: "app.railBatch" },
  { id: "skills", icon: "wand", label: "app.railSkills" },
  { id: "agents", icon: "extensions", label: "app.railAgents" },
  { id: "improve", icon: "pulse", label: "app.railImprove" },
  { id: "connections", icon: "plug", label: "app.railConnections" },
];

export function App() {
  const t = useT();
  const { client, state, error } = useCoreConnection();
  const [view, setView] = useState<View>("chat");
  const [openChat, setOpenChat] = useState<string>();
  const openChatCtx = useMemo(() => [openChat, setOpenChat] as [string | undefined, (id: string | undefined) => void], [openChat]);
  const [projectId, setProjectId] = useState("");
  const [conversationId, setConversationId] = useState<string>();
  const [draft, setDraftState] = useState<Draft>({ text: "", images: [], attachments: [] });
  const [drawing, setDrawing] = useState<DrawingRef>();
  // Reads the update settings; checks only when "Check once a day" is on and a day has passed.
  useEffect(() => {
    const u = updates();
    void u.start();
    return () => u.stop();
  }, []);

  // The UI language is kept by the Core for the user (Settings → Language); this browser remembers it for the first paint.
  useEffect(() => {
    client?.call("ui.settings", {}).then((s) => setLanguagePref(s.language), () => {});
  }, [client]);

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
    () => ({ view, setView, projectId, setProjectId: switchProject, conversationId, setConversationId, draft, setDraft, drawing, openDrawing, attachToChat }),
    [view, projectId, switchProject, conversationId, draft, setDraft, drawing, openDrawing, attachToChat],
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
            {view === "chat" && <ChatView />}
            {view === "connections" && <ConnectionsView />}
            {view === "improve" && <ImproveView />}
            {view === "settings" && <SettingsView />}
            {view === "drawings" && (
              <Suspense fallback={<main className="main-span t3-tile empty">{t("app.loadingViewer")}</main>}>
                <DrawingsView />
              </Suspense>
            )}
            {view === "models" && (
              <Suspense fallback={<main className="main-span t3-tile empty">{t("common.loading")}</main>}>
                <ModelsView />
              </Suspense>
            )}
            {view === "knowledge" && <KnowledgeView />}
            {view === "memory" && <MemoryView />}
            {view === "batch" && <BatchView />}
            {view === "skills" && <SkillsView />}
            {view === "agents" && <Placeholder title={t("app.railAgents")} text={t("app.agentsText")} />}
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
