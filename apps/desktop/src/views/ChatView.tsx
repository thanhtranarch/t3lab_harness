import { chatToMarkdown, markdownFileName } from "../core/chatMarkdown";
import { AUTO_AGENT_ID, COMMAND_ARGUMENTS, CODE_RUN_TOOL, CODE_SEARCH_TOOL, splitAnswer, MAX_ATTACHMENTS, MAX_IMAGES, MAX_SKILL_CHARS, modelKeyOf, type BusEvent, type AgentDescriptor, type AttachmentRef, type ContextSnapshot, type Conversation, type DrawingRef, type ImageAttachment, type AgentTeamInfo, type AttachableMention, type MentionSuggestion, type ModelInfo, type PermissionDecision, type PermissionMode, type PermissionPolicy, type PermissionSettings, capMode, resolveMode, type ProviderAccount, type ReasoningLevel, type RunSummary, type Skill } from "@t3lab/protocol";
import { Fragment, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { useActiveInterval } from "../core/viewActive";
import { lazyPart, lazyPreload } from "../core/lazyPreload";
import { useAppState, type Draft } from "../core/appState";
import { usePolicy } from "../core/policy";
import { addressedMember, mentionAction, mentionKinds, mentionRows, resolveTeam, applyPick, closedMenu, commandsFor, detectTrigger, filterCommands, filterSkills, mentionRef, menuKey, menuReducer, missingArgs, parseCommand, refKey, removeMention, searchAttachment, skillArgs, skillRef, toBase64, UPLOAD_ACCEPT, uploadKind, uploadRefusal, type DraftAttachment, type SlashCommand, slashSkill } from "../core/composer";
import { ComposerHelp, ComposerMenu, DraftChips, MessageChips, SkillForm, type MenuItem } from "./ComposerParts";
import { chatShortcut } from "../core/chatShortcuts";
import { loadOlderPage, nearTop, rememberScroll, restoreScroll } from "../core/olderEvents";
import { followAfterScroll, splitStream, useSmoothStream } from "./useSmoothStream";
import { scriptOutputForUser, changeSetById, continueRequest, emptyThread, guardStop, isArtifactWrite, openChangeSets, orchestrationOfCall, pendingPermission, pendingQuestion, reduceThread, runCards, runningGroup, type ThreadState, type ThreadTool } from "../core/thread";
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
import { canInstall } from "../core/agentInstall";
import { ChatHistory } from "./ChatHistory";
import { canShrinkChat, shrinkChat } from "../core/miniWindow";
import { describeError, logToShell } from "../core/shell";
import { useCore, useOpenChat } from "../core/useCore";
import { useCoreData } from "../core/coreData";
import { NoFolderButton } from "./ProjectBar";
import { FolderAskCard, agentNeedsFolder, isNoFolderError } from "./FolderAsk";
import { ChangeBars } from "./ChangeBars";
import { RunSummaryCard, RunSummaryLine, isPlainRun } from "./RunSummaryCard";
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
import { loadArtifactAutoOpen, loadPanelOpen, loadPicks, saveArtifactAutoOpen, savePanelOpen, savePicks, useToolRows } from "../core/chatPrefs";
import { runStepBlocks } from "../core/steps";
import { createChat } from "../core/newChat";
import { defaultAgentFor, useProjectResolved } from "../core/projectDefaults";
import { PROMPT_MAX_CHARS, makePromptLink } from "../core/promptLink";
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

// Loaded at idle (lazyPreload): opening Live graph or Sequence does not wait for its code.
const RunViews = lazyPreload(() => import("./RunViews").then((m) => m.RunViews));
// Dialogs, side panels and cards that show only on demand: their code loads at idle, not at start.
const GroupDialog = lazyPart(() => import("./Hub2Parts").then((m) => m.GroupDialog));
const HandoffDialog = lazyPart(() => import("./Hub2Parts").then((m) => m.HandoffDialog));
const HandoffNote = lazyPart(() => import("./Hub2Parts").then((m) => m.HandoffNote));
const OrchestrationCard = lazyPart(() => import("./Hub2Parts").then((m) => m.OrchestrationCard));
const ParallelDialog = lazyPart(() => import("./Hub2Parts").then((m) => m.ParallelDialog));
const PipelineRunDialog = lazyPart(() => import("./Hub2Parts").then((m) => m.PipelineRunDialog));
const ProposalCard = lazyPart(() => import("./Hub2Parts").then((m) => m.ProposalCard));
const RecipeRunDialog = lazyPart(() => import("./RecipeParts").then((m) => m.RecipeRunDialog));
const SaveRecipeDialog = lazyPart(() => import("./RecipeParts").then((m) => m.SaveRecipeDialog));
const SkillProposalCard = lazyPart(() => import("./LearningParts").then((m) => m.SkillProposalCard));
const SkillRefineCard = lazyPart(() => import("./SkillRefineCard").then((m) => m.SkillRefineCard));
const AgentInstallDialog = lazyPart(() => import("./AgentInstallDialog").then((m) => m.AgentInstallDialog));
const ChangeSetPanel = lazyPart(() => import("./ChangeSetPanel").then((m) => m.ChangeSetPanel));
const ContextPanel = lazyPart(() => import("./ContextPanel").then((m) => m.ContextPanel));
const PlanBanner = lazyPart(() => import("./PlannerParts").then((m) => m.PlanBanner));
const PlannerPanel = lazyPart(() => import("./PlannerParts").then((m) => m.PlannerPanel));
const ComposerLead = lazyPart(() => import("./TeamChatParts").then((m) => m.ComposerLead));
const MemberChatHeader = lazyPart(() => import("./TeamChatParts").then((m) => m.MemberChatHeader));
const PendingTeamChip = lazyPart(() => import("./TeamChatParts").then((m) => m.PendingTeamChip));
const TeamChatBar = lazyPart(() => import("./TeamChatParts").then((m) => m.TeamChatBar));
const TeamNoteRow = lazyPart(() => import("./TeamChatParts").then((m) => m.TeamNoteRow));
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
const UiBlockView = lazyPart(() => import("./UiBlocks").then((m) => m.UiBlockView));
const PromptLinkBanner = lazyPart(() => import("./PromptLinkBanner").then((m) => m.PromptLinkBanner));
const QueueStack = lazyPart(() => import("./QueueStack").then((m) => m.QueueStack));
const PermissionCard = lazyPart(() => import("./PermissionCard").then((m) => m.PermissionCard));
const AgentPickCard = lazyPart(() => import("./AgentPicker").then((m) => m.AgentPickCard));

/** `remembering` value for the /remember form above the composer. */
const COMPOSER_MEMORY = "composer";
/** The provider picker's "Auto" entry: not an account, the Core picks the model per message. */
const AUTO_MODEL_ACCOUNT = "__auto__";
/** Answers of our own models (the Assistant, agent presets) can be rated: the vote teaches the router. */
const rateable = (s: RunSummary | undefined): boolean => !!s && s.status === "finished" && (s.actor.kind === "model" || !!s.agentId?.startsWith("preset-"));

/** Events after which the context estimate is asked for again. */
const CONTEXT_EVENTS = new Set(["message.created", "tool.result", "tool.error", "run.finished", "run.failed", "run.cancelled", "context.compacted", "memory.write"]);
const fmtMs = (ms: number) => formatDuration(ms);

const TOOL_STATUS: Record<ThreadTool["status"], [string, MessageKey]> = {
  queued: ["t3-status--ring", "common.waiting"],
  asking: ["t3-status--warn", "chat.toolAsking"],
  running: ["t3-status--run", "common.running"],
  done: ["t3-status--ok", "common.done"],
  error: ["t3-status--err", "common.failed"],
  denied: ["t3-status--err", "chat.toolDenied"],
  stopped: ["t3-status--ring", "common.stopped"],
};

const codeOf = (args: unknown) => (typeof (args as { code?: unknown } | null)?.code === "string" ? (args as { code: string }).code : "");
const imageSrc = (i: ImageAttachment) => `data:${i.mediaType};base64,${i.data}`;

/** Buttons that open the sheets a tool result points to; the first few, then a count. */
function SheetRefs({ refs, onOpen }: { refs: DrawingRef[]; onOpen: (r: DrawingRef) => void }) {
  const t = useT();
  const shown = refs.slice(0, 6);
  return (
    <div className="refs">
      {shown.map((r, i) => (
        <button key={`${r.path}:${r.page}:${i}`} className="t3-btn t3-btn--sm ref-btn" title={t("chat.refTitle", { path: r.path, page: r.page })} onClick={() => onOpen(r)}>
          <T3Icon name="pdf" />
          <span className="t3-data">{r.label ?? t("common.page", { page: r.page })}</span>
        </button>
      ))}
      {refs.length > shown.length && <span className="t3-faint t3-data">{t("chat.moreInResult", { count: refs.length - shown.length })}</span>}
    </div>
  );
}

/**
 * A Code Mode script, written for people who do not read code: one line with what happened
 * ("Ran 3 steps, 1 failed" and its state), the result the script printed, and the steps it
 * took. The code and the limits are under "Technical details", closed.
 */
function ScriptRow({ tool, tools, onOpenRef }: { tool: ThreadTool; tools: Record<string, ThreadTool>; onOpenRef: (r: DrawingRef) => void }) {
  const t = useT();
  const children = (tool.children ?? []).map((id) => tools[id]).filter((x): x is ThreadTool => !!x);
  // Open while a call of the script waits for the user, so its approval is in sight.
  const asking = children.some((c) => c.status === "asking");
  const [cls, labelKey] = TOOL_STATUS[tool.status];
  const s = tool.script;
  const count = s?.calls ?? children.length;
  const output = tool.result !== undefined ? scriptOutputForUser(tool.result) : "";
  const facts = [t("chat.scriptSteps", { count }), s?.failed ? t("chat.scriptFailed", { count: s.failed }) : "", s?.denied ? t("chat.scriptDenied", { count: s.denied }) : ""].filter(Boolean).join(", ");
  return (
    <>
    <details className="tool-row script-row" open={asking || undefined}>
      <summary>
        <span className={`t3-status ${cls}`} aria-hidden="true" />
        <i className="codicon codicon-terminal" aria-hidden="true" />
        <span className="tool-name">{facts}</span>
        <span className="grow" />
        <span className="t3-faint tool-state">{t(labelKey)}{tool.durationMs !== undefined ? `, ${fmtMs(tool.durationMs)}` : ""}</span>
      </summary>
      <div className="tool-body">
        {tool.result !== undefined && (output ? <pre className="t3-data script-output">{output}</pre> : <p className="t3-faint hint">{t("chat.scriptNoOutput")}</p>)}
        {children.length > 0 && (
          <div className="script-calls" aria-label={t("chat.scriptStepsLabel")}>
            {children.map((c) => <ToolRow key={c.callId} tool={c} tools={tools} onOpenRef={onOpenRef} />)}
          </div>
        )}
        <details className="script-tech">
          <summary className="t3-faint">{t("chat.scriptDetails")}</summary>
          <pre className="t3-data script-code">{codeOf(tool.args)}</pre>
          {s?.limit && <p className="t3-muted hint">{t("chat.scriptLimit", { limit: s.limit })}</p>}
          {tool.result !== undefined && <pre className="t3-data">{tool.result}</pre>}
        </details>
      </div>
    </details>
    {tool.refs && <SheetRefs refs={tool.refs} onOpen={onOpenRef} />}
    </>
  );
}

/** "45 s" under a minute, then "2:30". */
export function elapsedLabel(secs: number): string {
  return secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

/**
 * Where the answer will appear, before its first word: "Starting Your Claude Code…" while an
 * external agent's program and session start, then "Thinking…", with the time after 2 s.
 * Later in a run: "Still running: <action>" or "Still working, no output yet" for an external agent.
 */
function RunProgress({ label, since }: { label: string; since?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useActiveInterval(() => setNow(Date.now()), 1000);
  const secs = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  return (
    <div className="turn run-progress" role="status" aria-live="polite">
      <span className="t3-status t3-status--run" aria-hidden="true" />
      <span className="t3-shimmer">{label}</span>
      {secs >= 2 && <span className="t3-faint t3-data">{elapsedLabel(secs)}</span>}
    </div>
  );
}

/** How long a finished answer stays plain text while its caret fades out (a little over --t3-dur-exit). */
const CARET_OUT_MS = 120;

/**
 * A streaming answer, drawn in batches of about 40 ms (useSmoothStream). The newest batches fade in
 * as their own spans; the answer is plain text until it is done, so a span never splits Markdown.
 */
function StreamText({ text, streaming, onCommit }: { text: string; streaming: boolean; onCommit: () => void }) {
  const { head, parts } = splitStream(useSmoothStream(text, streaming, onCommit));
  return <>{head}{parts.map((p) => <span key={p.key} className="stream-chunk">{p.text}</span>)}</>;
}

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

/** The first line of a failed tool's result: the reason shown in the row ("Revit add-in not running"). */
export function errorLine(result: string | undefined): string {
  const line = (result ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

function ToolRow({ tool, tools, onOpenRef }: { tool: ThreadTool; tools?: Record<string, ThreadTool>; onOpenRef: (r: DrawingRef) => void }) {
  const t = useT();
  if (tool.toolId === CODE_RUN_TOOL) return <ScriptRow tool={tool} tools={tools ?? {}} onOpenRef={onOpenRef} />;
  const [cls, labelKey] = tool.staged && tool.status === "done" ? ["t3-status--warn", "chat.staged" as MessageKey] : TOOL_STATUS[tool.status];
  // The dot says done and running; other states (staged, denied, waiting…) also say it in a word.
  const word = (tool.status === "done" && !tool.staged) || tool.status === "running" ? undefined : t(labelKey);
  return (
    <>
    <StepLine tool={tool} as="div" className="tool-card" state={{ cls, ...(word ? { label: word } : {}) }}>
      {tool.permission && (
        <p className="t3-muted hint tool-why">
          <span className="t3-label">{t("chat.permission")}</span> {tool.risk ? `${riskLabel(tool.risk)}, ` : ""}{tool.permission.decision === "allow" ? t("chat.permRan") : tool.permission.decision === "ask" ? t("chat.permAsked") : t("chat.permDenied")}: {tool.permission.reason}
        </p>
      )}
    </StepLine>
    {tool.modelChanges && <ModelChangesCard changes={tool.modelChanges} server={tool.server ?? ""} />}
    {tool.knowledge && <KnowledgeRowNote k={tool.knowledge} />}
    {tool.refs && <SheetRefs refs={tool.refs} onOpen={onOpenRef} />}
    </>
  );
}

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
  /** Thumbs up / down per run (they teach the router's scores). */
  const [votes, setVotes] = useState<Record<string, "up" | "down">>({});
  /** The answer whose Details (agent, model, tokens, speed, plain run summary) are open. */
  const [infoFor, setInfoFor] = useState<string>();
  /** The tool calls of a run, in order: "Save this run as a skill" keeps its Revit, AutoCAD and PDF steps. */
  const runStepsOf = (runId: string): RunStep[] => thread.messages.filter((x) => x.runId === runId).flatMap((x) => x.toolCallIds ?? []).flatMap((id) => {
    const tool = thread.tools[id];
    return tool ? [{ toolId: tool.toolId, args: tool.args, isError: tool.status === "error" || tool.status === "denied" }] : [];
  });
  /** The user's message a run answered: the one of the run, else the last one before its answer. */
  const requestOf = (runId: string, answerId: string): string => {
    const own = thread.messages.find((x) => x.runId === runId && x.role === "user");
    if (own) return own.text;
    const at = thread.messages.findIndex((x) => x.id === answerId);
    return [...thread.messages.slice(0, Math.max(0, at))].reverse().find((x) => x.role === "user")?.text ?? "";
  };
  const vote = (runId: string, v: "up" | "down") => {
    const next = votes[runId] === v ? null : v;
    core.call("autoModel.feedback", { runId, vote: next }).then(() => setVotes((x) => {
      const y = { ...x };
      if (next) y[runId] = next;
      else delete y[runId];
      return y;
    })).catch(() => {});
  };
  const [sendError, setSendError] = useState<string>();
  /** The message waits for a project folder (the picked agent works in one): a card asks for it, then it is sent. */
  const [folderAsk, setFolderAsk] = useState(false);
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
  const [hubDialog, setHubDialog] = useState<{ kind: "pipeline" | "parallel" | "group" | "handoff" | "recipe"; task?: string }>();
  /** "Save as recipe" pressed under the run of this message: the script call to save. */
  const [savingRecipe, setSavingRecipe] = useState<{ messageId: string; conversationId: string; callId: string }>();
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

  /* ── Composer keys: `/` commands and `@` mentions (step 17) ── */
  const prompt = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [menu, menuDo] = useReducer(menuReducer, closedMenu);
  /** The text at which the user pressed Esc: the list stays closed until the text changes. */
  const [dismissed, setDismissed] = useState<string>();
  const [suggestions, setSuggestions] = useState<MentionSuggestion[]>([]);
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
  /** The query the suggestions are for, so "no match" shows only after the answer. */
  const [suggestLoaded, setSuggestLoaded] = useState<string>();
  const [showHelp, setShowHelp] = useState(false);
  /** Alt+Up: bumped to open the last queued message for editing (QueueStack). */
  const [editLastTick, setEditLastTick] = useState(0);
  /** A short note under the composer (a refused file, an empty search). */
  const [composerNote, setComposerNote] = useState<{ text: string; error?: boolean }>();
  /** "Copy as link" (F04): this draft as a t3lab:// link that opens as a draft and never sends. */
  const copyAsLink = async () => {
    const made = makePromptLink({ prompt: text, ...(project?.name ? { project: project.name } : {}), ...(agentId !== "native" && agentId !== AUTO_AGENT_ID ? { agent: agentId } : {}) });
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.url);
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
  const trigger = dismissed === text ? undefined : detectTrigger(text, caret);
  /** Settings → Labs: `/group` (group chat) is offered only when it is on. A group chat that runs still takes what the user writes. */
  const labs = useLabs();
  const commands = commandsFor(labs);
  const menuItems: MenuItem[] = useMemo(
    () =>
      // `/`: the built-in commands, then the skills (Claude Code's way of starting a skill).
      trigger?.kind === "slash" ? [...filterCommands(trigger.query, commands).map((command) => ({ kind: "command" as const, command })), ...filterSkills(trigger.query, skills).map((skill) => ({ kind: "skill" as const, skill }))]
      : trigger?.kind === "mention" ? mentionRows(suggestions, teamStatus).flatMap((s): MenuItem[] => (s.kind === "agent" ? [{ kind: "member", s }] : s.kind === "team" ? (teamsOn ? [{ kind: "team", s }] : []) : [{ kind: "mention", s }]))
      : trigger?.kind === "skill" ? filterSkills(trigger.query, skills).map((skill) => ({ kind: "skill" as const, skill }))
      : [],
    [trigger?.kind, trigger?.query, suggestions, skills, commands, teamStatus, teamsOn],
  );
  useEffect(() => {
    menuDo(trigger ? { type: "show", count: menuItems.length } : { type: "hide" });
  }, [trigger?.kind, menuItems.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The `$` picker: the project's, the user's and the built-in skills, read when it opens.
  const skillOpen = trigger?.kind === "skill" || trigger?.kind === "slash";
  useEffect(() => {
    if (!skillOpen) return;
    core.call("skills.list", { ...(projectId ? { projectId } : {}) }).then(setSkills, () => setSkills([]));
  }, [core, projectId, skillOpen]);

  // The `@` picker asks the Core: project files (files tool rules) and knowledge documents.
  const mentionQuery = trigger?.kind === "mention" ? trigger.query : undefined;
  useEffect(() => {
    if (mentionQuery === undefined || !projectId) return setSuggestions([]);
    let live = true;
    const t = setTimeout(() => {
      core.call("composer.suggest", { projectId, query: mentionQuery, limit: 12, kinds: mentionKinds(inTeamChat) }).then((s) => live && (setSuggestions(s), setSuggestLoaded(mentionQuery)), () => live && (setSuggestions([]), setSuggestLoaded(mentionQuery)));
    }, 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [core, projectId, mentionQuery, inTeamChat]);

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
    setDraft((d) => ({ ...d, text: d.text.slice(0, caret) + body + d.text.slice(caret), attachments: d.attachments.filter((x) => x.key !== key) }));
    setPastedKeys((s) => {
      const n = new Set(s);
      n.delete(key);
      return n;
    });
  };

  const focusAt = (pos: number) =>
    requestAnimationFrame(() => {
      prompt.current?.focus();
      prompt.current?.setSelectionRange(pos, pos);
      setCaret(pos);
    });

  /** Runs one `/` command. Each maps to something the app already has; nothing is sent to the model. */
  const runCommand = async (command: SlashCommand, arg: string) => {
    setComposerNote(undefined);
    const clear = () => setText("");
    switch (command.name) {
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
      case "team": {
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
      case "recipe":
        clear();
        return setHubDialog({ kind: "recipe" });
      case "pipeline":
      case "parallel":
      case "group":
      case "handoff":
        clear();
        if (command.name === "pipeline") core.call("pipeline.list", {}).then(setPipelines, () => {});
        return setHubDialog({ kind: command.name, ...(arg ? { task: arg } : {}) });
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

  const pick = (i: number) => {
    const it = menuItems[i];
    if (!it || !trigger) return;
    if (it.kind === "command") {
      if (it.command.needsArg || it.command.name === "remember") {
        const r = applyPick(text, trigger, `/${it.command.name} `);
        setText(r.text);
        focusAt(r.caret);
      } else void runCommand(it.command, "");
      menuDo({ type: "hide" });
      return;
    }
    if (it.kind === "skill") {
      // The `$name` typed is replaced by the skill's block; the text around it stays.
      const r = applyPick(text, trigger, "");
      setText(r.text);
      focusAt(r.caret);
      if (it.skill.arguments.length) setSkillForm({ skill: it.skill, args: skillArgs(it.skill) });
      else addAttachment(skillRef(it.skill, {}));
      menuDo({ type: "hide" });
      return;
    }
    const act = mentionAction(it.s);
    if (act.type === "member") {
      // A member is addressed by name; chat.send gets its id as memberId.
      if (!act.ready) setComposerNote({ text: t("tchat.mentionMemberNotReady", { name: act.name }), error: true });
      else {
        const r = applyPick(text, trigger, `@${act.name.replace(/\s+/g, "-")} `);
        setText(r.text);
        focusAt(r.caret);
      }
    } else if (act.type === "team") {
      // The `@query` is dropped; the team joins the open chat, or starts the new one.
      const r = applyPick(text, trigger, "");
      setText(r.text);
      focusAt(r.caret);
      void joinTeam({ id: act.teamId, name: act.name });
    } else {
      const r = applyPick(text, trigger, `@${(it.s as AttachableMention).name} `);
      setText(r.text);
      focusAt(r.caret);
      addAttachment(act.ref);
    }
    menuDo({ type: "hide" });
  };

  // The approvals dock skips requests of the chat on screen; this view shows those inline.
  useEffect(() => {
    setOpenChat(visible ? current : undefined);
    return () => setOpenChat(undefined);
  }, [current, visible, setOpenChat]);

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

  // Follow the selected conversation's events.
  useEffect(() => {
    setReviewing(null);
    setRemembering(undefined);
    setSource(undefined);
    setOpenArt(null);
    if (!current) return;
    setThread(emptyThread);
    setChildEvents({});
    setConvEvents([]);
    setKidEvents({});
    setReplay(null);
    olderBusy.current = false;
    keepScroll.current = undefined;
    following.current = true;
    setHasOlder(false);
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

  const newChat = async () => {
    const c = await core.call("conversation.create", projectId ? { projectId } : {});
    setConvs((x) => [c, ...x]);
    setCurrent(c.id);
    if (defaultAgent) setAgentId(defaultAgent);
    void warmAgent(defaultAgent ?? agentId, c.id);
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

  const send = async (from?: Draft, picks?: QueuedPicks): Promise<boolean | "folder"> => {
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
      setFolderAsk(true);
      // A queued message waits in the list for the folder (the caller pauses it).
      return from ? "folder" : false;
    }
    // During a run the message waits in this chat's list, with the composer's picks, and goes
    // out when the runs before it have ended.
    if (!from && thread.activeRun && current) {
      if (!text.trim() && !images.length && !atts.length) return false;
      const next = enqueue(queueHere, { text, images, attachments: atts }, P);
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
      if (action === "newChat") void newChat();
      else if (action === "help") setShowHelp((open) => !open);
      else if (action === "agents") agentModel.current?.open("agent");
      else if (action === "editLast") { if (queueHere.items.length > 0) setEditLastTick((n) => n + 1); }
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

  // The folder is set (in the card or the project dialog): the waiting message goes out.
  useEffect(() => {
    if (!folderAsk || !project?.rootFolder) return;
    setFolderAsk(false);
    setQueue((q) => (q.paused === "folder" ? resume(q) : q));
    void send();
  }, [folderAsk, project?.rootFolder]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setFolderAsk(false), [agentId, projectId]);

  /** Makes sure there is a chat to run in (Hub 2 dialogs), and returns its id. */
  const chatForRun = async () => current ?? (await startChat()).id;
  const chatModel = () => (accountId && model && !autoModel ? { accountId, model } : {});
  const runPipeline = async (pipelineId: string, task: string) => {
    await core.call("pipeline.run", { conversationId: await chatForRun(), pipelineId, task, ...chatModel() });
    setHubDialog(undefined);
  };
  const runParallel = async (q: { agentIds: string[]; judgeId: string; task: string; rubric?: string }) => {
    await core.call("parallel.run", { conversationId: await chatForRun(), ...q, ...chatModel() });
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

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const k = menu.open ? menuKey(e.key) : undefined;
    if (k && !(k === "pick" && e.shiftKey)) {
      e.preventDefault();
      if (k === "down" || k === "up") menuDo({ type: k });
      else if (k === "pick") pick(menu.index);
      else {
        menuDo({ type: "hide" });
        setDismissed(text);
      }
      return;
    }
    if (e.key === "Escape" && showHelp) return setShowHelp(false);
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const cmd = parseCommand(text, commands);
      if (cmd) void runCommand(cmd.command, cmd.arg);
      else void send();
    }
  };

  const selectedModel = models.find((m) => m.id === model);
  const asking = pendingPermission(thread);
  const stopped = guardStop(thread);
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
  /** The card of one artifact version, where its tool row is. */
  const artifactCard = (key: string, mark: { id: string; version: number }, agent?: string) => {
    const a = thread.artifacts?.[mark.id];
    if (!a) return null;
    const by = a.versions.find((v) => v.version === mark.version)?.by ?? agent;
    return (
      <ArtifactCard key={key} title={a.title} type={a.type} version={mark.version} {...(by ? { agent: by } : {})} deleted={!!a.deleted}
        active={artInSlot && openArt?.id === a.id && shownVersion(a, openArt) === mark.version}
        onOpen={() => openArtifact(openOnCard(a, mark.version))} />
    );
  };
  /** Run summary cards, by the message they follow. */
  const cards = useMemo(() => new Map(runCards(thread, Object.values(childEvents).flat()).map((c) => [c.afterMessageId, c.summary])), [thread, childEvents]);
  /** A run's tool calls as one progress block (RunSteps) instead of a row each (runStepBlocks). */
  const runSteps = useMemo(() => runStepBlocks(thread, toolRows), [thread, toolRows]);
  const wallOfRun = useMemo(() => new Map([...cards.values()].map((s) => [s.runId, s.wallMs])), [cards]);
  /** Tokens of each finished run (in + out), for the CLI answer's label. */
  const runTokens = useMemo(() => new Map([...cards.values()].map((s) => [s.runId, (s.turns?.tokensIn ?? 0) + (s.turns?.tokensOut ?? 0)])), [cards]);
  const question = pendingQuestion(thread);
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
  const noteRow = (n: { id: string; text: string }) => (
    <div key={n.id} className="fallback-note" role="note">
      <i className="codicon codicon-arrow-swap" aria-hidden="true" />
      <span>{n.text}</span>
    </div>
  );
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
    ...(current && thread.messages.length > 0 ? [{
      key: "handoff", kind: "item" as const, icon: "arrow-swap", group: t("composer.plusMore"), label: t("chat.handOffTo"), title: t("chat.handoffBtnTitle"), disabled: !!thread.activeRun,
      act: () => setHubDialog((d) => (d?.kind === "handoff" ? undefined : { kind: "handoff" })),
    }] : []),
    ...(!groupRun && text.trim() ? [{
      key: "link", kind: "item" as const, icon: "link", ...(current && thread.messages.length > 0 ? {} : { group: t("composer.plusMore") }), label: t("promptLink.copy"), title: t("promptLink.copyTitle"),
      act: () => void copyAsLink(),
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
  const noCites = useMemo(() => new Map<number, KnowledgeCitation>(), []);
  const hasReview = !!(reviewed || (!artInSlot && (inspecting || source)));
  const start = live && tab === "chat" && !hasReview && !thread.parent &&
    !thread.activeRun && !thread.lastError && thread.messages.length === 0;
  // One greeting per new chat: picked again only when another chat opens, never on a re-render.
  const greeting = useMemo(() => pickGreeting(new Date().getHours()), [current, projectId]);
  const startTasks = [
    { icon: "layers", label: t("chat.startDrawings"), prompt: t("chat.startDrawingsPrompt") },
    { icon: "symbol-structure", label: t("chat.startModel"), prompt: t("chat.startModelPrompt") },
    { icon: "edit", label: t("chat.startRfi"), prompt: t("chat.startRfiPrompt") },
  ];

  return (
    <>
      <PanelToggle open={showStartSidebar} onToggle={togglePanel} />
      <aside id="chat-sidebar" className={`side side--list t3-tile ${showStartSidebar ? "side--open" : "side--closed"}`} aria-label={t("chat.chats")} aria-hidden={!showStartSidebar} {...(showStartSidebar ? {} : { inert: "" })}>
        {/* Chat, Live graph and Sequence sit in the panel's head row: closing it leaves only the chat. */}
        <div className="side-head">
          <ChatTabs tab={tab} onTab={setTab} replaying={false} icons />
          <NewChatMenu label={t("chat.newChat")} managed={!teamsOn} onNew={() => void newChat()} onNewTeam={(id) => void newTeamChat(id)} onNewPlan={() => void startPlan()} />
        </div>
        <ChatHistory key={projectId} projectId={projectId} conversations={convs.filter((c) => c.projectId === projectId)} current={current} onOpen={openHistory} />
      </aside>

      <main className={`chat t3-tile${hasReview ? " chat--review" : ""}${artInSlot ? " chat--artifact" : ""}${start ? " chat--start" : ""}${showStartSidebar ? "" : " chat--wide"}${dragging ? " chat--drop" : ""}`} aria-label={t("app.railChat")} {...dropHandlers}>
        {dragging && <div className="drop-overlay" aria-hidden="true"><i className="codicon codicon-cloud-upload" /><span>{t("clip.dropHere")}</span><span className="t3-faint">{t("clip.dropLimits", { images: MAX_IMAGES })}</span></div>}
        <div className="chat-top">
          {(!!replay || runsToReplay.length > 0 || (!!current && liveThread.messages.length > 0)) && (
          <div className="chat-head">
            {replay && <span className="t3-tag replay-tag">{t("live.replay")}</span>}
            <span className="grow" />
            {!replay && runsToReplay.length > 0 && (
              <select className="t3-select replay-pick" aria-label={t("chat.replayRun")} value="" onChange={(e) => { if (e.target.value && current) setReplay(startReplay(allEvents, current, e.target.value)); }}>
                <option value="">{t("chat.replayPick")}</option>
                {[...runsToReplay].reverse().map((r) => <option key={r.runId} value={r.runId}>{r.label}</option>)}
              </select>
            )}
            {!replay && current && liveThread.messages.length > 0 && (
              <button className="t3-icon-btn" title={t("chat.exportMd")} aria-label={t("chat.exportMd")} onClick={() => exportMarkdown(liveThread, convs.find((c) => c.id === current)?.title ?? t("chat.chatWord"), project?.name)}>
                <i className="codicon codicon-markdown" aria-hidden="true" />
              </button>
            )}
            {!replay && canShrinkChat(current) && (
              <button className="t3-icon-btn" title={t("chat.shrink")} aria-label={t("chat.shrink")} onClick={() => void shrinkChat(current).catch((e: unknown) => logToShell("error", `could not open the mini chat window: ${describeError(e)}`))}>
                <i className="codicon codicon-screen-normal" aria-hidden="true" />
              </button>
            )}
          </div>
          )}
        {current && !replay && (teamStatus || convTeam?.role === "lead") && <TeamChatBar conversationId={current} onOpenChat={setCurrent} onConversation={updateConv} />}
        {current && !replay && convTeam?.role === "planner" && (
          <div className="plan-dock">
            {(!liveThread.planner || liveThread.planner.state === "proposed") && <PlanBanner />}
            <PlannerPanel conversationId={current} view={liveThread.planner} onOpenChat={setCurrent} onRevise={() => prompt.current?.focus()} onPlanAgain={() => void startPlan({ here: true })} />
          </div>
        )}
        {replay && <ReplayBar s={replay} dispatch={replayDo} onExit={() => setReplay(null)} label={runsToReplay.find((r) => r.runId === replay.runId)?.label ?? t("chat.run")} />}
        </div>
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
        <div className={`msgs${tab !== "chat" ? " pane-off" : ""}`} ref={scroller} aria-hidden={tab !== "chat"} onScroll={(e) => {
          const box = e.currentTarget;
          following.current = followAfterScroll(box, lastTop.current, following.current);
          lastTop.current = box.scrollTop;
          if (hasOlder && nearTop(box)) void loadOlder();
        }}>
          {hasOlder && !replay && (
            <button className="t3-btn t3-btn--sm t3-btn--ghost older-btn" disabled={olderLoading} onClick={() => void loadOlder()}>{olderLoading ? t("chat.loadingOlder") : t("chat.loadOlder")}</button>
          )}
          {convTeam?.role === "member" && <MemberChatHeader team={convTeam} onOpenChat={setCurrent} />}
          {thread.parent && convTeam?.role !== "member" && (
            <div className="parent-link" role="note">
              <i className="codicon codicon-arrow-up" aria-hidden="true" />
              <span>{t.rich("chat.delegated", { agent: <b>{thread.parent.label}</b> })}</span>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setCurrent(thread.parent!.conversationId)}>{t("chat.openAsker")}</button>
            </div>
          )}
          {thread.messages.length === 0 && (
            <div className="empty-view">
              <div>
                <h1 className="t3-display">{start ? t(greeting) : t("chat.emptyTitle")}</h1>
                {!start && <p className="t3-muted">{t("chat.emptyText")}</p>}
              </div>
            </div>
          )}
          {thread.messages.map((m) => runSteps.hide.has(m.id) ? null : m.handoff ? <HandoffNote key={m.id} h={m.handoff} />
            : m.teamNote ? <TeamNoteRow key={m.id} n={m.teamNote} />
            : m.orchestrationId && thread.orchestrations[m.orchestrationId] ? (
              <div key={m.id} className="turn"><OrchestrationCard o={thread.orchestrations[m.orchestrationId]!} onOpenChat={setCurrent} onChildEvents={addChildEvents} /></div>
            ) : m.proposalId && thread.proposals[m.proposalId] ? (
              <div key={m.id} className="turn">
                <ProposalCard p={thread.proposals[m.proposalId]!} {...(project ? { projectName: project.name } : {})}
                  onAccept={(acceptFlagged) => core.call("memory.update", { id: m.proposalId!, status: "active", ...(acceptFlagged ? { acceptFlagged } : {}) }).then(() => {})}
                  onEdit={(body, kind, inProject, acceptFlagged) => core.call("memory.update", { id: m.proposalId!, body, kind, projectId: inProject ? projectId || null : null, status: "active", ...(acceptFlagged ? { acceptFlagged } : {}) }).then(() => {})}
                  onReject={() => core.call("memory.delete", { id: m.proposalId! }).then(() => {})} />
              </div>
            ) : m.skillProposalId && thread.skillProposals?.[m.skillProposalId] ? (
              <div key={m.id} className="turn">
                <SkillProposalCard p={thread.skillProposals[m.skillProposalId]!.proposal} status={thread.skillProposals[m.skillProposalId]!.status} {...(thread.skillProposals[m.skillProposalId]!.via ? { via: thread.skillProposals[m.skillProposalId]!.via! } : {})} />
              </div>
            ) : m.artifact && thread.artifacts?.[m.artifact.id] ? (
              <div key={m.id} className="turn">{artifactCard(m.id, m.artifact, m.who)}</div>
            ) : m.compaction ? (
            <div key={m.id} className="turn compact-note" role="note">
              <p className="t3-muted"><i className="codicon codicon-fold" aria-hidden="true" /> {t("chat.summarised")}</p>
              <details>
                <summary className="t3-faint">{t("chat.showSummary", { turns: t("chat.turns", { count: m.compaction.turns }), method: m.compaction.method === "model" ? t("chat.byModel") : t("chat.plainExtract"), before: fmtTokens(m.compaction.tokensBefore), after: fmtTokens(m.compaction.tokensAfter) })}</summary>
                <pre className="compact-summary">{m.compaction.summary}</pre>
              </details>
            </div>
          ) : (
            <Fragment key={m.id}>
            {m.runId && noteAt.get(m.runId) === m.id && fb.notes.filter((n) => n.runId === m.runId).map(noteRow)}
            <div className={`turn turn--${m.role}${m.compacted ? " turn--compacted" : ""}`} title={m.compacted ? t("chat.compactedTitle") : undefined}
              {...(historyTarget?.conversationId === current && historyTarget?.messageId === m.id ? { ref: historyMessage, tabIndex: -1 } : {})}>
              {m.role === "assistant" && m.who && m.who !== t("common.assistant") && (
                <div className="who"><b>{m.who}</b></div>
              )}
              {m.reasoning && (
                <details className="reasoning">
                  <summary>{t("chat.reasoning")}</summary>
                  <p>{m.reasoning}</p>
                </details>
              )}
              {m.images && (
                <div className={`att-row${m.role === "user" ? " att-row--end" : ""}`}>
                  {m.images.map((img, i) => (
                    <figure key={i} className="att">
                      <img src={imageSrc(img)} alt={img.label ?? t("chat.attachedImage")} />
                      {img.label && <figcaption className="t3-data t3-faint">{img.label}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              {m.attachments && <MessageChips items={m.attachments} onOpenRef={app.openDrawing} />}
              <div className={m.role === "user" ? "u-bubble" : `a-text${m.runId && leanRuns.has(m.runId) ? " a-text--cli" : ""}`}>
                {isCliAnswer(m, leanRuns) && !m.streaming && !ending.has(m.id) && m.text && m.runId ? (
                  // CLI mode: terminal output with a "CLI" label, the run's tokens and its script steps as `$` lines.
                  <CliAnswer text={m.text} steps={noteAt.get(m.runId) === m.id ? cliSteps(thread.messages.filter((x) => x.runId === m.runId).flatMap((x) => x.toolCallIds ?? []).map((id) => thread.tools[id]), thread.tools) : []}
                    {...(runTokens.get(m.runId) ? { tokens: runTokens.get(m.runId)! } : {})} />
                ) : m.role === "assistant" && !m.streaming && !ending.has(m.id) && m.text && !(m.runId && leanRuns.has(m.runId)) ? (
                  // BIM UI blocks (P5): ```t3ui parts become views with actions; the rest is the answer text.
                  splitAnswer(m.text).map((part, i) => part.kind === "block"
                    ? <UiBlockView key={i} block={part.block} {...(current ? { conversationId: current } : {})} onOpenRef={app.openDrawing} />
                    : splitBlocks(part.text).map((b, j) => b.kind === "code" ? <CodeBlock key={`${i}.${j}`} lang={b.lang} code={b.code} {...(replay ? {} : { onOpenArtifact: (type: FenceArtifactType) => openAsArtifact(type, b.code) })} />
                      : b.kind === "table" ? <AnswerTable key={`${i}.${j}`} rows={b.rows} />
                      : <AnswerText key={`${i}.${j}`} text={b.text} citations={(m.runId && citeMaps.get(m.runId)) || noCites} grounded={!!m.runId && groundedRuns.has(m.runId)} onOpenRef={app.openDrawing} onOpenFile={(c) => (setReviewing(null), setInspecting(false), setSource(c))} />))
                ) : m.streaming || ending.has(m.id) ? (
                  <StreamText text={m.text} streaming={m.streaming} onCommit={followStream} />
                ) : (
                  m.text
                )}
                {(m.streaming || ending.has(m.id)) && <span className={`caret${m.streaming ? "" : " caret--done"}`} aria-hidden="true" />}
              </div>
              {m.runId && runSteps.anchor.get(m.runId) === m.id && (
                <RunSteps tools={(runSteps.byRun.get(m.runId) ?? []).map((id) => thread.tools[id]!).filter(Boolean)} running={thread.activeRun?.runId === m.runId} mode={toolRows}
                  {...(thread.activeRun?.runId === m.runId && thread.activeRun.startedAt ? { startedAt: thread.activeRun.startedAt } : {})}
                  {...(wallOfRun.get(m.runId) ? { wallMs: wallOfRun.get(m.runId)! } : {})} />
              )}
              {m.toolCallIds?.filter((id) => !runSteps.grouped.has(id)).map((id) => thread.tools[id] && (thread.delegations[id]
                ? <DelegateRow key={id} delegation={thread.delegations[id]!} tool={thread.tools[id]!} onOpenChat={setCurrent} onChildEvents={addChildEvents} />
                : orchestrationOfCall(thread, id)
                  // Subagents are one compact row of their own ("4 subagents · 4 working"); the others keep their tool row above the card.
                  ? orchestrationOfCall(thread, id)!.kind === "subagents"
                    ? <OrchestrationCard key={id} o={orchestrationOfCall(thread, id)!} onOpenChat={setCurrent} onChildEvents={addChildEvents} />
                    : <Fragment key={id}><ToolRow tool={thread.tools[id]!} tools={thread.tools} onOpenRef={app.openDrawing} /><OrchestrationCard o={orchestrationOfCall(thread, id)!} onOpenChat={setCurrent} onChildEvents={addChildEvents} /></Fragment>
                  // "Find tools" is the model looking up signatures: noise in the chat (it stays in Live graph and Sequence).
                  : thread.tools[id]!.toolId === CODE_SEARCH_TOOL ? null
                  // An artifact the call made: its card, where the tool row was (E.6.1).
                  : thread.tools[id]!.artifact && thread.artifacts?.[thread.tools[id]!.artifact!.id] ? artifactCard(id, thread.tools[id]!.artifact!, m.who)
                  : <ToolRow key={id} tool={thread.tools[id]!} tools={thread.tools} onOpenRef={app.openDrawing} />))}
              {!m.streaming && (m.text || (m.role === "assistant" && (m.tokensOut ?? 0) + (m.tokensIn ?? 0) > 0)) && (
                <div className="t3-faint meta msg-meta">
                  {/* Shown on hover or keyboard focus of the message, not under every answer. */}
                  <span className="msg-actions">
                    {m.role === "assistant" && (m.model || (m.tokensOut ?? 0) + (m.tokensIn ?? 0) > 0 || cards.get(m.id)) && (
                      <button className="t3-btn t3-btn--sm t3-btn--ghost msg-info-btn" aria-expanded={infoFor === m.id} title={t("msg.detailsTitle")} onClick={() => setInfoFor((x) => (x === m.id ? undefined : m.id))}>
                        <i className="codicon codicon-info" aria-hidden="true" /> {t("summary.details")}
                      </button>
                    )}
                    {m.text.trim() && !m.streaming && <CopyButton text={m.text} />}
                    {m.text && current && !m.id.startsWith("call:") && (
                      <button className="t3-btn t3-btn--sm t3-btn--ghost remember-btn" aria-expanded={remembering === m.id} onClick={() => setRemembering((x) => (x === m.id ? undefined : m.id))}>
                        <i className="codicon codicon-bookmark" aria-hidden="true" /> {t("chat.rememberThis")}
                      </button>
                    )}
                    {!replay && m.role === "assistant" && m.text.trim() && cards.get(m.id)?.status === "finished" && (
                      <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => {
                        app.setSkillDraft({ projectId, body: m.text.trim().slice(0, MAX_SKILL_CHARS), truncated: m.text.trim().length > MAX_SKILL_CHARS });
                        app.setView("skills");
                      }}><T3Icon name="skills" /> {t("chat.draftSkill")}</button>
                    )}
                    {!replay && m.role === "assistant" && m.runId && cards.get(m.id)?.status === "finished" && runSkillSteps(runStepsOf(m.runId)).length >= SKILL_RUN_MIN_STEPS && (
                      <button className="t3-btn t3-btn--sm t3-btn--ghost" title={t("learn.saveRunTitle")} onClick={() => {
                        const d = skillDraftFromRun(requestOf(m.runId!, m.id), runStepsOf(m.runId!));
                        app.setSkillDraft({ projectId, body: d.body, truncated: false, name: d.name, description: d.description, fromRun: true });
                        app.setView("skills");
                      }}><i className="codicon codicon-record" aria-hidden="true" /> {t("learn.saveRun")}</button>
                    )}
                    {!replay && m.role === "assistant" && m.runId && m.text.trim() && rateable(cards.get(m.id)) && (
                      <span className="vote" role="group" aria-label={t("auto.voteGroup")}>
                        <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-pressed={votes[m.runId] === "up"} title={t("auto.voteUp")} aria-label={t("auto.voteUp")} onClick={() => vote(m.runId!, "up")}><i className="codicon codicon-thumbsup" aria-hidden="true" /></button>
                        <button className="t3-btn t3-btn--sm t3-btn--ghost" aria-pressed={votes[m.runId] === "down"} title={t("auto.voteDown")} aria-label={t("auto.voteDown")} onClick={() => vote(m.runId!, "down")}><i className="codicon codicon-thumbsdown" aria-hidden="true" /></button>
                      </span>
                    )}
                  </span>
                </div>
              )}
              {infoFor === m.id && (
                <div className="msg-details" role="region" aria-label={t("msg.detailsTitle")}>
                  <dl className="run-kv">
                    <div className="run-kv-row"><dt className="t3-label">{t("common.agent")}</dt><dd>{m.who ?? t("common.assistant")}</dd></div>
                    {m.model && <div className="run-kv-row"><dt className="t3-label">{t("common.model")}</dt><dd className="t3-data">{m.model}</dd></div>}
                    {(m.tokensOut ?? 0) + (m.tokensIn ?? 0) > 0 && (
                      <div className="run-kv-row"><dt className="t3-label">{t("summary.tokens")}</dt><dd className="t3-data">
                        {t("chat.tokensInOut", { in: fmtTokens(m.tokensIn ?? 0), out: fmtTokens(m.tokensOut ?? 0) })}{m.durationMs !== undefined ? `, ${formatDuration(m.durationMs)}` : ""}
                        {m.timing?.ttftMs != null && `, ${t("chat.firstToken", { time: formatDuration(m.timing.ttftMs) })}`}
                        {m.timing?.tokensPerSec != null && `, ${t("chat.tokensPerSec", { n: formatNumber(m.timing.tokensPerSec) })}`}
                        {!!m.timing?.queuedMs && `, ${t("chat.waitedQueue", { time: formatDuration(m.timing.queuedMs) })}`}
                      </dd></div>
                    )}
                  </dl>
                  {cards.get(m.id) && isPlainRun(cards.get(m.id)!) && <RunSummaryCard summary={cards.get(m.id)!} onOpenRef={app.openDrawing} />}
                </div>
              )}
              {remembering === m.id && (
                <div className="t3-card remember">
                  <p className="t3-faint hint">{project ? t("chat.memoryHintProject") : t("chat.memoryHintAll")}</p>
                  <MemoryForm initial={{ body: rememberDraft(m.text), kind: "fact", inProject: !!project }} {...(project ? { projectName: project.name } : {})} submitLabel={t("chat.saveMemory")}
                    onCancel={() => setRemembering(undefined)} onSave={(d) => remember(m.id, d)} />
                </div>
              )}
            </div>
            {cards.get(m.id) && !isPlainRun(cards.get(m.id)!) && (
              <div className="turn">
                <RunSummaryLine summary={cards.get(m.id)!} onOpenRef={app.openDrawing} onReview={(id) => (setInspecting(false), setReviewing(id))}
                  onOpenSource={(src) => {
                    const c = citeMaps.get(cards.get(m.id)!.runId)?.get(src.cite!.n);
                    if (c) (setReviewing(null), setInspecting(false), setSource(c));
                  }}
                  onUndo={(u) => core.call("changeset.undo", { changeSetId: u.changeSetId, itemId: u.itemId })}
                  onSaveRecipe={(callId) => setSavingRecipe({ messageId: m.id, conversationId: cards.get(m.id)!.conversationId, callId })} />
                {savingRecipe?.messageId === m.id && (
                  <SaveRecipeDialog conversationId={savingRecipe.conversationId} callId={savingRecipe.callId} onCancel={() => setSavingRecipe(undefined)}
                    onSaved={(r) => (setSavingRecipe(undefined), setComposerNote({ text: t("msg.recipeSaved", { name: r.title }) }))} />
                )}
              </div>
            )}
            </Fragment>
          ))}
          {thread.activeRun && !thread.activeRun.queued && !thread.activeRun.working && !thread.activeRun.messageId && !Object.values(thread.tools).some((x) => x.status === "running" || x.status === "asking") && (
            <RunProgress label={thread.activeRun.starting ? t("progress.starting", { name: thread.activeRun.model || t("chat.thisAgent") }) : t("progress.thinking")} {...(thread.activeRun.startedAt ? { since: thread.activeRun.startedAt } : {})} />
          )}
          {thread.activeRun?.working && !thread.activeRun.queued && !pendingPermission(thread) && (
            <RunProgress label={thread.activeRun.working.name ? t("progress.stillRunning", { name: errorLine(thread.activeRun.working.name) }) : t("progress.stillWorking", { name: thread.activeRun.model || t("chat.thisAgent") })} since={thread.activeRun.working.since} />
          )}
          {thread.activeRun?.queued && (
            <div className="queue-wait" role="status">
              <span className="t3-status t3-status--ring" aria-hidden="true" />
              <span>
                {t.rich("chat.queueWait", { server: <b>{thread.activeRun.queued.server}</b>, ahead: thread.activeRun.queued.ahead })}
              </span>
              <span className="t3-faint">{t("chat.queueHint")}</span>
            </div>
          )}
          {fb.notes.filter((n) => !n.runId || !noteAt.has(n.runId)).map(noteRow)}
          {fb.pending.map((c) => (
            <div key={c.consentId} className="turn">
              <ConsentCard c={c} readOnly={!live} onDecide={(decision) => void core.call("consent.respond", { consentId: c.consentId, decision }).catch(() => {})} />
            </div>
          ))}
          {question && live && (
            <div className="turn">
              <QuestionCard key={question.questionId} question={question} onAnswer={(answer) => void core.call("question.respond", { questionId: question.questionId, answer }).catch(() => {})} />
            </div>
          )}
          {asking && live && (
            <div className="turn">
              <PermissionCard key={asking.callId} tool={asking} inProject={!!project} onDecide={(d, reason) => decide(asking.requestId, d, reason)} />
            </div>
          )}
          {current && live && !replay && <SkillRefineCard conversationId={current} messages={thread.messages.length} running={!!thread.activeRun} />}
          {stopped && live && (
            <div className="run-error run-error--guard" role="alert">
              <p className="run-error-text"><b>{t("chat.runStopped")}</b> {stopped.message} <CopyButton text={stopped.message} className="err-copy" /></p>
              <div className="perm-actions">
                <button className="t3-btn t3-btn--sm" onClick={() => void continueRun()}>{t("chat.continue")}</button>
                <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={chooseModel}>{t("chat.chooseModel")}</button>
              </div>
            </div>
          )}
          {thread.lastError && !stopped && (
            <div className="run-error" role="alert">
              <b>{t("chat.runFailed")}</b> {thread.lastError.message}
              {thread.lastError.retryable && <span className="t3-muted"> {t("chat.sendAgain")}</span>}
              <CopyButton text={thread.lastError.message} className="err-copy" />
              {isNoFolderError(thread.lastError.message) && !project?.rootFolder && <div className="perm-actions"><NoFolderButton /></div>}
            </div>
          )}
        </div>

        <div className="composer" hidden={!live}>
          <ChangeBars sets={changes} reviewing={reviewing} onReview={(id) => (setInspecting(false), setReviewing(reviewing === id ? null : id))} />
          {showHelp && <ComposerHelp commands={commands} onClose={() => setShowHelp(false)} />}
          {hubDialog?.kind === "pipeline" && <PipelineRunDialog pipelines={pipelines} {...(hubDialog.task ? { initialTask: hubDialog.task } : {})} onRun={runPipeline} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "parallel" && <ParallelDialog agents={agents} {...(hubDialog.task ? { initialTask: hubDialog.task } : {})} onRun={runParallel} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "group" && <GroupDialog agents={agents} {...(hubDialog.task ? { initialTask: hubDialog.task } : {})} onRun={runGroup} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "recipe" && <RecipeRunDialog projectId={projectId} onRun={runRecipe} onCancel={() => setHubDialog(undefined)} />}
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
              onInsert={() => { addAttachment(skillRef(skillForm.skill, skillForm.args)); setSkillForm(undefined); focusAt(caret); }} />
          )}
          <div className={`box${dragging ? " box--drop" : ""}`}>
            {menu.open && trigger && (
              <ComposerMenu id="composer-menu" items={menuItems} index={menu.index} onPick={pick} onHover={(i) => menuDo({ type: "hover", index: i })} />
            )}
            {trigger?.kind === "skill" && menuItems.length === 0 && (
              <div className="cmenu"><p className="t3-faint cmenu-empty">{t("chat.noSkill", { query: trigger.query })}</p></div>
            )}
            {trigger?.kind === "mention" && menuItems.length === 0 && suggestLoaded === mentionQuery && (
              <div className="cmenu">
                <p className="t3-faint cmenu-empty">{project?.rootFolder ? t("chat.noMention", { query: mentionQuery ?? "" }) : t("chat.setFolderMention")}</p>
                {/* Mouse down here keeps the composer focused, so the menu stays open until the click. */}
                {!project?.rootFolder && <span className="cmenu-action" onMouseDown={(e) => e.preventDefault()}><NoFolderButton className="t3-btn t3-btn--sm t3-btn--ghost" /></span>}
              </div>
            )}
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
            {folderAsk && agent && <FolderAskCard agentName={agent.name} onCancel={() => setFolderAsk(false)} />}
            {sendError && <p className="hint err composer-err" role="alert">{t("chat.notSent", { error: sendError })}</p>}
            {!current && app.linkBanner && (
              <PromptLinkBanner banner={app.linkBanner} agentName={allAgents.find((a) => a.id === (app.linkBanner?.kind === "opened" ? app.linkBanner.agent : undefined))?.name} onDismiss={app.dismissLinkBanner}
                teamHint={{ teams: teamsOn ? linkTeams : [], picked: pendingTeam?.id, onUse: (x) => setPendingTeam(x), onUndo: () => setPendingTeam(undefined) }} />
            )}
            {teamPick && teamPick !== "loading" && <TeamPickDialog teams={teamPick} title={t("tchat.cmdTeamPick")} onPick={(x) => void joinTeam(x)} onCancel={() => setTeamPick(undefined)} />}
            {planLock && <p className="hint plan-lock" role="status"><i className="codicon codicon-lock" aria-hidden="true" /> {t("tchat.planLock")}</p>}
            {composerNote && <p className={`hint composer-err${composerNote.error ? " err" : " t3-muted"}`} role={composerNote.error ? "alert" : "status"}>{composerNote.text}</p>}
            <input ref={fileInput} type="file" multiple hidden accept={UPLOAD_ACCEPT}
              onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void addFiles(f); }} />
            <label className="sr-only" htmlFor="prompt">{t("chat.message")}</label>
            <textarea id="prompt" ref={prompt} rows={2} value={text} className={lean ? "prompt--cli" : undefined}
              onChange={(e) => {
                // The first letters typed on the new-chat screen start the agent while the rest is typed.
                if (!current && !text && e.target.value) void warmAgent(agentId, undefined);
                setText(e.target.value); setCaret(e.target.selectionStart); setDismissed(undefined);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={onKey}
              onPaste={onPaste}
              onBlur={() => menuDo({ type: "hide" })}
              role="combobox" aria-expanded={menu.open} aria-controls="composer-menu" aria-autocomplete="list"
              {...(menu.open ? { "aria-activedescendant": `composer-menu-${menu.index}` } : {})}
              placeholder={groupRun ? t("chat.groupSayPh") : lean ? t("composer.cliPh") : t("chat.promptPh")} />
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
              {teamStatus && <ComposerLead status={teamStatus} />}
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
                      accounts, accountId, onAccount: setAccountId,
                      auto: { id: AUTO_MODEL_ACCOUNT, label: autoPoolSize ? t("auto.pickerAuto", { count: autoPoolSize }) : t("auto.pickerAutoEmpty"), note: autoPoolSize ? t("auto.pickerNote") : t("auto.pickerSetUp"), title: t("auto.pickerTitle") },
                      models, modelId: model, autoModel, onModel: setModel,
                      emptyNote: modelError ? t("chat.notReachable") : t("chat.loadingModels"),
                      ...(selectedModel?.caps.reasoning ? { effort: { value: reasoning, onChange: setReasoning } } : {}),
                    },
                  } : {})}
                  notes={amNotes} />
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
                {startTasks.map((task) => (
                  <button key={task.icon} type="button" className="t3-card chat-start-task" onClick={() => {
                    const next = [text.trimEnd(), task.prompt].filter(Boolean).join("\n\n");
                    setText(next);
                    setDismissed(undefined);
                    focusAt(next.length);
                  }}>
                    <Glyph name={task.icon} />
                    <span>{task.label}</span>
                    <i className="codicon codicon-arrow-right" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {reviewed && <ChangeSetPanel key={reviewed.id} changeSet={reviewed} onClose={() => setReviewing(null)} />}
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
