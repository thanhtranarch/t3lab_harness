/**
 * The agent bar (CX11, roadmap/w-chat-ux.md W.4.2): next to the chat's agent chip, up to three more
 * agents, "+ agent", the mode switch (Ask each, Compare, Lead decides, Pipeline) once there are two or
 * more, the "Can edit" mark and the cost before send. CX16: a note when two different local models are
 * picked, with "Use one model for all".
 */
import { MULTI_MODES, type AgentDescriptor, type MultiMode } from "@t3lab/protocol";
import { type KeyboardEvent } from "react";
import { addable, costFactor, editors, type AgentBarState, type BarAgent } from "../core/agentBar";
import { MULTI_MODE_KEY } from "../core/thread";
import { useT } from "../i18n";
import { ITEMS, PlusMenuItems, onMenuKeys, useMenu } from "./ComposerFoot";

export interface AgentBarProps {
  /** The chat's agent (the first chip, picked with the agent chip as today). */
  primary: BarAgent & { label: string };
  bar: AgentBarState;
  /** Every agent the chat knows (names), and the ones that can answer now (the "+ agent" menu). */
  agents: readonly AgentDescriptor[];
  max: number;
  /** The chat's model, for the Assistant added on the chat's model. */
  chatModel?: { accountId: string; model: string } | undefined;
  /** Two different local models are picked (QCX7): the note and its button. */
  localMix?: boolean;
  /** Several chips on one local model: they run one after another. */
  localQueued?: boolean;
  onChange: (bar: AgentBarState) => void;
  onOneModel?: () => void;
  /** Shown with one chip too (the phone's sheet, CX17); in the PC foot the first "+" is in the + menu. */
  always?: boolean;
}

const MODE_HINT: Record<MultiMode, "lanes.modeEachHint" | "lanes.modeCompareHint" | "lanes.modeLeadHint" | "lanes.modePipelineHint"> = {
  each: "lanes.modeEachHint", compare: "lanes.modeCompareHint", lead: "lanes.modeLeadHint", pipeline: "lanes.modePipelineHint",
};

