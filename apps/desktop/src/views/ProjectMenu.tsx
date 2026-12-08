import { POLICY_OFF_MESSAGE, policyAllowsUserTools, PROJECT_SCRIPT_LIMITS, type ProjectOpener, type ProjectOpenerId, type ProjectScript } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { usePolicy } from "../core/policy";
import { useCore } from "../core/useCore";
import { useT, type MessageKey } from "../i18n";
import { ProjectSettingsPanel } from "./ProjectSettings";

/** The title-bar folder menu (opened by the folder chip): where the project lives, open the folder in a program, project scripts. */

export type Platform = "windows" | "mac" | "linux";

export const platformOf = (userAgent: string): Platform => (/Mac|iPhone|iPad/i.test(userAgent) ? "mac" : /Windows/i.test(userAgent) ? "windows" : /Linux|X11|CrOS/i.test(userAgent) ? "linux" : "windows");

const OPENER_KEY = "t3.projectOpener";
const OPENER_IDS: ProjectOpenerId[] = ["files", "vscode", "terminal"];

/** The program last used on this PC; `files` when none (or an unknown value) is stored. */
export function readOpener(storage: Pick<Storage, "getItem"> | undefined = safeStorage()): ProjectOpenerId {
  try {
    const v = storage?.getItem(OPENER_KEY);
    return OPENER_IDS.find((id) => id === v) ?? "files";
  } catch {
    return "files";
  }
}
export function rememberOpener(id: ProjectOpenerId, storage: Pick<Storage, "setItem"> | undefined = safeStorage()): void {
  try {
    storage?.setItem(OPENER_KEY, id);
  } catch {
    /* private mode or no storage: the choice just is not kept */
  }
}
function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

const PROGRAM_KEY: Record<Platform, Record<ProjectOpenerId, MessageKey>> = {
  windows: { files: "projectMenu.programFilesWin", vscode: "projectMenu.programVscode", terminal: "projectMenu.programTerminalWin" },
  mac: { files: "projectMenu.programFilesMac", vscode: "projectMenu.programVscode", terminal: "projectMenu.programTerminalMac" },
  linux: { files: "projectMenu.programFilesLinux", vscode: "projectMenu.programVscode", terminal: "projectMenu.programTerminalMac" },
};
export const programKey = (platform: Platform, id: ProjectOpenerId): MessageKey => PROGRAM_KEY[platform][id];

export interface ScriptForm {
  /** Set when editing; absent when adding. */
  id?: string;
  name: string;
  command: string;
  /** Which field is empty after a Save. */
  invalid?: "name" | "command";
  /** The Core's error text. */
  error?: string;
  busy?: boolean;
}

/** The message key for a missing field, or undefined when the form can be saved. */
export function validateScript(name: string, command: string): MessageKey | undefined {
  if (!name.trim()) return "projectMenu.nameRequired";
  if (!command.trim()) return "projectMenu.commandRequired";
  return undefined;
}

export interface FolderMenuViewProps {
  hostName?: string;
  folder: string | null;
  platform: Platform;
  /** The program the main button uses. */
  opener: ProjectOpenerId;
  /** undefined while loading. */
  openers?: ProjectOpener[];
  openersOpen?: boolean;
  /** undefined while loading. */
  scripts?: ProjectScript[];
  scriptsOff?: boolean;
  form?: ScriptForm;
  /** A one-line result or error under the items. */
  note?: { text: string; error?: boolean };
  on?: {
    changeFolder?: () => void;
    openMain?: () => void;
    toggleOpeners?: () => void;
    openWith?: (id: ProjectOpenerId) => void;
    run?: (s: ProjectScript) => void;
    edit?: (s: ProjectScript) => void;
    remove?: (s: ProjectScript) => void;
    add?: () => void;
    formChange?: (patch: Partial<ScriptForm>) => void;
    save?: () => void;
    cancel?: () => void;
    settings?: () => void;
  };
}

