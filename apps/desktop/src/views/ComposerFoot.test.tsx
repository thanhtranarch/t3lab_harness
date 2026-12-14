import type { AgentDescriptor, ModelInfo, ReasoningLevel } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreadTool } from "../core/thread";
import { setLanguagePref, t } from "../i18n";
import { CliAnswer, cliSteps, isCliAnswer } from "./CliAnswer";
import { AgentModelMenu, ContextRing, OptionChip, PlusMenuItems, agentModelSections, type AgentModelProps, type PlusItem } from "./ComposerFoot";

afterEach(() => setLanguagePref("en", { remember: false }));

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "x", name: "X", kind: "native", status: "ready", caps: { choosesModel: true, tools: true, images: true, reasoning: true }, ...over });
const native = agent({ id: "native", name: "Assistant", source: "builtin" });
const claude = agent({ id: "claude-code", name: "Your Claude Code", kind: "acp", program: "claude.cmd", caps: { choosesModel: false, tools: true, images: true, reasoning: false }, limited: "No harness tools" });
const qwen = agent({ id: "qwen-code", name: "Your Qwen Code", kind: "acp", status: "unavailable", program: "qwen.cmd" });
const model = (id: string, displayName: string, reasoning = false) => ({ id, displayName, caps: { vision: false, reasoning } }) as unknown as ModelInfo;

function props(on: { agent?: (v: string) => void; account?: (id: string) => void; model?: (id: string) => void; effort?: (v: ReasoningLevel | "") => void } = {}): AgentModelProps {
  return {
    agents: { value: "native", all: [native, claude, qwen], apps: [], auto: { id: "auto", label: "Auto" }, label: (a) => a.name, onPick: on.agent ?? (() => {}) },
    model: {
      accounts: [{ id: "acc1", label: "OpenAI (work)" }], accountId: "acc1", auto: { id: "__auto__", label: "Auto (2 models)", note: "Picks per message" }, onAccount: on.account ?? (() => {}),
      models: [model("m-small", "Small model"), model("m-think", "Thinking model", true)], modelId: "m-think", autoModel: false, emptyNote: "Loading models…", onModel: on.model ?? (() => {}),
      effort: { value: "", onChange: on.effort ?? (() => {}) },
    },
  };
}

describe('the "Agent · model" popover', () => {
  it("lists the agents in their groups, then provider, model and effort", () => {
    const s = agentModelSections(props(), t);
    expect(s.map((x) => [x.col, x.heading])).toEqual([
      ["agent", "Ready"], ["agent", "Installed, turned off"], ["agent", "Use T3Lab from another app"],
      ["model", "Provider"], ["model", "Model"], ["model", "Effort"],
    ]);
    const html = renderToStaticMarkup(<AgentModelMenu sections={s} />);
    expect(html).toMatch(/role="menuitemradio"[^>]*title="Assistant" aria-checked="true"/);
    expect(html).toMatch(/title="m-think" aria-checked="true">.*?Thinking model/);
    // The "limited" tag moved from the foot into the popover, next to the agent.
    expect(html).toContain(">Limited: no harness tools or approvals<");
    expect(html).toContain(">Auto<");
  });

  it("changes the agent, the model and the effort", () => {
    const onAgent = vi.fn(), onModel = vi.fn(), onEffort = vi.fn(), onAccount = vi.fn();
    const s = agentModelSections(props({ agent: onAgent, model: onModel, effort: onEffort, account: onAccount }), t);
    const row = (section: string, label: string) => s.find((x) => x.id === section)!.rows.find((r) => r.label === label)!;
    row("ready", "Your Claude Code").act();
    expect(onAgent).toHaveBeenCalledWith("claude-code");
    // An agent that is off opens its action (turn on), never a run.
    row("off", "Your Qwen Code").act();
    expect(onAgent).toHaveBeenLastCalledWith("on:qwen-code");
    row("model", "Small model").act();
    expect(onModel).toHaveBeenCalledWith("m-small");
    row("effort", "High effort").act();
    expect(onEffort).toHaveBeenCalledWith("high");
    row("provider", "Auto (2 models)").act();
    expect(onAccount).toHaveBeenCalledWith("__auto__");
    // Picking an agent or a model closes the popover; the provider keeps it open for the model list.
    expect(row("model", "Small model").closes).toBe(true);
    expect(row("provider", "OpenAI (work)").closes).toBe(false);
  });

  it("has no model column for an agent with its own sign-in, and no effort for a model that cannot reason", () => {
    const own = agentModelSections({ agents: props().agents! }, t);
    expect(own.some((x) => x.col === "model")).toBe(false);
    const p = props();
    const plain = agentModelSections({ model: { ...p.model!, modelId: "m-small", effort: undefined as never } }, t);
    expect(plain.map((x) => x.id)).toEqual(["provider", "model"]);
    // Auto model: the pool's note instead of a model list.
    const pool = agentModelSections({ model: { ...p.model!, accountId: "__auto__", autoModel: true } }, t);
    expect(pool.map((x) => x.id)).toEqual(["provider", "effort"]);
    expect(pool[0]!.note).toBe("Picks per message");
  });

  it("keeps the notes that were in the foot (own sign-in, text only)", () => {
    const html = renderToStaticMarkup(<AgentModelMenu sections={agentModelSections({ agents: props().agents! }, t)} notes={[{ text: "Uses Your Claude Code's own sign-in and model" }, { text: "Sent as text only" }]} />);
    expect(html).toContain("own sign-in and model");
    expect(html).toContain("Sent as text only");
  });
});

