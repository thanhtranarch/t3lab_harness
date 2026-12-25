import { MAX_IMAGES, policyAllowsAssistant, type ActiveRun, type DrawingRef, type ImageAttachment, type Method, type Project } from "@t3lab/protocol";
import { WindowControls } from "./views/WindowControls";
import { RailIcon, type RailIconName } from "./views/RailIcons";
import { applyTheme, loadTheme, nextTheme, saveTheme, type ThemePref } from "./core/theme";
import { settleLabs } from "./core/labs";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { AppStateContext, type AppState, type ChatFocus, type Draft, type LinkBanner, type ProjectDialogRequest, type SkillDraft, type TaskDraft, type View } from "./core/appState";
import { updates } from "./core/updates";
import { draftWithLink, linkFromSearch, parsePromptLink, withoutLink } from "./core/promptLink";
import { parseNavLink, setPendingSchedule } from "./core/navLink";
import { promptLinkShell, shellHardware } from "./core/shell";
import { isWebShell } from "./webshell/pairing";
import { DRAFT_SAVE_DELAY_MS, draftKeyFor, fromStored, isEmptyDraft, toStored } from "./core/draftJournal";
import { startRamGuardFeed } from "./core/ramGuardFeed";
import { CoreContext, OpenChatContext, useCoreConnection } from "./core/useCore";
import { lazyPart, lazyPreload, preloadIdle } from "./core/lazyPreload";
import { preloadPdfEngine } from "./drawings/pdf";
import { prefetchReads } from "./core/coreData";
import { ViewSkeleton } from "./views/ViewSkeleton";
import { KeptViews, useVisited } from "./views/KeptViews";
import { ApprovalsDock } from "./views/ApprovalsDock";
import { UpdateRailButton } from "./views/UpdateRailButton";
import { LocalPackChip } from "./views/LocalPackChip";
import { hiddenSurfaces, useFeatureRows } from "./core/featureSurfaces";
import { InboxContext, useInboxSource } from "./core/inboxState";
import { loadPolicy } from "./core/policy";
import { saveLastProject, startProjectId } from "./core/chatPrefs";
import { appShortcut, isMac } from "./core/appShortcuts";
import { inShell } from "./core/secrets";
import { badgeText } from "./core/inbox";
import { ChatView } from "./views/ChatView";
import { StartupError } from "./views/StartupError";
import { SetupCheckHost } from "./views/SetupCheckHost";
import { ProjectCrumb } from "./views/ProjectBar";
import { ViewActiveContext } from "./core/viewActive";
import { onChatExpand } from "./core/miniWindow";
import { setLanguagePref, useT, type MessageKey } from "./i18n";

// The welcome screen, the project dialog and Go to (Ctrl+K) show on demand; their code loads at idle.
const WelcomeView = lazyPart(() => import("./views/WelcomeView").then((m) => m.WelcomeView));
const ProjectDialog = lazyPart(() => import("./views/ProjectDialog").then((m) => m.ProjectDialog));

const FeatureOff = lazyPart(() => import("./views/FeatureGate").then((m) => m.FeatureOff));
const QuickSwitch = lazyPart(() => import("./views/QuickSwitch").then((m) => m.QuickSwitch));

const VIEWS = {
  chat: ChatView,
  inbox: lazyPreload(() => import("./views/InboxView").then((m) => m.InboxView)),
  today: lazyPreload(() => import("./views/TodayView").then((m) => m.TodayView)),
  drawings: lazyPreload(() => import("./views/DrawingsView").then((m) => m.DrawingsView)),
  models: lazyPreload(() => import("./views/ModelsView").then((m) => m.ModelsView)),
  knowledge: lazyPreload(() => import("./views/KnowledgeView").then((m) => m.KnowledgeView)),
  memory: lazyPreload(() => import("./views/MemoryView").then((m) => m.MemoryView)),
  batch: lazyPreload(() => import("./views/BatchView").then((m) => m.BatchView)),
  schedules: lazyPreload(() => import("./views/SchedulesView").then((m) => m.SchedulesView)),
  skills: lazyPreload(() => import("./views/SkillsView").then((m) => m.SkillsView)),
  agents: lazyPreload(() => import("./views/BuilderView").then((m) => m.BuilderView)),
  improve: lazyPreload(() => import("./views/ImproveView").then((m) => m.ImproveView)),
  connections: lazyPreload(() => import("./views/ConnectionsView").then((m) => m.ConnectionsView)),
  settings: lazyPreload(() => import("./views/SettingsView").then((m) => m.SettingsView)),
} satisfies Record<View, ComponentType>;
const { chat: _chat, ...OTHER_VIEWS } = VIEWS;
/** The views of the side-list variant of the shell (views/ViewShell.tsx): their placeholder has the side tile too. */
const SIDE_VIEWS: ReadonlySet<View> = new Set<View>(["inbox", "today", "drawings", "models", "knowledge", "memory", "batch", "schedules", "skills", "agents", "improve", "connections", "settings"]);

