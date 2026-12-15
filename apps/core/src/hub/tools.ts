/**
 * The Hub tools in the tool host (5.4), for the native agent: agents_list, agent_delegate,
 * ask_user, and the Hub 2 tools pipeline_run, parallel_judge, group_chat, handoff, memory_search and
 * memory_save, history_search, subagents_run, ask_later (scheduled runs only) and plan_propose (planner runs only). knowledge_search is the knowledge__search tool it already has, and
 * skill_propose is skills__propose. External agents reach the same code through the Hub's MCP server.
 * The artifact tools for external agents (HUB_ARTIFACT_TOOL_DEFS) are the native agent's artifacts__*.
 */
import { AGENT_TEAM_LIMITS, HISTORY_SEARCH_LIMIT, HUB2_DEFAULTS, MEMORY_KINDS, PLANNER_LIMITS, ROUND_ROBIN, SCHEDULE_LIMITS, type ToolServerInfo } from "@t3lab/protocol";
import { HUB_TOOL_SERVER, type Runner } from "../orchestrator/runner.js";
import { ARTIFACT_TOOL_DEFS } from "../tools/artifacts.js";
import type { CallContext, ToolDef, ToolOutput, ToolServer } from "../tools/types.js";
import type { Hub } from "./hub.js";

const STEP = {
  type: "object",
  properties: {
    agentId: { type: "string", description: "Agent id from agents_list" },
    instruction: { type: "string", description: "What this step does. {{task}} and {{previous}} are replaced by the task and the previous step's output; without them both are added." },
  },
  required: ["agentId", "instruction"],
  additionalProperties: false,
};

