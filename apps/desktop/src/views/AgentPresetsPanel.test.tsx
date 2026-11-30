import { NO_CAPS, type ModelInfo, type ToolInfo } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ModelStep, TestResult, ToolsStep, WizardSteps, draftOf, emptyDraft, PresetSummary } from "./AgentPresetsPanel";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const tool = (server: string, name: string, risk: ToolInfo["risk"] = "read"): ToolInfo => ({ id: `${server}__${name}`, server, name, description: name, inputSchema: { type: "object" }, risk });

describe("agent wizard (Builder → Agents)", () => {
  it("lists the steps in order; only the model step opens before a model is chosen", () => {
    const html = renderToStaticMarkup(<WizardSteps step="model" onStep={noop} canLeaveModel={false} />);
    expect(text(html)).toContain("1 Model 2 Instructions 3 Tools 4 Knowledge 5 Test");
    expect(html.match(/disabled=""/g)).toHaveLength(4);
    expect(html).toContain('aria-current="step"');
  });

  it("the model step shows only the models the provider listed", () => {
    const models: ModelInfo[] = [{ id: "live-1", displayName: "Live model one", contextWindow: 1, maxOutput: 1, caps: { ...NO_CAPS }, source: "api" }];
    const html = renderToStaticMarkup(<ModelStep draft={{ ...emptyDraft("acc"), modelMode: "fixed", name: "Checker" }} set={noop} accounts={[{ id: "acc", kind: "mock", label: "Office server", credential: "none" }]} models={models} />);
    expect(html).toContain('<option value="live-1">Live model one</option>');
    expect(html).toContain("Office server");
    expect(html.match(/<option value="[^"]*"/g)!.filter((o) => o.includes("live")).length).toBe(1);
    const none = renderToStaticMarkup(<ModelStep draft={{ ...emptyDraft(""), modelMode: "fixed" }} set={noop} accounts={[]} models={undefined} />);
    expect(none).toMatch(/<select class="t3-select" disabled=""/);
  });

  it("the tools step groups tools by server, marks write tools and counts what is allowed", () => {
    const tools = [tool("revit", "get_elements"), tool("revit", "set_parameters", "write"), tool("files", "read"), tool("files", "write", "write")];
    const draft = { ...emptyDraft("a"), tools: { mode: "only" as const, servers: ["revit"], tools: ["files__read"], readOnly: true } };
    const html = renderToStaticMarkup(<ToolsStep draft={draft} set={noop} tools={tools} servers={[{ id: "revit", label: "Revit", kind: "builtin", status: "ready", toolCount: 2 }]} />);
    const plain = text(html);
    expect(plain).toContain("All of Revit");
    expect(plain).toContain("All of files");
    expect(plain).toContain("2 of 4 tools allowed.");
    // A whole server hides its single tools; the other server lists them, write tools tagged.
    expect(html).not.toContain(">get_elements<");
    expect(html).toContain(">read<");
    expect(html).toContain('class="t3-tag tag-write">write<');
  });

  it("the test result shows the answer, the tools used and the error", () => {
    const html = renderToStaticMarkup(<TestResult r={{ conversationId: "c", runId: "r", status: "failed", answer: "", toolsUsed: ["revit__get_elements"], error: "Stopped after 1 model turns." }} onOpen={noop} />);
    expect(text(html)).toContain("Failed Stopped after 1 model turns. Answer — Tools used revit__get_elements Open the test chat");
  });

  it("the list line says model, account, tools and knowledge", () => {
    const p = { ...draftOf({ id: "preset-x", name: "X", description: "", accountId: "a", model: "m1", reasoning: "off", instructions: "", tools: { mode: "only", servers: ["revit"], tools: [], readOnly: true }, knowledge: { mode: "only", kbIds: ["k1", "k2"] } }), id: "preset-x" };
    const html = renderToStaticMarkup(<PresetSummary p={{ ...p, description: "", tools: p.tools, knowledge: p.knowledge }} account="Cloud" />);
    expect(text(html).trim()).toBe("m1 · Cloud · tools: 1 picked (read only) · 2 knowledge bases");
  });
});
