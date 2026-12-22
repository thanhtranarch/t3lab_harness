import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n";
import { useIsoLayoutEffect } from "./ListDetail";

/**
 * The one layout of every rail view (Chat is the workspace and keeps its own): a main tile with a
 * header of fixed height (title, one sub-line, actions at the right), an optional tab row (the tabs
 * or filter that switch what the page shows), then the content in one column, in one scroll
 * container whose scrollbar gutter is always there. The column starts at the tile's padding in
 * both variants: a single column, or a side list of the sidebar width plus the same main tile. Below 860 px the side list
 * hides and opens over the main tile from a button in the header, the same in every view.
 *
 * The numbers live in app.css (`.vs…`), so a view cannot set its own padding, width or header height.
 */

interface ShellState {
  /** The id of the side list, for the header's button; undefined in the single-column variant. */
  sideId?: string;
  open: boolean;
  toggle: () => void;
}

const ShellContext = createContext<ShellState>({ open: false, toggle: () => {} });

export interface ViewFrameProps {
  /** The rail id of the view (`data-view`), for tests and measuring. */
  view: string;
  /** Names the side list (and the main tile of a `ViewShell`). */
  label: string;
  /** The side list: `side-head` and `side-body` blocks. Given, the view is the side-list variant. */
  side?: ReactNode;
  sideLabel?: string;
  /** One or more `<ViewMain>`; only one shows at a time. */
  children: ReactNode;
}

export interface ViewMainProps {
  /** Names the main tile. */
  label: string;
  /** The body fills the tile under the header and does not scroll (a viewer). */
  fill?: boolean;
  /** A class on the main tile for the view's own content rules (never padding or width). */
  className?: string;
  /** A page kept mounted while another one shows (Connections and Settings keep their sections). */
  hidden?: boolean;
  /** `<ViewHeader>` first, then `<ViewTabs>` when the page has tabs, then `<ViewBody>`. */
  children: ReactNode;
}

export type ViewShellProps = Omit<ViewFrameProps, "children"> & Omit<ViewMainProps, "hidden">;

/** The scrollbar width of this browser, once: a viewer tile reserves it so its header matches a scrolling tile. */
let gutterSet = false;
function setGutter(): void {
  if (gutterSet || typeof document === "undefined") return;
  gutterSet = true;
  const probe = document.createElement("div");
  // Measured the way the tiles reserve it (scrollbar-gutter: stable), so both agree to the pixel.
  probe.style.cssText = "position:absolute;top:-999px;width:80px;height:80px;overflow-y:auto;scrollbar-gutter:stable";
  const inner = probe.appendChild(document.createElement("div"));
  document.body.appendChild(probe);
  document.documentElement.style.setProperty("--vs-gutter", `${probe.offsetWidth - inner.offsetWidth}px`);
  probe.remove();
}

/** The usual view: the frame with one main tile. */
export function ViewShell({ view, label, side, sideLabel, fill, className, children }: ViewShellProps) {
  return (
    <ViewFrame view={view} label={label} side={side} {...(sideLabel ? { sideLabel } : {})}>
      <ViewMain label={label} {...(fill ? { fill } : {})} {...(className ? { className } : {})}>{children}</ViewMain>
    </ViewFrame>
  );
}

/** The tiles of a view: the optional side list and the place of the main tile. */
export function ViewFrame({ view, label, side, sideLabel, children }: ViewFrameProps) {
  const sideId = useId();
  const [open, setOpen] = useState(false);
  const hasSide = side !== undefined && side !== null && side !== false;
  useIsoLayoutEffect(setGutter, []);
  // The list opened over the main tile (narrow window) closes with Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const state: ShellState = { ...(hasSide ? { sideId } : {}), open, toggle: () => setOpen((o) => !o) };
  return (
    <div className="vs main-span" data-view={view} data-variant={hasSide ? "side" : "single"} data-side-open={open ? "" : undefined}>
      {hasSide && (
        <aside
          id={sideId}
          className="t3-tile vs-side"
          aria-label={sideLabel ?? label}
          // Picking an item of the list closes it again when it lies over the main tile.
          onClick={(e) => open && (e.target as Element).closest?.("button.item") && setOpen(false)}
        >
          {side}
        </aside>
      )}
      <ShellContext.Provider value={state}>{children}</ShellContext.Provider>
    </div>
  );
}

