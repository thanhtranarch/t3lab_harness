import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../i18n";
import type { ConnStatus } from "./connStatus";
import { Glyph } from "./T3Icon";
import type { VendorLogoId } from "./vendorLogos";
import { DOT } from "./Dots";

/** One line under a name: the dot, the state, then DOT and the detail (Appendix H.6). */
export function StatusLine({ status }: { status: ConnStatus }) {
  const t = useT();
  const detail = status.count !== undefined ? t("conn.nModels", { count: status.count }) : status.detail;
  return (
    <span className={`t3-status ${status.cls}`} title={status.detail}>
      {t(status.key)}
      {detail ? `${DOT}${detail}` : ""}
    </span>
  );
}

/** `useLayoutEffect` in the browser, `useEffect` on the server, so static-markup renders print no warning. */
export const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export interface ListDetailItem {
  id: string;
  title: string;
  /** Codicon name without the prefix ("key", "server", "cloud", "terminal", "globe"): a neutral kind icon, never a vendor logo. */
  icon: string;
  /** The line under the title, normally `<StatusLine status={…} />`. */
  status: ReactNode;
  /** What the entry is ("API key", "CLI"…), a small tag beside the title. */
  kind?: string;
  /** The vendor's own logo, shown in place of the kind icon where the list shows logos (RowList). */
  logo?: VendorLogoId;
  /** Beside the row button, outside it: the agent's `role="switch"`. */
  end?: ReactNode;
}

export interface ListDetailGroup {
  id: string;
  label: string;
  items: ListDetailItem[];
  /** A group that can be folded: closed, only its label shows, as a button with the count. */
  fold?: { open: boolean; onToggle: () => void };
}

export interface ListDetailProps {
  /** Names the list. */
  label: string;
  groups: ListDetailGroup[];
  /** The id of the selected item; an unknown or missing id shows the first item. */
  selected?: string;
  onSelect: (id: string) => void;
  /** The selected item's settings, under its heading (an `<h2>` with the item's title). */
  detail: ReactNode;
  /** Under the list: "+ Add". */
  footer?: ReactNode;
  /** Forces one pane (true) or two (false); by default the width of the component decides. */
  narrow?: boolean;
  /** True while a caller has opened a form in the detail pane ("+ Add", Edit): in one pane, the detail shows at once. */
  showDetail?: boolean;
}

/** One pane under this width of the section body, in px (Appendix H-9). */
export const NARROW_BELOW = 640;

const KEEP = "t3.listdetail.";

/** The selection kept for the session, like the section list. An id that is no longer listed falls back to the first. */
export function useRememberedSelection(key: string, ids: string[]): [string | undefined, (id: string) => void] {
  const [id, setId] = useState<string | undefined>(() => {
    try {
      return sessionStorage.getItem(KEEP + key) ?? undefined;
    } catch {
      return undefined;
    }
  });
  const pick = useCallback(
    (next: string) => {
      setId(next);
      try {
        sessionStorage.setItem(KEEP + key, next);
      } catch {
        // Private mode: the selection lasts until the page closes.
      }
    },
    [key],
  );
  return [id !== undefined && ids.includes(id) ? id : ids[0], pick];
}