export const HUB_TOOL_DEFS: ToolDef[] = [
  {
    name: "agents_list",
    title: "List agents",
    description: "List the other agents you can give a task to with agent_delegate: id, name, kind, what they can do, and the user's saved pipelines. Agents that are off, not installed, or signed in with a Google account are never listed. In a team chat the lead sees only its team's members (with role and brief), and a member sees nobody.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    risk: "read",
  },
  {
    name: "agent_delegate",
    title: "Ask another agent",
    description:
      "Give a task to another agent (id from agents_list) and wait for its answer. It works in its own chat linked to this one; its file and Revit changes go to this chat's change set for the user to review, and its approvals are asked here. " +
      "Use it for work another agent is better at, above all the agents the user made for this work (agent presets, discipline agents). One delegate at a time. Returns the agent's final answer and a short run summary. " +
      "In a team chat only the team's members can take work, each in its own member chat; a member cannot give work to anyone.",
    inputSchema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Agent id from agents_list" },
        task: { type: "string", description: "What the agent should do, in full sentences" },
        context: { type: "string", description: "Facts it needs: file names, element ids, what you found so far" },
        expectedOutput: { type: "string", description: "The form of the answer you want back, e.g. a table or a yes/no with reasons" },
      },
      required: ["agentId", "task"],
      additionalProperties: false,
    },
    risk: "execute",
    selfApproval: true,
  },
  {
    name: "ask_user",
    title: "Ask the user",
    description: "Ask the user a question in the chat and wait for the answer. Use it only when you cannot go on without the user's choice. It cannot approve anything: approvals are always the user's own action.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "One short, clear question" },
        options: { type: "array", items: { type: "string" }, maxItems: 6, description: "Suggested answers (optional); the user may type another" },
      },
      required: ["question"],
      additionalProperties: false,
    },
    risk: "read",
  },
  {
    name: "ask_later",
    title: "Ask the user later",
    description:
      "Only in a scheduled run (the user is not at the PC): file a question for the user to answer later in \"Needs you\", and go on at once. It does not wait and you never get the answer in this run. " +
      "Give fixed choices (2 to 6); a choice's follow_up is the message a new chat run gets when the user picks it (leave it out to only record the answer). Pass the element ids the question is about in objects, so the user can select them. " +
      `The same question about the same elements is filed once (it is marked as seen again). At most ${SCHEDULE_LIMITS.questionsPerRun} questions per run, fewer if the schedule says so.`,
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: `One clear question with the facts the user needs to decide (at most ${SCHEDULE_LIMITS.textMax} characters)` },
        choices: {
          type: "array",
          minItems: SCHEDULE_LIMITS.choicesMin,
          maxItems: SCHEDULE_LIMITS.choicesMax,
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: `The button text (at most ${SCHEDULE_LIMITS.labelMax} characters)` },
              follow_up: { type: "string", description: "What a follow-up run should do when the user picks this choice (optional)" },
            },
            required: ["label"],
            additionalProperties: false,
          },
        },
        objects: {
          type: "object",
          description: "The elements the question is about (optional)",
          properties: {
            host: { type: "string", description: "revit, autocad, sketchup, archicad or tekla" },
            document: { type: "string", description: "The document's title or path" },
            ids: { type: "array", items: { type: ["string", "integer"] }, maxItems: SCHEDULE_LIMITS.idsPerQuestion, description: "Element ids" },
          },
          required: ["host", "ids"],
          additionalProperties: false,
        },
      },
      required: ["question", "choices"],
      additionalProperties: false,
    },
    // It changes nothing in the project or the model: it only files a question for the user.
    risk: "read",
  },
  {
    name: "pipeline_run",
    title: "Run a pipeline",
    description:
      "Run agents one after another on a task: each step gets the task and the previous step's output. Give a saved pipeline's id (agents_list shows them) or the steps. " +
      "Same rules as agent_delegate: the steps' changes go to this chat's change set and their approvals are asked here. Returns the last step's output.",
    inputSchema: {
      type: "object",
      properties: {
        pipelineId: { type: "string", description: "A saved pipeline's id" },
        steps: { type: "array", items: STEP, minItems: 1, maxItems: HUB2_DEFAULTS.pipelineMaxSteps, description: "The steps, when there is no saved pipeline" },
        task: { type: "string", description: "The task the first step starts from" },
      },
      required: ["task"],
      additionalProperties: false,
    },
    risk: "execute",
    selfApproval: true,
  },
  {
    name: "parallel_judge",
    title: "Ask several agents, then judge",
    description:
      `Give the same task to ${HUB2_DEFAULTS.parallelMin} to ${HUB2_DEFAULTS.parallelMax} agents at once; then a judge agent compares the answers against the rubric and picks one or merges them, with its reason. ` +
      "Each agent's changes are staged apart; only the chosen answer's changes stay for the user's review. The run's token budget is split between the agents and the judge.",
    inputSchema: {
      type: "object",
      properties: {
        agentIds: { type: "array", items: { type: "string" }, minItems: HUB2_DEFAULTS.parallelMin, maxItems: HUB2_DEFAULTS.parallelMax, description: "Different agent ids from agents_list" },
        judgeId: { type: "string", description: "The agent that compares the answers" },
        task: { type: "string", description: "The task every agent gets" },
        rubric: { type: "string", description: "How the judge compares the answers (optional)" },
      },
      required: ["agentIds", "judgeId", "task"],
      additionalProperties: false,
    },
    risk: "execute",
    selfApproval: true,
  },
  {
    name: "subagents_run",
    title: "Open subagents",
    description:
      `Open ${HUB2_DEFAULTS.subagentsMin} to ${HUB2_DEFAULTS.subagentsMax} subagents at once, each with its own task, and wait until all of them answer. Use it to split independent work (one discipline, sheet set or check per subagent) or to get several agents' views. ` +
      "Each subagent is an agent from agents_list; a native agent (choosesModel) can run on a model you name from agents_list's model lists, and may be opened more than once. Before you call it, tell the user in one short sentence which subagents you open. " +
      "Each works in its own chat; its file and Revit changes are staged there for the user's review and its approvals are asked here. The run's token budget is split between the subagents and you. Returns every subagent's answer. " +
      "In a team chat: members only, each member once, at most the team's limit at once, and each member runs on its own model in its member chat.",
    inputSchema: {
      type: "object",
      properties: {
        subagents: {
          type: "array",
          minItems: HUB2_DEFAULTS.subagentsMin,
          maxItems: HUB2_DEFAULTS.subagentsMax,
          items: {
            type: "object",
            properties: {
              agentId: { type: "string", description: "Agent id from agents_list" },
              task: { type: "string", description: "This subagent's own task, in full sentences" },
              model: {
                type: "object",
                description: "Only for a native agent: a provider account and model from agents_list's model lists",
                properties: { accountId: { type: "string" }, model: { type: "string" } },
                required: ["accountId", "model"],
                additionalProperties: false,
              },
            },
            required: ["agentId", "task"],
            additionalProperties: false,
          },
          description: "The subagents and their tasks",
        },
        context: { type: "string", description: "Facts every subagent needs: file names, element ids, what you found so far" },
      },
      required: ["subagents"],
      additionalProperties: false,
    },
    risk: "execute",
    selfApproval: true,
  },
  {
    name: "group_chat",
    title: "Start a group chat",
    description:
      `Let ${HUB2_DEFAULTS.groupMin} to ${HUB2_DEFAULTS.groupMax} agents discuss a task in one shared conversation, one speaker at a time. The moderator picks who speaks next: "${ROUND_ROBIN}" (the agents take turns), or an agent id (it reads the transcript and names the next speaker, or ends the chat). ` +
      `It stops when the moderator says it is done or after maxTurns turns (default ${HUB2_DEFAULTS.groupTurns}, at most ${HUB2_DEFAULTS.groupTurnsMax}). Same rules as agent_delegate: changes go to this chat's change set, approvals are asked here, and every turn counts for this run's budget. Returns the conversation.`,
    inputSchema: {
      type: "object",
      properties: {
        agentIds: { type: "array", items: { type: "string" }, minItems: HUB2_DEFAULTS.groupMin, maxItems: HUB2_DEFAULTS.groupMax, description: "Different agent ids from agents_list" },
        moderator: { type: "string", description: `"${ROUND_ROBIN}" (default), or the id of the agent that picks each speaker` },
        task: { type: "string", description: "What the agents discuss or work out together" },
        maxTurns: { type: "integer", minimum: 1, maximum: HUB2_DEFAULTS.groupTurnsMax, description: `Speaker turns at most (default ${HUB2_DEFAULTS.groupTurns})` },
      },
      required: ["agentIds", "task"],
      additionalProperties: false,
    },
    risk: "execute",
    selfApproval: true,
  },
  {
    name: "handoff",
    title: "Hand the chat to another agent",
    description:
      "Hand this chat to another agent (id from agents_list): it continues in the same chat after your turn, with a summary of the chat, its open change sets and the memories. " +
      "The user is asked every time and may say no. Use it when the other agent should do the rest of the work, not for one task (use agent_delegate for that). Not in a team chat: there only the user changes the lead.",
    inputSchema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Agent id from agents_list" },
        note: { type: "string", description: "What the next agent should do first, and why you hand over" },
      },
      required: ["agentId", "note"],
      additionalProperties: false,
    },
    // The Hub asks the user itself, after it checked the target (an approval card every time).
    risk: "execute",
    selfApproval: true,
  },
  {
    name: "memory_search",
    title: "Search memories",
    description: "Search the memories the user saved for this project and for all projects (active ones only). Returns id, kind, scope and text.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Words to look for" } }, required: ["query"], additionalProperties: false },
    risk: "read",
  },
  {
    name: "memory_save",
    title: "Propose a memory",
    description:
      `Propose one short fact for the user to remember in this project. It is only a proposal: it is not used until the user accepts it, and the user may edit or reject it. At most ${HUB2_DEFAULTS.memoryProposalsPerRun} per run.`,
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...MEMORY_KINDS], description: "fact, preference, decision or glossary" },
        body: { type: "string", description: "One short fact, in full words" },
      },
      required: ["kind", "body"],
      additionalProperties: false,
    },
    risk: "write",
    selfApproval: true,
  },
  {
    name: "history_search",
    title: "Search past chats",
    description:
      "Search the messages of this project's earlier chats (the user's messages and the answers; tool results are not searched). " +
      "Returns snippets with the chat id, title, message id and date, best first. Use it to find what was decided or done before. Read only.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to look for; every word must appear" },
        limit: { type: "integer", minimum: 1, maximum: HISTORY_SEARCH_LIMIT, description: "Most snippets to return (default 10)" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    risk: "read",
  },
  {
    name: "plan_propose",
    title: "Propose a plan",
    description:
      'Only in a "Plan with a team" chat: propose a plan and the team that does it, for the user to accept, edit or change. It only proposes: nothing runs until the user accepts, and then the team\'s lead does the steps one by one. ' +
      "Call agents_list first to see the agents a team may contain and the saved teams; prefer a saved team that fits ({ teamId }), else name a new team with 2 to 12 members, the lead included, each agent once. " +
      `A step is one piece of work the lead can finish and report on; say in its detail what "done" means. 1 to ${PLANNER_LIMITS.steps} steps. Proposing again replaces the proposal (a new revision). At most ${PLANNER_LIMITS.proposalsPerRun} per run. After it, end your turn.`,
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: PLANNER_LIMITS.titleChars, description: "The plan's title, one line" },
        summary: { type: "string", maxLength: PLANNER_LIMITS.summaryChars, description: "Shown above the steps: the goal and how the team gets there" },
        steps: {
          type: "array",
          minItems: 1,
          maxItems: PLANNER_LIMITS.steps,
          items: {
            type: "object",
            properties: {
              title: { type: "string", minLength: 1, maxLength: PLANNER_LIMITS.titleChars, description: "The step, one line" },
              detail: { type: "string", maxLength: PLANNER_LIMITS.detailChars, description: 'What the lead should get done in this step, and what "done" means' },
              memberAgentId: { type: "string", description: "A hint: the team member (agent id) who should do it" },
            },
            required: ["title", "detail"],
            additionalProperties: false,
          },
        },
        team: {
          description: "A saved team ({ teamId }, from agents_list), or a new team",
          anyOf: [
            { type: "object", properties: { teamId: { type: "string", description: "A saved team's id from agents_list" } }, required: ["teamId"], additionalProperties: false },
            {
              type: "object",
              properties: {
                name: { type: "string", minLength: 1, maxLength: AGENT_TEAM_LIMITS.nameChars, description: "The new team's name" },
                leadAgentId: { type: "string", description: "The lead's agent id; the lead is one of the members" },
                members: {
                  type: "array",
                  minItems: AGENT_TEAM_LIMITS.minMembers,
                  maxItems: AGENT_TEAM_LIMITS.maxMembers,
                  items: {
                    type: "object",
                    properties: {
                      agentId: { type: "string", description: "Agent id from agents_list" },
                      role: { type: "string", minLength: 1, maxLength: AGENT_TEAM_LIMITS.roleChars, description: "Its role in the team, e.g. \"Clash\"" },
                      brief: { type: "string", maxLength: AGENT_TEAM_LIMITS.briefChars, description: "What this member is for" },
                    },
                    required: ["agentId", "role"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["name", "leadAgentId", "members"],
              additionalProperties: false,
            },
          ],
        },
      },
      required: ["title", "steps", "team"],
      additionalProperties: false,
    },
    risk: "write",
    selfApproval: true,
  },
];

