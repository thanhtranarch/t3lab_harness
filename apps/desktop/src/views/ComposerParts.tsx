import type { DrawingRef, MentionSuggestion, MessageAttachment, Skill } from "@t3lab/protocol";
import { COMMANDS, chipMeta, fmtBytes, limitNote, type DraftAttachment, type SlashCommand } from "../core/composer";
import { fmtTokens } from "../core/context";

const iconOf = (a: Pick<MessageAttachment, "kind" | "format" | "origin"> | undefined) =>
  !a ? "file" : a.kind === "knowledge" ? "book" : a.origin === "search" ? "search" : a.origin === "skill" ? "wand" : a.format === "pdf" ? "file-pdf" : "file";

/** Chips of the draft: name, size and estimated tokens, or why the Core refused it. */
export function DraftChips({ items, onRemove }: { items: DraftAttachment[]; onRemove: (key: string) => void }) {
  if (!items.length) return null;
  const notes = items.flatMap((a) => [...(a.resolved?.note ? [`${a.resolved.name}: ${a.resolved.note}`] : []), ...[limitNote(a.resolved, fmtTokens)].filter((x): x is string => !!x)]);
  return (
    <div className="chips chips--draft">
      <ul className="chip-list" aria-label="Attachments">
        {items.map((a) => {
          const name = a.resolved?.name ?? (a.ref.kind === "file" ? a.ref.path.split("/").pop() : a.ref.kind === "text" ? a.ref.name : a.ref.kind === "skill" ? a.ref.id.split(":").pop() : "Knowledge document");
          return (
            <li key={a.key} className={`t3-chip att-chip${a.error ? " att-chip--err" : ""}`} title={a.error ?? a.resolved?.path ?? name}>
              <i className={`codicon codicon-${iconOf(a.resolved)}`} aria-hidden="true" />
              <span className="att-chip-name">{name}</span>
              <span className="t3-data t3-faint">{a.error ? "Not attached" : chipMeta(a.resolved, fmtTokens)}</span>
              <button className="att-chip-x" title={`Remove ${name}`} aria-label={`Remove ${name}`} onClick={() => onRemove(a.key)}>
                <i className="codicon codicon-close" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      {items.filter((a) => a.error).map((a) => <p key={a.key} className="hint err" role="alert">{a.error}</p>)}
      {notes.map((n) => <p key={n} className="t3-faint hint">{n}</p>)}
    </div>
  );
}

/** What a sent message carried: one chip per attachment, and open-sheet buttons for PDFs. */
export function MessageChips({ items, onOpenRef }: { items: MessageAttachment[]; onOpenRef: (r: DrawingRef) => void }) {
  return (
    <ul className="chip-list chip-list--end" aria-label="Attached">
      {items.map((a, i) => {
        const ref = a.refs?.[0];
        return (
          <li key={`${a.name}:${i}`} className="t3-chip att-chip" title={a.note ?? a.path ?? a.name}>
            <i className={`codicon codicon-${iconOf(a)}`} aria-hidden="true" />
            <span className="att-chip-name">{a.name}</span>
            <span className="t3-data t3-faint">{chipMeta(a, fmtTokens)}</span>
            {ref && a.kind !== "text" && (
              <button className="att-chip-x" title={`Open ${a.name} in Drawings`} aria-label={`Open ${a.name} in Drawings`} onClick={() => onOpenRef(ref)}>
                <i className="codicon codicon-go-to-file" aria-hidden="true" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export type MenuItem = { kind: "command"; command: SlashCommand } | { kind: "mention"; s: MentionSuggestion } | { kind: "skill"; skill: Skill };

const SOURCE: Record<Skill["source"], string> = { project: "Project", user: "Mine", "built-in": "Built-in" };

/** The arguments of a picked skill, filled in before it is attached. */
export function SkillForm({ skill, args, missing, onChange, onInsert, onCancel }: { skill: Skill; args: Record<string, string>; missing: string[]; onChange: (a: Record<string, string>) => void; onInsert: () => void; onCancel: () => void }) {
  return (
    <form className="t3-card skill-form" aria-label={`Arguments of ${skill.name}`} onSubmit={(e) => { e.preventDefault(); if (!missing.length) onInsert(); }}>
      <div className="chelp-head">
        <i className="codicon codicon-wand" aria-hidden="true" />
        <span className="t3-label">{skill.name}</span>
        <span className="t3-faint hint">{skill.description}</span>
        <span className="grow" />
        <button type="button" className="t3-icon-btn" title="Close" onClick={onCancel}><i className="codicon codicon-close" aria-hidden="true" /></button>
      </div>
      <div className="skill-args">
        {skill.arguments.map((a, i) => (
          <label key={a.name} className="t3-field">
            <span className="t3-data">{a.name}{a.required ? " *" : ""}</span>
            <input className="t3-input" autoFocus={i === 0} value={args[a.name] ?? ""} placeholder={a.description ?? ""} onChange={(e) => onChange({ ...args, [a.name]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="row-actions">
        <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={missing.length > 0}>Attach skill</button>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>Cancel</button>
        {missing.length > 0 && <span className="t3-faint hint">Fill in {missing.join(", ")}.</span>}
      </div>
    </form>
  );
}

/** The `/` and `@` list above the composer. Keyboard first: the textarea keeps the focus. */
export function ComposerMenu({ id, items, index, empty, onPick, onHover }: { id: string; items: MenuItem[]; index: number; empty?: string; onPick: (i: number) => void; onHover: (i: number) => void }) {
  return (
    <div className="cmenu" role="listbox" id={id} aria-label={items[0]?.kind === "command" ? "Commands" : items[0]?.kind === "skill" ? "Skills" : "Files and documents"}>
      {items.length === 0 && empty && <p className="t3-faint cmenu-empty">{empty}</p>}
      {items.map((it, i) => (
        <div
          key={it.kind === "command" ? it.command.name : it.kind === "skill" ? `s:${it.skill.id}` : it.s.kind === "file" ? `f:${it.s.path}` : `k:${it.s.documentId}`}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === index}
          className="cmenu-row"
          onMouseDown={(e) => {
            e.preventDefault(); // keep the focus in the textarea
            onPick(i);
          }}
          onMouseEnter={() => onHover(i)}
        >
          {it.kind === "skill" ? (
            <>
              <i className="codicon codicon-wand" aria-hidden="true" />
              <span className="t3-data cmenu-name">${it.skill.slug}</span>
              <span className="t3-muted cmenu-sum">{it.skill.name}{it.skill.description ? ` — ${it.skill.description}` : ""}</span>
              <span className="grow" />
              <span className="t3-data t3-faint">{SOURCE[it.skill.source]}{it.skill.arguments.length ? ` · ${it.skill.arguments.length} arg${it.skill.arguments.length > 1 ? "s" : ""}` : ""}</span>
            </>
          ) : it.kind === "command" ? (
            <>
              <span className="t3-data cmenu-name">/{it.command.name}</span>
              {it.command.arg && <span className="t3-data t3-faint">{it.command.arg}</span>}
              <span className="t3-muted cmenu-sum">{it.command.summary}</span>
            </>
          ) : (
            <>
              <i className={`codicon codicon-${it.s.kind === "knowledge" ? "book" : it.s.format === "pdf" ? "file-pdf" : "file"}`} aria-hidden="true" />
              <span className="cmenu-name">{it.s.name}</span>
              <span className="t3-faint cmenu-path">{it.s.kind === "knowledge" ? it.s.kbName : it.s.path.includes("/") ? it.s.path.slice(0, it.s.path.lastIndexOf("/")) : ""}</span>
              <span className="grow" />
              <span className="t3-data t3-faint">{it.s.kind === "knowledge" ? "Knowledge" : it.s.size !== undefined ? fmtBytes(it.s.size) : ""}</span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

/** /help: the commands and the composer keys. */
export function ComposerHelp({ onClose }: { onClose: () => void }) {
  return (
    <section className="t3-card chelp" aria-label="Composer help">
      <div className="chelp-head">
        <span className="t3-label">Commands</span>
        <span className="grow" />
        <button className="t3-icon-btn" title="Close" onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      <dl className="chelp-list">
        {COMMANDS.map((c) => (
          <div key={c.name}>
            <dt className="t3-data">/{c.name}{c.arg ? ` ${c.arg}` : ""}</dt>
            <dd className="t3-muted">{c.summary}</dd>
          </div>
        ))}
        <div>
          <dt className="t3-data">@</dt>
          <dd className="t3-muted">Mention a project file or knowledge document. Its text (or a reference) goes with the message.</dd>
        </div>
        <div>
          <dt className="t3-data">$</dt>
          <dd className="t3-muted">Pick a skill: its instructions, with the arguments filled in, go with the message (see the Skills view).</dd>
        </div>
      </dl>
      <p className="t3-faint hint">Type / at the start of the message for commands. Arrow keys move, Enter or Tab picks, Esc closes. Drop PDFs, text files or images on the composer to attach them.</p>
    </section>
  );
}
