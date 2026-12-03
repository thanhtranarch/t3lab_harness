import { useEffect, useRef, useState } from "react";
import { copyRows, copyText } from "../core/clipboard";
import { useT } from "../i18n";

/**
 * A Copy button with a short "Copied" state. `text` copies plain text; `rows` copies a table as
 * cells (pastes into Excel) with an HTML table for rich editors.
 */
export function CopyButton({ text, rows, label, className = "" }: { text?: string; rows?: string[][]; label?: string; className?: string }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    const p = rows ? copyRows(rows) : copyText(text ?? "");
    p.then(() => setState("done"), () => setState("failed")).finally(() => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState("idle"), 1500);
    });
  };
  const name = label ?? t("common.copy");
  return (
    <button type="button" className={`t3-btn t3-btn--sm t3-btn--ghost copy-btn ${className}`} onClick={copy} aria-live="polite">
      <i className={`codicon codicon-${state === "done" ? "check" : "copy"}`} aria-hidden="true" />
      {state === "done" ? t("common.copied") : state === "failed" ? t("clip.failed") : name}
    </button>
  );
}
