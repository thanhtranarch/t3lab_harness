import { useEffect, useRef, useState, type ReactNode } from "react";
import { ViewActiveContext, useViewActive } from "../core/viewActive";
import { useT } from "../i18n";

/**
 * Splits an explanation into its first sentence and the rest, so a view shows one short line and
 * keeps the detail behind "Learn more". A very short first sentence ("Optional.") takes the next
 * one with it.
 */
export function splitLead(text: string): [string, string] {
  const re = /[.!?](?=\s+["“(\p{Lu}])/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const cut = m.index + 1;
    if (cut < 30) continue;
    return [text.slice(0, cut), text.slice(cut).trim()];
  }
  return [text, ""];
}

/**
 * One short line of explanation with the rest behind "Learn more". A plain string is split at its
 * first sentence; rich text passes the short line as `text` and the full text as `more`.
 */
export function Lead({ text, more, hint }: { text: ReactNode; more?: ReactNode; hint?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [first, rest] = typeof text === "string" && more === undefined ? splitLead(text) : [text, more];
  return (
    <div className={hint ? "lead-hint" : "lead"}>
      <p className="t3-muted">
        {first}
        {rest ? (
          <>
            {" "}
            <button type="button" className="learn-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? t("nav.showLess") : t("nav.learnMore")}
            </button>
          </>
        ) : null}
      </p>
      {open && rest ? <p className="t3-muted lead-more">{rest}</p> : null}
    </div>
  );
}

/** Internal details (paths, protocol names, version notes) behind a toggle. */
export function Details({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className="disclosure">
      <summary>{summary}</summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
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
  status?: "ok" | "warn" | "err" | "run" | "ring";
  /** The section's page; `go` opens another section (a link from inside a section). */
  render: (go: (id: string) => void) => ReactNode;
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
  const row = (s: Section) => {
    const has = s.meta !== undefined && s.meta !== null;
    return (
      <button key={s.id} type="button" className="item sect-item" aria-current={s.id === current} onClick={() => onPick(s.id)}>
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

const remembered = (key: string) => {
  try {
    return sessionStorage.getItem(`t3.section.${key}`) ?? undefined;
  } catch {
    return undefined;
  }
};

/**
 * A view with many settings: a section list in the sidebar tile and one section at a time in the
 * main tile (DESIGN.md: sidebar 248 px, main tile, 6 px gaps), instead of one long page. A link
 * can open a section with a hash (`#addins`); the last section is kept for the session.
 */
export function SectionedView({ id, title, sections, aliases = {}, onPick, dots }: { id: string; title: string; sections: Section[]; aliases?: Record<string, string>; onPick?: (id: string) => void; dots?: boolean }) {
  const [current, setCurrent] = useState(() => {
    const hash = location.hash.slice(1);
    const fromHash = aliases[hash] ?? hash;
    if (hash && sections.some((s) => s.id === fromHash)) return fromHash;
    const kept = remembered(id);
    return kept && sections.some((s) => s.id === kept) ? kept : sections[0]!.id;
  });
  const pick = (next: string) => {
    setCurrent(next);
    onPick?.(next);
    try {
      sessionStorage.setItem(`t3.section.${id}`, next);
    } catch {
      // Private mode: the view simply opens on its first section.
    }
  };
  const section = sections.find((s) => s.id === current) ?? sections[0]!;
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
    const fromHash = aliases[hash] ?? hash;
    if (fromHash !== current && sections.some((s) => s.id === fromHash)) pick(fromHash);
    history.replaceState(null, "", location.pathname + location.search);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the view shows
  }, [viewActive]);
  return (
    <main className="main-span sect" aria-label={title}>
      <aside className="t3-tile side sect-side">
        <div className="side-head">
          <span className="t3-label">{title}</span>
        </div>
        <SectionNav title={title} sections={sections} current={section.id} onPick={pick} {...(dots ? { dots } : {})} />
      </aside>
      {sections.filter((s) => opened.has(s.id)).map((s) => (
        <section className="t3-tile scroll-view sect-body" key={s.id} aria-label={s.title ?? s.label} hidden={s.id !== section.id} style={s.id === section.id ? undefined : { display: "none" }}>
          <ViewActiveContext.Provider value={viewActive && s.id === section.id}>
            <h1 className="t3-display">{s.title ?? s.label}</h1>
            {s.render(pick)}
          </ViewActiveContext.Provider>
        </section>
      ))}
    </main>
  );
}
