/** BA22 MCP task sources (fake MCP), BA24 Autodesk Docs versions (fake APS), BA25 a register with due dates and critical flags. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { guardCsvText, type ApsNode, type AssistantTaskCard, type ToolServerInfo } from "@t3lab/protocol";
import { parseDocsLink } from "../src/assistant/accSource.js";
import { readRegisterRows, registerDate } from "../src/assistant/excelSource.js";
import type { McpToolsLike } from "../src/assistant/mcpSource.js";
import type { GraphClient } from "../src/assistant/msGraph/graph.js";
import { plannerTasks, taskSignal, todoTasks } from "../src/assistant/msGraph/tasks.js";
import { put, setup, tempFolder } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

function fakeMcp(calls: string[]): McpToolsLike {
  const servers: ToolServerInfo[] = [
    { id: "asana", label: "Asana", kind: "mcp", status: "ready", toolCount: 2 } as unknown as ToolServerInfo,
    { id: "weather", label: "Weather", kind: "mcp", status: "ready", toolCount: 1 } as unknown as ToolServerInfo,
    { id: "issues", label: "Issues", kind: "builtin", status: "ready", toolCount: 2 } as unknown as ToolServerInfo,
  ];
  return {
    serverInfo: () => servers,
    list: () => [
      { id: "asana__create_task", server: "asana", name: "create_task", risk: "write" },
      { id: "asana__get_tasks", server: "asana", name: "get_tasks", risk: "read" },
      { id: "weather__forecast", server: "weather", name: "forecast", risk: "read" },
    ],
    call: async (id) => {
      calls.push(id);
      return { isError: false, text: JSON.stringify({ data: [
        { gid: "1201", name: "Re-route the duct at L12", due_on: "2026-12-18", assignee: { name: "Minh" }, completed: false, permalink_url: "https://app.asana.com/0/1/1201" },
        { gid: "1202", name: "Old task", completed: true },
        { name: "no id" },
      ] }) };
    },
  };
}

describe("task sources (BA22, BA24, BA25)", () => {
  it("an MCP server with a map gives signals from its read tool only; an unknown server is skipped with a note", async () => {
    const calls: string[] = [];
    const { service, project } = setup({ start: "2026-12-14T02:00:00.000Z", extra: { mcpTools: fakeMcp(calls) } });
    const rows = service.taskSources(project.id).mcp;
    expect(rows.map((r) => [r.serverId, r.family, r.listTool])).toEqual([["asana", "asana", "asana__get_tasks"], ["weather", null, null]]);
    service.setTaskSources(project.id, { mcp: { serverId: "asana", on: true } });
    service.setTaskSources(project.id, { mcp: { serverId: "weather", on: true } });
    const r = await service.readTaskSources(project.id);
    expect(calls).toEqual(["asana__get_tasks"]);
    expect(r.signals).toBe(2);
    expect(r.notes).toEqual(["Weather: No task map for this server: it is skipped."]);
    const card = service.cards(project.id).cards.find((c) => c.title.includes("Re-route")) as AssistantTaskCard;
    expect(card.zone?.value).toBe("t-l12");
    expect(card.due?.date).toBe("2026-12-18");
    expect((await service.readTaskSources(project.id)).signals).toBe(0);
  });

  it("a new version of a model in Docs gives one update", async () => {
    let version = 1;
    const docs = { signedIn: () => true, contents: async (): Promise<ApsNode[]> => [
      { kind: "item", id: "urn:item:1", itemId: "urn:item:1", name: "Tower_STR.rvt", versionNumber: version, modified: "2026-12-14T01:00:00.000Z", modifiedBy: "Huy" },
      { kind: "folder", id: "urn:folder:2", name: "Archive" },
    ] };
    const { service, project } = setup({ start: "2026-12-14T02:00:00.000Z", extra: { accDocs: docs } });
    const link = "https://acc.autodesk.com/docs/files/projects/0f8a2b3c-1d2e-4f50-8a9b-0c1d2e3f4a5b?folderUrn=urn%3Aadsk.wipprod%3Afs.folder%3Aco.AbCdEf&viewModel=detail";
    expect(parseDocsLink(link)).toMatchObject({ projectId: "b.0f8a2b3c-1d2e-4f50-8a9b-0c1d2e3f4a5b", folderId: "urn:adsk.wipprod:fs.folder:co.AbCdEf" });
    expect(() => service.setTaskSources(project.id, { accAdd: "https://example.com/x" })).toThrow();
    service.setTaskSources(project.id, { accAdd: link });
    expect((await service.readTaskSources(project.id)).signals).toBe(0); // the first read is a baseline
    version = 2;
    const r = await service.readTaskSources(project.id);
    expect(r.signals).toBe(1);
    const cards = service.cards(project.id).cards.filter((c) => c.title.includes("Tower_STR.rvt"));
    expect(cards.length).toBe(1);
    expect(cards[0]!.kind).toBe("update");
    expect((await service.readTaskSources(project.id)).signals).toBe(0);
  });

  it("a register row with a due date raises the card's rank, with the reason shown", async () => {
    const root = tempFolder();
    put(root, "09_REG/Tracker.csv", "ID,Task,Due,Critical,Zone,Owner\nT1,Fire stopping at L12 riser,17/12/2026,yes,L12,Minh\nT2,Paint samples for the lobby,,,Lobby,Lan\n", Date.now());
    const { service, project } = setup({ folder: root, start: "2026-12-14T02:00:00.000Z" });
    service.setTaskSources(project.id, { register: { file: "09_REG/Tracker.csv", columns: {} } });
    const r = await service.readTaskSources(project.id);
    expect(r.signals).toBe(2);
    const list = service.cards(project.id).cards;
    const t1 = list.find((c) => c.title.includes("Fire stopping")) as AssistantTaskCard;
    const t2 = list.find((c) => c.title.includes("Paint samples"))!;
    expect(t1.due?.date).toBe("2026-12-17");
    expect(t1.critical).toBe(true);
    expect(list.findIndex((c) => c.id === t1.id)).toBeLessThan(list.findIndex((c) => c.id === t2.id));
    expect(t1.rankWhy!.join(" ")).toMatch(/Due|due/);
    expect(t1.rankWhy!.join(" ")).toContain("critical path");
    expect(registerDate("46000")).toBe("2025-12-09");
  });

  it("reads a register this app exported without the apostrophe of its guarded cells", () => {
    const root = tempFolder();
    put(root, "r.csv", guardCsvText('ID,Task\nT1,"- seal, riser"\nT2,\'quoted\n'), Date.now());
    expect(readRegisterRows(join(root, "r.csv"))).toEqual([["ID", "Task"], ["T1", "- seal, riser"], ["T2", "'quoted"]]);
  });
});

describe("closed at the source (TK15)", () => {
  const tasksOf = (service: ReturnType<typeof setup>["service"], projectId: string) => service.cards(projectId, { closed: true }).cards.filter((c) => c.kind === "task") as AssistantTaskCard[];

  it("a register row and an MCP item reported closed move their cards to Done; a missing row does not", async () => {
    const root = tempFolder();
    put(root, "r.csv", "ID,Task,Status\nT1,Fire stopping at the riser,open\nT2,Paint samples for the lobby,open\n", Date.now());
    let completed = false;
    const tools = fakeMcp([]);
    tools.call = async () => ({ isError: false, text: JSON.stringify([{ gid: "9", name: "Re-route the duct", completed }]) });
    const { service, project } = setup({ folder: root, start: "2026-12-14T02:00:00.000Z", extra: { mcpTools: tools } });
    service.setTaskSources(project.id, { register: { file: "r.csv", columns: {} } });
    service.setTaskSources(project.id, { mcp: { serverId: "asana", on: true } });
    await service.readTaskSources(project.id);
    expect(tasksOf(service, project.id).map((c) => c.state)).toEqual(["proposed", "proposed", "proposed"]);

    completed = true;
    put(root, "r.csv", "ID,Task,Status\nT1,Fire stopping at the riser,done\n", Date.now());
    await service.readTaskSources(project.id);
    const state = (word: string) => tasksOf(service, project.id).find((c) => c.title.includes(word))!.state;
    expect([state("Fire stopping"), state("Re-route"), state("Paint")]).toEqual(["done", "done", "proposed"]);
  });

  // The fake Graph only: not tried on a real tenant.
  it("a To Do or Planner task read back as completed closes its card; a missing task or a failed read does not", async () => {
    const lists = [{ kind: "todo" as const, id: "l", name: "Punch" }, { kind: "planner" as const, id: "p", name: "Plan" }];
    let todo: object[] = [{ id: "t1", title: "Send the sections", status: "notStarted" }, { id: "t2", title: "Order the sleeves", status: "notStarted" }];
    let plan: object[] = [{ id: "k1", title: "Coordinate grid C4", percentComplete: 0 }];
    let failCompleted = false;
    let projectId = "";
    const graph = {
      get: async (url: string) => {
        if (url.startsWith("/planner/")) return { value: plan };
        const done = decodeURIComponent(url).includes("status eq 'completed'");
        if (done && failCompleted) throw new Error("503");
        return { value: todo.filter((t) => ((t as { status: string }).status === "completed") === done) };
      },
    } as unknown as GraphClient;
    const outlook = {
      drafts: async () => {
        const out = [];
        for (const l of lists) for (const t of l.kind === "todo" ? await todoTasks(graph, l.id) : await plannerTasks(graph, l.id)) out.push(taskSignal(projectId, t, l, new Date())!);
        return out;
      },
    };
    const { service, project, clock } = setup({ start: "2026-12-14T02:00:00.000Z", extra: { outlook } });
    projectId = project.id;
    await service.scan();
    const states = () => Object.fromEntries(tasksOf(service, projectId).map((c) => [c.title.replace("Follow up: ", ""), c.state]));
    const open = { "Send the sections": "proposed", "Order the sleeves": "proposed", "Coordinate grid C4": "proposed" };
    expect(states()).toEqual(open);

    clock.t += 3_600_000;
    failCompleted = true;
    todo = [{ id: "t1", title: "Send the sections", status: "completed" }]; // t2 was deleted
    plan = []; // k1 was deleted
    await service.scan();
    expect(states()).toEqual(open);

    failCompleted = false;
    plan = [{ id: "k1", title: "Coordinate grid C4", percentComplete: 100 }, { id: "k2", title: "Never seen", percentComplete: 100 }];
    await service.scan();
    expect(states()).toEqual({ "Send the sections": "done", "Order the sleeves": "proposed", "Coordinate grid C4": "done" });
    expect(service.cards(projectId, { closed: true }).cards).toHaveLength(3);
  });
});
