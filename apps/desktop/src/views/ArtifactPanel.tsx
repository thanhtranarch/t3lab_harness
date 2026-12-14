import {
  ARTIFACT_CSV_MAX_COLS,
  ARTIFACT_CSV_MAX_ROWS,
  type Artifact,
  type ArtifactFrameType,
  type ArtifactType,
  type ArtifactVersionInfo,
} from "@t3lab/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { csvToRows } from "../core/artifactCsv";
import { markdownToHtml } from "../core/artifactMarkdown";
import { useArtifactScripts } from "../core/artifactPrefs";
import { artifactFile, saveArtifactFile } from "../core/artifactSave";
import type { FrameTheme } from "../core/artifactTheme";
import { LOCALE, useLang, useT } from "../i18n";
import { AnswerTable, CodeBlock } from "./AnswerBlocks";
import { ARTIFACT_TYPE_KEY } from "./ArtifactCard";
import { ArtifactFrame } from "./ArtifactFrame";
import { CopyButton } from "./CopyButton";
import { FamilyArtifact } from "./FamilyArtifact";
import { Segmented } from "./Segmented";
import { T3Icon } from "./T3Icon";

export type ArtifactMode = "preview" | "source";

/** What the body shows: the frame (with the Markdown converted first), the table, the form of a family spec, or the text in `CodeBlock`. */
export type ArtifactView = "frame" | "table" | "family" | "code";

/** Which view a type and mode go through (E.5.5). `mermaid` is drawn by the frame shell (A11). */
export function artifactView(type: ArtifactType, mode: ArtifactMode): ArtifactView {
  if (mode === "source") return "code";
  switch (type) {
    case "markdown":
    case "svg":
    case "mermaid":
    case "html":
      return "frame";
    case "csv":
      return "table";
    case "family":
      return "family";
    case "code":
      return "code";
  }
}

/** Types whose Preview differs from their Source; for the others the Preview / Source switch is hidden. */
export const hasPreviewSwitch = (type: ArtifactType): boolean => type !== "code";

/** The version a step of ±1 goes to in the (maybe sparse: old versions are dropped) list, or `undefined`. */
export function stepVersion(versions: readonly ArtifactVersionInfo[], current: number, dir: -1 | 1): number | undefined {
  const all = versions.map((v) => v.version).sort((a, b) => a - b);
  const i = all.indexOf(current);
  if (i < 0) return undefined;
  return all[i + dir];
}

export interface VersionSwitcherProps {
  versions: readonly ArtifactVersionInfo[];
  /** The version shown. */
  version: number;
  onVersion: (version: number) => void;
}

/** `‹ v3 of 5 ›` with the author and time of the shown version. */
export function VersionSwitcher({ versions, version, onVersion }: VersionSwitcherProps) {
  const t = useT();
  const lang = useLang();
  const prev = stepVersion(versions, version, -1);
  const next = stepVersion(versions, version, 1);
  const info = versions.find((v) => v.version === version);
  const when = info ? new Date(info.createdAt) : undefined;
  const whenText = when && !Number.isNaN(when.getTime()) ? when.toLocaleString(LOCALE[lang], { dateStyle: "short", timeStyle: "short" }) : undefined;
  const who = info?.author.label ?? info?.author.id;
  const label = t("artifact.version", { n: version, total: Math.max(version, ...versions.map((v) => v.version)) });
  return (
    <div className="art-versions" role="group" aria-label={label}>
      <button type="button" className="t3-icon-btn" title={t("artifact.versionPrev")} aria-label={t("artifact.versionPrev")} disabled={prev === undefined} onClick={() => prev !== undefined && onVersion(prev)}>
        <i className="codicon codicon-chevron-left" aria-hidden="true" />
      </button>
      <span className="t3-data art-versions__n" aria-live="polite">{label}</span>
      <button type="button" className="t3-icon-btn" title={t("artifact.versionNext")} aria-label={t("artifact.versionNext")} disabled={next === undefined} onClick={() => next !== undefined && onVersion(next)}>
        <i className="codicon codicon-chevron-right" aria-hidden="true" />
      </button>
      {(who || whenText) && (
        <span className="art-versions__who t3-muted">
          {who && t("artifact.by", { name: who })}
          {who && whenText ? ", " : ""}
          {whenText}
        </span>
      )}
    </div>
  );
}

export interface ArtifactBodyProps {
  type: ArtifactType;
  language?: string | undefined;
  title: string;
  text: string;
  mode: ArtifactMode;
  origin: string | undefined;
  scripts: boolean;
  theme: FrameTheme;
  /** A `family` artifact: saves the edited spec as a new version. Without it the form only shows. */
  onEdit?: ((text: string) => void) | undefined;
}

