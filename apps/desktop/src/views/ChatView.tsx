import { MAX_ATTACHMENTS, MAX_IMAGES, modelKeyOf, offersRemember, RISK_LABEL, type ToolRisk, type BusEvent, type AgentDescriptor, type AttachmentRef, type ContextSnapshot, type Conversation, type DrawingRef, type ImageAttachment, type MentionSuggestion, type ModelInfo, type PermissionDecision, type Project, type ProviderAccount, type ReasoningLevel, type Skill } from "@t3lab/protocol";
import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { useAppState } from "../core/appState";
import { applyPick, closedMenu, detectTrigger, filterCommands, filterSkills, mentionRef, menuKey, menuReducer, missingArgs, parseCommand, refKey, removeMention, searchAttachment, skillArgs, skillRef, toBase64, uploadKind, uploadRefusal, type DraftAttachment, type SlashCommand } from "../core/composer";
import { ComposerHelp, ComposerMenu, DraftChips, MessageChips, SkillForm, type MenuItem } from "./ComposerParts";
import { changeSetById, continueRequest, emptyThread, guardStop, handoffTarget, openChangeSets, orchestrationOfCall, pendingPermission, pendingQuestion, reduceThread, runCards, type ThreadState, type ThreadTool } from "../core/thread";
import { DelegateRow, QuestionCard } from "./HubParts";
import { HandoffDialog, HandoffNote, OrchestrationCard, ParallelDialog, PipelineRunDialog, ProposalCard } from "./Hub2Parts";
import type { Pipeline } from "@t3lab/protocol";
import { useCore, useOpenChat } from "../core/useCore";
import { ChangeSetPanel } from "./ChangeSetPanel";
import { ProjectChecks } from "./ProjectChecks";
import { ChangeBars } from "./ChangeBars";
import { RunSummaryCard } from "./RunSummaryCard";
import { contextMeter, fmtTokens, rememberDraft } from "../core/context";
import { ContextPanel } from "./ContextPanel";
import { MemoryForm, type MemoryDraft } from "./MemoryForm";
import { AnswerText, KnowledgeRowNote, SourcePanel } from "./Citations";
import { citationsOfRun } from "../core/citations";
import type { KnowledgeCitation } from "@t3lab/protocol";
import { EPHEMERAL_EVENT_TYPES } from "@t3lab/protocol";
import { ChatTabs, ConsentCard, ReplayBar, RunViews, fallbackState, type ChatTab } from "./LiveView";
import { finishedRuns, replayEvents, replayReducer, startReplay, type ReplayAction, type ReplayState } from "../core/replay";

/** `remembering` value for the /remember form above the composer. */
const COMPOSER_MEMORY = "composer";

/** Events after which the context estimate is asked for again. */
const CONTEXT_EVENTS = new Set(["message.created", "tool.result", "tool.error", "run.finished", "run.failed", "run.cancelled", "context.compacted", "memory.write"]);
const fmtMs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

const TOOL_STATUS: Record<ThreadTool["status"], [string, string]> = {
  queued: ["t3-status--ring", "Waiting"],
  asking: ["t3-status--warn", "Needs approval"],
  running: ["t3-status--run", "Running"],
  done: ["t3-status--ok", "Done"],
  error: ["t3-status--err", "Failed"],
  denied: ["t3-status--err", "Not allowed"],
  stopped: ["t3-status--ring", "Stopped"],
};

/** A short, readable summary of tool arguments: the path if there is one, else compact JSON. */
function argSummary(args: unknown): string {
  if (args && typeof args === "object") {
    const a = args as Record<string, unknown>;
    if (typeof a.path === "string") return a.path;
    if (typeof a.text === "string" && Object.keys(a).length === 1) return `"${a.text}"`;
  }
  const json = JSON.stringify(args ?? {});
  return json === "{}" ? "" : json.length > 80 ? `${json.slice(0, 79)}…` : json;
}

const toolLabel = (t: ThreadTool) => (t.server ? `${t.server} · ${t.name}` : t.name);
const imageSrc = (i: ImageAttachment) => `data:${i.mediaType};base64,${i.data}`;

/** Buttons that open the sheets a tool result points to; the first few, then a count. */
function SheetRefs({ refs, onOpen }: { refs: DrawingRef[]; onOpen: (r: DrawingRef) => void }) {
  const shown = refs.slice(0, 6);
  return (
    <div className="refs">
      {shown.map((r, i) => (
        <button key={`${r.path}:${r.page}:${i}`} className="t3-btn t3-btn--sm ref-btn" title={`${r.path}, page ${r.page}`} onClick={() => onOpen(r)}>
          <i className="codicon codicon-file-pdf" aria-hidden="true" />
          <span className="t3-data">{r.label ?? `Page ${r.page}`}</span>
        </button>
      ))}
      {refs.length > shown.length && <span className="t3-faint t3-data">{refs.length - shown.length} more in the result</span>}
    </div>
  );
}

function ToolRow({ tool, onOpenRef }: { tool: ThreadTool; onOpenRef: (r: DrawingRef) => void }) {
  const [cls, label] = tool.staged && tool.status === "done" ? ["t3-status--warn", "Staged for review"] : TOOL_STATUS[tool.status];
  return (
    <>
    <details className="tool-row">
      <summary>
        <span className={`t3-status ${cls}`} aria-hidden="true" />
        <span className="t3-data tool-name">{toolLabel(tool)}</span>
        <span className="t3-data t3-faint tool-args">{argSummary(tool.args)}</span>
        <span className="grow" />
        <span className="t3-faint tool-state">{label}{tool.durationMs !== undefined && tool.status !== "denied" ? ` · ${fmtMs(tool.durationMs)}` : ""}</span>
      </summary>
      <div className="tool-body">
        {tool.permission && (
          <p className="t3-muted hint tool-why">
            <span className="t3-label">Permission</span> {tool.risk ? `${RISK_LABEL[tool.risk]} · ` : ""}{tool.permission.decision === "allow" ? "Ran" : tool.permission.decision === "ask" ? "Asked you" : "Denied"}: {tool.permission.reason}
          </p>
        )}
        <div className="t3-label">Input</div>
        <pre className="t3-data">{JSON.stringify(tool.args ?? {}, null, 2)}</pre>
        {tool.result !== undefined && (
          <>
            <div className="t3-label">{tool.status === "done" ? "Result" : "Message"}</div>
            <pre className="t3-data">{tool.result}</pre>
          </>
        )}
      </div>
    </details>
    {tool.knowledge && <KnowledgeRowNote k={tool.knowledge} />}
    {tool.refs && <SheetRefs refs={tool.refs} onOpen={onOpenRef} />}
    </>
  );
}

