import { DEVICE_RUN_EVERYTHING_NOTE, batchCopyFolder, type AgentDescriptor, type AgentTeamInfo, type PermissionRequestedPayload, type TeamChatStatus, type TeamMemberStatus, type TeamRunState, type BatchRun, type BusEvent, type ConsentRequestedPayload, type ChangeSet, type ModelInfo, type RevitChangeItem } from "@t3lab/protocol";
import { DEVICE_NEVER_METHODS, DEVICE_SCOPE_METHODS, type ArtifactType, type ArtifactVersionInfo } from "@t3lab/protocol";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { frameTheme } from "../core/artifactTheme";
import type { CoreClient } from "../core/client";
import { teamStatusStoreFor } from "../core/teamStatus";
import { CoreContext } from "../core/useCore";
import type { ArtifactFrameProps } from "../views/ArtifactFrame";
import type { ArtifactVersionText } from "../views/ArtifactSlot";
import { RunEverythingNote } from "../views/DevicesSettings";
import { PHONE_COMMANDS } from "./RemoteChat";
import { RemoteApprovalsView } from "./RemoteApprovals";
import { RemoteTeamsView, TeamPickerView, workingCount } from "./RemoteTeams";
import { LeadPickView, PaneApprovalsView, RemoteTeamView, TeamSwitcherView, askedIn, canStopTeam, paneChatOf, selectedMember } from "./RemoteTeamView";
import { BatchDetailView, BatchListView, BatchWriteReviewView, ChatActionsView, ModelPickerView, RemoteArtifactCard, RemoteArtifactView, RemoteSheet, RevitReviewCards, byElement, pickLabel, type PhoneArtifact } from "./RemoteParts";

/** The props each artifact frame got (the real frame still renders). */
const frames = vi.hoisted(() => [] as ArtifactFrameProps[]);
vi.mock("../views/ArtifactFrame", async (orig) => {
  const real = await orig<typeof import("../views/ArtifactFrame")>();
  return { ...real, ArtifactFrame: (p: ArtifactFrameProps) => (frames.push(p), real.ArtifactFrame(p)) };
});

const noop = () => {};
const primaries = (html: string) => (html.match(/t3-btn--primary/g) ?? []).length;
const agent = (id: string, choosesModel: boolean): AgentDescriptor =>
  ({ id, name: id === "native" ? "Assistant" : "Fake Agent", kind: id === "native" ? "native" : "acp", status: "ready", caps: { tools: true, images: false, reasoning: false, choosesModel } }) as AgentDescriptor;
const model = (id: string): ModelInfo => ({ id, displayName: id, caps: {}, source: "api" }) as unknown as ModelInfo;

const item = (id: string, elementId: number, parameter: string, patch: Partial<RevitChangeItem> = {}): RevitChangeItem => ({
  id, kind: "revit", mode: "staged", status: "pending", excluded: false, from: { kind: "agent", id: "native" }, op: { kind: "setParameter", elementId, parameter, value: "x" } as RevitChangeItem["op"],
  elementId, category: "Walls", elementName: "Basic Wall: Ext 300", parameter, before: null, after: "Checked", beforeRaw: null, warnings: [], updatedAt: "", ...patch,
});
const revitSet = (patch: Partial<ChangeSet> = {}): ChangeSet => ({
  id: "cs1", conversationId: "c1", target: "revit", state: "open", createdAt: "", updatedAt: "", document: { title: "Riverside-ARC", path: "D:\\P\\Riverside-ARC.rvt", version: "2025" } as ChangeSet["document"],
  items: [item("i1", 1001, "Comments"), item("i2", 1001, "Mark", { before: "W1", after: "W-01", warnings: ["Elements have duplicate \"Mark\" values."] }), item("i3", 1002, "Comments", { excluded: true })],
  ...patch,
});
const batch = (patch: Partial<BatchRun> = {}): BatchRun => ({
  id: "b1", title: "Comments in Riverside", state: "done", task: { kind: "check", checks: ["counts"] }, options: { allowUpgrade: false, fileTimeoutSec: 600 }, folder: "D:\\Models", proposedBy: "You", createdAt: "",
  files: [{ path: "D:\\Models\\A.rvt", name: "A.rvt", status: "done", values: [{ check: "counts", metric: "elements", value: 3 }], durationMs: 1200 }, { path: "D:\\Models\\B.rvt", name: "B.rvt", status: "failed", message: "The file is damaged." }],
  ...patch,
});

