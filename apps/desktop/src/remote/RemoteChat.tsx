import type {
  AgentDescriptor, AttachmentRef, BusEvent, ConsentDecision, Conversation, DeviceScope, DrawingRef, KnowledgeCitation, MentionSuggestion, ModelInfo, Skill, PermissionDecision, Pipeline, ProviderAccount,
} from "@t3lab/protocol";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { citationsOfRun } from "../core/citations";
import { COMMANDS, applyPick, detectTrigger, filterCommands, filterSkills, mentionRef, parseCommand, refKey, removeMention, searchAttachment, skillArgs, skillRef, type SlashCommand, type Trigger } from "../core/composer";
import { changeSetById, changeSummary, emptyThread, openChangeSets, pendingPermission, reduceThread, type ThreadState, type ThreadTool } from "../core/thread";
import { useCore, useOpenChat } from "../core/useCore";
import { ChangeSetPanel } from "../views/ChangeSetPanel";
import { PermissionCard } from "../views/ChatView";
import { ConsentCard, fallbackState } from "../views/LiveView";
import { AnswerText, SourcePanel } from "../views/Citations";
import { ComposerMenu, type MenuItem } from "../views/ComposerParts";
import { HandoffDialog, HandoffNote, OrchestrationCardView, ParallelDialog, PipelineRunDialog, ProposalCard } from "../views/Hub2Parts";
import { ChatActionsView, ModelPickerView, RemoteSheet, pickLabel, type ModelPick } from "./RemoteParts";
import { RevitReview } from "./RemoteRuns";

const CitedSheet = lazy(() => import("./CitedSheet"));

/** Events the chat's consent cards are worked out from (fallbackState). */
const FALLBACK_EVENTS: ReadonlySet<string> = new Set(["consent.requested", "consent.resolved", "run.finished", "run.failed", "run.cancelled"]);

const TOOL_STATE: Record<ThreadTool["status"], [string, string]> = {
  queued: ["t3-status--ring", "Waiting"],
  asking: ["t3-status--warn", "Needs approval"],
  running: ["t3-status--run", "Running"],
  done: ["t3-status--ok", "Done"],
  error: ["t3-status--err", "Failed"],
  denied: ["t3-status--err", "Not allowed"],
  stopped: ["t3-status--ring", "Stopped"],
};

/** The `/` commands a phone has (Stop is its own button): the rest (files from this device, the inspector, memory editing) are at the PC. */
export const PHONE_COMMANDS: readonly SlashCommand[] = COMMANDS.filter((c) => ["search", "pipeline", "parallel", "handoff"].includes(c.name));

type Sheet = { kind: "model" } | { kind: "more" } | { kind: "pipeline" | "parallel" | "handoff"; task?: string };

const noCites = new Map<number, KnowledgeCitation>();

/**
 * One chat on a phone: messages with citation chips, tool rows, approval and memory proposal
 * cards, the change bars with their reviews (files and Revit), and a composer with the agent and
 * model picker, `/` commands, `@` mentions and the "More" sheet (Run pipeline, Run in parallel,
 * Hand off to…).
 */
