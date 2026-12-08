import type { AgentDescriptor, CliPathStatus, DiscoveredProject, HostAddinStatus, ProjectDiscovery, ProviderAccount, RemoteStatus } from "@t3lab/protocol";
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
  AgentsRow, BimRow, CliRow, DiscoveryList, PhoneSteps, ScanLine, WelcomeFooter, WelcomeHead, addFolders, bimState, canStart, cliState, gridAction, gridAgents, externalOn, installAllAgents, lastUsedText, showsSignIn,
  phoneBase, scanSummary, startsChecked, type FolderState,
} from "./WelcomeParts";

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
const app = { setView: () => {}, refreshProjects: async () => {}, openProjectDialog: () => {} } as unknown as AppState;
const render = (node: React.ReactNode) =>
  renderToStaticMarkup(<CoreContext.Provider value={fakeCore}><AppStateContext.Provider value={app}>{node}</AppStateContext.Provider></CoreContext.Provider>);

const noop = () => {};
const agentsRow = (over: Partial<Parameters<typeof AgentsRow>[0]> = {}) => (
  <AgentsRow native={native} accounts={[account]} agents={[native, claude]} expanded={false} onExpand={noop} errors={{}} onAddModel={noop} onDetails={noop} onTurnOn={noop}
    onTurnedOn={noop} onCancelAsk={noop} onInstall={noop} onInstallAll={noop} onSetUp={noop} onSignIn={noop} onAddCommand={noop} {...over} />
);

