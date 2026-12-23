/** BA22 MCP task sources (fake MCP), BA24 Autodesk Docs versions (fake APS), BA25 a register with due dates and critical flags. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { guardCsvText, type ApsNode, type AssistantTaskCard, type ToolServerInfo } from "@t3lab/protocol";
import { parseDocsLink } from "../src/assistant/accSource.js";
import { readRegisterRows, registerDate } from "../src/assistant/excelSource.js";
import type { McpToolsLike } from "../src/assistant/mcpSource.js";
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
