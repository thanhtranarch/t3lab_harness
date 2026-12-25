import { renderToStaticMarkup } from "react-dom/server";
import { LOCKED_POLICY, type ItPolicyState } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { makeT, setLanguagePref } from "../i18n";
import { PolicyNote, PolicySummary, policyLines } from "./PolicyNote";

const state = (patch: Partial<ItPolicyState> = {}): ItPolicyState => ({ policy: {}, source: "machine", file: "C:\\ProgramData\\T3Lab\\policy.json", managed: true, ...patch });

describe("Managed by your organization", () => {
  it("a note shows the text and the contact; none without a policy or when hidden", () => {
    const html = renderToStaticMarkup(<PolicyNote state={state({ policy: { cliAccess: "off", contact: "IT, ext. 12" } })}>CLI off</PolicyNote>);
    expect(html).toContain("Managed by your organization");
    expect(html).toContain("CLI off");
    expect(html).toContain("Questions: IT, ext. 12");
    expect(renderToStaticMarkup(<PolicyNote state={undefined}>x</PolicyNote>)).toBe("");
    expect(renderToStaticMarkup(<PolicyNote state={state()} show={false}>x</PolicyNote>)).toBe("");
  });

  it("the summary lists every field in force, the file and the reason a file is broken", () => {
    const html = renderToStaticMarkup(<PolicySummary state={state({ policy: { ...LOCKED_POLICY }, error: "Not valid JSON" })} />);
    for (const text of ["Permission mode: at most Read-only", "Phones and other devices: off", "External agents: off", "t3lab CLI access: off", "Publishing agents (A2A): off", "Extensions and mcp.json servers: off", "MCP catalogue: off", "Cloud model providers: off", "In-app updates: off", "has an error", "policy.json", "Not valid JSON"]) expect(html).toContain(text);
    expect(html).not.toContain("Fallback to a cloud model");
  });

  it("no summary when nothing is limited", () => {
    expect(renderToStaticMarkup(<PolicySummary state={{ policy: { contact: "IT" }, source: "machine", managed: false }} />)).toBe("");
  });

  it("lists the sign-in app ids (FS12)", () => {
    const ids = { microsoftClientId: "11111111-2222-3333-4444-555555555555", microsoftTenant: "contoso.com", apsClientId: "AbCd1234" };
    expect(policyLines(ids, makeT("en"))).toEqual(["Microsoft 365 app: 11111111-2222-3333-4444-555555555555", "Microsoft 365 tenant: contoso.com", "Autodesk (APS) app: AbCd1234"]);
  });

  it("one line per function the policy turns off (FT10); parts of one that is off are not repeated", async () => {
    expect(policyLines({ schedules: "off", features: { "assistant.team": "off", batch: "off", router: "on" } }, makeT("en"))).toEqual(["Assistant · Team: off", "Scheduled checks: off", "Batch: off"]);
    expect(policyLines({ assistant: "off", features: { "assistant.team": "off" } }, makeT("en"))).toEqual(["Assistant: off"]);
    await setLanguagePref("vi", { remember: false });
    try {
      expect(policyLines({ features: { batch: "off" } }, makeT("vi"))[0]).toMatch(/: tắt$/);
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });

  it("allow-lists and channels in both languages", async () => {
    const p = { externalAgents: ["codex"], mcpCatalog: [], cloudProviders: ["anthropic", "azure"], updates: "stable" as const, lanListener: "off" as const };
    expect(policyLines(p, makeT("en"))).toEqual(["Wi-Fi / LAN listener: off", "External agents: only codex", "MCP catalogue: only none", "Cloud model providers: only anthropic, azure", "In-app updates: stable channel only"]);
    await setLanguagePref("vi", { remember: false });
    try {
      expect(policyLines(p, makeT("vi"))).toContain("Agent bên ngoài: chỉ codex");
    } finally {
      await setLanguagePref("en", { remember: false });
    }
  });
});