const RAIL: { id: View & RailIconName; label: MessageKey }[] = [
  { id: "chat", label: "app.railChat" },
  { id: "inbox", label: "app.railInbox" },
  { id: "today", label: "app.railToday" },
  { id: "drawings", label: "app.railDrawings" },
  { id: "models", label: "app.railModels" },
  { id: "knowledge", label: "app.railKnowledge" },
  { id: "memory", label: "app.railMemory" },
  { id: "batch", label: "app.railBatch" },
  { id: "schedules", label: "app.railSchedules" },
  { id: "skills", label: "app.railSkills" },
  { id: "agents", label: "app.railAgents" },
  { id: "improve", label: "app.railImprove" },
  { id: "connections", label: "app.railConnections" },
];

const THEME_LABEL: Record<ThemePref, MessageKey> = { system: "app.themeSystem", light: "app.themeLight", dark: "app.themeDark" };

/** Light, dark or as the OS: applied to <html data-theme>, kept per PC, following the OS live for "system". */
function useTheme(initial?: ThemePref): [ThemePref, (p: ThemePref) => void] {
  const [theme, set] = useState<ThemePref>(() => initial ?? loadTheme());
  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system" || typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => applyTheme("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [theme]);
  return [theme, (p) => {
    if (!initial) saveTheme(p);
    set(p);
  }];
}

