import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { emptyForm } from "../core/userTools";
import { TestResult, ToolEditor } from "./UserToolsPanel";

describe("Builder → Tools editor", () => {
  it("a script tool shows its sandbox: memory, CPU time and network (none by default), and what Windows does not block", () => {
    const html = renderToStaticMarkup(
      <CoreContext.Provider value={{} as CoreClient}>
        <ToolEditor initial={emptyForm("script")} python onDone={() => {}} />
      </CoreContext.Provider>,
    );
    expect(html).toContain("Memory limit (MB)");
    expect(html).toMatch(/value="1024"/);
    expect(html).toContain("CPU time limit (s)");
    expect(html).toMatch(/value="60"/);
    expect(html).toMatch(/<option value="none" selected="">No network<\/option>/);
    expect(html).toContain("the network and your files are not blocked on Windows");
    // No project picker: a script always runs in a new temporary folder.
    expect(html).not.toContain("Run in");
  });
});

describe("Builder → Tools test result", () => {
  it("shows the request with masked keys, the response and what the model gets", () => {
    const html = renderToStaticMarkup(<TestResult r={{
      ok: true, durationMs: 1234, output: "{\"rate\": 25000}",
      http: { request: { method: "GET", url: "https://api.example.com/rate?c=VND", headers: { Authorization: "Bearer ••••" } }, status: 200, statusText: "OK", contentType: "application/json", body: "{\"rate\": 25000}" },
    }} />);
    expect(html).toContain("Worked in 1.23 s.");
    expect(html).toContain("GET https://api.example.com/rate?c=VND");
    expect(html).toContain("Authorization: Bearer ••••");
    expect(html).toContain("HTTP 200 OK");
    expect(html).toContain("What the model gets");
  });

  it("shows a failed script with its exit code and error output", () => {
    const html = renderToStaticMarkup(<TestResult r={{
      ok: false, durationMs: 50, output: "The script ended with code 3", error: "exit 3",
      script: { command: "node calc.mjs", exitCode: 3, stdout: "", stderr: "boom", timedOut: false },
    }} />);
    expect(html).toContain("Failed after 0.05 s: exit 3");
    expect(html).toContain("node calc.mjs: exit code 3");
    expect(html).toContain("boom");
  });

  it("says what isolated a script run, what was not enforced and which limit stopped it", () => {
    const html = renderToStaticMarkup(<TestResult r={{
      ok: false, durationMs: 1200, output: "Stopped", error: "cpu",
      script: { command: "python calc.py", exitCode: 137, stdout: "", stderr: "", timedOut: false, sandbox: { via: ["Job Object"], enforced: ["memory", "cpu", "processes", "clipboard"], notEnforced: ["network", "files"], hit: "cpu" } },
    }} />);
    expect(html).toContain("Sandbox: Job Object");
    expect(html).toContain("Enforced: memory, CPU time, process count, clipboard");
    expect(html).toContain("Not enforced here: network, files");
    expect(html).toContain("Limit reached: CPU time");
    const none = renderToStaticMarkup(<TestResult r={{ ok: true, durationMs: 1, output: "x", script: { command: "node x.mjs", exitCode: 0, stdout: "x", stderr: "", timedOut: false, sandbox: { via: [], enforced: ["heap"], notEnforced: ["memory"] } } }} />);
    expect(none).toContain("Sandbox: none");
  });
});
