import type { ArtifactResults, ArtifactVersionInfo } from "@t3lab/protocol";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { base64File, saveArtifactFile } from "../core/artifactSave";
import { frameTheme, type FrameThemeMode } from "../core/artifactTheme";
import type { ThreadArtifact } from "../core/thread";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { lazyPart } from "../core/lazyPreload";

const ArtifactPanel = lazyPart(() => import("./ArtifactPanel").then((m) => m.ArtifactPanel));

/** Which artifact the side panel shows; no `version` follows the latest as new versions arrive. */
export interface OpenArtifact {
  id: string;
  version?: number;
}

/** The version to show: the one picked, else the latest. */
export const shownVersion = (a: Pick<ThreadArtifact, "latestVersion">, open: OpenArtifact): number => open.version ?? a.latestVersion;

/**
 * What a click on a card opens: that version, or "follow the latest" when the card is the latest,
 * so a later update moves the panel on.
 */
export const openOnCard = (a: Pick<ThreadArtifact, "id" | "latestVersion">, version: number): OpenArtifact =>
  version >= a.latestVersion ? { id: a.id } : { id: a.id, version };

/** The version list from the chat's events, until artifact.get gives the Core's own (which drops old ones). */
export function versionsFromThread(a: ThreadArtifact): ArtifactVersionInfo[] {
  return a.versions.map((v) => ({
    version: v.version, bytes: v.bytes, sha256: v.sha256, createdAt: v.at,
    author: { kind: "agent", id: v.by ?? "", ...(v.by ? { label: v.by } : {}) },
    ...(v.runId ? { runId: v.runId } : {}),
  }));
}

/**
 * The artifacts that should open by themselves now: made (v1) by the run in progress and not yet
 * seen. Artifacts of finished runs (a chat loaded from history) never open by themselves.
 */
export function autoOpenCandidates(artifacts: readonly ThreadArtifact[], runId: string | undefined, seen: ReadonlySet<string>): ThreadArtifact[] {
  if (!runId) return [];
  return artifacts.filter((a) => !seen.has(a.id) && !a.deleted && a.versions[0]?.version === 1 && a.versions[0].runId === runId);
}

/** The app's light or dark theme (html[data-theme], set by core/theme.ts), kept up to date. */
function docTheme(): FrameThemeMode {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark";
}
function onDocTheme(cb: () => void): () => void {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return () => {};
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => mo.disconnect();
}
const useDocTheme = (): FrameThemeMode => useSyncExternalStore(onDocTheme, docTheme, docTheme);

/** The frame's theme from the app's light or dark theme, kept up to date. */
export function useFrameTheme() {
  const mode = useDocTheme();
  return useMemo(() => frameTheme(mode), [mode]);
}

type Loaded = { key: string; res?: ArtifactResults["artifact.get"]; error?: boolean };

/** One version of an artifact as loaded with artifact.get (the PC's side slot and the phone's full-screen view). */
export interface ArtifactVersionText {
  version: number;
  deleted: boolean;
  /** The text; `undefined` while it loads (and "" for a deleted artifact). */
  text: string | undefined;
  loadError: boolean;
  versions: ArtifactVersionInfo[];
  language: string | undefined;
}

/** Loads the shown version's text with artifact.get, again on a new version or the delete. */
export function useArtifactVersionText(artifact: ThreadArtifact, open: OpenArtifact): ArtifactVersionText {
  const core = useCore();
  const [loaded, setLoaded] = useState<Loaded>();
  const version = shownVersion(artifact, open);
  const deleted = !!artifact.deleted;
  // A new version or the delete loads again (the text of a deleted one is empty).
  const key = `${artifact.id}:${version}:${artifact.latestVersion}:${deleted}`;
  useEffect(() => {
    if (deleted) return;
    let live = true;
    core.call("artifact.get", { id: artifact.id, version }).then(
      (res) => live && setLoaded({ key, res }),
      () => live && setLoaded({ key, error: true }),
    );
    return () => {
      live = false;
    };
  }, [core, key]);
  const now = loaded?.key === key ? loaded : undefined;
  // The Core's version list once one arrived for this artifact (it keeps it across version switches).
  const mine = loaded?.res?.artifact.id === artifact.id ? loaded.res : undefined;
  return {
    version,
    deleted,
    text: deleted ? "" : now?.res?.text,
    loadError: !!now?.error,
    versions: mine?.versions ?? versionsFromThread(artifact),
    language: mine?.artifact.language,
  };
}

