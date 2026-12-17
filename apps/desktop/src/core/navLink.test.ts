import { approvalDeepLink, scheduleDeepLink } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { parseNavLink, setPendingSchedule, takePendingSchedule } from "./navLink";

describe("parseNavLink", () => {
  it("reads the links the Teams cards carry", () => {
    expect(parseNavLink(approvalDeepLink("conv_01J", "req.9"))).toEqual({ kind: "approvals", conversationId: "conv_01J", requestId: "req.9" });
    expect(parseNavLink(scheduleDeepLink("sch_1"))).toEqual({ kind: "schedules", scheduleId: "sch_1" });
    expect(parseNavLink("T3LAB://schedules/")).toEqual({ kind: "schedules" });
    expect(parseNavLink("t3lab://approvals/?conversation=c1")).toEqual({ kind: "approvals", conversationId: "c1" });
  });

  it("refuses prompt links, other actions, bad ids and junk", () => {
    expect(parseNavLink("t3lab://new?prompt=hi")).toBeUndefined();
    expect(parseNavLink("t3lab://approvals")).toBeUndefined();
    expect(parseNavLink("t3lab://approvals?conversation=../x")).toBeUndefined();
    expect(parseNavLink("t3lab://approvals?conversation=a%20b")).toBeUndefined();
    expect(parseNavLink("t3lab://schedules?schedule=%3Cscript%3E")).toEqual({ kind: "schedules" });
    expect(parseNavLink("t3lab://settings?x=1")).toBeUndefined();
    expect(parseNavLink("https://approvals?conversation=c1")).toBeUndefined();
    expect(parseNavLink("t3lab://u:p@approvals?conversation=c1")).toBeUndefined();
    expect(parseNavLink("t3lab://approvals/deep?conversation=c1")).toBeUndefined();
    expect(parseNavLink("")).toBeUndefined();
  });

  it("reads the website's open link and ignores its parameters", () => {
    expect(parseNavLink("t3lab://open")).toEqual({ kind: "open" });
    expect(parseNavLink("t3lab://open/")).toEqual({ kind: "open" });
    expect(parseNavLink("T3LAB://OPEN?from=site&prompt=x")).toEqual({ kind: "open" });
    expect(parseNavLink("t3lab://open/deep")).toBeUndefined();
  });

  it("keeps a pending schedule until it is taken once", () => {
    setPendingSchedule("sch_2");
    expect(takePendingSchedule()).toBe("sch_2");
    expect(takePendingSchedule()).toBeUndefined();
  });
});
