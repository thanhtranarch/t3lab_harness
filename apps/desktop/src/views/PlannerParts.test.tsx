import { PLANNER_STATES, type AgentTeamInfo, type PlannerSession, type PlannerState } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguagePref } from "../i18n";
import { PlanBanner, PlanProgressCard, PlanProposalCard, PlanProposalPhone } from "./PlannerParts";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const session = (over: Partial<PlannerSession> = {}): PlannerSession => ({
  id: "pls_1", projectId: null, conversationId: "planner_chat", state: "proposed", title: "Check the doors on level 2", summary: "Read the schedule, then fix the fire ratings.", revision: 2,
  team: { kind: "existing", teamId: "team-bim", teamName: "BIM coordination" }, mode: "auto", spentTokens: 0, createdAt: "", updatedAt: "",
  steps: [
    { id: "s1", title: "Read the door schedule", detail: "", state: "todo" },
    { id: "s2", title: "Fix the fire ratings", detail: "", memberAgentId: "preset-clash", state: "todo" },
    { id: "s3", title: "Write the report", detail: "", state: "todo" },
  ],
  ...over,
});
const withSteps = (states: PlannerSession["steps"][number]["state"][], over: Partial<PlannerSession> = {}) => session({ ...over, steps: session().steps.map((s, i) => ({ ...s, state: states[i] ?? "todo" })) });
const team = (id: string, usable = true): AgentTeamInfo => ({ id, name: id === "team-bim" ? "BIM coordination" : "Docs team", description: "", leadAgentId: "native", maxParallel: 2, origin: "user", revision: 1, createdAt: "", updatedAt: "", usable, members: [] });
const newTeam = { kind: "new" as const, team: { name: "Door crew", leadAgentId: "native", maxParallel: 2, members: [{ agentId: "native", role: "Coordinator" }, { agentId: "preset-clash", role: "Clash detection" }] } };

/** The buttons of a progress card that are enabled, by action. */
const enabled = (html: string) => [...html.matchAll(/<button[^>]*data-action="(\w+)"[^>]*>/g)].filter((m) => !/disabled=""/.test(m[0])).map((m) => m[1]);
const shown = (html: string) => [...html.matchAll(/data-action="(\w+)"/g)].map((m) => m[1]);

afterEach(() => setLanguagePref("en", { remember: false }));

describe("mode banner", () => {
  it("says what planning is", () => {
    const html = text(renderToStaticMarkup(<PlanBanner />));
    expect(html).toContain("Plan with a team");
    expect(html).toContain("Nothing runs until you accept.");
  });
});

describe("proposal card", () => {
  it("shows the title, summary, numbered steps, the member hint and the saved team, with Accept, Accept with existing team and Revise", () => {
    const html = renderToStaticMarkup(<PlanProposalCard session={session()} teams={[team("team-bim"), team("team-docs")]} onAccept={noop} onRevise={noop} />);
    const t = text(html);
    for (const s of ["Check the doors on level 2", "Plan waiting for you", "Revision 2", "Read the schedule, then fix the fire ratings.", "Read the door schedule", "Fix the fire ratings", "Write the report", "Suggested: preset-clash", "Saved team: BIM coordination", "Accept", "Accept with existing team", "Revise", "Automatic", "Step by step"]) expect(t).toContain(s);
    expect(html).toContain("BIM coordination</option>");
    expect(html).toContain("Docs team</option>");
    expect(html).not.toContain('data-action=');
  });

  it("draws a new team as its lead and members", () => {
    const t = text(renderToStaticMarkup(<PlanProposalCard session={session({ team: newTeam })} onAccept={noop} onRevise={noop} />));
    expect(t).toContain("New team: Door crew");
    expect(t).toContain("native Coordinator");
    expect(t).toContain("preset-clash Clash detection");
    expect(t).toContain("Saved as a new team when you accept.");
  });

  it("Accept is off when the proposal is not waiting; only usable saved teams can be picked", () => {
    const off = renderToStaticMarkup(<PlanProposalCard session={session({ state: "starting" })} teams={[team("team-docs", false)]} onAccept={noop} onRevise={noop} />);
    expect(off).not.toContain("Docs team</option>");
    expect(off).toContain("No saved team can run now.");
    expect(off.match(/<button[^>]*disabled=""[^>]*>[^<]*<i[^>]*><\/i>\s*Accept</g)).not.toBeNull();
    const on = renderToStaticMarkup(<PlanProposalCard session={session()} onAccept={noop} onRevise={noop} />);
    expect(on.match(/<button[^>]*disabled=""[^>]*>[^<]*<i[^>]*><\/i>\s*Accept</g)).toBeNull();
  });

  it("shows the Core's refusal of an old revision, as it came", () => {
    const html = renderToStaticMarkup(<PlanProposalCard session={session()} error="This proposal is out of date: revision 3 is the newest." onAccept={noop} onRevise={noop} />);
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain("This proposal is out of date: revision 3 is the newest.");
  });

  it("is in Vietnamese too", async () => {
    await setLanguagePref("vi", { remember: false });
    const t = text(renderToStaticMarkup(<PlanProposalCard session={session()} onAccept={noop} onRevise={noop} />));
    expect(t).toContain("Kế hoạch đang chờ bạn");
    expect(t).toContain("Chấp nhận với nhóm có sẵn");
  });
});

