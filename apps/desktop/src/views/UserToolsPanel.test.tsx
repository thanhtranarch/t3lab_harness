import type { Project } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { emptyForm } from "../core/userTools";
import { TestResult, ToolEditor } from "./UserToolsPanel";

describe("Builder → Tools editor", () => {
  it("a script test runs in a temporary folder by default, even when the first project has no folder", () => {
    const projects = [{ id: "p1", name: "No folder", rootFolder: null }, { id: "p2", name: "With folder", rootFolder: "/work/p2" }] as unknown as Project[];
    const html = renderToStaticMarkup(
      <CoreContext.Provider value={{} as CoreClient}>
        <ToolEditor initial={emptyForm("script")} python projects={projects} onDone={() => {}} />
      </CoreContext.Provider>,
    );
    expect(html).toMatch(/<option value="" selected="">/);
    expect(html).toContain('<option value="p2">With folder</option>');
    expect(html).not.toContain("No folder");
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
});
