/**
 * Today (roadmap/ab-bim-assistant.md AB.10, cards BA08 and BA09): the BIM project assistant's task
 * cards for the current project. The side list is the zone tree with counts and the discipline
 * filter; the main tile has Tasks, Updates and Closed, the cards grouped by zone in the Core's order
 * (AB.7), and a card's detail with "Why here", its steps, its timeline and its resources.
 *
 * Start task (BA09) opens a new chat with a draft made from the card (core/todayStart.ts): the card's
 * text and sources are quoted in it as untrusted data, step links count only for skills, recipes
 * and checks this project has, and nothing is sent until the user presses Send.
 *
 * The Core pushes `assistant` (card ids only) when cards change; the view reads them again.
 */
import { offInProject, type FeatureId } from "@t3lab/protocol";
import type { AssistantAddSource, AssistantAssignPreview, AssistantBrief, AssistantCalendarDay, AssistantDigestRow, AssistantCard, AssistantCardAction, AssistantDismissReason, AssistantSignal, AssistantStep, AssistantTaskCard, AssistantZone } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { useCoreData } from "../core/coreData";
import { useFeatures } from "../core/features";
import { useProjectOff } from "../core/projectDefaults";
import {
  ALL_ZONES, canDo, canStart, disciplineCode, disciplineGroups, filterCards, groupByZone, isOpenCard, isTask, localDate, NO_DISCIPLINE, tabCounts, TODAY_TABS, UNSORTED, zoneIndex, zonePath, zoneRows,
  type TodayTab, type ZoneFilter,
} from "../core/today";
import { LINK_KIND, resolveStepLink, startTask, type KnownIds } from "../core/todayStart";
import { onTodayCard, onTodayZone, takeTodayCard, takeTodayZone } from "../core/todayFocus";
import { useCore } from "../core/useCore";
import { formatDateTime, useLang, useT, type MessageKey } from "../i18n";
import { Segmented } from "./Segmented";
import { DismissReasons, DueTag, shortWhen, sourceName, StateLabel, TaskCard, type TaskCardActions } from "./TaskCard";
import { BriefLine, CalendarStrip, PartOff, PartsOff, QuickAdd } from "./TodayBasics";
import { toBase64 } from "../core/composer";
import { TodayTeamWeek } from "./TodayTeam";
import { TaskHelpers } from "./TaskHelpers";
import { T3Icon } from "./T3Icon";
import { ViewBody, ViewEmpty, ViewHeader, ViewShell, ViewTabs } from "./ViewShell";

const TAB_KEY: Record<TodayTab, MessageKey> = { tasks: "today.tabTasks", updates: "today.tabUpdates", closed: "today.tabClosed" };
const EMPTY_KEY: Record<TodayTab, MessageKey> = { tasks: "today.emptyTasks", updates: "today.emptyUpdates", closed: "today.emptyClosed" };
const BY_KEY: Record<string, MessageKey> = { rule: "today.byRule", local: "today.byLocal", cloud: "today.byCloud", user: "today.byUser" };

export interface TodaySideProps {
  zones: ReadonlyMap<string, AssistantZone>;
  /** The open cards of the current tab (before the zone filter): what the counts count. */
  cards: readonly AssistantCard[];
  zone: ZoneFilter;
  onZone: (z: ZoneFilter) => void;
  hidden: ReadonlySet<string>;
  onToggle: (group: string) => void;
}

