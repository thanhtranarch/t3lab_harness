/**
 * Planner prompts (roadmap/n-agent-teams-plan.md NP.3.5, task N03a): the instructions every run in
 * a planner chat gets, and the step prompt the plan driver sends to the team chat's lead. Plain
 * English text; the agent answers in the user's language as usual.
 */
import type { PlannerSession, PlanStep } from "@t3lab/protocol";

/** Added (as `instructionsExtra`) to a run in a planner chat while the session is `drafting` or `proposed`. */
export function plannerInstructions(o: { suggestedTeam?: { id: string; name: string } }): string {
  const lines = [
    'This is a "Plan with a team" chat. Your job: understand what the user wants, then propose a plan',
    "and a team with the plan_propose tool. You do not do the work and you cannot give work to agents.",
    "1. Ask what you need to know. Read the project with the read tools when it helps.",
    "2. Call agents_list to see the agents and the saved teams. Prefer a saved team that fits.",
    "3. Call plan_propose with 1–20 steps. A step is one piece of work the team's lead can finish and",
    '   report on. Say in each step what "done" means.',
    "4. After plan_propose, end your turn. The user accepts, edits or asks for changes.",
  ];
  if (o.suggestedTeam) lines.push(`The user suggests the team "${o.suggestedTeam.name}" (${o.suggestedTeam.id}).`);
  return lines.join("\n");
}

const count = (s: PlannerSession, st: PlanStep["state"]) => s.steps.filter((x) => x.state === st).length;

/** In any other session state: one line, so the agent can answer questions about the progress. */
export function plannerProgressLine(s: PlannerSession): string {
  const parts = [`${count(s, "done")} done`, `${count(s, "running")} running`, `${count(s, "todo")} to do`];
  if (count(s, "failed")) parts.push(`${count(s, "failed")} failed`);
  if (count(s, "skipped")) parts.push(`${count(s, "skipped")} skipped`);
  return `This chat planned "${s.title ?? "a plan"}" (plan ${s.state}; ${s.steps.length} steps: ${parts.join(", ")}). plan_propose is not available now: the plan was accepted. Answer questions about its progress.`;
}

/** The instructions for a run in a planner chat, by the session's state. */
export function plannerExtra(s: PlannerSession, suggestedTeam?: { id: string; name: string }): string {
  return s.state === "drafting" || s.state === "proposed" ? plannerInstructions(suggestedTeam ? { suggestedTeam } : {}) : plannerProgressLine(s);
}

const STEP_WORD: Record<PlanStep["state"], string> = { todo: "to do", running: "now", done: "done", failed: "failed", skipped: "skipped" };
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The text the driver sends to the lead for the step at `index` (0-based). */
export function stepPrompt(s: PlannerSession, index: number, member?: { name: string; role: string }): string {
  const step = s.steps[index]!;
  const lines = [`Plan "${s.title ?? "Plan"}", step ${index + 1} of ${s.steps.length}: ${step.title}`];
  if (step.detail.trim()) lines.push(step.detail.trim());
  if (member) lines.push(`Suggested member: ${member.name} (${member.role}).`);
  lines.push(`Steps of the plan: ${s.steps.map((x, i) => `${i + 1}. ${x.title} — ${i === index ? "now" : STEP_WORD[x.state]}`).join(" · ")}`);
  const results = s.steps
    .map((x, i) => (x.state === "done" && x.summary ? `${i + 1}. ${clip(x.summary.replace(/\s+/g, " ").trim(), 200)}` : undefined))
    .filter((x): x is string => !!x);
  if (results.length) lines.push(`Results so far: ${results.join(" · ")}`);
  lines.push("Do this step with your team. Then answer with: what was done, what is staged for the user's", "review, and what is still open.");
  return lines.join("\n");
}

/** The plan as the markdown artifact plan_propose writes in the planner chat (NP.1.3, task N03b). */
export function planMarkdown(p: {
  title: string;
  summary?: string;
  steps: { title: string; detail: string; memberAgentId?: string }[];
  teamName: string;
  leadAgentId: string;
  members: { agentId: string; role: string; brief?: string }[];
  nameOf: (agentId: string) => string;
}): string {
  const one = (t: string) => t.replace(/\s+/g, " ").trim();
  const lines = [`# ${one(p.title)}`, ""];
  if (p.summary?.trim()) lines.push(p.summary.trim(), "");
  lines.push(`## Team: ${one(p.teamName)}`, "");
  const lead = p.members.filter((m) => m.agentId === p.leadAgentId);
  for (const m of [...lead, ...p.members.filter((x) => x.agentId !== p.leadAgentId)]) {
    const mark = m.agentId === p.leadAgentId ? " (lead)" : "";
    const brief = m.brief?.trim() ? `: ${clip(one(m.brief), 200)}` : "";
    lines.push(`- **${one(m.role)}**${mark} — ${one(p.nameOf(m.agentId))} (\`${m.agentId}\`)${brief}`);
  }
  lines.push("", "## Steps", "");
  p.steps.forEach((s, i) => {
    const who = s.memberAgentId ? ` — suggested: ${one(p.nameOf(s.memberAgentId))}` : "";
    lines.push(`${i + 1}. **${one(s.title)}**${who}`);
    for (const l of s.detail.trim().split(/\r?\n/)) if (l.trim()) lines.push(`   ${l.trimEnd()}`);
  });
  lines.push("", "Nothing runs until the user accepts. Every change the team makes is staged for review.");
  return lines.join("\n");
}
