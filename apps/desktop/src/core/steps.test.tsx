import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { clock, commandStep, failureSummary, groupSteps, prettyResult, stepOf, stepSummary } from "./steps";
import type { ThreadTool } from "./thread";
import { RunSteps } from "../views/RunSteps";

const tool = (over: Partial<ThreadTool>): ThreadTool => ({ callId: `c${Math.random()}`, toolId: "codex__execute", name: "", args: {}, status: "done", ...over });

describe("Steps in plain words", () => {
  it("names a command by what it does, never by the raw command", () => {
    expect(commandStep('powershell -NoProfile -Command "python -m pip install --upgrade ezdxf[draw]"')).toEqual({ kind: "pipInstall", target: "ezdxf" });
    expect(commandStep("uv pip install -q pdfplumber")).toEqual({ kind: "pipInstall", target: "pdfplumber" });
    expect(commandStep("npm install -g @openai/codex")).toEqual({ kind: "pkgInstall", target: "@openai/codex" });
    expect(commandStep('rg -n "Level 2" src')).toEqual({ kind: "searchFiles", target: "Level 2" });
    expect(commandStep("python C:\\work\\tools\\check_sheets.py --all")).toEqual({ kind: "script", target: "check_sheets.py" });
    expect(commandStep("C:\\Windows\\System32\\robocopy.exe a b")).toEqual({ kind: "command", target: "robocopy" });
  });

  it("names files, the web, Revit and AutoCAD", () => {
    expect(stepOf(tool({ toolId: "codex__read", args: { path: "D:\\Check\\notes\\spec.md" } }))).toEqual({ kind: "read", target: "spec.md" });
    expect(stepOf(tool({ toolId: "codex__other", name: '{"type":"webSearch","id":"exec-1"}', args: { query: "ezdxf hatch" } }))).toEqual({ kind: "web", target: "ezdxf hatch" });
    expect(stepOf(tool({ toolId: "codex__other", server: "t3lab-revit-mcp", name: "t3lab-revit-mcp: list_revit_instances" })).kind).toBe("revit");
    expect(stepOf(tool({ toolId: "claude__other", server: "t3lab-cad", name: "get_layers" })).kind).toBe("autocad");
    expect(stepOf(tool({ toolId: "codex__execute", args: { command: ["python", "-m", "pip", "install", "ezdxf"] } }))).toEqual({ kind: "pipInstall", target: "ezdxf" });
  });

  it("groups consecutive steps of the same kind and finds the running one", () => {
    const tools = [
      tool({ args: { command: "dir" } }),
      tool({ args: { command: "type a.txt" } }),
      tool({ toolId: "codex__read", args: { path: "a.txt" } }),
      tool({ args: { command: "python -m pip install ezdxf" }, status: "running" }),
      tool({ args: { command: "dir" }, status: "error", result: "Access denied" }),
    ];
    expect(groupSteps(tools).map((g) => [g.kind, g.tools.length])).toEqual([["command", 2], ["read", 1], ["pipInstall", 1], ["command", 1]]);
    const s = stepSummary(tools);
    expect([s.total, s.failed, s.current && stepOf(s.current).target]).toEqual([5, 1, "ezdxf"]);
    expect(clock(102_000)).toBe("1:42");
    expect(clock(3_725_000)).toBe("1:02:05");
  });

  it("shows one line while working: the count, the time and the current step", () => {
    const html = renderToStaticMarkup(<RunSteps tools={[tool({ args: { command: "dir" } }), tool({ args: { command: "python -m pip install ezdxf" }, status: "running" })]} running startedAt={Date.now() - 150_000} />);
    expect(html).toContain("Working, 2 steps, 2:3");
    expect(html).toContain("Installing a Python package");
    expect(html).toContain("ezdxf");
    expect(html).not.toContain("python -m pip");
    const done = renderToStaticMarkup(<RunSteps tools={[tool({}), tool({ status: "error" })]} running={false} wallMs={185_000} />);
    expect(done).toContain("2 steps, 1 failed, 3:05");
  });
});

describe("failed step rows: the reason in a few words", () => {
  const codex = JSON.stringify({ result: { content: [{ type: "text", text: "spawn EPERM" }], structuredContent: null, _meta: { "codex/nodeReplExecutionDurationMs": 39, "codex/telemetry": { a: 1 } } } });
  it("takes the text out of an MCP result envelope", () => {
    expect(failureSummary(codex)).toBe("spawn EPERM");
    expect(failureSummary(JSON.stringify({ content: [{ type: "text", text: "line one\nline two" }], isError: true }))).toBe("line one");
    expect(failureSummary(JSON.stringify({ error: { message: "Not found" } }))).toBe("Not found");
  });
  it("keeps plain text, first line only, and cuts long text", () => {
    expect(failureSummary("Not allowed: the user said no.\nDo not try again.")).toBe("Not allowed: the user said no.");
    expect(failureSummary("{not json")).toBe("{not json");
    expect(failureSummary("x".repeat(500)).length).toBe(160);
    expect(failureSummary(undefined)).toBe("");
  });
  it("pretty-prints JSON in the details", () => {
    expect(prettyResult(codex)).toContain('\n  "result": {');
    expect(prettyResult("plain")).toBe("plain");
  });
  it("the row shows the short reason, never the whole envelope", () => {
    const tool = { callId: "c1", toolId: "mcp__node_repl", name: "node_repl", status: "error", args: {}, result: codex } as unknown as ThreadTool;
    const html = renderToStaticMarkup(<RunSteps tools={[tool]} running={false} />);
    expect(html).not.toContain("codex/telemetry");
  });
});
