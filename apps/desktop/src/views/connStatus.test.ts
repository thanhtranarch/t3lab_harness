import type { AgentDescriptor, AgentInstallJob } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { t } from "../i18n";
import { accountStatus, agentStatus } from "./connStatus";

const caps = {} as AgentDescriptor["caps"];
const agent = (over: Partial<AgentDescriptor> = {}): AgentDescriptor => ({ id: "a", name: "A", kind: "acp", caps, status: "unavailable", program: "/bin/a", ...over });
const job = (over: Partial<AgentInstallJob>): AgentInstallJob => ({ id: "j", state: "running", step: 0, steps: 2, log: [], startedAt: "2026-12-07T00:00:00Z", ...over });

describe("accountStatus (Appendix H.6)", () => {
  it("not checked yet", () => {
    const s = accountStatus(undefined, undefined, true);
    expect(s).toEqual({ cls: "t3-status--ring", key: "conn.notChecked" });
    expect(t(s.key)).toBe("Not checked");
  });
  it("checking", () => {
    const s = accountStatus("checking", 3, true);
    expect(s.cls).toBe("t3-status--run");
    expect(t(s.key)).toBe("Checking…");
  });
  it("answered: connected with the model count", () => {
    const s = accountStatus({ ok: true }, 12, true);
    expect(s).toEqual({ cls: "t3-status--ok", key: "conn.connected", count: 12 });
    expect(t(s.key)).toBe("Connected");
    expect(t("conn.nModels", { count: s.count! })).toBe("12 models");
  });
  it("failed: the Core's text is the detail, as it comes", () => {
    const s = accountStatus({ ok: false, detail: "401 Unauthorized" }, undefined, true);
    expect(s).toEqual({ cls: "t3-status--err", key: "common.failed", detail: "401 Unauthorized" });
  });
  it("an API key that is not set shows No key, whatever else is known", () => {
    for (const health of [undefined, "checking", { ok: true }] as const) {
      const s = accountStatus(health, 5, false);
      expect(s.cls).toBe("t3-status--ring");
      expect(t(s.key)).toBe("No key");
    }
  });
});

describe("agentStatus (Appendix H.6)", () => {
  it("ready", () => {
    const s = agentStatus(agent({ status: "ready", enabled: true }));
    expect(s).toEqual({ cls: "t3-status--ok", key: "conn.ready" });
    expect(t(s.key)).toBe("Ready");
  });
  it("on but not answering: Unavailable with the detail", () => {
    const s = agentStatus(agent({ enabled: true, detail: "exited with code 1" }));
    expect(s).toEqual({ cls: "t3-status--warn", key: "agents.unavailable", detail: "exited with code 1" });
  });
  it("on, but its notice is not accepted yet: still off", () => {
    expect(agentStatus(agent({ enabled: true, notice: "Read this", noticeAccepted: false })).key).toBe("mcp.off");
  });
  it("off", () => {
    const s = agentStatus(agent());
    expect(s).toEqual({ cls: "t3-status--ring", key: "mcp.off" });
    expect(t(s.key)).toBe("Off");
  });
  it("not installed", () => {
    const s = agentStatus(agent({ program: undefined }));
    expect(s).toEqual({ cls: "t3-status--ring", key: "settings.notInstalled" });
  });
  it("installing shows the step", () => {
    const s = agentStatus(agent({ program: undefined }), job({ step: 1, steps: 3 }));
    expect(s).toEqual({ cls: "t3-status--run", key: "prov.installing", detail: "2/3" });
  });
  it("a failed install shows the error; a finished one shows the agent checked again", () => {
    expect(agentStatus(agent({ program: undefined }), job({ state: "failed", error: "npm: not found" }))).toEqual({ cls: "t3-status--err", key: "common.failed", detail: "npm: not found" });
    const done = job({ state: "done", agent: agent({ status: "ready", enabled: true }) });
    expect(agentStatus(agent({ program: undefined }), done).key).toBe("conn.ready");
  });
  it("off by IT policy", () => {
    const s = agentStatus(agent({ managed: true }));
    expect(s).toEqual({ cls: "t3-status--ring", key: "prov.itOff" });
    expect(t(s.key)).toBe("Turned off by IT policy");
  });
});
