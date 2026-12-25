import { type ConsentDecision, CODE_RUN_TOOL, CODE_SEARCH_TOOL, MAX_SKILL_CHARS, runSkillSteps, skillDraftFromRun, SKILL_RUN_MIN_STEPS, splitAnswer, type AgentDescriptor, type BusEvent, type Conversation, type DrawingRef, type ImageAttachment, type KnowledgeCitation, type PermissionDecision, type RunStep, type RunSummary } from "@t3lab/protocol";
import { Fragment, memo, useState, type ReactNode, type RefObject } from "react";
import { lazyPart } from "../core/lazyPreload";
import { splitBlocks } from "../core/clipboard";
import { fmtTokens, rememberDraft } from "../core/context";
import { guardStop, orchestrationOfCall, pendingQuestion, scriptOutputForUser, type RetryCaution, type ThreadState, type ThreadTool } from "../core/thread";
import type { RunStepBlocks, ToolRowsMode } from "../core/steps";
import type { ReplayState } from "../core/replay";
import { formatDuration, formatNumber, type MessageKey, useT } from "../i18n";
import { riskLabel } from "../i18n/labels";
import { AnswerTable, CodeBlock, type FenceArtifactType } from "./AnswerBlocks";
import { ArtifactCard } from "./ArtifactCard";
import { openOnCard, shownVersion, type OpenArtifact } from "./ArtifactSlot";
import { AnswerText, KnowledgeRowNote } from "./Citations";
import { CliAnswer, cliSteps, isCliAnswer } from "./CliAnswer";
import { ClampedText } from "./ClampedText";
import { CopyButton } from "./CopyButton";
import { isNoFolderError } from "./FolderAsk";
import { DelegateRow, QuestionCard } from "./HubParts";
import { ConsentCard, type fallbackState } from "./LiveView";
import type { MemoryDraft } from "./MemoryForm";
import { MessageChips } from "./ComposerParts";
import { ModelChangesCard } from "./ModelChangesCard";
import { NoFolderButton } from "./ProjectBar";
import { RunSteps, StepLine } from "./RunSteps";
import { RunSummaryCard, RunSummaryLine, isPlainRun } from "./RunSummaryCard";
import { T3Icon } from "./T3Icon";
import { splitStream, useSmoothStream } from "./useSmoothStream";
import { NoteRow } from "./NoteRow";
import { AnswerMenu, type AnswerMenuItem } from "./AnswerMenu";

const HandoffNote = lazyPart(() => import("./Hub2Parts").then((m) => m.HandoffNote));
const OrchestrationCard = lazyPart(() => import("./Hub2Parts").then((m) => m.OrchestrationCard));
const ProposalCard = lazyPart(() => import("./Hub2Parts").then((m) => m.ProposalCard));
const SaveRecipeDialog = lazyPart(() => import("./RecipeParts").then((m) => m.SaveRecipeDialog));
const SkillProposalCard = lazyPart(() => import("./LearningParts").then((m) => m.SkillProposalCard));
const SkillRefineCard = lazyPart(() => import("./SkillRefineCard").then((m) => m.SkillRefineCard));
const MemberChatHeader = lazyPart(() => import("./TeamChatParts").then((m) => m.MemberChatHeader));
const TeamNoteRow = lazyPart(() => import("./TeamChatParts").then((m) => m.TeamNoteRow));
const MemoryForm = lazyPart(() => import("./MemoryForm").then((m) => m.MemoryForm));
const UiBlockView = lazyPart(() => import("./UiBlocks").then((m) => m.UiBlockView));
const AgentLanes = lazyPart(() => import("./AgentLanes").then((m) => m.AgentLanes));

/** `remembering` value for the /remember form above the composer. */
export const COMPOSER_MEMORY = "composer";

/** Answers of our own models (the Assistant, agent presets) can be rated: the vote teaches the router. */
const rateable = (s: RunSummary | undefined): boolean => !!s && s.status === "finished" && (s.actor.kind === "model" || !!s.agentId?.startsWith("preset-"));