/** The side list: every zone with its cards, the cards with no zone, then the discipline filter. */
export function TodaySide({ zones, cards, zone, onZone, hidden, onToggle }: TodaySideProps) {
  const t = useT();
  const rows = zoneRows(zones, cards);
  const unsorted = cards.filter((c) => !c.zone).length;
  const groups = disciplineGroups(cards);
  const row = (id: string, label: string, count: number, depth = 1) => (
    <button key={id} type="button" className="item sect-item today-zone" data-depth={depth} aria-current={zone === id} onClick={() => onZone(id)}>
      <span className="item-title">{label}</span>
      <span className="sect-meta t3-data">{count || ""}</span>
    </button>
  );
  return (
    <>
      <div className="side-head">
        <span className="t3-label">{t("today.zones")}</span>
      </div>
      <nav className="side-body sect-nav" aria-label={t("today.sideLabel")}>
        <div className="sect-group">
          {row(ALL_ZONES, t("today.allZones"), cards.length)}
          {rows.map((r) => row(r.id, r.name, r.count, Math.min(r.depth, 4)))}
          {row(UNSORTED, t("today.unsorted"), unsorted)}
        </div>
        {groups.length > 0 && (
          <div className="sect-group today-discs" role="group" aria-label={t("today.disciplines")}>
            <span className="t3-label sect-group-label" aria-hidden="true">{t("today.disciplines")}</span>
            {groups.map((g) => {
              const name = g.id === NO_DISCIPLINE ? t("today.noDiscipline") : disciplineCode(g.id);
              return (
                <label key={g.id} className="today-disc-row" title={t("today.showDiscipline", { discipline: name })}>
                  <input type="checkbox" checked={!hidden.has(g.id)} onChange={() => onToggle(g.id)} />
                  {g.id === NO_DISCIPLINE ? <span className="item-title">{name}</span> : <span className="t3-tag">{name}</span>}
                  <span className="sect-meta t3-data">{g.count}</span>
                </label>
              );
            })}
          </div>
        )}
      </nav>
    </>
  );
}

export interface TodayActions extends TaskCardActions {
  back(): void;
  check(): void;
  openSkills(): void;
  openChecks(): void;
}

/** The parts of Today's page with a switch of their own (FT08). The helpers of a card come as an element. */
export type TodayPart = "brief" | "calendar" | "quickAdd" | "updates" | "team" | "week";
const PART_NAME: Record<TodayPart, MessageKey> = { updates: "features.updates", brief: "features.brief", quickAdd: "features.quickAdd", calendar: "features.calendar", team: "features.team", week: "features.week" };
const PART_ORDER = Object.keys(PART_NAME) as TodayPart[];

export interface TodayPageProps {
  /** The parts switched off: one quiet line names them. */
  off?: ReadonlySet<TodayPart>;
  /** Of those, the ones the project's file turns off (FT11). */
  offHere?: ReadonlySet<TodayPart>;
  /** The project's file turns the whole assistant off: one card, no list. */
  projectOff?: boolean;
  hasProject: boolean;
  cards: AssistantCard[];
  zones?: AssistantZone[];
  loaded: boolean;
  error?: string;
  tab: TodayTab;
  onTab: (tab: TodayTab) => void;
  zone: ZoneFilter;
  onZone: (z: ZoneFilter) => void;
  hidden: ReadonlySet<string>;
  onToggle: (group: string) => void;
  /** The local date `YYYY-MM-DD`. */
  today: string;
  /** The card whose detail shows, with the signals it cites. */
  selected?: { card: AssistantCard; signals: AssistantSignal[] };
  known?: KnownIds;
  /** The id of the card a change is being saved for. */
  busy?: string;
  checking?: boolean;
  notice?: { text: string; error?: boolean };
  actions: TodayActions;
  /** The brief and the weekly zone digest (BA17). */
  brief?: AssistantBrief;
  digest?: AssistantDigestRow[];
  /** The next 14 days (BA33). */
  calendar?: AssistantCalendarDay[];
  /** Quick add (BA33, BA18). */
  onAdd?: (text: string, source: AssistantAddSource) => Promise<void>;
  /** Import a WhatsApp chat export (BA40). */
  onImport?: (name: string, text: string) => Promise<void>;
  /** A dropped meeting transcript (CN11). */
  onTranscript?: (file: File) => Promise<void>;
  /** Assign from a typed "@name …" line (BA38). */
  onPreview?: (text: string) => Promise<AssistantAssignPreview | null>;
  onAssign?: (text: string) => Promise<void>;
  /** The team view and the week (BA37, BA41), under the tasks. */
  team?: ReactNode;
  /** Context, who to ask and specs of a task (BA39, BA42, BA43), in its detail. */
  helpers?: (card: AssistantTaskCard) => ReactNode;
}

