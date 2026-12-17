import { useT } from "../i18n";
import { ITEMS, PlusMenuItems, onMenuKeys, useMenu, type PlusItem } from "./ComposerFoot";

/** One action of an answer's "…" menu (CX05): Details, Remember this, Draft skill, Save run, votes. */
export interface AnswerMenuItem {
  key: string;
  icon: string;
  label: string;
  title?: string;
  /** Set for a toggle (Details open, a vote given): shown as a check. */
  checked?: boolean;
  act: () => void;
}

/** The answer's "…" button: every action but Copy, in one menu, so hover shows two controls (W.2.1). */
export function AnswerMenu({ items }: { items: AnswerMenuItem[] }) {
  const t = useT();
  const m = useMenu((el) => el.querySelector<HTMLElement>(ITEMS));
  const rows: PlusItem[] = items.map((it) => ({ key: it.key, kind: it.checked === undefined ? "item" : "check", icon: it.icon, label: it.label, ...(it.title ? { title: it.title } : {}), ...(it.checked !== undefined ? { checked: it.checked } : {}), act: it.act }));
  return (
    <span className="foot-menu answer-menu">
      <button ref={m.button} type="button" className="t3-btn t3-btn--sm t3-btn--ghost answer-more" aria-haspopup="menu" aria-expanded={!!m.open}
        aria-label={t("msg.moreActions")} title={t("msg.moreActions")} onClick={() => m.setOpen((o) => (o ? false : {}))}>
        <i className="codicon codicon-ellipsis" aria-hidden="true" />
      </button>
      {m.open && (
        <div ref={m.box} className="crumb-pop foot-pop answer-pop" role="menu" aria-label={t("msg.moreActions")} onKeyDown={(e) => onMenuKeys(e, m.box.current, m.close)}>
          <PlusMenuItems items={rows} onDone={() => m.close()} />
        </div>
      )}
    </span>
  );
}
