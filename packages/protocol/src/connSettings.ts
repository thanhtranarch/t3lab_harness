/**
 * Connections → AI services → Providers and Agents settings kept by the Core (roadmap/h-providers.md, P02):
 * a display name per provider account (provider.rename) and a program path and environment
 * variables per external (ACP) agent (agents.setRuntime). Both are UI only (DEVICE_NEVER_METHODS).
 *
 * The environment variables are passed to the agent's own program when it starts (docs/architecture.md
 * 4.3 rule 3). The Core never opens the folders they point to and never writes a value to a log.
 * They are saved as plain text, so a key does not belong here.
 *
 * This file must not import api.ts (api.ts spreads these schemas).
 */
import { z } from "zod";
import type { AgentDescriptor } from "./agents.js";
import type { ProviderAccount } from "./api.js";

/** Longest display name of an account. */
export const ACCOUNT_LABEL_MAX = 80;
/** Most environment variables of one agent. */
export const RUNTIME_ENV_MAX = 20;
/** Longest value of one variable. */
export const RUNTIME_ENV_VALUE_MAX = 2000;
/** Longest program path. */
export const RUNTIME_PROGRAM_MAX = 1000;
/** A variable name the Core accepts. */
export const RUNTIME_ENV_NAME_RE = /^[A-Z_][A-Z0-9_]*$/;
/** Names the Core never sets for an agent (the program search path and the Node start options). */
export const RUNTIME_ENV_REFUSED: readonly string[] = ["PATH", "NODE_OPTIONS"];
/** Names that start like this belong to the Harness (T3_CORE_PORT, T3_CORE_TOKEN ...). */
export const RUNTIME_ENV_REFUSED_PREFIX = "T3_";

/** What the user set for one agent: the program to start instead of the one found, and the variables it gets. */
export interface AgentRuntimeSettings {
  program?: string;
  env?: Record<string, string>;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Why a variable name is refused, or undefined when it is allowed. */
export function runtimeEnvNameError(name: string): string | undefined {
  if (!RUNTIME_ENV_NAME_RE.test(name)) return `"${name}" is not a valid variable name: use capital letters, digits and _, and do not start with a digit`;
  if (RUNTIME_ENV_REFUSED.includes(name) || name.startsWith(RUNTIME_ENV_REFUSED_PREFIX)) return `${name} cannot be set here: it is used by the Harness or changes how every program starts`;
  return undefined;
}

export const ConnSettingsRequestSchemas = {
  /** Gives a provider account a display name. An empty name goes back to the default. UI only. */
  "provider.rename": z.object({
    accountId: z.string().min(1).max(200),
    label: z
      .string()
      .max(ACCOUNT_LABEL_MAX * 2, `The name has at most ${ACCOUNT_LABEL_MAX} characters`)
      .transform((s) => s.trim())
      .refine((s) => s.length <= ACCOUNT_LABEL_MAX, `The name has at most ${ACCOUNT_LABEL_MAX} characters`)
      .refine((s) => !CONTROL.test(s), "The name cannot hold line breaks or control characters"),
  }),
  /** Sets (replaces) the program path and environment variables of an external agent; an empty call clears them. UI only. */
  "agents.setRuntime": z.object({
    id: z.string().min(1).max(100),
    program: z
      .string()
      .max(RUNTIME_PROGRAM_MAX, `The program path has at most ${RUNTIME_PROGRAM_MAX} characters`)
      .refine((s) => !CONTROL.test(s), "The program path cannot hold line breaks or control characters")
      .optional(),
    env: z
      .record(z.string())
      .superRefine((env, ctx) => {
        const names = Object.keys(env);
        if (names.length > RUNTIME_ENV_MAX) ctx.addIssue({ code: "custom", message: `At most ${RUNTIME_ENV_MAX} environment variables` });
        for (const n of names) {
          const bad = runtimeEnvNameError(n);
          if (bad) ctx.addIssue({ code: "custom", message: bad });
          const v = env[n]!;
          if (v.length > RUNTIME_ENV_VALUE_MAX) ctx.addIssue({ code: "custom", message: `${n}: a value has at most ${RUNTIME_ENV_VALUE_MAX} characters` });
          if (v.includes("\0")) ctx.addIssue({ code: "custom", message: `${n}: a value cannot hold a NUL character` });
        }
      })
      .optional(),
  }),
};

export interface ConnSettingsResults {
  "provider.rename": ProviderAccount;
  "agents.setRuntime": AgentDescriptor;
}
