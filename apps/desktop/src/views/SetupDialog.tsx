import { useEffect, useId, useRef, type ReactNode } from "react";
import { useT } from "../i18n";

/**
 * The popup a design-app row opens when one button is not enough: only what is still needed
 * (a command to run, an ID to enter), never the row's whole story. Escape and the close button
 * drop it; the row stays as it was.
 */
export function SetupDialog({ title, onClose, foot, children }: { title: string; onClose: () => void; foot: ReactNode; children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open && typeof d.showModal === "function") d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="proj-dialog setup-dialog" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="proj-dialog-form">
        <div className="proj-dialog-head">
          <h2 id={titleId} className="t3-title">{title}</h2>
          <button type="button" className="t3-icon-btn" aria-label={t("common.close")} onClick={onClose}>
            <i className="codicon codicon-close" aria-hidden="true" />
          </button>
        </div>
        <div className="proj-dialog-body">{children}</div>
        <div className="proj-dialog-foot">{foot}</div>
      </div>
    </dialog>
  );
}
