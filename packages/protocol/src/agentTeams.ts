/**
 * Agent teams (roadmap/n-agent-teams.md N01–N02; build design roadmap/n-agent-teams-plan.md NP.3.1).
 * A team is data: a name, 2–12 members, one of them the lead. A member is one agent of agents.list
 * with a role, a short brief and optional limits (model, tools, knowledge bases). An agent is in a
 * team at most once. A chat belongs to at most one team (`Conversation.team`); the lead is an
 * ordinary chat run that gives work to members with the existing Hub tools.
 *
 * Not to be confused with team sync (team.ts, `team.*`) or Teams posts (teamsCard.ts, `notify.teams.*`,
 * `teams.json`). Teams are kept in `agent-teams.json` in the data folder.
 *
 * This file must not import api.ts at run time: api.ts spreads AgentTeamsRequestSchemas. The one
 * import from api.ts is type-only (Conversation), as in connSettings.ts.
 */
import { z } from "zod";
import type { Conversation } from "./api.js";
import type { AgentKind } from "./agents.js";
import { AgentPresetKnowledgeSchema, AgentPresetToolsSchema, type AgentPreset, type AgentPresetTools } from "./agentPresets.js";
import { ModelChoiceSchema } from "./hub2.js";
import { ClientRequestIdSchema } from "./idempotency.js";

export const AGENT_TEAM_LIMITS = {
  /** Saved teams at most. */
  teams: 50,
  /** Members include the lead. */
  minMembers: 2,
  maxMembers: 12,
  roleChars: 60,
  briefChars: 2000,
  nameChars: 60,
  descriptionChars: 300,
  /** Members working at once: the default and the most (= HUB2_DEFAULTS.subagentsMax). */
  maxParallelDefault: 4,
  maxParallelMax: 6,
  /** teamChat.setLead's note. */
  noteChars: 4000,
  /** teamChat.status lists at most this many team chats. */
  statusChats: 100,
  /** At most one `team` push per chat in this time. */
  statusPushMs: 250,
} as const;

/** Team ids: made by the Core on the first save. */
export const AGENT_TEAM_ID_RE = /^team-[a-z0-9][a-z0-9_-]{0,47}$/;

export const AgentTeamMemberSchema = z.object({
  /** An id of agents.list. */
  agentId: z.string().min(1).max(100),
  /** "Clash", "Schedule QA". */
  role: z.string().trim().min(1).max(AGENT_TEAM_LIMITS.roleChars),
  /** What this member is for, in the team. */
  brief: z.string().max(AGENT_TEAM_LIMITS.briefChars).default(""),
  /** Only for an agent with caps.choosesModel (the Assistant); a model id from the account's live list. */
  model: ModelChoiceSchema.optional(),
  /** Narrows the agent's own tool scope. */
  tools: AgentPresetToolsSchema.optional(),
  /** Narrows its knowledge bases. */
  knowledge: AgentPresetKnowledgeSchema.optional(),
});
export type AgentTeamMember = z.infer<typeof AgentTeamMemberSchema>;
export type AgentTeamMemberInput = z.input<typeof AgentTeamMemberSchema>;

/** The error texts of the schema's own checks (also answered by agentTeams.save, NP.1.1). */
export const AGENT_TEAM_ONCE_MESSAGE = "An agent can be in a team once.";
export const AGENT_TEAM_LEAD_MESSAGE = "The lead must be one of the members.";

export const AgentTeamInputSchema = z
  .object({
    /** Made by the Core on the first save; kept after that. */
    id: z.string().regex(AGENT_TEAM_ID_RE, "team- and lower-case letters, digits, - and _").optional(),
    name: z.string().trim().min(1).max(AGENT_TEAM_LIMITS.nameChars),
    description: z.string().trim().max(AGENT_TEAM_LIMITS.descriptionChars).default(""),
    leadAgentId: z.string().min(1).max(100),
    /** Order = order on the map. */
    members: z.array(AgentTeamMemberSchema).min(AGENT_TEAM_LIMITS.minMembers).max(AGENT_TEAM_LIMITS.maxMembers),
    maxParallel: z.number().int().min(1).max(AGENT_TEAM_LIMITS.maxParallelMax).default(AGENT_TEAM_LIMITS.maxParallelDefault),
  })
  .superRefine((t, ctx) => {
    const seen = new Set<string>();
    t.members.forEach((m, i) => {
      if (seen.has(m.agentId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["members", i, "agentId"], message: AGENT_TEAM_ONCE_MESSAGE });
      seen.add(m.agentId);
    });
    if (!seen.has(t.leadAgentId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["leadAgentId"], message: AGENT_TEAM_LEAD_MESSAGE });
  });