describe("welcome screen: header and footer", () => {
  it("shows the title and the PC's name in the data font", () => {
    const html = render(<WelcomeHead hostName="BIM-PC-07" />);
    expect(html).toContain("Welcome to T3Lab Harness");
    expect(html).toMatch(/Setting up <span class="t3-data">BIM-PC-07<\/span>\./);
    expect(render(<WelcomeHead />)).not.toContain("Setting up");
  });

  it("renders the whole page with its title before the Core has answered", () => {
    const html = render(<WelcomeView onDone={noop} />);
    expect(html).toContain("Welcome to T3Lab Harness");
    for (const row of ["Agents", "BIM programs", "Command line", "Projects", "Phone"]) expect(html).toContain(`>${row}</h2>`);
    expect(html).toContain("Start without an agent");
  });

  it("keeps Start closed until the Assistant has a model or an agent answers", () => {
    expect(canStart(false, [])).toBe(false);
    expect(canStart(false, [broken, offAgent])).toBe(false);
    expect(canStart(true, [])).toBe(true);
    expect(canStart(false, [claude])).toBe(true);
    // An agent that answers but is off does not count.
    expect(canStart(false, [{ ...claude, enabled: false }])).toBe(false);
    const closed = render(<WelcomeFooter ready={false} onStart={noop} onSkip={noop} />);
    expect(closed).toMatch(/<button[^>]*disabled=""[^>]*>Start<\/button>/);
    expect(closed).toContain("Set up the Assistant or one agent to start.");
    // The ghost button is never disabled.
    expect(closed).toMatch(/<button type="button" class="t3-btn t3-btn--ghost">Start without an agent<\/button>/);
    const open = render(<WelcomeFooter ready onStart={noop} onSkip={noop} />);
    expect(open).not.toMatch(/disabled/);
    expect(open).not.toContain("Set up the Assistant");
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

describe("welcome screen: BIM programs", () => {
  const host = (over: Partial<HostAddinStatus>): HostAddinStatus => ({ id: "revit", app: "Revit", installed: null, running: [], updateAvailable: false, allowed: true, canInstall: true, pinned: { tag: "v1", version: "1.0.0", url: "", sha256: "", repo: "r" }, ...over } as HostAddinStatus);

  it("reads the state from the add-in status that is on disk", () => {
    expect(bimState(undefined)).toBeUndefined();
    expect(bimState([host({}), host({ id: "autocad", app: "AutoCAD" })])).toEqual({ kind: "none" });
    expect(bimState([host({ installed: { version: "2.1.0", folder: "x" } }), host({ id: "autocad", app: "AutoCAD" })])).toEqual({ kind: "installed", list: "Revit 2.1.0" });
    expect(bimState([host({ windowsOnly: true })])).toEqual({ kind: "windows" });
  });

  it("says what the add-ins do, the state, and offers Set up", () => {
    const html = render(<BimRow hosts={[host({ installed: { version: "2.1.0", folder: "x" } })]} onSetUp={noop} />);
    expect(html).toContain("Revit and AutoCAD");
    expect(html).toContain("The T3Lab add-ins let the assistant read and change the open model.");
    expect(html).toContain("Installed: Revit 2.1.0");
    expect(html).toContain(">Set up<");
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

describe("welcome screen: phone", () => {
  const status = (over: { lan?: string; ts?: string } = {}): RemoteStatus => ({
    loopbackUrl: "http://127.0.0.1:5173/",
    lan: { enabled: !!over.lan, port: 5180, addresses: [], ...(over.lan ? { url: over.lan } : {}) },
    tailscale: { found: true, command: "tailscale serve", ...(over.ts ? { url: over.ts } : {}) },
  }) as RemoteStatus;
  const steps = (s: RemoteStatus | undefined, over: Partial<Parameters<typeof PhoneSteps>[0]> = {}) =>
    render(<PhoneSteps status={s} policy={undefined} remoteOff={false} left={0} onShowCode={noop} onHideCode={noop} onOpenDevices={noop} {...over} />);

  it("uses Wi-Fi first, then Tailscale, as the address in the code", () => {
    expect(phoneBase(status({ lan: "http://192.168.1.20:5180", ts: "https://pc.tail.ts.net" }))).toBe("http://192.168.1.20:5180");
    expect(phoneBase(status({ ts: "https://pc.tail.ts.net" }))).toBe("https://pc.tail.ts.net");
    expect(phoneBase(status())).toBeUndefined();
  });

  it("shows which route is on and offers the code", () => {
    const html = steps(status({ lan: "http://192.168.1.20:5180" }));
    expect(html).toContain("Wi-Fi is on");
    expect(html).toContain("http://192.168.1.20:5180");
    expect(html).not.toContain("Tailscale is on");
    expect(html).toContain("Scan the code with the phone camera. The app opens in the phone&#x27;s browser and pairs.");
    expect(html).toMatch(/<button[^>]*>Show pairing code<\/button>/);
    expect(html).not.toMatch(/disabled=""[^>]*>Show pairing code/);
  });

  it("with no route: says so, opens Settings → Devices, and gives no code", () => {
    const html = steps(status());
    expect(html).toContain("Neither is on yet.");
    expect(html).toContain(">Open Devices settings<");
    expect(html).toMatch(/disabled=""[^>]*>Show pairing code/);
    expect(html).toContain("A code needs Wi-Fi or Tailscale to be on first.");
  });

  it("shows the QR, the code in the data font and a countdown while a code is live, then who paired", () => {
    const live = steps(status({ ts: "https://pc.tail.ts.net" }), { pairing: { code: "K7M2-XQ9P", expiresAt: "2026-12-07T10:05:00Z" }, left: 272 });
    expect(live).toContain('<svg class="qr"');
    expect(live).toContain("https://pc.tail.ts.net/#pair=K7M2-XQ9P");
    expect(live).toMatch(/class="device-code t3-data"[^>]*>K7M2-XQ9P</);
    expect(live).toContain("Valid for 4:32");
    expect(live).not.toContain("Show pairing code");
    expect(steps(status({ ts: "https://pc.tail.ts.net" }), { pairedName: "Site phone" })).toContain("Paired: Site phone");
  });

  it("does not offer a code when the IT policy turns remote devices off", () => {
    const html = steps(status({ lan: "http://192.168.1.20:5180" }), { remoteOff: true });
    expect(html).toMatch(/disabled=""[^>]*>Show pairing code/);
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