/** The whole view from props (the tests render it without a Core). */
export function TodayPage(p: TodayPageProps) {
  const t = useT();
  const byId = useMemo(() => zoneIndex(p.zones, p.cards), [p.zones, p.cards]);
  const counts = tabCounts(p.cards);
  const off = p.off ?? new Set<TodayPart>();
  const offHere = PART_ORDER.filter((x) => off.has(x) && p.offHere?.has(x));
  const offInSettings = PART_ORDER.filter((x) => off.has(x) && !p.offHere?.has(x));
  const tab = p.tab === "updates" && off.has("updates") ? "tasks" : p.tab;
  const tabs = TODAY_TABS.filter((x) => x !== "updates" || !off.has("updates"));
  const ofTab = filterCards(p.cards, { tab, zone: ALL_ZONES, hidden: new Set() }, byId);
  const shown = filterCards(p.cards, { tab, zone: p.zone, hidden: p.hidden }, byId);
  const groups = groupByZone(shown, byId, t("today.unsorted"));
  // The updates on screen (after the zone and discipline filters) that "Mark all read" marks.
  const unread = shown.filter((c) => !isTask(c) && !c.read);
  const side = <TodaySide zones={byId} cards={ofTab} zone={p.zone} onZone={p.onZone} hidden={p.hidden} onToggle={p.onToggle} />;
  if (p.projectOff)
    return (
      <ViewShell view="today" label={t("today.title")} className="today-view">
        <ViewHeader title={t("today.title")} lead={t("today.lead")} />
        <ViewBody className="today">
          <ViewEmpty><T3Icon name="routines" /><p>{t("today.offHere")}</p><p className="t3-muted hint">{t("today.offHereHint", { item: t("projectFile.menuItem") })}</p></ViewEmpty>
        </ViewBody>
      </ViewShell>
    );
  return (
    <ViewShell view="today" label={t("today.title")} sideLabel={t("today.sideLabel")} className="today-view" side={side}>
      {p.selected ? (
        <CardDetail {...p} card={p.selected.card} zoneName={p.selected.card.zone ? zonePath(byId, p.selected.card.zone.value) : undefined} />
      ) : (
        <>
          <ViewHeader
            title={t("today.title")}
            lead={t("today.lead")}
            actions={p.hasProject && (
              <>
                {tab === "updates" && unread.length > 0 && (
                  <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!p.busy} onClick={() => unread.forEach((c) => p.actions.read(c, true))}>
                    <i className="codicon codicon-check-all" aria-hidden="true" /> {t("today.markAllRead")}
                  </button>
                )}
                <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.checking} onClick={p.actions.check}>
                  <i className="codicon codicon-refresh" aria-hidden="true" /> {t(p.checking ? "today.checking" : "today.checkNow")}
                </button>
              </>
            )}
          />
          <ViewTabs>
            <Segmented label={t("today.tabsLabel")}>
              {tabs.map((x) => (
                <button key={x} type="button" aria-pressed={tab === x} onClick={() => p.onTab(x)}>
                  {t(TAB_KEY[x])} <span className="t3-data today-tab-count">{counts[x]}</span>
                </button>
              ))}
            </Segmented>
          </ViewTabs>
          <ViewBody className="today">
            {p.notice && <p className={`hint${p.notice.error ? " err" : ""}`} role={p.notice.error ? "alert" : "status"}>{p.notice.text}</p>}
            {p.hasProject && tab === "tasks" && <PartsOff names={offInSettings.map((x) => PART_NAME[x])} />}
            {p.hasProject && tab === "tasks" && <PartsOff here names={offHere.map((x) => PART_NAME[x])} />}
            {p.hasProject && tab === "tasks" && !off.has("brief") && (p.brief && <BriefLine brief={p.brief} {...(p.digest ? { digest: p.digest } : {})} />)}
            {p.hasProject && tab === "tasks" && !off.has("quickAdd") && ( p.onAdd && <QuickAdd onAdd={p.onAdd} {...(p.onImport ? { onImport: p.onImport } : {})} {...(p.onTranscript ? { onTranscript: p.onTranscript } : {})} {...(p.onPreview && p.onAssign ? { onPreview: p.onPreview, onAssign: p.onAssign } : {})} />)}
            {p.hasProject && tab === "tasks" && !off.has("calendar") && ( p.calendar && <CalendarStrip days={p.calendar} cards={p.cards} today={p.today} onOpen={p.actions.open} />)}
            {p.hasProject && tab === "tasks" && p.team}
            {p.error && <p className="hint err" role="alert">{t("today.loadError", { error: p.error })}</p>}
            {!p.hasProject ? (
              <ViewEmpty><T3Icon name="project" /><p>{t("today.noProject")}</p></ViewEmpty>
            ) : !p.loaded && !p.cards.length ? (
              <p className="t3-muted hint">{t("common.loading")}</p>
            ) : groups.length === 0 ? (
              <ViewEmpty><T3Icon name="routines" /><p>{t(EMPTY_KEY[tab])}</p></ViewEmpty>
            ) : (
              groups.map((g) => (
                <section key={g.key} className="today-group" aria-label={g.label}>
                  <h2 className="today-group-head">
                    <span className="t3-label">{g.label}</span>
                    <span className="today-group-rule" aria-hidden="true" />
                    <span className="t3-data t3-faint" title={t("today.groupCount", { count: g.cards.length })}>{g.cards.length}</span>
                  </h2>
                  <ul className="today-cards">
                    {g.cards.map((c) => (
                      <li key={c.id}><TaskCard card={c} today={p.today} busy={p.busy === c.id} actions={p.actions} /></li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </ViewBody>
        </>
      )}
    </ViewShell>
  );
}

/** A step's link: a known skill, recipe or check by name (with where to open it), a file path, or an unknown id as plain text. */
function StepLink({ step, known, actions }: { step: AssistantStep; known: KnownIds | undefined; actions: TodayActions }) {
  const t = useT();
  const link = resolveStepLink(step, known);
  if (!link) return null;
  if (!link.known) return <span className="today-step-link t3-faint" data-known="false">{t("today.linkUnknown", { id: link.id })}</span>;
  const kind = t(LINK_KIND[link.kind]);
  if (link.kind === "file") return <span className="today-step-link"><span className="t3-tag">{kind}</span> <span className="t3-data">{link.id}</span></span>;
  const open = link.kind === "skill" ? actions.openSkills : link.kind === "check" ? actions.openChecks : undefined;
  const label = link.kind === "skill" ? t("today.openSkills") : t("today.openChecks");
  return (
    <span className="today-step-link" data-known="true">
      <span className="t3-tag">{kind}</span> <span>{link.name}</span>
      {open && (
        <button type="button" className="t3-icon-btn" title={label} aria-label={label} onClick={open}>
          <i className="codicon codicon-link-external" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

/** Where a link goes, shown beside its label: the label is source text and may name another place. */
const linkHost = (link: string) => (URL.canParse(link) ? new URL(link).host : link);

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="today-sect" aria-label={title}>
      <h2 className="t3-label today-sect-head">{title}</h2>
      {children}
    </section>
  );
}

/** A card's detail (AB.10): what happened, why it is here, the steps, the timeline, the resources and the buttons its state allows. */
function CardDetail(p: TodayPageProps & { card: AssistantCard; zoneName: string | undefined }) {
  const t = useT();
  const lang = useLang();
  const [dismissing, setDismissing] = useState(false);
  const { card, actions } = p;
  const task = isTask(card) ? card : undefined;
  const busy = p.busy === card.id;
  const guess = card.zone ?? card.discipline;
  const meta = (
    <span className="today-detail-meta">
      {card.discipline && <span className="t3-tag">{disciplineCode(card.discipline.value)}</span>}
      {p.zoneName && <span>{p.zoneName}</span>}
      {task && <DueTag card={task} today={p.today} />}
      <StateLabel card={card} />
    </span>
  );
  return (
    <>
      <ViewHeader
        title={card.title}
        sub={meta}
        actions={(
          <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={actions.back}>
            <i className="codicon codicon-arrow-left" aria-hidden="true" /> {t("today.back")}
          </button>
        )}
      />
      <ViewBody className="today today-detail">
        {p.notice && <p className={`hint${p.notice.error ? " err" : ""}`} role={p.notice.error ? "alert" : "status"}>{p.notice.text}</p>}
        {card.summary.length > 0 && (
          <DetailSection title={t("today.summary")}>
            {card.summary.map((l, i) => <p key={i} className="today-summary">{l.text}</p>)}
          </DetailSection>
        )}
        {!!card.rankWhy?.length && isOpenCard(card) && (
          <DetailSection title={t("today.whyHere")}>
            <ul className="today-why-list">{card.rankWhy.map((w, i) => <li key={i} className="t3-chip t3-chip--plain">{w}</li>)}</ul>
          </DetailSection>
        )}
        {task && task.steps.length > 0 && (
          <DetailSection title={t("today.steps")}>
            <ol className="today-steps">
              {task.steps.map((s) => (
                <li key={s.id} data-done={s.done ? "" : undefined}>
                  <i className={`codicon ${s.done ? "codicon-pass-filled" : "codicon-circle-large-outline"} t3-faint`} aria-hidden="true" />
                  <span className="today-step-text">{s.text}</span>
                  <StepLink step={s} known={p.known} actions={actions} />
                </li>
              ))}
            </ol>
          </DetailSection>
        )}
        <DetailSection title={t("today.timeline")}>
          {card.timeline.length ? (
            <table className="t3-table today-timeline">
              <tbody>
                {card.timeline.map((l) => (
                  <tr key={l.signalId}>
                    <td className="today-tl-src">{sourceName(t, l.source)}</td>
                    <td className="today-tl-who t3-muted">{l.author ?? ""}</td>
                    <td className="n"><time dateTime={l.time} title={formatDateTime(l.time, lang)}>{shortWhen(l.time, lang, p.today)}</time></td>
                    <td className="today-tl-text">{l.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="t3-muted">{t("today.noTimeline")}</p>}
        </DetailSection>
        {card.resources.length > 0 && (
          <DetailSection title={t("today.resources")}>
            <ul className="today-resources">
              {card.resources.map((r, i) => (
                /^https:\/\//i.test(r.link)
                  ? <li key={i}><a href={r.link} target="_blank" rel="noopener noreferrer">{r.label}</a> <span className="t3-data t3-faint">{linkHost(r.link)}</span></li>
                  : <li key={i}><span>{r.label}</span> <span className="t3-data t3-faint">{r.link}</span></li>
              ))}
            </ul>
          </DetailSection>
        )}
        {task && p.helpers?.(task)}
        {guess && <p className="t3-muted today-sorted">{t("today.sortedBy", { by: t(BY_KEY[guess.by] ?? "today.byRule"), reason: guess.reason })}</p>}
        <p className="t3-faint today-data-note">{t("today.sourceData")}</p>
        <div className="today-detail-actions">
          {task && canDo(task, "dismiss") && (
            <button type="button" className="t3-btn t3-btn--sm" disabled={busy} aria-expanded={dismissing} title={t("today.dismissTitle")} onClick={() => setDismissing((d) => !d)}>{t("today.dismiss")}</button>
          )}
          {task && canDo(task, "accept") && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} title={t("today.acceptTitle")} onClick={() => actions.act(task, "accept")}>{t("today.accept")}</button>}
          {task && canDo(task, "done") && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => actions.act(task, "done")}>{t("today.done")}</button>}
          {task && canDo(task, "reopen") && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => actions.act(task, "reopen")}>{t("today.reopen")}</button>}
          {!task && <button type="button" className="t3-btn t3-btn--sm" disabled={busy} onClick={() => actions.read(card, isOpenCard(card))}>{t(isOpenCard(card) ? "today.markRead" : "today.markUnread")}</button>}
          {task && canStart(task) && (
            <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={busy} title={t("today.startTitle")} onClick={() => actions.start(task)}>
              <i className="codicon codicon-play" aria-hidden="true" /> {t("today.start")}
            </button>
          )}
        </div>
        {task && dismissing && <DismissReasons busy={busy} onPick={(r) => { setDismissing(false); actions.act(task, "dismiss", r); }} onCancel={() => setDismissing(false)} />}
      </ViewBody>
    </>
  );
}

/** Replaces one card in the list (after a state change), keeping the Core's order. */
const replaceCard = (list: AssistantCard[], next: AssistantCard) => list.map((c) => (c.id === next.id ? next : c));

export function TodayView() {
  const t = useT();
  const lang = useLang();
  const app = useAppState();
  const core = useCore();
  const projectId = app.projectId || undefined;
  // Parts switched off (FT08). While the switches load, every part shows as before.
  const features = useFeatures().rows;
  // Off in this project's file (FT11): the Core refuses the same calls.
  const offInFile = useProjectOff(projectId);
  const offHere = (id: FeatureId) => offInProject(id, offInFile);
  const projectOff = offHere("assistant");
  const partOn = (id: FeatureId) => features?.find((r) => r.id === id)?.on !== false && !offHere(id);
  const PARTS = ["brief", "calendar", "quickAdd", "updates", "team", "week"] as const;
  const offParts = new Set<TodayPart>(PARTS.filter((x) => !partOn(`assistant.${x}`)));
  const offPartsHere = new Set<TodayPart>(PARTS.filter((x) => offHere(`assistant.${x}`)));
  const cards = useCoreData("assistant.cards", projectId && !projectOff ? { projectId, closed: true } : undefined);
  const skills = useCoreData("skills.list", projectId ? { projectId } : undefined);
  const recipes = useCoreData("recipe.list", projectId ? { projectId } : undefined);
  const checks = useCoreData("checks.get", projectId ? { projectId } : undefined);
  const [tab, setTab] = useState<TodayTab>("tasks");
  // A zone the zone map asked for before Today opened (kept for the first project reset below).
  const [asked] = useState(() => takeTodayZone());
  const [zone, setZone] = useState<ZoneFilter>(asked ?? ALL_ZONES);
  const firstReset = useRef(true);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string>();
  const detail = useCoreData("assistant.card", selectedId ? { id: selectedId } : undefined);
  const calendar = useCoreData("assistant.calendar", projectId && partOn("assistant.calendar") ? { projectId } : undefined);
  const people = useCoreData("assistant.people", projectId && !projectOff ? { projectId } : undefined);
  const briefData = useCoreData("assistant.brief.get", {});
  const digest = useCoreData("assistant.digest", projectId && partOn("assistant.brief") ? { projectId } : undefined);
  const [busy, setBusy] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  // Another project: its own cards, filters and detail.
  useEffect(() => {
    setZone(firstReset.current && asked ? asked : ALL_ZONES);
    firstReset.current = false;
    setHidden(new Set());
    setSelectedId(undefined);
    setNotice(undefined);
  }, [projectId]);

  // The Inbox asks for a card. This effect stays below the project reset: the Inbox may switch
  // the project in the same step, and the reset must not close the card again.
  const [askedCard, setAskedCard] = useState(() => takeTodayCard());
  useEffect(() => onTodayCard(setAskedCard), []);
  useEffect(() => {
    if (!askedCard) return;
    setTab("tasks");
    setSelectedId(askedCard);
    setNotice(undefined);
    setAskedCard(undefined);
  }, [askedCard, projectId]);

  // The zone map (Models → Zones) asks for a zone: show it on the Tasks tab.
  useEffect(() => onTodayZone((z) => { setZone(z); setTab("tasks"); setSelectedId(undefined); }), []);

  // Live: the Core says which cards changed (ids only); read them again. After a reconnect the
  // push starts again only once assistant.cards is called on the new socket.
  const refreshCards = cards.refresh;
  const refreshDetail = detail.refresh;
  const refreshCalendar = calendar.refresh;
  useEffect(() => core.onAssistant((c) => {
    if (c.projectId !== (projectId ?? null)) return;
    void refreshCards();
    void refreshCalendar();
    if (selectedId && c.cardIds.includes(selectedId)) void refreshDetail();
  }), [core, projectId, selectedId, refreshCards, refreshDetail, refreshCalendar]);
  useEffect(() => core.onState((s) => { if (s === "open") void refreshCards(); }), [core, refreshCards]);

  const list = cards.data?.cards ?? [];
  const known: KnownIds | undefined = (skills.data || skills.error) && (recipes.data || recipes.error) && (checks.data || checks.error)
    ? { skills: skills.data ?? [], recipes: recipes.data ?? [], checks: checks.data?.checks ?? [] }
    : undefined;
  const byId = useMemo(() => zoneIndex(cards.data?.zones, list), [cards.data?.zones, list]);

  const setCards = cards.set;
  const put = useCallback((next: AssistantCard) => setCards((prev) => ({ ...(prev ?? { unsorted: 0 }), cards: replaceCard(prev?.cards ?? [], next) })), [setCards]);
  const run = async (card: AssistantCard, fn: () => Promise<AssistantCard>) => {
    setBusy(card.id);
    setNotice(undefined);
    try {
      put(await fn());
      if (selectedId === card.id) void refreshDetail();
    } catch (e) {
      setNotice({ text: t("today.actionFailed", { error: e instanceof Error ? e.message : String(e) }), error: true });
    } finally {
      setBusy(undefined);
    }
  };

  const actions: TodayActions = {
    open: (c) => { setSelectedId(c.id); setNotice(undefined); },
    back: () => setSelectedId(undefined),
    act: (c: AssistantTaskCard, action: AssistantCardAction, reason?: AssistantDismissReason) =>
      void run(c, () => core.call("assistant.setState", { id: c.id, action, ...(reason ? { reason } : {}) })),
    read: (c, read) => void run(c, () => core.call("assistant.setState", { id: c.id, read })),
    snooze: (c, preset) => void run(c, () => core.call("assistant.snooze", preset ? { id: c.id, preset } : { id: c.id, until: null })),
    assign: (c, name, followUp) => void run(c, async () => {
      const next = await core.call("assistant.assign", { id: c.id, name, ...(followUp ? { followUp } : {}) });
      void people.refresh();
      return next;
    }),
    people: people.data ?? [],
    start: (c) => {
      setBusy(c.id);
      setNotice(undefined);
      void startTask({
        client: core, card: c, known, t, open: app.openTaskDraft,
        when: (iso) => formatDateTime(iso, lang),
        sourceName: (s) => sourceName(t, s),
        ...(c.zone ? { zoneName: zonePath(byId, c.zone.value) } : {}),
      }).then((r) => {
        if (r.card) put(r.card);
        if (r.error) setNotice({ text: t("today.startFailed", { error: r.error }), error: true });
      }).finally(() => setBusy(undefined));
    },
    check: () => {
      if (!projectId) return;
      setChecking(true);
      setNotice(undefined);
      core.call("assistant.scan", { projectId }).then(
        (r) => {
          setNotice({ text: r.cards ? t("today.checkedSome", { count: r.cards }) : t("today.checkedNone") });
          void refreshCards();
        },
        (e: unknown) => setNotice({ text: t("today.checkFailed", { error: e instanceof Error ? e.message : String(e) }), error: true }),
      ).finally(() => setChecking(false));
    },
    openSkills: () => app.setView("skills"),
    openChecks: () => app.openProjectDialog({ mode: "edit" }),
  };

  const fresh = selectedId ? list.find((c) => c.id === selectedId) ?? detail.data?.card : undefined;
  const selected = fresh ? { card: fresh, signals: detail.data?.signals ?? [] } : undefined;

  return (
    <TodayPage
      hasProject={!!projectId} cards={list} {...(cards.data?.zones ? { zones: cards.data.zones } : {})} loaded={!cards.loading} {...(cards.error ? { error: cards.error } : {})}
      tab={tab} onTab={(x) => { setTab(x); setSelectedId(undefined); }}
      zone={zone} onZone={(z) => { setZone(z); setSelectedId(undefined); }}
      hidden={hidden} onToggle={(g) => setHidden((h) => { const n = new Set(h); if (!n.delete(g)) n.add(g); return n; })}
      today={localDate(new Date())}
      {...(selected ? { selected } : {})} {...(known ? { known } : {})} {...(busy ? { busy } : {})}
      checking={checking} {...(notice ? { notice } : {})}
      actions={actions}
      off={offParts} offHere={offPartsHere} projectOff={projectOff}
      {...(calendar.data ? { calendar: calendar.data } : {})}
      {...(briefData.data ? { brief: briefData.data.brief } : {})}
      {...(digest.data ? { digest: digest.data } : {})}
      onAdd={async (text, source) => {
        if (!projectId) return;
        const r = await core.call("assistant.add", { projectId, text, source });
        setNotice({ text: r.cardIds.length ? t("today.added") : t("today.addedNothing") });
        void refreshCards();
      }}
      onPreview={(text) => (projectId ? core.call("assistant.assignPreview", { projectId, text, lang }) : Promise.resolve(null))}
      onAssign={async (text) => {
        if (!projectId) return;
        const c = await core.call("assistant.assignCreate", { projectId, text });
        setNotice({ text: t("asstTeam.assigned", { name: c.kind === "task" ? c.assignee?.name ?? "" : "" }) });
        void refreshCards();
        void people.refresh();
      }}
      helpers={(c) => (partOn("assistant.helpers") ? <TaskHelpers key={c.id} cardId={c.id} onChanged={() => { void refreshDetail(); void refreshCards(); }} /> : <PartOff name="features.helpers" {...(offHere("assistant.helpers") ? { here: true } : {})} />)}
      {...(projectId && !projectOff ? { team: <TodayTeamWeek projectId={projectId} teamOn={partOn("assistant.team")} weekOn={partOn("assistant.week")} {...(zone !== ALL_ZONES && zone !== UNSORTED ? { zone } : {})} onOpen={(id) => { setSelectedId(id); setNotice(undefined); }} /> } : {})}
      onTranscript={async (file) => {
        if (!projectId) return;
        const r = await core.call("assistant.transcript", { projectId, name: file.name, data: toBase64(await file.arrayBuffer()), modified: new Date(file.lastModified).toISOString() });
        setNotice({ text: `${t("today.transcriptRead", { lines: r.utterances, signals: r.signals })} ${r.meeting ? t("today.transcriptMeeting", { name: r.meeting }) : t("today.transcriptNoMeeting")}` });
        void refreshCards();
      }}
      onImport={async (name, text) => {
        if (!projectId) return;
        const r = await core.call("assistant.import", { projectId, source: "whatsapp-shared", name, text });
        setNotice({ text: t("today.imported", { kept: r.kept, messages: r.messages, signals: r.signals }) });
        void refreshCards();
      }}
    />
  );
}
