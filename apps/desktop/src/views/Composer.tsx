import type { AgentTeamInfo, AttachableMention, AttachmentRef, MentionSuggestion, Skill, TeamChatStatus } from "@t3lab/protocol";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useReducer, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { applyPick, closedMenu, detectTrigger, filterCommands, filterSkills, mentionAction, mentionKinds, mentionRows, menuKey, menuReducer, parseCommand, skillArgs, skillRef, type SlashCommand } from "../core/composer";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { ComposerMenu, type MenuItem } from "./ComposerParts";
import { NoFolderButton } from "./ProjectBar";

/** What ChatView asks of the composer: where the caret is, and to put it somewhere. */
export interface ComposerHandle {
  focus(): void;
  focusAt(pos: number): void;
  caret(): number;
}

export interface ComposerProps {
  text: string;
  setText(text: string): void;
  /** The first letters on the new-chat screen (the agent warms while the rest is typed). */
  onFirstLetters?(): void;
  placeholder: string;
  cli: boolean;
  commands: readonly SlashCommand[];
  skills: Skill[];
  /** `/` or `$` opened: the skills are read. */
  loadSkills(): void;
  projectId: string | undefined;
  hasFolder: boolean;
  inTeamChat: boolean;
  teamStatus: Pick<TeamChatStatus, "members" | "leadAgentId"> | undefined;
  teamsOn: boolean;
  showHelp: boolean;
  setShowHelp(open: boolean): void;
  runCommand(command: SlashCommand, arg: string): void;
  send(): void;
  addAttachment(ref: AttachmentRef): void;
  joinTeam(team: { id: string; name: string }): void;
  /** An agent picked with `@` outside a team chat (CX07): it joins the agent bar for this message. */
  addAgent?(agentId: string, name: string): void;
  openSkillForm(skill: Skill, args: Record<string, string>): void;
  note(text: string, error?: boolean): void;
  onPaste(e: ClipboardEvent<HTMLTextAreaElement>): void;
  /** Above the text box, inside it: chips, images, the queue, notes. */
  chips?: ReactNode;
  /** The foot row: "+", Agent · model, options, the mode chip, Send. */
  foot: ReactNode;
}