export function AgentBar(p: AgentBarProps) {
  const t = useT();
  const m = useMenu((el) => el.querySelector<HTMLElement>(ITEMS));
  const n = 1 + p.bar.extra.length;
  const can = editors(p.primary, p.bar);
  const name = (id: string) => p.agents.find((a) => a.id === id)?.name ?? id;
  const offer = addable(p.agents, p.primary.agentId, p.bar);
  const full = n >= p.max;
  const set = (bar: AgentBarState) => p.onChange(bar);
  const add = (a: AgentDescriptor) => {
    const model = a.caps.choosesModel && p.chatModel ? p.chatModel : undefined;
    set({ ...p.bar, extra: [...p.bar.extra, { agentId: a.id, ...(model ?? {}) }] });
  };
  const remove = (id: string) => {
    const extra = p.bar.extra.filter((a) => a.agentId !== id);
    const { editor, ...rest } = p.bar;
    set(editor === id ? { ...rest, extra } : { ...p.bar, extra });
  };
  const mark = (id: string) => {
    const { editor, ...rest } = p.bar;
    set(editor === id ? rest : { ...p.bar, editor: id });
  };
  // One chip: the chat works as today and the foot keeps its three controls (CX03); "+" adds the second.
  if (p.bar.extra.length === 0 && !p.always) return null;
  const onModeKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = MULTI_MODES.indexOf(p.bar.mode);
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? MULTI_MODES[(i + 1) % MULTI_MODES.length] : e.key === "ArrowLeft" || e.key === "ArrowUp" ? MULTI_MODES[(i + MULTI_MODES.length - 1) % MULTI_MODES.length] : undefined;
    if (!next) return;
    e.preventDefault();
    set({ ...p.bar, mode: next });
    (e.currentTarget.querySelector(`[data-mode="${next}"]`) as HTMLElement | null)?.focus();
  };
  const editMark = (id: string, label: string) => n > 1 && p.bar.mode !== "compare" && (
    <button type="button" className={`t3-icon-btn agent-chip-edit${can.has(id) ? " agent-chip-edit--on" : ""}`} aria-pressed={can.has(id)}
      title={can.has(id) ? t("lanes.canEditTitle", { name: label }) : t("lanes.readOnlyTitle", { name: label })} aria-label={t("lanes.canEditFor", { name: label })} onClick={() => mark(id)}>
      <i className={`codicon codicon-${can.has(id) ? "edit" : "eye"}`} aria-hidden="true" />
    </button>
  );
  return (
    <div className="agent-bar" role="group" aria-label={t("lanes.bar")}>
      {n > 1 && editMark(p.primary.agentId, p.primary.label)}
      {p.bar.extra.map((a) => {
        const label = name(a.agentId);
        return (
          <span key={a.agentId} className={`t3-chip opt-chip agent-chip${a.once ? " agent-chip--once" : ""}`} title={a.once ? t("lanes.onceTitle") : undefined}>
            {editMark(a.agentId, label)}
            <span className="agent-chip-name">{label}</span>
            {a.model && <span className="t3-faint t3-data agent-chip-model">{a.model}</span>}
            <button type="button" className="opt-chip-x" aria-label={t("lanes.removeAgent", { name: label })} title={t("lanes.removeAgent", { name: label })} onClick={() => remove(a.agentId)}>
              <i className="codicon codicon-close" aria-hidden="true" />
            </button>
          </span>
        );
      })}
      <span className="foot-menu agent-bar-add">
        <button ref={m.button} type="button" className="t3-btn t3-btn--sm t3-btn--ghost" aria-haspopup="menu" aria-expanded={!!m.open}
          disabled={full || offer.length === 0} title={full ? t("lanes.full", { count: p.max }) : t("lanes.addTitle")} onClick={() => m.setOpen((o) => (o ? false : {}))}>
          <i className="codicon codicon-add" aria-hidden="true" /> {t("lanes.add")}
        </button>
        {m.open && (
          <div ref={m.box} className="crumb-pop foot-pop agent-bar-menu" role="menu" aria-label={t("lanes.addTitle")} onKeyDown={(e) => onMenuKeys(e, m.box.current, m.close)}>
            <PlusMenuItems items={offer.map((a) => ({ key: a.id, kind: "item" as const, icon: a.caps.choosesModel ? "sparkle" : "hubot", label: a.name, act: () => add(a) }))} onDone={() => m.close(true)} />
          </div>
        )}
      </span>
      {n > 1 && (
        <>
          <div className="agent-bar-modes" role="radiogroup" aria-label={t("lanes.mode")} onKeyDown={onModeKeys}>
            {MULTI_MODES.map((m) => (
              <button key={m} type="button" role="radio" data-mode={m} aria-checked={p.bar.mode === m} tabIndex={p.bar.mode === m ? 0 : -1}
                className={`agent-bar-mode${p.bar.mode === m ? " agent-bar-mode--on" : ""}`} title={t(MODE_HINT[m])} onClick={() => set({ ...p.bar, mode: m })}>
                {t(MULTI_MODE_KEY[m])}
              </button>
            ))}
          </div>
          <span className="t3-faint t3-data agent-bar-cost" title={t("lanes.costTitle")}>{t("lanes.cost", { count: costFactor(p.bar) })}{p.localQueued ? `, ${t("lanes.inOrder")}` : ""}</span>
        </>
      )}
      {p.localMix && (
        <p className="hint agent-bar-note" role="note">
          {t("lanes.localMix")}
          {p.onOneModel && <button type="button" className="t3-btn t3-btn--sm" onClick={p.onOneModel}>{t("lanes.oneModel")}</button>}
        </p>
      )}
    </div>
  );
}