/** The text of one version, by type and mode. The frame is the only place HTML or SVG is drawn. */
export function ArtifactBody({ type, language, title, text, mode, origin, scripts, theme, onEdit }: ArtifactBodyProps) {
  const t = useT();
  const view = artifactView(type, mode);
  const csv = useMemo(
    () => (view === "table" ? csvToRows(text, { maxRows: ARTIFACT_CSV_MAX_ROWS, maxCols: ARTIFACT_CSV_MAX_COLS }) : undefined),
    [view, text],
  );
  const frameHtml = useMemo(() => (view === "frame" && type === "markdown" ? markdownToHtml(text) : text), [view, type, text]);

  if (view === "table" && csv) {
    return (
      <div className="art-body art-body--table">
        <AnswerTable rows={csv.rows} />
        {(csv.hiddenRows > 0 || csv.hiddenCols > 0) && (
          <p className="t3-muted art-body__note">{t("artifact.csvHidden", { rows: csv.hiddenRows, cols: csv.hiddenCols })}</p>
        )}
      </div>
    );
  }
  if (view === "family") {
    return (
      <div className="art-body art-body--family">
        <FamilyArtifact text={text} onEdit={onEdit} />
      </div>
    );
  }
  if (view === "frame") {
    return (
      <div className="art-body art-body--frame">
        <ArtifactFrame origin={origin} type={type as ArtifactFrameType} html={frameHtml} scripts={scripts} theme={theme} title={title} />
      </div>
    );
  }
  return (
    <div className="art-body art-body--code">
      <CodeBlock lang={type === "code" ? (language ?? "") : type === "mermaid" ? "mermaid" : type === "family" ? "json" : language ?? type} code={text} />
    </div>
  );
}

export interface ArtifactPanelProps {
  artifact: Pick<Artifact, "id" | "title" | "type" | "language" | "latestVersion" | "deletedAt">;
  /** Newest last or any order; the panel sorts by number. */
  versions: readonly ArtifactVersionInfo[];
  /** The version shown. */
  version: number;
  /** The text of that version; `undefined` while it loads. */
  text: string | undefined;
  /** Loading the text failed. */
  loadError?: boolean;
  /** The origin of the frame shell: the Core's (`core.coreOrigin()`) on the PC, the page's own on a phone; absent: no frame. */
  origin: string | undefined;
  theme: FrameTheme;
  fullscreen?: boolean;
  onFullscreen?: (on: boolean) => void;
  onVersion: (version: number) => void;
  /** Makes the shown (older) version the newest, as a new version. Without it (a phone, E.5.8) the Restore button is hidden. */
  onRestore?: (version: number) => void;
  /** A `family` artifact: saves the form's edits as a new version by the user. Without it (a phone) the form only shows. */
  onEdit?: (text: string) => void;
  /** Delete the artifact (the caller confirms). Without it the Delete item is hidden. */
  onDelete?: () => void;
  /** Save the shown `markdown` version as PDF (A17; the caller asks the Core). Without it the button is hidden. */
  onSavePdf?: () => void;
  /** The PDF is being made. */
  pdfBusy?: boolean;
  /**
   * Scripts in `html` artifacts, instead of the Settings switch. A phone passes `false`: scripts
   * run on the PC only until the probe (A13) passes on phone browsers (E.5.8).
   */
  scripts?: boolean;
  /** One more line in the `html` warning bar (the phone's "Scripts run on the PC only"). */
  htmlNote?: string;
  onClose: () => void;
}

/** Shown above an older version: what it is and, at the PC, the way to make it the newest. */
export function OlderVersionBar({ onRestore }: { onRestore?: (() => void) | undefined }) {
  const t = useT();
  return (
    <div className="art-panel__older" role="status">
      <span className="t3-muted">{t("artifact.versionOlder")}</span>
      {onRestore && <button type="button" className="t3-btn t3-btn--sm" onClick={onRestore}>{t("artifact.restore")}</button>}
    </div>
  );
}

