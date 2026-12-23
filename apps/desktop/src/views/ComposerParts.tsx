import type { DrawingRef, AgentMentionSuggestion, AttachableMention, MessageAttachment, Skill, TeamMentionSuggestion } from "@t3lab/protocol";
import { inShell } from "../core/secrets";
import { COMMANDS, COMMAND_GROUP_LABEL, chipMeta, fmtBytes, limitNote, type DraftAttachment, type SlashCommand } from "../core/composer";
import { fmtTokens } from "../core/context";
import { Fragment } from "react";
import type { MessageKey } from "../i18n";
import { useT } from "../i18n";
import { Glyph, T3Icon } from "./T3Icon";
import { DOT } from "./Dots";

/** The codicon of a file format: PDFs, Excel workbooks (a table) and the rest. */
const formatIcon = (format: string | undefined) => (format === "pdf" ? "file-pdf" : format === "xlsx" ? "table" : "file");
const iconOf = (a: Pick<MessageAttachment, "kind" | "format" | "origin"> | undefined) =>
  !a ? "file" : a.kind === "knowledge" ? "book" : a.origin === "search" ? "search" : a.origin === "skill" ? "wand" : formatIcon(a.format);

/** Chips of the draft: name, size and estimated tokens, or why the Core refused it. */
export function DraftChips({ items, onRemove, pasted, onInline }: { items: DraftAttachment[]; onRemove: (key: string) => void; pasted?: ReadonlySet<string>; onInline?: (key: string) => void }) {
  const t = useT();
  if (!items.length) return null;
  const notes = items.flatMap((a) => [...(a.resolved?.note ? [`${a.resolved.name}: ${a.resolved.note}`] : []), ...[limitNote(a.resolved, fmtTokens)].filter((x): x is string => !!x)]);
  return (
    <div className="chips chips--draft">
      <ul className="chip-list" aria-label={t("composer.attachments")}>
        {items.map((a) => {
          const name = a.resolved?.name ?? (a.ref.kind === "file" ? a.ref.path.split("/").pop() : a.ref.kind === "text" ? a.ref.name : a.ref.kind === "skill" ? a.ref.id.split(":").pop() : t("composer.knowledgeDoc"));
          return (
            <li key={a.key} className={`t3-chip att-chip${a.error ? " att-chip--err" : ""}`} title={a.error ?? (pasted?.has(a.key) && a.ref.kind === "text" ? a.ref.text.slice(0, 600) : a.resolved?.path ?? name)}>
              <Glyph name={iconOf(a.resolved)} />
              <span className="att-chip-name">{name}</span>
              <span className="t3-data t3-faint">{a.error ? t("chat.notAttached") : chipMeta(a.resolved, fmtTokens)}</span>
              {pasted?.has(a.key) && onInline && (
                <button className="att-chip-x" title={t("clip.asText")} aria-label={t("clip.asText")} onClick={() => onInline(a.key)}>
                  <i className="codicon codicon-whole-word" aria-hidden="true" />
                </button>
              )}
              <button className="att-chip-x" title={t("composer.removeName", { name: name ?? "" })} aria-label={t("composer.removeName", { name: name ?? "" })} onClick={() => onRemove(a.key)}>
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
  const t = useT();
  return (
    <ul className="chip-list chip-list--end" aria-label={t("composer.attached")}>
      {items.map((a, i) => {
        const ref = a.refs?.[0];
        return (
          <li key={`${a.name}:${i}`} className="t3-chip att-chip" title={a.note ?? a.path ?? a.name}>
            <Glyph name={iconOf(a)} />
            <span className="att-chip-name">{a.name}</span>
            <span className="t3-data t3-faint">{chipMeta(a, fmtTokens)}</span>
            {ref && a.kind !== "text" && (
              <button className="att-chip-x" title={t("composer.openInDrawings", { name: a.name })} aria-label={t("composer.openInDrawings", { name: a.name })} onClick={() => onOpenRef(ref)}>
                <i className="codicon codicon-go-to-file" aria-hidden="true" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export type MenuItem = { kind: "command"; command: SlashCommand } | { kind: "mention"; s: AttachableMention } | { kind: "member"; s: AgentMentionSuggestion } | { kind: "team"; s: TeamMentionSuggestion } | { kind: "skill"; skill: Skill };

const GROUP_LABEL = { file: "tchat.groupFiles", knowledge: "tchat.groupKnowledge", agent: "tchat.groupAgents", team: "tchat.groupTeams" } as const;
/** The group of an `@` row, for its heading; undefined for a command or a skill. */
const groupOf = (it: MenuItem) => (it.kind === "mention" ? it.s.kind : it.kind === "member" ? "agent" : it.kind === "team" ? "team" : undefined);

const SOURCE: Record<Skill["source"], MessageKey> = { project: "composer.srcProject", user: "composer.srcMine", "built-in": "composer.srcBuiltIn" };

/** The arguments of a picked skill, filled in before it is attached. */
export function SkillForm({ skill, args, missing, onChange, onInsert, onCancel }: { skill: Skill; args: Record<string, string>; missing: string[]; onChange: (a: Record<string, string>) => void; onInsert: () => void; onCancel: () => void }) {
  const t = useT();
  return (
    <form className="t3-card skill-form" aria-label={t("composer.argsOf", { name: skill.name })} onSubmit={(e) => { e.preventDefault(); if (!missing.length) onInsert(); }}>
      <div className="chelp-head">
        <T3Icon name="skills" />
        <span className="t3-label">{skill.name}</span>
        <span className="t3-faint hint">{skill.description}</span>
        <span className="grow" />
        <button type="button" className="t3-icon-btn" title={t("common.close")} onClick={onCancel}><i className="codicon codicon-close" aria-hidden="true" /></button>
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
        <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={missing.length > 0}>{t("composer.attachSkill")}</button>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
        {missing.length > 0 && <span className="t3-faint hint">{t("composer.fillIn", { names: missing.join(", ") })}</span>}
      </div>
    </form>
  );
}

/** The `/` and `@` list above the composer. Keyboard first: the textarea keeps the focus. */
export function ComposerMenu({ id, items, index, empty, onPick, onHover }: { id: string; items: MenuItem[]; index: number; empty?: string; onPick: (i: number) => void; onHover: (i: number) => void }) {
  const t = useT();
  // Headings only when the list holds more than one group of `@` rows (files and knowledge alone look as they did).
  const headings = new Set(items.map(groupOf).filter(Boolean)).size > 1 && items.some((x) => x.kind === "member" || x.kind === "team");
  // Commands in three groups (CX07): Chat, Agents, Work; headings when the list holds more than one.
  const cmdGroup = (it: MenuItem | undefined) => (it?.kind === "command" ? it.command.group : undefined);
  const cmdHeadings = new Set(items.map(cmdGroup).filter(Boolean)).size > 1;
  return (
    <div className="cmenu" role="listbox" id={id} aria-label={items[0]?.kind === "command" ? t("composer.commands") : items[0]?.kind === "skill" ? t("composer.skills") : t(items.some((x) => x.kind === "member" || x.kind === "team") ? "tchat.menuLabel" : "composer.filesDocs")}>
      {items.length === 0 && empty && <p className="t3-faint cmenu-empty">{empty}</p>}
      {items.map((it, i) => (
        <Fragment key={it.kind === "command" ? it.command.name : it.kind === "skill" ? `s:${it.skill.id}` : it.kind === "member" ? `a:${it.s.agentId}` : it.kind === "team" ? `t:${it.s.teamId}` : it.s.kind === "file" ? `f:${it.s.path}` : `k:${it.s.documentId}`}>
        {headings && groupOf(it) && groupOf(it) !== (i > 0 ? groupOf(items[i - 1]!) : undefined) && <div className="cmenu-group" role="presentation">{t(GROUP_LABEL[groupOf(it)!])}</div>}
        {cmdHeadings && cmdGroup(it) && cmdGroup(it) !== cmdGroup(items[i - 1]) && <div className="cmenu-group" role="presentation">{t(COMMAND_GROUP_LABEL[cmdGroup(it)!])}</div>}
        <div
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
              <T3Icon name="skills" />
              <span className="t3-data cmenu-name">${it.skill.slug}</span>
              <span className="t3-muted cmenu-sum">{it.skill.name}{it.skill.description ? ` — ${it.skill.description}` : ""}</span>
              <span className="grow" />
              <span className="t3-data t3-faint">{t(SOURCE[it.skill.source])}{it.skill.arguments.length ? `${DOT}${t("composer.args", { count: it.skill.arguments.length })}` : ""}</span>
            </>
          ) : it.kind === "member" ? (
            <>
              <i className="codicon codicon-account" aria-hidden="true" />
              <span className="cmenu-name">{it.s.name}</span>
              {it.s.role && <span className="t3-faint cmenu-path">{it.s.role}</span>}
              <span className="grow" />
              {!it.s.ready && <span className="t3-data t3-faint">{t("tchat.mentionNotReady")}</span>}
            </>
          ) : it.kind === "team" ? (
            <>
              <T3Icon name="team" />
              <span className="cmenu-name">{it.s.name}</span>
              <span className="t3-faint cmenu-path">{it.s.usable ? t("tchat.teamLeadLine", { name: it.s.leadName }) : t("tchat.mentionNotReady")}</span>
              <span className="grow" />
              <span className="t3-data t3-faint">{t("tchat.teamMembers", { count: it.s.members })}</span>
            </>
          ) : it.kind === "command" ? (
            <>
              <span className="t3-data cmenu-name">/{it.command.name}</span>
              {it.command.arg && <span className="t3-data t3-faint">{it.command.arg}</span>}
              <span className="t3-muted cmenu-sum">{t(it.command.summary)}</span>
            </>
          ) : (
            <>
              <Glyph name={it.s.kind === "knowledge" ? "book" : formatIcon(it.s.format)} />
              <span className="cmenu-name">{it.s.name}</span>
              <span className="t3-faint cmenu-path">{it.s.kind === "knowledge" ? it.s.kbName : it.s.path.includes("/") ? it.s.path.slice(0, it.s.path.lastIndexOf("/")) : ""}</span>
              <span className="grow" />
              <span className="t3-data t3-faint">{it.s.kind === "knowledge" ? t("app.railKnowledge") : it.s.size !== undefined ? fmtBytes(it.s.size) : ""}</span>
            </>
          )}
        </div>
        </Fragment>
      ))}
    </div>
  );
}

/** The chat's keys (roadmap/w-chat-ux.md W.2.4): the label as typed, then its text in the catalogue. */
const CHAT_KEYS: readonly [string, MessageKey][] = [
  ["Enter / Shift+Enter", "composer.keySend"],
  ["Ctrl+K", "composer.keyQuick"],
  ["Ctrl+B", "composer.keyPanel"],
  ["Ctrl+N", "composer.keyNewChat"],
  ["Ctrl+.", "composer.keyStop"],
  ["Ctrl+/", "composer.keyHelp"],
  ["Ctrl+Shift+A", "composer.keyAgents"],
  ["Alt+↑", "composer.keyEditLast"],
  ["A / D", "composer.keyApproval"],
];

/** Keys a browser keeps for itself (its tabs), listed only in the desktop app. */
const SHELL_KEYS: readonly [string, MessageKey][] = [["Ctrl+1…9", "composer.keyViews"]];

/** /help: the commands and the composer keys. */
export function ComposerHelp({ onClose, commands = COMMANDS }: { onClose: () => void; commands?: readonly SlashCommand[] }) {
  const t = useT();
  return (
    <section className="t3-card chelp" aria-label={t("composer.help")}>
      <div className="chelp-head">
        <span className="t3-label">{t("composer.commands")}</span>
        <span className="grow" />
        <button className="t3-icon-btn" title={t("common.close")} onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      <dl className="chelp-list">
        {commands.map((c) => (
          <div key={c.name}>
            <dt className="t3-data">/{c.name}{c.arg ? ` ${c.arg}` : ""}</dt>
            <dd className="t3-muted">{t(c.summary)}</dd>
          </div>
        ))}
        <div>
          <dt className="t3-data">@</dt>
          <dd className="t3-muted">{t("composer.helpMention")}</dd>
        </div>
        <div>
          <dt className="t3-data">$</dt>
          <dd className="t3-muted">{t("composer.helpSkill")}</dd>
        </div>
      </dl>
      <dl className="chelp-list">
        {[...CHAT_KEYS, ...(inShell() ? SHELL_KEYS : [])].map(([keys, text]) => (
          <div key={keys}>
            <dt className="t3-data">{keys}</dt>
            <dd className="t3-muted">{t(text)}</dd>
          </div>
        ))}
      </dl>
      <p className="t3-faint hint">{t("composer.helpKeys")}</p>
    </section>
  );
}