describe("phone: agent and model picker", () => {
  const agents = [agent("native", true), agent("fake", false)];
  it("the Assistant gets a provider and a live model; an external agent uses its own sign-in", () => {
    const html = renderToStaticMarkup(<ModelPickerView agents={agents} accounts={[{ id: "mock", label: "Offline mock" }]} models={[model("mock-echo")]} value={{ agentId: "native", accountId: "mock", model: "mock-echo" }} onChange={noop} onDone={noop} />);
    for (const t of ['aria-label="Agent"', 'aria-label="Provider"', 'aria-label="Model"', ">mock-echo<", "Use this model", "Keys and accounts are set up at the PC"]) expect(html).toContain(t);
    expect(primaries(html)).toBe(1);
    const ext = renderToStaticMarkup(<ModelPickerView agents={agents} accounts={[]} models={undefined} value={{ agentId: "fake", accountId: "", model: "" }} onChange={noop} onDone={noop} />);
    expect(ext).toContain("Fake Agent uses its own sign-in and model.");
    expect(ext).not.toContain('aria-label="Model"');
    const loading = renderToStaticMarkup(<ModelPickerView agents={agents} accounts={[{ id: "a", label: "A" }]} models={undefined} value={{ agentId: "native", accountId: "a", model: "" }} onChange={noop} onDone={noop} />);
    expect(loading).toContain("Loading models");
    expect(pickLabel({ agentId: "fake", accountId: "", model: "" }, agents)).toBe("Fake Agent");
    expect(pickLabel({ agentId: "native", accountId: "mock", model: "mock-echo" }, agents)).toBe("mock-echo");
  });

  it("the More sheet: Several agents, Run pipeline, Group chat, Hand off to… (off before the first message)", () => {
    const html = renderToStaticMarkup(<RemoteSheet title="More" onClose={noop}><ChatActionsView canHandOff={false} onPick={noop} /></RemoteSheet>);
    for (const t of ['role="dialog"', 'aria-label="More"', "Several agents", "2 to 4 agents answer one message", "Run pipeline", "Group chat", "Hand off to…", "Send a message first", "disabled"]) expect(html).toContain(t);
    // The parallel dialog is gone (QCX8): /parallel stays, as Compare on the agent bar (CX07, CX17).
    expect(html).not.toContain("Run in parallel");
    expect(renderToStaticMarkup(<ChatActionsView canHandOff onPick={noop} agentsCount={3} />)).toContain("3 agents");
    expect(PHONE_COMMANDS.map((c) => c.name)).toEqual(["search", "each", "compare", "pipeline", "handoff", "group", "parallel"]);
  });
});

describe("phone: Revit change set review as cards", () => {
  it("one card per element, parameter with before → after, warnings, a tick to leave out, one primary Apply", () => {
    expect(byElement(revitSet().items as RevitChangeItem[]).map((g) => [g.elementId, g.items.length])).toEqual([[1001, 2], [1002, 1]]);
    const html = renderToStaticMarkup(<RevitReviewCards changeSet={revitSet()} onExclude={noop} onApply={noop} onDiscard={noop} onSelect={noop} />);
    for (const t of ['aria-label="Element 1001"', 'aria-label="Element 1002"', "Walls · Basic Wall: Ext 300", ">Mark<", ">W1<", ">W-01<", "duplicate", "Leave out Comments of 1002", "Left out", "Apply 2 changes to 1 element", "Select in Revit", ">Discard<", "Riverside-ARC.rvt (Revit 2025)"]) expect(html).toContain(t);
    expect(html).toContain('aria-label="Leave out Comments of 1002" checked=""');
    expect(primaries(html)).toBe(1);
    const applied = renderToStaticMarkup(<RevitReviewCards changeSet={revitSet({ state: "applied", undoName: "T3Lab: 2 changes", items: [item("i1", 1001, "Comments", { status: "applied" })] })} onExclude={noop} onApply={noop} onDiscard={noop} />);
    expect(applied).toContain("Applied 1 change as &quot;T3Lab: 2 changes&quot;");
    expect(applied).not.toContain("Leave out");
    expect(primaries(applied)).toBe(0);
  });
});