/**
 * The text box and its `/`, `@` and `$` menus (CX02): it owns the caret, the open menu and the
 * suggestions, so typing changes this part only. The draft text stays in the app state (one per
 * chat); ChatView sends it.
 */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(p, ref) {
  const t = useT();
  const core = useCore();
  const prompt = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [menu, menuDo] = useReducer(menuReducer, closedMenu);
  /** The text at which the user pressed Esc: the list stays closed until the text changes. */
  const [dismissed, setDismissed] = useState<string>();
  const [suggestions, setSuggestions] = useState<MentionSuggestion[]>([]);
  /** The query the suggestions are for, so "no match" shows only after the answer. */
  const [suggestLoaded, setSuggestLoaded] = useState<string>();
  const { text, setText, commands, skills, teamStatus, teamsOn } = p;
  const trigger = dismissed === text ? undefined : detectTrigger(text, caret);

  const focusAt = (pos: number) =>
    requestAnimationFrame(() => {
      prompt.current?.focus();
      prompt.current?.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  useImperativeHandle(ref, () => ({ focus: () => prompt.current?.focus({ preventScroll: true }), focusAt, caret: () => caret }));

  // Outside a team chat an `@` agent joins the agent bar (CX07); a team chat names its members.
  const agentsHere = !!p.addAgent && !p.inTeamChat;
  const menuItems: MenuItem[] = useMemo(
    () =>
      // `/`: the built-in commands, then the skills (Claude Code's way of starting a skill).
      trigger?.kind === "slash" ? [...filterCommands(trigger.query, commands).map((command) => ({ kind: "command" as const, command })), ...filterSkills(trigger.query, skills).map((skill) => ({ kind: "skill" as const, skill }))]
      : trigger?.kind === "mention" ? mentionRows(suggestions, agentsHere ? undefined : teamStatus, agentsHere).flatMap((s): MenuItem[] => (s.kind === "agent" ? [{ kind: "member", s }] : s.kind === "team" ? (teamsOn ? [{ kind: "team", s }] : []) : [{ kind: "mention", s }]))
      : trigger?.kind === "skill" ? filterSkills(trigger.query, skills).map((skill) => ({ kind: "skill" as const, skill }))
      : [],
    [trigger?.kind, trigger?.query, suggestions, skills, commands, teamStatus, teamsOn, agentsHere],
  );
  useEffect(() => {
    menuDo(trigger ? { type: "show", count: menuItems.length } : { type: "hide" });
  }, [trigger?.kind, menuItems.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The `$` picker: the project's, the user's and the built-in skills, read when it opens.
  const skillOpen = trigger?.kind === "skill" || trigger?.kind === "slash";
  const loadSkills = p.loadSkills;
  useEffect(() => {
    if (skillOpen) loadSkills();
  }, [skillOpen, loadSkills]);

  // The `@` picker asks the Core: project files (files tool rules), knowledge documents, and agents.
  const mentionQuery = trigger?.kind === "mention" ? trigger.query : undefined;
  const { projectId, inTeamChat } = p;
  useEffect(() => {
    if (mentionQuery === undefined || !projectId) return setSuggestions([]);
    let live = true;
    const tm = setTimeout(() => {
      core.call("composer.suggest", { projectId, query: mentionQuery, limit: 12, kinds: mentionKinds(inTeamChat, agentsHere) }).then((s) => live && (setSuggestions(s), setSuggestLoaded(mentionQuery)), () => live && (setSuggestions([]), setSuggestLoaded(mentionQuery)));
    }, 80);
    return () => {
      live = false;
      clearTimeout(tm);
    };
  }, [core, projectId, mentionQuery, inTeamChat, agentsHere]);

  const pick = (i: number) => {
    const it = menuItems[i];
    if (!it || !trigger) return;
    if (it.kind === "command") {
      if (it.command.needsArg || it.command.name === "remember") {
        const r = applyPick(text, trigger, `/${it.command.name} `);
        setText(r.text);
        focusAt(r.caret);
      } else p.runCommand(it.command, "");
      menuDo({ type: "hide" });
      return;
    }
    if (it.kind === "skill") {
      // The `$name` typed is replaced by the skill's block; the text around it stays.
      const r = applyPick(text, trigger, "");
      setText(r.text);
      focusAt(r.caret);
      if (it.skill.arguments.length) p.openSkillForm(it.skill, skillArgs(it.skill));
      else p.addAttachment(skillRef(it.skill, {}));
      menuDo({ type: "hide" });
      return;
    }
    const act = mentionAction(it.s);
    if (act.type === "member" && agentsHere) {
      // Outside a team chat: the `@query` is dropped and the agent joins the bar for this message.
      const r = applyPick(text, trigger, "");
      setText(r.text);
      focusAt(r.caret);
      if (!act.ready) p.note(t("tchat.mentionNotReady", { name: act.name }), true);
      else p.addAgent!(act.agentId, act.name);
    } else if (act.type === "member") {
      // A member is addressed by name; chat.send gets its id as memberId.
      if (!act.ready) p.note(t("tchat.mentionMemberNotReady", { name: act.name }), true);
      else {
        const r = applyPick(text, trigger, `@${act.name.replace(/\s+/g, "-")} `);
        setText(r.text);
        focusAt(r.caret);
      }
    } else if (act.type === "team") {
      // The `@query` is dropped; the team joins the open chat, or starts the new one.
      const r = applyPick(text, trigger, "");
      setText(r.text);
      focusAt(r.caret);
      p.joinTeam({ id: act.teamId, name: act.name });
    } else {
      const r = applyPick(text, trigger, `@${(it.s as AttachableMention).name} `);
      setText(r.text);
      focusAt(r.caret);
      p.addAttachment(act.ref);
    }
    menuDo({ type: "hide" });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const k = menu.open ? menuKey(e.key) : undefined;
    if (k && !(k === "pick" && e.shiftKey)) {
      e.preventDefault();
      if (k === "down" || k === "up") menuDo({ type: k });
      else if (k === "pick") pick(menu.index);
      else {
        menuDo({ type: "hide" });
        setDismissed(text);
      }
      return;
    }
    if (e.key === "Escape" && p.showHelp) return p.setShowHelp(false);
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const cmd = parseCommand(text, commands);
      if (cmd) p.runCommand(cmd.command, cmd.arg);
      else p.send();
    }
  };

  return (
    <>
      {menu.open && trigger && (
        <ComposerMenu id="composer-menu" items={menuItems} index={menu.index} onPick={pick} onHover={(i) => menuDo({ type: "hover", index: i })} />
      )}
      {trigger?.kind === "skill" && menuItems.length === 0 && (
        <div className="cmenu"><p className="t3-faint cmenu-empty">{t("chat.noSkill", { query: trigger.query })}</p></div>
      )}
      {trigger?.kind === "mention" && menuItems.length === 0 && suggestLoaded === mentionQuery && (
        <div className="cmenu">
          <p className="t3-faint cmenu-empty">{p.hasFolder ? t("chat.noMention", { query: mentionQuery ?? "" }) : t("chat.setFolderMention")}</p>
          {/* Mouse down here keeps the composer focused, so the menu stays open until the click. */}
          {!p.hasFolder && <span className="cmenu-action" onMouseDown={(e) => e.preventDefault()}><NoFolderButton className="t3-btn t3-btn--sm t3-btn--ghost" /></span>}
        </div>
      )}
      {p.chips}
      <label className="sr-only" htmlFor="prompt">{t("chat.message")}</label>
      <textarea id="prompt" ref={prompt} rows={2} value={text} className={p.cli ? "prompt--cli" : undefined}
        onChange={(e) => {
          if (!text && e.target.value) p.onFirstLetters?.();
          setText(e.target.value); setCaret(e.target.selectionStart); setDismissed(undefined);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKey}
        onPaste={p.onPaste}
        onBlur={() => menuDo({ type: "hide" })}
        role="combobox" aria-expanded={menu.open} aria-controls="composer-menu" aria-autocomplete="list"
        {...(menu.open ? { "aria-activedescendant": `composer-menu-${menu.index}` } : {})}
        placeholder={p.placeholder} />
      {p.foot}
    </>
  );
});

/** Teams for `/team` without a name: kept here so the type is shared by ChatView. */
export type TeamPick = AgentTeamInfo[] | "loading";
