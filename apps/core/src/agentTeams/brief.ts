/**
 * The texts a team run starts from (roadmap/n-agent-teams-plan.md NP.3.4): the lead's roster brief,
 * added to the harness instructions of every lead run in a team chat, and the two lines a member's
 * prompt starts with. Plain English text; the roster is read live from the team at each run start.
 */
import type { TeamMemberProblem } from "@t3lab/protocol";

/** How much of a member's brief the lead's roster shows. */
export const BRIEF_ROSTER_CHARS = 200;

/** One member line of the roster: available, or with the reason it cannot take work now. */
export interface BriefMember {
  agentId: string;
  name: string;
  role: string;
  brief: string;
  problem?: TeamMemberProblem;
  detail?: string;
}

export interface LeadBriefInput {
  teamName: string;
  /** Every member except the lead, in the team's order. */
  members: BriefMember[];
  /** Members at once (subagents_run). */
  maxParallel: number;
  /** chat.send memberId: the member the user addressed this message to. */
  addressed?: { name: string; role: string };
}

const PROBLEM_WORDS: Record<TeamMemberProblem, string> = {
  missing: "the agent is missing",
  unavailable: "not ready",
  policy: "turned off by your organization's policy",
  not_delegatable: "\"Can be delegated to\" is off",
  google_login: "signs in with a Google account",
};

/** Why a member cannot take work, in a few words: the agent's own detail when it has one. */
export function problemText(problem: TeamMemberProblem, detail?: string): string {
  const d = detail?.trim();
  return d ? d : PROBLEM_WORDS[problem];
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The lead's roster brief (NP.3.4). */
export function leadBrief(o: LeadBriefInput): string {
  const lines = [
    `You lead the team "${o.teamName}" in T3Lab Harness. The user talks to you. You give work to your members and you answer the user.`,
    "Members (agent id — name — role: brief):",
    ...o.members.map((m) => {
      const head = `- ${m.agentId} — ${m.name} — ${m.role}`;
      if (m.problem) return `${head}: not available now (${problemText(m.problem, m.detail)})`;
      const brief = oneLine(m.brief).slice(0, BRIEF_ROSTER_CHARS);
      return brief ? `${head}: ${brief}` : head;
    }),
    `Give one task with agent_delegate, or several at once with subagents_run (at most ${o.maxParallel} at once).`,
    "Only these members can take work. Members cannot give work to others; they answer you.",
    "Changes follow the chat's permission mode: some are applied at once, others are staged for the user's review. Say which is which only from the tool results.",
    "Before you call a tool, say in one sentence whom you give work to.",
  ];
  if (o.addressed) lines.push(`The user addressed this message to ${o.addressed.name} (${o.addressed.role}). Give it to them.`);
  return lines.join("\n");
}

/** The two lines in front of a member's prompt (NP.3.4): its role in the team, and its brief when it has one. */
export function memberPreface(o: { role: string; teamName: string; leadName: string; brief?: string }): string {
  const first = `You are "${o.role}" in the team "${o.teamName}", led by ${o.leadName}.`;
  const brief = o.brief?.trim();
  return brief ? `${first}\n${brief}` : first;
}