describe("phone: batch runs", () => {
  it("list, report with progress, and Run again as the one primary action", () => {
    const list = renderToStaticMarkup(<BatchListView batches={[batch(), batch({ id: "b2", title: "Proposed one", state: "proposed" })]} onOpen={noop} />);
    for (const t of ["Comments in Riverside", "2 files · 1 done · 1 failed", "Proposed"]) expect(list).toContain(t);
    expect(renderToStaticMarkup(<BatchListView batches={[]} onOpen={noop} />)).toContain("Make the first one at the PC");
    const done = renderToStaticMarkup(<BatchDetailView b={batch()} canStart onStart={noop} onRerun={noop} onCancel={noop} />);
    for (const t of ["counts elements: 3", "The file is damaged.", "1.2 s", "Run again"]) expect(done).toContain(t);
    expect(primaries(done)).toBe(1);
    const running = renderToStaticMarkup(<BatchDetailView b={batch({ state: "running", files: [{ path: "a", name: "A.rvt", status: "done" }, { path: "b", name: "B.rvt", status: "running" }] })} canStart onStart={noop} onRerun={noop} onCancel={noop} />);
    expect(running).toContain('role="progressbar"');
    expect(running).toContain('aria-valuenow="1"');
    expect(running).toContain("Stop after this file");
    expect(primaries(running)).toBe(0);
    expect(renderToStaticMarkup(<BatchDetailView b={batch({ state: "proposed" })} canStart={false} onStart={noop} onRerun={noop} onCancel={noop} />)).toContain("This device may not start batches.");
  });

  it("write review: files with staged rows, leave one out, Apply to the default copy folder or in place", () => {
    const b = batch({
      state: "review", task: { kind: "write", rules: [{ kind: "setParameter", category: "Walls", parameter: "Comments", value: "Batch" }] },
      files: [
        { path: "D:\\Models\\A.rvt", name: "A.rvt", status: "done", rows: [{ op: { kind: "setParameter" } as never, elementId: 11, category: "Walls", elementName: "W", parameter: "Comments", before: null, after: "Batch", beforeRaw: null, warnings: [], status: "pending" }] },
        { path: "D:\\Models\\B.rvt", name: "B.rvt", status: "done", excluded: true, rows: [{ op: { kind: "setParameter" } as never, elementId: 12, category: "Walls", elementName: "W", parameter: "Comments", before: "x", after: "Batch", beforeRaw: "x", warnings: [], status: "pending" }] },
      ],
    });
    expect(batchCopyFolder(b)).toBe("D:\\Models\\T3Lab copies");
    const html = renderToStaticMarkup(<BatchWriteReviewView b={b} onExclude={noop} onApply={noop} onDiscard={noop} />);
    for (const t of ["A.rvt", "11 · Comments", "Leave out B.rvt", "D:\\Models\\T3Lab copies", "In place", "Apply 1 change in 1 file", ">Discard<", "Another folder for the copies is chosen at the PC"]) expect(html).toContain(t);
    expect(primaries(html)).toBe(1);
  });
});

describe("phone Approvals: Revit changes and batch writes open their own review", () => {
  it("summary rows with Review; no Apply on the list itself", () => {
    const html = renderToStaticMarkup(<RemoteApprovalsView waiting={[]} canApprove onResolved={noop} onOpenChat={noop} titleOf={() => "Walls"} onDecide={noop} onAnswer={noop}
      revit={[revitSet()]} batches={[batch({ state: "review", files: [{ path: "a", name: "A.rvt", status: "done", rows: [{ status: "pending" } as never, { status: "pending" } as never] }] })]} />);
    for (const t of ["Revit changes", "2 Revit changes", "Riverside-ARC.rvt", "Batch writes", "2 changes in 1 file", ">Review<"]) expect(html).toContain(t);
    expect(html).not.toContain("Nothing waits");
    expect(primaries(html)).toBe(0);
    const none = renderToStaticMarkup(<RemoteApprovalsView waiting={[]} canApprove={false} onResolved={noop} onOpenChat={noop} titleOf={() => ""} onDecide={noop} onAnswer={noop} revit={[revitSet()]} />);
    expect(none).not.toContain("2 Revit changes");
  });
});

