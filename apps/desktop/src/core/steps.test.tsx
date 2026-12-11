import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TOOL_ROWS_MODES, clock, commandStep, failureSummary, groupSteps, prettyResult, runStepBlocks, stepOf, stepSummary, stepsShown, stepsView, type ToolRowsMode } from "./steps";
import { emptyThread, pendingPermission, type ThreadMessage, type ThreadState, type ThreadTool } from "./thread";
import { RunSteps } from "../views/RunSteps";
import { PermissionCard } from "../views/PermissionCard";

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

  it("shimmers the label of the running step only while the run runs", () => {
    const running = renderToStaticMarkup(<RunSteps tools={[tool({}), tool({ args: { command: "python -m pip install ezdxf" }, status: "running" })]} running startedAt={Date.now() - 5_000} />);
    expect(running).toContain("steps-now t3-shimmer");
    expect(running.match(/t3-shimmer/g)).toHaveLength(1);
    const done = renderToStaticMarkup(<RunSteps tools={[tool({}), tool({ status: "error" })]} running={false} wallMs={5_000} />);
    expect(done).not.toContain("t3-shimmer");
    expect(renderToStaticMarkup(<RunSteps tools={[tool({})]} running mode="none" />)).toContain("steps-title t3-shimmer");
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

describe("tool rows in chat: all / failed / none", () => {
  const msg = (id: string, runId: string, toolCallIds: string[], text = ""): ThreadMessage => ({ id, role: "assistant", text, reasoning: "", streaming: false, runId, toolCallIds });
  const t1 = tool({ callId: "t1", args: { command: "dir" } });
  const t2 = tool({ callId: "t2", args: { command: "type a.txt" }, status: "error", result: "Access denied" });
  const t3 = tool({ callId: "t3", toolId: "codex__read", args: { path: "a.txt" } });
  const ask = tool({ callId: "ask", toolId: "revit__set_parameter", server: "t3lab-revit-mcp", name: "set_parameter", status: "asking", requestId: "r1" });
  const thread = (running: boolean, tools = [t1, t2, t3, ask]): ThreadState => ({
    ...emptyThread,
    tools: Object.fromEntries(tools.map((x) => [x.callId, x])),
    messages: [msg("call:1", "run1", ["t1", "t2"]), msg("call:2", "run1", tools.slice(2).map((x) => x.callId)), msg("a1", "run1", [], "Done.")],
    ...(running ? { activeRun: { runId: "run1", model: "m" } } : {}),
  });

  it("all: the whole block as before; failed and none: a Working line and only the failed steps", () => {
    expect(stepsView([t1, t2], true, "all")).toEqual({ kind: "all" });
    expect(stepsView([t1, t2], true, "failed")).toEqual({ kind: "quiet", working: true, failed: [t2] });
    expect(stepsView([t1, t2], false, "failed")).toEqual({ kind: "quiet", working: false, failed: [t2] });
    expect(stepsView([t1, t2], true, "none")).toEqual({ kind: "quiet", working: true, failed: [] });
    expect(stepsShown(stepsView([t1, t2], false, "none"))).toBe(false);
    expect(stepsShown(stepsView([t1, t3], false, "failed"))).toBe(false);
  });

  it("renders the three modes", () => {
    const all = renderToStaticMarkup(<RunSteps tools={[t1, t2, t3]} running={false} mode="all" />);
    expect(all).toContain("3 steps, 1 failed");
    const failedRunning = renderToStaticMarkup(<RunSteps tools={[t1, t2, { ...t3, status: "running" }]} running startedAt={Date.now() - 65_000} mode="failed" />);
    expect(failedRunning).toContain("Working…");
    expect(failedRunning).toContain("1:0");
    expect(failedRunning).toContain("Access denied");
    expect(failedRunning).not.toContain("3 steps");
    expect(failedRunning).not.toContain("Reading a file");
    const failedDone = renderToStaticMarkup(<RunSteps tools={[t1, t2, t3]} running={false} mode="failed" />);
    expect(failedDone).not.toContain("Working…");
    expect(failedDone).toContain("Access denied");
    expect(renderToStaticMarkup(<RunSteps tools={[t1, t3]} running={false} mode="failed" />)).toBe("");
    const noneRunning = renderToStaticMarkup(<RunSteps tools={[t1, t2]} running mode="none" />);
    expect(noneRunning).toContain("Working…");
    expect(noneRunning).not.toContain("Access denied");
    expect(renderToStaticMarkup(<RunSteps tools={[t1, t2]} running={false} mode="none" />)).toBe("");
  });

  it("in failed and none a single call goes into the block too, and an empty call row is hidden", () => {
    const one = (mode: ToolRowsMode, running: boolean, x = t1) => runStepBlocks({ ...thread(running, [x]), messages: [msg("call:1", "run1", [x.callId])] }, mode);
    expect(one("all", true).grouped.has("t1")).toBe(false);
    expect(one("none", true).grouped.has("t1")).toBe(true);
    expect(one("none", true).hide.has("call:1")).toBe(false); // The Working line shows under it.
    expect(one("none", false).hide.has("call:1")).toBe(true); // Nothing left to show.
    expect(one("failed", false).hide.has("call:1")).toBe(true);
    const failed = one("failed", false, t2);
    expect(failed.hide.has("call:1")).toBe(false);
    expect(failed.anchor.get("run1")).toBe("call:1");
    expect(one("none", false, t2).hide.has("call:1")).toBe(true);
  });

  it("an approval is never hidden: the asking call keeps its row and its card in every mode", () => {
    for (const mode of TOOL_ROWS_MODES) {
      for (const running of [true, false]) {
        const th = thread(running);
        const b = runStepBlocks(th, mode);
        expect(b.grouped.has("ask")).toBe(false);
        expect(b.hide.has("call:2")).toBe(false);
        const asking = pendingPermission(th)!;
        const card = renderToStaticMarkup(<PermissionCard tool={asking} onDecide={() => {}} />);
        expect(card).toContain("set_parameter");
        expect(card).toContain("perm-title");
      }
    }
  });
});
