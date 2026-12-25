import { useEffect, useRef, useState, type ReactNode } from "react";
import { ViewActiveContext, useViewActive } from "../core/viewActive";
import { useT } from "../i18n";
import { foldText } from "./ChatHistory";
import { T3Icon } from "./T3Icon";
import { ViewBody, ViewFrame, ViewHeader, ViewMain, ViewTabs, splitLead } from "./ViewShell";

export { splitLead };

/**
 * The title, status and tabs of a section stay at the top while its page scrolls. Their height and
 * the page's own go to the page as --vs-pin-h and --vs-view-h, so a list's detail pane can stay in
 * view just under them.
 */
function PinnedHead({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pin = ref.current;
    const page = pin?.closest<HTMLElement>(".vs-main");
    if (!pin || !page || typeof ResizeObserver === "undefined") return;
    const set = () => {
      page.style.setProperty("--vs-pin-h", `${pin.offsetHeight}px`);
      page.style.setProperty("--vs-view-h", `${page.clientHeight}px`);
    };
    const ro = new ResizeObserver(set);
    ro.observe(pin);
    ro.observe(page);
    set();
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className="vs-pin">{children}</div>;
}

/**
 * An explanation behind an ⓘ button: the page shows its controls, and the text opens on a click
 * (and shows as the button's tooltip when it is plain). Only for how something works. A warning, a
 * state, or what leaves this PC stays in view: as a hint, or with `short`, which keeps the first
 * sentence of `text` in view before the button. A span with the button role, not a <button>: a
 * disabled fieldset would lock the explanation with its controls, and in a label the click must not
 * reach the label's own control.
 */
export function Info({ text: full, more, short }: { text: ReactNode; more?: ReactNode; short?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [first, rest] = short && typeof full === "string" ? splitLead(full) : ["", full];
  const text = rest || more;
  if (!text) return first ? <p className="t3-muted hint">{first}</p> : null;
  return (
    <span
      className="info"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget.querySelector(".info-btn") && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          setOpen((o) => !o);
          return;
        }
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
      }}
    >
      {first && <span className="t3-muted">{first} </span>}
      <span role="button" tabIndex={0} className="info-btn" aria-expanded={open} aria-label={t("nav.about")} title={typeof text === "string" && !open ? text : t("nav.about")} onClick={(e) => { e.preventDefault(); setOpen((o) => !o); }}>
        <i className="codicon codicon-info" aria-hidden="true" />
      </span>
      {open && (
        <span className="info-text t3-muted" role="note" onClick={(e) => { if (!(e.target as Element).closest("a, button")) e.preventDefault(); }}>
          <span>{text}</span>
          {more && text !== more ? <span>{more}</span> : null}
        </span>
      )}
    </span>
  );
}