describe("desktop device list: the note, once", () => {
  it("says phones can now run pipelines, batches and Revit changes, until dismissed", () => {
    expect(renderToStaticMarkup(<RunEverythingNote seen={false} />)).toContain(`${DEVICE_RUN_EVERYTHING_NOTE}.`);
    expect(DEVICE_RUN_EVERYTHING_NOTE).toBe("Phones can now run pipelines, batches and Revit changes");
    expect(renderToStaticMarkup(<RunEverythingNote seen />)).toBe("");
  });
});

describe("phone: the cloud fallback consent card (4.5, 9.7)", () => {
  const card = {
    id: "e1", seq: 1, ts: "", conversationId: "c1", runId: "r1", type: "consent.requested", from: "system", to: "user",
    payload: { consentId: "consent_1", kind: "cloud_fallback", reason: "unreachable", detail: "connect ECONNREFUSED", projectId: "p1", projectName: "Riverside",
      from: { accountId: "local", model: "m", label: "Ollama (this PC)", where: "this-pc" }, to: { accountId: "cloud", model: "c", label: "Cloud gateway", where: "cloud", host: "api.example.com" } },
  } as unknown as BusEvent<ConsentRequestedPayload>;
  const view = (canApprove: boolean, consents = [card]) =>
    renderToStaticMarkup(<RemoteApprovalsView waiting={[]} consents={consents} canApprove={canApprove} onResolved={noop} onOpenChat={noop} titleOf={() => "Site chat"} onDecide={noop} onAnswer={noop} onConsent={noop} />);
  it("shows the card in the Approvals tab with all three answers, 'Always for this project' included", () => {
    const html = view(true);
    for (const t of ["Send this chat to <b>api.example.com</b>? It leaves this PC.", "Send for this chat", "Always for &quot;Riverside&quot;", "Don&#x27;t send", "Site chat"]) expect(html).toContain(t);
    expect(primaries(html)).toBe(1);
    expect(html).not.toContain("Nothing waits for your approval");
  });
  it("a device without approve sees the card but no buttons", () => {
    const html = view(false);
    expect(html).toContain("Send this chat to <b>api.example.com</b>?");
    expect(html).not.toContain("Send for this chat");
    expect(html).toContain("This device may not approve or answer");
  });
  it("nothing waiting once it is answered", () => {
    expect(view(true, [])).toContain("Nothing waits for your approval or answer.");
  });
});

describe("phone: workshared batch review", () => {
  it("says the workshared file is saved as a new central copy and shows the Revit dialogs", () => {
    const b = batch({
      state: "review", task: { kind: "write", rules: [{ kind: "setParameter", category: "Walls", parameter: "Comments", value: "Done" }] },
      files: [{ path: "D:\\Models\\W.rvt", name: "W.rvt", status: "done", info: { format: "2025", workshared: true, central: true, currentVersion: true, laterVersion: false }, detached: true,
        dialogs: [{ id: "TaskDialog_Unresolved_References", kind: "dialog", text: "2 links not found", answer: "Ignore and continue opening the project", outcome: "continued", stage: "open" }],
        rows: [{ op: { kind: "setParameter", elementId: 13, parameter: "Comments", value: "Done" }, elementId: 13, category: "Walls", elementName: "Wall", parameter: "Comments", before: null, after: "Done", beforeRaw: null, warnings: [], status: "pending" }] }],
    });
    const html = renderToStaticMarkup(<BatchWriteReviewView b={b} onExclude={noop} onApply={noop} onDiscard={noop} />);
    expect(html).toContain("Workshared: saved as a new central copy; the original central is not touched.");
    expect(html).toContain("TaskDialog_Unresolved_References");
    const plain = renderToStaticMarkup(<BatchWriteReviewView b={{ ...b, files: [{ ...b.files[0]!, info: { ...b.files[0]!.info!, workshared: false } }] }} onExclude={noop} onApply={noop} onDiscard={noop} />);
    expect(plain).not.toContain("Workshared: saved as a new central copy");
  });
});

