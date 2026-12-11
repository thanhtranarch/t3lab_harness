import type { AgentDescriptor, CliPathStatus, DiscoveredProject, ProjectDiscovery, ProviderAccount } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi as vitest } from "vitest";
import type { CoreClient } from "../core/client";
import { AppStateContext, type AppState } from "../core/appState";
import { CoreContext } from "../core/useCore";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import { loadLanguage, makeT } from "../i18n";
import { WelcomeView } from "./WelcomeView";
import {
  AgentsRow, AiWays, CliRow, DesignAppList, DiscoveryList, ScanLine, SetupNav, StartIdeas, StepFooter, addFolders, canStart, cliState, designAppText, gridAction, gridAgents, externalOn, installAllAgents, lastUsedText, showsSignIn,
  scanSummary, startsChecked, type FolderState,
} from "./WelcomeParts";
import type { DesignAppLine } from "./setupSteps";

const agent = (over: Partial<AgentDescriptor>): AgentDescriptor => ({ id: "x", name: "X", kind: "acp", status: "unavailable", caps: { choosesModel: false, tools: true, images: true, reasoning: true }, ...over });
const native = agent({ id: "native", name: "Assistant", kind: "native", status: "ready", source: "builtin" });
const claude = agent({ id: "claude-code", name: "Your Claude Code", vendor: "Anthropic", status: "ready", program: "C:\\npm\\claude.cmd", enabled: true, source: "known" });
const broken = agent({ id: "codex", name: "Your Codex", vendor: "OpenAI", status: "unavailable", program: "C:\\npm\\codex.cmd", enabled: true, source: "known", detail: "Installed, but it failed to start (exit code 1)." });
const offAgent = agent({ id: "qwen-code", name: "Your Qwen Code", program: "C:\\npm\\qwen.cmd", enabled: false, source: "known" });
const withNotice = agent({ id: "gemini-cli", name: "Your Gemini CLI", program: "C:\\npm\\gemini.cmd", enabled: false, source: "known", notice: "Gemini CLI uses your own Google sign-in.", warning: "Sends the chat to Google." });
const installable = agent({ id: "opencode", name: "Your OpenCode", source: "known", installSteps: [{ kind: "run", label: "Install", command: "npm", args: ["install", "-g", "opencode-ai"] }] as AgentDescriptor["installSteps"] });
const manualOnly = agent({ id: "goose", name: "Your Goose", source: "known", install: "Install it yourself." });
const process = agent({ id: "proc", name: "Command agent", kind: "process", enabled: true, status: "ready", program: "x" });

const account = { id: "a1", kind: "openai", label: "OpenAI", credential: "keychain" } as unknown as ProviderAccount;

const fakeCore = { call: () => Promise.resolve({}) } as unknown as CoreClient;
const app = { setView: () => {}, refreshProjects: async () => {}, openProjectDialog: () => {}, projects: [], setDraft: () => {} } as unknown as AppState;
const render = (node: React.ReactNode) =>
  renderToStaticMarkup(<CoreContext.Provider value={fakeCore}><AppStateContext.Provider value={app}>{node}</AppStateContext.Provider></CoreContext.Provider>);

const noop = () => {};
const agentsRow = (over: Partial<Parameters<typeof AgentsRow>[0]> = {}) => (
  <AgentsRow native={native} accounts={[account]} agents={[native, claude]} expanded={false} onExpand={noop} errors={{}} onAddModel={noop} onDetails={noop} onTurnOn={noop}
    onTurnedOn={noop} onCancelAsk={noop} onInstall={noop} onInstallAll={noop} onSetUp={noop} onSignIn={noop} onAddCommand={noop} {...over} />
);