describe('the "+" menu and the chips of options that are on', () => {
  const items = (lean: boolean): PlusItem[] => [
    { key: "attach", kind: "item", icon: "file-add", label: "Attach files", act: () => {} },
    { key: "ground", kind: "check", icon: "book", label: "Only from sources", checked: false, act: () => {} },
    { key: "visual", kind: "radio", icon: "layout", group: "Answer view", label: "Visual", hint: t("composer.viewVisualHint"), checked: !lean, act: () => {} },
    { key: "cli", kind: "radio", icon: "terminal", label: "CLI", hint: t("composer.viewCliHint"), checked: lean, act: () => {} },
  ];

  it("is a menu of attach, options and the answer view, each view with an icon and a one-line description", () => {
    const html = renderToStaticMarkup(<PlusMenuItems items={items(false)} />);
    expect(html).toContain('role="menuitem"');
    expect(html).toMatch(/role="menuitemcheckbox"[^>]*aria-checked="false"/);
    expect(html).toMatch(/role="menuitemradio"[^>]*aria-checked="true".*Visual.*Tables, element lists, sheets and cards for review/);
    expect(html).toMatch(/codicon-terminal.*CLI.*Short plain text, fewer tokens; tools run from scripts/);
    expect(html).toContain(">Answer view<");
  });

  it("an option that is on shows as a chip with ×", () => {
    const html = renderToStaticMarkup(<OptionChip label="CLI" icon={<i className="codicon codicon-terminal" />} onRemove={() => {}} />);
    expect(html).toContain("opt-chip");
    expect(html).toContain(">CLI<");
    expect(html).toContain('aria-label="Turn off CLI"');
  });

  it("in Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    expect(t("composer.optionOff", { name: "CLI" })).toBe("Tắt CLI");
    expect(t("composer.viewCliHint")).toContain("ít token");
  });
});

describe("the context ring next to Send", () => {
  it("is one small ring: the meter label and the cost are in its tooltip", () => {
    const html = renderToStaticMarkup(<ContextRing meter={{ used: 4000, window: 8000, pct: 50, level: "ok", label: "4.0K / 8.0K (50%)", title: "Estimate." }} cost="About $0.01" pressed={false} onClick={() => {}} />);
    expect(html).toContain("ctx-ring");
    expect(html).toMatch(/title="4.0K \/ 8.0K \(50%\)\. Estimate\.\nAbout \$0\.01\nClick to see the blocks\."/);
    expect(html).not.toContain(">4.0K");
  });
});

describe("a CLI answer in the thread", () => {
  const tools: Record<string, ThreadTool> = {
    s1: { callId: "s1", toolId: "harness__code_run", server: "harness", name: "code_run", args: {}, status: "done", children: ["c1", "c2"] },
    c1: { callId: "c1", toolId: "revit__query_elements", server: "revit", name: "query_elements", args: {}, status: "done" },
    c2: { callId: "c2", toolId: "revit__get_element_info", server: "revit", name: "get_element_info", args: {}, status: "done" },
  };

  it("a CLI run's answer gets the terminal rendering and the CLI label; a Visual one does not", () => {
    const lean = new Set(["r-cli"]);
    expect(isCliAnswer({ role: "assistant", runId: "r-cli" }, lean)).toBe(true);
    expect(isCliAnswer({ role: "assistant", runId: "r-visual" }, lean)).toBe(false);
    expect(isCliAnswer({ role: "user", runId: "r-cli" }, lean)).toBe(false);
    const html = renderToStaticMarkup(<CliAnswer text={"12 doors without a fire rating.\n```js\nprint(ids)\n```"} steps={cliSteps([tools.s1], tools)} tokens={1830} />);
    expect(html).toContain('class="cli-answer"');
    expect(html).toMatch(/class="cli-label">.*CLI/);
    expect(html).toContain("1.8K tokens");
    expect(html).toContain('<span class="cli-prompt" aria-hidden="true">$ </span>revit.query_elements');
    expect(html).toContain("revit.get_element_info");
    expect(html).toMatch(/class="cli-cmd">.*\$ <\/span>print\(ids\)/);
    // A call the script made is listed once, under its script.
    expect(cliSteps([tools.s1, { ...tools.c1!, parentCallId: "s1" }], tools)).toEqual(["revit.query_elements", "revit.get_element_info"]);
  });
});