describe("progress card, state by state", () => {
  const card = (s: PlannerSession) => renderToStaticMarkup(<PlanProgressCard session={s} onControl={noop} onOpenTeamChat={noop} onPlanAgain={noop} />);

  it("starting: the plan is starting, only Stop works", () => {
    const html = card(withSteps([], { state: "starting", teamConversationId: "conv_team" }));
    expect(text(html)).toContain("Starting");
    expect(text(html)).toContain("0 of 3 steps done");
    expect(enabled(html)).toEqual(["stop"]);
    expect(text(html)).toContain("Open team chat");
  });

  it("running: Pause and Stop; the steps show their states and summaries", () => {
    const html = card(withSteps(["done", "running", "todo"], { state: "running" }));
    expect(enabled(html)).toEqual(["pause", "stop"]);
    expect(shown(html)).toEqual(["pause", "resume", "next", "retry", "skip", "stop"]);
    for (const w of ["Done", "Running", "To do", "1 of 3 steps done"]) expect(text(html)).toContain(w);
    expect(html).toContain('aria-valuenow="1"');
    expect(html).toContain("width:33%");
  });

  it("pausing: only Stop", () => expect(enabled(card(withSteps(["done", "running"], { state: "pausing" })))).toEqual(["stop"]));

  it("paused by the user: Resume, Skip, Stop (no Step)", () => {
    const html = card(withSteps(["done"], { state: "paused", reason: "user" }));
    expect(enabled(html)).toEqual(["resume", "skip", "stop"]);
    expect(text(html)).toContain("You paused it.");
  });

  it("paused after a step in step mode: Step is enabled too", () => {
    const html = card(withSteps(["done"], { state: "paused", reason: "step_mode" }));
    expect(enabled(html)).toEqual(["resume", "next", "skip", "stop"]);
    expect(text(html)).toContain("Paused after a step. Press Step to go on.");
  });

  it("failed: Retry, Skip and Stop, with the step's error; a policy stop has no Retry", () => {
    const failed = withSteps(["done", "failed"], { state: "failed", reason: "step_failed" });
    failed.steps[1] = { ...failed.steps[1]!, error: { code: "run_failed", message: "The lead stopped: out of turns." } };
    const html = card(failed);
    expect(enabled(html)).toEqual(["retry", "skip", "stop"]);
    expect(text(html)).toContain("The lead stopped: out of turns.");
    expect(text(html)).toContain("Failed");
    expect(enabled(card({ ...failed, reason: "policy" }))).toEqual(["skip", "stop"]);
  });

  it("done: no controls, what to do next, Plan again", () => {
    const html = card(withSteps(["done", "done", "done"], { state: "done" }));
    expect(shown(html)).toEqual([]);
    expect(text(html)).toContain("Review the changes in the team chat. Staged ones wait there for Apply.");
    expect(text(html)).toContain("Plan again");
    expect(html).toContain("width:100%");
  });

  it("stopped: no controls, Plan again", () => {
    const html = card(withSteps(["done", "skipped"], { state: "stopped" }));
    expect(shown(html)).toEqual([]);
    expect(text(html)).toContain("The plan was stopped.");
    expect(text(html)).toContain("Skipped");
    expect(text(html)).toContain("Plan again");
  });

  it("every state matches planner.control for every button it shows", () => {
    const table: Record<PlannerState, string[]> = { drafting: ["stop"], proposed: ["stop"], starting: ["stop"], running: ["pause", "stop"], pausing: ["stop"], paused: ["resume", "skip", "stop"], failed: ["retry", "skip", "stop"], done: [], stopped: [] };
    for (const s of PLANNER_STATES) {
      const html = card(session({ state: s, ...(s === "paused" ? { reason: "user" as const } : s === "failed" ? { reason: "step_failed" as const } : {}) }));
      expect(enabled(html)).toEqual(table[s]);
    }
  });

  it("a device without send cannot use any control; the phone card has four", () => {
    const html = renderToStaticMarkup(<PlanProgressCard session={session({ state: "running" })} phone locked onControl={noop} />);
    expect(shown(html)).toEqual(["pause", "resume", "next", "stop"]);
    expect(enabled(html)).toEqual([]);
    const live = renderToStaticMarkup(<PlanProgressCard session={session({ state: "running" })} phone onControl={noop} />);
    expect(enabled(live)).toEqual(["pause", "stop"]);
  });
});

describe("the lock text", () => {
  it("is the Core's refusal, in both languages", async () => {
    const { t } = await import("../i18n");
    expect(t("planner.lockText")).toBe("The plan is running. Pause it to write to the lead.");
    await setLanguagePref("vi", { remember: false });
    expect(t("planner.lockText")).toContain("Kế hoạch đang chạy");
  });
});

describe("phone proposal", () => {
  it("offers Accept for the saved team the proposal names", () => {
    const html = renderToStaticMarkup(<PlanProposalPhone session={session()} onAccept={noop} />);
    expect(text(html)).toContain("Saved team: BIM coordination");
    expect(html).toMatch(/<button[^>]*t3-btn--primary[^>]*>Accept<\/button>/);
    expect(text(html)).not.toContain("Change the team at the PC.");
    expect(html).not.toContain("<select");
  });
  it("sends a proposal with a new team to the PC: no Accept", () => {
    const html = renderToStaticMarkup(<PlanProposalPhone session={session({ team: newTeam })} onAccept={noop} />);
    expect(text(html)).toContain("Change the team at the PC.");
    expect(html).not.toContain("t3-btn--primary");
  });
  it("without send: Accept is off", () => {
    const html = renderToStaticMarkup(<PlanProposalPhone session={session()} canSend={false} onAccept={noop} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Accept<\/button>/);
  });
});