export type AgentTeamInput = z.input<typeof AgentTeamInputSchema>;

/** A saved team (agent-teams.json: `{ teams: AgentTeam[] }`). */
export type AgentTeam = z.infer<typeof AgentTeamInputSchema> & {
  id: string;
  origin: "user" | "template" | "planner";
  templateId?: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** Why a member cannot take work now. */
export const TEAM_MEMBER_PROBLEMS = ["missing", "unavailable", "policy", "not_delegatable", "google_login"] as const;
export type TeamMemberProblem = (typeof TEAM_MEMBER_PROBLEMS)[number];

/** A member as agentTeams.list shows it, with live agent info. A device gets it without `brief`, `tools` and `knowledge`. */
export interface AgentTeamMemberInfo extends Omit<AgentTeamMember, "brief"> {
  brief?: string;
  name: string;
  kind?: AgentKind;
  vendor?: string;
  isLead: boolean;
  ready: boolean;
  problem?: TeamMemberProblem;
  detail?: string;
  /** The member's model, or the preset's fixed model / "Auto". */
  modelLabel?: string;
}

export interface AgentTeamInfo extends Omit<AgentTeam, "members"> {
  members: AgentTeamMemberInfo[];
  /** The lead is known, ready and allowed. */
  usable: boolean;
  /** Why not, in one sentence. */
  problem?: string;
}

/** A team template (agentTeams.templates): each member becomes an agent preset on the model the user picks. */
export interface AgentTeamTemplateMember {
  key: string;
  role: string;
  /** The preset's name. */
  name: string;
  description: string;
  /** The preset's harness instructions. */
  instructions: string;
  lead?: true;
  tools: AgentPresetTools;
}
export interface AgentTeamTemplate {
  id: string;
  name: string;
  description: string;
  members: AgentTeamTemplateMember[];
}

const STAGED_RULE = "Your changes follow the chat's permission mode: some are applied at once, others are staged for the user's review. Say which is which only from the tool results.";
const READ_ONLY_RULE = "You only read. When something needs a fix, describe it (element id, category, current value, proposed value) and leave the change to the user.";

/**
 * The built-in templates. Tool scopes use only `mode: "all"` and `readOnly`, so no tool server id is
 * guessed; the user narrows them on the map. No model is named here: the model is always the
 * user's pick from the provider's live list (agentTeams.fromTemplate).
 */
export const AGENT_TEAM_TEMPLATES: readonly AgentTeamTemplate[] = [
  {
    id: "bim-coordination",
    name: "BIM coordination",
    description: "A coordinator with four members: clashes, naming and standards, schedule checks and the specification.",
    members: [
      {
        key: "coordinator",
        role: "Coordinator",
        name: "Coordinator",
        description: "Leads the BIM coordination team: splits the request, checks the answers, reports one list.",
        instructions: [
          "You lead a BIM coordination team. The user talks to you; your members do the detailed checks.",
          "Split a coordination request into tasks for the members who fit: Clash, Naming and standards, Schedule QA, Spec reader.",
          "Give each task with its scope: the model, the views, sheets or categories, and what to report.",
          "Check the members' answers against each other: the same element named twice, a requirement that contradicts a finding.",
          "Give the user one list of findings, grouped by discipline and by who should fix what, with element ids.",
          "List the changes that are staged for review separately from the findings.",
          STAGED_RULE,
        ].join("\n"),
        lead: true,
        tools: { mode: "all", servers: [], tools: [], readOnly: false },
      },
      {
        key: "clash",
        role: "Clash",
        name: "Clash",
        description: "Reads clash sets and the model, groups clashes by cause and proposes who fixes what.",
        instructions: [
          "You review clashes for a BIM coordination team.",
          "Read the clash sets and the elements in the model they name.",
          "Group the clashes by cause (the same duct run, the same beam level, a missing opening), not one by one.",
          "For each group give the element ids, the disciplines involved and a proposal of who fixes what.",
          "Report the groups from the most clashes to the fewest.",
          READ_ONLY_RULE,
        ].join("\n"),
        tools: { mode: "all", servers: [], tools: [], readOnly: true },
      },
      {
        key: "naming",
        role: "Naming and standards",
        name: "Naming and standards",
        description: "Checks names of views, sheets, families and parameters against the project's naming rule; stages renames.",
        instructions: [
          "You check names for a BIM coordination team.",
          "Find the project's naming rule in its knowledge bases or instructions first; ask the lead when there is none.",
          "Check the names of views, sheets, families and parameters against it.",
          "Report each name that breaks the rule with its element id, the rule it breaks and the name it should have.",
          "Stage the renames for review when the lead asks for them; rename nothing else.",
          STAGED_RULE,
        ].join("\n"),
        tools: { mode: "all", servers: [], tools: [], readOnly: false },
      },
      {
        key: "schedule-qa",
        role: "Schedule QA",
        name: "Schedule QA",
        description: "Checks schedules and quantities for empty, doubled and out-of-range values.",
        instructions: [
          "You check schedules and quantities for a BIM coordination team.",
          "Read the schedules the lead names, or all schedules of the model when none is named.",
          "Look for empty required values, doubled rows or marks, and values out of the expected range.",
          "Report each problem row with its schedule, the element id, the field and the value.",
          "Give totals per schedule: rows checked and rows with a problem.",
          READ_ONLY_RULE,
        ].join("\n"),
        tools: { mode: "all", servers: [], tools: [], readOnly: true },
      },
      {
        key: "spec-reader",
        role: "Spec reader",
        name: "Spec reader",
        description: "Finds the requirement in the specification and other knowledge bases and quotes it with its citation.",
        instructions: [
          "You read the specification for a BIM coordination team.",
          "Search the specification and the project's other knowledge bases for the requirement the lead asks about.",
          "Quote the requirement word for word, with its citation (document, section, page).",
          "Say when two sources disagree, and quote both.",
          "Say plainly when you find nothing; never make a requirement up.",
          READ_ONLY_RULE,
        ].join("\n"),
        tools: { mode: "all", servers: [], tools: [], readOnly: true },
      },
    ],
  },
];

/** What a conversation row says about teams (the `team_json` column). */
export const ConversationTeamSchema = z.discriminatedUnion("role", [
  /** A team chat: its lead answers. `leadAgentId` starts as the team's lead and changes with teamChat.setLead. */
  z.object({ role: z.literal("lead"), teamId: z.string(), leadAgentId: z.string(), plannerSessionId: z.string().optional() }),
  /** A member's durable chat in a team chat (one per team chat and member). */
  z.object({ role: z.literal("member"), teamId: z.string(), parentConversationId: z.string(), memberAgentId: z.string() }),
  /** A "Plan with a team" chat. */
  z.object({ role: z.literal("planner"), plannerSessionId: z.string() }),
]);
export type ConversationTeam = z.infer<typeof ConversationTeamSchema>;

export type TeamRunState = "idle" | "running" | "waiting_user" | "failed" | "stopped" | "broken";
export type TeamMemberState = "idle" | "queued" | "running" | "waiting_approval" | "waiting_question" | "offline" | "missing";

export interface TeamMemberStatus {
  agentId: string;
  name: string;
  role: string;
  isLead: boolean;
  state: TeamMemberState;
  detail?: string;
  /** The team chat for the lead; the member's chat once it exists. */
  conversationId?: string;
  runId?: string;
  since?: string;
  /** Running now. */
  tool?: { name: string };
  lastTool?: { name: string; at: string };
  lastEnd?: "finished" | "failed" | "cancelled";
}

/** teamChat.status and the `team` push. */
export interface TeamChatStatus {
  conversationId: string;
  title: string;
  projectId: string | null;
  teamId: string;
  teamName: string;
  leadAgentId: string;
  state: TeamRunState;
  problem?: string;
  /** True when the saved team was removed (the chat still names it). */
  teamGone?: boolean;
  /** The lead's active run. */
  runId?: string;
  /** The lead first, then the team's order. */
  members: TeamMemberStatus[];
  /** Open approvals and questions whose chat is this team chat. */
  waiting: number;
  plannerSessionId?: string;
  updatedAt: string;
}

/* ── Events (stored in the team chat; events.ts EVENT_TYPES) ── */

export interface TeamAttachedPayload {
  teamId: string;
  teamName: string;
  leadAgentId: string;
  /** The members at that moment. */
  members: { agentId: string; name: string; role: string }[];
  by: "user" | "planner";
  plannerSessionId?: string;
}
export interface TeamDetachedPayload {
  teamId: string;
  teamName: string;
}
export interface TeamLeadChangedPayload {
  teamId: string;
  fromAgentId: string;
  fromLabel: string;
  toAgentId: string;
  toLabel: string;
  note?: string;
  /** The handoff summary text the new lead starts from. */
  summary: string;
  tokens: number;
}

/** `run.started.team`: the roster a run really had. */
export interface RunStartedTeam {
  teamId: string;
  teamName: string;
  role: "lead" | "member";
  leadAgentId: string;
  /** Members that could take work (never the lead). */
  members: string[];
  unavailable?: { agentId: string; problem: TeamMemberProblem }[];
}

/* ── RPC (NP.1.1) ── */

const ConversationIdSchema = z.string().min(1).max(100);

export const AgentTeamsRequestSchemas = {
  /** Every saved team with live member info, sorted by name. UI, and a device with send (members without brief, tools and knowledge). */
  "agentTeams.list": z.object({}),
  /** Adds (no id) or updates a team. UI only. */
  "agentTeams.save": z.object({ team: AgentTeamInputSchema }),
  /** Removes a team; its chats keep their history. `chats`: team chats that still name it. UI only. */
  "agentTeams.remove": z.object({ id: z.string().min(1).max(100) }),
  /** The built-in templates. UI only. */
  "agentTeams.templates": z.object({}),
  /** Makes one agent preset per template member on the account and model the user picked (a model of its live list), and the team. UI only. */
  "agentTeams.fromTemplate": z.object({
    templateId: z.string().min(1).max(64),
    accountId: z.string().min(1).max(200),
    model: z.string().min(1).max(300),
    name: z.string().trim().min(1).max(AGENT_TEAM_LIMITS.nameChars).optional(),
  }),
  /** Makes an existing chat a team chat. UI and a device with send. */
  "teamChat.attach": z.object({ conversationId: ConversationIdSchema, teamId: z.string().min(1).max(100), clientRequestId: ClientRequestIdSchema }),
  /** Takes a team chat out of its team. UI only. */
  "teamChat.detach": z.object({ conversationId: ConversationIdSchema }),
  /** Changes the lead of a team chat to another member. UI and a device with send. */
  "teamChat.setLead": z.object({
    conversationId: ConversationIdSchema,
    agentId: z.string().min(1).max(100),
    note: z.string().max(AGENT_TEAM_LIMITS.noteChars).optional(),
    clientRequestId: ClientRequestIdSchema,
  }),
  /** Team chats (role lead), newest first, or one chat. After the first call the Core pushes `{ type: "team" }`. UI and a device with read. */
  "teamChat.status": z.object({ conversationId: ConversationIdSchema.optional(), projectId: z.string().min(1).max(100).optional() }),
} as const;

export interface AgentTeamsResults {
  "agentTeams.list": AgentTeamInfo[];
  "agentTeams.save": AgentTeamInfo;
  "agentTeams.remove": { ok: boolean; chats: number };
  "agentTeams.templates": AgentTeamTemplate[];
  "agentTeams.fromTemplate": { team: AgentTeamInfo; presets: AgentPreset[] };
  "teamChat.attach": Conversation;
  "teamChat.detach": Conversation;
  "teamChat.setLead": { conversation: Conversation; handoffTokens: number };
  "teamChat.status": TeamChatStatus[];
}