export function App({ initialChat, initialTheme }: { initialChat?: { conversationId: string; projectId: string }; initialTheme?: ThemePref } = {}) {
  const t = useT();
  const [theme, setTheme] = useTheme(initialTheme);
  const { client, state, error } = useCoreConnection();
  const [view, setView] = useState<View>("chat");
  // A view stays mounted (hidden) after its first visit: coming back is instant and keeps its state.
  const seen = useVisited(view);
  const [openChat, setOpenChat] = useState<string>();
  const openChatCtx = useMemo(() => [openChat, setOpenChat] as [string | undefined, (id: string | undefined) => void], [openChat]);
  const [projectId, setProjectId] = useState(initialChat?.projectId ?? "");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectDialog, setProjectDialog] = useState<ProjectDialogRequest>();
  const [conversationId, setConversationId] = useState(initialChat?.conversationId);
  const [draft, setDraftState] = useState<Draft>({ text: "", images: [], attachments: [] });
  const [skillDraft, setSkillDraft] = useState<SkillDraft>();
  const [drawing, setDrawing] = useState<DrawingRef>();
  const [chatFocus, setChatFocus] = useState<ChatFocus>();
  // Prompt links (F04): the banner on a draft that came from a t3lab:// link, and the link waiting for the project list.
  const [linkBanner, setLinkBanner] = useState<LinkBanner>();
  const [linkRaw, setLinkRaw] = useState<string>();
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  // The prompt of an opened link, until the new chat's saved draft is loaded (then it is put under it).
  const linkPrompt = useRef<string>();
  // The welcome screen (first run) shows in the chat's place until Start: `undefined` while the Core has not said.
  const [welcomeDone, setWelcomeDone] = useState<boolean>();
  // Follows the Shell's update state: it checks 30 s after start and once a day ("Update
  // automatically") and downloads in the background; the rail then shows Restart to update.
  useEffect(() => {
    const u = updates();
    void u.start();
    return () => u.stop();
  }, []);

  // The UI language is kept by the Core for the user (Settings → Language); this browser remembers it for the first paint.
  useEffect(() => {
    let active = true;
    void client?.call("ui.settings", {}).then((s) => {
      if (!active) return;
      // A Core (or the demo) that does not say counts as done: only a Core that says "not yet" shows the welcome screen.
      setWelcomeDone(s.welcomeDone ?? true);
      return setLanguagePref(s.language, { remember: !initialChat });
    }).catch(() => { if (active) setWelcomeDone(true); });
    return () => { active = false; };
  }, [client, initialChat]);

  // The four Labs features (FT09): the first start moves the browser's old switch into the Core, or
  // decides once from what the install already used (A2A, group chat, the router).
  useEffect(() => {
    if (!client || state !== "open") return;
    void settleLabs(client).catch(() => {});
  }, [client, state]);

  // RAM guard next to Revit (LM06): the Shell's memory watcher feeds the Core; without a Shell nothing runs.
  useEffect(() => {
    if (!client || state !== "open") return;
    const hw = shellHardware();
    return hw ? startRamGuardFeed({ hw, core: client }) : undefined;
  }, [client, state]);

  // Once the Core is there and the app is idle: the code of every view and panel, and the local
  // lists the views open with, so the first visit of a view shows its content in its first frame.
  useEffect(() => {
    if (!client) return;
    // Then the pdf.js code, so the first drawing does not wait for it.
    void preloadIdle().then(preloadPdfEngine);
  }, [client]);
  useEffect(() => {
    if (!client || state !== "open") return;
    const timer = setTimeout(() => prefetchReads(client, [
      ["agents.list", {}], ["providers.list", {}], ["core.info", {}], ["tools.servers", {}], ["userTools.list", {}],
      ["knowledge.network", {}], ["aps.status", {}], ["agentPresets.list", {}],
      ...(projectId ? [["skills.list", { projectId }], ["memory.list", { projectId }], ["knowledge.list", { projectId }]] as [Method, unknown][] : []),
    ]), 300);
    return () => clearTimeout(timer);
  }, [client, state, projectId]);

  // Draft journal (P4): each chat keeps its own draft in the Core. Opening a chat saves the draft
  // being left at once and gives back the one the Core kept for the chat; each change is saved
  // after a short pause.
  const draftLoaded = useRef(false);
  const draftKey = useRef<string>();
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const linkAttachments = useRef<Draft["attachments"]>([]);
  // Puts a waiting link prompt into the new chat's draft, below whatever was already written there.
  const flushLinkPrompt = useCallback(() => {
    const prompt = linkPrompt.current;
    if (prompt === undefined) return;
    linkPrompt.current = undefined;
    const chips = linkAttachments.current;
    linkAttachments.current = [];
    setDraftState((d) => ({ ...d, text: draftWithLink(d.text, prompt), attachments: [...d.attachments.filter((a) => !chips.some((c) => c.key === a.key)), ...chips] }));
  }, []);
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
      flushLinkPrompt();
    }).catch(() => { if (draftKey.current === key) { draftLoaded.current = true; flushLinkPrompt(); } });
  }, [client, conversationId, flushLinkPrompt]);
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
    void refreshProjects().catch(() => {}).finally(() => setProjectsLoaded(true));
  }, [refreshProjects]);

  // Prompt links (F04). The Shell hands over a t3lab:// link when it was started by one or was
  // started a second time; the web build (demo, web shell) also takes ?link= (web+t3lab links, OC15). It is read here and applied below.
  useEffect(() => {
    const shell = promptLinkShell();
    const take = () => void shell?.take().then((l) => l && setLinkRaw(l), () => {});
    take();
    const off = shell?.onLink(take);
    if (import.meta.env.VITE_DEMO === "1") {
      const pageLink = linkFromSearch(location.search);
      if (pageLink) {
        setLinkRaw(pageLink);
        if (isWebShell()) history.replaceState(null, "", withoutLink(location));
      }
    }
    return off;
  }, []);


  const setDraft = useCallback((update: (d: Draft) => Draft) => setDraftState(update), []);
  const openDrawing = useCallback((ref: DrawingRef) => {
    setDrawing({ ...ref });
    setView("drawings");
  }, []);
  const attachToChat = useCallback((image: ImageAttachment, text?: string) => {
    setDraftState((d) => ({ ...d, text: d.text || text || "", images: [...d.images, image].slice(-MAX_IMAGES) }));
    setView("chat");
  }, []);
  const openChatAt = useCallback((id: string, runId?: string) => {
    setConversationId(id);
    setChatFocus(runId ? { conversationId: id, runId } : undefined);
    setView("chat");
  }, []);
  const clearChatFocus = useCallback(() => setChatFocus(undefined), []);
  // A mini chat window's Expand (MW1): its chat opens here.
  useEffect(() => onChatExpand((id) => openChatAt(id)), [openChatAt]);
  const switchProject = useCallback(
    (id: string) => {
      if (projectId && projectId !== id) {
        setConversationId(undefined);
        setDrawing(undefined);
      }
      setProjectId(id);
      saveLastProject(id);
    },
    [projectId],
  );
  // When none is chosen yet, or the chosen one was deleted: the project used last, else the first.
  useEffect(() => {
    if (!projects.length || projects.some((p) => p.id === projectId)) return;
    switchProject(startProjectId(projects)!);
  }, [projects, projectId, switchProject]);
  const project = projects.find((p) => p.id === projectId);
  const openProjectDialog = useCallback((request: ProjectDialogRequest = { mode: "edit" }) => setProjectDialog(request), []);
  // A link waiting for the Core and the project list: open a new chat with the prompt as a draft.
  // Nothing is sent and no setting changes; the user reads the draft and presses Send.
  useEffect(() => {
    if (!linkRaw || !client || !projectsLoaded || welcomeDone === undefined) return;
    setLinkRaw(undefined);
    // A link from a Teams card (TM04): only opens the chat or the scheduled check; nothing is approved or sent.
    const nav = parseNavLink(linkRaw);
    if (nav) {
      // The website's Use on desktop: the Shell has already shown the window; nothing else changes.
      if (nav.kind === "open") return;
      if (nav.kind === "approvals") openChatAt(nav.conversationId);
      else {
        setPendingSchedule(nav.scheduleId);
        setView("schedules");
      }
      return;
    }
    const result = parsePromptLink(linkRaw, projects);
    if (!result.ok) {
      setLinkBanner({ kind: "refused", reason: result.reason });
      setView("chat");
      return;
    }
    const { link } = result;
    if (link.projectId && link.projectId !== projectId) switchProject(link.projectId);
    setConversationId(undefined);
    setView("chat");
    setLinkBanner({ kind: "opened", ...(link.agent ? { agent: link.agent } : {}), ...(link.team ? { team: link.team } : {}), notes: link.notes });
    // The new chat's own draft is the target: now when it is loaded, else when it has loaded.
    linkPrompt.current = link.prompt;
    linkAttachments.current = [];
    if (draftKey.current === draftKeyFor(undefined) && draftLoaded.current) flushLinkPrompt();
  }, [linkRaw, client, projectsLoaded, welcomeDone, projects, projectId, switchProject, flushLinkPrompt, openChatAt]);
  // The banner belongs to the draft of the new chat: gone once a chat is open.
  useEffect(() => {
    if (conversationId) setLinkBanner(undefined);
  }, [conversationId]);
  const dismissLinkBanner = useCallback(() => setLinkBanner(undefined), []);
  // Start task on a Today card (BA09): the same way as a link: a new chat with the prompt as a draft.
  // Nothing is sent; the user reads the draft and presses Send.
  const openTaskDraft = useCallback((d: TaskDraft) => {
    if (d.projectId && d.projectId !== projectId && projects.some((p) => p.id === d.projectId)) switchProject(d.projectId);
    setConversationId(undefined);
    setView("chat");
    setLinkBanner({ kind: "task", title: d.title, ...(d.from ? { from: d.from } : {}) });
    linkPrompt.current = d.prompt;
    linkAttachments.current = d.attachments ?? [];
    if (draftKey.current === draftKeyFor(undefined) && draftLoaded.current) flushLinkPrompt();
  }, [projectId, projects, switchProject, flushLinkPrompt]);

  const showWelcome = useCallback(() => {
    void client?.call("ui.setSettings", { settings: { welcomeDone: false } }).catch(() => {});
    setWelcomeDone(false);
    setView("chat");
  }, [client]);
  const closeWelcome = useCallback(() => {
    setWelcomeDone(true);
    setView("chat");
  }, []);
  // Restart to update (rail): the runs in progress, and Settings → Updates when they keep it waiting.
  const activeRuns = useCallback(() => (client ? client.call("runs.active", {}).catch(() => [] as ActiveRun[]) : Promise.resolve([] as ActiveRun[])), [client]);
  const openUpdates = useCallback(() => {
    location.hash = "updates";
    setView("settings");
  }, []);
  const openLocalModel = useCallback(() => {
    location.hash = "local-model";
    setView("settings");
  }, []);
  // The Inbox (F01) is kept for the whole app: the rail badge counts while another view shows.
  const inbox = useInboxSource(client, view === "chat" ? conversationId : undefined, view === "inbox");
  // The IT policy can turn the project assistant off (BA15): then Today leaves the rail.
  const [assistantOff, setAssistantOff] = useState(false);
  useEffect(() => {
    if (!client) return;
    let live = true;
    void loadPolicy(client).then((s) => live && setAssistantOff(!!s && !policyAllowsAssistant(s.policy)));
    const off = client.onPolicy?.((s) => setAssistantOff(!policyAllowsAssistant(s.policy)));
    return () => {
      live = false;
      off?.();
    };
  }, [client]);
  // Settings → Features (FT05): a function that is off has no rail entry and no view.
  const features = useFeatureRows(client, state === "open");
  const hidden = useMemo(() => hiddenSurfaces(features), [features]);
  const blocked = hidden.views.get(view);
  // A view that is off is not kept mounted: it asks the Core nothing.
  const visited = hidden.views.size ? new Set([...seen].filter((v) => !hidden.views.has(v))) : seen;
  const openFeatures = useCallback(() => {
    location.hash = "features";
    setView("settings");
  }, []);
  // The views the rail shows, in its order: the rail, Ctrl+1 to Ctrl+9 and Go to use the same list.
  const rail = useMemo(() => RAIL.filter((r) => !(assistantOff && r.id === "today") && !hidden.views.has(r.id)), [assistantOff, hidden]);
  // Ctrl+K (Go to) and Ctrl+1 to Ctrl+9, in every view. Not over a modal dialog, which waits for its
  // answer; and no Go to while the set-up screen is open.
  const [quick, setQuick] = useState(false);
  useEffect(() => {
    const platform = { mac: isMac(), shell: inShell() };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = appShortcut(e, platform);
      if (!action || !client || document.querySelector("dialog[open]")) return;
      if (action.kind === "quick") {
        if (welcomeDone !== true) return;
        e.preventDefault();
        setQuick(true);
      } else {
        const target = rail[action.index];
        if (!target) return;
        e.preventDefault();
        setView(target.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [client, welcomeDone, rail]);
  const appState = useMemo<AppState>(
    () => ({
      view, setView, projectId, setProjectId: switchProject, projects, project, refreshProjects, openProjectDialog, showWelcome,
      conversationId, setConversationId, openChatAt, chatFocus, clearChatFocus, draft, setDraft, skillDraft, setSkillDraft, drawing, openDrawing, attachToChat,
      linkBanner, dismissLinkBanner, openTaskDraft,
    }),
    [view, projectId, switchProject, projects, project, refreshProjects, openProjectDialog, showWelcome, conversationId, openChatAt, chatFocus, clearChatFocus, draft, setDraft, skillDraft, drawing, openDrawing, attachToChat, linkBanner, dismissLinkBanner, openTaskDraft],
  );

  return (
    <div className="app" data-view={view} data-welcome={welcomeDone === true ? undefined : "open"}>
      {/* Also the window's title bar on Windows: empty space drags the window, a double click maximises. */}
      <header className="titlebar" data-tauri-drag-region>
        <div className="titlebar-start" data-tauri-drag-region>
          <div className="brand" data-tauri-drag-region>
            <span className="brand-name" data-tauri-drag-region>T3Lab Harness</span>
          </div>
          {/* The current project as a breadcrumb: every view works on it. */}
          {client && (
            <CoreContext.Provider value={client}>
              <AppStateContext.Provider value={appState}>
                <ProjectCrumb />
              </AppStateContext.Provider>
            </CoreContext.Provider>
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
        {rail.map((r, i) => {
          const badge = r.id === "inbox" ? badgeText(inbox.counts.all) : "";
          const label = badge ? t("app.railInboxCount", { count: inbox.counts.all }) : t(r.label);
          const key = inShell() && i < 9 ? i + 1 : undefined;
          return (
            <button key={r.id} className="rail-btn" aria-current={view === r.id} title={key ? `${label} (${isMac() ? "⌘" : "Ctrl+"}${key})` : label}
              {...(key ? { "aria-keyshortcuts": `${isMac() ? "Meta" : "Control"}+${key}` } : {})} onClick={() => setView(r.id)}>
              <RailIcon name={r.id} />
              {badge && <span className="rail-badge t3-data" aria-hidden="true">{badge}</span>}
              <span className="sr-only">{label}</span>
            </button>
          );
        })}
        <span className="grow" />
        <LocalPackChip client={state === "open" ? client : null} onOpen={openLocalModel} />
        <UpdateRailButton activeRuns={activeRuns} onBlocked={openUpdates} />
        <button className="rail-btn" title={t("app.themeTitle", { theme: t(THEME_LABEL[theme]) })} onClick={() => setTheme(nextTheme(theme))}>
          <RailIcon name={theme} />
          <span className="sr-only">{t("app.themeTitle", { theme: t(THEME_LABEL[theme]) })}</span>
        </button>
        <button className="rail-btn" aria-current={view === "settings"} title={t("app.railSettings")} onClick={() => setView("settings")}>
          <RailIcon name="settings" />
          <span className="sr-only">{t("app.railSettings")}</span>
        </button>
      </nav>

      <SetupCheckHost />
      <CoreContext.Provider value={client}>
      <OpenChatContext.Provider value={openChatCtx}>
      <AppStateContext.Provider value={appState}>
      <InboxContext.Provider value={inbox}>
        {client ? (
          <>
            {/* Chat stays mounted while another view shows: its chat, picks, draft, tab, scroll and
                running answer are there on return. display: contents keeps its tiles in the grid. */}
            <div className="view-keep" style={{ display: view === "chat" ? "contents" : "none" }}>
              <ViewActiveContext.Provider value={view === "chat"}>
                <ChatView />
              </ViewActiveContext.Provider>
            </div>
            {/* The welcome screen takes the chat's place (the rail and title bar stay) until Start. A rail
                click still switches view; coming back to the chat shows it again. It stays mounted while
                another view shows, so a search for projects or a pairing code is still there on return. */}
            {welcomeDone === false && (
              <div className="view-keep" style={{ display: view === "chat" ? "contents" : "none" }}>
                <ViewActiveContext.Provider value={view === "chat"}>
                  <WelcomeView onDone={closeWelcome} />
                </ViewActiveContext.Provider>
              </div>
            )}
            {/* The other views likewise, once visited. Their code is loaded at idle, so the fallback
                (a placeholder the size of a view) shows only when one opens in the first moments. */}
            <KeptViews current={view} visited={visited} views={OTHER_VIEWS} fallback={(v) => <ViewSkeleton view={v} side={SIDE_VIEWS.has(v)} label={t(v === "drawings" ? "app.loadingViewer" : "common.loading")} />} />
            {/* A link to a view that is turned off: one card, with the way to its switch. */}
            {blocked && <main className="main-span t3-tile empty"><FeatureOff row={blocked} onOpen={openFeatures} /></main>}
            <ApprovalsDock />
            {quick && (
              <QuickSwitch
                projects={projects}
                projectId={projectId}
                views={[...rail.map((r) => ({ id: r.id, label: t(r.label) })), { id: "settings", label: t("app.railSettings") }]}
                onClose={() => setQuick(false)}
                onPick={(target) => {
                  setQuick(false);
                  if (target.kind === "view") setView(target.id);
                  else if (target.kind === "chat") openChatAt(target.id);
                  else {
                    switchProject(target.id);
                    setView("chat");
                  }
                }}
              />
            )}
            {projectDialog && <ProjectDialog key={`${projectDialog.mode}:${projectId}`} request={projectDialog} onClose={() => setProjectDialog(undefined)} />}
          </>
        ) : (
          error ? <StartupError kind="core" detail={error} /> : <main className="main-span t3-tile empty">{t("app.starting")}</main>
        )}
      </InboxContext.Provider>
      </AppStateContext.Provider>
      </OpenChatContext.Provider>
      </CoreContext.Provider>
    </div>
  );
}
