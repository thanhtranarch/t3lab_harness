import { useEffect, useState } from "react";
import type { AgentDescriptor, ProjectFileState } from "@t3lab/protocol";
import { useCore } from "./useCore";

/**
 * The agent a new chat of a project starts with (F03): the resolved agent preset, else the agent made
 * from the resolved discipline. Only an agent in `agents` (the ready ones) counts; a preset or discipline
 * that no longer exists gives undefined, and the chat keeps its usual start (no error). The person can
 * still change it.
 */
export function defaultAgentFor(resolved: Pick<ProjectFileState["resolved"], "discipline" | "agentPreset"> | undefined, agents: readonly Pick<AgentDescriptor, "id" | "discipline">[]): string | undefined {
  if (!resolved) return undefined;
  const preset = resolved.agentPreset.value;
  if (preset && agents.some((a) => a.id === preset)) return preset;
  const discipline = resolved.discipline.value;
  if (discipline) return agents.find((a) => a.discipline === discipline)?.id;
  return undefined;
}

/**
 * The resolved settings of a project, re-read when its project file changes on disk or the user's own
 * defaults change (the Core pushes that). undefined while loading, with no project, or when the read fails.
 */
export function useProjectResolved(projectId: string | undefined): ProjectFileState["resolved"] | undefined {
  const core = useCore();
  const [resolved, setResolved] = useState<{ projectId: string; value: ProjectFileState["resolved"] }>();
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    const read = () => core.call("projectFile.get", { projectId }).then((s) => live && setResolved({ projectId, value: s.resolved }), () => {});
    void read();
    const off = core.onProjectFile?.((id) => (id === null || id === projectId) && void read());
    return () => {
      live = false;
      off?.();
    };
  }, [core, projectId]);
  return projectId && resolved?.projectId === projectId ? resolved.value : undefined;
}

const NONE: readonly string[] = [];

/**
 * The feature ids a project's file turns off (`features.disable`, FT11), re-read when the file changes.
 * Empty while loading, with no project, or when the read fails: the Core still refuses what is off.
 */
export function useProjectOff(projectId: string | undefined): readonly string[] {
  const core = useCore();
  const [off, setOff] = useState<{ projectId: string; ids: readonly string[] }>();
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    const read = () => core.call("projectFile.get", { projectId }).then((s) => live && setOff({ projectId, ids: s.file?.features?.disable ?? NONE }), () => {});
    void read();
    const stop = core.onProjectFile?.((id) => (id === null || id === projectId) && void read());
    return () => {
      live = false;
      stop?.();
    };
  }, [core, projectId]);
  return projectId && off?.projectId === projectId ? off.ids : NONE;
}
