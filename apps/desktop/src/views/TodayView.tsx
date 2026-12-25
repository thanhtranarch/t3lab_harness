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
import type { AssistantAddSource, AssistantAssignPreview, AssistantBrief, AssistantCalendarDay, AssistantDigestRow, AssistantCard, AssistantCardAction, AssistantDismissReason, AssistantSignal, AssistantTaskCard, AssistantZone } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { useCoreData } from "../core/coreData";
import { useFeatures } from "../core/features";
import { useProjectOff } from "../core/projectDefaults";
import {
  ALL_ZONES, disciplineCode, disciplineGroups, filterCards, groupByZone, isOpenCard, isTask, localDate, moveChanges, moveTarget, NO_DISCIPLINE, resetChanges, tabCounts, TODAY_TABS, UNSORTED, zoneIndex, zonePath, zoneRows,
  type OrderChange, type TodayTab, type ZoneFilter,
  groupByDue, groupByProject, matchesQuery, matchesQuick, myNames, NO_TASK_VIEW, QUICK_FILTERS, type QuickFilter, type TaskView,
} from "../core/today";
import { startTask, type KnownIds } from "../core/todayStart";
import { focusTodayAdd, onTodayCard, onTodayZone, takeTodayCard, takeTodayZone } from "../core/todayFocus";
import { useCore } from "../core/useCore";
import { formatDateTime, useLang, useT, type MessageKey } from "../i18n";
import { Segmented } from "./Segmented";
import { CardDetail } from "./CardDetail";
import { sourceFamilyName, sourceName, TaskCard, type TaskCardActions } from "./TaskCard";
import { BriefLine, CalendarStrip, PartOff, PartsOff, QuickAdd } from "./TodayBasics";
import { toBase64 } from "../core/composer";
import { TodayTeamWeek } from "./TodayTeam";
import { TodayAsk } from "./TodayAsk";
import { TaskHelpers } from "./TaskHelpers";
import { T3Icon } from "./T3Icon";
import { ViewBody, ViewEmpty, ViewHeader, ViewShell, ViewTabs } from "./ViewShell";

const TAB_KEY: Record<TodayTab, MessageKey> = { tasks: "today.tabTasks", updates: "today.tabUpdates", closed: "today.tabClosed" };
const EMPTY_KEY: Record<TodayTab, MessageKey> = { tasks: "today.emptyTasks", updates: "today.emptyUpdates", closed: "today.emptyClosed" };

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
  /** Drop the manual order of a group (TK13). */
  resetOrder?(cards: readonly AssistantCard[]): void;
  /** Edit the title, the due date or a step's tick (TK12). */
  edit?(card: AssistantTaskCard, change: { title?: string; due?: string | null; step?: { id: string; done: boolean } }): void;
  /** The person's own line on the timeline (TK14). */
  note?(card: AssistantTaskCard, text: string): void;
  /** Set the zone or discipline (TK13). Resolves with words the Core offers to learn. */
  correct?(card: AssistantCard, change: { zoneId?: string | null; discipline?: string | null; alias?: string }): Promise<string | undefined>;
}

/** The parts of Today's page with a switch of their own (FT08). The helpers of a card come as an element. */
export type TodayPart = "brief" | "calendar" | "quickAdd" | "updates" | "team" | "week";
const PART_NAME: Record<TodayPart, MessageKey> = { updates: "features.updates", brief: "features.brief", quickAdd: "features.quickAdd", calendar: "features.calendar", team: "features.team", week: "features.week" };
const PART_ORDER = Object.keys(PART_NAME) as TodayPart[];

const QUICK_KEY: Record<QuickFilter, MessageKey> = { mine: "today.fMine", overdue: "today.fOverdue", week: "today.fWeek", waiting: "today.fWaiting", unassigned: "today.fUnassigned" };

/** The first-run guide's steps (TK20), one button each. */
export type GuideStep = "zones" | "microsoft" | "lists" | "add";
const GUIDE_KEY: Record<GuideStep, [MessageKey, MessageKey]> = {
  zones: ["today.guideZones", "zones.propose"],
  microsoft: ["today.guideMicrosoft", "today.guideConnect"],
  lists: ["today.guideLists", "today.guidePick"],
  add: ["today.guideAdd", "today.add"],
};

