import { z } from "zod";

/**
 * The project menu (title bar): where the project lives, open its folder in another program, and
 * project scripts.
 *
 * - Openers: a fixed list of programs that can open the project's folder. The Core opens only the
 *   project's own folder, never a path from the request, and only programs it found on this PC.
 * - Project scripts: named commands the user saves for a project (for example a pyRevit or
 *   Dynamo command, or a build). They run only on the user's click, in a new, visible terminal
 *   window in the project's folder. Agents never see or run them, and paired phones cannot.
 *   The IT policy's `userTools: "off"` turns them off (no save, no run).
 *
 * All methods are for the PC's own UI only (DEVICE_NEVER_METHODS).
 */

/** files: File Explorer (Finder, the file manager). vscode: Visual Studio Code. terminal: Windows Terminal, else Command Prompt (Terminal on macOS). */
export const PROJECT_OPENERS = ["files", "vscode", "terminal"] as const;
export type ProjectOpenerId = (typeof PROJECT_OPENERS)[number];

/** One program that can open the project folder, and whether it is on this PC. */
export interface ProjectOpener {
  id: ProjectOpenerId;
  found: boolean;
}

export const PROJECT_SCRIPT_LIMITS = { maxPerProject: 20, nameChars: 60, commandChars: 2000 } as const;

export const ProjectScriptInputSchema = z.object({
  /** Leave out to add a new script. */
  id: z.string().min(1).max(40).optional(),
  name: z.string().trim().min(1).max(PROJECT_SCRIPT_LIMITS.nameChars),
  /** One command line, as typed in a terminal in the project folder. */
  command: z.string().trim().min(1).max(PROJECT_SCRIPT_LIMITS.commandChars),
});
export type ProjectScriptInput = z.infer<typeof ProjectScriptInputSchema>;

export interface ProjectScript {
  id: string;
  name: string;
  command: string;
}

/** Request schemas, spread into RequestSchemas in api.ts. */
export const ProjectMenuRequestSchemas = {
  /** The programs that can open a project folder on this PC. */
  "project.openers": z.object({}),
  /** Opens the project's folder in one of them. */
  "project.openIn": z.object({ projectId: z.string().min(1).max(100), opener: z.enum(PROJECT_OPENERS) }),
  "project.scripts": z.object({ projectId: z.string().min(1).max(100) }),
  "project.saveScript": z.object({ projectId: z.string().min(1).max(100), script: ProjectScriptInputSchema }),
  "project.removeScript": z.object({ projectId: z.string().min(1).max(100), id: z.string().min(1).max(40) }),
  /** Runs a saved script in a new terminal window in the project's folder (the user's click only). */
  "project.runScript": z.object({ projectId: z.string().min(1).max(100), id: z.string().min(1).max(40) }),
};

export interface ProjectMenuResults {
  "project.openers": ProjectOpener[];
  "project.openIn": { ok: true };
  "project.scripts": ProjectScript[];
  "project.saveScript": ProjectScript[];
  "project.removeScript": ProjectScript[];
  "project.runScript": { ok: true };
}