describe("welcome screen: the setup steps", () => {
  const nav = (over: Partial<Parameters<typeof SetupNav>[0]> = {}) =>
    render(<SetupNav current="ai" done={{ ai: false, apps: false, project: false }} metas={{}} onPick={noop} onSkipAll={noop} {...over} />);

  it("renders in the usual window layout before the Core has answered: the steps in the sidebar, the AI step in the main tile", () => {
    const html = render(<WelcomeView onDone={noop} />);
    // A view of its own (sidebar and main tile), no longer one page across both.
    expect(html).toMatch(/<div class="vs main-span" data-view="welcome" data-variant="side"/);
    expect(html).toMatch(/<aside[^>]*class="t3-tile vs-side"[^>]*aria-label="Setup steps"/);
    expect(html).toMatch(/<main class="t3-tile scroll-view vs-main setup" aria-label="Welcome to T3Lab Harness"/);
    for (const name of ["AI", "Design apps", "Project", "Start"]) expect(html).toContain(`<span class="item-title">${name}</span>`);
    expect(html).toContain("How should the harness reach a model?");
    // The AI step keeps the agents and the t3lab command; the other steps open when they are picked.
    for (const row of ["Agents", "Command line"]) expect(html).toContain(`>${row}</h2>`);
    expect(html).not.toContain("Design apps on this PC");
    // Phone pairing is no longer a step: it stays in Settings, Devices.
    expect(html).not.toContain("pairing code");
    expect(html).toContain(">Skip setup<");
  });

  it("marks the current step for the current-row style, a step that is set up with a check, the others with their number", () => {
    const html = nav({ current: "apps", done: { ai: true, apps: false, project: false }, metas: { ai: "Ready", apps: "All versions" } });
    const row = (s: string) => html.split("<li>").find((li) => li.includes(`data-step="${s}"`))!;
    expect(row("apps")).toContain('aria-current="step"');
    expect(row("ai")).not.toContain("aria-current");
    expect(row("ai")).toContain("codicon-check");
    expect(row("ai")).toContain("t3-status--ok");
    expect(row("ai")).toContain(">Ready<");
    expect(row("apps")).toMatch(/class="setup-mark"[^>]*>2</);
    expect(row("apps")).toContain("t3-status--ring");
    expect(row("apps")).toContain(">All versions<");
    // Start has its number and no status dot.
    expect(row("start")).toMatch(/class="setup-mark"[^>]*>4</);
    expect(row("start")).not.toContain("sect-dot");
    expect(nav({ hostName: "BIM-PC-07" })).toMatch(/Setting up <span class="t3-data">BIM-PC-07<\/span>\./);
  });

  it("offers Skip only while a step is not set up, Back from the second step on, and one main button", () => {
    const first = render(<StepFooter step="ai" done={false} onBack={noop} onNext={noop} />);
    expect(first).not.toContain(">Back<");
    expect(first).toContain(">Skip<");
    expect(first).toMatch(/class="t3-btn t3-btn--primary"[^>]*>Continue</);
    const done = render(<StepFooter step="project" done onBack={noop} onNext={noop} />);
    expect(done).toContain(">Back<");
    expect(done).not.toContain(">Skip<");
    expect(render(<StepFooter step="apps" done={false} primary={false} onBack={noop} onNext={noop} />)).not.toContain("t3-btn--primary");
  });

  it("counts the AI step as set up when the Assistant has a model or an agent answers", () => {
    expect(canStart(false, [])).toBe(false);
    expect(canStart(false, [broken, offAgent])).toBe(false);
    expect(canStart(true, [])).toBe(true);
    expect(canStart(false, [claude])).toBe(true);
    // An agent that answers but is off does not count.
    expect(canStart(false, [{ ...claude, enabled: false }])).toBe(false);
  });

  it("offers the three ways to reach a model", () => {
    const html = render(<AiWays onPick={noop} />);
    for (const way of ["key", "app", "local"]) expect(html).toContain(`data-way="${way}"`);
    for (const name of ["API key", "Sign in with an app", "Local model"]) expect(html).toContain(name);
  });
});

