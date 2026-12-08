/**
 * What the chat remembers on this PC: the picks of each conversation (agent, provider, model,
 * effort, Visual or CLI), so a chat opens as it was left, also after a restart; whether the
 * chats panel is open (one setting for Chat, Live graph and Sequence); and whether the artifact
 * panel opens by itself.
 */

export interface ChatPicks {
  agentId?: string;
  accountId?: string;
  model?: string;
  reasoning?: string;
  lean?: boolean;
}

const PICKS_KEY = "t3.chatPicks";
const PANEL_KEY = "t3.chatsPanel";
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

/** The chats panel: open unless the user closed it. */
export const loadPanelOpen = (): boolean => read<boolean>(PANEL_KEY, true);
export const savePanelOpen = (open: boolean): void => write(PANEL_KEY, open);

const ARTIFACT_OPEN_KEY = "t3.artifactAutoOpen";
/**
 * The artifact panel opens by itself when an agent makes an artifact (roadmap/e-artifacts.md
 * E.6.1), unless the user closed it: closing turns this off, opening a card turns it on again.
 */
export const loadArtifactAutoOpen = (): boolean => read<boolean>(ARTIFACT_OPEN_KEY, true);
export const saveArtifactAutoOpen = (open: boolean): void => write(ARTIFACT_OPEN_KEY, open);