/** The menu's content, with no state of its own (the state lives in FolderMenu), so every case can be rendered. */
export function FolderMenuView(p: FolderMenuViewProps) {
  const t = useT();
  const on = p.on ?? {};
  const found = (p.openers ?? []).filter((o) => o.found);
  const program = t(programKey(p.platform, p.opener));
  const f = p.form;
  return (
    <>
      <div className="fmenu-where">
        <i className="codicon codicon-vm" aria-hidden="true" />
        <div className="fmenu-where-text">
          <span className="fmenu-host">{p.hostName || t("projectMenu.thisPc")}</span>
          {p.folder ? <span className="fmenu-path t3-data" title={p.folder}>{p.folder}</span> : <span className="fmenu-path t3-muted">{t("projectMenu.noFolder")}</span>}
        </div>
        <button type="button" role="menuitem" className="fmenu-icon" tabIndex={-1} title={t("projectMenu.changeFolder")} aria-label={t("projectMenu.changeFolder")} onClick={on.changeFolder}>
          <i className="codicon codicon-folder" aria-hidden="true" />
        </button>
      </div>
      <div className="crumb-pop-sep" role="separator" />
      <div className="fmenu-split">
        <button type="button" role="menuitem" className="crumb-item fmenu-main" tabIndex={-1} disabled={!p.folder} onClick={on.openMain}>
          <i className="codicon codicon-link-external" aria-hidden="true" />
          <span className="crumb-item-name">{p.folder ? t("projectMenu.openIn", { program }) : t("project.chooseFolder")}</span>
        </button>
        <button type="button" role="menuitem" className="fmenu-chev" tabIndex={-1} disabled={!p.folder} aria-haspopup="true" aria-expanded={!!(p.folder && p.openersOpen)}
          title={t("projectMenu.otherProgram")} aria-label={t("projectMenu.otherProgram")} onClick={on.toggleOpeners}>
          <i className={`codicon ${p.openersOpen ? "codicon-chevron-up" : "codicon-chevron-down"}`} aria-hidden="true" />
        </button>
      </div>
      {p.folder && p.openersOpen && (
        <div className="fmenu-openers" role="group" aria-label={t("projectMenu.programs")}>
          {p.openers === undefined && <span className="fmenu-hint t3-muted">{t("common.loading")}</span>}
          {p.openers !== undefined && found.length === 0 && <span className="fmenu-hint t3-muted">{t("projectMenu.noPrograms")}</span>}
          {found.map((o) => (
            <button key={o.id} type="button" role="menuitemradio" aria-checked={o.id === p.opener} className="crumb-item" tabIndex={-1} onClick={() => on.openWith?.(o.id)}>
              <i className={`codicon ${o.id === p.opener ? "codicon-check" : "codicon-blank"}`} aria-hidden="true" />
              <span className="crumb-item-name">{t(programKey(p.platform, o.id))}</span>
            </button>
          ))}
        </div>
      )}
      <div className="crumb-pop-sep" role="separator" />
      <div className="fmenu-head" id="fmenu-scripts">{t("projectMenu.scripts")}</div>
      <div className="fmenu-scripts" role="group" aria-labelledby="fmenu-scripts">
        {p.scripts === undefined && !p.scriptsOff && <span className="fmenu-hint t3-muted">{t("common.loading")}</span>}
        {p.scripts?.length === 0 && !p.scriptsOff && !f && <span className="fmenu-hint t3-muted">{t("projectMenu.noScripts")}</span>}
        {(p.scripts ?? []).map((s) => (
          <div key={s.id} className="fmenu-script">
            <button type="button" role="menuitem" className="crumb-item" tabIndex={-1} title={s.command} onClick={() => on.run?.(s)}>
              <i className="codicon codicon-play" aria-hidden="true" />
              <span className="crumb-item-name">{s.name}</span>
            </button>
            {!p.scriptsOff && (
              <span className="fmenu-script-tools">
                <button type="button" role="menuitem" className="fmenu-icon" tabIndex={-1} title={t("projectMenu.editScript", { name: s.name })} aria-label={t("projectMenu.editScript", { name: s.name })} onClick={() => on.edit?.(s)}>
                  <i className="codicon codicon-edit" aria-hidden="true" />
                </button>
                <button type="button" role="menuitem" className="fmenu-icon" tabIndex={-1} title={t("projectMenu.removeScript", { name: s.name })} aria-label={t("projectMenu.removeScript", { name: s.name })} onClick={() => on.remove?.(s)}>
                  <i className="codicon codicon-trash" aria-hidden="true" />
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
      {p.scriptsOff ? (
        <p className="fmenu-hint t3-muted" role="note">{t("projectMenu.policyOff")}</p>
      ) : f ? (
        <form className="fmenu-form" onSubmit={(e) => (e.preventDefault(), on.save?.())} aria-label={f.id ? t("projectMenu.editTitle") : t("projectMenu.addScript")}>
          <label className="fmenu-field">
            <span>{t("projectMenu.nameLabel")}</span>
            <input className="t3-input" value={f.name} maxLength={PROJECT_SCRIPT_LIMITS.nameChars} placeholder={t("projectMenu.namePh")} aria-invalid={f.invalid === "name"} autoFocus onChange={(e) => on.formChange?.({ name: e.target.value, invalid: undefined, error: undefined })} />
          </label>
          <label className="fmenu-field">
            <span>{t("projectMenu.commandLabel")}</span>
            <input className="t3-input t3-data" value={f.command} maxLength={PROJECT_SCRIPT_LIMITS.commandChars} placeholder={t("projectMenu.commandPh")} spellCheck={false} autoComplete="off" aria-invalid={f.invalid === "command"} onChange={(e) => on.formChange?.({ command: e.target.value, invalid: undefined, error: undefined })} />
          </label>
          <p className="fmenu-hint t3-muted">{t("projectMenu.formNote")}</p>
          {f.invalid && <p className="fmenu-note fmenu-note--error" role="alert">{t(f.invalid === "name" ? "projectMenu.nameRequired" : "projectMenu.commandRequired")}</p>}
          {f.error && <p className="fmenu-note fmenu-note--error" role="alert">{f.error}</p>}
          <div className="fmenu-form-actions">
            <button type="submit" className="t3-btn t3-btn--sm t3-btn--primary" disabled={f.busy}>{t("common.save")}</button>
            <button type="button" className="t3-btn t3-btn--sm" onClick={on.cancel}>{t("common.cancel")}</button>
          </div>
        </form>
      ) : (
        <button type="button" role="menuitem" className="crumb-item" tabIndex={-1} onClick={on.add}>
          <i className="codicon codicon-add" aria-hidden="true" />
          <span className="crumb-item-name">{t("projectMenu.addScript")}</span>
        </button>
      )}
      {on.settings && (
        <>
          <div className="crumb-pop-sep" role="separator" />
          <button type="button" role="menuitem" className="crumb-item" tabIndex={-1} disabled={!p.folder} onClick={on.settings}>
            <i className="codicon codicon-settings-gear" aria-hidden="true" />
            <span className="crumb-item-name">{t("projectFile.menuItem")}</span>
          </button>
        </>
      )}
      {p.note && <p className={`fmenu-note${p.note.error ? " fmenu-note--error" : ""}`} role={p.note.error ? "alert" : "status"}>{p.note.text}</p>}
    </>
  );
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The popover behind the folder chip. Mounted only while open, so it loads when it opens. */
export function FolderMenu({ projectId, folder, anchor, onClose, onChangeFolder }: {
  projectId: string;
  folder: string | null;
  /** The chip; clicks on it are not "outside". */
  anchor: React.RefObject<HTMLElement>;
  onClose: (focusChip: boolean) => void;
  onChangeFolder: () => void;
}) {
  const t = useT();
  const core = useCore();
  const policy = usePolicy();
  const menu = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const platform = platformOf(typeof navigator === "undefined" ? "" : navigator.userAgent);
  const [hostName, setHostName] = useState<string>();
  const [openers, setOpeners] = useState<ProjectOpener[]>();
  const [openersOpen, setOpenersOpen] = useState(false);
  const [opener, setOpener] = useState<ProjectOpenerId>(() => readOpener());
  const [scripts, setScripts] = useState<ProjectScript[]>();
  const [policyOff, setPolicyOff] = useState(false);
  const [form, setForm] = useState<ScriptForm>();
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const [settings, setSettings] = useState(false);

  const scriptsOff = policyOff || (policy ? !policyAllowsUserTools(policy.policy) : false);
  const fail = useCallback((e: unknown) => {
    const text = messageOf(e);
    // The Core refuses saving and running scripts with this exact text when the IT policy turns them off.
    if (text.includes(POLICY_OFF_MESSAGE)) setPolicyOff(true);
    return text;
  }, []);

  useEffect(() => {
    let live = true;
    void core.call("core.info", {}).then((i) => live && setHostName(i.hostName), () => {});
    void core.call("project.openers", {}).then((o) => live && setOpeners(o), () => live && setOpeners([]));
    void core.call("project.scripts", { projectId }).then((s) => live && setScripts(s), (e) => live && (setScripts([]), setNote({ text: fail(e), error: true })));
    return () => { live = false; };
  }, [core, projectId, fail]);

  // Focus the first item; click outside closes.
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus();
    const away = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) closeRef.current(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [anchor]);

  // A program that is not on this PC is never the main one.
  const usable = openers && !openers.some((o) => o.id === opener && o.found) ? openers.find((o) => o.found)?.id : undefined;
  const shown = usable ?? opener;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const inField = (e.target as HTMLElement).tagName === "INPUT";
    if (e.key === "Escape") {
      e.preventDefault();
      if (settings) setSettings(false);
      else if (form) setForm(undefined);
      else onClose(true);
      return;
    }
    if (inField) return; // arrows, Home/End and Tab belong to the text field and the form
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => (e.preventDefault(), items[(n + items.length) % items.length]?.focus());
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Tab" && !form && !settings) onClose(false);
  };

  const openWith = async (id: ProjectOpenerId) => {
    setNote(undefined);
    try {
      await core.call("project.openIn", { projectId, opener: id });
      rememberOpener(id);
      setOpener(id);
      onClose(true);
    } catch (e) {
      setNote({ text: messageOf(e), error: true });
    }
  };
  const run = async (s: ProjectScript) => {
    setNote(undefined);
    try {
      await core.call("project.runScript", { projectId, id: s.id });
      setNote({ text: t("projectMenu.started") });
    } catch (e) {
      setNote({ text: fail(e), error: true });
    }
  };
  const remove = async (s: ProjectScript) => {
    setNote(undefined);
    try {
      setScripts(await core.call("project.removeScript", { projectId, id: s.id }));
    } catch (e) {
      setNote({ text: fail(e), error: true });
    }
  };
  const save = async () => {
    if (!form) return;
    const missing = validateScript(form.name, form.command);
    if (missing) return setForm({ ...form, invalid: form.name.trim() ? "command" : "name" });
    setForm({ ...form, busy: true, invalid: undefined, error: undefined });
    try {
      setScripts(await core.call("project.saveScript", { projectId, script: { ...(form.id ? { id: form.id } : {}), name: form.name.trim(), command: form.command.trim() } }));
      setForm(undefined);
    } catch (e) {
      setForm((cur) => cur && { ...cur, busy: false, error: fail(e) });
    }
  };

  return (
    <div ref={menu} className="crumb-pop fmenu" role="menu" aria-label={t("projectMenu.title")} onKeyDown={onKey}>
      {settings ? <ProjectSettingsPanel projectId={projectId} onBack={() => setSettings(false)} /> : <FolderMenuView
        hostName={hostName} folder={folder} platform={platform} opener={shown} openers={openers} openersOpen={openersOpen}
        scripts={scripts} scriptsOff={scriptsOff} form={form} note={note}
        on={{
          changeFolder: onChangeFolder,
          openMain: () => void openWith(shown),
          toggleOpeners: () => setOpenersOpen((o) => !o),
          openWith: (id) => void openWith(id),
          run: (s) => void run(s),
          edit: (s) => (setNote(undefined), setForm({ id: s.id, name: s.name, command: s.command })),
          remove: (s) => void remove(s),
          add: () => (setNote(undefined), setForm({ name: "", command: "" })),
          formChange: (patch) => setForm((cur) => cur && { ...cur, ...patch }),
          save: () => void save(),
          cancel: () => setForm(undefined),
          settings: () => (setNote(undefined), setSettings(true)),
        }}
      />}
    </div>
  );
}
