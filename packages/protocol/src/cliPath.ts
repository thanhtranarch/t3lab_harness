/**
 * The `t3lab` CLI on PATH (Welcome page): is the command found in a terminal, and "Add to PATH"
 * for the current user only. Windows: the user's PATH (HKCU\Environment), no admin rights.
 */
import { z } from "zod";

export interface CliPathStatus {
  /** The folder with the bundled `t3lab` command; none in a build without it (development). */
  dir?: string;
  /** The `t3lab` that a new terminal finds first (this folder or another copy), if any. */
  found?: string;
  /** The bundled folder is on PATH: in this process's PATH or (Windows) in the saved user PATH. */
  onPath: boolean;
  /** "Add to PATH" can run here: Windows, a bundled folder that is not on PATH yet, CLI access allowed. */
  canAdd: boolean;
  /** The IT policy turns CLI access off (cliAccess "off"): nothing is offered. */
  policyOff: boolean;
  /** win32, darwin, linux: other systems show the folder to add in a shell profile. */
  platform: string;
}

export const CliPathRequestSchemas = {
  /** UI only. Reads PATH (and, on Windows, the user PATH in the registry). Changes nothing. */
  "cli.pathStatus": z.object({}).passthrough(),
  /** UI only. Adds the bundled CLI folder to the current user's PATH (Windows, no admin). */
  "cli.addToPath": z.object({}).passthrough(),
};

export interface CliPathResults {
  "cli.pathStatus": CliPathStatus;
  "cli.addToPath": CliPathStatus;
}