export function PermissionCard({ tool, onDecide, where, inProject = true }: { tool: Pick<ThreadTool, "server" | "name" | "args"> & { via?: string | { label: string }; risk?: ToolRisk; reason?: string }; onDecide: (d: PermissionDecision) => void; where?: string; /** Offer "Always allow in this project" (the desktop, in a chat of a project). */ inProject?: boolean }) {
  const handoff = handoffTarget(tool);
  if (handoff) {
    // A handoff (Hub 2): asked every time, so there is no "Allow for this chat".
    return (
      <section className="perm t3-card" role="alertdialog" aria-labelledby="perm-title">
        <div className="perm-head">
          <span className="t3-label">Hand off this chat?</span>
          <span className="t3-tag">Handoff</span>
        </div>
        <p id="perm-title" className="perm-title">{where ?? "The assistant"} wants to hand this chat to <b>{handoff.label}</b>. It continues here with a summary of the chat.</p>
        {handoff.note && <p className="t3-muted">Note: {handoff.note}</p>}
        <div className="perm-actions">
          <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onDecide("allow_once")} autoFocus>Hand off</button>
          <span className="grow" />
          <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onDecide("deny")}>Keep it here</button>
        </div>
      </section>
    );
  }
  return (
    <section className="perm t3-card" role="alertdialog" aria-labelledby="perm-title">
      <div className="perm-head">
        <span className="t3-label">Approval needed</span>
        <span className="t3-tag">{tool.risk && tool.risk !== "write" ? RISK_LABEL[tool.risk] : "Changes data"}</span>
        {tool.via && <span className="t3-tag tag-via">via {typeof tool.via === "string" ? tool.via : tool.via.label}</span>}
      </div>
      <p id="perm-title" className="perm-title">{where ?? "The assistant"} wants to run <span className="t3-data">{tool.server ? `${tool.server} · ${tool.name}` : tool.name}</span></p>
      {tool.reason && <p className="t3-faint hint perm-why">{tool.reason}</p>}
      <pre className="t3-data perm-args">{JSON.stringify(tool.args ?? {}, null, 2)}</pre>
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => onDecide("allow_once")} autoFocus>Allow once</button>
        {/* Destructive and execute tools ask every time (9.3): nothing to remember. */}
        {offersRemember(tool.risk ?? "write") && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_conversation")}>Allow for this chat</button>}
        {offersRemember(tool.risk ?? "write") && inProject && <button className="t3-btn t3-btn--sm" onClick={() => onDecide("allow_project")}>Always allow in this project</button>}
        <span className="grow" />
        <button className="t3-btn t3-btn--sm t3-btn--danger" onClick={() => onDecide("deny")}>Deny</button>
      </div>
    </section>
  );
}