/** The main tile: the one scroll container of the view, with the content column in it. */
export function ViewMain({ label, fill, className, hidden, children }: ViewMainProps) {
  return (
    <main className={`t3-tile scroll-view vs-main${fill ? " vs-main--fill" : ""}${className ? ` ${className}` : ""}`} aria-label={label} hidden={hidden} style={hidden ? { display: "none" } : undefined}>
      <div className="vs-col">{children}</div>
    </main>
  );
}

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

export interface ViewHeaderProps {
  /** The page title: the view's name, or the name of the item picked in the side list. */
  title: ReactNode;
  /** An `<Info>` beside the title: what the page is for. */
  info?: ReactNode;
  /** One muted line under the title (meta: kind, scope, state). It never wraps. */
  sub?: ReactNode;
  /** An explanation as the sub-line: its first sentence shows, the rest opens with "Learn more". */
  lead?: string;
  /** The rest of the explanation, when the sub-line is rich text. */
  more?: ReactNode;
  /** At the right of the title: the page's buttons (New skill, Mark all as seen). One row. Tabs and filters go in `<ViewTabs>`. */
  actions?: ReactNode;
}

const shown = (n: ReactNode) => n !== undefined && n !== null && n !== false && n !== "";

/**
 * The header of a view: always the same height, whatever it holds. The title and the sub-line keep
 * one line each; a sub-line that does not fit ends in "…" and opens in full with "Learn more".
 */
export function ViewHeader({ title, info, sub, lead, more, actions }: ViewHeaderProps) {
  const t = useT();
  const shell = useContext(ShellContext);
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const text = useRef<HTMLSpanElement>(null);
  const [first, rest] = lead !== undefined && more === undefined ? splitLead(lead) : [lead ?? sub, more];
  const hasSub = shown(first);
  useIsoLayoutEffect(() => {
    const el = text.current;
    if (!el) return;
    const check = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    check();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasSub]);
  const canOpen = hasSub && (clipped || shown(rest));
  return (
    <>
      <header className="vs-head">
        <h1 className="vs-title t3-display" title={typeof title === "string" ? title : undefined}>{title}</h1>
        {info && <div className="vs-info">{info}</div>}
        <div className="vs-actions">
          {shell.sideId && (
            <button type="button" className="t3-icon-btn vs-side-toggle" aria-expanded={shell.open} aria-controls={shell.sideId} title={t(shell.open ? "panel.hideList" : "panel.showList")} onClick={shell.toggle}>
              <i className="codicon codicon-list-unordered" aria-hidden="true" />
              <span className="sr-only">{t(shell.open ? "panel.hideList" : "panel.showList")}</span>
            </button>
          )}
          {actions}
        </div>
        {hasSub && (
          <p className="vs-sub t3-muted">
            <span className="vs-sub-text" ref={text}>{first}</span>
            {canOpen && (
              <button type="button" className="learn-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                {open ? t("nav.showLess") : t("nav.learnMore")}
              </button>
            )}
          </p>
        )}
      </header>
      {open && canOpen && (
        <div className="vs-more t3-muted">
          {clipped && <p>{first}</p>}
          {shown(rest) && <p>{rest}</p>}
        </div>
      )}
    </>
  );
}

/**
 * The tab row, directly under the header and at the same place in every view that has one: the
 * tabs (`t3-tabs`) or the filter (`Segmented`) that switch what the body shows. Always visible, at
 * the left of the column; buttons that act on the page stay in the header's actions.
 */
export function ViewTabs({ children }: { children: ReactNode }) {
  return <div className="vs-tabs">{children}</div>;
}

/**
 * A two-column body inside the content column, with one defined split per kind: `aside` (the main
 * part and a narrower panel, 3 : 2), `even` (two equal parts) or `list` (a 260 px list and its
 * detail). It falls to one column when the content column is too narrow for both.
 */
export function ViewSplit({ kind = "aside", className, children }: { kind?: "aside" | "even" | "list"; className?: string; children: ReactNode }) {
  return <div className={`vs-split vs-split--${kind}${className ? ` ${className}` : ""}`}>{children}</div>;
}

/** The content under the header. In a `fill` shell it takes the rest of the tile, edge to edge. */
export function ViewBody({ className, children }: { className?: string; children?: ReactNode }) {
  return <div className={`vs-body${className ? ` ${className}` : ""}`}>{children}</div>;
}

/** A centred note in an otherwise empty body (nothing picked, nothing to show yet). */
export function ViewEmpty({ children }: { children: ReactNode }) {
  return <div className="vs-empty t3-muted">{children}</div>;
}