describe("phone: artifacts (A18, roadmap/e-artifacts.md 5.8)", () => {
  const PAGE = "https://pc.tail1234.ts.net";
  const theme = frameTheme("dark");
  const art = (type: ArtifactType, patch: Partial<PhoneArtifact> = {}): PhoneArtifact => ({
    id: "art_1", title: "Door schedule", type, latestVersion: 2,
    versions: [{ version: 1, bytes: 10, sha256: "a", at: "2026-12-01T10:00:00Z", by: "Assistant" }, { version: 2, bytes: 12, sha256: "b", at: "2026-12-01T10:05:00Z", by: "Assistant" }],
    ...patch,
  });
  const versions: ArtifactVersionInfo[] = [1, 2].map((v) => ({ version: v, bytes: 10, sha256: "x", createdAt: "2026-12-01T10:00:00Z", author: { kind: "agent", id: "native", label: "Assistant" } }));
  const shown = (patch: Partial<ArtifactVersionText> = {}): ArtifactVersionText => ({ version: 2, deleted: false, text: "<h1>Doors</h1><script>alert(1)</script>", loadError: false, versions, language: undefined, ...patch });
  const view = (type: ArtifactType, s: Partial<ArtifactVersionText> = {}, a: Partial<PhoneArtifact> = {}, more: { error?: string; pdfBusy?: boolean } = {}) =>
    renderToStaticMarkup(<RemoteArtifactView artifact={art(type, a)} shown={shown(s)} origin={PAGE} theme={theme} onVersion={noop} onSavePdf={noop} onClose={noop} {...more} />);

  afterEach(() => {
    frames.length = 0;
    vi.unstubAllGlobals();
  });

  it("the card in the chat: title, type, version and agent; a tap opens it; a deleted one is muted and opens nothing", () => {
    const html = renderToStaticMarkup(<RemoteArtifactCard artifact={art("markdown")} version={1} onOpen={noop} />);
    for (const t of ["Door schedule", "Markdown", "v1", "Assistant", "Open", "codicon-markdown", "<button"]) expect(html).toContain(t);
    const gone = renderToStaticMarkup(<RemoteArtifactCard artifact={art("html", { deleted: true })} version={2} onOpen={noop} />);
    expect(gone).toContain("Deleted");
    expect(gone).toContain('aria-disabled="true"');
    expect(gone).not.toContain("<button");
  });

  it("html: framed from the page's own origin, sandbox allow-scripts only, scripts off with the note, even when the switch is on", () => {
    vi.stubGlobal("localStorage", { getItem: () => "on", setItem: noop, removeItem: noop });
    const html = view("html");
    const iframes = html.match(/<iframe[^>]*>/g) ?? [];
    expect(iframes).toHaveLength(1);
    expect(iframes[0]).toContain(`src="${PAGE}/artifact-frame"`);
    expect(iframes[0]).toContain('sandbox="allow-scripts"');
    expect(iframes[0]).not.toMatch(/allow-same-origin|srcdoc/);
    expect(frames.at(-1)).toMatchObject({ origin: PAGE, type: "html", scripts: false });
    expect(html).toContain("Written by an AI model.");
    expect(html).toContain("Scripts run on the PC only.");
    // The text goes to the frame by postMessage, never into the page.
    expect(html).not.toContain("alert(1)");
  });

  it("no Delete, no Restore and no full screen switch on a phone; an older version says so", () => {
    for (const type of ["markdown", "html", "csv", "code"] as const) {
      const html = view(type, { version: 1, text: "a,b" });
      expect(html, type).not.toContain(">Delete<");
      expect(html, type).not.toContain('aria-label="More"');
      expect(html, type).not.toContain("Restore this version");
      expect(html, type).not.toContain('aria-label="Full screen"');
      expect(html, type).toContain("You are viewing an older version.");
      expect(html, type).toContain("v1 of 2");
      expect(html, type).toContain("Save as file");
    }
  });

  it("Save as PDF for markdown only (artifact.exportPdf is a read), with its busy state and error", () => {
    expect(view("markdown", { text: "# Doors" })).toContain("Save as PDF");
    expect(view("markdown", { text: "# Doors" }, {}, { pdfBusy: true })).toContain("Making the PDF…");
    expect(view("markdown", { text: "# Doors" }, {}, { error: "The PDF could not be made: busy" })).toContain('role="alert">The PDF could not be made: busy');
    for (const type of ["html", "csv", "svg", "code", "mermaid"] as const) expect(view(type), type).not.toContain("Save as PDF");
    expect(view("markdown", { deleted: true, text: "" }, { deleted: true })).not.toContain("Save as PDF");
  });

  it("markdown and svg are framed with scripts off; csv is a table; loading, failed and deleted states", () => {
    view("markdown", { text: "# Doors" });
    view("svg", { text: "<svg/>" });
    expect(frames.map((f) => [f.type, f.scripts, f.origin])).toEqual([["markdown", false, PAGE], ["svg", false, PAGE]]);
    expect(view("csv", { text: "Mark,Width\nD1,900" })).toContain("D1");
    expect(view("html", { text: undefined })).toContain("Loading");
    expect(view("html", { text: undefined, loadError: true })).toContain("The text could not be loaded.");
    const del = view("html", { deleted: true, text: "" }, { deleted: true });
    expect(del).toContain("This artifact was deleted. Its text is gone.");
    expect(del).not.toContain("<iframe");
  });

  it("a phone may list, read and export artifacts, never delete, restore, create or probe", () => {
    for (const m of ["artifact.list", "artifact.get", "artifact.exportPdf"] as const) expect(DEVICE_SCOPE_METHODS.read).toContain(m);
    for (const m of ["artifact.delete", "artifact.restore", "artifact.edit", "artifact.create", "artifact.probeCanary"] as const) {
      expect(DEVICE_NEVER_METHODS).toContain(m);
      for (const scope of ["read", "approve", "send"] as const) expect(DEVICE_SCOPE_METHODS[scope]).not.toContain(m);
    }
  });
});

