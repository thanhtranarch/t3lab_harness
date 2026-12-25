/**
 * To Do lists and Planner plans → assistant signals (card BA25; roadmap AB.4). Delegated Graph reads
 * with Tasks.Read only: the lists and plans the user picked for a project, never written back.
 *
 * Each open task is one signal; a moved due date is a new signal on the same thread, so it lands on
 * the same card with the new date. A high-importance To Do task or an urgent Planner task is marked
 * critical (a rank hint). A task read back as completed reports that it is closed (TK15). Task text is untrusted: kept as data, cut short, never obeyed.
 */
import type { TaskListInfo } from "@t3lab/protocol";
import type { SignalDraft } from "../localSources.js";
import type { GraphClient } from "./graph.js";
import { isoUtc, plainText } from "./mail.js";

interface Page<T> {
  value?: T[];
  "@odata.nextLink"?: string;
}

export interface GraphTodoTask {
  id: string;
  title?: string | null;
  status?: string | null;
  importance?: string | null;
  createdDateTime?: string | null;
  dueDateTime?: { dateTime?: string | null; timeZone?: string | null } | null;
  body?: { content?: string | null; contentType?: string | null } | null;
}

export interface GraphPlannerTask {
  id: string;
  title?: string | null;
  percentComplete?: number | null;
  priority?: number | null;
  createdDateTime?: string | null;
  dueDateTime?: string | null;
}

/** Pages read per list or plan per check, at most. */
const MAX_PAGES = 5;

async function pages<T>(graph: GraphClient, first: string, purpose: string, signal?: AbortSignal, max = MAX_PAGES): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = first;
  for (let i = 0; next && i < max; i++) {
    const page: Page<T> = await graph.get(next, purpose, signal ? { signal } : {});
    out.push(...(page.value ?? []));
    next = page["@odata.nextLink"];
  }
  return out;
}

/** The account's To Do lists and the Planner plans it is in (Tasks.Read). */
export async function listTaskLists(graph: GraphClient, signal?: AbortSignal): Promise<TaskListInfo[]> {
  const lists = await pages<{ id: string; displayName?: string | null }>(graph, "/me/todo/lists?$select=id,displayName", "To Do lists", signal, 3);
  const plans = await pages<{ id: string; title?: string | null }>(graph, "/me/planner/plans?$select=id,title", "Planner plans", signal, 3);
  return [
    ...lists.map((l) => ({ kind: "todo" as const, id: l.id, name: plainText(l.displayName, 200) || l.id })),
    ...plans.map((p) => ({ kind: "planner" as const, id: p.id, name: plainText(p.title, 200) || p.id })),
  ];
}

/**
 * The open tasks of a To Do list, then the ones read back as completed (one page, the latest changed),
 * so their cards can be closed (TK15). A failed second read gives only the open ones: it closes nothing.
 */
export async function todoTasks(graph: GraphClient, listId: string, signal?: AbortSignal): Promise<GraphTodoTask[]> {
  const all = await pages<GraphTodoTask>(graph, `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$filter=${encodeURIComponent("status ne 'completed'")}`, "To Do tasks", signal);
  const done = await pages<GraphTodoTask>(graph, `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$filter=${encodeURIComponent("status eq 'completed'")}&$orderby=${encodeURIComponent("lastModifiedDateTime desc")}&$top=100`, "To Do completed tasks", signal, 1).catch(() => []);
  return [...all.filter((t) => t.status !== "completed"), ...done.filter((t) => t.status === "completed")];
}

/** The tasks of a Planner plan, completed ones too. */
export async function plannerTasks(graph: GraphClient, planId: string, signal?: AbortSignal): Promise<GraphPlannerTask[]> {
  return pages<GraphPlannerTask>(graph, `/planner/plans/${encodeURIComponent(planId)}/tasks`, "Planner tasks", signal);
}

const dateOf = (s: string | null | undefined): string | undefined => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : undefined);

/** One task as a signal of the "planner" source; a completed one as a report that it is closed. */
export function taskSignal(projectId: string, t: GraphTodoTask | GraphPlannerTask, list: TaskListInfo, now: Date): SignalDraft | undefined {
  const title = plainText(t.title, 200);
  if (!title) return undefined;
  const todo = list.kind === "todo";
  const due = todo ? dateOf((t as GraphTodoTask).dueDateTime?.dateTime) : dateOf((t as GraphPlannerTask).dueDateTime);
  const critical = todo ? (t as GraphTodoTask).importance === "high" : ((t as GraphPlannerTask).priority ?? 5) <= 1;
  const from = todo ? "To Do" : "Planner";
  const body = todo ? plainText((t as GraphTodoTask).body?.content, 400) : "";
  const time = isoUtc(t.createdDateTime) ?? now.toISOString();
  const scope = `${list.kind}:${list.id}`;
  if (todo ? (t as GraphTodoTask).status === "completed" : ((t as GraphPlannerTask).percentComplete ?? 0) >= 100) {
    return {
      input: { projectId, source: "planner", externalId: `${scope}:${t.id}:completed`, threadId: `${scope}:${t.id}`, time: now.toISOString(), title: `Completed: ${title}`, excerpt: `${from}: ${list.name}`, kind: "fyi" },
      hints: { event: "closed", itemTitle: title, label: `${from}: ${list.name}` },
    };
  }
  return {
    input: {
      projectId,
      source: "planner",
      externalId: `${scope}:${t.id}:${due ?? "none"}`,
      threadId: `${scope}:${t.id}`,
      time,
      title,
      excerpt: [body, due ? `Due ${due}` : "", `${from}: ${list.name}`].filter(Boolean).join(". "),
      kind: "request",
    },
    hints: { event: "new", itemTitle: title, label: `${from}: ${list.name}`, ...(due ? { due: { date: due, from } } : {}), ...(critical ? { critical: true } : {}) },
  };
}