function Guide({ steps, onStep }: { steps: readonly GuideStep[]; onStep: (s: GuideStep) => void }) {
  const t = useT();
  return (
    <section className="today-guide" aria-label={t("today.guide")}>
      <h2 className="t3-label today-sect-head">{t("today.guide")}</h2>
      <ol className="today-steps">
        {steps.map((s) => (
          <li key={s} data-step={s}>
            <span className="today-step-text">{t(GUIDE_KEY[s][0])}</span>
            <button type="button" className="t3-btn t3-btn--sm" onClick={() => onStep(s)}>{t(GUIDE_KEY[s][1])}</button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** "Also resolve the issue" (TK16), remembered per project on this PC. */
const RESOLVE_KEY = "t3lab.today.resolveIssue.";
function readResolve(projectId: string | null): boolean {
  try { return localStorage.getItem(RESOLVE_KEY + projectId) === "1"; } catch { return false; }
}
function writeResolve(projectId: string | null, on: boolean): void {
  try { localStorage.setItem(RESOLVE_KEY + projectId, on ? "1" : "0"); } catch { /* no storage: the choice lasts while Today is open */ }
}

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
  /** The project's disciplines, to choose from in a card (TK13). */
  disciplines?: readonly string[];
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
  /** After Make issue or Make task in a card's detail (BA48): read the card and the list again. */
  onCardChanged?: () => void;
  /** The ask box (BA47), above the cards. */
  ask?: ReactNode;
  /** The team view and the week (BA37, BA41), under the tasks. */
  team?: ReactNode;
  /** Context, who to ask and specs of a task (BA39, BA42, BA43), in its detail. */
  helpers?: (card: AssistantTaskCard) => ReactNode;
  /** Search, quick filters and grouping (TK19); the bar shows when `onTaskView` is given. */
  taskView?: TaskView;
  onTaskView?: (view: TaskView) => void;
  /** This user's names, for "Mine". */
  me?: readonly string[];
  /** Every project's open tasks (TK18): the project names. Undefined: the current project's cards. */
  all?: ReadonlyMap<string, string>;
  /** The "All projects" button. */
  onAll?: () => void;
  /** The first-run steps still to do (TK20). */
  guide?: readonly GuideStep[];
  onGuide?: (step: GuideStep) => void;
  /** The lead line naming the sources that are on (TK20). */
  lead?: string;
  /** "Also resolve the issue" for the card on screen (TK16). */
  resolveIssue?: boolean;
  onResolveIssue?: (on: boolean) => void;
}

/** The whole view from props (the tests render it without a Core). */
export function TodayPage(p: TodayPageProps) {
  const t = useT();
  const byId = useMemo(() => zoneIndex(p.zones, p.cards), [p.zones, p.cards]);
  const counts = tabCounts(p.cards);
  const off = p.off ?? new Set<TodayPart>();
  const offHere = PART_ORDER.filter((x) => off.has(x) && p.offHere?.has(x));
  const offInSettings = PART_ORDER.filter((x) => off.has(x) && !p.offHere?.has(x));
  const tab = p.all ? "tasks" : p.tab === "updates" && off.has("updates") ? "tasks" : p.tab;
  const view = p.taskView ?? NO_TASK_VIEW;
  const quick = tab === "tasks" ? view.quick : undefined;
  const byDue = !p.all && tab === "tasks" && view.by === "due";
  const found = (c: AssistantCard) => matchesQuery(c, view.query) && (!quick || matchesQuick(c, quick, p.today, p.me));
  const tabs = TODAY_TABS.filter((x) => x !== "updates" || !off.has("updates"));
  const ofTab = filterCards(p.cards, { tab, zone: ALL_ZONES, hidden: new Set() }, byId);
  const shown = filterCards(p.cards, p.all ? { tab, zone: ALL_ZONES, hidden: new Set() } : { tab, zone: p.zone, hidden: p.hidden }, byId).filter(found);
  const groups = p.all ? groupByProject(shown, p.all, t("today.noProjectGroup"))
    : byDue ? groupByDue(shown, p.today, { overdue: t("today.fOverdue"), today: t("today.calToday"), week: t("today.fWeek"), later: t("today.later"), none: t("today.noDate") })
    : groupByZone(shown, byId, t("today.unsorted"));
  // Moving a card only makes sense in the Core's whole order, not in a filtered or regrouped list (or across projects).
  const plainOrder = !p.all && !byDue && !view.query.trim() && !quick;
  // The updates on screen (after the zone and discipline filters) that "Mark all read" marks.
  const unread = shown.filter((c) => !isTask(c) && !c.read);
  // Move up and down (TK13): among the open tasks on screen, in any tab the detail was opened from.
  const openTasks = plainOrder ? filterCards(p.cards, { tab: "tasks", zone: p.zone, hidden: p.hidden }, byId) : [];
  const movesOf = (id: string) => ({ up: !!moveTarget(openTasks, id, -1), down: !!moveTarget(openTasks, id, 1) });
  const side = <TodaySide zones={byId} cards={ofTab} zone={p.zone} onZone={p.onZone} hidden={p.hidden} onToggle={p.onToggle} />;
  const lead = p.all ? t("today.leadAll") : p.lead ?? t("today.lead");
  const inProject = p.hasProject && !p.all;
  // Across projects: no reorder, assign or start here; Start opens the card, which switches the project.
  const { pin: _pin, move: _move, assign: _assign, ...anyProject } = p.actions;
  const cardActions: TaskCardActions = p.all ? { ...anyProject, start: p.actions.open } : p.actions;
  if (p.projectOff && !p.all)
    return (
      <ViewShell view="today" label={t("today.title")} className="today-view">
        <ViewHeader title={t("today.title")} lead={t("today.lead")} />
        <ViewBody className="today">
          <ViewEmpty><T3Icon name="routines" /><p>{t("today.offHere")}</p><p className="t3-muted hint">{t("today.offHereHint", { item: t("projectFile.menuItem") })}</p></ViewEmpty>
        </ViewBody>
      </ViewShell>
    );
  return (
    <ViewShell view="today" label={t("today.title")} className="today-view" {...(p.all ? {} : { sideLabel: t("today.sideLabel"), side })}>
      {p.selected ? (
        <CardDetail key={p.selected.card.id} {...p} card={p.selected.card} byId={byId} moves={movesOf(p.selected.card.id)} />
      ) : (
        <>
          <ViewHeader
            title={t("today.title")}
            lead={lead}
            actions={p.hasProject && (
              <>
                {p.onAll && <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-pressed={!!p.all} onClick={p.onAll}>{t("today.allProjects")}</button>}
                {tab === "updates" && unread.length > 0 && (
                  <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!p.busy} onClick={() => unread.forEach((c) => p.actions.read(c, true))}>
                    <i className="codicon codicon-check-all" aria-hidden="true" /> {t("today.markAllRead")}
                  </button>
                )}
                {!p.all && (
                  <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.checking} onClick={p.actions.check}>
                    <i className="codicon codicon-refresh" aria-hidden="true" /> {t(p.checking ? "today.checking" : "today.checkNow")}
                  </button>
                )}
              </>
            )}
          />
          {!p.all && <ViewTabs>
            <Segmented label={t("today.tabsLabel")}>
              {tabs.map((x) => (
                <button key={x} type="button" aria-pressed={tab === x} onClick={() => p.onTab(x)}>
                  {t(TAB_KEY[x])} <span className="t3-data today-tab-count">{counts[x]}</span>
                </button>
              ))}
            </Segmented>
          </ViewTabs>}
          <ViewBody className="today">
            {p.notice && <p className={`hint${p.notice.error ? " err" : ""}`} role={p.notice.error ? "alert" : "status"}>{p.notice.text}</p>}
            {inProject && tab === "tasks" && <PartsOff names={offInSettings.map((x) => PART_NAME[x])} />}
            {inProject && tab === "tasks" && <PartsOff here names={offHere.map((x) => PART_NAME[x])} />}
            {inProject && tab === "tasks" && !off.has("brief") && (p.brief && <BriefLine brief={p.brief} {...(p.digest ? { digest: p.digest } : {})} />)}
            {inProject && tab === "tasks" && p.ask}
            {inProject && tab === "tasks" && !off.has("quickAdd") && ( p.onAdd && <QuickAdd onAdd={p.onAdd} {...(p.onImport ? { onImport: p.onImport } : {})} {...(p.onTranscript ? { onTranscript: p.onTranscript } : {})} {...(p.onPreview && p.onAssign ? { onPreview: p.onPreview, onAssign: p.onAssign } : {})} />)}
            {inProject && tab === "tasks" && !off.has("calendar") && ( p.calendar && <CalendarStrip days={p.calendar} cards={p.cards} today={p.today} onOpen={p.actions.open} />)}
            {inProject && tab === "tasks" && p.team}
            {p.error && <p className="hint err" role="alert">{t("today.loadError", { error: p.error })}</p>}
            {inProject && tab === "tasks" && p.guide && p.guide.length > 0 && p.onGuide && <Guide steps={p.guide} onStep={p.onGuide} />}
            {(p.hasProject || p.all) && p.onTaskView && (
              <div className="today-filters">
                <input type="search" className="t3-input" value={view.query} placeholder={t("today.search")} aria-label={t("today.search")} onChange={(e) => p.onTaskView!({ ...view, query: e.target.value })} />
                {tab === "tasks" && (
                  <Segmented label={t("today.filters")}>
                    {QUICK_FILTERS.map((f) => (
                      <button key={f} type="button" aria-pressed={view.quick === f} onClick={() => p.onTaskView!({ query: view.query, by: view.by, ...(view.quick === f ? {} : { quick: f }) })}>{t(QUICK_KEY[f])}</button>
                    ))}
                  </Segmented>
                )}
                {tab === "tasks" && !p.all && (
                  <select className="t3-select" aria-label={t("today.groupBy")} value={view.by} onChange={(e) => p.onTaskView!({ ...view, by: e.target.value as TaskView["by"] })}>
                    <option value="zone">{t("today.zone")}</option>
                    <option value="due">{t("today.dueLabel")}</option>
                  </select>
                )}
              </div>
            )}
            {!p.hasProject && !p.all ? (
              <ViewEmpty><T3Icon name="project" /><p>{t("today.noProject")}</p></ViewEmpty>
            ) : !p.loaded && !p.cards.length ? (
              <p className="t3-muted hint">{t("common.loading")}</p>
            ) : groups.length === 0 ? (
              <ViewEmpty><T3Icon name="routines" /><p>{t(view.query.trim() || quick ? "today.noMatch" : EMPTY_KEY[tab])}</p></ViewEmpty>
            ) : (
              groups.map((g) => (
                <section key={g.key} className="today-group" aria-label={g.label}>
                  <h2 className="today-group-head">
                    <span className="t3-label">{g.label}</span>
                    <span className="today-group-rule" aria-hidden="true" />
                    <span className="t3-data t3-faint" title={t("today.groupCount", { count: g.cards.length })}>{g.cards.length}</span>
                    {tab === "tasks" && plainOrder && p.actions.resetOrder && g.cards.some((c) => c.manualOrder !== undefined) && (
                      <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!p.busy} onClick={() => p.actions.resetOrder!(g.cards)}>{t("today.resetOrder")}</button>
                    )}
                  </h2>
                  <ul className="today-cards">
                    {g.cards.map((c) => (
                      <li key={c.id}><TaskCard card={c} today={p.today} busy={p.busy === c.id} {...(tab === "tasks" ? { moves: movesOf(c.id) } : {})} actions={cardActions} /></li>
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
  // Today with no project, or "All projects" (TK18): every project's open tasks.
  const [allChosen, setAll] = useState(false);
  const all = !projectId || allChosen;
  const partOn = (id: FeatureId) => features?.find((r) => r.id === id)?.on !== false && !offHere(id);
  const PARTS = ["brief", "calendar", "quickAdd", "updates", "team", "week"] as const;
  const offParts = new Set<TodayPart>(PARTS.filter((x) => !partOn(`assistant.${x}`)));
  const offPartsHere = new Set<TodayPart>(PARTS.filter((x) => offHere(`assistant.${x}`)));
  const cards = useCoreData("assistant.cards", all ? { projectId: null } : projectOff ? undefined : { projectId: projectId!, closed: true });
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
  const [taskView, setTaskView] = useState<TaskView>(NO_TASK_VIEW);
  const [resolveChoice, setResolveChoice] = useState<Record<string, boolean>>({});
  const resolves = (id: string | null) => !!id && (resolveChoice[id] ?? readResolve(id));
  // Who "Mine" is: asked only while a filter needs it.
  const team = useCoreData("team.get", taskView.quick === "mine" || taskView.quick === "waiting" ? {} : undefined);
  // The sources the lead and the first-run guide name (TK20).
  const forProject = projectId && !all && !projectOff ? { projectId } : undefined;
  const outlook = useCoreData("assistant.outlook.get", forProject);
  const taskSources = useCoreData("assistant.taskSources.get", forProject);

  // Another project: its own cards, filters and detail.
  useEffect(() => {
    setZone(firstReset.current && asked ? asked : ALL_ZONES);
    firstReset.current = false;
    setHidden(new Set());
    setSelectedId(undefined);
    setNotice(undefined);
    setAll(false);
    setTaskView(NO_TASK_VIEW);
  }, [projectId]);

  // The Inbox asks for a card. This effect stays below the project reset: the Inbox may switch
  // the project in the same step, and the reset must not close the card again.
  const [askedCard, setAskedCard] = useState(() => takeTodayCard());
  useEffect(() => onTodayCard(setAskedCard), []);
  useEffect(() => {
    if (!askedCard) return;
    setTab("tasks");
    setAll(false);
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
    if (!all && c.projectId !== projectId) return;
    void refreshCards();
    void refreshCalendar();
    if (selectedId && c.cardIds.includes(selectedId)) void refreshDetail();
  }), [core, projectId, all, selectedId, refreshCards, refreshDetail, refreshCalendar]);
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

  const zonesBlock = useCoreData("assistant.zones.get", projectId && !projectOff && selectedId ? { projectId } : undefined);
  // Several assistant.order calls for one click: then read the cards again, in the Core's new order.
  const order = (changes: OrderChange[]) => {
    if (!changes.length) return;
    setBusy(changes[0]!.id);
    setNotice(undefined);
    void (async () => {
      try {
        for (const c of changes) await core.call("assistant.order", c);
      } catch (e) {
        setNotice({ text: t("today.actionFailed", { error: e instanceof Error ? e.message : String(e) }), error: true });
      } finally {
        await refreshCards();
        if (selectedId) void refreshDetail();
        setBusy(undefined);
      }
    })();
  };

  const actions: TodayActions = {
    pin: (c, pinned) => order([{ id: c.id, pinned }]),
    move: (c, dir) => {
      const open = list.filter((x) => isTask(x) && isOpenCard(x));
      order(moveChanges(open, filterCards(open, { tab: "tasks", zone, hidden }, byId), c.id, dir));
    },
    resetOrder: (cards) => order(resetChanges(cards)),
    edit: (c, change) => void run(c, () => core.call("assistant.edit", { id: c.id, ...change })),
    note: (c, text) => void run(c, () => core.call("assistant.note", { id: c.id, text })),
    correct: async (c, change) => {
      let suggestion: string | undefined;
      await run(c, async () => {
        const r = await core.call("assistant.correct", { id: c.id, ...change });
        suggestion = r.suggestion;
        if (r.resorted) void refreshCards();
        return r.card;
      });
      return suggestion;
    },
    open: (c) => {
      // From "All projects" the card's project becomes the current one; the effect above opens the card after the switch.
      if (all && c.projectId) {
        setAll(false);
        if (c.projectId !== projectId) { app.setProjectId(c.projectId); setAskedCard(c.id); return; }
      }
      setSelectedId(c.id);
      setNotice(undefined);
    },
    back: () => setSelectedId(undefined),
    act: (c: AssistantTaskCard, action: AssistantCardAction, reason?: AssistantDismissReason) =>
      void run(c, async () => {
        const resolve = action === "done" && !!c.links?.issueId && resolves(c.projectId);
        const next = await core.call("assistant.setState", { id: c.id, action, ...(reason ? { reason } : {}), ...(resolve ? { resolveIssue: true } : {}) });
        if (resolve) setNotice({ text: t("today.issueResolved") });
        // Across projects only open tasks are listed: a closed one leaves.
        if (all) void refreshCards();
        return next;
      }),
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

  // The sources that are really on for this project (TK20), by family.
  const microsoftOn = !!outlook.data?.signedIn && outlook.data.settings.enabled;
  const ms = microsoftOn ? outlook.data!.settings : undefined;
  const connected = [
    ms && (ms.folders.length > 0 || ms.calendar) ? "outlook" : "",
    ms?.channels?.length || ms?.chats?.length ? "teams" : "",
    ms?.taskLists?.length ? "planner" : "",
    taskSources.data?.mcp.some((m) => m.on) ? "mcp" : "",
    taskSources.data?.acc.length ? "acc" : "",
    taskSources.data?.register ? "excel" : "",
  ].filter((f) => f && partOn(`assistant.source.${f}` as FeatureId));
  const builtIn = [app.project?.rootFolder ? "folder" : "", "issue", "check"].filter((f) => f && partOn(`assistant.source.${f}` as FeatureId));
  const names = [...builtIn, ...connected].map((f) => sourceFamilyName(t, f));
  // A refused read (its source is switched off) still lets the lead name the sources that are on.
  const sourcesKnown = !!(outlook.data || outlook.error) && !!(taskSources.data || taskSources.error);
  const noZones = !!cards.data && !cards.data.zones?.length;
  const guide: GuideStep[] = !forProject || !cards.data || !(noZones || (sourcesKnown && !connected.length)) ? [] : [
    ...(noZones ? ["zones" as const] : []),
    ...(outlook.data && !outlook.data.signedIn && (partOn("assistant.source.outlook") || partOn("assistant.source.planner")) ? ["microsoft" as const] : []),
    ...(outlook.data && !outlook.data.settings.taskLists?.length && partOn("assistant.source.planner") ? ["lists" as const] : []),
    ...(!list.some(isTask) && partOn("assistant.quickAdd") ? ["add" as const] : []),
  ];
  const onGuide = (step: GuideStep) => {
    if (step === "zones") { location.hash = "zones"; app.setView("models"); }
    else if (step === "add") { setTab("tasks"); focusTodayAdd("manual"); document.querySelector<HTMLTextAreaElement>(".today-view .today-add textarea")?.focus(); }
    else { location.hash = "microsoft"; app.setView("connections"); }
  };
  const issueProject = selected && isTask(selected.card) && selected.card.links?.issueId ? selected.card.projectId : null;

  return (
    <TodayPage
      {...(all ? { all: new Map((app.projects ?? []).map((x) => [x.id, x.name])) } : {})}
      {...(projectId ? { onAll: () => { setAll((v) => !v); setSelectedId(undefined); setNotice(undefined); } } : {})}
      taskView={taskView} onTaskView={setTaskView} me={myNames(team.data?.me)}
      guide={guide} onGuide={onGuide}
      {...(sourcesKnown && names.length ? { lead: t("today.leadFrom", { sources: names.join(", ") }) } : {})}
      {...(issueProject ? { resolveIssue: resolves(issueProject), onResolveIssue: (on: boolean) => { writeResolve(issueProject, on); setResolveChoice((v) => ({ ...v, [issueProject]: on })); } } : {})}
      hasProject={!!projectId} cards={list} {...(cards.data?.zones ? { zones: cards.data.zones } : {})} loaded={!cards.loading} {...(cards.error ? { error: cards.error } : {})}
      tab={tab} onTab={(x) => { setTab(x); setSelectedId(undefined); }}
      zone={zone} onZone={(z) => { setZone(z); setSelectedId(undefined); }}
      hidden={hidden} onToggle={(g) => setHidden((h) => { const n = new Set(h); if (!n.delete(g)) n.add(g); return n; })}
      today={localDate(new Date())}
      {...(zonesBlock.data ? { disciplines: zonesBlock.data.zones.disciplines } : {})}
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
      onCardChanged={() => { void refreshDetail(); void refreshCards(); }}
      {...(projectId && !projectOff && partOn("assistant.ask") ? { ask: <TodayAsk key={projectId} projectId={projectId} onOpen={(id) => { setSelectedId(id); setNotice(undefined); }} /> } : {})}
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
