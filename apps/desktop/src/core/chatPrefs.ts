/**
 * What the chat remembers on this PC: the picks of each conversation (agent, provider, model,
 * effort, Visual or CLI), so a chat opens as it was left, also after a restart; whether the
 * chats panel is open (one setting for Chat, Live graph and Sequence); the project last switched
 * to and the model last picked in each project; which tool rows the chat
 * shows (all, failed only, none; Live graph and Sequence always show every call); and whether the
 * artifact panel opens by itself.
 */
import { useSyncExternalStore } from "react";
import { TOOL_ROWS_MODES, type ToolRowsMode } from "./steps";

export interface ChatPicks {
  agentId?: string;
  accountId?: string;
  model?: string;
  reasoning?: string;
  lean?: boolean;
  /** The agent bar (CX11): the chat's other agents, the mode and the one that can edit. */
  bar?: { extra: { agentId: string; accountId?: string; model?: string }[]; mode: string; editor?: string };
}

const PICKS_KEY = "t3.chatPicks";
const PANEL_KEY = "t3.chatsPanel";
const TOOL_ROWS_KEY = "t3.toolRows";
const LAST_PROJECT_KEY = "t3.lastProject";
const LAST_MODEL_KEY = "t3.lastModel";
const SCHEDULE_MODEL_KEY = "t3.scheduleModel";
/** Picks of this many conversations at most; the oldest go first. */
const MAX_PICKS = 200;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the chat still works, it just does not remember.
  }
}

export function loadPicks(conversationId: string): ChatPicks | undefined {
  return read<Record<string, ChatPicks>>(PICKS_KEY, {})[conversationId];
}

/** Saves a conversation's picks (merged with what was there), keeping the newest MAX_PICKS. */
export function savePicks(conversationId: string, picks: ChatPicks): void {
  const all = read<Record<string, ChatPicks>>(PICKS_KEY, {});
  const { [conversationId]: old, ...rest } = all;
  const next = { ...rest, [conversationId]: { ...old, ...picks } };
  const ids = Object.keys(next);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_PICKS))) delete next[id];
  write(PICKS_KEY, next);
}

/** The project the user was last in: the app starts there. */
export const loadLastProject = (): string | undefined => read<string | undefined>(LAST_PROJECT_KEY, undefined);
export const saveLastProject = (projectId: string): void => write(LAST_PROJECT_KEY, projectId);
/** Where to start: the project used last when it still exists, else the first. */
export function startProjectId(projects: readonly { id: string }[]): string | undefined {
  const last = loadLastProject();
  return (projects.find((p) => p.id === last) ?? projects[0])?.id;
}

/** The provider, model and effort the user last picked in a project: a new chat starts with them. */
export interface LastModel {
  accountId: string;
  model?: string;
  reasoning?: string;
}

export function loadLastModel(projectId: string): LastModel | undefined {
  const p = read<Record<string, LastModel> | null>(LAST_MODEL_KEY, {})?.[projectId];
  return typeof p?.accountId === "string" ? p : undefined;
}

export function saveLastModel(projectId: string, pick: LastModel): void {
  write(LAST_MODEL_KEY, { ...read<Record<string, LastModel> | null>(LAST_MODEL_KEY, {}), [projectId]: pick });
}

/** The account and model last picked for a scheduled check's agent step, on this PC. */
export function loadScheduleModel(): { accountId: string; model: string } | undefined {
  const p = read<{ accountId?: unknown; model?: unknown } | null>(SCHEDULE_MODEL_KEY, null);
  return typeof p?.accountId === "string" && typeof p.model === "string" ? { accountId: p.accountId, model: p.model } : undefined;
}
export const saveScheduleModel = (pick: { accountId: string; model: string }): void => write(SCHEDULE_MODEL_KEY, pick);

/** The chats panel: open unless the user closed it. */
export const loadPanelOpen = (): boolean => read<boolean>(PANEL_KEY, true);
export const savePanelOpen = (open: boolean): void => write(PANEL_KEY, open);

/** Tool rows in the chat: all (the default), only failed ones, or none. Unknown values read as all. */
export function loadToolRows(): ToolRowsMode {
  const v = read<unknown>(TOOL_ROWS_KEY, "all");
  return TOOL_ROWS_MODES.includes(v as ToolRowsMode) ? (v as ToolRowsMode) : "all";
}
const toolRowsListeners = new Set<() => void>();
export function saveToolRows(mode: ToolRowsMode): void {
  write(TOOL_ROWS_KEY, mode);
  toolRowsListeners.forEach((l) => l());
}
function subscribeToolRows(l: () => void): () => void {
  toolRowsListeners.add(l);
  return () => void toolRowsListeners.delete(l);
}
/** The tool-rows choice, live: a change in Settings shows at once in the open chat. */
export const useToolRows = (): ToolRowsMode => useSyncExternalStore(subscribeToolRows, loadToolRows, loadToolRows);
const ARTIFACT_OPEN_KEY = "t3.artifactAutoOpen";
/**
 * The artifact panel opens by itself when an agent makes an artifact (roadmap/e-artifacts.md
 * E.6.1), unless the user closed it: closing turns this off, opening a card turns it on again.
 */
export const loadArtifactAutoOpen = (): boolean => read<boolean>(ARTIFACT_OPEN_KEY, true);
export const saveArtifactAutoOpen = (open: boolean): void => write(ARTIFACT_OPEN_KEY, open);
