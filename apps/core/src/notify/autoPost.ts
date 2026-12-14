/**
 * Posts to Teams without a click (roadmap TM03, TM04). Two kinds of post, both opt-in:
 *  - the result of a scheduled run, when the schedule's own `teamsPost` switch is on;
 *  - an "approval waiting" card (no approve button), through `approvalWaiting()`.
 * Both need the IT policy's `teamsAutoPost: "on"` (default off; teamsPosts "off" also stops them) and a
 * webhook URL for the project. A failed post is logged (never with the URL) and never changes the run.
 */
import { approvalDeepLink, approvalWaitingCard, scheduleDeepLink, scheduleRunCard, type PermissionRequestedPayload, type Schedule, type ScheduleRun, type TeamsCardLanguage, type TeamsResult } from "@t3lab/protocol";
import type { BusEvent } from "@t3lab/protocol";
import type { TeamsNotifier } from "./teams.js";

export interface TeamsAutoPosterDeps {
  teams: Pick<TeamsNotifier, "post" | "entry">;
  /** The chat an approval waits in: its project and title. */
  conversation?: (id: string) => { projectId?: string | null; title?: string } | undefined;
  /** The IT policy's teamsAutoPost (which includes teamsPosts). */
  allowed: () => boolean;
  projectName: (projectId: string) => string | undefined;
  lang: () => TeamsCardLanguage;
  /** The paired web app's address for the phone link (Tailscale or Wi-Fi), if one is on. */
  pairBase: () => string | undefined;
  log?: (line: string) => void;
}

export class TeamsAutoPoster {
  /** Request ids already posted (bounded). */
  private readonly posted = new Set<string>();

  constructor(private readonly d: TeamsAutoPosterDeps) {}

  /** Bus listener: a `permission.requested` event of a project chat with approval cards on posts its card. */
  onEvent = (e: BusEvent): void => {
    if (e.type !== "permission.requested") return;
    const chat = this.d.conversation?.(e.conversationId);
    if (!chat?.projectId) return;
    const req = e.payload as PermissionRequestedPayload;
    void this.approvalWaiting(chat.projectId, e.conversationId, chat.title, req);
  };

  /** A scheduled run ended: post its result when allowed. Returns what happened (tests); never throws. */
  async scheduleEnded(schedule: Schedule, run: ScheduleRun): Promise<TeamsResult | undefined> {
    if (!schedule.teamsPost || !this.d.allowed()) return undefined;
    if (run.state === "running") return undefined;
    const projectName = this.d.projectName(schedule.projectId);
    const card = scheduleRunCard({
      title: schedule.title, state: run.state, ...(projectName ? { projectName } : {}), ...(run.endedAt ? { endedAt: run.endedAt } : {}),
      ...(run.checks ? { checks: run.checks } : {}), questions: run.questions.length, ...(run.usage?.tokens ? { tokens: run.usage.tokens } : {}),
      deepLink: scheduleDeepLink(schedule.id), lang: this.d.lang(),
    });
    return this.send(schedule.projectId, card);
  }

  /** An approval is waiting in a chat of the project: post the card with the app link and the phone link. */
  async approvalWaiting(projectId: string, conversationId: string, chatTitle: string | undefined, req: Pick<PermissionRequestedPayload, "requestId" | "name" | "server" | "risk">): Promise<TeamsResult | undefined> {
    if (!this.d.allowed() || !this.d.teams.entry(projectId)?.approvalCards) return undefined;
    // Once per waiting approval.
    if (this.posted.has(req.requestId)) return undefined;
    this.posted.add(req.requestId);
    if (this.posted.size > 500) this.posted.delete(this.posted.values().next().value as string);
    const projectName = this.d.projectName(projectId);
    const pairUrl = this.d.pairBase();
    const card = approvalWaitingCard({
      toolName: req.name, server: req.server, risk: req.risk, ...(chatTitle ? { chatTitle } : {}), ...(projectName ? { projectName } : {}),
      deepLink: approvalDeepLink(conversationId, req.requestId), ...(pairUrl ? { pairUrl } : {}), lang: this.d.lang(),
    });
    return this.send(projectId, card);
  }

  private async send(projectId: string, card: Parameters<TeamsNotifier["post"]>[1]): Promise<TeamsResult | undefined> {
    try {
      const r = await this.d.teams.post(projectId, card);
      if (!r.ok && r.reason !== "no_url") (this.d.log ?? ((l) => console.error(l)))(`[core] Teams auto-post not sent: ${r.reason}`);
      return r;
    } catch (err) {
      (this.d.log ?? ((l) => console.error(l)))(`[core] Teams auto-post failed: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }
}