export function RemoteChat({ conversationId, scopes }: { conversationId: string; scopes: DeviceScope[] }) {
  const core = useCore();
  const [, openChat] = useOpenChat();
  const [thread, setThread] = useState<ThreadState>(emptyThread);
  const [conv, setConv] = useState<Conversation>();
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [atts, setAtts] = useState<{ ref: AttachmentRef; name: string }[]>([]);
  const [error, setError] = useState<string>();
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>();
  const [cited, setCited] = useState<DrawingRef>();
  const [source, setSource] = useState<KnowledgeCitation>();
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [accounts, setAccounts] = useState<Pick<ProviderAccount, "id" | "label" | "kind" | "credential">[]>([]);
  const [models, setModels] = useState<ModelInfo[]>();
  const [modelsError, setModelsError] = useState<string>();
  const [pick, setPick] = useState<ModelPick>();
  const [draftPick, setDraftPick] = useState<ModelPick>({ agentId: "native", accountId: "", model: "" });
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [mentions, setMentions] = useState<MentionSuggestion[]>([]);
  /** Skills for `$` (the phone may use skills, never edit them). */
  const [skills, setSkills] = useState<Skill[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const canSend = scopes.includes("send");
  const canApprove = scopes.includes("approve");
  /** Consent cards and run ends of this chat (4.5): the phone may answer "Send this chat to <host>?". */
  const [fbEvents, setFbEvents] = useState<BusEvent[]>([]);

  useEffect(() => {
    setThread(emptyThread);
    setReviewing(null);
    setPick(undefined);
    setAtts([]);
    setFbEvents([]);
    const off = core.onEvent((e) => {
      if (e.conversationId !== conversationId) return;
      setThread((s) => reduceThread(s, e));
      if (FALLBACK_EVENTS.has(e.type)) setFbEvents((l) => (l.some((x) => x.id === e.id) ? l : [...l, e]));
    });
    void core.subscribe(conversationId).catch((e: Error) => setError(e.message));
    core.call("conversation.list", {}).then((l) => setConv(l.find((c) => c.id === conversationId)), () => {});
    return () => {
      off();
      void core.unsubscribe(conversationId).catch(() => {});
    };
  }, [core, conversationId]);

  // The lists for the picker: read-only, never keys or server addresses.
  useEffect(() => {
    if (!canSend) return;
    core.call("agents.list", {}).then((a) => setAgents(a.filter((x) => x.kind === "native" || x.status === "ready")), () => {});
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

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [thread.messages, thread.tools]);

  // `@` mentions: files of the chat's project folder and its knowledge documents.
  const trigger: Trigger | undefined = canSend ? detectTrigger(text, caret) : undefined;
  const mentionQuery = trigger?.kind === "mention" ? trigger.query : undefined;
  const projectId = conv?.projectId ?? undefined;
  useEffect(() => {
    if (mentionQuery === undefined || !projectId) return setMentions([]);
    let live = true;
    const t = setTimeout(() => core.call("composer.suggest", { projectId, query: mentionQuery, limit: 8 }).then((s) => live && setMentions(s), () => live && setMentions([])), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [core, mentionQuery, projectId]);
  const skillOpen = trigger?.kind === "skill";
  useEffect(() => {
    if (skillOpen) core.call("skills.list", { ...(projectId ? { projectId } : {}) }).then(setSkills, () => setSkills([]));
  }, [core, projectId, skillOpen]);
  const menu: MenuItem[] = trigger?.kind === "slash" ? filterCommands(trigger.query, PHONE_COMMANDS).map((command) => ({ kind: "command", command }))
    : trigger?.kind === "mention" ? mentions.map((s) => ({ kind: "mention", s }))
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
    const r = applyPick(text, trigger, `@${it.s.name} `);
    setText(r.text);
    setCaret(r.caret);
    const ref = mentionRef(it.s);
    setAtts((a) => (a.some((x) => refKey(x.ref) === refKey(ref)) ? a : [...a, { ref, name: it.s.name }]));
  };

  const citeMaps = useMemo(() => new Map(Object.entries(thread.runEvents).map(([id, evs]) => [id, citationsOfRun(evs)])), [thread.runEvents]);
  const groundedRuns = useMemo(() => new Set(thread.messages.flatMap((m) => (m.role === "user" && m.grounded && m.runId ? [m.runId] : []))), [thread.messages]);

  const lastPick = (): ModelPick => {
    const r = thread.lastRun && !thread.lastRun.coordinator ? thread.lastRun : undefined;
    const fallback = accounts.find((a) => a.credential === "env" || a.credential === "keychain") ?? accounts.find((a) => a.kind === "mock") ?? accounts[0];
    return { agentId: r?.agentId ?? "native", accountId: r?.accountId ?? fallback?.id ?? "", model: r?.model ?? "" };
  };
  const chatModel = () => (pick && pick.accountId && pick.model ? { accountId: pick.accountId, model: pick.model } : {});
  const openSheet = (s: Sheet) => {
    setError(undefined);
    if (s.kind === "model") setDraftPick(pick ?? lastPick());
    if (s.kind === "pipeline") core.call("pipeline.list", {}).then(setPipelines, () => {});
    setSheet(s);
  };

  const send = async () => {
    const body = text.trim();
    if (!body || thread.activeRun) return;
    setError(undefined);
    const cmd = parseCommand(body, PHONE_COMMANDS);
    if (cmd) {
      setText("");
      if (cmd.command.name === "search") {
        if (!projectId || !cmd.arg) return setError("Type what to search for after /search.");
        try {
          const hits = await core.call("knowledge.search", { projectId, query: cmd.arg, limit: 8, mode: "hybrid" });
          setAtts((a) => [...a, { ref: searchAttachment(cmd.arg, hits), name: `Search: ${cmd.arg}` }]);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
        return;
      }
      return openSheet({ kind: cmd.command.name as "pipeline" | "parallel" | "handoff", ...(cmd.arg ? { task: cmd.arg } : {}) });
    }
    const sent = atts;
    setText("");
    setAtts([]);
    try {
      const who = pick ? (agents.find((a) => a.id === pick.agentId)?.caps.choosesModel === false ? { agentId: pick.agentId } : { ...(pick.agentId !== "native" ? { agentId: pick.agentId } : {}), ...chatModel() }) : {};
      await core.call("chat.send", { conversationId, text: body, ...who, ...(sent.length ? { attachments: sent.map((a) => a.ref) } : {}) });
    } catch (e) {
      setText(body);
      setAtts(sent);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const decide = (requestId: string | undefined, decision: PermissionDecision) => {
    if (requestId) core.call("permission.respond", { requestId, decision }).catch((e: Error) => setError(e.message));
  };
  const runPipeline = async (pipelineId: string, task: string) => {
    await core.call("pipeline.run", { conversationId, pipelineId, task, ...chatModel() });
    setSheet(undefined);
  };
  const runParallel = async (q: { agentIds: string[]; judgeId: string; task: string; rubric?: string }) => {
    await core.call("parallel.run", { conversationId, ...q, ...chatModel() });
    setSheet(undefined);
  };
  const handOff = async (to: string, note: string) => {
    const target = agents.find((a) => a.id === to);
    await core.call("chat.handoff", { conversationId, agentId: to, ...(note ? { note } : {}), ...(target?.caps.choosesModel ? chatModel() : {}) });
    setPick(target?.caps.choosesModel ? (pick ? { ...pick, agentId: to } : undefined) : { agentId: to, accountId: "", model: "" });
    setSheet(undefined);
  };

  const asking = pendingPermission(thread);
  const consents = fallbackState(fbEvents).pending;
  const answerConsent = (consentId: string, decision: ConsentDecision) => {
    core.call("consent.respond", { consentId, decision }).catch((e: Error) => setError(e.message));
  };
  const changes = openChangeSets(thread);
  const reviewed = changeSetById(thread, reviewing ?? undefined);

  if (cited && projectId) return <Suspense fallback={<p className="t3-muted remote-page">Opening the sheet…</p>}><CitedSheet projectId={projectId} sheet={cited} onClose={() => setCited(undefined)} /></Suspense>;
  if (source) return <div className="remote-review"><SourcePanel c={source} onClose={() => setSource(undefined)} /></div>;
  if (reviewed) {
    return (
      <div className="remote-review">
        {!canApprove ? (
          <p className="t3-muted remote-page">This device may not review changes.</p>
        ) : reviewed.target === "revit" ? (
          <section className="review remote-page" aria-label="Revit change set review">
            <div className="review-head">
              <span className="t3-label">Revit changes</span>
              <span className="grow" />
              <button className="t3-icon-btn" title="Close review" onClick={() => setReviewing(null)}>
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
  const label = pickLabel(pick, agents) ?? (thread.lastRun?.model || (thread.lastRun?.agentId && thread.lastRun.agentId !== "native" ? agents.find((a) => a.id === thread.lastRun!.agentId)?.name : undefined));

  return (
    <div className="remote-chat">
      <div className="remote-msgs" ref={scroller}>
        {!hasMessages && <p className="t3-muted remote-empty">{canSend ? "Write the first message below." : "No messages yet."}</p>}
        {thread.messages.map((m) =>
          m.handoff ? (
            <HandoffNote key={m.id} h={m.handoff} />
          ) : m.orchestrationId && thread.orchestrations[m.orchestrationId] ? (
            <div key={m.id} className="turn"><OrchestrationCardView o={thread.orchestrations[m.orchestrationId]!} onOpenChat={(id) => openChat(id)} /></div>
          ) : m.proposalId && thread.proposals[m.proposalId] ? (
            <div key={m.id} className="turn">
              {canApprove ? (
                <ProposalCard p={thread.proposals[m.proposalId]!}
                  onAccept={() => core.call("memory.update", { id: m.proposalId!, status: "active" }).then(() => {})}
                  onEdit={(body, kind, inProject) => core.call("memory.update", { id: m.proposalId!, body, kind, projectId: inProject ? (thread.proposals[m.proposalId!]!.memory.projectId ?? null) : null, status: "active" }).then(() => {})}
                  onReject={() => core.call("memory.delete", { id: m.proposalId! }).then(() => {})} />
              ) : (
                <p className="t3-muted hint">A memory proposal waits for review at the PC.</p>
              )}
            </div>
          ) : m.compaction ? (
            <p key={m.id} className="t3-faint hint remote-note">Earlier messages were summarised.</p>
          ) : (
            <div key={m.id} className={`turn turn--${m.role}${m.compacted ? " turn--compacted" : ""}`}>
              {m.role === "assistant" && (
                <div className="who">
                  <b>{m.who ?? "Assistant"}</b>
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
                {m.images?.length ? <span className="t3-faint"> [{m.images.length} image{m.images.length === 1 ? "" : "s"}]</span> : null}
                {m.streaming && <span className="caret" aria-hidden="true" />}
              </div>
              {m.toolCallIds?.map((id) => {
                const t = thread.tools[id];
                if (!t) return null;
                const [cls, label] = t.staged && t.status === "done" ? ["t3-status--warn", "Staged for review"] : TOOL_STATE[t.status];
                return (
                  <details key={id} className="tool-row">
                    <summary>
                      <span className={`t3-status ${cls}`} aria-hidden="true" />
                      <span className="t3-data tool-name">{t.server ? `${t.server} · ${t.name}` : t.name}</span>
                      <span className="grow" />
                      <span className="t3-faint tool-state">{label}</span>
                    </summary>
                    <div className="tool-body">
                      <pre className="t3-data">{JSON.stringify(t.args ?? {}, null, 2)}</pre>
                      {t.result !== undefined && <pre className="t3-data">{t.result}</pre>}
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
            {!canApprove && <p className="t3-muted hint">Waiting for an answer at the PC.</p>}
          </div>
        ))}
        {asking && (
          <div className="turn">
            {canApprove ? (
              <PermissionCard key={asking.callId} tool={asking} inProject={false} onDecide={(d) => decide(asking.requestId, d)} />
            ) : (
              <p className="t3-muted hint">Waiting for approval at the PC.</p>
            )}
          </div>
        )}
        {thread.lastError && (
          <div className="run-error" role="alert">
            <b>The run stopped.</b> {thread.lastError.message}
          </div>
        )}
      </div>

      <div className="remote-composer">
        {changes.map((cs) => {
          const sum = changeSummary(cs);
          return (
            <div key={cs.id} className="change-bar" role="status">
              <i className={`codicon ${cs.target === "revit" ? "codicon-symbol-structure" : "codicon-diff"}`} aria-hidden="true" />
              <span>
                <b>{cs.target === "revit" ? `${sum.pending} Revit ${sum.pending === 1 ? "change" : "changes"}` : `${sum.files} ${sum.files === 1 ? "file" : "files"} changed`}</b>{" "}
                {cs.target === "files" && <span className="t3-data t3-faint">+{sum.added} −{sum.removed}</span>}
              </span>
              <span className="grow" />
              <button className="t3-btn t3-btn--sm" onClick={() => setReviewing(cs.id)}>Review</button>
            </div>
          );
        })}
        {error && <p className="hint err" role="alert">{error}</p>}
        {canSend ? (
          <form className="box remote-box" onSubmit={(e) => (e.preventDefault(), void send())}>
            {menu.length > 0 && <ComposerMenu id="remote-menu" items={menu} index={-1} onPick={pickMenu} onHover={() => {}} />}
            {atts.length > 0 && (
              <div className="remote-atts">
                {atts.map((a) => (
                  <span key={refKey(a.ref)} className="t3-tag remote-att">
                    {a.name}
                    <button type="button" className="t3-icon-btn" title={`Remove ${a.name}`} onClick={() => (setAtts((x) => x.filter((y) => y !== a)), setText((t) => removeMention(t, a.name)))}>
                      <i className="codicon codicon-close" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <label className="sr-only" htmlFor="remote-prompt">Message</label>
            <textarea id="remote-prompt" rows={2} value={text} onChange={(e) => (setText(e.target.value), setCaret(e.target.selectionStart))} onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              placeholder="Message. / for commands, @ for files" />
            <div className="foot">
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost remote-pick" title="Agent and model" aria-label={`Agent and model: ${label ?? "default"}`} onClick={() => openSheet({ kind: "model" })}>
                <i className="codicon codicon-sparkle" aria-hidden="true" /> <span className="remote-pick-label">{label ?? "Default model"}</span>
              </button>
              <button type="button" className="t3-icon-btn" title="Run pipeline, run in parallel, hand off" aria-label="More" onClick={() => openSheet({ kind: "more" })} disabled={!!thread.activeRun}>
                <i className="codicon codicon-ellipsis" aria-hidden="true" />
              </button>
              <span className="grow" />
              {thread.activeRun ? (
                <button type="button" className="t3-btn t3-btn--sm" onClick={() => void core.call("run.cancel", { runId: thread.activeRun!.runId }).catch(() => {})}>Stop</button>
              ) : (
                <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!text.trim()}>Send</button>
              )}
            </div>
          </form>
        ) : (
          <p className="t3-faint hint">This device can read only.</p>
        )}
      </div>

      {sheet?.kind === "model" && (
        <RemoteSheet title="Agent and model" onClose={() => setSheet(undefined)}>
          <ModelPickerView agents={agents} accounts={accounts} models={models} modelsError={modelsError} value={draftPick} onChange={setDraftPick} onDone={() => (setPick(draftPick), setSheet(undefined))} />
        </RemoteSheet>
      )}
      {sheet?.kind === "more" && (
        <RemoteSheet title="More" onClose={() => setSheet(undefined)}>
          <ChatActionsView canHandOff={hasMessages} onPick={(kind) => openSheet({ kind })} />
        </RemoteSheet>
      )}
      {sheet?.kind === "pipeline" && (
        <RemoteSheet title="Run pipeline" onClose={() => setSheet(undefined)}>
          <PipelineRunDialog pipelines={pipelines} {...(sheet.task ? { initialTask: sheet.task } : {})} onRun={runPipeline} onCancel={() => setSheet(undefined)} />
        </RemoteSheet>
      )}
      {sheet?.kind === "parallel" && (
        <RemoteSheet title="Run in parallel" onClose={() => setSheet(undefined)}>
          <ParallelDialog agents={agents} {...(sheet.task ? { initialTask: sheet.task } : {})} onRun={runParallel} onCancel={() => setSheet(undefined)} />
        </RemoteSheet>
      )}
      {sheet?.kind === "handoff" && (
        <RemoteSheet title="Hand off to…" onClose={() => setSheet(undefined)}>
          <HandoffDialog agents={agents} {...(thread.lastRun && !thread.lastRun.coordinator ? { currentAgentId: thread.lastRun.agentId ?? "native" } : {})} onHandoff={handOff} onCancel={() => setSheet(undefined)} />
        </RemoteSheet>
      )}
    </div>
  );
}