/** Where Up, Down, Home and End move among the row buttons; undefined for any other key. */
export function moveFocus(index: number, count: number, key: string): number | undefined {
  if (count === 0) return undefined;
  if (key === "ArrowDown") return Math.min(count - 1, index + 1);
  if (key === "ArrowUp") return Math.max(0, index - 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

/**
 * The list + detail layout of Connections → Providers and → Agents (Appendix H-8, H-9). Two panes;
 * under about 640 px one pane at a time, with Back above the detail. The list is a `<ul>` of rows,
 * each with one button (`aria-current` when selected) and, for an agent, a separate switch beside
 * it. Not a listbox: an option may not hold a switch. Tab walks the rows, Up and Down move between
 * the row buttons. In two panes the focus stays in the list on select; in one pane it moves to the
 * detail heading, and Back or Escape returns it to the row.
 */
export function ListDetail({ label, groups, selected, onSelect, detail, footer, narrow: narrowProp, showDetail: openDetail }: ListDetailProps) {
  const t = useT();
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [measured, setMeasured] = useState(false);
  const narrow = narrowProp ?? measured;
  const [showDetail, setShowDetail] = useState(false);
  // What to focus after the next render: the heading (after a select) or the row (after Back).
  const focusNext = useRef<"heading" | "row">();

  useIsoLayoutEffect(() => {
    const el = root.current;
    if (!el || narrowProp !== undefined) return;
    const set = (w: number) => setMeasured(w > 0 && w < NARROW_BELOW);
    set(el.getBoundingClientRect().width);
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(([e]) => e && set(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [narrowProp]);

  const items = groups.flatMap((g) => g.items);
  const current = items.find((i) => i.id === selected) ?? items[0];
  const detailPane = narrow && showDetail && !!current;

  useEffect(() => {
    const what = focusNext.current;
    focusNext.current = undefined;
    if (what === "heading") heading.current?.focus();
    else if (what === "row" && current) rowButton(root.current, current.id)?.focus();
  });

  // A form opened by the caller shows its pane (one-pane mode) and takes the focus on the heading.
  useEffect(() => {
    if (!openDetail || !narrow) return;
    setShowDetail(true);
    focusNext.current = "heading";
  }, [openDetail, narrow]);

  const select = (id: string) => {
    onSelect(id);
    if (narrow) {
      setShowDetail(true);
      focusNext.current = "heading";
    }
  };
  const back = () => {
    setShowDetail(false);
    focusNext.current = "row";
  };

  const onListKey = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (!target.hasAttribute("data-ld-row")) return;
    const rows = Array.from(root.current?.querySelectorAll<HTMLButtonElement>("button[data-ld-row]") ?? []);
    const to = moveFocus(rows.indexOf(target as HTMLButtonElement), rows.length, e.key);
    if (to === undefined) return;
    e.preventDefault();
    rows[to]?.focus();
  };

  return (
    <div ref={root} className={`ld${narrow ? " ld--narrow" : ""}`}>
      <div className="ld-list" role="group" aria-label={label} hidden={detailPane} onKeyDown={onListKey}>
        {groups.map((g) => (
          <div className="ld-group" key={g.id}>
            {g.fold ? (
              <button type="button" className="t3-label ld-group-label ld-fold" id={`${uid}-${g.id}`} aria-expanded={g.fold.open} onClick={g.fold.onToggle}>
                <i className={`codicon codicon-chevron-${g.fold.open ? "down" : "right"}`} aria-hidden="true" /> {g.label} ({g.items.length})
              </button>
            ) : (
              <span className="t3-label ld-group-label" id={`${uid}-${g.id}`}>{g.label}</span>
            )}
            {(!g.fold || g.fold.open) && <ul aria-labelledby={`${uid}-${g.id}`}>
              {g.items.map((i) => (
                <li className="ld-row" key={i.id} data-ld-id={i.id}>
                  <button type="button" className="ld-main" data-ld-row aria-current={i.id === current?.id} onClick={() => select(i.id)}>
                    <span className="ld-icon" aria-hidden="true"><Glyph name={i.icon} /></span>
                    <span className="ld-text">
                      <span className="ld-title">{i.title}{i.kind ? <span className="ld-kind t3-faint">{i.kind}</span> : null}</span>
                      <span className="ld-status">{i.status}</span>
                    </span>
                  </button>
                  {i.end ? <span className="ld-end">{i.end}</span> : null}
                </li>
              ))}
            </ul>}
          </div>
        ))}
        {footer ? <div className="ld-footer">{footer}</div> : null}
      </div>
      {current ? (
        <section
          className="ld-detail"
          aria-labelledby={`${uid}-title`}
          hidden={narrow && !detailPane}
          onKeyDown={(e) => {
            if (narrow && e.key === "Escape") back();
          }}
        >
          {narrow && (
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost ld-back" onClick={back}>
              <i className="codicon codicon-arrow-left" aria-hidden="true" /> {t("prov.back")}
            </button>
          )}
          <h2 className="ld-detail-title" id={`${uid}-title`} ref={heading} tabIndex={-1}>{current.title}</h2>
          {detail}
        </section>
      ) : null}
    </div>
  );
}

function rowButton(root: HTMLElement | null, id: string): HTMLButtonElement | null {
  return Array.from(root?.querySelectorAll<HTMLElement>("li[data-ld-id]") ?? []).find((li) => li.dataset.ldId === id)?.querySelector<HTMLButtonElement>("button[data-ld-row]") ?? null;
}
