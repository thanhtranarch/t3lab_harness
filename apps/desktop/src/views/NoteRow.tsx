import type { ReactNode } from "react";

/**
 * One muted line with an icon (CX05): the one style of every note in the thread (handoff, team
 * note, fallback, compaction, "delegated by"). No border, no card.
 */
export function NoteRow({ icon, children, className }: { icon: string; children: ReactNode; className?: string }) {
  return (
    <div className={`note-row${className ? ` ${className}` : ""}`} role="note">
      <i className={`codicon codicon-${icon}`} aria-hidden="true" />
      <span className="note-row-text">{children}</span>
    </div>
  );
}