const TOOL_STATUS: Record<ThreadTool["status"], [string, MessageKey]> = {
  queued: ["t3-status--ring", "common.waiting"],
  asking: ["t3-status--warn", "chat.toolAsking"],
  running: ["t3-status--run", "common.running"],
  done: ["t3-status--ok", "common.done"],
  error: ["t3-status--err", "common.failed"],
  denied: ["t3-status--err", "chat.toolDenied"],
  stopped: ["t3-status--ring", "common.stopped"],
};

const fmtMs = (ms: number) => formatDuration(ms);
const codeOf = (args: unknown) => (typeof (args as { code?: unknown } | null)?.code === "string" ? (args as { code: string }).code : "");
export const imageSrc = (i: ImageAttachment) => `data:${i.mediaType};base64,${i.data}`;

/** "45 s" under a minute, then "2:30". */
export function elapsedLabel(secs: number): string {
  return secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

/** The first line of a failed tool's result: the reason shown in the row ("Revit add-in not running"). */
export function errorLine(result: string | undefined): string {
  const line = (result ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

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
        {tool.result !== undefined && (output ? <ClampedText className="t3-data script-output" text={output} /> : <p className="t3-faint hint">{t("chat.scriptNoOutput")}</p>)}
        {children.length > 0 && (
          <div className="script-calls" aria-label={t("chat.scriptStepsLabel")}>
            {children.map((c) => <ToolRow key={c.callId} tool={c} tools={tools} onOpenRef={onOpenRef} />)}
          </div>
        )}
        <details className="script-tech">
          <summary className="t3-faint">{t("chat.scriptDetails")}</summary>
          <pre className="t3-data script-code">{codeOf(tool.args)}</pre>
          {s?.limit && <p className="t3-muted hint">{t("chat.scriptLimit", { limit: s.limit })}</p>}
          {tool.result !== undefined && <ClampedText className="t3-data" text={tool.result} />}
        </details>
      </div>
    </details>
    {tool.refs && <SheetRefs refs={tool.refs} onOpen={onOpenRef} />}
    </>
  );
}

/** How long a finished answer stays plain text while its caret fades out (a little over --t3-dur-exit). */
export const CARET_OUT_MS = 120;

/**
 * A streaming answer, drawn in batches of about 40 ms (useSmoothStream). The newest batches fade in
 * as their own spans; the answer is plain text until it is done, so a span never splits Markdown.
 */
function StreamText({ text, streaming, onCommit }: { text: string; streaming: boolean; onCommit: () => void }) {
  const { head, parts } = splitStream(useSmoothStream(text, streaming, onCommit));
  return <>{head}{parts.map((p) => <span key={p.key} className="stream-chunk">{p.text}</span>)}</>;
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

/** What the thread asks of ChatView: every callback is stable (useStable), so a key press gives the list no new props. */
export interface MessageListActions {
  openChat(conversationId: string): void;
  childEvents(conversationId: string, events: BusEvent[]): void;
  openRef(r: DrawingRef): void;
  openSource(c: KnowledgeCitation): void;
  review(changeSetId: string): void;
  undo(u: { changeSetId: string; itemId: string }): Promise<unknown>;
  noted(text: string): void;
  vote(runId: string, vote: "up" | "down" | null): Promise<void>;
  remember(messageId: string, d: MemoryDraft): Promise<void>;
  setRemembering(id: string | undefined): void;
  draftSkill(body: string): void;
  /** Asks the Core for a task card from this answer (TK17); the approval card shows it first. */
  makeTask(text: string): void;
  saveRun(request: string, steps: RunStep[]): void;
  openAsArtifact(type: FenceArtifactType, code: string): Promise<unknown>;
  openArtifact(o: OpenArtifact): void;
  continueRun(): void;
  chooseModel(): void;
  /** Sends the last message again after a failed run. */
  retryRun(): void;
  /** Puts the last message into the composer. */
  editLast(): void;
  answerQuestion(questionId: string, answer: string): void;
  consent(consentId: string, decision: ConsentDecision): void;
  proposal(id: string, change: { status: "active"; body?: string; kind?: string; inProject?: boolean; acceptFlagged?: boolean } | "reject"): Promise<void>;
  loadOlder(): void;
  onScroll(box: HTMLDivElement): void;
  followStream(): void;
  /** Several agents (CX12, CX13): stop one lane or the whole message, keep an answer, ask a judge. */
  stopRun(runId: string): void;
  pick(orchestrationId: string, index: number | null): Promise<void>;
  judge(orchestrationId: string, judgeId: string): Promise<void>;
}

export interface MessageListProps {
  thread: ThreadState;
  current: string | undefined;
  replay: ReplayState | null;
  hidden: boolean;
  projectId: string | undefined;
  project: { name: string; rootFolder: string | null } | undefined;
  toolRows: ToolRowsMode;
  cards: Map<string, RunSummary>;
  runSteps: RunStepBlocks;
  wallOfRun: Map<string, number>;
  runTokens: Map<string, number>;
  leanRuns: Set<string>;
  groundedRuns: Set<string>;
  citeMaps: Map<string, Map<number, KnowledgeCitation>>;
  noteAt: Map<string, string>;
  fb: ReturnType<typeof fallbackState>;
  ending: ReadonlySet<string>;
  remembering: string | undefined;
  historyTarget: { conversationId: string; messageId: string } | undefined;
  hasOlder: boolean;
  olderLoading: boolean;
  convTeam: Conversation["team"] | undefined;
  /** Agents that can judge a compare (ready, can be given work). */
  judges: readonly AgentDescriptor[];
  /** The artifact open in the side slot: its card shows as active. */
  openArt: OpenArtifact | null;
  artInSlot: boolean;
  /** The new-chat screen: the greeting instead of the empty-chat title. */
  start: boolean;
  greeting: MessageKey;
  /** "Make a task" is on (Settings → Features) and the chat has a project. */
  canMakeTask?: boolean;
  /** The user message that can be edited and sent again. */
  editId?: string | undefined;
  /** Retry for the failed run: what it leaves out and why to look first. */
  retry?: { missing: readonly string[]; caution?: RetryCaution | undefined; disabled: boolean } | undefined;
  scroller: RefObject<HTMLDivElement>;
  historyMessage: RefObject<HTMLDivElement>;
  actions: MessageListActions;
}

/** Times MessageList rendered: the CX02 test checks that a key press does not add one. */
export const messageListRenders = { count: 0 };

/**
 * The chat's thread (CX02): every message, tool row, note and card of the open chat, and the
 * cards at its end (consent, question, guard stop, error). Memoised: it takes the thread and
 * stable callbacks only, so typing in the composer never draws it again.
 */
export const MessageList = memo(function MessageList(p: MessageListProps) {
  messageListRenders.count++;
  const t = useT();
  const { thread, current, replay, actions: act, cards, runSteps } = p;
  const live = !replay;
  /** Thumbs up / down per run (they teach the router's scores). */
  const [votes, setVotes] = useState<Record<string, "up" | "down">>({});
  /** The answer whose Details (agent, model, tokens, speed, plain run summary) are open. */
  const [infoFor, setInfoFor] = useState<string>();
  /** "Save as recipe" pressed under the run of this message: the script call to save. */
  const [savingRecipe, setSavingRecipe] = useState<{ messageId: string; conversationId: string; callId: string }>();
  const vote = (runId: string, v: "up" | "down") => {
    const next = votes[runId] === v ? null : v;
    act.vote(runId, next).then(() => setVotes((x) => {
      const y = { ...x };
      if (next) y[runId] = next;
      else delete y[runId];
      return y;
    })).catch(() => {});
  };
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
  /** The card of one artifact version, where its tool row is. */
  const artifactCard = (key: string, mark: { id: string; version: number }, agent?: string) => {
    const a = thread.artifacts?.[mark.id];
    if (!a) return null;
    const by = a.versions.find((v) => v.version === mark.version)?.by ?? agent;
    return (
      <ArtifactCard key={key} title={a.title} type={a.type} version={mark.version} {...(by ? { agent: by } : {})} deleted={!!a.deleted}
        active={p.artInSlot && p.openArt?.id === a.id && shownVersion(a, p.openArt) === mark.version}
        onOpen={() => act.openArtifact(openOnCard(a, mark.version))} />
    );
  };
  const noteRow = (n: { id: string; text: string }) => <NoteRow key={n.id} icon="arrow-swap" className="fallback-note">{n.text}</NoteRow>;
  const noCites = new Map<number, KnowledgeCitation>();
  const question = pendingQuestion(thread);
  const stopped = guardStop(thread);
  const orchestration = (key: string, id: string): ReactNode => {
    const o = thread.orchestrations[id];
    if (!o) return null;
    if (o.kind === "multi") {
      return <AgentLanes key={key} o={o} live={live} judges={p.judges} onOpenChat={act.openChat} onStop={act.stopRun} onPick={(i) => act.pick(o.id, i)} onJudge={(j) => act.judge(o.id, j)} />;
    }
    return <OrchestrationCard key={key} o={o} onOpenChat={act.openChat} onChildEvents={act.childEvents} />;
  };

  /** One answer's actions: Copy stays in sight; the rest is in the "…" menu (CX05). */
  const answerActions = (m: ThreadState["messages"][number]) => {
    const card = cards.get(m.id);
    const items: AnswerMenuItem[] = [];
    if (m.role === "assistant" && (m.model || (m.tokensOut ?? 0) + (m.tokensIn ?? 0) > 0 || card)) {
      items.push({ key: "details", icon: "info", label: t("summary.details"), title: t("msg.detailsTitle"), checked: infoFor === m.id, act: () => setInfoFor((x) => (x === m.id ? undefined : m.id)) });
    }
    if (m.text && current && !m.id.startsWith("call:")) {
      items.push({ key: "remember", icon: "bookmark", label: t("chat.rememberThis"), checked: p.remembering === m.id, act: () => act.setRemembering(p.remembering === m.id ? undefined : m.id) });
    }
    if (p.canMakeTask && !replay && m.role === "assistant" && m.text.trim() && !m.streaming && !m.id.startsWith("call:")) {
      items.push({ key: "task", icon: "checklist", label: t("chat.makeTask"), act: () => act.makeTask(m.text) });
    }
    if (!replay && m.role === "assistant" && m.text.trim() && card?.status === "finished") {
      items.push({ key: "skill", icon: "lightbulb", label: t("chat.draftSkill"), act: () => act.draftSkill(m.text.trim().slice(0, MAX_SKILL_CHARS)) });
    }
    if (!replay && m.role === "assistant" && m.runId && card?.status === "finished" && runSkillSteps(runStepsOf(m.runId)).length >= SKILL_RUN_MIN_STEPS) {
      items.push({ key: "run", icon: "record", label: t("learn.saveRun"), title: t("learn.saveRunTitle"), act: () => act.saveRun(requestOf(m.runId!, m.id), runStepsOf(m.runId!)) });
    }
    if (!replay && m.role === "assistant" && m.runId && m.text.trim() && rateable(card)) {
      items.push({ key: "up", icon: "thumbsup", label: t("auto.voteUp"), checked: votes[m.runId] === "up", act: () => vote(m.runId!, "up") });
      items.push({ key: "down", icon: "thumbsdown", label: t("auto.voteDown"), checked: votes[m.runId] === "down", act: () => vote(m.runId!, "down") });
    }
    return (
      <span className="msg-actions">
        {m.text.trim() && !m.streaming && <CopyButton text={m.text} />}
        {m.id === p.editId && (
          <button type="button" className="t3-icon-btn" aria-label={t("chat.editLast")} title={t("chat.editLast")} onClick={() => act.editLast()}>
            <i className="codicon codicon-edit" aria-hidden="true" />
          </button>
        )}
        {items.length > 0 && <AnswerMenu items={items} />}
      </span>
    );
  };

  return (
    <div className={`msgs${p.hidden ? " pane-off" : ""}`} ref={p.scroller} aria-hidden={p.hidden} onScroll={(e) => act.onScroll(e.currentTarget)}>
      {p.hasOlder && !replay && (
        <button className="t3-btn t3-btn--sm t3-btn--ghost older-btn" disabled={p.olderLoading} onClick={() => act.loadOlder()}>{p.olderLoading ? t("chat.loadingOlder") : t("chat.loadOlder")}</button>
      )}
      {p.convTeam?.role === "member" && <MemberChatHeader team={p.convTeam} onOpenChat={act.openChat} />}
      {thread.parent && p.convTeam?.role !== "member" && (
        <NoteRow icon="arrow-up" className="parent-link">
          <span>{t.rich("chat.delegated", { agent: <b>{thread.parent.label}</b> })}</span>
          <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => act.openChat(thread.parent!.conversationId)}>{t("chat.openAsker")}</button>
        </NoteRow>
      )}
      {thread.messages.length === 0 && (
        <div className="empty-view">
          <div>
            <h1 className="t3-display">{p.start ? t(p.greeting) : t("chat.emptyTitle")}</h1>
            {!p.start && <p className="t3-muted">{t("chat.emptyText")}</p>}
          </div>
        </div>
      )}
      {thread.messages.map((m) => runSteps.hide.has(m.id) ? null : m.handoff ? <HandoffNote key={m.id} h={m.handoff} />
        : m.teamNote ? <TeamNoteRow key={m.id} n={m.teamNote} />
        : m.orchestrationId && thread.orchestrations[m.orchestrationId] ? (
          <div key={m.id} className="turn">{orchestration(m.id, m.orchestrationId)}</div>
        ) : m.proposalId && thread.proposals[m.proposalId] ? (
          <div key={m.id} className="turn">
            <ProposalCard p={thread.proposals[m.proposalId]!} {...(p.project ? { projectName: p.project.name } : {})}
              onAccept={(acceptFlagged) => act.proposal(m.proposalId!, { status: "active", ...(acceptFlagged ? { acceptFlagged } : {}) })}
              onEdit={(body, kind, inProject, acceptFlagged) => act.proposal(m.proposalId!, { status: "active", body, kind, inProject, ...(acceptFlagged ? { acceptFlagged } : {}) })}
              onReject={() => act.proposal(m.proposalId!, "reject")} />
          </div>
        ) : m.skillProposalId && thread.skillProposals?.[m.skillProposalId] ? (
          <div key={m.id} className="turn">
            <SkillProposalCard p={thread.skillProposals[m.skillProposalId]!.proposal} status={thread.skillProposals[m.skillProposalId]!.status} {...(thread.skillProposals[m.skillProposalId]!.via ? { via: thread.skillProposals[m.skillProposalId]!.via! } : {})} />
          </div>
        ) : m.artifact && thread.artifacts?.[m.artifact.id] ? (
          <div key={m.id} className="turn">{artifactCard(m.id, m.artifact, m.who)}</div>
        ) : m.compaction ? (
        <div key={m.id} className="turn compact-note">
          <NoteRow icon="fold">{t("chat.summarised")}</NoteRow>
          <details>
            <summary className="t3-faint">{t("chat.showSummary", { turns: t("chat.turns", { count: m.compaction.turns }), method: m.compaction.method === "model" ? t("chat.byModel") : t("chat.plainExtract"), before: fmtTokens(m.compaction.tokensBefore), after: fmtTokens(m.compaction.tokensAfter) })}</summary>
            <pre className="compact-summary">{m.compaction.summary}</pre>
          </details>
        </div>
      ) : (
        <Fragment key={m.id}>
        {m.runId && p.noteAt.get(m.runId) === m.id && p.fb.notes.filter((n) => n.runId === m.runId).map(noteRow)}
        <div className={`turn turn--${m.role}${m.compacted ? " turn--compacted" : ""}`} title={m.compacted ? t("chat.compactedTitle") : undefined}
          {...(p.historyTarget?.conversationId === current && p.historyTarget?.messageId === m.id ? { ref: p.historyMessage, tabIndex: -1 } : {})}>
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
          {m.attachments && <MessageChips items={m.attachments} onOpenRef={act.openRef} />}
          <div className={m.role === "user" ? "u-bubble" : `a-text${m.runId && p.leanRuns.has(m.runId) ? " a-text--cli" : ""}`}>
            {isCliAnswer(m, p.leanRuns) && !m.streaming && !p.ending.has(m.id) && m.text && m.runId ? (
              // CLI mode: terminal output with a "CLI" label, the run's tokens and its script steps as `$` lines.
              <CliAnswer text={m.text} steps={p.noteAt.get(m.runId) === m.id ? cliSteps(thread.messages.filter((x) => x.runId === m.runId).flatMap((x) => x.toolCallIds ?? []).map((id) => thread.tools[id]), thread.tools) : []}
                {...(p.runTokens.get(m.runId) ? { tokens: p.runTokens.get(m.runId)! } : {})} />
            ) : m.role === "assistant" && !m.streaming && !p.ending.has(m.id) && m.text && !(m.runId && p.leanRuns.has(m.runId)) ? (
              // BIM UI blocks (P5): ```t3ui parts become views with actions; the rest is the answer text.
              splitAnswer(m.text).map((part, i) => part.kind === "block"
                ? <UiBlockView key={i} block={part.block} {...(current ? { conversationId: current } : {})} onOpenRef={act.openRef} />
                : splitBlocks(part.text).map((b, j) => b.kind === "code" ? <CodeBlock key={`${i}.${j}`} lang={b.lang} code={b.code} {...(replay ? {} : { onOpenArtifact: (type: FenceArtifactType) => act.openAsArtifact(type, b.code) })} />
                  : b.kind === "table" ? <AnswerTable key={`${i}.${j}`} rows={b.rows} />
                  : <AnswerText key={`${i}.${j}`} text={b.text} citations={(m.runId && p.citeMaps.get(m.runId)) || noCites} grounded={!!m.runId && p.groundedRuns.has(m.runId)} onOpenRef={act.openRef} onOpenFile={act.openSource} />))
            ) : m.streaming || p.ending.has(m.id) ? (
              <StreamText text={m.text} streaming={m.streaming} onCommit={act.followStream} />
            ) : (
              m.text
            )}
            {(m.streaming || p.ending.has(m.id)) && <span className={`caret${m.streaming ? "" : " caret--done"}`} aria-hidden="true" />}
          </div>
          {m.runId && runSteps.anchor.get(m.runId) === m.id && (
            <RunSteps tools={(runSteps.byRun.get(m.runId) ?? []).map((id) => thread.tools[id]!).filter(Boolean)} running={thread.activeRun?.runId === m.runId} mode={p.toolRows}
              {...(thread.activeRun?.runId === m.runId && thread.activeRun.startedAt ? { startedAt: thread.activeRun.startedAt } : {})}
              {...(p.wallOfRun.get(m.runId) ? { wallMs: p.wallOfRun.get(m.runId)! } : {})} />
          )}
          {m.toolCallIds?.filter((id) => !runSteps.grouped.has(id)).map((id) => {
            const tool = thread.tools[id];
            if (!tool) return null;
            if (thread.delegations[id]) return <DelegateRow key={id} delegation={thread.delegations[id]!} tool={tool} onOpenChat={act.openChat} onChildEvents={act.childEvents} />;
            const o = orchestrationOfCall(thread, id);
            // Subagents are one compact row of their own ("4 subagents · 4 working"); the others keep their tool row above the card.
            if (o) return o.kind === "subagents" ? orchestration(id, o.id) : <Fragment key={id}><ToolRow tool={tool} tools={thread.tools} onOpenRef={act.openRef} />{orchestration(`${id}:o`, o.id)}</Fragment>;
            // "Find tools" is the model looking up signatures: noise in the chat (it stays in Live graph and Sequence).
            if (tool.toolId === CODE_SEARCH_TOOL) return null;
            // An artifact the call made: its card, where the tool row was (E.6.1).
            if (tool.artifact && thread.artifacts?.[tool.artifact.id]) return artifactCard(id, tool.artifact, m.who);
            return <ToolRow key={id} tool={tool} tools={thread.tools} onOpenRef={act.openRef} />;
          })}
          {!m.streaming && (m.text || (m.role === "assistant" && (m.tokensOut ?? 0) + (m.tokensIn ?? 0) > 0)) && (
            <div className="t3-faint meta msg-meta">
              {/* Shown on hover or keyboard focus of the message, not under every answer. */}
              {answerActions(m)}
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
              {cards.get(m.id) && isPlainRun(cards.get(m.id)!) && <RunSummaryCard summary={cards.get(m.id)!} onOpenRef={act.openRef} />}
            </div>
          )}
          {p.remembering === m.id && (
            <div className="t3-card remember">
              <p className="t3-faint hint">{p.project ? t("chat.memoryHintProject") : t("chat.memoryHintAll")}</p>
              <MemoryForm initial={{ body: rememberDraft(m.text), kind: "fact", inProject: !!p.project }} {...(p.project ? { projectName: p.project.name } : {})} submitLabel={t("chat.saveMemory")}
                onCancel={() => act.setRemembering(undefined)} onSave={(d) => act.remember(m.id, d)} />
            </div>
          )}
        </div>
        {cards.get(m.id) && !isPlainRun(cards.get(m.id)!) && (
          <div className="turn">
            <RunSummaryLine summary={cards.get(m.id)!} onOpenRef={act.openRef} onReview={act.review}
              onOpenSource={(src) => {
                const c = p.citeMaps.get(cards.get(m.id)!.runId)?.get(src.cite!.n);
                if (c) act.openSource(c);
              }}
              onUndo={act.undo}
              onSaveRecipe={(callId) => setSavingRecipe({ messageId: m.id, conversationId: cards.get(m.id)!.conversationId, callId })} />
            {savingRecipe?.messageId === m.id && (
              <SaveRecipeDialog conversationId={savingRecipe.conversationId} callId={savingRecipe.callId} onCancel={() => setSavingRecipe(undefined)}
                onSaved={(r) => (setSavingRecipe(undefined), act.noted(t("msg.recipeSaved", { name: r.title })))} />
            )}
          </div>
        )}
        </Fragment>
      ))}
      {p.fb.notes.filter((n) => !n.runId || !p.noteAt.has(n.runId)).map(noteRow)}
      {p.fb.pending.map((c) => (
        <div key={c.consentId} className="turn">
          <ConsentCard c={c} readOnly={!live} onDecide={(decision) => act.consent(c.consentId, decision)} />
        </div>
      ))}
      {question && live && (
        <div className="turn">
          <QuestionCard key={question.questionId} question={question} onAnswer={(answer) => act.answerQuestion(question.questionId, answer)} />
        </div>
      )}
      {current && live && <SkillRefineCard conversationId={current} messages={thread.messages.length} running={!!thread.activeRun} />}
      {stopped && live && (
        <div className="run-error run-error--guard" role="alert">
          <p className="run-error-text"><b>{t("chat.runStopped")}</b> {stopped.message} <CopyButton text={stopped.message} className="err-copy" /></p>
          <div className="perm-actions">
            <button className="t3-btn t3-btn--sm" onClick={() => act.continueRun()}>{t("chat.continue")}</button>
            <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => act.chooseModel()}>{t("chat.chooseModel")}</button>
          </div>
        </div>
      )}
      {thread.lastError && !stopped && (
        <div className="run-error" role="alert">
          <b>{t("chat.runFailed")}</b> {thread.lastError.message}
          {thread.lastError.retryable && !p.retry && <span className="t3-muted"> {t("chat.sendAgain")}</span>}
          <CopyButton text={thread.lastError.message} className="err-copy" />
          {isNoFolderError(thread.lastError.message) && !p.project?.rootFolder && <div className="perm-actions"><NoFolderButton /></div>}
          {p.retry && live && (
            <>
              <div id="retry-notes">
                {p.retry.caution && <p className="hint">{t(p.retry.caution === "changes" ? "chat.retryChanges" : "chat.retryExternal")}</p>}
                {p.retry.missing.length > 0 && <p className="hint">{t("chat.retryWithout", { names: p.retry.missing.join(", ") })}</p>}
              </div>
              <div className="perm-actions">
                <button type="button" className="t3-btn t3-btn--sm" disabled={p.retry.disabled} title={t("chat.retryTitle")} aria-describedby="retry-notes" onClick={() => act.retryRun()}>{t("chat.retry")}</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
});
