/**
 * Navigation links from a Teams card (roadmap TM04): `t3lab://approvals?conversation=…&request=…` opens the
 * chat where an approval waits, `t3lab://schedules?schedule=…` opens a scheduled check. `t3lab://open` (the
 * website's Use on desktop button, V07) only brings the app to the front; its parameters are ignored. Like prompt links
 * they only open a view: nothing is approved, sent or changed, and the ids are untrusted text, so they are
 * checked against a strict pattern. Pure; the Shell only hands the text over (src-tauri/src/links.rs).
 */
import { LINK_MAX_CHARS, LINK_SCHEME } from "./promptLink";

export type NavLink =
  | { kind: "approvals"; conversationId: string; requestId?: string }
  | { kind: "schedules"; scheduleId?: string }
  | { kind: "open" };

const ID = /^[A-Za-z0-9][\w.-]{0,99}$/;

const id = (v: string | null): string | undefined => (v && ID.test(v.trim()) ? v.trim() : undefined);

/** The navigation a link asks for, or undefined (a prompt link, another action, a bad id, a malformed link). Never throws. */
export function parseNavLink(raw: string): NavLink | undefined {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text.toLowerCase().startsWith(`${LINK_SCHEME}//`) || text.length > LINK_MAX_CHARS) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if ((url.pathname !== "" && url.pathname !== "/") || url.username || url.password) return undefined;
  const host = url.hostname.toLowerCase();
  if (host === "open") return { kind: "open" };
  if (host === "approvals") {
    const conversationId = id(url.searchParams.get("conversation"));
    if (!conversationId) return undefined;
    const requestId = id(url.searchParams.get("request"));
    return { kind: "approvals", conversationId, ...(requestId ? { requestId } : {}) };
  }
  if (host === "schedules") {
    const scheduleId = id(url.searchParams.get("schedule"));
    return { kind: "schedules", ...(scheduleId ? { scheduleId } : {}) };
  }
  return undefined;
}

let pendingSchedule: string | undefined;
/** The scheduled check a link named, kept until the schedules view takes it (once). */
export const setPendingSchedule = (scheduleId: string | undefined): void => void (pendingSchedule = scheduleId);
export function takePendingSchedule(): string | undefined {
  const v = pendingSchedule;
  pendingSchedule = undefined;
  return v;
}
