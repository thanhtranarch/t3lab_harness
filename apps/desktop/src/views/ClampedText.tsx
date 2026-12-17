import { useState } from "react";
import { useT } from "../i18n";

/** Lines a long output shows before "Show all" (W.2.3). */
export const CLAMP_LINES = 12;

/** The first `max` lines of a text and how many there are; `cut` is false when it fits. */
export function clampLines(text: string, max = CLAMP_LINES): { shown: string; total: number; cut: boolean } {
  const lines = text.split("\n");
  // A trailing newline is not a line of its own.
  const total = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  if (total <= max) return { shown: text, total, cut: false };
  return { shown: lines.slice(0, max).join("\n"), total, cut: true };
}

/**
 * Long tool output (a script result, raw JSON): 12 lines, then "Show all (n lines)" (CX05). The
 * whole text is one click away; nothing is lost.
 */
export function ClampedText({ text, className, max = CLAMP_LINES }: { text: string; className?: string; max?: number }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const c = clampLines(text, max);
  return (
    <div className="clamped">
      <pre className={className}>{all || !c.cut ? text : c.shown}</pre>
      {c.cut && (
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost clamp-btn" aria-expanded={all} onClick={() => setAll((x) => !x)}>
          {all ? t("msg.showLess") : t("msg.showAll", { count: c.total })}
        </button>
      )}
    </div>
  );
}