describe("welcome screen: agents", () => {
  it("says the Assistant needs a model when there is no provider, with a button to the Models view", () => {
    const html = render(agentsRow({ accounts: [] }));
    expect(html).toContain("Needs a model: an API key or a local model server.");
    expect(html).toContain(">Add a model<");
    expect(render(agentsRow({ accounts: [account] }))).not.toContain("Add a model");
    expect(render(agentsRow({ accounts: [account] }))).toContain(">Ready<");
  });

  it("lists an agent that is on with Ready, or with its own detail and a Details button when it fails", () => {
    const html = render(agentsRow({ agents: [native, claude, broken, offAgent, process] }));
    expect(html).toMatch(/data-agent="claude-code"[\s\S]*?Ready/);
    expect(html).toContain("Installed, but it failed to start (exit code 1).");
    const codex = html.slice(html.indexOf('data-agent="codex"'));
    expect(codex.slice(0, codex.indexOf("</li>"))).toContain(">Details<");
    const claudeRow = html.slice(html.indexOf('data-agent="claude-code"'), html.indexOf('data-agent="codex"'));
    expect(claudeRow).not.toContain("Details");
    // Agents that are off are not in the list; another kind that is on is.
    expect(html).not.toContain('data-agent="qwen-code"');
    expect(html).toContain('data-agent="proc"');
    // A small avatar, not a logo: the maker's initial.
    expect(html).toMatch(/class="subs-avatar welcome-avatar"[^>]*>A<\/span>/);
    expect(html).not.toContain("<img");
  });

  it("picks the grid's agents and its button by state", () => {
    expect(gridAgents([native, claude, broken, offAgent, withNotice, installable, manualOnly, process]).map((a) => a.id)).toEqual(["qwen-code", "gemini-cli", "opencode", "goose"]);
    expect(externalOn([native, claude, broken, offAgent, process]).map((a) => a.id)).toEqual(["claude-code", "codex", "proc"]);
    expect([offAgent, withNotice, installable, manualOnly].map(gridAction)).toEqual(["turnOn", "turnOn", "install", "setUp"]);
    // Install is not offered where the IT policy manages the agent.
    expect(gridAction({ ...installable, managed: true })).toBe("setUp");
  });

  it("keeps the grid closed until the chevron opens it, then shows Turn on, Install and Set up, and the ACP line", () => {
    const closed = render(agentsRow({ agents: [native, offAgent] }));
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain("welcome-grid");
    const html = render(agentsRow({ agents: [native, claude, offAgent, installable, manualOnly], expanded: true }));
    expect(html).toContain('aria-expanded="true"');
    const card = (id: string) => html.slice(html.indexOf(`data-agent="${id}"`)).split("</li>")[0]!;
    expect(card("qwen-code")).toContain(">Turn on<");
    expect(card("qwen-code")).toContain("Installed, turned off");
    expect(card("opencode")).toContain(">Install<");
    expect(card("goose")).toContain(">Set up<");
    expect(card("goose")).toContain("Not installed");
    // An agent that is already on is not offered again.
    expect(html.match(/data-agent="claude-code"/g)).toHaveLength(1);
    expect(html).toContain("Any other ACP agent: add its command");
    expect(html).toContain(">Add a command<");
  });

  it("never skips a notice or warning: it shows under the agent that is being turned on", () => {
    const html = render(agentsRow({ agents: [native, withNotice], expanded: true, asking: "gemini-cli" }));
    expect(html).toContain("Gemini CLI uses your own Google sign-in.");
    expect(html).toContain("Sends the chat to Google.");
    expect(html).toContain("Before you turn on Your Gemini CLI");
    expect(render(agentsRow({ agents: [native, withNotice], expanded: true }))).not.toContain("Sends the chat to Google.");
  });

  it("offers Install all for the agents T3Lab can install, and nothing when there are none", () => {
    const second = { ...installable, id: "auggie", name: "Your Auggie" };
    expect(installAllAgents([native, claude, offAgent, installable, manualOnly, second, { ...installable, id: "m", managed: true }]).map((a) => a.id)).toEqual(["opencode", "auggie"]);
    const html = render(agentsRow({ agents: [native, installable, second, manualOnly] }));
    expect(html).toContain(">Install all (2)<");
    // Shown with the grid closed too.
    expect(html).not.toContain("welcome-grid");
    expect(render(agentsRow({ agents: [native, offAgent, manualOnly] }))).not.toContain("Install all");
    expect(html).toContain("It stops at the first error.");
  });

  it("shows Open sign-in page only where the vendor page is known and the agent is not ready, with what happened", () => {
    const codexOff = { ...broken, signInUrl: "https://chatgpt.com/auth/login" };
    const grid = { ...installable, signInUrl: "https://claude.ai/login" };
    expect(showsSignIn(codexOff)).toBe(true);
    expect(showsSignIn({ ...claude, signInUrl: "https://claude.ai/login" })).toBe(false);
    expect(showsSignIn(installable)).toBe(false);
    const html = render(agentsRow({ agents: [native, { ...claude, signInUrl: "https://claude.ai/login" }, codexOff, grid, manualOnly], expanded: true }));
    const card = (id: string) => html.slice(html.indexOf(`data-agent="${id}"`)).split("</li>")[0]!;
    expect(card("codex")).toContain("Open sign-in page");
    expect(card("opencode")).toContain("Open sign-in page");
    expect(card("opencode")).toContain(">Install<");
    expect(card("claude-code")).not.toContain("Open sign-in page");
    expect(card("goose")).not.toContain("Open sign-in page");
    // The button says what it does; the page address shows once it was opened, or to open by hand.
    expect(html).toContain("T3Lab never signs in for you");
    const opened = render(agentsRow({ agents: [native, codexOff], signIns: { codex: { opened: true, url: "https://chatgpt.com/auth/login" } } }));
    expect(opened).toMatch(/Opened <span class="t3-data">https:\/\/chatgpt.com\/auth\/login<\/span> in your browser/);
    const manual = render(agentsRow({ agents: [native, codexOff], signIns: { codex: { opened: false, url: "https://chatgpt.com/auth/login" } } }));
    expect(manual).toContain("The browser did not open. Open this page yourself:");
    const failed = render(agentsRow({ agents: [native, codexOff], signIns: { codex: { error: "Your Codex has no sign-in page to open" } } }));
    expect(failed).toMatch(/role="alert">Your Codex has no sign-in page to open/);
  });
});

