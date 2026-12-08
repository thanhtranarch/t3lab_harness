import { describe, expect, it } from "vitest";
import type { PermissionVerdict } from "./permissions.js";
import type { ToolInfo } from "./tools.js";
import {
  WEB_DEFAULT_TOOL_SETS,
  WEB_LIMITS,
  WEB_OPENAI_RANGES_URL,
  WEB_TOOL_SETS,
  WebConnectorRequestSchemas,
  WebConnectorSettingsSchema,
  WEB_GEMINI_REDIRECT_PATTERNS,
  clipResult,
  isRedirectPattern,
  matchRedirectPattern,
  minWebMode,
  redirectAllowed,
  webCallVerdict,
  webExposedTools,
  webMode,
  webStagedText,
  webWaitingText,
  webToolAnnotations,
} from "./webConnector.js";

type T = Pick<ToolInfo, "id" | "server" | "risk" | "selfApproval" | "hostScope" | "staged">;
const tool = (id: string, risk: ToolInfo["risk"] = "read", extra: Partial<T> = {}): T => ({ id, server: id.split("__")[0]!, risk, ...extra });

const TOOLS: T[] = [
  tool("knowledge__search"),
  tool("drawings__find"),
  tool("drawings__sets"),
  tool("drawings__register", "write"),
  tool("pdf__info"),
  tool("pdf__export", "write"),
  tool("excel__read"),
  tool("clash__list"),
  tool("files__read"),
  tool("files__list"),
  tool("files__write", "write", { staged: true }),
  tool("excel__export", "write", { staged: true }),
  tool("files__delete", "destructive"),
  tool("revit__get_elements", "read", { hostScope: "document" }),
  tool("revit__set_parameter", "write", { hostScope: "document", staged: true }),
  // A Revit write without review before apply (an add-in without dry_run): not staged.
  tool("revit__move_elements", "write", { hostScope: "document" }),
  tool("revit__save_document", "write", { hostScope: "file", staged: true }),
  tool("autocad__set_layer", "write", { hostScope: "document", staged: true }),
  tool("autocad__list_layers", "read", { hostScope: "document" }),
  tool("t3lab-sketchup__set_material", "write", { staged: true }),
  tool("t3lab-sketchup__move", "write"),
  tool("issues__add", "write"),
  // The never-list.
  tool("hub__agent_delegate", "read", { selfApproval: true }),
  tool("hub__memory_search", "read"),
  tool("tables__verify", "network"),
  tool("harness__code_run", "execute"),
  tool("user__my_http_tool", "read"),
  tool("skills__load", "read"),
  tool("my-extension__search", "read"),
];

const allow: PermissionVerdict = { decision: "allow", source: "rule", reason: "Rule: Allow files__write everywhere." };
const ids = (r: { tools: T[] }) => r.tools.map((t) => t.id);

