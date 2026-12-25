import { chatToMarkdown, markdownFileName } from "../core/chatMarkdown";
import { AUTO_AGENT_ID, CHAT_TASK_TOOL, offInProject, isLocalWhere, COMMAND_ARGUMENTS, CODE_RUN_TOOL, CODE_SEARCH_TOOL, splitAnswer, MAX_ATTACHMENTS, MAX_IMAGES, MAX_SKILL_CHARS, KEY_PROVIDER_KINDS, modelKeyOf, type BusEvent, type AgentDescriptor, type AttachmentRef, type ContextSnapshot, type Conversation, type DrawingRef, type ImageAttachment, type AgentTeamInfo, type AttachableMention, type MentionSuggestion, type ModelInfo, type PermissionDecision, type PermissionMode, type PermissionPolicy, type PermissionSettings, capMode, resolveMode, type ProviderAccount, type ReasoningLevel, type RunSummary, type Skill } from "@t3lab/protocol";
import { Fragment, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { useActiveInterval } from "../core/viewActive";
import { lazyPart, lazyPreload } from "../core/lazyPreload";
import { useAppState, type Draft } from "../core/appState";
import { usePolicy } from "../core/policy";
import { addressedMember, mentionAction, mentionKinds, mentionRows, resolveTeam, applyPick, chatTask, closedMenu, commandName, commandsFor, detectTrigger, filterCommands, filterSkills, mentionRef, menuKey, menuReducer, missingArgs, parseCommand, refKey, removeMention, searchAttachment, skillArgs, skillRef, toBase64, UPLOAD_ACCEPT, uploadKind, uploadRefusal, type DraftAttachment, type SlashCommand, slashSkill } from "../core/composer";
import { ComposerHelp, ComposerMenu, DraftChips, MessageChips, SkillForm, type MenuItem } from "./ComposerParts";
import { chatShortcut } from "../core/chatShortcuts";
import { loadOlderPage, nearTop, rememberScroll, restoreScroll } from "../core/olderEvents";
import { followAfterScroll, splitStream, useSmoothStream } from "./useSmoothStream";
import { scriptOutputForUser, changeSetById, continueRequest, emptyThread, guardStop, isArtifactWrite, openChangeSets, orchestrationOfCall, pendingPermission, pendingQuestion, reduceThread, runCards, runningGroup, type ThreadState, type ThreadTool, lastUserMessage, resendDraft, retryRequest } from "../core/thread";
import type { MemoryDraft } from "./MemoryForm";
import { ARTIFACT_TYPE_KEY, ArtifactCard } from "./ArtifactCard";
import { findArtifactForBlock, textSha256 } from "../core/artifactFromBlock";
import { ArtifactSlot, autoOpenCandidates, openOnCard, shownVersion, type OpenArtifact } from "./ArtifactSlot";
import { DelegateRow, QuestionCard } from "./HubParts";
import { runSkillSteps, skillDraftFromRun, SKILL_RUN_MIN_STEPS, type RunStep } from "@t3lab/protocol";
import type { McpClientInfo, Pipeline, PriceTable, RecipeInfo, RecipeInputValue } from "@t3lab/protocol";
import { formatCost, priceFor } from "@t3lab/protocol";
import { nextRunCost } from "../core/costEstimate";
import { parsePick, type PickAsk } from "./agentGroups";
import { useLabs } from "../core/labs";
import { useFeatures } from "../core/features";
import { focusTodayCard } from "../core/todayFocus";
import { hiddenSurfaces } from "../core/featureSurfaces";
import { canInstall } from "../core/agentInstall";
import { ChatHistory } from "./ChatHistory";
import { canShrinkChat, shrinkChat } from "../core/miniWindow";
import { describeError, logToShell } from "../core/shell";
import { useCore, useOpenChat } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import { NoFolderButton } from "./ProjectBar";
import { FolderAskCard, agentNeedsFolder, isNoFolderError } from "./FolderAsk";
import { ChangeBars } from "./ChangeBars";
import { ChatTaskChips, tasksOfChat, useProjectCards } from "./ChatTasks";
import { RunAgainContext, RunSummaryCard, RunSummaryLine, isPlainRun } from "./RunSummaryCard";
import { runInputs } from "../core/recipeMemory";
import type { RecipeSeed } from "./RecipeParts";
import { PermissionModeChip } from "./PermissionModeChip";
import { contextMeter, fmtTokens, rememberDraft } from "../core/context";
import { AnswerText, KnowledgeRowNote, SourcePanel } from "./Citations";
import { ModelChangesCard } from "./ModelChangesCard";
import { citationsOfRun } from "../core/citations";
import type { KnowledgeCitation } from "@t3lab/protocol";
import { EPHEMERAL_EVENT_TYPES, fenceArtifactTitle } from "@t3lab/protocol";
import { ChatTabs, ConsentCard, PanelToggle, ReplayBar, fallbackState, type ChatTab } from "./LiveView";
import { finishedRuns, replayEvents, replayReducer, startReplay, type ReplayAction, type ReplayState } from "../core/replay";
import { formatDuration, formatNumber, getLang, LOCALE, type MessageKey, useT, t as tr } from "../i18n";
import { riskLabel } from "../i18n/labels";
import { pickGreeting } from "../core/greetings";
import { loadArtifactAutoOpen, loadLastModel, loadPanelOpen, loadPicks, saveArtifactAutoOpen, saveLastModel, savePanelOpen, savePicks, useToolRows } from "../core/chatPrefs";
import { holdsFocus } from "../core/composerFocus";
import { isEmptyDraft } from "../core/draftJournal";
import { runStepBlocks } from "../core/steps";
import { createChat } from "../core/newChat";
import { defaultAgentFor, useProjectOff, useProjectResolved } from "../core/projectDefaults";
import { PROMPT_MAX_CHARS, makePromptLink, webAppLink } from "../core/promptLink";
import { isStandalone } from "../remote/pwa";
import { isWebShell } from "../webshell/pairing";
import { useTeamChatStatus } from "../core/teamStatus";
import { usePlanLock } from "../core/plannerSession";
import { planLocked } from "../core/planner";
import { policyAllowsAgentTeams } from "@t3lab/protocol";
import { EMPTY_QUEUE, QUEUE_CAP, afterRun, editItem, enqueue, loadQueue, moveItem, moveTo, removeItem, resume, saveQueue, takeNext, type ChatQueue, type QueuedPicks } from "../core/chatQueue";
import { classifyPaste, planFiles, splitBlocks } from "../core/clipboard";
import { AnswerTable, CodeBlock, type FenceArtifactType } from "./AnswerBlocks";
import { CopyButton } from "./CopyButton";
import { RunSteps, StepLine } from "./RunSteps";
import { AgentModelChip, ContextRing, OptionChip, PlusMenu, openAgentModel, type AgentModelHandle, type PlusItem } from "./ComposerFoot";
import { CliAnswer, cliSteps, isCliAnswer } from "./CliAnswer";
import { Glyph, T3Icon } from "./T3Icon";
import { ChatHeader } from "./ChatHeader";
import { Composer, type ComposerHandle } from "./Composer";
import { CARET_OUT_MS, COMPOSER_MEMORY, MessageList, imageSrc, type MessageListActions } from "./MessageList";
import { StatusLine } from "./StatusLine";
import { statusLineState } from "../core/statusLine";
import { useStable } from "./useStable";
import { CLASH_SETS_METHOD, chatSuggestions, type Suggestion } from "../core/chatSuggestions";
import { requestProviderFocus } from "./providerFocus";
import { EMPTY_BAR, addAgent, addRefusal, addable, afterSend, barMax, localModels, oneModelForAll, restoreBar, sendAgents, type AgentBarState, type BarAgent } from "../core/agentBar";
import { AgentBar } from "./AgentBar";
import { pendingPermissions } from "../core/thread";
import type { ConsentDecision, Memory } from "@t3lab/protocol";

// Loaded at idle (lazyPreload): opening Live graph or Sequence does not wait for its code.
const RunViews = lazyPreload(() => import("./RunViews").then((m) => m.RunViews));
// Dialogs, side panels and cards that show only on demand: their code loads at idle, not at start.
const GroupDialog = lazyPart(() => import("./Hub2Parts").then((m) => m.GroupDialog));
const HandoffDialog = lazyPart(() => import("./Hub2Parts").then((m) => m.HandoffDialog));
const ApprovalQueue = lazyPart(() => import("./ApprovalQueue").then((m) => m.ApprovalQueue));
const PipelineRunDialog = lazyPart(() => import("./Hub2Parts").then((m) => m.PipelineRunDialog));
const RecipeRunDialog = lazyPart(() => import("./RecipeParts").then((m) => m.RecipeRunDialog));
const AgentInstallDialog = lazyPart(() => import("./AgentInstallDialog").then((m) => m.AgentInstallDialog));
const ChangeSetPanel = lazyPart(() => import("./ChangeSetPanel").then((m) => m.ChangeSetPanel));
const ContextPanel = lazyPart(() => import("./ContextPanel").then((m) => m.ContextPanel));
const PlanBanner = lazyPart(() => import("./PlannerParts").then((m) => m.PlanBanner));
const PlannerPanel = lazyPart(() => import("./PlannerParts").then((m) => m.PlannerPanel));
const PendingTeamChip = lazyPart(() => import("./TeamChatParts").then((m) => m.PendingTeamChip));
const TeamChatBar = lazyPart(() => import("./TeamChatParts").then((m) => m.TeamChatBar));
const TeamPickDialog = lazyPart(() => import("./TeamChatParts").then((m) => m.TeamPickDialog));
/** The New chat button is always on screen: until its code is in, the closed button stands in (same markup). */
const NewChatMenu = lazyPart(
  () => import("./TeamChatParts").then((m) => m.NewChatMenu),
  ({ label, onNew }) => (
    <div className="crumb-menu tchat-split">
      <button type="button" className="t3-icon-btn" title={label} aria-label={label} onClick={onNew}><i className="codicon codicon-add" aria-hidden="true" /></button>
      <button type="button" className="t3-icon-btn tchat-split-more" aria-haspopup="menu" aria-expanded={false} title={tr("tchat.newChatMenu")} aria-label={tr("tchat.newChatMenu")}><i className="codicon codicon-chevron-down" aria-hidden="true" /></button>
    </div>
  ),
);
const MemoryForm = lazyPart(() => import("./MemoryForm").then((m) => m.MemoryForm));
const PromptLinkBanner = lazyPart(() => import("./PromptLinkBanner").then((m) => m.PromptLinkBanner));
const QueueStack = lazyPart(() => import("./QueueStack").then((m) => m.QueueStack));
const AgentPickCard = lazyPart(() => import("./AgentPicker").then((m) => m.AgentPickCard));

/** The provider picker's "Auto" entry: not an account, the Core picks the model per message. */
const AUTO_MODEL_ACCOUNT = "__auto__";

/** Events after which the context estimate is asked for again. */
const CONTEXT_EVENTS = new Set(["message.created", "tool.result", "tool.error", "run.finished", "run.failed", "run.cancelled", "context.compacted", "memory.write"]);


/**
 * The chat an external agent is warmed for: the one open now, or none. Warming never opens or
 * switches a chat, so picking an agent can never take away the chat on screen.
 */
export function warmTarget(agent: Pick<AgentDescriptor, "kind" | "status"> | undefined, conversationId: string | undefined, project?: { id: string; rootFolder?: string | null }): { conversationId: string } | { projectId: string } | undefined {
  if (!agent || agent.kind === "native" || agent.status !== "ready") return undefined;
  if (conversationId) return { conversationId };
  // The new-chat screen: a spare session in the project's folder, which the first message's chat takes (ACP and process agents only).
  if (project?.rootFolder && (agent.kind === "acp" || agent.kind === "process")) return { projectId: project.id };
  return undefined;
}

export { elapsedLabel, errorLine } from "./MessageList";

/** Export as Markdown: the chat as a .md file the browser or the desktop app saves. */
function exportMarkdown(thread: ThreadState, title: string, project: string | undefined) {
  const text = chatToMarkdown(thread, {
    title, ...(project ? { project } : {}),
    labels: { you: tr("chat.mdYou"), assistant: tr("chat.mdAssistant"), tools: tr("run.tools"), summary: tr("chat.mdSummary"), exported: tr("chat.mdExported"), attachments: tr("chat.mdAttached") },
  });
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = markdownFileName(title);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ChatView() {
  const t = useT();
  const core = useCore();
  /** Tool rows: all, failed only or none (Settings → General, per PC). */
  const toolRows = useToolRows();
  /** Events of delegates' chats (Hub), so the run summary shows them as nested lanes. */
  const [childEvents, setChildEvents] = useState<Record<string, BusEvent[]>>({});
  const addChildEvents = useCallback((conversationId: string, evs: BusEvent[]) => setChildEvents((x) => ({ ...x, [conversationId]: evs })), []);
  const app = useAppState();
  const { projectId, project, conversationId: current, setConversationId: setCurrent, draft, setDraft } = app;
  const [showStartSidebar, setShowStartSidebar] = useState(loadPanelOpen);
  /** Chat is kept mounted while another view shows (App.tsx): this says whether it is on screen. */
  const visible = app.view === "chat";
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [historyTarget, setHistoryTarget] = useState<{ conversationId: string; messageId: string }>();
  const historyMessage = useRef<HTMLDivElement>(null);
  const focusedHistoryTarget = useRef<typeof historyTarget>(undefined);
  const [liveThread, setThread] = useState<ThreadState>(emptyThread);
  /** The chat's stored events and those of its child chats (delegates, pipeline steps, parallel children), for the run views (5.7). */
  const [convEvents, setConvEvents] = useState<BusEvent[]>([]);
  const currentRef = useRef(current);
  currentRef.current = current;
  const liveRef = useRef<ThreadState>(emptyThread);
  liveRef.current = liveThread;
  const convEventsRef = useRef<BusEvent[]>([]);
  convEventsRef.current = convEvents;
  /** The streaming events since the last stored one: they are put back on top when older events refold the thread. */
  const olderBusy = useRef(false);
  const keepScroll = useRef<{ height: number; top: number }>();
  const skipBottom = useRef(false);
  /** The chat follows the stream to the bottom until the user scrolls up, and again once they are back at the bottom. */
  const following = useRef(true);
  const lastTop = useRef(0);
  const [hasOlder, setHasOlder] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [kidEvents, setKidEvents] = useState<Record<string, BusEvent[]>>({});
  const [tab, setTab] = useState<ChatTab>("chat");
  // The graph and sequence pane stays mounted once opened (no remount, no lost scroll on switching).
  const [lastView, setLastView] = useState<Exclude<ChatTab, "chat">>("graph");
  const [viewsOpened, setViewsOpened] = useState(false);
  useEffect(() => {
    if (tab !== "chat") (setLastView(tab), setViewsOpened(true));
  }, [tab]);
  /** Replay of a finished run is a read-only selection of events. */
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const openHistory = (conversationId: string, messageId?: string) => {
    setHistoryTarget(messageId ? { conversationId, messageId } : undefined);
    setReplay(null);
    setTab("chat");
    setCurrent(conversationId);
    void warmAgent(agentId, conversationId);
  };
  // Settings → Audit log opens a chat at a run: once the run's messages are loaded, scroll to its answer.
  const { chatFocus, clearChatFocus } = app;
  useEffect(() => {
    if (!chatFocus) return;
    if (chatFocus.conversationId !== current) return clearChatFocus();
    const ofRun = liveThread.messages.filter((m) => m.runId === chatFocus.runId);
    const m = ofRun.find((x) => x.role === "assistant") ?? ofRun[0];
    if (!m) return;
    setHistoryTarget({ conversationId: current, messageId: m.id });
    setReplay(null);
    setTab("chat");
    clearChatFocus();
  }, [chatFocus, clearChatFocus, current, liveThread.messages]);
  const replayDo = useCallback((a: ReplayAction) => setReplay((r) => (r ? replayReducer(r, a) : r)), []);
  const allEvents = useMemo(() => [...convEvents, ...Object.values(kidEvents).flat()], [convEvents, kidEvents]);
  const shownEvents = useMemo(() => (replay ? replayEvents(replay) : allEvents), [replay, allEvents]);
  const replayThread = useMemo(() => (replay ? shownEvents.filter((e) => e.conversationId === current).reduce(reduceThread, emptyThread) : undefined), [replay, shownEvents, current]);
  const thread = replayThread ?? liveThread;
  /** A group chat running in this chat: the composer writes to it (group.say). */
  const groupRun = replay ? undefined : runningGroup(thread);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [accountId, setAccountId] = useState<string>("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState<string>("");
  const [modelError, setModelError] = useState<string>();
  const [reasoning, setReasoning] = useState<ReasoningLevel | "">("");
  /** Agents that can answer now (the chat's choices); allAgents also has the off and missing ones for the picker. */
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [allAgents, setAllAgents] = useState<AgentDescriptor[]>([]);
  /** Discipline profiles, for the codes of the picker's "Disciplines" group: read only when an agent has a discipline. */
  const disciplines = useCoreData("disciplines.list", allAgents.some((a) => a.discipline) ? {} : undefined).data;
  /** Apps that can use T3Lab (Connections → Use T3Lab in other apps), for the picker's last group. */
  const [mcpApps, setMcpApps] = useState<McpClientInfo[]>([]);
  /** A picker option that is not a ready agent: its action shows in the composer. */
  const [pickAsk, setPickAsk] = useState<PickAsk>();
  /** A not-installed agent picked in the composer: the Install dialog is open for it. */
  const [installFor, setInstallFor] = useState<AgentDescriptor>();
  const [agentId, setAgentId] = useState("native");
  // A new chat of a project starts with the project's agent preset or discipline (project file, else the user's own setting). The person can still change it; a chat that exists keeps its own picks.
  const resolvedDefaults = useProjectResolved(projectId);
  const defaultAgent = defaultAgentFor(resolvedDefaults, agents);
  const defaultApplied = useRef<string>();
  useEffect(() => {
    if (current || !projectId || !defaultAgent) return;
    const key = `${projectId}|${defaultAgent}`;
    if (defaultApplied.current === key) return;
    defaultApplied.current = key;
    setAgentId(defaultAgent);
  }, [current, projectId, defaultAgent]);
  /** When each chat's external agent was last warmed, so a pick or an open does not warm it again at once. */
  const warmedAt = useRef(new Map<string, number>());
  const [routerOn, setRouterOn] = useState(false);
  const agent = agents.find((a) => a.id === agentId);
  /** "Auto" (P1): the router picks a model or agent per message; the chat's model is the fallback. */
  const auto = agentId === AUTO_AGENT_ID;
  /** The native agent uses the provider and model picked here; an external agent brings its own. */
  const usesModel = auto || !agent || agent.caps.choosesModel;
  /** Auto model: the Core picks a model of the Assistant's pool per message (the provider picker's first entry). */
  const autoModel = usesModel && accountId === AUTO_MODEL_ACCOUNT;
  /** Models in the Assistant's Auto pool; with some, Auto is the default. */
  const [autoPoolSize, setAutoPoolSize] = useState(0);
  const [sendError, setSendError] = useState<string>();
  /** The message waits for a project folder (the picked agent works in one): a card asks for it, then it is sent. Holds whose message asked (the composer's wins when both did) and in which chat and project. */
  const [folderAsk, setFolderAsk] = useState<{ by: "composer" | "queue"; chat: string | undefined; projectId: string }>();
  const text = draft.text;
  const setText = (t: string) => setDraft((d) => ({ ...d, text: t }));
  /** One message per chat that waits for the running answer; it is sent when the run ends. */
  /** Messages written during a run, per chat (core/chatQueue.ts); loaded from this PC when a chat opens. */
  const [queues, setQueues] = useState<Record<string, ChatQueue>>({});
  const scroller = useRef<HTMLDivElement>(null);
  /** The "Agent · model" chip: "Choose another model" opens its popover. */
  const agentModel = useRef<AgentModelHandle>(null);
  const [, setOpenChat] = useOpenChat();
  /** Which change set the review panel shows (screen 19), by id: the file set or one Revit document's. */
  const [reviewing, setReviewing] = useState<string | null>(null);
  /** The Context Inspector is open (screen 3). */
  const [inspecting, setInspecting] = useState(false);
  const [snap, setSnap] = useState<ContextSnapshot>();
  const [ctxTick, setCtxTick] = useState(0);
  /** The message whose "Remember this" form is open; COMPOSER_MEMORY for /remember. */
  const [remembering, setRemembering] = useState<string>();
  const [rememberText, setRememberText] = useState("");
  /** Hub 2 dialogs above the composer: Run pipeline, Parallel + judge, Group chat, Hand off to… */
  const [hubDialog, setHubDialog] = useState<{ kind: "pipeline" | "group" | "handoff" | "recipe"; task?: string; /** "Run again": the run whose values fill the recipe form. */ seed?: RecipeSeed & { runId: string } }>();
  const [prices, setPrices] = useState<PriceTable>();
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  /** The cited passage open in the source panel ("Open file"). */
  const [source, setSource] = useState<KnowledgeCitation>();
  /** "Answer only from sources": the user's choice per chat ("" = a chat not created yet). */
  const [groundedPick, setGroundedPick] = useState<Record<string, boolean>>({});
  /** A knowledge base of the project has "grounded by default" on. */
  const [groundedDefault, setGroundedDefault] = useState(false);
  const [hasKnowledge, setHasKnowledge] = useState(false);
  /** CLI mode: the user's choice per chat ("" = a chat not created yet). */
  const [leanPick, setLeanPick] = useState<Record<string, boolean>>({});
  /** The "run tools from scripts" setting (Auto model settings); undefined until loaded. */
  const [codeModeSetting, setCodeModeSetting] = useState<boolean>();
  const policyState = usePolicy();

  /* ── Composer keys: `/` commands and `@` mentions (step 17); the text box itself is Composer (CX02) ── */
  const composer = useRef<ComposerHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /* Agent teams (N02d): the open chat's team status, the team a new chat starts with, the `/team` picker. */
  const teamStatus = useTeamChatStatus(current);
  const teamsOn = !policyState || policyAllowsAgentTeams(policyState.policy);
  const [pendingTeam, setPendingTeam] = useState<{ id: string; name: string }>();
  const [teamPick, setTeamPick] = useState<AgentTeamInfo[] | "loading">();
  const [linkTeams, setLinkTeams] = useState<AgentTeamInfo[]>();
  const inTeamChat = !!teamStatus;
  const convTeam = convs.find((c) => c.id === current)?.team;
  // A planning chat runs the Assistant or an agent preset (the Core refuses an external agent):
  // opening one while Codex, Claude Code… is picked switches the picker to the Assistant.
  const plannerChat = convTeam?.role === "planner";
  useEffect(() => {
    if (plannerChat && agent && agent.kind !== "native") setAgentId("native");
  }, [plannerChat, agent]);
  /* "Plan with a team" (N03c): a team chat whose plan runs is locked for the user; the planner chat shows the cards. */
  const planSession = usePlanLock(current, convTeam?.role === "lead" ? convTeam.plannerSessionId : undefined);
  const planLock = planLocked(planSession);
  // The composer follows the lead of a team chat (model picker, folder rules); the team starts only new chats.
  const teamLeadId = teamStatus?.leadAgentId;
  useEffect(() => {
    if (teamLeadId) setAgentId((a) => (a === teamLeadId ? a : teamLeadId));
  }, [teamLeadId, current]);
  useEffect(() => {
    if (current) setPendingTeam(undefined);
  }, [current]);
  // The link's team hint needs the saved teams to name one.
  const hintTeam = !current && app.linkBanner?.kind === "opened" ? app.linkBanner.team : undefined;
  useEffect(() => {
    if (hintTeam && teamsOn) core.call("agentTeams.list", {}).then(setLinkTeams, () => setLinkTeams([]));
  }, [core, hintTeam, teamsOn]);
  /** Skills for `$`: loaded when the picker opens. */
  const [skills, setSkills] = useState<Skill[]>([]);
  /** A picked skill with arguments: the small form above the composer. */
  const [skillForm, setSkillForm] = useState<{ skill: Skill; args: Record<string, string> }>();
  const [showHelp, setShowHelp] = useState(false);
  /** Alt+Up: bumped to open the last queued message for editing (QueueStack). */
  const [editLastTick, setEditLastTick] = useState(0);
  /** A short note under the composer (a refused file, an empty search). */
  const [composerNote, setComposerNote] = useState<{ text: string; error?: boolean }>();
  /** "Copy as link" (F04): this draft as a t3lab:// link that opens as a draft and never sends. */
  const copyAsLink = async (webApp = false) => {
    const made = makePromptLink({ prompt: text, ...(project?.name ? { project: project.name } : {}), ...(agentId !== "native" && agentId !== AUTO_AGENT_ID ? { agent: agentId } : {}) });
    if (!made) return;
    try {
      await navigator.clipboard.writeText(webApp ? webAppLink(made.url) : made.url);
      setComposerNote({ text: made.cut ? t("promptLink.copyCut", { count: PROMPT_MAX_CHARS }) : t("promptLink.copied") });
    } catch {
      setComposerNote({ text: t("promptLink.copyFailed"), error: true });
    }
  };
  /** Permission modes (9.3): the stored settings and the IT policy cap, for the composer's mode chip. */
  const [perm, setPerm] = useState<{ settings: PermissionSettings; policy: PermissionPolicy }>();
  /** The mode picked for a new chat, set on the chat when it is created. */
  const [modePick, setModePick] = useState<PermissionMode>();
  const loadPerm = useCallback(() => core.call("permissions.get", {}).then((s) => setPerm({ settings: s, policy: s.policy }), () => {}), [core]);
  useEffect(() => {
    setModePick(undefined);
  }, [current]);
  useEffect(() => {
    void loadPerm();
  }, [loadPerm, current, projectId, thread.modeChange?.seq]);
  const chatMode: PermissionMode = perm ? capMode(current ? resolveMode(perm.settings, current, projectId) : (modePick ?? resolveMode(perm.settings, undefined, projectId)), perm.policy) : "auto";
  /** A new chat for a message or a Hub run, with the mode picked before it existed (createChat). */
  const startChat = () => createChat(core, {
    projectId, mode: modePick, ...(pendingTeam ? { teamId: pendingTeam.id } : {}),
    onCreated: (c) => {
      setPendingTeam(undefined);
      setConvs((x) => [c, ...x]);
      setCurrent(c.id);
    },
    onMode: (s) => setPerm({ settings: s, policy: s.policy }),
  });
  const pickMode = (mode: PermissionMode) => {
    if (!current) return setModePick(mode);
    core.call("permissions.setMode", { mode, conversationId: current }).then((s) => setPerm({ settings: s, policy: s.policy }), (e: Error) => setComposerNote({ text: e.message, error: true }));
  };
  // Auto-approve stopped itself in this chat (the circuit breaker): say so under the composer. Only for
  // a change that arrives while the chat is open, not for one in its stored history.
  const modeSeen = useRef<{ chat?: string; seq?: number }>({});
  useEffect(() => {
    const seq = thread.modeChange?.seq;
    if (modeSeen.current.chat !== current) {
      modeSeen.current = { chat: current, ...(seq !== undefined ? { seq } : {}) };
      return;
    }
    if (seq === undefined || seq === modeSeen.current.seq) return;
    modeSeen.current.seq = seq;
    // The breaker trips during a run: a change seen with no run going is from the stored history.
    if (thread.modeChange?.by === "breaker" && thread.activeRun) setComposerNote({ text: t("autoApprove.breaker") });
  }, [current, thread.modeChange, thread.activeRun, t]);
  const [dragging, setDragging] = useState(false);
  /** Settings → Features: `/group` (group chat) is offered only when it is on. A group chat that runs still takes what the user writes. */
  const labs = useLabs("groupChat");
  const featureRows = useFeatures().rows;
  const commands = useMemo(() => commandsFor(labs, hiddenSurfaces(featureRows).commands), [labs, featureRows]);
  /** Tasks from the chat (TK17): the answer menu's "Make a task", `/task` and the chips of this chat's cards. */
  const offInFile = useProjectOff(projectId ?? undefined);
  const chatTasksOn = !!projectId && !!featureRows?.find((r) => r.id === "assistant.chatTasks")?.on && !offInProject("assistant.chatTasks", offInFile);
  const projectCards = useProjectCards(chatTasksOn, projectId);
  const chatTasks = useMemo(() => tasksOfChat(projectCards.cards, current), [projectCards, current]);
  const makeTask = async (from: string) => {
    if (!current || !projectId) return setComposerNote({ text: t("chat.taskNeedsChat"), error: true });
    const args = chatTask(from, projectCards.zones);
    if (!args) return setComposerNote({ text: t("chat.taskWhat"), error: true });
    setComposerNote(undefined);
    // Asks in the chat first (the approval card shows the title, due date and zone); answers when it is decided.
    try {
      const r = await core.call("tools.call", { toolId: CHAT_TASK_TOOL, args, conversationId: current, client: "chat" });
      if (r.isError) setComposerNote({ text: t("chat.taskNotMade", { why: r.text.split("\n")[0]! }), error: true });
    } catch (err) {
      setComposerNote({ text: t("chat.taskNotMade", { why: err instanceof Error ? err.message : String(err) }), error: true });
    }
  };
  // The `$` picker: the project's, the user's and the built-in skills, read when it opens.
  const loadSkills = useCallback(() => {
    core.call("skills.list", { ...(projectId ? { projectId } : {}) }).then(setSkills, () => setSkills([]));
  }, [core, projectId]);

  /** The chat and model an attachment is resolved for: its limits come from that model (limits.ts). */
  const resolveFor = { ...(current ? { conversationId: current } : {}), ...(usesModel && accountId && model ? { accountId, model } : {}) };
  const setAttachment = (key: string, patch: Partial<DraftAttachment>) =>
    setDraft((d) => ({ ...d, attachments: d.attachments.map((a) => (a.key === key ? { ...a, ...patch } : a)) }));

  /** Adds a chip and asks the Core what it holds (size, tokens, a note), or why it is refused. */
  const addAttachment = (ref: AttachmentRef, resolved?: DraftAttachment["resolved"]) => {
    const key = refKey(ref);
    if (draft.attachments.some((a) => a.key === key)) return;
    // How many fit comes from the model's window (the Context Inspector shows the limits).
    const maxAtt = snap?.limits?.maxAttachments ?? MAX_ATTACHMENTS;
    if (draft.attachments.length >= maxAtt) return setComposerNote({ text: snap?.limits ? maxAtt === 1 ? t("chat.modelOneFile") : t("chat.modelMaxFiles", { count: maxAtt }) : t("chat.maxAttachments", { count: maxAtt }), error: true });
    setDraft((d) => ({ ...d, attachments: [...d.attachments, { key, ref, ...(resolved ? { resolved } : {}) }] }));
    if (resolved) return;
    core.call("composer.resolve", { ...(projectId ? { projectId } : {}), ...resolveFor, attachments: [ref] }).then(
      (r) => setAttachment(key, r.attachments[0]?.attachment ? { resolved: r.attachments[0].attachment } : { error: r.attachments[0]?.error ?? t("chat.notAttached") }),
      (e: Error) => setAttachment(key, { error: e.message }),
    );
  };
  /** Removes a chip and, for a mention, its `@name` in the text. */
  const removeAttachment = (key: string) =>
    setDraft((d) => {
      const a = d.attachments.find((x) => x.key === key);
      const name = a && a.ref.kind !== "text" && a.ref.kind !== "skill" ? a.resolved?.name ?? (a.ref.kind === "file" ? a.ref.path.split("/").pop() : undefined) : undefined;
      return { ...d, text: name ? removeMention(d.text, name) : d.text, attachments: d.attachments.filter((x) => x.key !== key) };
    });

  /** Files picked with /attach or dropped on the composer: images, PDFs (their text), Excel and Word files (their tables and text) and text files. */
  const addFiles = async (files: File[]) => {
    setComposerNote(undefined);
    const plan = planFiles(files, draft.images.length, MAX_IMAGES, {
      refusal: uploadRefusal,
      isImage: (name, type) => uploadKind(name, type) === "image",
      tooMany: (name) => t("clip.tooManyImages", { name, max: MAX_IMAGES }),
    });
    if (plan.refused.length) setComposerNote({ text: plan.refused.length === 1 ? plan.refused[0]! : t("clip.someRefused", { count: plan.refused.length, list: plan.refused.join(" ") }), error: true });
    for (const f of plan.accept.map((i) => files[i]!)) {
      const kind = uploadKind(f.name, f.type)!;
      try {
        if (kind === "image") {
          const image: ImageAttachment = { mediaType: f.type as ImageAttachment["mediaType"], data: toBase64(await f.arrayBuffer()), label: f.name };
          setDraft((d) => ({ ...d, images: [...d.images, image].slice(-MAX_IMAGES) }));
        } else if (kind === "text") {
          const body = await f.text();
          if (body.slice(0, 8000).includes("\u0000")) throw new Error(t("chat.binaryFile", { name: f.name }));
          addAttachment({ kind: "text", name: f.name, origin: "upload", text: body, size: f.size });
        } else if (kind === "office") {
          const r = await core.call("composer.resolve", { ...resolveFor, attachments: [], office: { name: f.name, data: toBase64(await f.arrayBuffer()) } });
          if (!r.office?.attachment || !r.office.ref) throw new Error(r.office?.error ?? t("chat.unreadable", { name: f.name }));
          addAttachment(r.office.ref, r.office.attachment);
        } else {
          const r = await core.call("composer.resolve", { ...resolveFor, attachments: [], pdf: { name: f.name, data: toBase64(await f.arrayBuffer()) } });
          if (!r.pdf?.attachment || !r.pdf.ref) throw new Error(r.pdf?.error ?? t("chat.unreadable", { name: f.name }));
          addAttachment(r.pdf.ref, r.pdf.attachment);
        }
      } catch (err) {
        setComposerNote({ text: err instanceof Error ? err.message : String(err), error: true });
      }
    }
  };

  const dragDepth = useRef(0);
  const hasFiles = (e: DragEvent<HTMLElement>) => e.dataTransfer.types.includes("Files");
  const dropHandlers = {
    onDragEnter: (e: DragEvent<HTMLElement>) => {
      if (!hasFiles(e) || !live) return;
      dragDepth.current++;
      setDragging(true);
    },
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!hasFiles(e) || !live) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      dragDepth.current = 0;
      setDragging(false);
      if (!e.dataTransfer.files.length || !live) return;
      e.preventDefault();
      void addFiles([...e.dataTransfer.files]);
    },
  };

  /** Text pasted as a chip (long text): its key, so the chip can be turned back into text. */
  const [pastedKeys, setPastedKeys] = useState<Set<string>>(() => new Set());
  const pasteCount = useRef(0);
  /**
   * Paste into the composer: images (screenshots) and files copied in Explorer become
   * attachments, a spreadsheet or web table becomes a Markdown table, very long text becomes a
   * text chip; short text pastes as it is.
   */
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const cd = e.clipboardData;
    const files = [...cd.files];
    const action = classifyPaste({ files: files.length, text: cd.getData("text/plain"), html: cd.getData("text/html") });
    if (action.kind === "plain") return;
    e.preventDefault();
    if (action.kind === "files") return void addFiles(files);
    if (action.kind === "table") {
      const el = e.currentTarget;
      const at = el.selectionStart;
      const before = text.slice(0, at);
      const insert = `${before && !before.endsWith("\n") ? "\n\n" : ""}${action.markdown}\n`;
      setText(before + insert + text.slice(el.selectionEnd));
      return focusAt(at + insert.length);
    }
    const ref = { kind: "text" as const, name: t("clip.pastedName", { n: ++pasteCount.current, lines: action.lines }), origin: "upload" as const, text: action.text, size: new Blob([action.text]).size };
    setPastedKeys((s) => new Set(s).add(refKey(ref)));
    addAttachment(ref);
  };
  /** A pasted-text chip back into the composer as text, at the caret. */
  const inlinePasted = (key: string) => {
    const a = draft.attachments.find((x) => x.key === key);
    if (!a || a.ref.kind !== "text") return;
    const body = a.ref.text;
    const caret = composer.current?.caret() ?? draft.text.length;
    setDraft((d) => ({ ...d, text: d.text.slice(0, caret) + body + d.text.slice(caret), attachments: d.attachments.filter((x) => x.key !== key) }));
    setPastedKeys((s) => {
      const n = new Set(s);
      n.delete(key);
      return n;
    });
  };

  const focusAt = (pos: number) => composer.current?.focusAt(pos);

  /** Runs one `/` command. Each maps to something the app already has; nothing is sent to the model. */
  const runCommand = async (command: SlashCommand, arg: string) => {
    setComposerNote(undefined);
    const clear = () => setText("");
    // The agent bar's modes (CX07): set the mode; the task stays in the composer for Send.
    const barMode = (mode: AgentBarState["mode"]) => {
      setText(arg);
      if (arg) focusAt(arg.length);
      if (teamStatus || pendingTeam) return setComposerNote({ text: t("lanes.notInTeam"), error: true });
      setBar((b) => ({ ...b, mode }));
      if (bar.extra.length === 0) setComposerNote({ text: t("lanes.pickTwo") });
    };
    switch (commandName(command)) {
      case "each":
        return barMode("each");
      case "compare":
        return barMode("compare");
      case "new":
        clear();
        return newChat();
      case "attach":
        clear();
        return fileInput.current?.click();
      case "remember":
        clear();
        setRememberText(arg);
        return setRemembering(COMPOSER_MEMORY);
      case "context":
        clear();
        setReviewing(null);
        return setInspecting(true);
      case "lead": {
        // `/lead` with agents on the bar: the first chip leads them; with a team name (or `/team`): that team.
        if (!arg && command.name === "lead" && bar.extra.length > 0 && !teamStatus) return barMode("lead");
        clear();
        if (!teamsOn) return setComposerNote({ text: t("ateam.managed"), error: true });
        const teams = await core.call("agentTeams.list", {}).catch((e: Error) => (setComposerNote({ text: e.message, error: true }), undefined));
        if (!teams) return;
        if (!arg) return setTeamPick(teams);
        const r = resolveTeam(teams, arg);
        if ("team" in r) return void joinTeam(r.team);
        return setComposerNote({ text: "matches" in r ? t("tchat.cmdTeamAmbiguous", { name: arg, list: r.matches.map((x) => x.name).join(", ") }) : t("tchat.cmdTeamNone", { name: arg }), error: true });
      }
      case "plan":
        clear();
        if (!teamsOn) return setComposerNote({ text: t("ateam.managed"), error: true });
        return startPlan({ here: !!current, ...(arg.trim() ? { goal: arg.trim() } : {}) });
      case "stop":
        clear();
        if (thread.activeRun) await core.call("run.cancel", { runId: thread.activeRun.runId }).catch(() => {});
        else setComposerNote({ text: t("chat.nothingRunning") });
        return;
      case "help":
        clear();
        return setShowHelp(true);
      case "task":
        if (!arg) {
          setText("/task ");
          focusAt(6);
          return setComposerNote({ text: t("chat.taskWhat") });
        }
        if (current) clear();
        return makeTask(arg);
      case "recipe":
        clear();
        return setHubDialog({ kind: "recipe" });
      case "pipeline":
        // With agents on the bar they run left to right; with one chip, a saved pipeline as before.
        if (bar.extra.length > 0 && !teamStatus && !pendingTeam) return barMode("pipeline");
      // falls through
      case "group":
      case "handoff":
        clear();
        if (command.name === "pipeline") core.call("pipeline.list", {}).then(setPipelines, () => {});
        return setHubDialog({ kind: command.name as "pipeline" | "group" | "handoff", ...(arg ? { task: arg } : {}) });
      case "search": {
        if (!arg) {
          setText("/search ");
          focusAt(8);
          return setComposerNote({ text: t("chat.searchWhat") });
        }
        if (!projectId) return setComposerNote({ text: t("chat.projectFirst"), error: true });
        try {
          const hits = await core.call("knowledge.search", { projectId, query: arg, limit: 8 });
          clear();
          addAttachment(searchAttachment(arg, hits));
          if (!hits.length) setComposerNote({ text: t("chat.noPassages", { query: arg }) });
        } catch (err) {
          setComposerNote({ text: err instanceof Error ? err.message : String(err), error: true });
        }
        return;
      }
    }
  };


  // The approvals dock skips requests of the chat on screen; this view shows those inline.
  useEffect(() => {
    setOpenChat(visible ? current : undefined);
    return () => setOpenChat(undefined);
  }, [current, visible, setOpenChat]);

  // The agent bar (CX11): per chat, remembered with the picks; "" is the new chat not made yet.
  const maxAgents = barMax(policyState?.policy.agentTeamMaxParallel);
  const [bars, setBars] = useState<Record<string, AgentBarState>>({});
  const barKey = current ?? "";
  const bar = bars[barKey] ?? EMPTY_BAR;
  const setBar = useCallback((next: AgentBarState | ((b: AgentBarState) => AgentBarState)) => {
    setBars((all) => {
      const b = typeof next === "function" ? next(all[barKey] ?? EMPTY_BAR) : next;
      if (barKey) savePicks(barKey, { bar: { extra: b.extra.filter((a) => !a.once).map(({ once: _o, ...a }) => a), mode: b.mode, ...(b.editor ? { editor: b.editor } : {}) } });
      return { ...all, [barKey]: b };
    });
  }, [barKey]);
  useEffect(() => {
    if (!current || bars[current]) return;
    const saved = loadPicks(current)?.bar;
    // A new chat made by its first message keeps the bar it was written with.
    setBars((all) => ({ ...all, [current]: saved ? restoreBar(saved as Partial<AgentBarState>, maxAgents) : all[""] ?? EMPTY_BAR }));
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each chat opens with its own picks (agent, provider, model, effort, Visual or CLI), also after a restart.
  const restoring = useRef(false);
  useEffect(() => {
    if (!current) return;
    const p = loadPicks(current);
    if (!p) return;
    restoring.current = true;
    if (p.agentId) setAgentId(p.agentId);
    if (p.accountId && p.model) preferred.current = { accountId: p.accountId, model: p.model };
    if (p.accountId) setAccountId(p.accountId);
    if (p.model) setModel((m) => (models.some((x) => x.id === p.model) ? p.model! : m));
    if (p.reasoning !== undefined) setReasoning(p.reasoning as ReasoningLevel | "");
    if (p.lean !== undefined) setLeanPick((g) => ({ ...g, [current]: p.lean! }));
    queueMicrotask(() => (restoring.current = false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  useEffect(() => {
    if (!current || restoring.current) return;
    savePicks(current, { agentId, ...(accountId ? { accountId } : {}), ...(model ? { model } : {}), reasoning, ...(current in leanPick ? { lean: leanPick[current]! } : {}) });
  }, [current, agentId, accountId, model, reasoning, leanPick]);

  /** Opens or closes the chats panel: one setting, remembered, with a short slide (not on mount). */
  const togglePanel = useCallback(() => {
    const shell = document.querySelector(".app");
    shell?.classList.add("panel-anim");
    window.setTimeout(() => shell?.classList.remove("panel-anim"), 260);
    setShowStartSidebar((open) => (savePanelOpen(!open), !open));
  }, []);
  // Ctrl+B (Cmd+B) opens and closes the chats panel while Chat is on screen.
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        togglePanel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, togglePanel]);

  const refreshConvs = useCallback(
    () => (projectId ? core.call("conversation.list", { projectId }).then(setConvs).catch(() => {}) : Promise.resolve()),
    [core, projectId],
  );

  useEffect(() => {
    if (!projectId) return;
    core.call("knowledge.list", { projectId }).then((b) => {
      setHasKnowledge(b.length > 0);
      setGroundedDefault(b.some((x) => x.settings?.groundedDefault));
    }, () => setHasKnowledge(false));
  }, [core, projectId]);

  // Another project in the project bar: the chat on screen belonged to the last one.
  const shownProject = useRef(projectId);
  useEffect(() => {
    if (shownProject.current === projectId) return;
    shownProject.current = projectId;
    setThread(emptyThread);
  }, [projectId]);

  useEffect(() => {
    void refreshConvs();
  }, [refreshConvs]);

  const preferred = useRef<{ accountId: string; model: string }>();
  useEffect(() => {
    Promise.all([core.call("providers.list", {}), core.call("improve.profile", {}).catch(() => undefined), core.call("autoModel.get", {}).catch(() => undefined)]).then(([a, prof, autoSet]) => {
      setAccounts(a);
      const pool = autoSet?.assistant.models.length ?? 0;
      setAutoPoolSize(pool);
      if (autoSet) setCodeModeSetting(autoSet.codeMode);
      // Auto when the Assistant has an Auto pool; else the agent profile (Improve view) names the default; else a provider with a key; else the offline mock.
      const p = prof?.current?.profile;
      if (p && a.some((x) => x.id === p.accountId)) preferred.current = { accountId: p.accountId, model: p.model };
      setAccountId((cur) => cur || (pool ? AUTO_MODEL_ACCOUNT : "") || preferred.current?.accountId || (a.find((x) => x.credential === "env" || x.credential === "keychain") ?? a.find((x) => x.kind === "mock") ?? a[0])?.id || "");
    }).catch(() => {});
  }, [core]);

  // Models always come from the provider at run time.
  useEffect(() => {
    if (!accountId) return;
    setModels([]);
    setModel("");
    setModelError(undefined);
    if (accountId === AUTO_MODEL_ACCOUNT) return;
    core.call("provider.models", { accountId }).then((m) => {
      setModels(m);
      const want = preferred.current?.accountId === accountId ? preferred.current.model : undefined;
      setModel(m.find((x) => x.id === want)?.id ?? m[0]?.id ?? "");
    }).catch((e: Error) => setModelError(e.message));
  }, [core, accountId]);

  // LM05: load a local model when its chat opens, so the first message has no load wait. The Core skips it
  // when "Load the model when a chat opens" is off (Settings → Local model).
  useEffect(() => {
    if (!usesModel || !accountId || !model || accountId === AUTO_MODEL_ACCOUNT) return;
    const a = accounts.find((x) => x.id === accountId);
    if (!a || !(a.kind === "ollama" || a.id === "builtin") || !isLocalWhere(a.where)) return;
    void core.call("localModel.warm", { accountId, model, chatOpen: true }).catch(() => {});
  }, [core, usesModel, accountId, model, current]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new chat starts with the provider, model and effort last picked in this project (not over an
  // Auto pool). A "local only" project never gets a cloud account from that memory: the Core would
  // refuse it. Not knowing whether the project is local only counts as yes.
  const fromMemory = useRef<string>();
  useEffect(() => {
    if (current || !projectId || !accounts.length || autoPoolSize) return;
    let alive = true;
    const apply = (localOnly: boolean) => {
      if (!alive) return;
      const cloud = (id: string) => {
        const a = accounts.find((x) => x.id === id);
        return !!a && a.kind !== "mock" && !isLocalWhere(a.where);
      };
      const p = loadLastModel(projectId);
      if (p && accounts.some((a) => a.id === p.accountId) && !(localOnly && cloud(p.accountId))) {
        fromMemory.current = p.accountId;
        if (p.model) preferred.current = { accountId: p.accountId, model: p.model };
        setAccountId(p.accountId);
        // Same account as now: its models are not read again, so set the model here.
        setModel((m) => (models.some((x) => x.id === p.model) ? p.model! : m));
        setReasoning((p.reasoning ?? "") as ReasoningLevel | "");
        return;
      }
      // Another project's remembered cloud account is still picked: leave it behind.
      const was = fromMemory.current;
      const local = accounts.find((a) => isLocalWhere(a.where))?.id;
      if (localOnly && was && local && cloud(was)) setAccountId((id) => (id === was ? local : id));
    };
    core.call("fallback.get", {}).then((f) => apply((f.localOnly ?? []).includes(projectId)), () => apply(true));
    return () => {
      alive = false;
    };
  }, [core, current, projectId, project, accounts, autoPoolSize]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A pick made by hand in the "Agent · model" popover: kept as the project's last one. */
  const rememberModel = (account: string, id?: string, effort: string = reasoning) => {
    fromMemory.current = undefined;
    if (projectId && account && account !== AUTO_MODEL_ACCOUNT) saveLastModel(projectId, { accountId: account, ...(id ? { model: id } : {}), ...(effort ? { reasoning: effort } : {}) });
  };

  // Follow the selected conversation's events.
  useEffect(() => {
    setReviewing(null);
    setRemembering(undefined);
    setSource(undefined);
    setOpenArt(null);
    // Also for no chat (a new one is not made until its first message): nothing of the last one stays.
    setThread(emptyThread);
    setChildEvents({});
    setConvEvents([]);
    setKidEvents({});
    setReplay(null);
    olderBusy.current = false;
    keepScroll.current = undefined;
    following.current = true;
    setHasOlder(false);
    setOlderLoading(false);
    if (!current) return;
    const off = core.onEvent((e) => {
      if (e.conversationId !== current) return;
      setThread((s) => reduceThread(s, e));
      if (!EPHEMERAL_EVENT_TYPES.has(e.type)) setConvEvents((x) => (x.some((y) => y.id === e.id) ? x : [...x, e]));
      // run.started: the Core named the chat from the first message just before it; the list shows the name at once.
      if (e.type === "run.started" || e.type === "run.finished" || e.type === "run.failed") void refreshConvs();
      if (CONTEXT_EVENTS.has(e.type)) setCtxTick((t) => t + 1);
    });
    void core.subscribe(current).then(() => setHasOlder(core.hasOlder(current)), () => {});
    return () => {
      off();
      void core.unsubscribe(current).catch(() => {});
    };
  }, [core, current, refreshConvs]);

  // Older events (O02): the chat opens on its newest page; a scroll to the top or the button loads the page before.
  const loadOlder = useCallback(async () => {
    if (!current || olderBusy.current || !core.hasOlder(current)) return;
    olderBusy.current = true;
    setOlderLoading(true);
    const box = scroller.current;
    const at = current;
    try {
      const page = await loadOlderPage(core, at, convEventsRef.current, liveRef.current);
      if (at !== currentRef.current || !page) return;
      keepScroll.current = box ? rememberScroll(box) : undefined;
      convEventsRef.current = page.events;
      setConvEvents(page.events);
      setThread(page.thread);
    } catch {
      /* the button stays; the next scroll tries again */
    } finally {
      if (at === currentRef.current) {
        olderBusy.current = false;
        setOlderLoading(false);
        setHasOlder(core.hasOlder(at));
      }
    }
  }, [core, current]);

  // Older events came in above: keep what the user was reading where it is.
  useLayoutEffect(() => {
    const keep = keepScroll.current;
    const box = scroller.current;
    if (!keep || !box) return;
    keepScroll.current = undefined;
    skipBottom.current = true;
    restoreScroll(box, keep);
  }, [convEvents]);

  useEffect(() => {
    if (skipBottom.current) {
      skipBottom.current = false;
      return;
    }
    if (historyTarget?.conversationId === current && tab === "chat" && !replay) {
      const match = historyMessage.current;
      if (match && focusedHistoryTarget.current !== historyTarget) {
        focusedHistoryTarget.current = historyTarget;
        match.scrollIntoView({ block: "center" });
        match.focus({ preventScroll: true });
        // The user is reading that message: a stream must not pull them away from it.
        following.current = false;
      }
      return;
    }
    if (following.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [thread.messages, thread.tools, current, historyTarget, tab, replay]);

  /** After a batch of streamed text is drawn: stay at the bottom while the chat follows the stream. */
  const followStream = useCallback(() => {
    const box = scroller.current;
    if (box && following.current) box.scrollTop = box.scrollHeight;
  }, []);

  /** Answers that just finished streaming: plain text a moment longer, while the caret fades out. */
  const [ending, setEnding] = useState<ReadonlySet<string>>(() => new Set());
  const streamingIds = useRef<ReadonlySet<string>>(new Set());
  const endTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    const now = new Set(thread.messages.filter((m) => m.streaming).map((m) => m.id));
    const done = [...streamingIds.current].filter((id) => !now.has(id) && thread.messages.some((m) => m.id === id));
    streamingIds.current = now;
    if (!done.length) return;
    setEnding((s) => new Set([...s, ...done]));
    endTimers.current.push(setTimeout(() => setEnding((s) => new Set([...s].filter((id) => !done.includes(id)))), CARET_OUT_MS));
  }, [thread.messages]);
  useEffect(() => {
    const timers = endTimers.current;
    return () => timers.forEach((x) => clearTimeout(x));
  }, []);

  // Child chats of this chat's runs (Hub delegates, pipeline steps, parallel children and judges):
  // followed live, so the graph and the sequence show their agents working (5.7). Read only.
  const kidIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of allEvents) {
      const p = e.payload as { childConversationId?: string; judge?: { childConversationId?: string } };
      if (p?.childConversationId && p.childConversationId !== current) ids.add(p.childConversationId);
      if (p?.judge?.childConversationId && p.judge.childConversationId !== current) ids.add(p.judge.childConversationId);
    }
    return [...ids].sort();
  }, [allEvents, current]);
  const kidKey = kidIds.join("|");
  useEffect(() => {
    if (!kidIds.length) return;
    const mine = new Set(kidIds);
    const off = core.onEvent((e) => {
      if (!mine.has(e.conversationId) || EPHEMERAL_EVENT_TYPES.has(e.type)) return;
      setKidEvents((x) => {
        const list = x[e.conversationId] ?? [];
        return list.some((y) => y.id === e.id) ? x : { ...x, [e.conversationId]: [...list, e] };
      });
    });
    for (const id of kidIds) void core.subscribe(id).catch(() => {});
    return () => {
      off();
      for (const id of kidIds) void core.unsubscribe(id).catch(() => {});
    };
  }, [core, kidKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Model prices for the cost estimate; asked again when the model changes, since the user may have added one.
  useEffect(() => {
    if (!usesModel || !model) return;
    let live = true;
    core.call("prices.get", {}).then((p) => live && setPrices(p), () => live && setPrices(undefined));
    return () => {
      live = false;
    };
  }, [core, usesModel, accountId, model]);

  // The estimate of the next request: project instructions, memories, the chat, the draft's attachments (no provider call).
  const pendingRefs = useMemo(() => draft.attachments.filter((a) => !a.error).map((a) => a.ref), [draft.attachments]);
  const pendingKey = pendingRefs.map(refKey).join("|");
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    const t = setTimeout(() => {
      core.call("context.inspect", { projectId, ...(current ? { conversationId: current } : {}), ...(accountId && model ? { accountId, model } : {}), ...(pendingRefs.length ? { attachments: pendingRefs } : {}) })
        .then((s) => live && setSnap(s), () => live && setSnap(undefined));
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [core, projectId, current, accountId, model, ctxTick, pendingKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const remember = async (messageId: string, d: MemoryDraft) => {
    // From /remember there is no message to link to.
    const source = messageId !== COMPOSER_MEMORY && current ? { source: { conversationId: current, messageId } } : {};
    if (messageId !== COMPOSER_MEMORY && !current) return;
    await core.call("memory.create", { projectId: d.inProject ? projectId || null : null, kind: d.kind, body: d.body, ...source });
    setRemembering(undefined);
    if (messageId === COMPOSER_MEMORY) setComposerNote({ text: t("chat.savedMemory") });
  };

  const decide = (requestId: string | undefined, decision: PermissionDecision, reason?: string) => {
    if (requestId) void core.call("permission.respond", { requestId, decision, ...(reason ? { reason } : {}) }).catch(() => {});
  };

  // The message box takes the focus when Chat comes on screen, when the chat or project changes and
  // on "New chat", unless a field, dialog or menu has it. An approval card is never focused here.
  const [focusAsk, setFocusAsk] = useState(0);
  useEffect(() => {
    if (visible && !holdsFocus(document.activeElement)) composer.current?.focus();
  }, [visible, current, projectId, focusAsk]);

  /** "New chat": only the start screen. The chat is made by its first message (startChat), so none stays empty. */
  const newChat = () => {
    setHistoryTarget(undefined);
    // The last new chat's own switches do not carry over.
    setGroundedPick(({ "": _, ...rest }) => rest);
    setLeanPick(({ "": _, ...rest }) => rest);
    setCurrent(undefined);
    if (defaultAgent) setAgentId(defaultAgent);
    setFocusAsk((n) => n + 1);
    void warmAgent(defaultAgent ?? agentId, undefined);
  };

  /** "New chat ▾ → Team chat": a new chat of the picked team; the Core's refusal is shown under the composer. */
  /** "New chat ▾ → Plan with a team", and `/plan [goal]`: a planner chat (in the open chat when `here`); the goal goes into the composer. */
  const startPlan = async (o?: { here?: boolean; goal?: string }) => {
    setComposerNote(undefined);
    try {
      const r = await core.call("planner.start", { ...(projectId ? { projectId } : {}), ...(o?.here && current ? { conversationId: current } : {}) });
      const c = r.conversation;
      setConvs((x) => (x.some((y) => y.id === c.id) ? x.map((y) => (y.id === c.id ? c : y)) : [c, ...x]));
      setCurrent(c.id);
      await core.subscribe(c.id);
      if (o?.goal) setText(o.goal);
    } catch (err) {
      setComposerNote({ text: t("tchat.planStartFailed", { error: err instanceof Error ? err.message : String(err) }), error: true });
    }
  };
  const newTeamChat = (teamId: string) => createChat(core, { projectId, teamId, onCreated: (c) => (setConvs((x) => [c, ...x]), setCurrent(c.id)) }).then(() => {}, (err: unknown) => setComposerNote({ text: err instanceof Error ? err.message : String(err), error: true }));
  /** A team picked (`@`, `/team`, "Use this team"): the open chat joins it, or the new chat starts with it. */
  const joinTeam = async (team: { id: string; name: string }) => {
    setComposerNote(undefined);
    setTeamPick(undefined);
    if (!current) return setPendingTeam(team);
    try {
      const c = await core.call("teamChat.attach", { conversationId: current, teamId: team.id });
      setConvs((x) => x.map((y) => (y.id === c.id ? c : y)));
    } catch (err) {
      setComposerNote({ text: err instanceof Error ? err.message : String(err), error: true });
    }
  };
  /** The team bar changed the chat (lead, team): keep the chat list's copy. */
  const updateConv = (c: Conversation) => setConvs((x) => x.map((y) => (y.id === c.id ? c : y)));

  useEffect(() => {
    // Every agent: the ready ones are the chat's choices, the rest show in the picker with what they need.
    core.call("agents.list", {}).then((a) => (setAllAgents(a), setAgents(a.filter((x) => x.id === "native" || x.status === "ready")))).catch(() => {});
    core.call("mcpClients.list", {}).then(setMcpApps).catch(() => {});
    // "Auto" is offered once the user has accepted a routing table (P1).
    core.call("routing.get", {}).then((r) => setRouterOn(Object.keys(r.table.routes).length > 0 || !!r.table.fallback)).catch(() => setRouterOn(false));
  }, [core]);

  /** `behindQueue`: the composer's message joins the end of the waiting list, also when no run is active. */
  const send = async (from?: Draft, picks?: QueuedPicks, behindQueue = false): Promise<boolean | "folder"> => {
    // A team chat whose plan runs is for the plan (the Core refuses the same way).
    if (planLock) return (setComposerNote({ text: t("tchat.planLock"), error: true }), false);
    setHistoryTarget(undefined);
    // Sending brings the chat back to the bottom: it follows the answer again.
    following.current = true;
    // The picks of this message: the composer's, or those a queued message was written with.
    const P: QueuedPicks = picks ?? { agentId, accountId, model, reasoning, autoModel, lean, grounded };
    const pAgent = agents.find((a) => a.id === P.agentId);
    const pUsesModel = P.agentId === AUTO_AGENT_ID || !pAgent || pAgent.caps.choosesModel;
    const src = from ?? draft;
    const text = src.text;
    const images = src.images;
    const atts = [...src.attachments];
    if (atts.some((a) => !a.resolved && !a.error)) return (setComposerNote({ text: t("chat.stillReading") }), false);
    if (atts.some((a) => a.error)) return (setComposerNote({ text: t("chat.removeNotAttached"), error: true }), false);
    // A group chat runs here: what the user writes goes to it (group.say), before its next turn.
    if (groupRun && current) {
      const said = text.trim();
      if (!said) return false;
      if (images.length || atts.length) return (setComposerNote({ text: t("chat.groupTextOnly"), error: true }), false);
      setDraft(() => ({ text: "", images: [], attachments: [] }));
      setSendError(undefined);
      setComposerNote(undefined);
      try {
        await core.call("group.say", { conversationId: current, text: said });
      } catch (err) {
        setDraft((d) => ({ ...d, text: d.text || said }));
        setSendError(err instanceof Error ? err.message : String(err));
        return false;
      }
      return true;
    }
    // An agent that works in a folder asks for one first, before the message is sent or queued;
    // a queued message that needs it goes back to the composer and waits for the folder too.
    if (agentNeedsFolder(pAgent) && !project?.rootFolder) {
      setFolderAsk((asked) => (from && asked ? asked : { by: from ? "queue" : "composer", chat: current, projectId }));
      // A queued message waits in the list for the folder (the caller pauses it).
      return from ? "folder" : false;
    }
    // Several agents on the bar (CX11): one message to all of them (not in a team chat, not a queued one).
    const multi = !from && !teamStatus && !pendingTeam ? sendAgents(primaryOf(P, pUsesModel), bar) : undefined;
    if (multi && (thread.activeRun || behindQueue)) return (setComposerNote({ text: t("lanes.waitRun") }), false);
    if (multi && (images.length || atts.length)) return (setComposerNote({ text: t("lanes.noAttachments"), error: true }), false);
    // During a run the message waits in this chat's list, with the composer's picks, and goes
    // out when the runs before it have ended.
    if (!from && (thread.activeRun || behindQueue) && current) {
      if (!text.trim() && !images.length && !atts.length) return false;
      const next = enqueue(behindQueue ? resume(queueHere) : queueHere, { text, images, attachments: atts }, P);
      if (!next) return (setComposerNote({ text: t("queue.full", { count: QUEUE_CAP }), error: true }), false);
      setQueue(next);
      setDraft(() => ({ text: "", images: [], attachments: [] }));
      return true;
    }
    // `/skill-name what to do` (as in Claude Code): the skill goes with the message as its block.
    const slashed = slashSkill(text, skills, commands);
    if (slashed && slashed.skill.arguments.some((a) => a.required && !a.default)) {
      if (from) setDraft(() => from);
      setText(slashed.rest);
      setSkillForm({ skill: slashed.skill, args: skillArgs(slashed.skill) });
      return false;
    }
    if (slashed && !atts.some((a) => a.key === `skill:${slashed.skill.id}`)) atts.push({ key: `skill:${slashed.skill.id}`, ref: skillRef(slashed.skill, slashed.skill.command && slashed.rest ? { [COMMAND_ARGUMENTS]: slashed.rest } : {}) });
    const said = slashed ? slashed.rest || t("chat.useSkill", { name: slashed.skill.name }) : text.trim();
    const body = said || (images.length ? t("chat.whatShown") : atts.length ? t("chat.readAttached") : "");
    if (!body || (pUsesModel && !P.model && !P.autoModel) || (pAgent && pAgent.status !== "ready") || thread.activeRun) return false;
    // Cleared first: drafts are kept per chat, so the text must not stay behind as the new-chat draft.
    if (!from) setDraft(() => ({ text: "", images: [], attachments: [] }));
    const giveBack = () => setDraft((d) => ({ text: d.text || text, images: d.images.length ? d.images : images, attachments: d.attachments.length ? d.attachments : src.attachments }));
    let conv = current;
    if (!conv) {
      try {
        conv = (await startChat()).id;
      } catch (err) {
        giveBack();
        setSendError(err instanceof Error ? err.message : String(err));
        return false;
      }
    }
    setSendError(undefined);
    setComposerNote(undefined);
    if (multi) {
      try {
        await core.call("chat.send", { conversationId: conv, text: body, ...multi, ...(P.accountId && P.model && !P.autoModel ? { accountId: P.accountId, model: P.model } : {}) });
        setBar(afterSend);
        return true;
      } catch (err) {
        setDraft((d) => ({ text: d.text || body, images: d.images, attachments: d.attachments }));
        setSendError(err instanceof Error ? err.message : String(err));
        return false;
      }
    }
    try {
      await core.call("chat.send", {
        conversationId: conv,
        text: body,
        // In a team chat the lead answers: no agentId (the Core refuses another one); an @member goes as memberId.
        ...(P.agentId !== "native" && !teamStatus && !pendingTeam ? { agentId: P.agentId } : {}),
        ...(teamStatus ? (() => { const m = addressedMember(body, teamStatus.members.filter((x) => x.agentId !== teamStatus.leadAgentId)); return m ? { memberId: m } : {}; })() : {}),
        ...(P.autoModel ? { autoModel: true } : pUsesModel && P.accountId && P.model ? { accountId: P.accountId, model: P.model, ...(P.reasoning ? { reasoning: P.reasoning as ReasoningLevel } : {}) } : {}),
        ...(images.length ? { images } : {}),
        ...(atts.length ? { attachments: atts.map((a) => a.ref) } : {}),
        ...(P.grounded ? { grounded: true } : {}),
        ...(P.lean ? { lean: true } : {}),
      });
      if (!current) {
        setGroundedPick((g) => ({ ...g, [conv!]: !!P.grounded }));
        setLeanPick((g) => ({ ...g, [conv!]: !!P.lean }));
      }
      return true;
    } catch (err) {
      // Give the draft back so nothing the user wrote or marked is lost (a queued one stays in its list).
      if (!from) setDraft((d) => ({ text: d.text || body, images: d.images.length ? d.images : images, attachments: d.attachments.length ? d.attachments : atts }));
      setSendError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  /**
   * The waiting list of the chat on screen. A run that ends sends the next item with its own
   * picks; a failed run, or one the user stopped, pauses the list until Resume. "Send now" stops
   * the run and sends the first item.
   */
  const queueHere = (current && queues[current]) || EMPTY_QUEUE;

  // The chat's keys (W.2.4, core/chatShortcuts.ts). Skipped when an earlier handler took the key
  // (defaultPrevented: a queued message moving with Alt+Up), and while Chat is not on screen.
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = chatShortcut(e);
      if (!action || action === "panel") return;
      e.preventDefault();
      if (action === "newChat") newChat();
      else if (action === "help") setShowHelp((open) => !open);
      else if (action === "agents") agentModel.current?.open("agent");
      else if (action === "editLast") {
        // A waiting message is edited first; with none, an empty message box takes the last one sent.
        const at = e.target as HTMLElement | null;
        if (queueHere.items.length > 0) setEditLastTick((n) => n + 1);
        else if (isEmptyDraft(draft) && (at?.id === "prompt" || !holdsFocus(at))) void editLast();
      }
      else if (thread.activeRun) void core.call("run.cancel", { runId: thread.activeRun.runId }).catch(() => {});
      else setComposerNote({ text: t("chat.nothingRunning") });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const setQueue = useCallback((next: ChatQueue | ((q: ChatQueue) => ChatQueue)) => {
    if (!current) return;
    setQueues((all) => {
      const q = typeof next === "function" ? next(all[current] ?? EMPTY_QUEUE) : next;
      saveQueue(current, q);
      return { ...all, [current]: q };
    });
  }, [current]);
  // A chat's list comes back from this PC when the chat opens (a view switch keeps it in memory).
  useEffect(() => {
    if (!current || queues[current]) return;
    setQueues((all) => ({ ...all, [current]: loadQueue(current) }));
  }, [current, queues]);
  const sendNowRef = useRef(false);
  const inFlight = useRef<string>();
  const prevRun = useRef<string>();
  const sendItem = useRef(send);
  sendItem.current = send;
  useEffect(() => {
    const run = thread.activeRun?.runId;
    const ended = prevRun.current && !run ? prevRun.current : undefined;
    prevRun.current = run;
    if (run) {
      inFlight.current = undefined;
      return;
    }
    // A run just ended: a failure or the user's Stop pauses the list (Send now does not).
    if (ended) {
      const end = [...convEvents].reverse().find((e) => e.runId === ended && (e.type === "run.finished" || e.type === "run.failed" || e.type === "run.cancelled"));
      const how = sendNowRef.current ? "finished" : end?.type === "run.failed" ? "failed" : end?.type === "run.cancelled" ? "stopped" : "finished";
      sendNowRef.current = false;
      if (how !== "finished" && queueHere.items.length) return void setQueue((q) => afterRun(q, how));
    }
    const next = takeNext(queueHere);
    if (!next || inFlight.current || !current) return;
    inFlight.current = next.item.id;
    setQueue(next.rest);
    void sendItem.current(next.item.draft, next.item.picks).then((ok) => {
      if (ok === true) return;
      // Not sent: back at the top of the list, paused (a folder to set, or an error to read).
      inFlight.current = undefined;
      setQueue((q) => ({ ...q, items: [next.item, ...q.items], paused: ok === "folder" ? "folder" : "failed" }));
    });
  }, [thread.activeRun?.runId, queueHere, current, convEvents, setQueue]);
  const sendNow = () => {
    if (thread.activeRun) {
      sendNowRef.current = true;
      setQueue((q) => resume(q));
      void core.call("run.cancel", { runId: thread.activeRun.runId });
    } else setQueue((q) => resume(q));
  };
  const editQueued = (id: string, text: string) => setQueue((q) => editItem(q, id, text));
  const removeQueued = (id: string) => setQueue((q) => removeItem(q, id));

  /**
   * An external agent takes seconds to start (its program, then an ACP session). Picking it,
   * opening a chat while it is picked, making a new chat, or starting to type on the new-chat
   * screen starts that in the background so the first message does not wait. Only on these user
   * actions, never when the app starts; the Core closes an unused warm session after a few
   * minutes. It never opens or switches a chat: with no chat open the Core starts a spare session
   * in the project's folder, which the first message's chat takes. Creating a chat here replaced
   * the chat on screen when it was opened while the create was still on its way.
   */
  async function warmAgent(id: string, conversationId: string | undefined) {
    const target = warmTarget(agents.find((x) => x.id === id), conversationId, project);
    if (!target) return;
    try {
      const key = `${"conversationId" in target ? target.conversationId : `new:${target.projectId}`}|${id}`;
      if (Date.now() - (warmedAt.current.get(key) ?? 0) < 4 * 60_000) return;
      warmedAt.current.set(key, Date.now());
      await core.call("agents.warm", { ...target, agentId: id });
    } catch {
      // Warming is only a head start: the first message starts the agent anyway.
    }
  }

  // The folder is set (in the card or the project dialog): the message that asked goes out. A queued one
  // goes first, the composer's after it; a draft that did not ask stays in the composer.
  useEffect(() => {
    if (!folderAsk || !project?.rootFolder) return;
    // Another chat or project was opened: its draft did not ask (the effect below drops the card).
    if (folderAsk.chat !== current || folderAsk.projectId !== projectId) return;
    setFolderAsk(undefined);
    const queueWaits = queueHere.paused === "folder" && queueHere.items.length > 0;
    if (queueWaits) setQueue(resume);
    if (folderAsk.by === "composer") void send(undefined, undefined, queueWaits);
  }, [folderAsk, project?.rootFolder]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setFolderAsk(undefined), [agentId, projectId, current]);

  /** Makes sure there is a chat to run in (Hub 2 dialogs), and returns its id. */
  const chatForRun = async () => current ?? (await startChat()).id;
  const chatModel = () => (accountId && model && !autoModel ? { accountId, model } : {});
  /** The first chip of the agent bar: the chat's agent, with its model when it chooses one. */
  function primaryOf(P: { agentId: string; accountId?: string; model?: string }, usesModel: boolean): BarAgent {
    return { agentId: P.agentId === AUTO_AGENT_ID ? "native" : P.agentId, ...(usesModel && P.accountId && P.model ? { accountId: P.accountId, model: P.model } : {}) };
  }
  const barPrimary = primaryOf({ agentId, ...(accountId ? { accountId } : {}), ...(model ? { model } : {}) }, usesModel && !autoModel);
  const barLocal = useMemo(() => {
    const local = new Set(accounts.filter((a) => isLocalWhere(a.where)).map((a) => a.id));
    return localModels([barPrimary, ...bar.extra], (id) => local.has(id));
  }, [accounts, bar, barPrimary.accountId, barPrimary.model]); // eslint-disable-line react-hooks/exhaustive-deps
  /** `@agent` outside a team chat (CX07, QCX3): the agent answers this message too, then leaves the bar. */
  const addOnce = (id: string, name: string) => {
    const why = addRefusal(bar, barPrimary.agentId, id, maxAgents);
    if (why) return setComposerNote({ text: why === "full" ? t("lanes.barFull", { count: maxAgents }) : t("lanes.already", { name }), ...(why === "full" ? { error: true } : {}) });
    const a = agents.find((x) => x.id === id);
    setBar((b) => addAgent(b, barPrimary.agentId, { agentId: id, once: true, ...(a?.caps.choosesModel && accountId && model && !autoModel ? { accountId, model } : {}) }, maxAgents));
    setComposerNote({ text: t("lanes.addedOnce", { name }) });
  };
  const runPipeline = async (pipelineId: string, task: string) => {
    await core.call("pipeline.run", { conversationId: await chatForRun(), pipelineId, task, ...chatModel() });
    setHubDialog(undefined);
  };
  const runGroup = async (q: { agentIds: string[]; moderator: string; task: string; maxTurns: number }) => {
    await core.call("group.run", { conversationId: await chatForRun(), ...q, ...chatModel() });
    setHubDialog(undefined);
  };
  /** A recipe runs its saved script in this chat (or a new one) without a model. */
  const runRecipe = async (r: RecipeInfo, inputs: Record<string, RecipeInputValue>) => {
    await core.call("recipe.run", { conversationId: await chatForRun(), id: r.id, inputs });
    setHubDialog(undefined);
  };
  /** "Run again" under a recipe run: the form with that run's inputs. The user presses Run. */
  const runAgain = useStable({
    open: (runId: string, recipeId: string) => {
      const inputs = runInputs(thread.runEvents[runId] ?? []);
      setHubDialog({ kind: "recipe", seed: { runId, recipeId, ...(inputs ? { inputs } : {}) } });
    },
  }).open;
  const handOff = async (to: string, note: string) => {
    if (!current) throw new Error(t("chat.startFirst"));
    const target = agents.find((a) => a.id === to);
    await core.call("chat.handoff", { conversationId: current, agentId: to, ...(note ? { note } : {}), ...(target?.caps.choosesModel ? chatModel() : {}) });
    setAgentId(to);
    setHubDialog(undefined);
  };

  /** After a guard stop: "Continue." to the same agent and model, in the same chat. */
  const continueRun = async () => {
    const req = continueRequest(thread);
    if (!req || !current) return;
    setSendError(undefined);
    try {
      await core.call("chat.send", { conversationId: current, ...req });
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    }
  };

  /** After a guard stop: open the "Agent · model" popover at the model (or at the agents for an external agent). */
  const chooseModel = () => {
    openAgentModel(agentModel, thread.lastRun?.model && usesModel ? "model" : "agent");
  };


  const selectedModel = models.find((m) => m.id === model);
  const changes = openChangeSets(thread);
  const reviewed = changeSetById(thread, reviewing ?? undefined);
  /** The artifact (and version) open in the side panel (roadmap/e-artifacts.md E.6.1). */
  const [openArt, setOpenArt] = useState<OpenArtifact | null>(null);
  const shownArt = openArt ? thread.artifacts?.[openArt.id] : undefined;
  /** One side panel at a time, in this order: change set review, artifact, source, context. */
  const artInSlot = !!shownArt && !reviewed;
  const openArtifact = (o: OpenArtifact) => {
    saveArtifactAutoOpen(true);
    setReviewing(null);
    setInspecting(false);
    setSource(undefined);
    setOpenArt(o);
  };
  const closeArtifact = () => {
    saveArtifactAutoOpen(false);
    setOpenArt(null);
  };
  /** Code blocks made into an artifact a moment ago, before its event is in the thread ("<chat>\n<type>\n<text>" → id). */
  const blockArts = useRef(new Map<string, string>());
  /**
   * "Open as artifact" on a code block of an answer (roadmap/e-artifacts.md A16): the user makes
   * the artifact (artifact.create, the PC only) and it opens in the side slot once its event arrives.
   * A block that already became an artifact opens that one, also after a reload: it is found by the
   * hash of its text among the chat's artifacts (U01).
   */
  const openAsArtifact = async (type: FenceArtifactType, code: string): Promise<unknown> => {
    if (!current) throw new Error(t("artifact.openAsNoChat"));
    const key = `${current}\n${type}\n${code}`;
    const made = blockArts.current.get(key);
    if (made && !thread.artifacts?.[made]?.deleted) return openArtifact({ id: made });
    const known = findArtifactForBlock(thread.artifacts, type, await textSha256(code));
    if (known) return openArtifact({ id: known.id });
    const title = fenceArtifactTitle(type, code) ?? t("artifact.fromChat", { type: t(ARTIFACT_TYPE_KEY[type]) });
    const r = await core.call("artifact.create", { conversationId: current, title, type, text: code });
    blockArts.current.set(key, r.artifact.id);
    openArtifact({ id: r.artifact.id });
  };
  // A source or the Context Inspector the user opens takes the slot from the artifact.
  useEffect(() => {
    if (source || inspecting) setOpenArt(null);
  }, [source, inspecting]);
  // An artifact the running run made opens by itself, unless the user closed the panel before (chatPrefs).
  const seenArts = useRef(new Set<string>());
  useEffect(() => {
    if (replay) return;
    const fresh = autoOpenCandidates(Object.values(liveThread.artifacts ?? {}), liveThread.activeRun?.runId, seenArts.current);
    for (const a of fresh) seenArts.current.add(a.id);
    const last = fresh.at(-1);
    if (last && loadArtifactAutoOpen()) setOpenArt({ id: last.id });
  }, [liveThread.artifacts, liveThread.activeRun?.runId, replay]);
  /** Run summary cards, by the message they follow. */
  const cards = useMemo(() => new Map(runCards(thread, Object.values(childEvents).flat()).map((c) => [c.afterMessageId, c.summary])), [thread, childEvents]);
  /** A run's tool calls as one progress block (RunSteps) instead of a row each (runStepBlocks). */
  const runSteps = useMemo(() => runStepBlocks(thread, toolRows), [thread, toolRows]);
  const wallOfRun = useMemo(() => new Map([...cards.values()].map((s) => [s.runId, s.wallMs])), [cards]);
  /** Tokens of each finished run (in + out), for the CLI answer's label. */
  const runTokens = useMemo(() => new Map([...cards.values()].map((s) => [s.runId, (s.turns?.tokensIn ?? 0) + (s.turns?.tokensOut ?? 0)])), [cards]);
  /** Local → cloud consent cards and fallback notes (4.5), from the chat's events. */
  const fb = useMemo(() => fallbackState(shownEvents.filter((e) => e.conversationId === current)), [shownEvents, current]);
  const runsToReplay = useMemo(() => (current ? finishedRuns(allEvents, current) : []), [allEvents, current]);
  const live = !replay;
  /** The first assistant message of each run, where its fallback notes go. */
  const noteAt = useMemo(() => {
    const at = new Map<string, string>();
    for (const m of thread.messages) if (m.role === "assistant" && m.runId && !at.has(m.runId)) at.set(m.runId, m.id);
    return at;
  }, [thread.messages]);
  // Before a run: what the next answer may cost, when the user gave this model a price (Settings → Model prices).
  const costEstimate = usesModel && !autoModel && !groupRun && prices
    ? nextRunCost(priceFor(prices, accountId, model), snap?.tokens, text.length, cards.values())
    : undefined;
  const meter = contextMeter(snap, selectedModel?.contextWindow, { empty: thread.messages.length === 0 && !draft.text.trim() && !draft.images.length && !draft.attachments.length });
  /** The toggle: the user's choice for this chat, else the last question's, else the project default. */
  const lastUser = [...thread.messages].reverse().find((m) => m.role === "user");
  const grounded = groundedPick[current ?? ""] ?? (lastUser ? !!lastUser.grounded : groundedDefault);
  /** Which runs were grounded, and their numbered passages, for the answer chips. */
  /** CLI mode: the user's choice for this chat, else the last question's. */
  const lean = leanPick[current ?? ""] ?? !!lastUser?.lean;
  /** What the answer-view control does now, in one line (the same rules as the Core: native.ts). */
  const scriptsOff = policyState?.policy.codeMode === "off" ? "chat.viewCliPolicy" : codeModeSetting === false ? "chat.viewCliNoScripts" : grounded ? "chat.viewCliGrounded" : undefined;
  const viewTitle = !lean ? t("chat.viewVisualTitle") : !usesModel ? t("chat.cliExternal", { name: agent?.name ?? t("chat.thisAgent") }) : t(scriptsOff ?? "chat.viewCliTitle");
  /* Retry a failed run, and edit the last message (FS07): not in team or plan chats, nor while a run or group chat runs. */
  const canResend = live && !!current && !thread.activeRun && !thread.parent && !thread.planner && !convTeam && !teamStatus && !pendingTeam && !groupRun && !planLock;
  const resendNeedsSkills = !!thread.lastError && !!lastUserMessage(thread)?.attachments?.some((a) => a.origin === "skill");
  useEffect(() => {
    if (resendNeedsSkills) loadSkills();
  }, [resendNeedsSkills, loadSkills]);
  const retry = useMemo(() => (canResend ? retryRequest(thread, skills) : undefined), [canResend, thread, skills]);
  const cannotSend = (usesModel && !model && !autoModel) || (!!agent && agent.status !== "ready");
  const retryRow = useMemo(() => (retry ? { missing: retry.missing, caution: retry.caution, disabled: cannotSend } : undefined), [retry, cannotSend]);
  const retrying = useRef(false);
  /** Retry: the same send path as a typed message. The composer's draft stays as it is. */
  const retryRun = async () => {
    if (!retry || cannotSend || retrying.current) return;
    // Asking for the folder here would send the composer's draft once it is set.
    if (agentNeedsFolder(agent) && !project?.rootFolder) return setComposerNote({ text: t("chat.retryFolder"), error: true });
    retrying.current = true;
    try {
      await send(retry.draft);
    } finally {
      retrying.current = false;
    }
  };
  /** The message the user was asked about: it would replace a draft. */
  const [replaceAsk, setReplaceAsk] = useState<string>();
  /** Puts the last message back into the composer; nothing is sent. A draft is replaced only when the user says so. */
  const editLast = async (replace = false) => {
    const m = lastUserMessage(thread);
    if (!canResend || !m) return;
    if (!replace && !isEmptyDraft(draft)) return setReplaceAsk(m.id);
    setReplaceAsk(undefined);
    const known = m.attachments?.some((a) => a.origin === "skill") ? await core.call("skills.list", { ...(projectId ? { projectId } : {}) }).catch(() => []) : [];
    if (currentRef.current !== current) return;
    const r = resendDraft(m, known);
    setDraft((d) => (replace || isEmptyDraft(d) ? r.draft : d));
    setComposerNote(r.missing.length ? { text: t("chat.notReattached", { names: r.missing.join(", ") }), error: true } : undefined);
    focusAt(r.draft.text.length);
  };
  /* The composer foot (W.2.1, CX03): "+" menu, one "Agent · model" chip, a chip per option that is on, the mode chip, Send. */
  const setLean = (on: boolean) => setLeanPick((g) => ({ ...g, [current ?? ""]: on }));
  const plusItems: PlusItem[] = [
    { key: "attach", kind: "item", icon: "file-add", label: t("chat.startAttach"), title: t("composer.cmdAttach"), act: () => fileInput.current?.click() },
    ...(hasKnowledge || grounded ? [{
      key: "ground", kind: "check" as const, icon: "book", label: t("chat.onlySources"), checked: grounded,
      title: usesModel ? t("chat.groundTitle") : t("chat.groundExternal", { name: agent?.name ?? t("chat.thisAgent") }),
      act: () => setGroundedPick((g) => ({ ...g, [current ?? ""]: !grounded })),
    }] : []),
    { key: "visual", kind: "radio", icon: "layout", group: t("chat.viewMode"), label: t("chat.viewVisual"), hint: t("composer.viewVisualHint"), title: t("chat.viewVisualTitle"), checked: !lean, act: () => setLean(false) },
    { key: "cli", kind: "radio", icon: "terminal", label: t("chat.viewCli"), hint: t("composer.viewCliHint"), title: !usesModel ? t("chat.cliExternal", { name: agent?.name ?? t("chat.thisAgent") }) : t(scriptsOff ?? "chat.viewCliTitle"), checked: lean, act: () => setLean(true) },
    // The agent bar's first "+" (CX11): with one chip the bar is not shown, so the second agent is added here.
    ...(!teamStatus && !pendingTeam && !groupRun && bar.extra.length === 0 ? addable(agents, barPrimary.agentId, bar).map((a, i) => ({
      key: `agent:${a.id}`, kind: "item" as const, icon: a.caps.choosesModel ? "sparkle" : "hubot", ...(i === 0 ? { group: t("lanes.addTitle") } : {}), label: a.name,
      act: () => setBar((b) => addAgent(b, barPrimary.agentId, { agentId: a.id, ...(a.caps.choosesModel && accountId && model && !autoModel ? { accountId, model } : {}) }, maxAgents)),
    })) : []),
    ...(current && thread.messages.length > 0 ? [{
      key: "handoff", kind: "item" as const, icon: "arrow-swap", group: t("composer.plusMore"), label: t("chat.handOffTo"), title: t("chat.handoffBtnTitle"), disabled: !!thread.activeRun,
      act: () => setHubDialog((d) => (d?.kind === "handoff" ? undefined : { kind: "handoff" })),
    }] : []),
    ...(!groupRun && text.trim() ? [{
      key: "link", kind: "item" as const, icon: "link", ...(current && thread.messages.length > 0 ? {} : { group: t("composer.plusMore") }), label: t("promptLink.copy"), title: t("promptLink.copyTitle"),
      act: () => void copyAsLink(),
    }] : []),
    // Only in the installed web shell: there the browser opens web+t3lab links (OC15).
    ...(!groupRun && text.trim() && isWebShell() && isStandalone() ? [{
      key: "weblink", kind: "item" as const, icon: "link", label: t("promptLink.copyWeb"), title: t("promptLink.copyWebTitle"),
      act: () => void copyAsLink(true),
    }] : []),
  ];
  /** The agent list in the popover: more than one agent, "Auto" routing, or apps that use T3Lab. */
  const showAgents = allAgents.length > 1 || routerOn || mcpApps.length > 0;
  const pickAgent = (v: string) => {
    const p = parsePick(v);
    if ("agent" in p) {
      setPickAsk(undefined);
      setAgentId(p.agent);
      void warmAgent(p.agent, current);
    } else if ("ask" in p) {
      const missing = p.ask.kind === "install" ? allAgents.find((x) => x.id === p.ask.id) : undefined;
      if (missing && canInstall(missing)) {
        setPickAsk(undefined);
        setInstallFor(missing);
      } else setPickAsk(p.ask);
    } else {
      location.hash = "apps";
      app.setView("connections");
    }
  };
  const agentName = auto ? t("route.auto") : agent?.name ?? allAgents.find((a) => a.id === agentId)?.name ?? t("common.assistant");
  const accountName = autoModel ? t("auto.pickerAutoEmpty") : accounts.find((a) => a.id === accountId)?.label;
  const modelName = !usesModel ? undefined : autoModel ? t("auto.pickerAutoEmpty") : selectedModel?.displayName ?? (model || (modelError ? t("chat.notReachable") : t("chat.loadingModels")));
  const amLabel = modelName ? `${agentName} · ${modelName}` : agentName;
  const amTitle = [agentName, ...(usesModel ? [accountName, autoModel ? undefined : modelName].filter(Boolean) : [])].join(" · ") + (auto ? ` — ${t("route.autoNote")}` : agent?.description ? ` — ${agent.description}` : "");
  /** Notes that were in the foot: they now sit in the popover. */
  const amNotes = [
    ...(!usesModel && agent ? [{ text: t("chat.ownSignIn", { name: agent.name }) }] : []),
    ...(agent?.limited ? [{ text: t("chat.limitedTag"), tag: true, title: agent.limited }] : []),
    ...(grounded && !usesModel ? [{ text: t("chat.textOnly") }] : []),
  ];
  const costText = costEstimate
    ? `${t("chat.costEstimate", { cost: formatCost(costEstimate.cost, prices!.currency, LOCALE[getLang()]) })}. ${t("chat.costEstimateTitle", { in: fmtTokens(costEstimate.tokensIn), out: fmtTokens(costEstimate.tokensOut) })}${costEstimate.outputGuessed ? ` ${t("chat.costEstimateGuess")}` : ""}`
    : undefined;
  /** Runs asked in CLI mode: their answers are shown as plain text, without views. */
  const leanRuns = useMemo(() => new Set(thread.messages.flatMap((m) => (m.role === "user" && m.lean && m.runId ? [m.runId] : []))), [thread.messages]);
  const groundedRuns = useMemo(() => new Set(thread.messages.flatMap((m) => (m.role === "user" && m.grounded && m.runId ? [m.runId] : []))), [thread.messages]);
  const citeMaps = useMemo(() => new Map(Object.entries(thread.runEvents).map(([id, evs]) => [id, citationsOfRun(evs)])), [thread.runEvents]);
  const hasReview = !!(reviewed || (!artInSlot && (inspecting || source)));
  const start = live && tab === "chat" && !hasReview && !thread.parent &&
    !thread.activeRun && !thread.lastError && thread.messages.length === 0;
  /** The project as the thread needs it; a new object only when the name or folder changes. */
  const listProject = useMemo(() => (project ? { name: project.name, rootFolder: project.rootFolder ?? null } : undefined), [project?.name, project?.rootFolder]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The thread's callbacks (CX02): stable, so typing never draws the message list again. */
  const listActions: MessageListActions = useStable({
    openChat: (id: string) => setCurrent(id),
    childEvents: addChildEvents,
    openRef: (r: DrawingRef) => app.openDrawing(r),
    openSource: (c: KnowledgeCitation) => (setReviewing(null), setInspecting(false), setSource(c)),
    review: (id: string) => (setInspecting(false), setReviewing(id)),
    undo: (u: { changeSetId: string; itemId: string }) => core.call("changeset.undo", { changeSetId: u.changeSetId, itemId: u.itemId }),
    noted: (text: string) => setComposerNote({ text }),
    vote: (runId: string, v: "up" | "down" | null) => core.call("autoModel.feedback", { runId, vote: v }).then(() => {}),
    remember: (messageId: string, d: MemoryDraft) => remember(messageId, d),
    setRemembering: (id: string | undefined) => setRemembering(id),
    draftSkill: (body: string) => {
      app.setSkillDraft({ projectId, body, truncated: body.length >= MAX_SKILL_CHARS });
      app.setView("skills");
    },
    makeTask: (from: string) => void makeTask(from),
    saveRun: (request: string, steps: RunStep[]) => {
      const d = skillDraftFromRun(request, steps);
      app.setSkillDraft({ projectId, body: d.body, truncated: false, name: d.name, description: d.description, fromRun: true });
      app.setView("skills");
    },
    openAsArtifact: (type: FenceArtifactType, code: string) => openAsArtifact(type, code),
    openArtifact: (o: OpenArtifact) => openArtifact(o),
    continueRun: () => void continueRun(),
    chooseModel: () => chooseModel(),
    retryRun: () => void retryRun(),
    editLast: () => void editLast(),
    answerQuestion: (questionId: string, answer: string) => void core.call("question.respond", { questionId, answer }).catch(() => {}),
    consent: (consentId: string, decision: ConsentDecision) => void core.call("consent.respond", { consentId, decision }).catch(() => {}),
    proposal: (id: string, change: { status: "active"; body?: string; kind?: string; inProject?: boolean; acceptFlagged?: boolean } | "reject") =>
      change === "reject" ? core.call("memory.delete", { id }).then(() => {})
      : core.call("memory.update", { id, status: "active", ...(change.body !== undefined ? { body: change.body } : {}), ...(change.kind ? { kind: change.kind as Memory["kind"] } : {}), ...(change.inProject !== undefined ? { projectId: change.inProject ? projectId || null : null } : {}), ...(change.acceptFlagged ? { acceptFlagged: change.acceptFlagged } : {}) }).then(() => {}),
    loadOlder: () => void loadOlder(),
    onScroll: (box: HTMLDivElement) => {
      following.current = followAfterScroll(box, lastTop.current, following.current);
      lastTop.current = box.scrollTop;
      if (hasOlder && nearTop(box)) void loadOlder();
    },
    followStream: () => followStream(),
    stopRun: (runId: string) => void core.call("run.cancel", { runId }).catch(() => {}),
    pick: async (orchestrationId: string, index: number | null) => {
      if (current) await core.call("multi.pick", { conversationId: current, orchestrationId, index });
    },
    judge: async (orchestrationId: string, judgeId: string) => {
      if (!current) return;
      const judge = agents.find((a) => a.id === judgeId);
      await core.call("multi.judge", { conversationId: current, orchestrationId, judgeId, ...(judge?.caps.choosesModel ? chatModel() : {}) });
    },
  });
  /** Agents that can judge a compare: ready and can be given work (QCX6: only when the user asks). */
  const judges = useMemo(() => agents.filter((a) => a.status === "ready" && a.delegatable !== false && !a.googleLogin), [agents]);
  /** Every approval of the chat and its child runs, oldest first (CX14). */
  const asking = useMemo(() => pendingPermissions(thread), [thread.tools]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The running several-agent message, for the status line's agent counts (CX12). */
  const laneCount = useMemo(() => {
    const o = Object.values(thread.orchestrations).filter((x) => x.kind === "multi" && x.status === "running").at(-1);
    if (!o) return undefined;
    return { total: o.parts.length, working: o.parts.filter((x) => x.status === "running" || x.status === "waiting").length, waiting: asking.length };
  }, [thread.orchestrations, asking.length]);
  // One greeting per new chat: picked again only when another chat opens, never on a re-render.
  const greeting = useMemo(() => pickGreeting(new Date().getHours()), [current, projectId]);
  // Suggestions of an empty chat (CX08): read only while it shows; the design apps are asked again
  // every 10 s, so the chips change when Revit connects.
  const startServers = useCoreData("tools.servers", start ? {} : undefined);
  useActiveInterval(() => void startServers.refresh(), 10_000, start);
  const startClashes = useCoreData(CLASH_SETS_METHOD, start && projectId ? { projectId } : undefined).data;
  const startSkills = useCoreData("skills.list", start && projectId ? { projectId } : undefined).data;
  const discipline = resolvedDefaults?.discipline.value ?? undefined;
  const suggestions = useMemo(() => chatSuggestions({
    hosts: (startServers.data ?? []).flatMap((s) => (s.kind === "builtin" ? (s.hosts ?? []).map((h) => h.app) : [])),
    hasAccount: accounts.some((a) => a.kind !== "mock") || agents.some((a) => a.id !== "native" && a.status === "ready"),
    hasKnowledge,
    hasClashes: (startClashes?.length ?? 0) > 0,
    discipline,
    skills: startSkills ?? [],
  }, t), [startServers.data, accounts, agents, hasKnowledge, startClashes, discipline, startSkills]);
  const pickSuggestion = (s: Suggestion) => {
    if (s.kind === "connections") {
      if (s.section === "accounts") requestProviderFocus(KEY_PROVIDER_KINDS[0]);
      location.hash = s.section === "accounts" ? "providers" : "addins";
      app.setView("connections");
      return;
    }
    const add = s.kind === "skill" ? `/${s.slug} ` : s.prompt;
    const next = s.kind === "skill" ? add : [text.trimEnd(), add].filter(Boolean).join("\n\n");
    setText(next);
    focusAt(next.length);
  };

  return (
    <>
      <PanelToggle open={showStartSidebar} onToggle={togglePanel} />
      <aside id="chat-sidebar" className={`side side--list t3-tile ${showStartSidebar ? "side--open" : "side--closed"}`} aria-label={t("chat.chats")} aria-hidden={!showStartSidebar} {...(showStartSidebar ? {} : { inert: "" })}>
        {/* Chat, Live graph and Sequence sit in the panel's head row: closing it leaves only the chat. */}
        <div className="side-head">
          <ChatTabs tab={tab} onTab={setTab} replaying={false} icons />
          <NewChatMenu label={t("chat.newChat")} managed={!teamsOn} onNew={newChat} onNewTeam={(id) => void newTeamChat(id)} onNewPlan={() => void startPlan()} />
        </div>
        <ChatHistory key={projectId} projectId={projectId} conversations={convs.filter((c) => c.projectId === projectId)} current={current} onOpen={openHistory} />
      </aside>

      <main className={`chat t3-tile${hasReview ? " chat--review" : ""}${artInSlot ? " chat--artifact" : ""}${start ? " chat--start" : ""}${showStartSidebar ? "" : " chat--wide"}${dragging ? " chat--drop" : ""}`} aria-label={t("app.railChat")} {...dropHandlers}>
        {dragging && <div className="drop-overlay" aria-hidden="true"><i className="codicon codicon-cloud-upload" /><span>{t("clip.dropHere")}</span><span className="t3-faint">{t("clip.dropLimits", { images: MAX_IMAGES })}</span></div>}
        <ChatHeader replay={replay} runs={runsToReplay} canExport={!!current && liveThread.messages.length > 0} canShrink={!!current && canShrinkChat(current)}
          onReplay={(runId) => { if (current) setReplay(startReplay(allEvents, current, runId)); }}
          onExport={() => exportMarkdown(liveThread, convs.find((c) => c.id === current)?.title ?? t("chat.chatWord"), project?.name)}
          onShrink={() => current && void shrinkChat(current).catch((e: unknown) => logToShell("error", `could not open the mini chat window: ${describeError(e)}`))}>
        {current && !replay && (teamStatus || convTeam?.role === "lead") && <TeamChatBar conversationId={current} onOpenChat={setCurrent} onConversation={updateConv} />}
        {current && !replay && convTeam?.role === "planner" && (
          <div className="plan-dock">
            {(!liveThread.planner || liveThread.planner.state === "proposed") && <PlanBanner />}
            <PlannerPanel conversationId={current} view={liveThread.planner} onOpenChat={setCurrent} onRevise={() => composer.current?.focus()} onPlanAgain={() => void startPlan({ here: true })} />
          </div>
        )}
        {replay && <ReplayBar s={replay} dispatch={replayDo} onExit={() => setReplay(null)} label={runsToReplay.find((r) => r.runId === replay.runId)?.label ?? t("chat.run")} />}
        </ChatHeader>
        {tab !== "chat" && !current && (
          <div className="msgs msgs--views"><p className="t3-muted empty-note">{t("live.noRuns")}</p></div>
        )}
        {(tab !== "chat" || viewsOpened) && current && (
          <div className={`msgs msgs--views${tab === "chat" ? " pane-off" : ""}`} aria-hidden={tab === "chat"}>
            <Suspense fallback={<p className="t3-muted hint" role="status">{t("common.loading")}</p>}>
              <RunViews tab={tab === "chat" ? lastView : tab} events={shownEvents} conversationId={current} title={convs.find((c) => c.id === current)?.title ?? t("chat.chatWord")} live={live} />
            </Suspense>
          </div>
        )}
        <RunAgainContext.Provider value={live ? runAgain : undefined}>
        <MessageList thread={thread} current={current} replay={replay} hidden={tab !== "chat"} projectId={projectId} project={listProject} toolRows={toolRows}
          cards={cards} runSteps={runSteps} wallOfRun={wallOfRun} runTokens={runTokens} leanRuns={leanRuns} groundedRuns={groundedRuns} citeMaps={citeMaps} noteAt={noteAt} fb={fb}
          ending={ending} remembering={remembering} historyTarget={historyTarget} hasOlder={hasOlder} olderLoading={olderLoading} convTeam={convTeam} judges={judges}
          openArt={openArt} artInSlot={artInSlot} start={start} greeting={greeting} canMakeTask={chatTasksOn} editId={canResend ? lastUserMessage(thread)?.id : undefined} retry={retryRow} scroller={scroller} historyMessage={historyMessage} actions={listActions} />
        </RunAgainContext.Provider>

        <div className="composer" hidden={!live}>
          <ChatTaskChips tasks={chatTasks} onOpen={(id) => { if (id) focusTodayCard(id); app.setView("today"); }} />
          <ChangeBars sets={changes} reviewing={reviewing} onReview={(id) => (setInspecting(false), setReviewing(reviewing === id ? null : id))} />
          {showHelp && <ComposerHelp commands={commands} onClose={() => setShowHelp(false)} />}
          {hubDialog?.kind === "pipeline" && <PipelineRunDialog pipelines={pipelines} {...(hubDialog.task ? { initialTask: hubDialog.task } : {})} onRun={runPipeline} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "group" && <GroupDialog agents={agents} {...(hubDialog.task ? { initialTask: hubDialog.task } : {})} onRun={runGroup} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "recipe" && <RecipeRunDialog key={hubDialog.seed?.runId ?? ""} projectId={projectId} {...(hubDialog.seed ? { seed: hubDialog.seed } : {})} onRun={runRecipe} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "handoff" && <HandoffDialog agents={agents} {...(thread.lastRun && !thread.lastRun.coordinator ? { currentAgentId: thread.lastRun.agentId ?? "native" } : {})} onHandoff={handOff} onCancel={() => setHubDialog(undefined)} />}
          {remembering === COMPOSER_MEMORY && (
            <div className="t3-card remember remember--composer">
              <p className="t3-faint hint">{project ? t("chat.memoryHintProject") : t("chat.memoryHintAll")}</p>
              <MemoryForm initial={{ body: rememberText, kind: "fact", inProject: !!project }} {...(project ? { projectName: project.name } : {})} submitLabel={t("chat.saveMemory")}
                onCancel={() => setRemembering(undefined)} onSave={(d) => remember(COMPOSER_MEMORY, d)} />
            </div>
          )}
          {skillForm && (
            <SkillForm skill={skillForm.skill} args={skillForm.args} missing={missingArgs(skillForm.skill, skillForm.args)}
              onChange={(args) => setSkillForm({ ...skillForm, args })}
              onCancel={() => setSkillForm(undefined)}
              onInsert={() => { addAttachment(skillRef(skillForm.skill, skillForm.args)); setSkillForm(undefined); focusAt(composer.current?.caret() ?? text.length); }} />
          )}
          {live && asking.length > 0 && <ApprovalQueue asking={asking} inProject={!!project} onDecide={(id: string | undefined, d: PermissionDecision, reason?: string) => decide(id, d, reason)} />}
          <StatusLine s={statusLineState({ thread, team: teamStatus, ...(laneCount ? { agents: laneCount } : {}) })} />
          <div className={`box${dragging ? " box--drop" : ""}`}>
            <Composer ref={composer} text={text} setText={setText} onFirstLetters={() => { if (!current) void warmAgent(agentId, undefined); }}
              placeholder={groupRun ? t("chat.groupSayPh") : lean ? t("composer.cliPh") : t("chat.promptPh")} cli={lean}
              commands={commands} skills={skills} loadSkills={loadSkills} projectId={projectId} hasFolder={!!project?.rootFolder} inTeamChat={inTeamChat} teamStatus={teamStatus} teamsOn={teamsOn}
              showHelp={showHelp} setShowHelp={setShowHelp} runCommand={(c, a) => void runCommand(c, a)} send={() => void send()} addAttachment={addAttachment} joinTeam={(x) => void joinTeam(x)}
              {...(!teamStatus && !pendingTeam && !groupRun ? { addAgent: addOnce } : {})}
              openSkillForm={(skill, args) => setSkillForm({ skill, args })} note={(text, error) => setComposerNote({ text, ...(error ? { error } : {}) })} onPaste={onPaste}
              chips={<>
            <DraftChips items={draft.attachments} onRemove={removeAttachment} pasted={pastedKeys} onInline={inlinePasted} />
            {draft.images.length > 0 && (
              <div className="att-row att-row--draft">
                {draft.images.map((img, i) => (
                  <figure key={i} className="att">
                    <img src={imageSrc(img)} alt={img.label ?? t("chat.attachedImage")} />
                    <figcaption className="t3-data t3-faint">{img.label ?? t("chat.image")}</figcaption>
                    <button className="t3-icon-btn att-remove" title={t("common.remove")} onClick={() => setDraft((d) => ({ ...d, images: d.images.filter((_, j) => j !== i) }))}>
                      <i className="codicon codicon-close" aria-hidden="true" />
                    </button>
                  </figure>
                ))}
                {selectedModel && !selectedModel.caps.vision && <p className="t3-faint hint">{t("chat.noVision")}</p>}
              </div>
            )}
            {queueHere.items.length > 0 && (
              <QueueStack queue={queueHere} editLastTick={editLastTick} running={!!thread.activeRun} agents={agents} current={{ agentId, ...(accountId ? { accountId } : {}), ...(model ? { model } : {}) }}
                onEdit={editQueued} onRemove={removeQueued} onMove={(id, d) => setQueue((q) => moveItem(q, id, d))} onMoveTo={(id, i) => setQueue((q) => moveTo(q, id, i))}
                onSendNow={sendNow} onResume={() => setQueue((q) => resume(q))} />
            )}
            {folderAsk && agent && <FolderAskCard agentName={agent.name} onCancel={() => setFolderAsk(undefined)} />}
            {sendError && <p className="hint err composer-err" role="alert">{t("chat.notSent", { error: sendError })}</p>}
            {!current && app.linkBanner && (
              <PromptLinkBanner banner={app.linkBanner} agentName={allAgents.find((a) => a.id === (app.linkBanner?.kind === "opened" ? app.linkBanner.agent : undefined))?.name} onDismiss={app.dismissLinkBanner}
                teamHint={{ teams: teamsOn ? linkTeams : [], picked: pendingTeam?.id, onUse: (x) => setPendingTeam(x), onUndo: () => setPendingTeam(undefined) }} />
            )}
            {teamPick && teamPick !== "loading" && <TeamPickDialog teams={teamPick} title={t("tchat.cmdTeamPick")} onPick={(x) => void joinTeam(x)} onCancel={() => setTeamPick(undefined)} />}
            {planLock && <p className="hint plan-lock" role="note"><i className="codicon codicon-lock" aria-hidden="true" /> {t("tchat.planLock")}</p>}
            {canResend && replaceAsk && replaceAsk === lastUserMessage(thread)?.id && (
              <div className="hint composer-err replace-draft" role="alert">
                <span>{t("chat.editDraftKept")}</span>
                <button type="button" className="t3-btn t3-btn--sm" onClick={() => void editLast(true)}>{t("chat.replaceDraft")}</button>
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setReplaceAsk(undefined)}>{t("chat.keepDraft")}</button>
              </div>
            )}
            {composerNote && <p className={`hint composer-err${composerNote.error ? " err" : " t3-muted"}`} role={composerNote.error ? "alert" : "note"}>{composerNote.text}</p>}
            <input ref={fileInput} type="file" multiple hidden accept={UPLOAD_ACCEPT}
              onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void addFiles(f); }} />
              </>}
              foot={<>
            {installFor && (
              <AgentInstallDialog agents={[installFor]} onClose={() => setInstallFor(undefined)}
                onInstalled={(x) => {
                  setAllAgents((list) => list.map((y) => (y.id === x.id ? x : y)));
                  // Installed: it still needs turning on (and its notice read) before the chat can use it.
                  if (x.program) setPickAsk({ kind: "on", id: x.id });
                }} />
            )}
            {pickAsk && (
              <AgentPickCard ask={pickAsk} all={allAgents} apps={mcpApps} onClose={() => setPickAsk(undefined)}
                onOpenConnections={(section) => { location.hash = section; app.setView("connections"); }}
                onApp={(x) => setMcpApps((list) => list.map((y) => (y.id === x.id ? x : y)))}
                onAgent={(x) => {
                  setAllAgents((list) => list.map((y) => (y.id === x.id ? x : y)));
                  if (x.status !== "ready") return setPickAsk({ kind: "on", id: x.id });
                  setAgents((list) => [...list.filter((y) => y.id !== x.id), x]);
                  setPickAsk(undefined);
                  setAgentId(x.id);
                  void warmAgent(x.id, current);
                }} />
            )}
            <div className="foot">
              <PlusMenu items={plusItems} />
              {pendingTeam && !current && <PendingTeamChip name={pendingTeam.name} onRemove={() => setPendingTeam(undefined)} />}
              {!teamStatus && !pendingTeam && (showAgents || usesModel) && (
                <AgentModelChip ref={agentModel} label={amLabel} title={amTitle}
                  {...(showAgents ? {
                    agents: {
                      value: agentId, all: allAgents, apps: mcpApps,
                      ...(routerOn ? { auto: { id: AUTO_AGENT_ID, label: t("route.auto") } } : {}), ...(disciplines ? { disciplines } : {}),
                      label: (a: AgentDescriptor) => `${a.name}${agentNeedsFolder(a) && !project?.rootFolder ? ` (${t("folderAsk.needsFolder")})` : ""}`,
                      onPick: pickAgent,
                    },
                  } : {})}
                  {...(usesModel ? {
                    model: {
                      accounts, accountId, onAccount: (id: string) => (setAccountId(id), rememberModel(id)),
                      auto: { id: AUTO_MODEL_ACCOUNT, label: autoPoolSize ? t("auto.pickerAuto", { count: autoPoolSize }) : t("auto.pickerAutoEmpty"), note: autoPoolSize ? t("auto.pickerNote") : t("auto.pickerSetUp"), title: t("auto.pickerTitle") },
                      models, modelId: model, autoModel, onModel: (id: string) => (setModel(id), rememberModel(accountId, id)),
                      emptyNote: modelError ? t("chat.notReachable") : t("chat.loadingModels"),
                      ...(selectedModel?.caps.reasoning ? { effort: { value: reasoning, onChange: (v: ReasoningLevel | "") => (setReasoning(v), rememberModel(accountId, model, v)) } } : {}),
                    },
                  } : {})}
                  notes={amNotes} />
              )}
              {!teamStatus && !pendingTeam && !groupRun && !replay && (
                <AgentBar primary={{ ...barPrimary, label: agent?.name ?? t("route.auto") }} bar={bar} agents={agents} max={maxAgents}
                  chatModel={accountId && model && !autoModel ? { accountId, model } : undefined}
                  localMix={barLocal.state === "mixed"} localQueued={barLocal.state === "queued"}
                  onChange={setBar} onOneModel={barLocal.first ? () => setBar((b) => oneModelForAll(b, barLocal.first!)) : undefined} />
              )}
              {grounded && (
                <OptionChip label={t("chat.onlySources")} icon={<T3Icon name="knowledge" />} title={usesModel ? t("chat.groundTitle") : t("chat.groundExternal", { name: agent?.name ?? t("chat.thisAgent") })}
                  onRemove={() => setGroundedPick((g) => ({ ...g, [current ?? ""]: false }))} />
              )}
              {lean && (
                <OptionChip label={t("chat.viewCli")} icon={<i className="codicon codicon-terminal" aria-hidden="true" />} title={viewTitle}
                  onRemove={() => setLeanPick((g) => ({ ...g, [current ?? ""]: false }))} />
              )}
              <span className="grow" />
              {/* The permission mode stays as it is (a safety control); Stop is only where Send is. */}
              {!groupRun && (
                <PermissionModeChip mode={chatMode} policy={perm?.policy ?? {}}
                  onPick={pickMode} onStop={() => thread.activeRun && void core.call("run.cancel", { runId: thread.activeRun.runId })} />
              )}
              <span className="send-group">
                {usesModel && (meter || costText) && (
                  <ContextRing {...(meter ? { meter } : {})} {...(costText ? { cost: costText } : {})} pressed={inspecting} onClick={() => (setReviewing(null), setInspecting((x) => !x))} />
                )}
                {thread.activeRun ? (
                  <>
                    {!groupRun && (text.trim() || draft.images.length > 0 || draft.attachments.length > 0) && (
                      <button className="t3-btn t3-btn--sm" title={t("queue.sendsAfter")} onClick={() => void send()}>{t("queue.queueBtn")}</button>
                    )}
                    <button type="button" className="t3-btn t3-btn--primary send-btn stop-btn" aria-label={t("common.stop")} title={t("common.stop")} onClick={() => void core.call("run.cancel", { runId: thread.activeRun!.runId })}>
                      <i className="codicon codicon-debug-stop" aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <button className="t3-btn t3-btn--primary send-btn" aria-label={t("chat.send")} title={t("chat.send")} onClick={() => { const cmd = parseCommand(text, commands); if (cmd) void runCommand(cmd.command, cmd.arg); else void send(); }} disabled={planLock || (groupRun ? !text.trim() : (!text.trim() && !draft.images.length && !draft.attachments.length) || (usesModel && !model && !autoModel) || (!!agent && agent.status !== "ready"))}>
                    <i className="codicon codicon-arrow-up" aria-hidden="true" />
                  </button>
                )}
              </span>
            </div>
            </>} />
          </div>
          {start && (
            <div className="chat-start-actions">
              <div className="chat-start-tools">
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => fileInput.current?.click()}>
                  <i className="codicon codicon-file-add" aria-hidden="true" />
                  {t("chat.startAttach")}
                </button>
              </div>
              <div className="chat-start-tasks" role="group" aria-label={t("chat.startTasks")}>
                {suggestions.map((task) => (
                  <button key={task.id} type="button" className={`t3-card chat-start-task${task.kind === "connections" ? " chat-start-task--setup" : ""}`} onClick={() => pickSuggestion(task)}>
                    <Glyph name={task.icon} />
                    <span>{task.label}</span>
                    <i className="codicon codicon-arrow-right" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {reviewed && <ChangeSetPanel key={reviewed.id} changeSet={reviewed} onClose={() => setReviewing(null)} {...(agent?.discipline ?? discipline ? { discipline: agent?.discipline ?? discipline! } : {})} />}
        {artInSlot && openArt && <ArtifactSlot key={shownArt.id} artifact={shownArt} open={openArt} onOpen={setOpenArt} onClose={closeArtifact} />}
        {source && !reviewed && !artInSlot && !inspecting &&<SourcePanel key={`${source.documentId}:${source.chunkId}`} c={source} onClose={() => setSource(undefined)} />}
        {inspecting && !reviewed && !artInSlot && (
          <ContextPanel
            snap={snap}
            {...(selectedModel?.contextWindow ? { modelWindow: selectedModel.contextWindow } : {})}
            onClose={() => setInspecting(false)}
            core={core}
            {...(usesModel && accountId && model ? { model: { key: modelKeyOf(accountId, model), label: selectedModel?.displayName ?? model } } : {})}
            onChanged={() => setCtxTick((t) => t + 1)}
            {...(current && thread.messages.length ? { compact: { conversationId: current, ...(usesModel && !autoModel && accountId && model ? { accountId, model } : {}) } } : {})}
          />
        )}
      </main>
    </>
  );
}