/** Hub tool name → the artifacts tool it is (roadmap/e-artifacts.md 3.3). */
export const HUB_ARTIFACT_TOOLS = { artifact_create: "create", artifact_update: "update", artifact_read: "read" } as const;

/**
 * artifact_create, artifact_update and artifact_read as an external agent sees them over MCP. They
 * are the native agent's artifacts tools under Hub names (the Hub maps them to artifacts__*, so the
 * limits, the credential check, the chat scope and the events are the same). They are not in
 * HUB_TOOL_DEFS: the native agent already has artifacts__* and would see each tool twice.
 */
export const HUB_ARTIFACT_TOOL_DEFS: ToolDef[] = (Object.entries(HUB_ARTIFACT_TOOLS) as [keyof typeof HUB_ARTIFACT_TOOLS, string][]).map(([hubName, name]) => {
  const def = ARTIFACT_TOOL_DEFS.find((t) => t.name === name)!;
  const rename = (s: string) => s.replace(/artifacts\.create or artifacts\.list/g, "artifact_create").replace(/artifacts\.(create|update|read)/g, "artifact_$1");
  const schema = JSON.parse(rename(JSON.stringify(def.inputSchema))) as ToolDef["inputSchema"];
  return { ...def, name: hubName, description: `${rename(def.description)} The artifact belongs to the chat you answer in.`, inputSchema: schema };
});

export class HubToolServer implements ToolServer {
  readonly id = HUB_TOOL_SERVER;
  readonly label = "Hub";
  readonly kind = "builtin" as const;

  constructor(private readonly hub: () => Hub | undefined, private readonly runner: () => Runner | undefined) {}

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  info(): ToolServerInfo {
    return { id: this.id, label: this.label, kind: this.kind, status: "ready", detail: "Agents calling each other: list, delegate, pipeline, parallel + judge, subagents, group chat, handoff, ask the user, memories, past chats (5.4)", toolCount: HUB_TOOL_DEFS.length };
  }

  listTools(): ToolDef[] {
    return HUB_TOOL_DEFS;
  }

  async call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput> {
    const hub = this.hub();
    const run = ctx.runId ? this.runner()?.run(ctx.runId) : undefined;
    if (!hub || !run) return { text: "Hub tools work only inside a chat run.", isError: true };
    return hub.call(name, args, run, { ...(ctx.callId ? { callId: ctx.callId } : {}), ...(ctx.callEventId ? { callEventId: ctx.callEventId } : {}) }, ctx.signal ?? run.signal);
  }
}
