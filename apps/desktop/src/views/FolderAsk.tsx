import type { AgentDescriptor } from "@t3lab/protocol";
import { useState } from "react";
import { useAppState } from "../core/appState";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { FolderField } from "./FolderField";

/** External agents (ACP and process) run in the project folder; the Core refuses them without one. */
export const agentNeedsFolder = (a: Pick<AgentDescriptor, "kind"> | undefined): boolean => !!a && (a.kind === "acp" || a.kind === "process");

/** The Core's "works in the project folder" refusal (agents/acp.ts, agents/process.ts). */
export const isNoFolderError = (message: string | undefined): boolean => !!message && /works in the project folder/i.test(message);

/**
 * Shown in the chat instead of sending, when the picked agent needs a folder and the project has
 * none: pick one here and the waiting message goes out as soon as it is saved.
 */
export function FolderAskCard({ agentName, onCancel }: { agentName: string; onCancel: () => void }) {
  const t = useT();
  const core = useCore();
  const { project, refreshProjects } = useAppState();
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!project) return null;
  const use = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await core.call("project.update", { id: project.id, rootFolder: folder.trim() });
      await refreshProjects();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="t3-card folder-ask" role="region" aria-label={t("folderAsk.aria")}>
      <p className="folder-ask-title">{t("folderAsk.title", { agent: agentName, project: project.name })}</p>
      <FolderField value={folder} onChange={setFolder} placeholder="C:\Projects\Riverside" aria-label={t("chat.projectFolder")}
        onKeyDown={(e) => { if (e.key === "Enter" && folder.trim() && !busy) void use(); }} />
      <p className="t3-faint hint">{t("folderAsk.sendAfter")}</p>
      {error && <p className="hint err" role="alert">{error}</p>}
      <div className="perm-actions">
        <button type="button" className="t3-btn t3-btn--sm t3-btn--primary" disabled={!folder.trim() || busy} onClick={() => void use()}>{t("folderAsk.use")}</button>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </section>
  );
}
