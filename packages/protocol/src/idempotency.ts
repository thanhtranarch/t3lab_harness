import { z } from "zod";

/**
 * Optional idempotency key (docs/review-opencode-harnessrouter.md P3). A client that resends a
 * request after a reconnect or a double click with the same key gets the first result back; the
 * action does not run twice. Keys live for 10 minutes in the Core, across connections.
 *
 * In its own file so request maps that api.ts spreads (agentTeams.ts, planner.ts) can use it
 * without importing api.ts. api.ts re-exports it.
 */
export const ClientRequestIdSchema = z.string().min(8).max(100).regex(/^[A-Za-z0-9_.:-]+$/).optional();
