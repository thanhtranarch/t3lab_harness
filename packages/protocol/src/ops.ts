/**
 * Who is doing what (the "Activity" panel) and the chat message queue kept by the Core.
 * The methods are registered with open schemas; the work package that implements them
 * writes the real schemas and result types in this file.
 */
import { z } from "zod";

const Open = z.object({}).passthrough();

export const OpsRequestSchemas = {
  /** Runs, queue, leases and limits at a glance. */
  "ops.status": Open,
  "ops.limits": Open,
  /** UI only. */
  "ops.setLimits": Open,
  /** Stops every run. UI only. */
  "ops.cancelAll": Open,
  "chatQueue.list": Open,
  "chatQueue.add": Open,
  "chatQueue.remove": Open,
  "chatQueue.move": Open,
  "chatQueue.resume": Open,
};

export interface OpsResults {
  "ops.status": unknown;
  "ops.limits": unknown;
  "ops.setLimits": unknown;
  "ops.cancelAll": unknown;
  "chatQueue.list": unknown;
  "chatQueue.add": unknown;
  "chatQueue.remove": unknown;
  "chatQueue.move": unknown;
  "chatQueue.resume": unknown;
}