/* ── Team chats on the phone (N04c) ── */

const memberRow = (agentId: string, patch: Partial<TeamMemberStatus> = {}): TeamMemberStatus => ({ agentId, name: agentId[0]!.toUpperCase() + agentId.slice(1), role: `${agentId} role`, isLead: false, state: "idle", ...patch });
const teamStatus = (patch: Partial<TeamChatStatus> = {}): TeamChatStatus => ({
  conversationId: "conv_lead", title: "Coordinate Riverside", projectId: "p1", teamId: "team-bim", teamName: "BIM coordination", leadAgentId: "coord", state: "running", runId: "run_1",
  members: [
    memberRow("coord", { isLead: true, state: "running", conversationId: "conv_lead", runId: "run_1" }),
    memberRow("clash", { state: "running", conversationId: "conv_clash" }),
    memberRow("naming", { state: "waiting_approval", conversationId: "conv_naming" }),
    memberRow("spec", { state: "idle" }),
  ],
  waiting: 2, updatedAt: "2026-12-08T10:00:00Z", ...patch,
});
/** A Core that answers teamChat.status with `list`; the team store is read once, as the app does. */
async function coreWith(list: TeamChatStatus[]) {
  const core = { call: async (m: string) => (m === "teamChat.status" ? list : []) } as unknown as CoreClient;
  await teamStatusStoreFor(core).load();
  return core;
}
const withCore = (core: CoreClient, ui: ReactElement) => <CoreContext.Provider value={core}>{ui}</CoreContext.Provider>;