export interface ArtifactSlotProps {
  artifact: ThreadArtifact;
  open: OpenArtifact;
  onOpen: (open: OpenArtifact) => void;
  onClose: () => void;
}

/**
 * The artifact in the chat's side slot (roadmap/e-artifacts.md E.6.1, task A10): loads the shown
 * version's text with artifact.get, keeps full screen, and asks before Delete. The panel itself
 * (ArtifactPanel) owns no data.
 */
export function ArtifactSlot({ artifact, open, onOpen, onClose }: ArtifactSlotProps) {
  const t = useT();
  const core = useCore();
  const theme = useFrameTheme();
  const [fullscreen, setFullscreen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { version, deleted, text, loadError, versions, language } = useArtifactVersionText(artifact, open);

  useEffect(() => {
    setFullscreen(false);
    setAsking(false);
    setError(undefined);
  }, [artifact.id]);

  const remove = () => {
    setBusy(true);
    setError(undefined);
    core.call("artifact.delete", { id: artifact.id }).then(
      () => (setBusy(false), setAsking(false)),
      (e: Error) => (setBusy(false), setError(t("artifact.deleteFailed", { error: e.message }))),
    );
  };
  // Save as PDF (E.4.4, A17): the Core renders the shown markdown version; the bytes become a download.
  const savePdf = () => {
    setPdfBusy(true);
    setError(undefined);
    core.call("artifact.exportPdf", { id: artifact.id, version }).then(
      (f) => (setPdfBusy(false), saveArtifactFile(base64File(f))),
      (e: Error) => (setPdfBusy(false), setError(t("artifact.savePdfFailed", { error: e.message }))),
    );
  };
  const restore = (v: number) => {
    setError(undefined);
    core.call("artifact.restore", { id: artifact.id, version: v }).then(
      () => onOpen({ id: artifact.id }),
      (e: Error) => setError(t("artifact.restoreFailed", { error: e.message })),
    );
  };

  // The form of a `family` artifact (BH07): its edits become a new version by the user.
  const edit = (next: string) => {
    setError(undefined);
    core.call("artifact.edit", { id: artifact.id, text: next, baseVersion: artifact.latestVersion }).then(
      () => onOpen({ id: artifact.id }),
      (e: Error) => setError(t("artifact.familySaveFailed", { error: e.message })),
    );
  };

  return (
    <>
      <ArtifactPanel
        artifact={{ id: artifact.id, title: artifact.title, type: artifact.type, latestVersion: artifact.latestVersion, ...(language ? { language } : {}), ...(deleted ? { deletedAt: "deleted" } : {}) }}
        versions={versions}
        version={version}
        text={text}
        loadError={loadError}
        origin={core.coreOrigin()}
        theme={theme}
        fullscreen={fullscreen}
        onFullscreen={setFullscreen}
        onVersion={(v) => onOpen(openOnCard(artifact, v))}
        onRestore={restore}
        {...(!deleted && artifact.type === "family" ? { onEdit: edit } : {})}
        {...(deleted ? {} : { onDelete: () => (setError(undefined), setAsking(true)) })}
        {...(!deleted && artifact.type === "markdown" ? { onSavePdf: savePdf, pdfBusy } : {})}
        onClose={onClose}
      />
      {(asking || error) && (
        <div className="art-confirm" role={asking ? "alertdialog" : "alert"} aria-label={asking ? t("artifact.delete") : undefined}>
          {asking && <p>{t("artifact.deleteAsk", { title: artifact.title })}</p>}
          {error && <p className="hint warn">{error}</p>}
          <div className="art-confirm__actions">
            {asking && (
              <button type="button" className="t3-btn t3-btn--sm t3-btn--danger" disabled={busy} onClick={remove}>
                <i className="codicon codicon-trash" aria-hidden="true" />
                {t("artifact.delete")}
              </button>
            )}
            <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => (setAsking(false), setError(undefined))}>
              {asking ? t("common.cancel") : t("common.close")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
