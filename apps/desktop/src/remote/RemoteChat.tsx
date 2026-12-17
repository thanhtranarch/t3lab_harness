import type {
  AgentDescriptor, AttachmentRef, BusEvent, ConsentDecision, Conversation, DeviceScope, DrawingRef, ImageAttachment, KnowledgeCitation, AttachableMention, MentionSuggestion, ModelInfo, Skill, PermissionDecision, Pipeline, ProviderAccount,
} from "@t3lab/protocol";
import { EPHEMERAL_EVENT_TYPES, isAttachableMention, MAX_IMAGES } from "@t3lab/protocol";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { citationsOfRun } from "../core/citations";
import { COMMANDS, addressedMember, commandName, applyPick, detectTrigger, filterCommands, filterSkills, mentionAction, mentionKinds, mentionRows, parseCommand, refKey, removeMention, searchAttachment, skillArgs, skillRef, toBase64, uploadRefusal, type SlashCommand, type Trigger } from "../core/composer";
import { MULTI_MODE_KEY, changeSetById, changeSummary, emptyThread, openChangeSets, pendingPermissions, reduceThread, runningGroup, type ThreadState, type ThreadTool } from "../core/thread";
import { loadOlderPage, nearTop, rememberScroll, restoreScroll } from "../core/olderEvents";
import { useTeamChatStatus } from "../core/teamStatus";
import { useCore, useOpenChat } from "../core/useCore";
import { ChangeSetPanel } from "../views/ChangeSetPanel";
import { ComposerLead, MemberChatHeader } from "../views/TeamChatParts";
import { PermissionCard } from "../views/PermissionCard";
import { ApprovalQueue } from "../views/ApprovalQueue";
import { AgentLanes } from "../views/AgentLanes";
import { AgentBar } from "../views/AgentBar";
import { EMPTY_BAR, addAgent, addRefusal, afterSend, barMax, sendAgents, type AgentBarState } from "../core/agentBar";
import { ConsentCard, fallbackState } from "../views/LiveView";
import { AnswerText, SourcePanel } from "../views/Citations";
import { ComposerMenu, type MenuItem } from "../views/ComposerParts";
import { GroupDialog, HandoffDialog, HandoffNote, OrchestrationCardView, PipelineRunDialog, ProposalCard } from "../views/Hub2Parts";
import { ChatActionsView, ModelPickerView, RemoteArtifactCard, RemoteArtifactView, RemoteSheet, pickLabel, type ModelPick } from "./RemoteParts";
import { RevitReview } from "./RemoteRuns";
import { useT, type MessageKey } from "../i18n";
import { base64File, saveArtifactFile } from "../core/artifactSave";
import type { ThreadArtifact } from "../core/thread";
import { openOnCard, useArtifactVersionText, useFrameTheme, type OpenArtifact } from "../views/ArtifactSlot";
import { Glyph, T3Icon } from "../views/T3Icon";
import { DOT } from "../views/Dots";

const CitedSheet = lazy(() => import("./CitedSheet"));

/** Events the chat's consent cards are worked out from (fallbackState). */
const FALLBACK_EVENTS: ReadonlySet<string> = new Set(["consent.requested", "consent.resolved", "run.finished", "run.failed", "run.cancelled"]);

const TOOL_STATE: Record<ThreadTool["status"], [string, MessageKey]> = {
  queued: ["t3-status--ring", "common.waiting"],
  asking: ["t3-status--warn", "chat.toolAsking"],
  running: ["t3-status--run", "common.running"],
  done: ["t3-status--ok", "common.done"],
  error: ["t3-status--err", "common.failed"],
  denied: ["t3-status--err", "chat.toolDenied"],
  stopped: ["t3-status--ring", "common.stopped"],
};

/** The `/` commands a phone has (Stop is its own button): the rest (files from this device, the inspector, memory editing) are at the PC. */
export const PHONE_COMMANDS: readonly SlashCommand[] = COMMANDS.filter((c) => ["search", "each", "compare", "pipeline", "handoff", "group", "parallel"].includes(c.name));

type Sheet = { kind: "model" | "agents" } | { kind: "pipeline" | "group" | "handoff"; task?: string };

const noCites = new Map<number, KnowledgeCitation>();

/** The phone page's own origin: the Core that served it also serves the artifact frame shell (E.5.8). */
const pageOrigin = (): string | undefined => (typeof location !== "undefined" && /^https?:$/.test(location.protocol) ? location.origin : undefined);

/**
 * One artifact full screen on the phone (A18): loads the shown version with artifact.get (read
 * scope) and saves a markdown one as PDF with artifact.exportPdf. Delete and Restore stay at the PC.
 */
function RemoteArtifact({ artifact, open, onOpen, onClose }: { artifact: ThreadArtifact; open: OpenArtifact; onOpen: (o: OpenArtifact) => void; onClose: () => void }) {
  const t = useT();
  const core = useCore();
  const theme = useFrameTheme();
  const shown = useArtifactVersionText(artifact, open);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState<string>();
  const savePdf = () => {
    setPdfBusy(true);
    setError(undefined);
    core.call("artifact.exportPdf", { id: artifact.id, version: shown.version }).then(
      (f) => (setPdfBusy(false), saveArtifactFile(base64File(f))),
      (e: Error) => (setPdfBusy(false), setError(t("artifact.savePdfFailed", { error: e.message }))),
    );
  };
  return (
    <RemoteArtifactView artifact={artifact} shown={shown} origin={pageOrigin()} theme={theme} pdfBusy={pdfBusy} error={error}
      onVersion={(v) => onOpen(openOnCard(artifact, v))} onSavePdf={savePdf} onClose={onClose} />
  );
}