describe("welcome screen: t3lab on PATH", () => {
  const st = (over: Partial<CliPathStatus> = {}): CliPathStatus => ({ dir: "C:\\T3\\resources\\cli", onPath: false, canAdd: true, policyOff: false, platform: "win32", ...over });
  const row = (s: CliPathStatus | undefined, over: Partial<Parameters<typeof CliRow>[0]> = {}) => render(<CliRow status={s} policy={undefined} busy={false} added={false} onAdd={noop} {...over} />);

  it("picks the state from the Core's answer", () => {
    expect(cliState(undefined)).toBe("loading");
    expect(cliState(st())).toBe("add");
    expect(cliState(st({ onPath: true, canAdd: false }))).toBe("onPath");
    expect(cliState(st({ canAdd: false, platform: "linux" }))).toBe("manual");
    expect(cliState(st({ dir: undefined, canAdd: false }))).toBe("none");
    expect(cliState(st({ policyOff: true, canAdd: false }))).toBe("policyOff");
  });

  it("Windows, not on PATH: Add to PATH, per user", () => {
    const html = row(st());
    expect(html).toContain(">Command line</h2>");
    expect(html).toContain("Not on PATH");
    expect(html).toMatch(/title="Adds the folder of the t3lab command to your own PATH \(this Windows user only, no admin rights\)\."[^>]*>Add to PATH</);
    expect(row(st(), { busy: true })).toMatch(/disabled=""[^>]*>Adding</);
  });

  it("on PATH: says so, where a terminal finds it, and after an add that new terminals see it", () => {
    const html = row(st({ onPath: true, canAdd: false, found: "C:\\T3\\resources\\cli\\t3lab.cmd" }), { added: true });
    expect(html).toContain("On PATH");
    expect(html).not.toContain("Add to PATH");
    expect(html).toContain("C:\\T3\\resources\\cli\\t3lab.cmd");
    expect(html).toContain("Terminals you open from now on find t3lab");
  });

  it("macOS and Linux show the folder to add; a build without the CLI and the IT policy offer nothing", () => {
    const manual = row(st({ canAdd: false, platform: "darwin", dir: "/Applications/T3Lab.app/Contents/Resources/cli" }));
    expect(manual).toContain("Add this folder to PATH in your shell profile: <span class=\"t3-data\">/Applications/T3Lab.app/Contents/Resources/cli</span>");
    expect(manual).not.toContain(">Add to PATH<");
    expect(row(st({ dir: undefined, canAdd: false }))).toContain("This build has no t3lab command.");
    const off = row(st({ policyOff: true, canAdd: false }));
    expect(off).toContain("Turned off by your organization");
    expect(off).not.toContain(">Add to PATH<");
    expect(row(st(), { error: "Could not change PATH: denied" })).toMatch(/role="alert">Could not change PATH: denied/);
  });
});