describe("phone: Teams list (N04c)", () => {
  it("a row per team chat: title, state word, team and lead, how many work and wait", () => {
    const states: TeamRunState[] = ["idle", "running", "waiting_user", "failed", "stopped", "broken"];
    const words = ["Ready", "Working", "Waiting for you", "Failed", "Stopped", "Cannot run"];
    const list = states.map((state, i) => teamStatus({ conversationId: `c${i}`, title: `Chat ${i}`, state, waiting: i === 2 ? 2 : 0 }));
    const html = renderToStaticMarkup(<RemoteTeamsView list={list} current="c1" canStart onOpen={noop} />);
    expect((html.match(/remote-team-row"/g) ?? []).length).toBe(6);
    for (const w of words) expect(html).toContain(`>${w}</span>`);
    for (const s of states) expect(html).toContain(`data-state="${s}"`);
    expect(html).toContain("BIM coordination, lead: Coord");
    expect(html).toContain("2 working");
    expect(html).toContain("2 waiting for you");
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(workingCount(teamStatus())).toBe(2);
  });

  it("nothing yet: the empty text says how to start one only for a device that may", () => {
    expect(renderToStaticMarkup(<RemoteTeamsView list={[]} canStart onOpen={noop} />)).toContain("Start one with Team chat");
    const readOnly = renderToStaticMarkup(<RemoteTeamsView list={[]} canStart={false} onOpen={noop} />);
    expect(readOnly).toContain("No team chats yet.");
    expect(readOnly).not.toContain("Start one");
  });

  it("New, Team chat only picks a team that exists: no field, no form, no edit; one that cannot run is disabled", () => {
    const team = (id: string, usable: boolean) => ({ id, name: `Team ${id}`, usable, ...(usable ? {} : { problem: "The lead is offline." }), members: [{ agentId: "a", name: "Coord", isLead: true }, { agentId: "b", name: "B", isLead: false }] }) as unknown as AgentTeamInfo;
    const html = renderToStaticMarkup(<TeamPickerView teams={[team("a", true), team("b", false)]} onPick={noop} />);
    for (const t of ["Team a", "Lead: Coord, 2 members", "Cannot run: The lead is offline.", "Teams are made and edited at the PC."]) expect(html).toContain(t);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    for (const none of ["<input", "<textarea", "<form", "Save", "Edit", "Delete"]) expect(html).not.toContain(none);
    expect(renderToStaticMarkup(<TeamPickerView teams={[]} onPick={noop} />)).toContain("No teams yet. Make one at the PC.");
  });
});

describe("phone: team view (N04c)", () => {
  it("the switcher: the lead first, a chip with a state word per member, the shown one selected", () => {
    const html = renderToStaticMarkup(<TeamSwitcherView status={teamStatus()} selected="naming" onSelect={noop} />);
    expect((html.match(/role="tab"/g) ?? []).length).toBe(4);
    expect(html.indexOf("Coord")).toBeLessThan(html.indexOf("Clash"));
    for (const w of ["Working", "Waiting for approval", "Idle"]) expect(html).toContain(`>${w}</span>`);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-selected="true"[^>]*data-state="waiting_approval"/);
    expect(html).toContain("Spec has no chat yet");
    expect(html).toContain("tchat-chip--running");
  });

  it("the pane shows the lead's team chat, a member's own chat once it exists, and none for one without work", () => {
    const status = teamStatus();
    const m = (id: string) => status.members.find((x) => x.agentId === id)!;
    expect(paneChatOf(status, m("coord"))).toBe("conv_lead");
    expect(paneChatOf(status, m("clash"))).toBe("conv_clash");
    expect(paneChatOf(status, m("spec"))).toBeUndefined();
    expect(selectedMember(status, "naming")?.agentId).toBe("naming");
    // A member that left the team: the lead.
    expect(selectedMember(status, "gone")?.agentId).toBe("coord");
    expect(selectedMember(status, undefined)?.agentId).toBe("coord");
  });

  it("Stop is for a run that works or waits; the lead sheet marks the lead and disables a member that is offline", () => {
    expect(canStopTeam(teamStatus())).toBe(true);
    expect(canStopTeam(teamStatus({ state: "waiting_user" }))).toBe(true);
    expect(canStopTeam(teamStatus({ state: "idle" }))).toBe(false);
    const { runId: _runId, ...noRun } = teamStatus();
    expect(canStopTeam(noRun)).toBe(false);
    const status = teamStatus({ members: [...teamStatus().members.slice(0, 3), memberRow("spec", { state: "offline" })] });
    const html = renderToStaticMarkup(<LeadPickView status={status} onPick={noop} />);
    expect(html).toContain("Current lead");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain("Spec cannot lead now: Offline");
  });

  it("a member's approvals show in its pane, by the chat they were asked in", () => {
    const req = (requestId: string, via?: string) => ({ id: requestId, seq: 1, ts: "", conversationId: "conv_lead", runId: "r", type: "permission.requested", from: { kind: "model", id: "m", label: "m" }, payload: { requestId, callId: requestId, toolId: "files__write", server: "files", name: "write", args: {}, risk: "write", ...(via ? { via: { agentId: "naming", label: "Naming", conversationId: via, runId: "r2" } } : {}) } }) as unknown as BusEvent<PermissionRequestedPayload>;
    const all = [req("a", "conv_naming"), req("b", "conv_clash"), req("c")];
    expect(askedIn(all, "conv_naming").map((e) => e.payload.requestId)).toEqual(["a"]);
    expect(askedIn(all, undefined)).toEqual([]);
    const html = renderToStaticMarkup(<PaneApprovalsView waiting={askedIn(all, "conv_naming")} questions={[]} canApprove where="naming role in BIM coordination" onDecide={noop} onAnswer={noop} />);
    expect(html).toContain("perm t3-card");
    expect(renderToStaticMarkup(<PaneApprovalsView waiting={[]} questions={[]} canApprove where="x" onDecide={noop} onAnswer={noop} />)).toBe("");
    // Without the approve scope there is no card to answer.
    expect(renderToStaticMarkup(<PaneApprovalsView waiting={askedIn(all, "conv_naming")} questions={[]} canApprove={false} where="x" onDecide={noop} onAnswer={noop} />)).not.toContain("perm t3-card");
  });

  it("with send: Lead, Stop and a composer; with read only: none of them, but the team and its chips", async () => {
    const core = await coreWith([teamStatus()]);
    const full = renderToStaticMarkup(withCore(core, <RemoteTeamView conversationId="conv_lead" scopes={["read", "send", "approve"]} />));
    for (const t of ["BIM coordination", "Lead: Coord", "codicon-debug-stop", "<textarea", "2 waiting for you", 'role="tabpanel"', "In a team chat the lead answers"]) expect(full).toContain(t);
    expect(full).not.toContain("Default model");
    const read = renderToStaticMarkup(withCore(core, <RemoteTeamView conversationId="conv_lead" scopes={["read"]} />));
    for (const t of ["BIM coordination", 'role="tablist"', "Coord", "Clash"]) expect(read).toContain(t);
    for (const none of ["<textarea", "codicon-debug-stop", "Lead: Coord", "<form"]) expect(read).not.toContain(none);
  });

  it("a team that cannot run says so and sends the person to the PC; the plan slot shows only when filled", async () => {
    const { runId: _runId, ...noRun } = teamStatus({ state: "broken", problem: "The lead is missing." });
    const core = await coreWith([noRun]);
    const html = renderToStaticMarkup(withCore(core, <RemoteTeamView conversationId="conv_lead" scopes={["read", "send"]} />));
    for (const t of ["This team cannot run", "The lead is missing.", "Change the team at the PC."]) expect(html).toContain(t);
    expect(html).not.toContain('data-slot="plan"');
    expect(renderToStaticMarkup(withCore(core, <RemoteTeamView conversationId="conv_lead" scopes={["read"]} planSlot={<p>plan card</p>} />))).toContain('data-slot="plan"');
  });

  it("the team view never offers to make or edit a team", async () => {
    const core = await coreWith([teamStatus()]);
    const html = renderToStaticMarkup(withCore(core, <RemoteTeamView conversationId="conv_lead" scopes={["read", "send", "approve"]} />));
    for (const none of ["Take out of the team", "Open team map", "Builder", "Save team", "Add member"]) expect(html).not.toContain(none);
  });
});

describe("phone: devices keep the team methods they need (N04c)", () => {
  it("teamChat.status is read, the others send; team definitions are not a phone's", () => {
    expect(DEVICE_SCOPE_METHODS.read).toContain("teamChat.status");
    for (const m of ["agentTeams.list", "teamChat.attach", "teamChat.setLead"] as const) expect(DEVICE_SCOPE_METHODS.send).toContain(m);
    for (const m of ["agentTeams.save", "agentTeams.remove", "agentTeams.fromTemplate", "teamChat.detach"] as const) {
      expect(DEVICE_NEVER_METHODS).toContain(m);
      for (const scope of ["read", "approve", "send"] as const) expect(DEVICE_SCOPE_METHODS[scope]).not.toContain(m);
    }
  });
});