/** The warning and the one-click confirm before an `.html` is saved (E.4.4). */
export function SaveHtmlConfirm({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const t = useT();
  return (
    <div className="art-save-confirm" role="alertdialog" aria-label={t("artifact.save")}>
      <p>{t("artifact.saveHtmlWarn")}</p>
      <div className="art-save-confirm__actions">
        <button type="button" className="t3-btn t3-btn--sm" onClick={onConfirm}>{t("common.save")}</button>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/**
 * The side panel of one artifact (roadmap/e-artifacts.md, E.6.1, task A09): head row (title, type
 * tag, version switcher, Preview / Source, Copy, Save, Save as PDF for markdown (A17), full screen, close, a menu with Delete),
 * the warning bar for `html` (not dismissable), and the body. It owns no data: the caller (A10)
 * loads the text and handles the callbacks. `Esc` closes it.
 */
export function ArtifactPanel(p: ArtifactPanelProps) {
  const t = useT();
  const setting = useArtifactScripts();
  const scripts = p.scripts ?? setting;
  const { artifact } = p;
  const [mode, setMode] = useState<ArtifactMode>("preview");
  const [confirmSave, setConfirmSave] = useState(false);
  const root = useRef<HTMLElement>(null);
  const deleted = !!artifact.deletedAt;
  const older = p.version < artifact.latestVersion;

  // A new artifact starts on its preview; a version change keeps the mode.
  useEffect(() => {
    setMode("preview");
    setConfirmSave(false);
  }, [artifact.id]);
  useEffect(() => setConfirmSave(false), [p.version]);
  // The Esc key closes the panel when focus is inside it.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) p.onClose();
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  });

  const save = () => {
    if (p.text === undefined) return;
    if (artifact.type === "html" && !confirmSave) return setConfirmSave(true);
    setConfirmSave(false);
    saveArtifactFile(artifactFile(artifact, p.text));
  };

  return (
    <section ref={root} className={`art-panel t3-tile${p.fullscreen ? " art-panel--full" : ""}`} aria-label={t("artifact.frameTitle", { title: artifact.title })} tabIndex={-1}>
      <header className="art-panel__head">
        <div className="art-panel__title">
          <h2 className="art-panel__name" title={artifact.title}>{artifact.title}</h2>
          <span className="t3-label art-panel__type">{t(ARTIFACT_TYPE_KEY[artifact.type])}</span>
          {deleted && <span className="t3-status t3-status--ring">{t("artifact.deleted")}</span>}
          <span className="art-panel__spacer" />
          {p.onFullscreen && (
            <button
              type="button"
              className="t3-icon-btn"
              title={p.fullscreen ? t("artifact.exitFullscreen") : t("artifact.fullscreen")}
              aria-label={p.fullscreen ? t("artifact.exitFullscreen") : t("artifact.fullscreen")}
              aria-pressed={!!p.fullscreen}
              onClick={() => p.onFullscreen?.(!p.fullscreen)}
            >
              <i className={`codicon codicon-screen-${p.fullscreen ? "normal" : "full"}`} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="t3-icon-btn" title={t("common.close")} aria-label={t("common.close")} onClick={p.onClose}>
            <i className="codicon codicon-close" aria-hidden="true" />
          </button>
        </div>
        {!deleted && (
          <div className="art-panel__tools">
            <VersionSwitcher versions={p.versions} version={p.version} onVersion={p.onVersion} />
            <span className="art-panel__spacer" />
            {hasPreviewSwitch(artifact.type) && (
              <Segmented label={t("artifact.viewMode")}>
                <button type="button" aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>{t("artifact.preview")}</button>
                <button type="button" aria-pressed={mode === "source"} onClick={() => setMode("source")}>{t("artifact.source")}</button>
              </Segmented>
            )}
            {p.text !== undefined && <CopyButton text={p.text} />}
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.text === undefined} onClick={save}>
              <i className="codicon codicon-desktop-download" aria-hidden="true" />
              {t("artifact.save")}
            </button>
            {artifact.type === "markdown" && p.onSavePdf && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={p.text === undefined || p.pdfBusy} aria-busy={p.pdfBusy || undefined} onClick={p.onSavePdf}>
                <T3Icon name="pdf" />
                {p.pdfBusy ? t("artifact.savePdfBusy") : t("artifact.savePdf")}
              </button>
            )}
            {p.onDelete && (
              <details className="art-menu">
                <summary className="t3-icon-btn" title={t("artifact.more")} aria-label={t("artifact.more")}>
                  <i className="codicon codicon-ellipsis" aria-hidden="true" />
                </summary>
                <div className="art-menu__list t3-tile" role="menu">
                  <button type="button" role="menuitem" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={(e) => {
                    // Close the menu: the caller shows its own confirm.
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    p.onDelete?.();
                  }}>
                    <i className="codicon codicon-trash" aria-hidden="true" />
                    {t("artifact.delete")}
                  </button>
                </div>
              </details>
            )}
          </div>
        )}
        {confirmSave && <SaveHtmlConfirm onConfirm={save} onCancel={() => setConfirmSave(false)} />}
        {!deleted && older && (
          <OlderVersionBar onRestore={p.onRestore && (() => p.onRestore?.(p.version))} />
        )}
      </header>
      {!deleted && artifact.type === "html" && (
        <p className="art-panel__warn" role="note">
          <i className="codicon codicon-warning" aria-hidden="true" />
          <span>
            {t("artifact.warn")}
            {p.htmlNote && <> <b className="art-panel__note">{p.htmlNote}</b></>}
          </span>
        </p>
      )}
      <div className="art-panel__body">
        {deleted ? (
          <p className="t3-muted art-body__note">{t("artifact.deletedNote")}</p>
        ) : p.loadError ? (
          <p className="t3-muted art-body__note" role="alert">{t("artifact.loadFailed")}</p>
        ) : p.text === undefined ? (
          <p className="t3-muted art-body__note" role="status">{t("common.loading")}</p>
        ) : (
          <ArtifactBody
            type={artifact.type}
            language={artifact.language}
            title={artifact.title}
            text={p.text}
            mode={mode}
            origin={p.origin}
            scripts={scripts}
            theme={p.theme}
            onEdit={older ? undefined : p.onEdit}
          />
        )}
      </div>
    </section>
  );
}
