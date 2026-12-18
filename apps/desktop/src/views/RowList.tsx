import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../i18n";
import { moveFocus, type ListDetailGroup } from "./ListDetail";
import { Glyph } from "./T3Icon";
import { VendorLogo } from "./VendorLogo";

export interface RowListProps {
  /** Names the list. */
  label: string;
  groups: ListDetailGroup[];
  /** The row whose settings are open under it; none when undefined. */
  open?: string;
  /** Opens a row's settings (double-click, Enter, Space or its arrow), or closes them (the same again, or Escape). */
  onToggle: (id: string | undefined) => void;
  /** The open row's settings. */
  detail: ReactNode;
  /** Under the list: "+ Add". */
  footer?: ReactNode;
}

/**
 * Connections → Providers and apps (the owner's sketch, 2026-12-18): one line per account or app,
 * its vendor's logo (or a kind icon) and name on the left and its live status on the right, grouped by vendor. Double-click a
 * row (or Enter, Space, or its arrow) and its settings open under it, the API key among them;
 * the same again or Escape closes them. Up and Down move between the rows.
 */
export function RowList({ label, groups, open, onToggle, detail, footer }: RowListProps) {
  const t = useT();
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const opened = useRef<string>();

  // A row that opens brings its settings into view.
  useEffect(() => {
    if (!open || opened.current === open) return;
    opened.current = open;
    const el = Array.from(root.current?.querySelectorAll<HTMLElement>("li[data-rl-id]") ?? []).find((li) => li.dataset.rlId === open);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  if (!open) opened.current = undefined;

  const toggle = (id: string) => onToggle(open === id ? undefined : id);
  const onKey = (e: KeyboardEvent<HTMLElement>, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle(id);
      return;
    }
    if (e.key === "Escape" && open === id) {
      e.preventDefault();
      onToggle(undefined);
      return;
    }
    const rows = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-rl-row]") ?? []);
    const to = moveFocus(rows.indexOf(e.currentTarget), rows.length, e.key);
    if (to === undefined) return;
    e.preventDefault();
    rows[to]?.focus();
  };

  return (
    <div ref={root} className="rl" role="group" aria-label={label}>
      {groups.map((g) => (
        <div className="rl-group" key={g.id}>
          <span className="t3-label rl-group-label" id={`${uid}-${g.id}`}>{g.label}</span>
          <ul aria-labelledby={`${uid}-${g.id}`}>
            {g.items.map((i) => {
              const isOpen = open === i.id;
              return (
                <li key={i.id} data-rl-id={i.id} className={`rl-item${isOpen ? " rl-item--open" : ""}`}>
                  <div className="rl-row">
                    <div
                      className="rl-main"
                      role="button"
                      tabIndex={0}
                      data-rl-row
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? `${uid}-detail` : undefined}
                      title={t("rl.openHint")}
                      onDoubleClick={() => toggle(i.id)}
                      onKeyDown={(e) => onKey(e, i.id)}
                    >
                      <span className={`rl-icon${i.logo ? " rl-icon--logo" : ""}`} aria-hidden="true">{i.logo ? <VendorLogo id={i.logo} /> : <Glyph name={i.icon} />}</span>
                      <span className="rl-title">{i.title}{i.kind ? <span className="rl-kind t3-faint">{i.kind}</span> : null}</span>
                      <span className="rl-status">{i.status}</span>
                    </div>
                    {i.end ? <span className="rl-end">{i.end}</span> : null}
                    <button type="button" className="t3-icon-btn rl-chevron" aria-label={isOpen ? t("rl.close", { name: i.title }) : t("rl.open", { name: i.title })} aria-expanded={isOpen} onClick={() => toggle(i.id)}>
                      <i className={`codicon codicon-chevron-${isOpen ? "up" : "down"}`} aria-hidden="true" />
                    </button>
                  </div>
                  {isOpen && (
                    <section className="rl-detail" id={`${uid}-detail`} aria-label={i.title}>
                      {detail}
                    </section>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {footer ? <div className="rl-footer">{footer}</div> : null}
    </div>
  );
}
