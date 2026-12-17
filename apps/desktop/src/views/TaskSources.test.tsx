import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { TaskSourcesPanel } from "./AssistantSettings";

const noop = () => {};
const data = {
  mcp: [
    { serverId: "asana", label: "Asana", family: "asana", listTool: "asana__get_tasks", on: true },
    { serverId: "weather", label: "Weather", family: null, listTool: null, note: "No task map for this server: it is skipped.", on: false },
  ],
  acc: [{ projectId: "b.1", folderId: "urn:adsk.wipprod:fs.folder:co.x", label: "Models" }],
  accSignedIn: false,
  register: { file: "09_REG/Tracker.xlsx", columns: { due: "Deadline" } },
};

describe("task sources panel (BA22, BA24, BA25)", () => {
  it("lists MCP servers with notes, Docs folders, the register and Read now", () => {
    const html = renderToStaticMarkup(<TaskSourcesPanel data={data} onMcp={noop} onAccAdd={noop} onAccRemove={noop} onRegister={noop} onRead={noop} />);
    for (const s of ["Asana", "asana__get_tasks", "No task map for this server", "Models", "Sign in to Autodesk", 'value="09_REG/Tracker.xlsx"', 'value="Deadline"', "Read now"]) expect(html).toContain(s);
    expect(html).toMatch(/aria-checked="false" aria-label="Weather" disabled/);
  });
  describe("in Vietnamese", () => {
    beforeAll(() => setLanguagePref("vi", { remember: false }));
    afterAll(() => setLanguagePref("en", { remember: false }));
    it("labels it in Vietnamese", () => {
      expect(renderToStaticMarkup(<TaskSourcesPanel data={data} onMcp={noop} onAccAdd={noop} onAccRemove={noop} onRegister={noop} onRead={noop} />)).toContain("Nguồn việc của dự án này");
    });
  });
});