describe("web connector: settings", () => {
  it("is off and read-only by default, with the QW7 sets and the QW8 daily limit", () => {
    expect(WebConnectorSettingsSchema.parse({})).toEqual({
      enabled: false,
      acceptNew: false,
      toolSets: ["knowledge", "drawings", "excel", "issues"],
      mode: "read-only",
      limits: { dailyChars: 2_000_000 },
      ipFilter: { enabled: false },
    });
  });

  it("the OpenAI address filter is off by default and its RPCs take only the switch", () => {
    expect(WebConnectorSettingsSchema.parse({ ipFilter: {} }).ipFilter).toEqual({ enabled: false });
    expect(WebConnectorSettingsSchema.safeParse({ ipFilter: { enabled: "yes" } }).success).toBe(false);
    expect(WebConnectorRequestSchemas["webConnector.setIpFilter"].safeParse({}).success).toBe(false);
    expect(WebConnectorRequestSchemas["webConnector.setIpFilter"].parse({ enabled: true })).toEqual({ enabled: true });
    expect(WEB_OPENAI_RANGES_URL).toMatch(/^https:\/\//);
  });

  it("refuses an unknown tool set and the Auto-approve mode", () => {
    expect(WebConnectorSettingsSchema.safeParse({ toolSets: ["hub"] }).success).toBe(false);
    expect(WebConnectorSettingsSchema.safeParse({ mode: "auto-approve" }).success).toBe(false);
  });

  it("needs a tick to turn on (the field defaults to false)", () => {
    expect(WebConnectorRequestSchemas["webConnector.setEnabled"].parse({ enabled: true })).toEqual({ enabled: true, noticeAccepted: false });
  });
});

describe("web connector: tool filter", () => {
  it("never exposes Hub, execute, network, Builder, skills or extension tools, whatever the sets", () => {
    for (const mode of ["read-only", "ask"] as const) {
      const got = ids(webExposedTools(TOOLS, WEB_TOOL_SETS, mode));
      for (const never of ["hub__agent_delegate", "hub__memory_search", "tables__verify", "harness__code_run", "user__my_http_tool", "skills__load", "my-extension__search"]) {
        expect(got, `${never} in ${mode}`).not.toContain(never);
      }
    }
  });

  it("issues.add is offered only when the web stages it (webStaged), in Ask, with the Changes set on", () => {
    const staged = TOOLS.map((t) => (t.id === "issues__add" ? { ...t, webStaged: true as const } : t));
    expect(ids(webExposedTools(staged, WEB_TOOL_SETS, "ask"))).toContain("issues__add");
    expect(ids(webExposedTools(staged, WEB_TOOL_SETS, "read-only"))).not.toContain("issues__add");
    expect(ids(webExposedTools(staged, WEB_DEFAULT_TOOL_SETS, "ask"))).not.toContain("issues__add");
    // A tool that neither stages nor is staged for the web is never offered.
    expect(ids(webExposedTools(TOOLS, WEB_TOOL_SETS, "ask"))).not.toContain("issues__add");
  });

  it("shows only the ticked sets, in a stable order", () => {
    expect(ids(webExposedTools(TOOLS, WEB_DEFAULT_TOOL_SETS, "read-only"))).toEqual(["knowledge__search", "drawings__find", "drawings__sets", "pdf__info", "excel__read", "clash__list"]);
    const reversed = ids(webExposedTools([...TOOLS].reverse(), WEB_DEFAULT_TOOL_SETS, "read-only"));
    expect(reversed).toEqual(ids(webExposedTools(TOOLS, WEB_DEFAULT_TOOL_SETS, "read-only")));
    expect(ids(webExposedTools(TOOLS, ["files", "revit"], "read-only"))).toEqual(["files__list", "files__read", "revit__get_elements"]);
  });

  it("exposes a write tool only in Ask with the write set on", () => {
    expect(ids(webExposedTools(TOOLS, WEB_TOOL_SETS, "read-only"))).not.toContain("files__write");
    expect(ids(webExposedTools(TOOLS, WEB_TOOL_SETS.filter((s) => s !== "writes"), "ask"))).not.toContain("files__write");
    const ask = ids(webExposedTools(TOOLS, ["writes"], "ask"));
    // The "Changes" set: file writes staged in a change set, and host writes with review before apply (Revit, AutoCAD, the K.5 bridges).
    expect(ask).toEqual(["autocad__set_layer", "excel__export", "files__write", "revit__set_parameter", "t3lab-sketchup__set_material"]);
    // A write of a read set, a delete, a host file operation, a host write without review before apply
    // and a write that does not stage (issues.add writes at once) are never exposed.
    for (const id of ["drawings__register", "pdf__export", "files__delete", "revit__save_document", "revit__move_elements", "t3lab-sketchup__move", "issues__add", "autocad__list_layers"]) expect(ids(webExposedTools(TOOLS, WEB_TOOL_SETS, "ask"))).not.toContain(id);
  });

  it("keeps at most 39 tools (one place for harness_status) and names the rest", () => {
    const many = Array.from({ length: 50 }, (_, i) => tool(`revit__read_${String(i).padStart(2, "0")}`));
    const r = webExposedTools(many, ["revit"], "read-only");
    expect(r.tools).toHaveLength(WEB_LIMITS.maxTools - 1);
    expect(r.omitted).toHaveLength(11);
    expect(r.omitted[0]).toBe("revit__read_39");
  });

  it("annotates reads, writes and deletes", () => {
    expect(webToolAnnotations("read")).toEqual({ readOnlyHint: true });
    expect(webToolAnnotations("write")).toEqual({ readOnlyHint: false, destructiveHint: false });
    expect(webToolAnnotations("destructive")).toEqual({ readOnlyHint: false, destructiveHint: true });
  });
});

describe("web connector: verdict and mode", () => {
  it("in Read-only a write verdict is deny; reads keep their verdict", () => {
    expect(webCallVerdict(allow, { risk: "write" }, "read-only").decision).toBe("deny");
    expect(webCallVerdict(allow, { risk: "destructive" }, "read-only").decision).toBe("deny");
    expect(webCallVerdict(allow, { risk: "read" }, "read-only")).toBe(allow);
    const denyRule: PermissionVerdict = { decision: "deny", source: "rule", reason: "Rule: Deny files__read." };
    expect(webCallVerdict(denyRule, { risk: "read" }, "ask")).toBe(denyRule);
  });

  it("in Ask an allow-by-rule verdict becomes ask; a deny stays deny", () => {
    expect(webCallVerdict(allow, { risk: "write" }, "ask")).toMatchObject({ decision: "ask", source: "mode" });
    expect(webCallVerdict({ decision: "allow", source: "mode", reason: "Auto-approve", auto: true }, { risk: "write" }, "ask").decision).toBe("ask");
    const deny: PermissionVerdict = { decision: "deny", source: "rule", reason: "Rule: Deny." };
    expect(webCallVerdict(deny, { risk: "write" }, "ask")).toBe(deny);
  });

  it("denies Hub tools in every mode", () => {
    expect(webCallVerdict(allow, { risk: "read", selfApproval: true }, "ask").decision).toBe("deny");
  });

  it("caps the mode by the user's default and the IT policy", () => {
    expect(webMode("ask", "auto-approve")).toBe("ask");
    expect(webMode("ask", "read-only")).toBe("read-only");
    expect(webMode("ask", "ask", { maxMode: "read-only" })).toBe("read-only");
    expect(webMode("read-only", "auto-approve")).toBe("read-only");
    expect(minWebMode("ask", "ask")).toBe("ask");
    expect(minWebMode("ask", "read-only")).toBe("read-only");
    expect(minWebMode("read-only", "ask")).toBe("read-only");
  });

  it("the waiting and staged texts of F.4.3", () => {
    expect(webWaitingText("perm_1")).toBe("Waiting for approval in T3Lab Harness (request perm_1). Ask the user to approve on the PC, then call harness_status.");
    expect(webStagedText("cs_1", 1)).toBe("Staged in change set cs_1 (1 item). Nothing is changed yet. The user must press Apply in T3Lab Harness.");
    expect(webStagedText("cs_1", 3)).toMatch(/^Staged in change set cs_1 \(3 items\)\./);
  });
});

describe("web connector: sign-in and results", () => {
  it("refuses a redirect URI outside the list", () => {
    expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    for (const uri of ["https://evil.example/callback", "https://claude.ai/api/mcp/auth_callback/", "http://claude.ai/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback", ""]) {
      expect(redirectAllowed(uri), uri).toBe(false);
    }
  });

  it("cuts a 150,000 character result to the limit, with the last line", () => {
    const out = clipResult("x".repeat(150_000));
    expect(out.length).toBeLessThanOrEqual(WEB_LIMITS.maxResultChars);
    expect(out.length).toBeGreaterThan(WEB_LIMITS.maxResultChars - 400);
    const last = out.split("\n").pop()!;
    expect(last).toMatch(/^\[Cut: the result has 150,000 characters; 100,000 are sent\. Read on/);
  });

  it("leaves a short result as it is", () => {
    expect(clipResult("short")).toBe("short");
    const exact = "y".repeat(WEB_LIMITS.maxResultChars);
    expect(clipResult(exact)).toBe(exact);
  });
});

describe("Gemini redirect patterns (W13)", () => {
  it("matches strict URIs under Google's relay only", () => {
    expect(WEB_GEMINI_REDIRECT_PATTERNS.every(isRedirectPattern)).toBe(true);
    expect(isRedirectPattern("https://claude.ai/api/mcp/auth_callback")).toBe(false);
    expect(matchRedirectPattern("https://oauth-redirect.googleusercontent.com/r/my-project")).toBe("https://oauth-redirect.googleusercontent.com/r/*");
    expect(matchRedirectPattern("https://oauth-redirect-test.googleusercontent.com/a/x/y_z.1")).toBe("https://oauth-redirect-test.googleusercontent.com/a/*");
    for (const bad of [
      "https://oauth-redirect.googleusercontent.com/r/",
      "https://oauth-redirect.googleusercontent.com/r//x",
      "https://oauth-redirect.googleusercontent.com/r/./x",
      "https://oauth-redirect.googleusercontent.com/r/x/..",
      "https://OAUTH-REDIRECT.googleusercontent.com/r/x",
      "https://oauth-redirect.googleusercontent.com/r/x?y=1",
      "https://oauth-redirect.googleusercontent.com/r/x#y",
      "https://oauth-redirect.googleusercontent.com/r/x%20y",
      "https://oauth-redirect.googleusercontent.com:443/r/x",
      "https://oauth-redirect.googleusercontent.com/b/x",
      "https://other.googleusercontent.com/r/x",
      "http://oauth-redirect.googleusercontent.com/r/x",
      "not a url",
    ]) {
      expect(matchRedirectPattern(bad), bad).toBeUndefined();
    }
  });

  it("createClient takes the Gemini preset without redirect URIs", () => {
    const s = WebConnectorRequestSchemas["webConnector.createClient"];
    expect(s.parse({ preset: "gemini" })).toEqual({ preset: "gemini", redirectUris: [] });
    expect(s.safeParse({ preset: "other" }).success).toBe(false);
    expect(s.safeParse({ redirectUris: Array.from({ length: 6 }, () => "https://x.example.com") }).success).toBe(false);
  });
});
