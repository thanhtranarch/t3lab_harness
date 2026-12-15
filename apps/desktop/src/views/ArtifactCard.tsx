import type { ArtifactType } from "@t3lab/protocol";
import { useT, type MessageKey } from "../i18n";
import { Glyph } from "./T3Icon";

export const ARTIFACT_ICON: Record<ArtifactType, string> = {
  markdown: "markdown",
  code: "code",
  csv: "table",
  svg: "file-media",
  mermaid: "type-hierarchy",
  html: "browser",
  family: "symbol-structure",
};

export const ARTIFACT_TYPE_KEY: Record<ArtifactType, MessageKey> = {
  markdown: "artifact.typeMarkdown",
  code: "artifact.typeCode",
  csv: "artifact.typeCsv",
  svg: "artifact.typeSvg",
  mermaid: "artifact.typeMermaid",
  html: "artifact.typeHtml",
  family: "artifact.typeFamily",
};

export interface ArtifactCardProps {
  title: string;
  type: ArtifactType;
  /** The version this tool row made or changed (the card opens the panel on it). */
  version: number;
  /** The agent that wrote it, when known. */
  agent?: string | undefined;
  deleted?: boolean;
  /** This artifact (and version) is the one open in the panel. */
  active?: boolean;
  onOpen: () => void;
}

/**
 * The card in the chat where an `artifacts__create` / `update` tool row is (roadmap/e-artifacts.md,
 * E.6.1, task A09): icon by type, title, type tag, "v3", agent name. Click opens the panel on that
 * version. A deleted artifact is a muted card (its text is gone, so it opens nothing).
 */
export function ArtifactCard({ title, type, version, agent, deleted, active, onOpen }: ArtifactCardProps) {
  const t = useT();
  const cls = `art-card t3-tile${deleted ? " art-card--deleted" : ""}${active ? " art-card--active" : ""}`;
  const body = (
    <>
      <Glyph name={ARTIFACT_ICON[type]} className="art-card__icon" />
      <span className="art-card__main">
        <span className="art-card__title">{title}</span>
        <span className="art-card__meta">
          <span className="t3-label">{t(ARTIFACT_TYPE_KEY[type])}</span>
          <span className="t3-data">v{version}</span>
          {agent && <span className="art-card__agent">{agent}</span>}
          {deleted && <span className="t3-status t3-status--ring">{t("artifact.deleted")}</span>}
        </span>
      </span>
      {!deleted && (
        <span className="art-card__open">
          {t("artifact.open")}
          <i className="codicon codicon-chevron-right" aria-hidden="true" />
        </span>
      )}
    </>
  );
  if (deleted) return <div className={cls} aria-disabled="true">{body}</div>;
  return (
    <button type="button" className={cls} onClick={onOpen} aria-pressed={active ? true : undefined} data-artifact-version={version}>
      {body}
    </button>
  );
}