/** Internal details (paths, protocol names, version notes) behind a toggle. */
export function Details({ summary, children, open }: { summary: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="disclosure" open={open}>
      <summary>{summary}</summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}

/** One tab of a section's page: the page shows one of its parts at a time (DESIGN.md, Tab row). */
export interface SectionTab {
  id: string;
  label: string;
  /** A count beside the label, in mono. */
  count?: number;
  /** Parts inside this tab that a link can ask for: such a link opens this tab, then scrolls to the part. */
  anchors?: string[];
}

/** Where the page is: the open tab (when the section has tabs) and the part a link asked for. */
export interface SectionAt {
  tab?: string;
  anchor?: string;
}

export interface Section {
  id: string;
  /** The short name in the section list. */
  label: string;
  /** The page's heading, when it says more than the short name. */
  title?: string;
  /** Sections that follow each other with the same group sit under one small heading. */
  group?: string;
  /** A short status beside the label, so it is seen without opening the section. */
  meta?: ReactNode;
  /** What the page is for, behind an ⓘ button beside its title. */
  info?: ReactNode;
  status?: "ok" | "warn" | "err" | "run" | "ring";
  /** The names of what the page holds: with these, the section list gets a search box. */
  names?: string[];
  /** The status is the last known one (kept from before): shown at once, dimmed until the Core has answered again. */
  stale?: boolean;
  /** Tabs in the row under the header: related parts on one page, one at a time. A link to a tab's id (or one of its `anchors`) opens that tab. */
  tabs?: SectionTab[];
  /** Not in the list or the search, but a link still opens it (a turned-off function says so). */
  hidden?: boolean;
  /** The section's page; `go` opens another section (a link from inside a section), `at` says which tab is open. */
  render: (go: (id: string) => void, at: SectionAt) => ReactNode;
}

/** The tab that holds a part: the tab with that id, or the one that lists it in `anchors`. */
export function tabOf(tabs: SectionTab[] | undefined, anchor: string | undefined): string | undefined {
  return anchor ? tabs?.find((x) => x.id === anchor || x.anchors?.includes(anchor))?.id : undefined;
}

/**
 * One tab's body. It is mounted when its tab is first opened and then stays (hidden), so coming
 * back keeps its state; while hidden it counts as not on screen (no polling). The element with `id`
 * is always there, so a link to the part finds it.
 */
export function TabPanel({ id, label, on, children }: { id: string; label: string; on: boolean; children: ReactNode }) {
  const active = useViewActive();
  const seen = useRef(on);
  if (on) seen.current = true;
  return (
    <div role="tabpanel" id={id} aria-label={label} hidden={!on}>
      {seen.current && <ViewActiveContext.Provider value={active && on}>{children}</ViewActiveContext.Provider>}
    </div>
  );
}

/** Sections in list order, cut where the group changes. */
export function groupSections<T extends { group?: string }>(sections: T[]): { group: string | undefined; items: T[] }[] {
  const out: { group: string | undefined; items: T[] }[] = [];
  for (const s of sections) {
    const last = out[out.length - 1];
    if (last && last.group === s.group) last.items.push(s);
    else out.push({ group: s.group, items: [s] });
  }
  return out;
}

/**
 * The section list: one 32 px row per section (DESIGN.md `list-item`), the name on the left and
 * its status on the right. With `dots` every row keeps a column for a status dot before the name,
 * so the dots line up and a row that is still loading does not jump; without it a status dot sits
 * with its text. The state is always in words too, never the dot alone.
 */
export function SectionNav({ title, sections, current, onPick, dots }: { title: string; sections: Section[]; current: string; onPick: (id: string) => void; dots?: boolean }) {
  const t = useT();
  const row = (s: Section) => {
    const has = s.meta !== undefined && s.meta !== null;
    return (
      <button key={s.id} type="button" className="item sect-item" aria-current={s.id === current} data-stale={s.stale ? "" : undefined} title={s.stale ? t("nav.lastKnown") : undefined} onClick={() => onPick(s.id)}>
        {dots && <span className={s.status ? `sect-dot t3-status t3-status--${s.status}` : "sect-dot"} aria-hidden="true" />}
        <span className="item-title">{s.label}</span>
        {has && (dots || !s.status ? <span className="sect-meta" title={typeof s.meta === "string" ? s.meta : undefined}>{s.meta}</span> : <span className={`sect-meta t3-status t3-status--${s.status}`}>{s.meta}</span>)}
      </button>
    );
  };
  return (
    <nav className="side-body sect-nav" aria-label={title}>
      {groupSections(sections).map((g, i) =>
        g.group ? (
          <div key={g.group} className="sect-group" role="group" aria-label={g.group}>
            <span className="t3-label sect-group-label" aria-hidden="true">{g.group}</span>
            {g.items.map(row)}
          </div>
        ) : (
          <div key={i} className="sect-group">{g.items.map(row)}</div>
        ),
      )}
    </nav>
  );
}

/** One row of a `SideNav`: a section's short name, with an optional count or state at the right. */
export type SideNavItem = Omit<Section, "render">;

/**
 * The side list of a rail view whose pages are a few fixed sections (Inbox filters, Agents, Improve,
 * Memory): the same head (small label, optional add button) and 32 px rows as the side lists of
 * Knowledge, Scheduled checks and Connections, so every view switches its pages the same way.
 */
export function SideNav({ title, items, current, onPick, action, dots }: { title: string; items: SideNavItem[]; current: string; onPick: (id: string) => void; action?: ReactNode; dots?: boolean }) {
  return (
    <>
      <div className="side-head">
        <span className="t3-label">{title}</span>
        {action}
      </div>
      <SectionNav title={title} sections={items.map((s) => ({ ...s, render: () => null }))} current={current} onPick={onPick} {...(dots ? { dots } : {})} />
    </>
  );
}

const remembered = (key: string) => {
  try {
    return sessionStorage.getItem(`t3.section.${key}`) ?? undefined;
  } catch {
    return undefined;
  }
};
const remember = (key: string, value: string) => {
  try {
    sessionStorage.setItem(`t3.section.${key}`, value);
  } catch {
    // Private mode: the view simply opens on its first section and tab.
  }
};

/** Where an old or inner link points: a section and, inside it, the part to scroll to. */
export interface SectionTarget {
  section: string;
  anchor?: string;
}

/**
 * Resolves a link target. `aliases` maps an old id to a section, or to `section#anchor` when the
 * old id now is a part of a bigger page ("agents" -> "models#agents"). Anything else is taken as it is.
 */
export function resolveSection(target: string, aliases: Record<string, string>): SectionTarget {
  const to = aliases[target] ?? target;
  const [section = to, anchor] = to.split("#");
  return anchor ? { section, anchor } : { section };
}

/** The DOM id of a part of a page that a link can scroll to (prefixed, so it never meets another view's id). */
export const anchorId = (view: string, anchor: string) => `${view}-${anchor}`;

/**
 * The sections a query finds: by their name or title, or by the name of something on their page,
 * shown then in the row. Every word must be in one name; accents do not count.
 */
export function searchSections(sections: Section[], query: string): Section[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return sections;
  const fits = (name: string) => {
    const s = foldText(name);
    return words.every((w) => s.includes(w));
  };
  return sections.flatMap((s) => {
    if (fits(s.label) || (s.title && fits(s.title))) return [s];
    const hit = s.names?.find(fits);
    if (!hit) return [];
    const { status: _status, ...row } = s;
    return [{ ...row, meta: hit }];
  });
}

/**
 * A view with many settings: a section list in the sidebar tile and one section at a time in the
 * main tile (DESIGN.md: sidebar 248 px, main tile, 6 px gaps), instead of one long page. A link
 * can open a section with a hash (`#addins`), and a part of a section with an alias
 * (`agents` -> `models#agents`: the page opens scrolled to that part); the last section is kept for the session.
 */
export function SectionedView({ id, title, sections, aliases = {}, onPick, dots }: { id: string; title: string; sections: Section[]; aliases?: Record<string, string>; onPick?: (id: string) => void; dots?: boolean }) {
  const has = (sid: string) => sections.some((s) => s.id === sid);
  const fromHash = (): SectionTarget | undefined => {
    const hash = location.hash.slice(1);
    if (!hash) return undefined;
    const r = resolveSection(hash, aliases);
    return has(r.section) ? r : undefined;
  };
  const [start] = useState(fromHash);
  const [current, setCurrent] = useState(() => {
    if (start) return start.section;
    const kept = remembered(id);
    const keptSection = kept ? resolveSection(kept, aliases).section : undefined;
    return keptSection && has(keptSection) ? keptSection : sections[0]!.id;
  });
  /** The part to scroll to once its section is on screen. */
  const [anchor, setAnchor] = useState<string | undefined>(start?.anchor);
  const tabsOf = (sid: string) => sections.find((s) => s.id === sid)?.tabs;
  /** The open tab of every section that has tabs: the one a link asked for, else the last one of this session, else the first. */
  const [tabs, setTabs] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const s of sections) {
      if (!s.tabs?.length) continue;
      const kept = remembered(`${id}.${s.id}.tab`);
      out[s.id] = (start?.section === s.id ? tabOf(s.tabs, start.anchor) : undefined) ?? (s.tabs.some((x) => x.id === kept) ? kept! : s.tabs[0]!.id);
    }
    return out;
  });
  const openTab = (sid: string, tab: string) => {
    setTabs((x) => ({ ...x, [sid]: tab }));
    remember(`${id}.${sid}.tab`, tab);
  };
  const pick = (next: string) => {
    const r = resolveSection(next, aliases);
    if (!has(r.section)) return;
    setCurrent(r.section);
    setAnchor(r.anchor);
    const tab = tabOf(tabsOf(r.section), r.anchor);
    if (tab) openTab(r.section, tab);
    onPick?.(r.section);
    remember(id, r.section);
  };
  const section = sections.find((s) => s.id === current) ?? sections[0]!;
  const t = useT();
  const [query, setQuery] = useState("");
  const searchable = sections.some((s) => s.names);
  const found = searchSections(sections.filter((s) => !s.hidden), query);
  // A section stays mounted (hidden) after its first visit, like the views: coming back is instant
  // and keeps its state and scroll. Sections are never mounted before the user opens them.
  const opened = useRef(new Set<string>()).current;
  opened.add(section.id);
  const viewActive = useViewActive();
  // A link to a section (`#addins`) while this view was kept hidden: it opens that section when the
  // view shows. The hash only picks the section; it is dropped so it does not stick to the next visit.
  useEffect(() => {
    if (!viewActive || !location.hash) return;
    const hash = location.hash.slice(1);
    const r = resolveSection(hash, aliases);
    if (has(r.section) && (r.section !== current || r.anchor)) pick(hash);
    history.replaceState(null, "", location.pathname + location.search);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the view shows
  }, [viewActive]);
  // A button inside this view that links to another of its sections (Teams → Desktop remote).
  useEffect(() => {
    if (!viewActive) return;
    const onHash = () => {
      const target = fromHash();
      if (!target) return;
      pick(location.hash.slice(1));
      history.replaceState(null, "", location.pathname + location.search);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  });
  // The part a link asked for scrolls to the top of the page once its section is shown.
  // A link to a tab only opens it: the page stays at its top, under the header and the tab row.
  useEffect(() => {
    if (!anchor || !viewActive || tabsOf(current)?.some((x) => x.id === anchor)) return;
    document.getElementById(anchorId(id, anchor))?.scrollIntoView?.({ block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tabs of a section do not change
  }, [anchor, current, viewActive, id]);
  return (
    <ViewFrame
      view={id}
      label={title}
      side={<>
        <div className="side-head">
          <span className="t3-label">{title}</span>
        </div>
        {searchable && (
          <div className="chat-search sect-search" role="search">
            <T3Icon name="search" className="chat-search-icon" />
            <input type="text" className="t3-input chat-search-input" aria-label={t("settings.search")} placeholder={t("settings.search")} value={query} maxLength={100}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && query.trim() && found[0]) pick(found[0].id);
                else if (e.key === "Escape" && query) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                }
              }} />
          </div>
        )}
        {searchable && found.length === 0 && <p className="t3-muted side-empty" role="status">{t("settings.searchNone")}</p>}
        <SectionNav title={title} sections={found} current={section.id} onPick={pick} {...(dots ? { dots } : {})} />
      </>}
    >
      {sections.filter((s) => opened.has(s.id)).map((s) => (
        <ViewMain key={s.id} label={s.title ?? s.label} className="sect-body" hidden={s.id !== section.id}>
          <ViewActiveContext.Provider value={viewActive && s.id === section.id}>
            <PinnedHead>
            <ViewHeader
              title={s.title ?? s.label}
              info={s.info}
              sub={s.meta !== undefined && s.meta !== null ? (s.status ? <span className={`t3-status t3-status--${s.status}`} data-stale={s.stale ? "" : undefined}>{s.meta}</span> : s.meta) : undefined}
            />
            {s.tabs?.length ? (
              <ViewTabs>
                <div className="t3-tabs" role="tablist" aria-label={s.title ?? s.label}>
                  {s.tabs.map((x) => (
                    <button key={x.id} type="button" role="tab" aria-selected={x.id === tabs[s.id]} aria-controls={anchorId(id, x.id)}
                      onClick={() => {
                        // The part a link asked for no longer applies once the user picks a tab.
                        setAnchor(undefined);
                        openTab(s.id, x.id);
                      }}>
                      {x.label}{x.count !== undefined && <span className="t3-count">{x.count}</span>}
                    </button>
                  ))}
                </div>
              </ViewTabs>
            ) : null}
            </PinnedHead>
            <ViewBody>{s.render(pick, { ...(tabs[s.id] ? { tab: tabs[s.id] } : {}), ...(s.id === section.id && anchor ? { anchor } : {}) })}</ViewBody>
          </ViewActiveContext.Provider>
        </ViewMain>
      ))}
    </ViewFrame>
  );
}