describe("welcome screen: design apps", () => {
  const line = (over: Partial<DesignAppLine>): DesignAppLine => ({ id: "revit", app: "revit", kind: "addin", name: "Revit", state: "answering", versions: [], count: 0, ...over });
  const t = makeT("en");

  it("says which versions answer, with no version to pick", () => {
    expect(designAppText(line({ versions: ["2024", "2025"], count: 2 }), t)).toBe("Answering: 2024, 2025");
    expect(designAppText(line({ count: 2 }), t)).toBe("Answering in 2 windows");
    expect(designAppText(line({ state: "waiting", name: "AutoCAD" }), t)).toBe("Connected. Open AutoCAD and it starts to answer.");
    expect(designAppText(line({ state: "connect" }), t)).toContain("Connect all installs the T3Lab add-in for every version");
    expect(designAppText(line({ state: "connect", kind: "bridge", name: "SketchUp" }), t)).toBe("Found on this PC. Connect all connects it.");
    expect(designAppText(line({ state: "unavailable", detail: "Needs Windows 10 or later." }), t)).toBe("Needs Windows 10 or later.");
    expect(designAppText(line({ state: "unavailable" }), t)).toBe("Not available on this PC");
  });

  it("lists one row per app with its state, what Connect all is doing, and errors", () => {
    const lines = [line({ versions: ["2024", "2025"], count: 2 }), line({ id: "t3lab-tekla", app: "tekla", kind: "bridge", name: "Tekla", state: "connect" })];
    const html = render(<DesignAppList lines={lines} busyId="t3lab-tekla" errors={{ "t3lab-tekla": "Python not found" }} notes={{ revit: "Restart Revit to load the add-in." }} />);
    const row = (app: string) => html.slice(html.indexOf(`data-app="${app}"`)).split("</li>")[0]!;
    expect(row("revit")).toContain("Answering: 2024, 2025");
    expect(row("revit")).toContain("t3-status--ok");
    expect(row("revit")).toContain("Restart Revit to load the add-in.");
    expect(row("tekla")).toContain(">Connecting<");
    expect(row("tekla")).toContain("t3-status--run");
    expect(row("tekla")).toMatch(/role="alert">Python not found/);
    expect(html).not.toMatch(/<select|type="checkbox"/);
    expect(render(<DesignAppList lines={undefined} errors={{}} notes={{}} />)).toContain("Looking for Revit, AutoCAD, SketchUp, Archicad and Tekla");
  });
});

describe("welcome screen: start", () => {
  it("shows the suggestions as buttons with their labels", () => {
    const html = render(<StartIdeas ideas={["RevitDoors", "CadLayers", "Drawings"]} onPick={noop} />);
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain("Check doors on Level 2");
    expect(html).toContain("List the layers in this drawing");
    expect(html).toContain('data-idea="Drawings"');
  });
});

