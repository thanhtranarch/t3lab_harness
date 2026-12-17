import type { AgentDescriptor, DisciplineProfile, McpClientInfo, ModelInfo, ReasoningLevel } from "@t3lab/protocol";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { ContextMeter } from "../core/context";
import { useT, type MessageKey } from "../i18n";
import { MORE_APPS, groupPickerAgents, otherApps, pickValue } from "./agentGroups";
import { disciplineInfo } from "./DisciplineBadge";

/**
 * The composer's foot (roadmap/w-chat-ux.md W.2.1, CX03): "+" (attach and the rare options), one
 * "Agent · model" chip with its popover, a chip per option that is on, the permission mode chip, and
 * Send with a small context ring. Long names live in the popover, not in the row.
 */

type Translate = ReturnType<typeof useT>;

/* ------------------------------------------------------------------ menus */

export const ITEMS = "[role^=menuitem]:not([disabled])";

/**
 * Arrow keys, Home and End move through the items; Left and Right move between the columns of the
 * agent popover; Esc closes and gives the focus back to the button; Tab closes.
 */
export function onMenuKeys(e: KeyboardEvent<HTMLElement>, box: HTMLElement | null, close: (focusButton: boolean) => void): void {
  const items = [...(box?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
  const i = items.indexOf(document.activeElement as HTMLElement);
  const go = (n: number) => (e.preventDefault(), items[(n + items.length) % items.length]?.focus());
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(items.length - 1);
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const cols = [...(box?.querySelectorAll<HTMLElement>("[data-col]") ?? [])];
    if (cols.length < 2) return;
    const at = cols.findIndex((c) => c.contains(document.activeElement));
    const next = cols[(at + (e.key === "ArrowRight" ? 1 : -1) + cols.length) % cols.length];
    const target = next?.querySelector<HTMLElement>(`${ITEMS}[aria-checked=true]`) ?? next?.querySelector<HTMLElement>(ITEMS);
    if (target) (e.preventDefault(), target.focus());
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close(true);
  } else if (e.key === "Tab") close(false);
}

/** Open/close, click outside, and the first focus of a menu under a button. */
export function useMenu(focusFirst: (box: HTMLElement) => HTMLElement | null | undefined) {
  const [open, setOpen] = useState<false | { at?: string }>(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Upwards by default (the composer is at the bottom); downwards when there is more room below
  // (the empty chat's composer sits in the middle). The lists scroll inside the room there is.
  useLayoutEffect(() => {
    if (!open || !box.current || !button.current) return;
    const r = button.current.getBoundingClientRect();
    // The chat's tile clips what overflows it: measure the room inside it.
    const tile = button.current.closest("main")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    const above = r.top - Math.max(0, tile.top) - 12;
    const below = Math.min(window.innerHeight, tile.bottom) - r.bottom - 12;
    const down = below > above;
    box.current.classList.toggle("foot-pop--down", down);
    box.current.style.setProperty("--pop-room", `${Math.max(160, Math.floor(down ? below : above))}px`);
  }, [open]);
  useEffect(() => {
    if (!open || !box.current) return;
    const el = box.current;
    const at = open.at ? el.querySelector<HTMLElement>(`[data-col="${open.at}"]`) : undefined;
    ((at && (at.querySelector<HTMLElement>(`${ITEMS}[aria-checked=true]`) ?? at.querySelector<HTMLElement>(ITEMS))) ?? focusFirst(el))?.focus();
    const away = (e: MouseEvent) => {
      if (!el.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
    // focusFirst is a fresh function each render; the focus moves only when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const close = (focusButton = true) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };
  return { open, setOpen, button, box, close };
}

/* ------------------------------------------------------------------ "+" menu */

export interface PlusItem {
  key: string;
  /** item: an action; check: an option on/off; radio: one of a group. */
  kind: "item" | "check" | "radio";
  label: string;
  /** A codicon name (without "codicon-"). */
  icon: string;
  /** A one-line description under the label. */
  hint?: string;
  title?: string;
  checked?: boolean;
  disabled?: boolean;
  /** Starts a group with this heading. */
  group?: string;
  act: () => void;
}

/** The "+" button at the left of the foot: attach files and the options that are rarely changed. */
export function PlusMenu({ items }: { items: PlusItem[] }) {
  const t = useT();
  const m = useMenu((el) => el.querySelector<HTMLElement>(ITEMS));
  return (
    <span className="foot-menu">
      <button ref={m.button} type="button" className="t3-icon-btn plus-btn" aria-haspopup="menu" aria-expanded={!!m.open}
        aria-label={t("composer.plus")} title={t("composer.plus")}
        onClick={() => m.setOpen((o) => (o ? false : {}))}
        onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), m.setOpen({})); }}>
        <i className="codicon codicon-add" aria-hidden="true" />
      </button>
      {m.open && (
        <div ref={m.box} className="crumb-pop foot-pop plus-pop" role="menu" aria-label={t("composer.plus")} onKeyDown={(e) => onMenuKeys(e, m.box.current, m.close)}>
          <PlusMenuItems items={items} onDone={() => m.close()} />
        </div>
      )}
    </span>
  );
}

/** The rows of the "+" menu, with no state of their own (so a test can render them). */
export function PlusMenuItems({ items, onDone }: { items: PlusItem[]; onDone?: () => void }) {
  return (
    <>
      {items.map((it, i) => (
        <PlusRow key={it.key} it={it} first={i === 0} onDone={onDone} />
      ))}
    </>
  );
}

function PlusRow({ it, first, onDone }: { it: PlusItem; first: boolean; onDone: (() => void) | undefined }) {
  const role = it.kind === "check" ? "menuitemcheckbox" : it.kind === "radio" ? "menuitemradio" : "menuitem";
  return (
    <>
      {it.group && !first && <div className="crumb-pop-sep" role="separator" />}
      {it.group && <div className="fmenu-head" role="presentation">{it.group}</div>}
      <button type="button" role={role} className={`crumb-item foot-item${it.hint ? " foot-item--two" : ""}`} tabIndex={-1} disabled={it.disabled} title={it.title}
        {...(it.kind === "item" ? {} : { "aria-checked": !!it.checked })}
        onClick={() => { it.act(); onDone?.(); }}>
        <i className={`codicon codicon-${it.icon}`} aria-hidden="true" />
        <span className="foot-item-text">
          <span className="crumb-item-name">{it.label}</span>
          {it.hint && <span className="foot-item-hint">{it.hint}</span>}
        </span>
        {it.kind !== "item" && <i className={`codicon ${it.checked ? "codicon-check" : "codicon-blank"} foot-item-check`} aria-hidden="true" />}
      </button>
    </>
  );
}

/** An option that is on, in the foot: its name and × to turn it off. */
export function OptionChip({ label, icon, title, onRemove }: { label: string; icon: ReactNode; title?: string; onRemove: () => void }) {
  const t = useT();
  return (
    <span className="t3-chip opt-chip" title={title}>
      {icon}
      <span className="opt-chip-name">{label}</span>
      <button type="button" className="opt-chip-x" aria-label={t("composer.optionOff", { name: label })} title={t("composer.optionOff", { name: label })} onClick={onRemove}>
        <i className="codicon codicon-close" aria-hidden="true" />
      </button>
    </span>
  );
}

/* ------------------------------------------------------------------ "Agent · model" */

export interface AgentModelProps {
  /** The agent list: shown when there is more than one agent, "Auto" routing, or apps that use T3Lab. */
  agents?: {
    value: string;
    all: AgentDescriptor[];
    apps: McpClientInfo[];
    auto?: { id: string; label: string };
    label: (a: AgentDescriptor) => string;
    disciplines?: readonly DisciplineProfile[];
    /** An agent id, or one of agentGroups' pick values (turn on, install, app, more apps). */
    onPick: (value: string) => void;
  };
  /** Provider, model and effort: only for an agent that uses the model picked here. */
  model?: {
    accounts: { id: string; label: string }[];
    accountId: string;
    /** The "Auto" entry of the provider list. */
    auto: { id: string; label: string; note: string; title?: string };
    onAccount: (id: string) => void;
    /** Empty while the provider's Auto pool picks the model. */
    models: ModelInfo[];
    modelId: string;
    autoModel: boolean;
    /** Loading or not reachable, when there are no models. */
    emptyNote: string;
    onModel: (id: string) => void;
    /** Only for a model that can reason. */
    effort?: { value: ReasoningLevel | ""; onChange: (v: ReasoningLevel | "") => void };
  };
  /** Notes that were in the foot: own sign-in, limited, text only. */
  notes?: { text: string; tag?: boolean; title?: string }[];
}

export interface AmRow {
  key: string;
  label: string;
  /** A short tag after the name (the discipline code is in the label). */
  tag?: string;
  title?: string;
  checked?: boolean;
  /** A ready agent or a model: a radio; the rest (turn on, install, apps) are actions. */
  radio: boolean;
  /** Picking it closes the popover. */
  closes: boolean;
  act: () => void;
}

export interface AmSection {
  id: string;
  /** Which column: agents on the left, the model on the right. */
  col: "agent" | "model";
  heading: string;
  rows: AmRow[];
  note?: string;
  /** Rows side by side (effort). */
  inline?: boolean;
}

const EFFORTS: { value: ReasoningLevel | ""; key: MessageKey }[] = [
  { value: "", key: "chat.effortDefault" }, { value: "low", key: "chat.effortLow" }, { value: "medium", key: "chat.effortMedium" }, { value: "high", key: "chat.effortHigh" },
];

/**
 * What the popover lists, as data: the agent groups as AgentPicker had them (disciplines, ready and
 * Auto, off, not installed, other apps), then provider, model and effort. Each row's act is what a
 * click does, so a test can pick without a browser.
 */
export function agentModelSections(p: AgentModelProps, t: Translate): AmSection[] {
  const out: AmSection[] = [];
  const a = p.agents;
  if (a) {
    const g = groupPickerAgents(a.all, a.disciplines?.map((x) => x.id));
    const pick = (value: string, radio: boolean): Pick<AmRow, "radio" | "closes" | "act" | "checked"> => ({ radio, closes: true, act: () => a.onPick(value), ...(radio ? { checked: a.value === value } : {}) });
    if (g.disciplines.length) {
      out.push({ id: "disciplines", col: "agent", heading: t("pick.disciplines"), rows: g.disciplines.map((x) => ({ key: x.id, label: `${disciplineInfo(x.discipline!, a.disciplines).code} · ${a.label(x)}`, ...(x.description ? { title: x.description } : {}), ...pick(x.id, true) })) });
    }
    out.push({
      id: "ready", col: "agent", heading: t("pick.ready"),
      rows: [
        ...g.ready.map((x) => ({ key: x.id, label: a.label(x), ...(x.limited ? { tag: t("chat.limitedTag"), title: x.limited } : x.description ? { title: x.description } : {}), ...pick(x.id, true) })),
        ...(a.auto ? [{ key: a.auto.id, label: a.auto.label, title: t("route.autoNote"), ...pick(a.auto.id, true) }] : []),
      ],
    });
    if (g.off.length) out.push({ id: "off", col: "agent", heading: t("pick.off"), rows: g.off.map((x) => ({ key: x.id, label: x.name, ...pick(pickValue("on", x.id), false) })) });
    if (g.missing.length) out.push({ id: "missing", col: "agent", heading: t("pick.missing"), rows: g.missing.map((x) => ({ key: x.id, label: x.name, ...pick(pickValue("install", x.id), false) })) });
    out.push({
      id: "apps", col: "agent", heading: t("pick.otherApps"),
      rows: [
        ...otherApps(a.apps).map((x) => ({ key: x.id, label: t("pick.appOption", { name: x.name, state: x.connected ? t("apps.connected") : t("apps.notConnected") }), ...pick(pickValue("app", x.id), false) })),
        { key: MORE_APPS, label: t("pick.moreApps"), ...pick(MORE_APPS, false) },
      ],
    });
  }
  const m = p.model;
  if (m) {
    out.push({
      id: "provider", col: "model", heading: t("common.provider"),
      rows: ([m.auto, ...m.accounts] as { id: string; label: string; title?: string }[]).map((x): AmRow => ({ key: x.id, label: x.label, ...(x.title ? { title: x.title } : {}), radio: true, closes: false, checked: m.accountId === x.id, act: () => m.onAccount(x.id) })),
      ...(m.autoModel ? { note: m.auto.note } : {}),
    });
    if (!m.autoModel) {
      out.push({
        id: "model", col: "model", heading: t("common.model"),
        rows: m.models.map((x) => ({ key: x.id, label: x.displayName, ...(x.displayName !== x.id ? { title: x.id } : {}), radio: true, closes: true, checked: m.modelId === x.id, act: () => m.onModel(x.id) })),
        ...(m.models.length ? {} : { note: m.emptyNote }),
      });
    }
    if (m.effort) {
      const e = m.effort;
      out.push({ id: "effort", col: "model", heading: t("chat.effort"), inline: true, rows: EFFORTS.map((x) => ({ key: `effort:${x.value}`, label: t(x.key), radio: true, closes: false, checked: e.value === x.value, act: () => e.onChange(x.value) })) });
    }
  }
  return out;
}

/** The popover's content, with no state of its own: the columns, their groups and the notes. */
export function AgentModelMenu({ sections, notes = [], onDone }: { sections: AmSection[]; notes?: AgentModelProps["notes"]; onDone?: () => void }) {
  const cols = (["agent", "model"] as const).map((c) => ({ c, list: sections.filter((s) => s.col === c) }));
  const withNotes = cols.some((x) => x.c === "model" && x.list.length) ? "model" : "agent";
  return (
    <>
      {cols.filter((x) => x.list.length || (x.c === withNotes && notes.length)).map(({ c, list }) => (
        <div key={c} className={`am-col am-col--${c}`} data-col={c}>
          {list.map((s) => (
            <div key={s.id} className="am-section" role="group" aria-label={s.heading}>
              <div className="fmenu-head" role="presentation">{s.heading}</div>
              <div className={s.inline ? "am-inline" : "am-rows"}>
                {s.rows.map((r) => (
                  <button key={r.key} type="button" role={r.radio ? "menuitemradio" : "menuitem"} className={`crumb-item am-item${s.inline ? " am-item--inline" : ""}`} tabIndex={-1} title={r.title ?? r.label}
                    {...(r.radio ? { "aria-checked": !!r.checked } : {})}
                    onClick={() => { r.act(); if (r.closes) onDone?.(); }}>
                    {!s.inline && <i className={`codicon ${r.checked ? "codicon-check" : r.radio ? "codicon-blank" : "codicon-arrow-right"}`} aria-hidden="true" />}
                    <span className="crumb-item-name">{r.label}</span>
                    {r.tag && <span className="t3-tag tag-limited">{r.tag}</span>}
                  </button>
                ))}
              </div>
              {s.note && <p className="am-note t3-faint">{s.note}</p>}
            </div>
          ))}
          {c === withNotes && notes.map((n) => (
            <p key={n.text} className="am-note t3-faint" title={n.title ?? n.text}>{n.tag ? <span className="t3-tag tag-limited">{n.text}</span> : n.text}</p>
          ))}
        </div>
      ))}
    </>
  );
}

/** Opens the popover from elsewhere (keyboard, "Choose another model"). */
export interface AgentModelHandle {
  open: (at?: "agent" | "model") => void;
}

/** The one "Agent · model" chip of the foot; a click opens the popover with the agents, provider, model and effort. */
export const AgentModelChip = forwardRef<AgentModelHandle, AgentModelProps & { label: string; title: string }>(function AgentModelChip(p, ref) {
  const t = useT();
  const m = useMenu((el) => el.querySelector<HTMLElement>(`${ITEMS}[aria-checked=true]`) ?? el.querySelector<HTMLElement>(ITEMS));
  useImperativeHandle(ref, () => ({
    open: (at) => {
      m.setOpen({ ...(at ? { at } : {}) });
      if (!at) m.button.current?.focus();
    },
  }), [m]);
  const sections = m.open ? agentModelSections(p, t) : [];
  const two = sections.some((s) => s.col === "agent") && sections.some((s) => s.col === "model");
  return (
    <span className="foot-menu am-menu">
      <button ref={m.button} type="button" className="am-chip" aria-haspopup="menu" aria-expanded={!!m.open} aria-label={t("composer.agentModel", { name: p.title })} title={p.title}
        onClick={() => m.setOpen((o) => (o ? false : {}))}
        onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), m.setOpen({})); }}>
        <span className="am-chip-name">{p.label}</span>
        <i className="codicon codicon-chevron-down" aria-hidden="true" />
      </button>
      {m.open && (
        <div ref={m.box} className={`crumb-pop foot-pop am-pop${two ? " am-pop--two" : ""}`} role="menu" aria-label={t("composer.agentModelMenu")} onKeyDown={(e) => onMenuKeys(e, m.box.current, m.close)}>
          <AgentModelMenu sections={sections} {...(p.notes ? { notes: p.notes } : {})} onDone={() => m.close()} />
        </div>
      )}
    </span>
  );
});

