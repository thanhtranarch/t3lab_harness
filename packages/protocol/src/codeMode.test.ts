import { describe, expect, it } from "vitest";
import { formatScriptResult, schemaType, searchTools, toolAccessor, toolIndex, toolSignature, type CodeTool } from "./codeMode.js";
import type { JsonSchema } from "./provider.js";

const t = (name: string, description: string, inputSchema: JsonSchema, risk?: CodeTool["risk"]): CodeTool => ({ spec: { name, description, inputSchema }, ...(risk ? { risk } : {}) });

const TOOLS: CodeTool[] = [
  t("revit__query_elements", "Lists elements of a category with chosen parameters. Large models return many rows.", { type: "object", properties: { category: { type: "string" }, fields: { type: "array", items: { type: "string" } }, limit: { type: "integer" } }, required: ["category"] }, "read"),
  t("revit__set_parameter", "Sets one parameter on elements.", { type: "object", properties: { ids: { type: "array", items: { type: "integer" } }, name: { type: "string" }, value: { anyOf: [{ type: "string" }, { type: "number" }] } }, required: ["ids", "name", "value"] }, "write"),
  t("files__read", "Reads a text file of the project folder.", { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, "read"),
  t("mcp-x__do-it", "Odd names.", { type: "object", properties: {} }),
];

describe("Code Mode signatures and search", () => {
  it("turns JSON Schema into short types", () => {
    expect(schemaType({ type: "string", enum: ["a", "b"] })).toBe('"a" | "b"');
    expect(schemaType({ type: "array", items: { type: "integer" } })).toBe("number[]");
    expect(schemaType({ type: "array", items: { anyOf: [{ type: "string" }, { type: "number" }] } })).toBe("(string | number)[]");
    expect(schemaType({ type: ["string", "null"] })).toBe("string");
    expect(schemaType({ type: "object", properties: { a: { type: "object", properties: { b: { type: "object", properties: { c: { type: "string" } } } } } } })).toBe("{ a?: { b?: object } }");
    expect(schemaType({ type: "object", properties: { "x-y": { type: "boolean" } }, required: ["x-y"] })).toBe('{ "x-y": boolean }');
    expect(schemaType(undefined)).toBe("any");
  });

  it("writes one line per tool with its risk", () => {
    expect(toolSignature(TOOLS[0]!)).toBe("await tools.revit.query_elements({ category: string, fields?: string[], limit?: number }) // read. Lists elements of a category with chosen parameters.");
    expect(toolSignature(TOOLS[1]!)).toMatch(/^await tools\.revit\.set_parameter\(\{ ids: number\[\], name: string, value: string \| number \}\) \/\/ writes, asks\./);
    expect(toolSignature(TOOLS[3]!)).toBe('await call("mcp-x__do-it", {}) // Odd names.');
    expect(toolAccessor("mcp-x__do-it")).toBe('call("mcp-x__do-it", …)');
  });

  it("lists servers, ranks by name first and caps the results", () => {
    expect(toolIndex(TOOLS)).toBe("revit: query_elements, set_parameter\nfiles: read\nmcp-x: do-it");
    const hits = searchTools(TOOLS, { query: "set parameter" }).split("\n");
    expect(hits[0]).toMatch(/set_parameter/);
    expect(searchTools(TOOLS, { server: "files" })).toMatch(/^await tools\.files\.read/);
    expect(searchTools(TOOLS, { query: "elements", limit: 1 })).toMatch(/\(1 more; narrow the query or raise the limit\.\)$/);
    expect(searchTools(TOOLS, {})).toContain("revit: query_elements, set_parameter");
    expect(searchTools(TOOLS, { query: "zebra" })).toMatch(/^No tool matches "zebra"\. Servers: revit, files, mcp-x\./);
  });

  it("formats what a script gives back", () => {
    expect(formatScriptResult({ output: "3 doors", value: "", report: { calls: 4, failed: 0, denied: 0, cpuMs: 120 } })).toBe("3 doors\n[script: 4 tool calls, 0.1 s]");
    expect(formatScriptResult({ output: "", value: "", report: { calls: 1, failed: 1, denied: 1, cpuMs: 0, error: "ToolError: no" } })).toBe("Error: ToolError: no\n[script: 1 tool call, 1 failed, 1 denied, 0.0 s]");
    expect(formatScriptResult({ output: "", value: "", report: { calls: 0, failed: 0, denied: 0, cpuMs: 0 } })).toMatch(/printed nothing/);
  });
});