function ProjectSettings({ project, onSave, onClose }: { project: Project; onSave: (p: { name: string; instructions: string; rootFolder: string | null }) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(project.name);
  const [instructions, setInstructions] = useState(project.instructions);
  const [folder, setFolder] = useState(project.rootFolder ?? "");
  const [error, setError] = useState<string>();
  const save = () =>
    onSave({ name: name.trim() || project.name, instructions, rootFolder: folder.trim() || null }).then(onClose, (e: Error) => setError(e.message));
  return (
    <div className="proj-edit">
      <label className="t3-field">
        <span className="t3-label">Name</span>
        <input className="t3-input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="t3-field">
        <span className="t3-label">Instructions</span>
        <textarea className="t3-textarea" rows={5} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Sent to the model at the start of every chat in this project. For example: the project uses metric units and the ISO 19650 naming rules." />
      </label>
      <label className="t3-field">
        <span className="t3-label">Project folder</span>
        <input className="t3-input t3-data" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="C:\Projects\Riverside" />
        <span className="t3-faint hint">The file tools can only read and write inside this folder.</span>
      </label>
      <ProjectChecks projectId={project.id} />
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => void save()}>Save</button>
        <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

export function ChatView() {
  const core = useCore();
  /** Events of delegates' chats (Hub), so the run summary shows them as nested lanes. */
  const [childEvents, setChildEvents] = useState<Record<string, BusEvent[]>>({});
  const addChildEvents = useCallback((conversationId: string, evs: BusEvent[]) => setChildEvents((x) => ({ ...x, [conversationId]: evs })), []);
  const [projects, setProjects] = useState<Project[]>([]);
  const app = useAppState();
  const { projectId, setProjectId, conversationId: current, setConversationId: setCurrent, draft, setDraft } = app;
  const [editing, setEditing] = useState(false);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [liveThread, setThread] = useState<ThreadState>(emptyThread);
  /** The chat's stored events and those of its child chats (delegates, pipeline steps, parallel children), for the run views (5.7). */
  const [convEvents, setConvEvents] = useState<BusEvent[]>([]);
  const [kidEvents, setKidEvents] = useState<Record<string, BusEvent[]>>({});
  const [tab, setTab] = useState<ChatTab>("chat");
  /** Replay of a finished run: read-only, it only picks how many events are shown. */
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const replayDo = useCallback((a: ReplayAction) => setReplay((r) => (r ? replayReducer(r, a) : r)), []);
  const allEvents = useMemo(() => [...convEvents, ...Object.values(kidEvents).flat()], [convEvents, kidEvents]);
  const shownEvents = useMemo(() => (replay ? replayEvents(replay) : allEvents), [replay, allEvents]);
  const replayThread = useMemo(() => (replay ? shownEvents.filter((e) => e.conversationId === current).reduce(reduceThread, emptyThread) : undefined), [replay, shownEvents, current]);
  const thread = replayThread ?? liveThread;
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [accountId, setAccountId] = useState<string>("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState<string>("");
  const [modelError, setModelError] = useState<string>();
  const [reasoning, setReasoning] = useState<ReasoningLevel | "">("");
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [agentId, setAgentId] = useState("native");
  const agent = agents.find((a) => a.id === agentId);
  /** The native agent uses the provider and model picked here; an external agent brings its own. */
  const usesModel = !agent || agent.caps.choosesModel;
  const [sendError, setSendError] = useState<string>();
  const text = draft.text;
  const setText = (t: string) => setDraft((d) => ({ ...d, text: t }));
  const scroller = useRef<HTMLDivElement>(null);
  const modelPicker = useRef<HTMLSelectElement>(null);
  const agentPicker = useRef<HTMLSelectElement>(null);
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
  /** Hub 2 dialogs above the composer: Run pipeline, Parallel + judge, Hand off to… */
  const [hubDialog, setHubDialog] = useState<{ kind: "pipeline" | "parallel" | "handoff"; task?: string }>();
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  /** The cited passage open in the source panel ("Open file"). */
  const [source, setSource] = useState<KnowledgeCitation>();
  /** "Answer only from sources": the user's choice per chat ("" = a chat not created yet). */
  const [groundedPick, setGroundedPick] = useState<Record<string, boolean>>({});
  /** A knowledge base of the project has "grounded by default" on. */
  const [groundedDefault, setGroundedDefault] = useState(false);
  const [hasKnowledge, setHasKnowledge] = useState(false);

  /* ── Composer keys: `/` commands and `@` mentions (step 17) ── */
  const prompt = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [menu, menuDo] = useReducer(menuReducer, closedMenu);
  /** The text at which the user pressed Esc: the list stays closed until the text changes. */
  const [dismissed, setDismissed] = useState<string>();
  const [suggestions, setSuggestions] = useState<MentionSuggestion[]>([]);
  /** Skills for `$`: loaded when the picker opens. */
  const [skills, setSkills] = useState<Skill[]>([]);
  /** A picked skill with arguments: the small form above the composer. */
  const [skillForm, setSkillForm] = useState<{ skill: Skill; args: Record<string, string> }>();
  /** The query the suggestions are for, so "no match" shows only after the answer. */
  const [suggestLoaded, setSuggestLoaded] = useState<string>();
  const [showHelp, setShowHelp] = useState(false);
  /** A short note under the composer (a refused file, an empty search). */
  const [composerNote, setComposerNote] = useState<{ text: string; error?: boolean }>();
  const [dragging, setDragging] = useState(false);
  const trigger = dismissed === text ? undefined : detectTrigger(text, caret);
  const menuItems: MenuItem[] = useMemo(
    () =>
      trigger?.kind === "slash" ? filterCommands(trigger.query).map((command) => ({ kind: "command" as const, command }))
      : trigger?.kind === "mention" ? suggestions.map((s) => ({ kind: "mention" as const, s }))
      : trigger?.kind === "skill" ? filterSkills(trigger.query, skills).map((skill) => ({ kind: "skill" as const, skill }))
      : [],
    [trigger?.kind, trigger?.query, suggestions, skills],
  );
  useEffect(() => {
    menuDo(trigger ? { type: "show", count: menuItems.length } : { type: "hide" });
  }, [trigger?.kind, menuItems.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The `$` picker: the project's, the user's and the built-in skills, read when it opens.
  const skillOpen = trigger?.kind === "skill";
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
      core.call("composer.suggest", { projectId, query: mentionQuery, limit: 12 }).then((s) => live && (setSuggestions(s), setSuggestLoaded(mentionQuery)), () => live && (setSuggestions([]), setSuggestLoaded(mentionQuery)));
    }, 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [core, projectId, mentionQuery]);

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
    if (draft.attachments.length >= maxAtt) return setComposerNote({ text: snap?.limits ? maxAtt === 1 ? "This model takes one file or document per message." : `This model takes at most ${maxAtt} files and documents per message.` : `At most ${maxAtt} files and documents per message.`, error: true });
    setDraft((d) => ({ ...d, attachments: [...d.attachments, { key, ref, ...(resolved ? { resolved } : {}) }] }));
    if (resolved) return;
    core.call("composer.resolve", { ...(projectId ? { projectId } : {}), ...resolveFor, attachments: [ref] }).then(
      (r) => setAttachment(key, r.attachments[0]?.attachment ? { resolved: r.attachments[0].attachment } : { error: r.attachments[0]?.error ?? "Not attached" }),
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

  /** Files picked with /attach or dropped on the composer: images, PDFs (their text) and text files. */
  const addFiles = async (files: File[]) => {
    setComposerNote(undefined);
    for (const f of files) {
      const refused = uploadRefusal(f.name, f.type, f.size);
      if (refused) {
        setComposerNote({ text: refused, error: true });
        continue;
      }
      const kind = uploadKind(f.name, f.type)!;
      try {
        if (kind === "image") {
          const image: ImageAttachment = { mediaType: f.type as ImageAttachment["mediaType"], data: toBase64(await f.arrayBuffer()), label: f.name };
          setDraft((d) => ({ ...d, images: [...d.images, image].slice(-MAX_IMAGES) }));
        } else if (kind === "text") {
          const body = await f.text();
          if (body.slice(0, 8000).includes("\u0000")) throw new Error(`${f.name} looks like a binary file. Only text files and PDFs can be attached.`);
          addAttachment({ kind: "text", name: f.name, origin: "upload", text: body, size: f.size });
        } else {
          const r = await core.call("composer.resolve", { ...resolveFor, attachments: [], pdf: { name: f.name, data: toBase64(await f.arrayBuffer()) } });
          if (!r.pdf?.attachment || !r.pdf.ref) throw new Error(r.pdf?.error ?? `${f.name} could not be read`);
          addAttachment(r.pdf.ref, r.pdf.attachment);
        }
      } catch (err) {
        setComposerNote({ text: err instanceof Error ? err.message : String(err), error: true });
      }
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    setDragging(false);
    void addFiles([...e.dataTransfer.files]);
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
      case "stop":
        clear();
        if (thread.activeRun) await core.call("run.cancel", { runId: thread.activeRun.runId }).catch(() => {});
        else setComposerNote({ text: "Nothing is running." });
        return;
      case "help":
        clear();
        return setShowHelp(true);
      case "pipeline":
      case "parallel":
      case "handoff":
        clear();
        if (command.name === "pipeline") core.call("pipeline.list", {}).then(setPipelines, () => {});
        return setHubDialog({ kind: command.name, ...(arg ? { task: arg } : {}) });
      case "search": {
        if (!arg) {
          setText("/search ");
          focusAt(8);
          return setComposerNote({ text: "Type what to search for after /search, then press Enter." });
        }
        if (!projectId) return setComposerNote({ text: "Choose a project first. Knowledge bases belong to a project.", error: true });
        try {
          const hits = await core.call("knowledge.search", { projectId, query: arg, limit: 8 });
          clear();
          addAttachment(searchAttachment(arg, hits));
          if (!hits.length) setComposerNote({ text: `No passages found for "${arg}". The empty result is attached; remove it or try other words.` });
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
    const r = applyPick(text, trigger, `@${it.s.name} `);
    setText(r.text);
    focusAt(r.caret);
    addAttachment(mentionRef(it.s));
    menuDo({ type: "hide" });
  };

  // The approvals dock skips requests of the chat on screen; this view shows those inline.
  useEffect(() => {
    setOpenChat(current);
    return () => setOpenChat(undefined);
  }, [current, setOpenChat]);

  const refreshConvs = useCallback(
    () => (projectId ? core.call("conversation.list", { projectId }).then(setConvs).catch(() => {}) : Promise.resolve()),
    [core, projectId],
  );

  useEffect(() => {
    core.call("project.list", {}).then(setProjects).catch(() => {});
  }, [core]);

  useEffect(() => {
    if (!projectId) return;
    core.call("knowledge.list", { projectId }).then((b) => {
      setHasKnowledge(b.length > 0);
      setGroundedDefault(b.some((x) => x.settings?.groundedDefault));
    }, () => setHasKnowledge(false));
  }, [core, projectId]);

  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId, setProjectId]);

  useEffect(() => {
    void refreshConvs();
  }, [refreshConvs]);

  const preferred = useRef<{ accountId: string; model: string }>();
  useEffect(() => {
    Promise.all([core.call("providers.list", {}), core.call("improve.profile", {}).catch(() => undefined)]).then(([a, prof]) => {
      setAccounts(a);
      // The agent profile (Improve view) names the default; else a provider with a key; else the offline mock.
      const p = prof?.current?.profile;
      if (p && a.some((x) => x.id === p.accountId)) preferred.current = { accountId: p.accountId, model: p.model };
      setAccountId((cur) => cur || preferred.current?.accountId || (a.find((x) => x.credential === "env" || x.credential === "keychain") ?? a.find((x) => x.kind === "mock") ?? a[0])?.id || "");
    }).catch(() => {});
  }, [core]);

  // Models always come from the provider at run time.
  useEffect(() => {
    if (!accountId) return;
    setModels([]);
    setModel("");
    setModelError(undefined);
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
    if (!current) return;
    setThread(emptyThread);
    setChildEvents({});
    setConvEvents([]);
    setKidEvents({});
    setReplay(null);
    const off = core.onEvent((e) => {
      if (e.conversationId !== current) return;
      setThread((s) => reduceThread(s, e));
      if (!EPHEMERAL_EVENT_TYPES.has(e.type)) setConvEvents((x) => (x.some((y) => y.id === e.id) ? x : [...x, e]));
      if (e.type === "run.finished" || e.type === "run.failed") void refreshConvs();
      if (CONTEXT_EVENTS.has(e.type)) setCtxTick((t) => t + 1);
    });
    void core.subscribe(current);
    return () => {
      off();
      void core.unsubscribe(current).catch(() => {});
    };
  }, [core, current, refreshConvs]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [thread.messages, thread.tools]);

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
    if (messageId === COMPOSER_MEMORY) setComposerNote({ text: "Saved to memory." });
  };

  const project = projects.find((p) => p.id === projectId);

  const switchProject = (id: string) => {
    setProjectId(id);
    setCurrent(undefined);
    setThread(emptyThread);
    setEditing(false);
  };

  const newProject = async () => {
    const p = await core.call("project.create", { name: `Project ${projects.length + 1}` });
    setProjects((x) => [...x, p]);
    switchProject(p.id);
    setEditing(true);
  };

  const saveProject = async (patch: { name: string; instructions: string; rootFolder: string | null }) => {
    if (!project) return;
    const p = await core.call("project.update", { id: project.id, ...patch });
    setProjects((x) => x.map((q) => (q.id === p.id ? p : q)));
  };

  const decide = (requestId: string | undefined, decision: PermissionDecision) => {
    if (requestId) void core.call("permission.respond", { requestId, decision }).catch(() => {});
  };

  const newChat = async () => {
    const c = await core.call("conversation.create", projectId ? { projectId } : {});
    setConvs((x) => [c, ...x]);
    setCurrent(c.id);
  };

  useEffect(() => {
    // Only agents that can answer now; the rest are turned on in Connections.
    core.call("agents.list", {}).then((a) => setAgents(a.filter((x) => x.kind === "native" || x.status === "ready"))).catch(() => {});
  }, [core]);

  const send = async () => {
    const images = draft.images;
    const atts = draft.attachments;
    if (atts.some((a) => !a.resolved && !a.error)) return setComposerNote({ text: "Still reading an attachment. Send again in a moment." });
    if (atts.some((a) => a.error)) return setComposerNote({ text: "Remove the attachments marked Not attached, then send.", error: true });
    const body = text.trim() || (images.length ? "What is shown here?" : atts.length ? "Read the attached files." : "");
    if (!body || (usesModel && !model) || (agent && agent.status !== "ready") || thread.activeRun) return;
    let conv = current;
    if (!conv) {
      const c = await core.call("conversation.create", projectId ? { projectId } : {});
      setConvs((x) => [c, ...x]);
      setCurrent(c.id);
      conv = c.id;
      await core.subscribe(c.id);
    }
    setDraft(() => ({ text: "", images: [], attachments: [] }));
    setSendError(undefined);
    setComposerNote(undefined);
    try {
      await core.call("chat.send", {
        conversationId: conv,
        text: body,
        ...(agentId !== "native" ? { agentId } : {}),
        ...(usesModel ? { accountId, model, ...(reasoning ? { reasoning } : {}) } : {}),
        ...(images.length ? { images } : {}),
        ...(atts.length ? { attachments: atts.map((a) => a.ref) } : {}),
        ...(grounded ? { grounded: true } : {}),
      });
      if (!current) setGroundedPick((g) => ({ ...g, [conv!]: grounded }));
    } catch (err) {
      // Give the draft back so nothing the user wrote or marked is lost.
      setDraft((d) => ({ text: d.text || body, images: d.images.length ? d.images : images, attachments: d.attachments.length ? d.attachments : atts }));
      setSendError(err instanceof Error ? err.message : String(err));
    }
  };

  /** Makes sure there is a chat to run in (Hub 2 dialogs), and returns its id. */
  const chatForRun = async () => {
    if (current) return current;
    const c = await core.call("conversation.create", projectId ? { projectId } : {});
    setConvs((x) => [c, ...x]);
    setCurrent(c.id);
    await core.subscribe(c.id);
    return c.id;
  };
  const chatModel = () => (accountId && model ? { accountId, model } : {});
  const runPipeline = async (pipelineId: string, task: string) => {
    await core.call("pipeline.run", { conversationId: await chatForRun(), pipelineId, task, ...chatModel() });
    setHubDialog(undefined);
  };
  const runParallel = async (q: { agentIds: string[]; judgeId: string; task: string; rubric?: string }) => {
    await core.call("parallel.run", { conversationId: await chatForRun(), ...q, ...chatModel() });
    setHubDialog(undefined);
  };
  const handOff = async (to: string, note: string) => {
    if (!current) throw new Error("Start the chat first: there is nothing to hand off yet.");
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

  /** After a guard stop: put the focus on the model picker (or the agent picker for an external agent). */
  const chooseModel = () => {
    if (!thread.lastRun?.model && agentPicker.current) agentPicker.current.focus();
    else (modelPicker.current ?? agentPicker.current)?.focus();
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
      const cmd = parseCommand(text);
      if (cmd) void runCommand(cmd.command, cmd.arg);
      else void send();
    }
  };

  const selectedModel = models.find((m) => m.id === model);
  const asking = pendingPermission(thread);
  const stopped = guardStop(thread);
  const changes = openChangeSets(thread);
  const reviewed = changeSetById(thread, reviewing ?? undefined);
  /** Run summary cards, by the message they follow. */
  const cards = useMemo(() => new Map(runCards(thread, Object.values(childEvents).flat()).map((c) => [c.afterMessageId, c.summary])), [thread, childEvents]);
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
  const meter = contextMeter(snap, selectedModel?.contextWindow);
  /** The toggle: the user's choice for this chat, else the last question's, else the project default. */
  const lastUser = [...thread.messages].reverse().find((m) => m.role === "user");
  const grounded = groundedPick[current ?? ""] ?? (lastUser ? !!lastUser.grounded : groundedDefault);
  /** Which runs were grounded, and their numbered passages, for the answer chips. */
  const groundedRuns = useMemo(() => new Set(thread.messages.flatMap((m) => (m.role === "user" && m.grounded && m.runId ? [m.runId] : []))), [thread.messages]);
  const citeMaps = useMemo(() => new Map(Object.entries(thread.runEvents).map(([id, evs]) => [id, citationsOfRun(evs)])), [thread.runEvents]);
  const noCites = useMemo(() => new Map<number, KnowledgeCitation>(), []);

  return (
    <>
      <aside className="side t3-tile" aria-label="Project and conversations">
        <div className="proj">
          <div className="side-head">
            <span className="t3-label">Project</span>
            <span>
              <button className="t3-icon-btn" title="Project settings" aria-pressed={editing} onClick={() => setEditing((x) => !x)} disabled={!project}>
                <i className="codicon codicon-settings-gear" aria-hidden="true" />
              </button>
              <button className="t3-icon-btn" title="New project" onClick={() => void newProject()}>
                <i className="codicon codicon-new-folder" aria-hidden="true" />
              </button>
            </span>
          </div>
          <div className="proj-body">
            <select className="t3-select" aria-label="Project" value={projectId} onChange={(e) => switchProject(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            {project && !editing && (
              <p className="t3-faint t3-data proj-folder" title={project.rootFolder ?? undefined}>
                {project.rootFolder ?? "No project folder. File tools are off."}
              </p>
            )}
            {project && editing && <ProjectSettings key={project.id} project={project} onSave={saveProject} onClose={() => setEditing(false)} />}
          </div>
        </div>
        <div className="side-head">
          <span className="t3-label">Chats</span>
          <button className="t3-icon-btn" title="New chat" onClick={() => void newChat()}>
            <i className="codicon codicon-add" aria-hidden="true" />
          </button>
        </div>
        <div className="side-body">
          {convs.length === 0 && <p className="t3-muted side-empty">No chats yet. Type a message to start one.</p>}
          {convs.map((c) => (
            <button key={c.id} className="item" aria-current={c.id === current} onClick={() => setCurrent(c.id)}>
              <span className="item-title">{c.title}</span>
            </button>
          ))}
        </div>
      </aside>

      <main className={`chat t3-tile${reviewed || inspecting || source ? " chat--review" : ""}`} aria-label="Chat">
        <div className="chat-top">
        <div className="chat-head">
          <ChatTabs tab={tab} onTab={setTab} replaying={!!replay} />
          <span className="grow" />
          {!replay && runsToReplay.length > 0 && (
            <select className="replay-pick" aria-label="Replay a run" value="" onChange={(e) => { if (e.target.value && current) setReplay(startReplay(allEvents, current, e.target.value)); }}>
              <option value="">Replay a run…</option>
              {[...runsToReplay].reverse().map((r) => <option key={r.runId} value={r.runId}>{r.label}</option>)}
            </select>
          )}
        </div>
        {replay && <ReplayBar s={replay} dispatch={replayDo} onExit={() => setReplay(null)} label={runsToReplay.find((r) => r.runId === replay.runId)?.label ?? "Run"} />}
        </div>
        {tab !== "chat" && current && (
          <div className="msgs msgs--views">
            <RunViews tab={tab} events={shownEvents} conversationId={current} title={convs.find((c) => c.id === current)?.title ?? "chat"} live={live} />
          </div>
        )}
        <div className="msgs" ref={scroller} hidden={tab !== "chat" && !!current}>
          {thread.parent && (
            <div className="parent-link" role="note">
              <i className="codicon codicon-arrow-up" aria-hidden="true" />
              <span>A delegated chat: <b>{thread.parent.label}</b> gave this agent its task.</span>
              <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => setCurrent(thread.parent!.conversationId)}>Open the chat that asked</button>
            </div>
          )}
          {thread.messages.length === 0 && (
            <div className="empty-view">
              <div>
                <h1 className="t3-display">Ask about your project</h1>
                <p className="t3-muted">Pick a provider and model below. The offline mock works without any key.</p>
              </div>
            </div>
          )}
          {thread.messages.map((m) => m.handoff ? <HandoffNote key={m.id} h={m.handoff} />
            : m.orchestrationId && thread.orchestrations[m.orchestrationId] ? (
              <div key={m.id} className="turn"><OrchestrationCard o={thread.orchestrations[m.orchestrationId]!} onOpenChat={setCurrent} onChildEvents={addChildEvents} /></div>
            ) : m.proposalId && thread.proposals[m.proposalId] ? (
              <div key={m.id} className="turn">
                <ProposalCard p={thread.proposals[m.proposalId]!} {...(project ? { projectName: project.name } : {})}
                  onAccept={() => core.call("memory.update", { id: m.proposalId!, status: "active" }).then(() => {})}
                  onEdit={(body, kind, inProject) => core.call("memory.update", { id: m.proposalId!, body, kind, projectId: inProject ? projectId || null : null, status: "active" }).then(() => {})}
                  onReject={() => core.call("memory.delete", { id: m.proposalId! }).then(() => {})} />
              </div>
            ) : m.compaction ? (
            <div key={m.id} className="turn compact-note" role="note">
              <p className="t3-muted"><i className="codicon codicon-fold" aria-hidden="true" /> Earlier messages were summarised to fit the model's context.</p>
              <details>
                <summary className="t3-faint">Show the summary ({m.compaction.turns} {m.compaction.turns === 1 ? "turn" : "turns"}, {m.compaction.method === "model" ? "written by the model" : "plain extract"}, {fmtTokens(m.compaction.tokensBefore)} to {fmtTokens(m.compaction.tokensAfter)} tokens)</summary>
                <pre className="compact-summary">{m.compaction.summary}</pre>
              </details>
            </div>
          ) : (
            <Fragment key={m.id}>
            {m.runId && noteAt.get(m.runId) === m.id && fb.notes.filter((n) => n.runId === m.runId).map(noteRow)}
            <div className={`turn turn--${m.role}${m.compacted ? " turn--compacted" : ""}`} title={m.compacted ? "Summarised: the model gets the summary, not this message" : undefined}>
              {m.role === "assistant" && (
                <div className="who">
                  <b>{m.who ?? "Assistant"}</b>
                  {m.model && <span className="t3-data t3-faint">{m.model}</span>}
                </div>
              )}
              {m.reasoning && (
                <details className="reasoning">
                  <summary>Reasoning</summary>
                  <p>{m.reasoning}</p>
                </details>
              )}
              {m.images && (
                <div className={`att-row${m.role === "user" ? " att-row--end" : ""}`}>
                  {m.images.map((img, i) => (
                    <figure key={i} className="att">
                      <img src={imageSrc(img)} alt={img.label ?? "Attached image"} />
                      {img.label && <figcaption className="t3-data t3-faint">{img.label}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              {m.attachments && <MessageChips items={m.attachments} onOpenRef={app.openDrawing} />}
              <div className={m.role === "user" ? "u-bubble" : "a-text"}>
                {m.role === "assistant" && !m.streaming && m.text ? (
                  <AnswerText text={m.text} citations={(m.runId && citeMaps.get(m.runId)) || noCites} grounded={!!m.runId && groundedRuns.has(m.runId)} onOpenRef={app.openDrawing} onOpenFile={(c) => (setReviewing(null), setInspecting(false), setSource(c))} />
                ) : (
                  m.text
                )}
                {m.streaming && <span className="caret" aria-hidden="true" />}
              </div>
              {m.toolCallIds?.map((id) => thread.tools[id] && (thread.delegations[id]
                ? <DelegateRow key={id} delegation={thread.delegations[id]!} tool={thread.tools[id]!} onOpenChat={setCurrent} onChildEvents={addChildEvents} />
                : orchestrationOfCall(thread, id)
                  ? <Fragment key={id}><ToolRow tool={thread.tools[id]!} onOpenRef={app.openDrawing} /><OrchestrationCard o={orchestrationOfCall(thread, id)!} onOpenChat={setCurrent} onChildEvents={addChildEvents} /></Fragment>
                  : <ToolRow key={id} tool={thread.tools[id]!} onOpenRef={app.openDrawing} />))}
              {!m.streaming && (m.text || (m.role === "assistant" && (m.tokensOut ?? 0) + (m.tokensIn ?? 0) > 0)) && (
                <div className="t3-faint meta msg-meta">
                  {m.role === "assistant" && (m.tokensOut ?? 0) + (m.tokensIn ?? 0) > 0 && (
                    <span className="t3-data">{fmtTokens(m.tokensIn ?? 0)} in, {fmtTokens(m.tokensOut ?? 0)} out{m.durationMs !== undefined ? `, ${(m.durationMs / 1000).toFixed(1)} s` : ""}
                      {m.timing?.ttftMs != null && ` · first token ${(m.timing.ttftMs / 1000).toFixed(1)} s`}
                      {m.timing?.tokensPerSec != null && ` · ${m.timing.tokensPerSec} tokens/s`}
                      {!!m.timing?.queuedMs && ` · waited ${(m.timing.queuedMs / 1000).toFixed(1)} s in queue`}
                    </span>
                  )}
                  {m.text && current && !m.id.startsWith("call:") && (
                    <button className="t3-btn t3-btn--sm t3-btn--ghost remember-btn" aria-expanded={remembering === m.id} onClick={() => setRemembering((x) => (x === m.id ? undefined : m.id))}>
                      <i className="codicon codicon-bookmark" aria-hidden="true" /> Remember this
                    </button>
                  )}
                </div>
              )}
              {remembering === m.id && (
                <div className="t3-card remember">
                  <p className="t3-faint hint">Saved only when you press Save. Keep it to one short fact; the assistant gets it in every chat of {project ? "this project" : "every project"}.</p>
                  <MemoryForm initial={{ body: rememberDraft(m.text), kind: "fact", inProject: !!project }} {...(project ? { projectName: project.name } : {})} submitLabel="Save memory"
                    onCancel={() => setRemembering(undefined)} onSave={(d) => remember(m.id, d)} />
                </div>
              )}
            </div>
            {cards.get(m.id) && (
              <div className="turn">
                <RunSummaryCard summary={cards.get(m.id)!} onOpenRef={app.openDrawing} onReview={(id) => (setInspecting(false), setReviewing(id))}
                  onOpenSource={(src) => {
                    const c = citeMaps.get(cards.get(m.id)!.runId)?.get(src.cite!.n);
                    if (c) (setReviewing(null), setInspecting(false), setSource(c));
                  }} />
              </div>
            )}
            </Fragment>
          ))}
          {thread.activeRun?.queued && (
            <div className="queue-wait" role="status">
              <span className="t3-status t3-status--ring" aria-hidden="true" />
              <span>
                Waiting for <b>{thread.activeRun.queued.server}</b> · {thread.activeRun.queued.ahead} ahead
              </span>
              <span className="t3-faint">The run starts when the server is free. Stop removes it from the queue.</span>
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
              <PermissionCard key={asking.callId} tool={asking} inProject={!!project} onDecide={(d) => decide(asking.requestId, d)} />
            </div>
          )}
          {stopped && live && (
            <div className="run-error run-error--guard" role="alert">
              <p className="run-error-text"><b>The run was stopped.</b> {stopped.message}</p>
              <div className="perm-actions">
                <button className="t3-btn t3-btn--sm" onClick={() => void continueRun()}>Continue</button>
                <button className="t3-btn t3-btn--sm t3-btn--ghost" onClick={chooseModel}>Choose another model</button>
              </div>
            </div>
          )}
          {thread.lastError && !stopped && (
            <div className="run-error" role="alert">
              <b>The run failed.</b> {thread.lastError.message}
              {thread.lastError.retryable && <span className="t3-muted"> You can send the message again.</span>}
            </div>
          )}
        </div>

        <div className="composer" hidden={!live}>
          <ChangeBars sets={changes} reviewing={reviewing} onReview={(id) => (setInspecting(false), setReviewing(reviewing === id ? null : id))} />
          {showHelp && <ComposerHelp onClose={() => setShowHelp(false)} />}
          {hubDialog?.kind === "pipeline" && <PipelineRunDialog pipelines={pipelines} {...(hubDialog.task ? { initialTask: hubDialog.task } : {})} onRun={runPipeline} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "parallel" && <ParallelDialog agents={agents} {...(hubDialog.task ? { initialTask: hubDialog.task } : {})} onRun={runParallel} onCancel={() => setHubDialog(undefined)} />}
          {hubDialog?.kind === "handoff" && <HandoffDialog agents={agents} {...(thread.lastRun && !thread.lastRun.coordinator ? { currentAgentId: thread.lastRun.agentId ?? "native" } : {})} onHandoff={handOff} onCancel={() => setHubDialog(undefined)} />}
          {remembering === COMPOSER_MEMORY && (
            <div className="t3-card remember remember--composer">
              <p className="t3-faint hint">Saved only when you press Save. Keep it to one short fact; the assistant gets it in every chat of {project ? "this project" : "every project"}.</p>
              <MemoryForm initial={{ body: rememberText, kind: "fact", inProject: !!project }} {...(project ? { projectName: project.name } : {})} submitLabel="Save memory"
                onCancel={() => setRemembering(undefined)} onSave={(d) => remember(COMPOSER_MEMORY, d)} />
            </div>
          )}
          {skillForm && (
            <SkillForm skill={skillForm.skill} args={skillForm.args} missing={missingArgs(skillForm.skill, skillForm.args)}
              onChange={(args) => setSkillForm({ ...skillForm, args })}
              onCancel={() => setSkillForm(undefined)}
              onInsert={() => { addAttachment(skillRef(skillForm.skill, skillForm.args)); setSkillForm(undefined); focusAt(caret); }} />
          )}
          <div className={`box${dragging ? " box--drop" : ""}`} onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
            {menu.open && trigger && (
              <ComposerMenu id="composer-menu" items={menuItems} index={menu.index} onPick={pick} onHover={(i) => menuDo({ type: "hover", index: i })} />
            )}
            {trigger?.kind === "skill" && menuItems.length === 0 && (
              <div className="cmenu"><p className="t3-faint cmenu-empty">No skill matches "{trigger.query}". Add skills in the Skills view.</p></div>
            )}
            {trigger?.kind === "mention" && menuItems.length === 0 && suggestLoaded === mentionQuery && (
              <div className="cmenu"><p className="t3-faint cmenu-empty">{project?.rootFolder ? `No project file or knowledge document matches "${mentionQuery}".` : "Set a project folder to mention its files."}</p></div>
            )}
            <DraftChips items={draft.attachments} onRemove={removeAttachment} />
            {draft.images.length > 0 && (
              <div className="att-row att-row--draft">
                {draft.images.map((img, i) => (
                  <figure key={i} className="att">
                    <img src={imageSrc(img)} alt={img.label ?? "Attached image"} />
                    <figcaption className="t3-data t3-faint">{img.label ?? "Image"}</figcaption>
                    <button className="t3-icon-btn att-remove" title="Remove" onClick={() => setDraft((d) => ({ ...d, images: d.images.filter((_, j) => j !== i) }))}>
                      <i className="codicon codicon-close" aria-hidden="true" />
                    </button>
                  </figure>
                ))}
                {selectedModel && !selectedModel.caps.vision && <p className="t3-faint hint">This model may not read images. Choose a model with vision if the answer ignores them.</p>}
              </div>
            )}
            {sendError && <p className="hint err composer-err" role="alert">Not sent: {sendError}</p>}
            {composerNote && <p className={`hint composer-err${composerNote.error ? " err" : " t3-muted"}`} role={composerNote.error ? "alert" : "status"}>{composerNote.text}</p>}
            <input ref={fileInput} type="file" multiple hidden accept="image/png,image/jpeg,image/webp,application/pdf,.pdf,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.yaml,.yml,.ini,.log,.rst,.ifc"
              onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void addFiles(f); }} />
            <label className="sr-only" htmlFor="prompt">Message</label>
            <textarea id="prompt" ref={prompt} rows={2} value={text}
              onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setDismissed(undefined); }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={onKey}
              onBlur={() => menuDo({ type: "hide" })}
              role="combobox" aria-expanded={menu.open} aria-controls="composer-menu" aria-autocomplete="list"
              {...(menu.open ? { "aria-activedescendant": `composer-menu-${menu.index}` } : {})}
              placeholder="Ask about the drawings or the model. / for commands, @ for files, $ for skills. Enter sends, Shift+Enter adds a line." />
            <div className="foot">
              {agents.length > 1 && (
                <select ref={agentPicker} aria-label="Agent" value={agentId} onChange={(e) => setAgentId(e.target.value)} title={agent?.description}>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              )}
              {usesModel && (
                <>
                  <select aria-label="Provider" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.label}</option>
                    ))}
                  </select>
                  <select ref={modelPicker} aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)} disabled={!models.length}>
                    {models.length === 0 && <option value="">{modelError ? "Not reachable" : "Loading models"}</option>}
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>{m.displayName}</option>
                    ))}
                  </select>
                </>
              )}
              {current && thread.messages.length > 0 && (
                <button className="t3-btn t3-btn--sm t3-btn--ghost" title="Another agent continues this chat, with a summary" aria-pressed={hubDialog?.kind === "handoff"} disabled={!!thread.activeRun}
                  onClick={() => setHubDialog((d) => (d?.kind === "handoff" ? undefined : { kind: "handoff" }))}>
                  <i className="codicon codicon-arrow-swap" aria-hidden="true" /> Hand off to…
                </button>
              )}
              {!usesModel && agent && <span className="t3-faint hint agent-note">Uses {agent.name}'s own sign-in and model</span>}
              {agent?.limited && <span className="t3-tag tag-limited" title={agent.limited}>Limited: no harness tools or approvals</span>}
              {usesModel && selectedModel?.caps.reasoning && (
                <select aria-label="Effort" value={reasoning} onChange={(e) => setReasoning(e.target.value as ReasoningLevel | "")}>
                  <option value="">Default effort</option>
                  <option value="low">Low effort</option>
                  <option value="medium">Medium effort</option>
                  <option value="high">High effort</option>
                </select>
              )}
              {(hasKnowledge || grounded) && (
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost ground-toggle" aria-pressed={grounded}
                  title={usesModel ? "Answer only from the knowledge bases: search first, cite every fact, say when the sources do not answer" : `${agent?.name ?? "This agent"} gets this rule as text only; the harness cannot force its search or check its answer`}
                  onClick={() => setGroundedPick((g) => ({ ...g, [current ?? ""]: !grounded }))}>
                  <i className="codicon codicon-book" aria-hidden="true" /> Only from sources
                </button>
              )}
              {grounded && !usesModel && <span className="t3-faint hint agent-note">Sent as text only</span>}
              <span className="grow" />
              {usesModel && meter && (
                <button className={`ctx-meter ctx-meter--${meter.level}`} title={`${meter.title} Click to see the blocks.`} aria-pressed={inspecting} onClick={() => (setReviewing(null), setInspecting((x) => !x))}>
                  {meter.pct !== undefined && <span className="t3-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, meter.pct)}%` }} /></span>}
                  <span className="t3-data">{meter.label}</span>
                </button>
              )}
              {thread.activeRun ? (
                <button className="t3-btn t3-btn--sm" onClick={() => void core.call("run.cancel", { runId: thread.activeRun!.runId })}>Stop</button>
              ) : (
                <button className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => { const cmd = parseCommand(text); if (cmd) void runCommand(cmd.command, cmd.arg); else void send(); }} disabled={(!text.trim() && !draft.images.length && !draft.attachments.length) || (usesModel && !model) || (!!agent && agent.status !== "ready")}>Send</button>
              )}
            </div>
          </div>
        </div>
        {reviewed && <ChangeSetPanel key={reviewed.id} changeSet={reviewed} onClose={() => setReviewing(null)} />}
        {source && !reviewed && !inspecting && <SourcePanel key={`${source.documentId}:${source.chunkId}`} c={source} onClose={() => setSource(undefined)} />}
        {inspecting && !reviewed && (
          <ContextPanel
            snap={snap}
            {...(selectedModel?.contextWindow ? { modelWindow: selectedModel.contextWindow } : {})}
            onClose={() => setInspecting(false)}
            core={core}
            {...(usesModel && accountId && model ? { model: { key: modelKeyOf(accountId, model), label: selectedModel?.displayName ?? model } } : {})}
            onChanged={() => setCtxTick((t) => t + 1)}
          />
        )}
      </main>
    </>
  );
}
