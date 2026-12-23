import type { DrawingRef, ImageAttachment, Project } from "@t3lab/protocol";
import type { DraftAttachment } from "./composer";
import type { LinkNote, LinkRefusal } from "./promptLink";
import { createContext, useContext } from "react";

export type View = "chat" | "inbox" | "today" | "drawings" | "models" | "knowledge" | "memory" | "batch" | "schedules" | "skills" | "agents" | "improve" | "connections" | "settings";

/** What the composer holds, kept while the user looks at a drawing. */
export interface Draft {
  text: string;
  images: ImageAttachment[];
  /** `@` mentions and files from disk, as chips (step 17). */
  attachments: DraftAttachment[];
}

/** What the banner of an opened prompt link shows: notes about parts that were ignored, or why the link was refused. */
export type LinkBanner =
  | { kind: "opened"; agent?: string; /** The team the link suggests (a hint). */ team?: string; notes: LinkNote[] }
  | { kind: "refused"; reason: LinkRefusal }
  /** The draft came from Start task on a Today card (BA09): the card's title, shown as data. */
  /** With `from: "knowledge"` it came from Ask in chat on a knowledge search, and `title` is the knowledge base. */
  | { kind: "task"; title: string; from?: "knowledge" };

/** What Start task on a Today card opens: a new chat in the card's project with the draft (BA09). */
export interface TaskDraft {
  prompt: string;
  /** The card's project; the current project when missing or unknown. */
  projectId?: string | null;
  title: string;
  /** Chips to add to the draft, already resolved by the Core. */
  attachments?: Draft["attachments"];
  from?: "knowledge";
}

export interface SkillDraft {
  projectId: string;
  body: string;
  truncated: boolean;
  /** "Save this run as a skill": a name and description from the run's request. */
  name?: string;
  description?: string;
  fromRun?: boolean;
}

/** A chat to open at the message of one of its runs. */
export interface ChatFocus {
  conversationId: string;
  runId: string;
}

/** What the project dialog opens on: the open project's settings (optionally at the folder), or a new project. */
export type ProjectDialogRequest = { mode: "edit"; focus?: "folder" } | { mode: "new" };

/**
 * State shared by views that the user moves between: the project, the open chat,
 * the composer draft and the open drawing. Views are unmounted when hidden, so it
 * lives in the App.
 */
export interface AppState {
  view: View;
  setView(v: View): void;
  /** The current project, picked in the project bar at the top of the app. Every view works on it. */
  projectId: string;
  setProjectId(id: string): void;
  /** All projects, as the Core listed them last; `project` is the current one. */
  projects: Project[];
  project: Project | undefined;
  /** Reads the project list again (after a change made elsewhere). */
  refreshProjects(): Promise<void>;
  /** Opens the project dialog: settings of the current project (at its folder field), or a new project. */
  openProjectDialog(request?: ProjectDialogRequest): void;
  /** Shows the welcome screen (first run) again, in the chat's place, until Start. */
  showWelcome(): void;
  conversationId: string | undefined;
  setConversationId(id: string | undefined): void;
  /** Opens a chat in the Chat view, scrolled to the message of a run when `runId` is given (Settings → Audit log). */
  openChatAt(conversationId: string, runId?: string): void;
  /** The run message `openChatAt` asked for; the chat clears it once it has scrolled there. */
  chatFocus: ChatFocus | undefined;
  clearChatFocus(): void;
  draft: Draft;
  setDraft(update: (d: Draft) => Draft): void;
  skillDraft: SkillDraft | undefined;
  setSkillDraft(draft: SkillDraft | undefined): void;
  /** The drawing on screen, or to open: set it and switch to the Drawings view. */
  drawing: DrawingRef | undefined;
  openDrawing(ref: DrawingRef): void;
  /** Adds an image to the chat draft and shows the chat. */
  attachToChat(image: ImageAttachment, text?: string): void;
  /**
   * Start task on a Today card (BA09): a new chat in the card's project, with the prompt put in its
   * composer as a draft (below any text already there) and a banner. Nothing is sent: the user reads
   * the draft and presses Send.
   */
  openTaskDraft(draft: TaskDraft): void;
  /** Set while the draft in the new chat came from a `t3lab://` link (F04) or a Today card: the banner above the composer. */
  linkBanner: LinkBanner | undefined;
  dismissLinkBanner(): void;
}

export const AppStateContext = createContext<AppState | null>(null);

export function useAppState(): AppState {
  const s = useContext(AppStateContext);
  if (!s) throw new Error("AppStateContext is missing");
  return s;
}