describe("welcome screen: projects", () => {
  const found = (over: Partial<DiscoveredProject>): DiscoveredProject => ({ folder: "C:\\Work\\Riverside", name: "Riverside", sources: ["claude-code"], sessions: 4, lastUsed: "2026-12-05T10:00:00Z", exists: true, ...over });
  const items = [
    found({ gitRemote: "https://github.com/acme/riverside.git", sources: ["claude-code", "codex"] }),
    found({ folder: "C:\\Work\\Harbour", name: "Harbour", projectId: "p1" }),
    found({ folder: "D:\\Gone\\Tower", name: "Tower", exists: false }),
  ];
  const state = (list: DiscoveredProject[]): Record<string, FolderState> => Object.fromEntries(list.map((p) => [p.folder, { checked: startsChecked(p) }]));
  const now = Date.parse("2026-12-07T10:00:00Z");

  it("checks a folder at first only when it is on this PC and not a project yet", () => {
    expect(items.map(startsChecked)).toEqual([true, false, false]);
  });

  it("renders each folder with its checkbox state, remote, source tags and last use", () => {
    const html = render(<DiscoveryList items={items} state={state(items)} onToggle={noop} now={now} />);
    const row = (folder: string) => html.slice(html.indexOf(`data-folder="${folder}"`)).split("</li>")[0]!;
    expect(row("C:\\Work\\Riverside")).toMatch(/<input type="checkbox" checked=""\/>/);
    expect(row("C:\\Work\\Riverside")).not.toContain("disabled");
    // The remote shows as the Core gave it (it already took any user name or password out).
    expect(row("C:\\Work\\Riverside")).toContain("https://github.com/acme/riverside.git");
    expect(row("C:\\Work\\Riverside")).toContain(">Claude Code</span>");
    expect(row("C:\\Work\\Riverside")).toContain(">Codex</span>");
    expect(row("C:\\Work\\Riverside")).toContain("Last used 2 days ago");
    expect(row("C:\\Work\\Harbour")).toMatch(/disabled=""/);
    expect(row("C:\\Work\\Harbour")).not.toContain("checked");
    expect(row("C:\\Work\\Harbour")).toContain("Already a project");
    expect(row("D:\\Gone\\Tower")).toMatch(/disabled=""/);
    expect(row("D:\\Gone\\Tower")).toContain("Not on this PC");
    expect(html).toContain('class="t3-data t3-muted welcome-folder-path"');
  });

  it("shows an old folder's last use as a date, not as a count of days", () => {
    expect(lastUsedText("2026-12-05T10:00:00Z", now)).toBe("2 days ago");
    expect(lastUsedText("2026-01-05T10:00:00Z", now)).toMatch(/2026/);
    expect(lastUsedText("2026-01-05T10:00:00Z", now)).not.toMatch(/ago/);
  });

  it("shows the Core's message under a folder it refused, and an added folder as done", () => {
    const s: Record<string, FolderState> = { ...state(items), "C:\\Work\\Riverside": { checked: false, error: "The scanner flagged this folder: confirm it in the project dialog." } };
    const html = render(<DiscoveryList items={items} state={s} onToggle={noop} now={now} />);
    expect(html).toContain("The scanner flagged this folder: confirm it in the project dialog.");
    expect(html.slice(html.indexOf('data-folder="C:\\Work\\Riverside"')).split("</li>")[0]).not.toContain("checked");
    const added = render(<DiscoveryList items={items} state={{ ...s, "C:\\Work\\Riverside": { checked: false, added: true } }} onToggle={noop} now={now} />);
    expect(added).toContain(">Added<");
  });

  it("adds folders one by one with name and folder only, and keeps a refused one's message (never acceptFlagged)", async () => {
    const calls: unknown[] = [];
    const core = {
      call: vitest.fn(async (method: string, params: unknown) => {
        calls.push([method, params]);
        if ((params as { rootFolder: string }).rootFolder === "C:\\Work\\Flagged") throw new Error("Flagged: the folder name looks like a secret.");
        return { id: "new" };
      }),
    };
    const rows: Record<string, FolderState> = {};
    await addFolders(core as never, [found({}), found({ folder: "C:\\Work\\Flagged", name: "Flagged" })], (folder, s) => (rows[folder] = s));
    expect(calls).toEqual([
      ["project.create", { name: "Riverside", rootFolder: "C:\\Work\\Riverside" }],
      ["project.create", { name: "Flagged", rootFolder: "C:\\Work\\Flagged" }],
    ]);
    expect(rows["C:\\Work\\Riverside"]).toEqual({ checked: false, added: true });
    expect(rows["C:\\Work\\Flagged"]).toEqual({ checked: false, error: "Flagged: the folder name looks like a secret." });
  });

  it("sums up what was read, and says when a history was not found", () => {
    const t = makeT("en");
    const d: ProjectDiscovery = {
      projects: [],
      scanned: [
        { source: "claude-code", dir: "~/.claude/projects", found: true, files: 120, truncated: false },
        { source: "codex", dir: "~/.codex/sessions", found: true, files: 40, truncated: false },
      ],
    };
    expect(scanSummary(d.scanned, t)).toEqual(["Read 120 Claude Code sessions, 40 Codex sessions."]);
    expect(scanSummary([d.scanned[0]!, { ...d.scanned[1]!, found: false, files: 0 }], t)).toEqual(["Read 120 Claude Code sessions.", "Codex history was not found."]);
    expect(scanSummary([{ ...d.scanned[0]!, files: 1 }], t)).toEqual(["Read 1 Claude Code session."]);
    expect(render(<ScanLine discovery={d} />)).toContain("Read 120 Claude Code sessions, 40 Codex sessions.");
  });
});

describe("welcome screen: Vietnamese", () => {
  const keys = (o: Record<string, unknown>) => Object.keys(o).sort();
  const text = (v: unknown) => (typeof v === "string" ? v : (v as { other: string }).other);
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it("has every English string, with the same plural shape and the same placeholders", () => {
    expect(keys(vi.welcome)).toEqual(keys(en.welcome));
    for (const k of keys(en.welcome)) {
      const e = (en.welcome as Record<string, unknown>)[k];
      const v = (vi.welcome as Record<string, unknown>)[k];
      expect(typeof v, k).toBe(typeof e);
      expect(placeholders(text(v)), k).toEqual(placeholders(text(e)));
      expect(text(v).trim(), k).not.toBe("");
    }
  });

  it("keeps product names as they are", () => {
    const all = Object.values(vi.welcome).map(text).join(" ");
    for (const name of ["Claude Code", "Codex", "Revit", "AutoCAD", "Tailscale", "Wi-Fi"]) expect(all).toContain(name);
  });

  it("renders in Vietnamese when the language is Vietnamese", async () => {
    await loadLanguage("vi");
    const t = makeT("vi");
    expect(t("welcome.title")).toBe("Chào mừng đến với T3Lab Harness");
    expect(t("welcome.addN", { count: 3 })).toBe("Thêm 3 dự án");
  });
});