/* ------------------------------------------------------------------ context ring */

/**
 * The context meter as a small ring next to Send: how full the next request is. Its label, the
 * estimate's note and the cost of the next answer are in the tooltip; a click opens the Context Inspector.
 */
export function ContextRing({ meter, cost, pressed, onClick }: { meter?: ContextMeter; cost?: string; pressed: boolean; onClick: () => void }) {
  const t = useT();
  const r = 8;
  const len = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, meter?.pct ?? 0));
  const title = [meter ? `${meter.label}. ${meter.title}` : undefined, cost, t("chat.meterClick")].filter(Boolean).join("\n");
  return (
    <button type="button" className={`ctx-ring ctx-ring--${meter?.level ?? "ok"}${meter?.baseline ? " ctx-ring--base" : ""}`} title={title} aria-pressed={pressed}
      aria-label={meter ? t("composer.contextRing", { label: meter.label }) : (cost ?? t("chat.meterClick"))} onClick={onClick}>
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <circle className="ctx-ring-track" cx="10" cy="10" r={r} />
        {meter?.pct !== undefined && <circle className="ctx-ring-fill" cx="10" cy="10" r={r} strokeDasharray={`${(pct / 100) * len} ${len}`} transform="rotate(-90 10 10)" />}
      </svg>
    </button>
  );
}

/** Focus helper for a ref'd chip that may not be mounted (the team status replaces it). */
export const openAgentModel = (ref: RefObject<AgentModelHandle>, at?: "agent" | "model"): boolean => {
  if (!ref.current) return false;
  ref.current.open(at);
  return true;
};