/**
 * One chat on a phone: messages with citation chips, tool rows, approval and memory proposal
 * cards, artifact cards that open full screen (A18), the change bars with their reviews (files and Revit), and a composer with the agent and
 * model picker, `/` commands, `@` mentions and the "More" sheet (Run pipeline, Run in parallel, Group chat,
 * Hand off to…).
 */
export function RemoteChat({ conversationId, scopes, inTeam = false, approvalSlot, initialDraft, compact = false }: {
  conversationId: string;
  scopes: DeviceScope[];
  /** Shown in a pane of the team view: its switcher is the way back, so a member chat has no header of its own. */
  inTeam?: boolean;
  /** Cards after the messages (the team view puts the approvals a member asks here). */
  approvalSlot?: ReactNode;
  initialDraft?: string | undefined;
  /** The mini chat window: a short placeholder and round icon buttons for Send and Stop. */
  compact?: boolean;
}) {
  const t = useT();
  const core = useCore();
  const [, openChat] = useOpenChat();
  const [thread, setThread] = useState<ThreadState>(emptyThread);
  /** A group chat running in this chat: the composer writes to it (group.say). */
  const groupRun = runningGroup(thread);
  const [conv, setConv] = useState<Conversation>();
  const [text, setText] = useState(initialDraft ?? "");
  const [caret, setCaret] = useState(0);
  const [atts, setAtts] = useState<{ ref: AttachmentRef; name: string }[]>([]);
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [readingImage, setReadingImage] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsId = useId();
  const actionsRoot = useRef<HTMLDivElement>(null);
  const actionsButton = useRef<HTMLButtonElement>(null);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!actionsOpen) return;
    const outside = (event: PointerEvent) => {
      if (!actionsRoot.current?.contains(event.target as Node)) setActionsOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActionsOpen(false);
        actionsButton.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [actionsOpen]);

  const [error, setError] = useState<string>();
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>();
  const [cited, setCited] = useState<DrawingRef>();
  const [source, setSource] = useState<KnowledgeCitation>();
  /** The artifact (and version) open full screen (A18). */
  const [openArt, setOpenArt] = useState<OpenArtifact | null>(null);
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [accounts, setAccounts] = useState<Pick<ProviderAccount, "id" | "label" | "kind" | "credential">[]>([]);
  const [models, setModels] = useState<ModelInfo[]>();
  const [modelsError, setModelsError] = useState<string>();
  const [pick, setPick] = useState<ModelPick>();
  const [draftPick, setDraftPick] = useState<ModelPick>({ agentId: "native", accountId: "", model: "" });
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  /** The agent bar on the phone (CX17): a sheet; it holds for this chat while the page is open. */
  const [bar, setBar] = useState<AgentBarState>(EMPTY_BAR);
  const [suggestions, setSuggestions] = useState<MentionSuggestion[]>([]);
  /** Skills for `$` (the phone may use skills, never edit them). */
  const [skills, setSkills] = useState<Skill[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const idRef = useRef(conversationId);
  const stored = useRef<BusEvent[]>([]);
  const liveRef = useRef<ThreadState>(emptyThread);
  const olderBusy = useRef(false);
  const keepScroll = useRef<{ height: number; top: number }>();
  const skipBottom = useRef(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const canSend = scopes.includes("send");
  const canApprove = scopes.includes("approve");
  /** A team chat (its lead answers): `@` offers the members; a member's or planner chat offers files and knowledge only. */
  const teamStatus = useTeamChatStatus(conversationId);
  /** Consent cards and run ends of this chat (4.5): the phone may answer "Send this chat to <host>?". */
  const [fbEvents, setFbEvents] = useState<BusEvent[]>([]);

  useEffect(() => {
    setThread(emptyThread);
    setReviewing(null);
    setOpenArt(null);
    setPick(undefined);
    setBar(EMPTY_BAR);
    setAtts([]);
    setFbEvents([]);
    let off: (() => void) | undefined;
    let live = true;
    stored.current = [];
    olderBusy.current = false;
    keepScroll.current = undefined;
    setHasOlder(false);
    core.watchChat(conversationId, (e) => {
      setThread((s) => reduceThread(s, e));
      if (!EPHEMERAL_EVENT_TYPES.has(e.type)) stored.current.push(e);
      if (FALLBACK_EVENTS.has(e.type)) setFbEvents((l) => (l.some((x) => x.id === e.id) ? l : [...l, e]));
    }).then((stop) => { if (live) (off = stop, setHasOlder(core.hasOlder(conversationId))); else stop(); }, (e: Error) => live && setError(e.message));
    core.call("conversation.list", {}).then((l) => setConv(l.find((c) => c.id === conversationId)), () => {});
    return () => {
      live = false;
      off?.();
    };
  }, [core, conversationId]);

  // The lists for the picker: read-only, never keys or server addresses.
  useEffect(() => {
    if (!canSend) return;
    core.call("agents.list", {}).then((a) => setAgents(a.filter((x) => x.id === "native" || x.status === "ready")), () => {});
    core.call("providers.list", {}).then(setAccounts, () => {});
  }, [core, canSend]);

  // The live model list of the account in the picker.
  useEffect(() => {
    if (!draftPick.accountId || sheet?.kind !== "model") return;
    setModels(undefined);
    setModelsError(undefined);
    let live = true;
    core.call("provider.models", { accountId: draftPick.accountId }).then((m) => {
      if (!live) return;
      setModels(m);
      setDraftPick((p) => (p.model && m.some((x) => x.id === p.model) ? p : { ...p, model: m[0]?.id ?? "" }));
    }, (e: Error) => live && setModelsError(e.message));
    return () => {
      live = false;
    };
  }, [core, draftPick.accountId, sheet?.kind]);

  // Older events (O02): the chat opens on its newest page; the top of the list or the button loads the page before.
  const loadOlder = useCallback(async () => {
    if (olderBusy.current || !core.hasOlder(conversationId)) return;
    olderBusy.current = true;
    setOlderLoading(true);
    const box = scroller.current;
    try {
      const page = await loadOlderPage(core, conversationId, stored.current, liveRef.current);
      if (conversationId !== idRef.current || !page) return;
      stored.current = page.events;
      keepScroll.current = box ? rememberScroll(box) : undefined;
      setThread(page.thread);
    } catch {
      /* the button stays; the next scroll tries again */
    } finally {
      if (conversationId === idRef.current) {
        olderBusy.current = false;
        setOlderLoading(false);
        setHasOlder(core.hasOlder(conversationId));
      }
    }
  }, [core, conversationId]);
  idRef.current = conversationId;
  liveRef.current = thread;

  useLayoutEffect(() => {
    const keep = keepScroll.current;
    const box = scroller.current;
    if (!keep || !box) return;
    keepScroll.current = undefined;
    skipBottom.current = true;
    restoreScroll(box, keep);
  }, [thread.messages]);

  useEffect(() => {
    if (skipBottom.current) {
      skipBottom.current = false;
      return;
    }
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [thread.messages, thread.tools]);

  // `@` mentions: files of the chat's project folder and its knowledge documents.
  const trigger: Trigger | undefined = canSend ? detectTrigger(text, caret) : undefined;
  const mentionQuery = trigger?.kind === "mention" ? trigger.query : undefined;
  const projectId = conv?.projectId ?? undefined;
  const inTeamChat = !!teamStatus;
  /** A member's or a planner's chat takes files and knowledge only; any other chat can also join a team. */
  const filesOnly = conv?.team?.role === "member" || conv?.team?.role === "planner";
  useEffect(() => {
    if (mentionQuery === undefined || !projectId) return setSuggestions([]);
    let live = true;
    const kinds = filesOnly ? (["file", "knowledge"] as const) : mentionKinds(inTeamChat, !groupRun);
    const t = setTimeout(() => core.call("composer.suggest", { projectId, query: mentionQuery, limit: 12, kinds: [...kinds] }).then((s) => live && setSuggestions(s), () => live && setSuggestions([])), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [core, mentionQuery, projectId, inTeamChat, filesOnly, !groupRun]); // eslint-disable-line react-hooks/exhaustive-deps
  const skillOpen = trigger?.kind === "skill";
  useEffect(() => {
    if (skillOpen) core.call("skills.list", { ...(projectId ? { projectId } : {}) }).then(setSkills, () => setSkills([]));
  }, [core, projectId, skillOpen]);
  const menu: MenuItem[] = trigger?.kind === "slash" ? filterCommands(trigger.query, PHONE_COMMANDS).map((command) => ({ kind: "command", command }))
    : trigger?.kind === "mention" ? mentionRows(suggestions, teamStatus, !groupRun && !filesOnly).flatMap((s): MenuItem[] => (s.kind === "agent" ? [{ kind: "member", s }] : s.kind === "team" ? [{ kind: "team", s }] : isAttachableMention(s) ? [{ kind: "mention", s }] : []))
    : trigger?.kind === "skill" ? filterSkills(trigger.query, skills).map((skill) => ({ kind: "skill", skill })) : [];
  const pickMenu = (i: number) => {
    const it = menu[i];
    if (!it || !trigger) return;
    if (it.kind === "command") {
      const r = applyPick(text, trigger, `/${it.command.name} `);
      setText(r.text);
      setCaret(r.caret);
      return;
    }
    if (it.kind === "skill") {
      // On the phone a skill goes with its default arguments; the Core says if one is missing.
      const r = applyPick(text, trigger, "");
      setText(r.text);
      setCaret(r.caret);
      const ref = skillRef(it.skill, skillArgs(it.skill));
      setAtts((a) => (a.some((x) => refKey(x.ref) === refKey(ref)) ? a : [...a, { ref, name: it.skill.name }]));
      return;
    }
    const act = mentionAction(it.s);
    if (act.type === "member" && !teamStatus) {
      // Outside a team chat (CX07, QCX3): the agent answers this message too.
      const r = applyPick(text, trigger, "");
      setText(r.text);
      setCaret(r.caret);
      if (!act.ready) return setError(t("tchat.mentionNotReady", { name: act.name }));
      const why = addRefusal(bar, primaryId, act.agentId, maxAgents);
      if (why) return setError(why === "full" ? t("lanes.barFull", { count: maxAgents }) : t("lanes.already", { name: act.name }));
      setError(undefined);
      setBar((b) => addAgent(b, primaryId, { agentId: act.agentId, once: true, ...(agents.find((a) => a.id === act.agentId)?.caps.choosesModel ? chatModel() : {}) }, maxAgents));
      return;
    }
    if (act.type === "member") {
      // A member is addressed by name; chat.send gets its id as memberId.
      if (!act.ready) return setError(t("tchat.mentionMemberNotReady", { name: act.name }));
      setError(undefined);
      const r = applyPick(text, trigger, `@${act.name.replace(/\s+/g, "-")} `);
      setText(r.text);
      setCaret(r.caret);
    } else if (act.type === "team") {
      // The `@query` is dropped; the open chat joins the team (the Core says no when it cannot).
      const r = applyPick(text, trigger, "");
      setText(r.text);
      setCaret(r.caret);
      setError(undefined);
      core.call("teamChat.attach", { conversationId, teamId: act.teamId }).then(setConv, (e: Error) => setError(e.message));
    } else {
      const r = applyPick(text, trigger, `@${(it.s as AttachableMention).name} `);
      setText(r.text);
      setCaret(r.caret);
      setAtts((a) => (a.some((x) => refKey(x.ref) === refKey(act.ref)) ? a : [...a, { ref: act.ref, name: (it.s as AttachableMention).name }]));
    }
  };

  const citeMaps = useMemo(() => new Map(Object.entries(thread.runEvents).map(([id, evs]) => [id, citationsOfRun(evs)])), [thread.runEvents]);
  const groundedRuns = useMemo(() => new Set(thread.messages.flatMap((m) => (m.role === "user" && m.grounded && m.runId ? [m.runId] : []))), [thread.messages]);

  const lastPick = (): ModelPick => {
    const r = thread.lastRun && !thread.lastRun.coordinator ? thread.lastRun : undefined;
    const fallback = accounts.find((a) => a.credential === "env" || a.credential === "keychain") ?? accounts.find((a) => a.kind === "mock") ?? accounts[0];
    return { agentId: r?.agentId ?? "native", accountId: r?.accountId ?? fallback?.id ?? "", model: r?.model ?? "" };
  };
  const chatModel = () => (pick && pick.accountId && pick.model ? { accountId: pick.accountId, model: pick.model } : {});
  /** The first chip: the picked agent (the Assistant when none), on its model. */
  const primaryId = pick?.agentId ?? "native";
  const primary = { agentId: primaryId, ...(agents.find((a) => a.id === primaryId)?.caps.choosesModel !== false ? chatModel() : {}) };
  const maxAgents = barMax();
  const openSheet = (s: Sheet) => {
    setActionsOpen(false);
    setError(undefined);
    if (s.kind === "model") setDraftPick(pick ?? lastPick());
    if (s.kind === "pipeline") core.call("pipeline.list", {}).then(setPipelines, () => {});
    if (s.kind === "agents") core.call("agents.list", {}).then((a) => setAgents(a.filter((x) => x.id === "native" || x.status === "ready")), () => {});
    setSheet(s);
  };

  const addImage = async (file: File | undefined) => {
    if (!file || readingImage || groupRun) return;
    if (images.length >= MAX_IMAGES) return setError(t("clip.tooManyImages", { name: file.name, max: MAX_IMAGES }));
    if (file.type !== "image/jpeg" && file.type !== "image/png" && file.type !== "image/webp") {
      return setError(t("phone.imageType", { name: file.name }));
    }
    const refusal = uploadRefusal(file.name, file.type, file.size);
    if (refusal) return setError(refusal);
    setReadingImage(true);
    setError(undefined);
    try {
      const data = toBase64(await file.arrayBuffer());
      setImages((current) => [...current, { mediaType: file.type as ImageAttachment["mediaType"], data, label: file.name.slice(0, 300) }].slice(0, MAX_IMAGES));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setReadingImage(false);
    }
  };
  const mentionProjectFile = () => {
    setActionsOpen(false);
    const draft = text + (text && !/\s$/.test(text) ? " @" : "@");
    const next = draft.length;
    setText(draft);
    setCaret(next);
    requestAnimationFrame(() => {
      prompt.current?.focus();
      prompt.current?.setSelectionRange(next, next);
    });
  };

  const send = async () => {
    if (readingImage) return;
    setActionsOpen(false);
    const body = text.trim() || (images.length && !groupRun ? t("chat.whatShown") : "");
    // A group chat runs here: the message goes to it (group.say), before its next turn. Text only.
    if (body && groupRun) {
      if (atts.length || images.length) return setError(t("chat.groupTextOnly"));
      setError(undefined);
      setText("");
      try {
        await core.call("group.say", { conversationId, text: body });
      } catch (e) {
        setText(body);
        setError(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    if (!body || thread.activeRun) return;
    setError(undefined);
    const cmd = parseCommand(body, PHONE_COMMANDS);
    if (cmd) {
      setText("");
      if (cmd.command.name === "search") {
        if (!projectId || !cmd.arg) return setError(t("phone.searchWhat"));
        try {
          const hits = await core.call("knowledge.search", { projectId, query: cmd.arg, limit: 8, mode: "hybrid" });
          setAtts((a) => [...a, { ref: searchAttachment(cmd.arg, hits), name: t("phone.searchName", { q: cmd.arg }) }]);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
        return;
      }
      const name = commandName(cmd.command);
      // /each, /compare (and /parallel), or /pipeline with agents on the bar: the mode, then the bar's sheet (CX07, CX17).
      if (name === "each" || name === "compare" || (name === "pipeline" && bar.extra.length > 0 && !teamStatus)) {
        if (teamStatus) return setError(t("lanes.notInTeam"));
        setText(cmd.arg);
        setBar((b) => ({ ...b, mode: name as AgentBarState["mode"] }));
        return openSheet({ kind: "agents" });
      }
      return openSheet({ kind: name as "pipeline" | "group" | "handoff", ...(cmd.arg ? { task: cmd.arg } : {}) });
    }
    const multi = !teamStatus ? sendAgents(primary, bar) : undefined;
    if (multi && (atts.length || images.length)) return setError(t("lanes.noAttachments"));
    const sent = atts;
    const sentImages = images;
    setText("");
    setAtts([]);
    setImages([]);
    try {
      // In a team chat the lead answers: no agent or model pick goes (the Core refuses another agent); an @member goes as memberId.
      const member = teamStatus ? addressedMember(body, teamStatus.members.filter((x) => x.agentId !== teamStatus.leadAgentId)) : undefined;
      if (multi) {
        await core.call("chat.send", { conversationId, text: body, ...multi, ...chatModel() });
        setBar(afterSend);
        return;
      }
      const who = teamStatus ? (member ? { memberId: member } : {}) : pick ? (agents.find((a) => a.id === pick.agentId)?.caps.choosesModel === false ? { agentId: pick.agentId } : { ...(pick.agentId !== "native" ? { agentId: pick.agentId } : {}), ...chatModel() }) : {};
      await core.call("chat.send", { conversationId, text: body, ...who, ...(sentImages.length ? { images: sentImages } : {}), ...(sent.length ? { attachments: sent.map((a) => a.ref) } : {}) });
    } catch (e) {
      setText(body);
      setAtts(sent);
      setImages(sentImages);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const decide = (requestId: string | undefined, decision: PermissionDecision, reason?: string) => {
    if (requestId) core.call("permission.respond", { requestId, decision, ...(reason ? { reason } : {}) }).catch((e: Error) => setError(e.message));
  };
  const runPipeline = async (pipelineId: string, task: string) => {
    await core.call("pipeline.run", { conversationId, pipelineId, task, ...chatModel() });
    setSheet(undefined);
  };
  const runGroup = async (q: { agentIds: string[]; moderator: string; task: string; maxTurns: number }) => {
    await core.call("group.run", { conversationId, ...q, ...chatModel() });
    setSheet(undefined);
  };
  const handOff = async (to: string, note: string) => {
    const target = agents.find((a) => a.id === to);
    await core.call("chat.handoff", { conversationId, agentId: to, ...(note ? { note } : {}), ...(target?.caps.choosesModel ? chatModel() : {}) });
    setPick(target?.caps.choosesModel ? (pick ? { ...pick, agentId: to } : undefined) : { agentId: to, accountId: "", model: "" });
    setSheet(undefined);
  };

  const asking = pendingPermissions(thread);
  const consents = fallbackState(fbEvents).pending;
  const answerConsent = (consentId: string, decision: ConsentDecision) => {
    core.call("consent.respond", { consentId, decision }).catch((e: Error) => setError(e.message));
  };
  const changes = openChangeSets(thread);
  const reviewed = changeSetById(thread, reviewing ?? undefined);

  if (cited && projectId) return <Suspense fallback={<p className="t3-muted remote-page">{t("dwg.openingSheet")}</p>}><CitedSheet projectId={projectId} sheet={cited} onClose={() => setCited(undefined)} /></Suspense>;
  if (source) return <div className="remote-review"><SourcePanel c={source} onClose={() => setSource(undefined)} /></div>;
  const shownArt = openArt ? thread.artifacts?.[openArt.id] : undefined;
  if (openArt && shownArt) return <RemoteArtifact artifact={shownArt} open={openArt} onOpen={setOpenArt} onClose={() => setOpenArt(null)} />;
  if (reviewed) {
    return (
      <div className="remote-review">
        {!canApprove ? (
          <p className="t3-muted remote-page">{t("phone.noReview")}</p>
        ) : reviewed.target === "revit" ? (
          <section className="review remote-page" aria-label={t("cs.revitReview")}>
            <div className="review-head">
              <span className="t3-label">{t("cs.revitChanges")}</span>
              <span className="grow" />
              <button className="t3-icon-btn" title={t("cs.closeReview")} onClick={() => setReviewing(null)}>
                <i className="codicon codicon-close" aria-hidden="true" />
              </button>
            </div>
            <RevitReview changeSet={reviewed} />
          </section>
        ) : (
          <ChangeSetPanel key={reviewed.id} changeSet={reviewed} onClose={() => setReviewing(null)} />
        )}
      </div>
    );
  }

  const hasMessages = thread.messages.length > 0;
  /** The card of one artifact version, where its tool row is; a tap opens it full screen. */
  const artifactCard = (key: string, mark: { id: string; version: number }, agent?: string) => {
    const a = thread.artifacts?.[mark.id];
    return a ? <RemoteArtifactCard key={key} artifact={a} version={mark.version} agent={agent} onOpen={() => setOpenArt(openOnCard(a, mark.version))} /> : null;
  };
  const label = pickLabel(pick, agents) ?? (thread.lastRun?.model || (thread.lastRun?.agentId && thread.lastRun.agentId !== "native" ? agents.find((a) => a.id === thread.lastRun!.agentId)?.name : undefined));

  return (
    <div className="remote-chat">
      <div className="remote-msgs" ref={scroller} onScroll={(e) => { if (hasOlder && nearTop(e.currentTarget)) void loadOlder(); }}>
        {hasOlder && (
          <button className="t3-btn t3-btn--sm t3-btn--ghost older-btn" disabled={olderLoading} onClick={() => void loadOlder()}>{olderLoading ? t("chat.loadingOlder") : t("chat.loadOlder")}</button>
        )}
        {!inTeam && conv?.team?.role === "member" && <MemberChatHeader team={conv.team} onOpenChat={openChat} />}
        {!hasMessages && <p className="t3-muted remote-empty">{canSend ? t("phone.writeFirst") : t("hub.noMessages")}</p>}
        {thread.messages.map((m) =>
          m.handoff ? (
            <HandoffNote key={m.id} h={m.handoff} />
          ) : m.orchestrationId && thread.orchestrations[m.orchestrationId]?.kind === "multi" ? (
            <div key={m.id} className="turn">
              <AgentLanes o={thread.orchestrations[m.orchestrationId]!} live judges={agents} onOpenChat={(id) => openChat(id)}
                onStop={(runId) => void core.call("run.cancel", { runId }).catch(() => {})}
                {...(canSend ? {
                  onPick: (index: number | null) => core.call("multi.pick", { conversationId, orchestrationId: m.orchestrationId!, index }).then(() => {}, (e: Error) => setError(e.message)),
                  onJudge: (judgeId: string) => core.call("multi.judge", { conversationId, orchestrationId: m.orchestrationId!, judgeId, ...chatModel() }).then(() => {}, (e: Error) => setError(e.message)),
                } : {})} />
            </div>
          ) : m.orchestrationId && thread.orchestrations[m.orchestrationId] ? (
            <div key={m.id} className="turn"><OrchestrationCardView o={thread.orchestrations[m.orchestrationId]!} onOpenChat={(id) => openChat(id)} /></div>
          ) : m.proposalId && thread.proposals[m.proposalId] ? (
            <div key={m.id} className="turn">
              {canApprove ? (
                <ProposalCard p={thread.proposals[m.proposalId]!}
                  onAccept={(acceptFlagged) => core.call("memory.update", { id: m.proposalId!, status: "active", ...(acceptFlagged ? { acceptFlagged } : {}) }).then(() => {})}
                  onEdit={(body, kind, inProject, acceptFlagged) => core.call("memory.update", { id: m.proposalId!, body, kind, projectId: inProject ? (thread.proposals[m.proposalId!]!.memory.projectId ?? null) : null, status: "active", ...(acceptFlagged ? { acceptFlagged } : {}) }).then(() => {})}
                  onReject={() => core.call("memory.delete", { id: m.proposalId! }).then(() => {})} />
              ) : (
                <p className="t3-muted hint">{t("phone.proposalAtPc")}</p>
              )}
            </div>
          ) : m.artifact && thread.artifacts?.[m.artifact.id] ? (
            <div key={m.id} className="turn">{artifactCard(m.id, m.artifact, m.who)}</div>
          ) : m.compaction ? (
            <p key={m.id} className="t3-faint hint remote-note">{t("phone.summarised")}</p>
          ) : (
            <div key={m.id} className={`turn turn--${m.role}${m.compacted ? " turn--compacted" : ""}`}>
              {m.role === "assistant" && (
                <div className="who">
                  <b>{m.who ?? t("common.assistant")}</b>
                  {m.model && <span className="t3-data t3-faint">{m.model}</span>}
                </div>
              )}
              <div className={m.role === "user" ? "u-bubble" : "a-text"}>
                {m.role === "assistant" && !m.streaming && m.text ? (
                  <AnswerText text={m.text} citations={(m.runId && citeMaps.get(m.runId)) || noCites} grounded={!!m.runId && groundedRuns.has(m.runId)} onOpenRef={setCited} onOpenFile={setSource} />
                ) : (
                  m.text
                )}
                {m.attachments?.length ? <span className="t3-faint"> [{m.attachments.map((a) => a.name).join(", ")}]</span> : null}
                {m.images?.length ? <span className="t3-faint"> [{t("phone.images", { count: m.images.length })}]</span> : null}
                {m.streaming && <span className="caret" aria-hidden="true" />}
              </div>
              {m.toolCallIds?.map((id) => {
                const tl = thread.tools[id];
                if (!tl) return null;
                // An artifact the call made: its card, where the tool row was (E.6.1, 5.8).
                if (tl.artifact && thread.artifacts?.[tl.artifact.id]) return artifactCard(id, tl.artifact, m.who);
                const [cls, labelKey] = tl.staged && tl.status === "done" ? ["t3-status--warn", "chat.staged" as MessageKey] : TOOL_STATE[tl.status];
                const label = t(labelKey);
                return (
                  <details key={id} className="tool-row">
                    <summary>
                      <span className={`t3-status ${cls}`} aria-hidden="true" />
                      <span className="t3-data tool-name">{tl.server ? `${tl.server}${DOT}${tl.name}` : tl.name}</span>
                      <span className="grow" />
                      <span className="t3-faint tool-state">{label}</span>
                    </summary>
                    <div className="tool-body">
                      <pre className="t3-data">{JSON.stringify(tl.args ?? {}, null, 2)}</pre>
                      {tl.result !== undefined && <pre className="t3-data">{tl.result}</pre>}
                    </div>
                  </details>
                );
              })}
            </div>
          ),
        )}
        {consents.map((c) => (
          <div key={c.consentId} className="turn">
            <ConsentCard c={c} readOnly={!canApprove} onDecide={(d) => answerConsent(c.consentId, d)} />
            {!canApprove && <p className="t3-muted hint">{t("phone.waitPc")}</p>}
          </div>
        ))}
        {asking.length > 0 && (
          <div className="turn">
            {canApprove ? (
              asking.length === 1 ? <PermissionCard key={asking[0]!.callId} tool={asking[0]!} inProject={false} {...(asking[0]!.via ? { where: asking[0]!.via } : {})} onDecide={(d, reason) => decide(asking[0]!.requestId, d, reason)} />
                : <ApprovalQueue asking={asking} inProject={false} onDecide={decide} />
            ) : (
              <p className="t3-muted hint">{t("phone.waitApprovalPc")}</p>
            )}
          </div>
        )}
        {thread.lastError && (
          <div className="run-error" role="alert">
            <b>{t("phone.runStopped")}</b> {thread.lastError.message}
          </div>
        )}
        {approvalSlot}
      </div>

      <div className="remote-composer">
        {changes.map((cs) => {
          const sum = changeSummary(cs);
          return (
            <div key={cs.id} className="change-bar" role="status">
              <Glyph name={cs.target === "revit" ? "host-revit" : "diff"} />
              <span>
                <b>{cs.target === "revit" ? t("phone.revitChanges", { count: sum.pending }) : cs.target === "issues" ? t("changeBars.issuesStaged", { count: sum.pending }) : t("changeBars.filesChanged", { count: sum.files })}</b>{" "}
                {cs.target === "files" && <span className="t3-data t3-faint">+{sum.added} −{sum.removed}</span>}
              </span>
              <span className="grow" />
              <button className="t3-btn t3-btn--sm" onClick={() => setReviewing(cs.id)}>{t("common.review")}</button>
            </div>
          );
        })}
        {error && <p className="hint err" role="alert">{error}</p>}
        {canSend ? (
          <form className="box remote-box" onSubmit={(e) => (e.preventDefault(), void send())}>
            {menu.length > 0 && <ComposerMenu id="remote-menu" items={menu} index={-1} onPick={pickMenu} onHover={() => {}} />}
            {(atts.length > 0 || images.length > 0) && (
              <div className="remote-atts">
                {images.map((image, index) => (
                  <span key={index} className="t3-tag remote-att">
                    {image.label}
                    <button type="button" className="t3-icon-btn" aria-label={t("composer.removeName", { name: image.label ?? "" })} onClick={() => setImages((current) => current.filter((_, i) => i !== index))}>
                      <i className="codicon codicon-close" aria-hidden="true" />
                    </button>
                  </span>
                ))}
                {atts.map((a) => (
                  <span key={refKey(a.ref)} className="t3-tag remote-att">
                    {a.name}
                    <button type="button" className="t3-icon-btn" title={t("composer.removeName", { name: a.name })} onClick={() => (setAtts((x) => x.filter((y) => y !== a)), setText((t) => removeMention(t, a.name)))}>
                      <i className="codicon codicon-close" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {teamStatus && <ComposerLead status={teamStatus} />}
            {!teamStatus && bar.extra.length > 0 && (
              <button type="button" className="t3-chip opt-chip remote-agents-chip" onClick={() => openSheet({ kind: "agents" })}
                aria-label={`${t("phone.severalAgents")}: ${t("lanes.agents", { count: 1 + bar.extra.length })}, ${t(MULTI_MODE_KEY[bar.mode])}`}>
                <i className="codicon codicon-split-horizontal" aria-hidden="true" /> {t("lanes.agents", { count: 1 + bar.extra.length })}, {t(MULTI_MODE_KEY[bar.mode])}
              </button>
            )}
            <div className="remote-input-row">
              <div className="remote-actions-anchor" ref={actionsRoot}>
                <button type="button" ref={actionsButton} className="t3-icon-btn remote-plus"
                  aria-label={t(actionsOpen ? "phone.closeOptions" : "phone.openOptions")}
                  aria-expanded={actionsOpen} aria-controls={actionsId}
                  onClick={(event) => {
                    setActionsOpen(!actionsOpen);
                    if (!actionsOpen && event.detail === 0) requestAnimationFrame(() => document.getElementById(actionsId)?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus());
                  }}>
                  <i className="codicon codicon-add" aria-hidden="true" />
                </button>
                <div id={actionsId} className="remote-actions-pop" hidden={!actionsOpen}>
                  <button type="button" className="remote-row" disabled={!!groupRun || readingImage || images.length >= MAX_IMAGES} onClick={() => (setActionsOpen(false), actionsButton.current?.focus(), camera.current?.click())}>
                    <i className="codicon codicon-device-camera" aria-hidden="true" /> {t("phone.camera")}
                  </button>
                  <button type="button" className="remote-row" disabled={!!groupRun || readingImage || images.length >= MAX_IMAGES} onClick={() => (setActionsOpen(false), actionsButton.current?.focus(), photos.current?.click())}>
                    <i className="codicon codicon-file-media" aria-hidden="true" /> {t("phone.photos")}
                  </button>
                  {projectId && !groupRun && <button type="button" className="remote-row" onClick={mentionProjectFile}>
                    <i className="codicon codicon-file" aria-hidden="true" /> {t("phone.projectFiles")}
                  </button>}
                  {!teamStatus && <button type="button" className="remote-row" aria-label={t("phone.agentModelOf", { label: label ?? t("phone.defaultLower") })} onClick={() => openSheet({ kind: "model" })}>
                    <T3Icon name="models" /> {label ?? t("phone.defaultModel")}
                  </button>}
                  {!thread.activeRun && <ChatActionsView canHandOff={hasMessages} agentsCount={teamStatus ? 1 : 1 + bar.extra.length} onPick={(kind) => (kind === "agents" && teamStatus ? setError(t("lanes.notInTeam")) : openSheet({ kind }))} />}
                </div>
              </div>
              <input hidden type="file" ref={camera} accept="image/jpeg,image/png,image/webp" capture="environment"
                onChange={(e) => { void addImage(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
              <input hidden type="file" ref={photos} accept="image/jpeg,image/png,image/webp"
                onChange={(e) => { void addImage(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
              <label className="sr-only" htmlFor="remote-prompt">{t("chat.message")}</label>
              <textarea ref={prompt} id="remote-prompt" rows={1} value={text} onChange={(e) => (setText(e.target.value), setCaret(e.target.selectionStart))} onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                placeholder={groupRun ? t("phone.groupSayPh") : compact ? t("mini.replyPh") : t("phone.promptPh")} />
              {thread.activeRun ? (
                <>
                  {groupRun && <SendButton compact={compact} disabled={readingImage || (!text.trim() && !images.length)} />}
                  {compact ? (
                    <button type="button" className="remote-round remote-round--stop" title={t("common.stop")} aria-label={t("common.stop")} onClick={() => void core.call("run.cancel", { runId: thread.activeRun!.runId }).catch(() => {})}>
                      <i className="codicon codicon-primitive-square" aria-hidden="true" />
                    </button>
                  ) : (
                    <button type="button" className="t3-btn t3-btn--sm" onClick={() => void core.call("run.cancel", { runId: thread.activeRun!.runId }).catch(() => {})}>{t("common.stop")}</button>
                  )}
                </>
              ) : (
                <SendButton compact={compact} disabled={readingImage || (!text.trim() && !images.length)} />
              )}
            </div>
          </form>
        ) : (
          <p className="t3-faint hint">{t("phone.readOnly")}</p>
        )}
      </div>

      {sheet?.kind === "model" && (
        <RemoteSheet title={t("phone.agentModel")} onClose={() => setSheet(undefined)}>
          <ModelPickerView agents={agents} accounts={accounts} models={models} modelsError={modelsError} value={draftPick} onChange={setDraftPick} onDone={() => (setPick(draftPick), setSheet(undefined))} />
        </RemoteSheet>
      )}
      {sheet?.kind === "pipeline" && (
        <RemoteSheet title={t("hub.runPipeline")} onClose={() => setSheet(undefined)}>
          <PipelineRunDialog pipelines={pipelines} {...(sheet.task ? { initialTask: sheet.task } : {})} onRun={runPipeline} onCancel={() => setSheet(undefined)} />
        </RemoteSheet>
      )}
      {sheet?.kind === "agents" && (
        <RemoteSheet title={t("phone.severalAgents")} onClose={() => setSheet(undefined)}>
          <div className="remote-agents-sheet">
            <AgentBar primary={{ ...primary, label: pickLabel(pick, agents) ?? t("common.assistant") }} bar={bar} agents={agents} max={maxAgents} always
              chatModel={pick?.accountId && pick.model ? { accountId: pick.accountId, model: pick.model } : undefined} onChange={setBar} />
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" onClick={() => setSheet(undefined)}>{t("phone.agentsDone")}</button>
          </div>
        </RemoteSheet>
      )}
      {sheet?.kind === "group" && (
        <RemoteSheet title={t("run.group")} onClose={() => setSheet(undefined)}>
          <GroupDialog agents={agents} {...(sheet.task ? { initialTask: sheet.task } : {})} onRun={runGroup} onCancel={() => setSheet(undefined)} />
        </RemoteSheet>
      )}
      {sheet?.kind === "handoff" && (
        <RemoteSheet title={t("chat.handOffTo")} onClose={() => setSheet(undefined)}>
          <HandoffDialog agents={agents} {...(thread.lastRun && !thread.lastRun.coordinator ? { currentAgentId: thread.lastRun.agentId ?? "native" } : {})} onHandoff={handOff} onCancel={() => setSheet(undefined)} />
        </RemoteSheet>
      )}
    </div>
  );
}

/** Send: a text button, or in the mini window a round arrow button. */
function SendButton({ compact, disabled }: { compact: boolean; disabled: boolean }) {
  const t = useT();
  return compact ? (
    <button type="submit" className="remote-round remote-round--send" title={t("chat.send")} aria-label={t("chat.send")} disabled={disabled}>
      <i className="codicon codicon-arrow-up" aria-hidden="true" />
    </button>
  ) : (
    <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={disabled}>{t("chat.send")}</button>
  );
}
