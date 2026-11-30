import type { DrawingRef, ImageAttachment } from "@t3lab/protocol";
import type { DraftAttachment } from "./composer";
import { createContext, useContext } from "react";

export type View = "chat" | "drawings" | "models" | "knowledge" | "memory" | "batch" | "skills" | "agents" | "improve" | "connections" | "settings";

/** What the composer holds, kept while the user looks at a drawing. */
export interface Draft {
  text: string;
  images: ImageAttachment[];
  /** `@` mentions and files from disk, as chips (step 17). */
  attachments: DraftAttachment[];
}

export interface SkillDraft {
  projectId: string;
  body: string;
  truncated: boolean;
}

/**
 * State shared by views that the user moves between: the project, the open chat,
 * the composer draft and the open drawing. Views are unmounted when hidden, so it
 * lives in the App.
 */
export interface AppState {
  view: View;
  setView(v: View): void;
  projectId: string;
  setProjectId(id: string): void;
  conversationId: string | undefined;
  setConversationId(id: string | undefined): void;
  draft: Draft;
  setDraft(update: (d: Draft) => Draft): void;
  skillDraft: SkillDraft | undefined;
  setSkillDraft(draft: SkillDraft | undefined): void;
  /** The drawing on screen, or to open: set it and switch to the Drawings view. */
  drawing: DrawingRef | undefined;
  openDrawing(ref: DrawingRef): void;
  /** Adds an image to the chat draft and shows the chat. */
  attachToChat(image: ImageAttachment, text?: string): void;
}

export const AppStateContext = createContext<AppState | null>(null);

export function useAppState(): AppState {
  const s = useContext(AppStateContext);
  if (!s) throw new Error("AppStateContext is missing");
  return s;
}
