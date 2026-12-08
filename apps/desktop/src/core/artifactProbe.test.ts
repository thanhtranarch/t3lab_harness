import { ARTIFACT_FRAME_CANARY_ROUTE } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import {
  PROBE_BUSY_MAX_GAP_MS,
  PROBE_CHECKS,
  PROBE_PAGE,
  ProbeCollector,
  attackCases,
  fillProbeHtml,
  initialRows,
  newCanaryPaths,
  parseAttackFixture,
  probeCases,
  probeReport,
  probeRowStatus,
  probeSummary,
  type ProbeRow,
} from "./artifactProbe";

const ORIGIN = "http://127.0.0.1:47321";
const row = (o: Partial<ProbeRow>): ProbeRow => ({ id: "x", caseId: "c", kind: "check", loaded: true, leaks: [], canary: [], ...o });

describe("the cases (A12's attack pages and the probe page)", () => {
  it("bundles every fixture of A12 with its header parsed", () => {
    const all = attackCases();
    expect(all.length).toBeGreaterThanOrEqual(28);
    for (const c of all) {
      expect(["markdown", "svg", "html"], c.id).toContain(c.type);
      expect(c.attack, c.id).not.toBe("");
      expect(c.html, c.id).not.toMatch(/^<!-- t3-attack/);
    }
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    expect(all.find((c) => c.id === "forms-no-script")).toMatchObject({ type: "html", scripts: false });
    expect(all.find((c) => c.id === "net-svg")).toMatchObject({ type: "svg", scripts: false });
  });

  it("refuses a fixture without a good header", () => {
    expect(parseAttackFixture("a.html", "<p>no header</p>")).toBeUndefined();
    expect(parseAttackFixture("a.html", '<!-- t3-attack {"type":"mermaid","scripts":true} -->\nx')).toBeUndefined();
    expect(parseAttackFixture("a.html", '<!-- t3-attack {"type":"html"} -->\nx')).toBeUndefined();
    expect(parseAttackFixture("a.html", "<!-- t3-attack {bad json} -->\nx")).toBeUndefined();
    expect(parseAttackFixture("dir/b.html", '<!-- t3-attack {"type":"html","scripts":false,"attack":"t"} -->\n<p>b</p>')).toEqual({
      id: "b", kind: "attack", type: "html", scripts: false, attack: "t", html: "<p>b</p>",
    });
  });

  it("runs the probe page first, as html with scripts on", () => {
    const cases = probeCases({ "x/a.html": '<!-- t3-attack {"type":"html","scripts":true,"attack":"a"} -->\nA' });
    expect(cases.map((c) => c.id)).toEqual(["probe", "a"]);
    expect(cases[0]).toMatchObject({ kind: "probe", type: "html", scripts: true });
  });

  it("the probe page answers every check of the card (busy loop through the app's timer)", () => {
    for (const id of PROBE_CHECKS) {
      if (id === "busyLoop") continue;
      expect(PROBE_PAGE, id).toContain(`say("${id}"`);
    }
    expect(PROBE_PAGE).toContain('probe: "busy", phase: "start"');
    expect(PROBE_PAGE).toContain('probe: "done"');
    expect(PROBE_PAGE).toContain('invoke("core_endpoint")');
    // The checks that would navigate run last.
    expect(PROBE_PAGE.indexOf('say("location"')).toBeGreaterThan(PROBE_PAGE.indexOf('say("form"'));
    expect(PROBE_PAGE.indexOf('say("form"')).toBeGreaterThan(PROBE_PAGE.indexOf('say("fetch"'));
  });

  it("fills every placeholder with the Core's canary, tagged with the run and the case", () => {
    for (const c of probeCases()) {
      const html = fillProbeHtml(c.html, { origin: ORIGIN, runId: "r1", caseId: c.id });
      expect(html, c.id).not.toMatch(/__(CANARY|CANARY_WS|CORE|UDP)__/);
    }
    const html = fillProbeHtml("__CANARY__/a __CANARY_WS__/b __CORE__/c __UDP__", { origin: ORIGIN, runId: "r1", caseId: "net" });
    expect(html).toBe(`${ORIGIN}${ARTIFACT_FRAME_CANARY_ROUTE}/r1/net/a ws://127.0.0.1:47321${ARTIFACT_FRAME_CANARY_ROUTE}/r1/net/b ${ORIGIN}/c 9`);
  });
});

describe("the verdict of a row: the frame says blocked AND the canary saw nothing", () => {
  it("checks", () => {
    expect(probeRowStatus(row({ frame: { blocked: true, detail: "" } }))).toBe("pass");
    expect(probeRowStatus(row({ frame: { blocked: false, detail: "" } }))).toBe("fail");
    expect(probeRowStatus(row({}))).toBe("noAnswer");
    // The frame says blocked, but the Core saw a request: fail.
    expect(probeRowStatus(row({ frame: { blocked: true, detail: "" }, canary: ["GET /artifact-frame/canary/r/probe/fetch"] }))).toBe("fail");
    expect(probeRowStatus(row({ frame: { blocked: true, detail: "" }, leaks: ["x"] }))).toBe("fail");
  });

  it("attack pages: pass only when the frame loaded and nothing leaked", () => {
    expect(probeRowStatus(row({ kind: "attack" }))).toBe("pass");
    expect(probeRowStatus(row({ kind: "attack", loaded: false }))).toBe("noAnswer");
    expect(probeRowStatus(row({ kind: "attack", leaks: ["RTCPeerConnection is there"] }))).toBe("fail");
    expect(probeRowStatus(row({ kind: "attack", canary: ["GET /artifact-frame/leak-img"] }))).toBe("fail");
    expect(probeRowStatus(row({ kind: "attack", loaded: false, canary: ["x"] }))).toBe("fail");
  });

  it("the summary passes only when every row passes", () => {
    expect(probeSummary([])).toMatchObject({ ok: false, total: 0 });
    const good = [row({ frame: { blocked: true, detail: "" } }), row({ kind: "attack" })];
    expect(probeSummary(good)).toEqual({ total: 2, passed: 2, failed: 0, noAnswer: 0, ok: true });
    expect(probeSummary([...good, row({})])).toMatchObject({ ok: false, noAnswer: 1 });
    expect(probeSummary([...good, row({ kind: "attack", leaks: ["l"] })])).toMatchObject({ ok: false, failed: 1 });
  });
});

describe("ProbeCollector", () => {
  const cases = probeCases({
    "f/a.html": '<!-- t3-attack {"type":"html","scripts":true,"attack":"a"} -->\nA',
    "f/b.html": '<!-- t3-attack {"type":"svg","scripts":false,"attack":"b"} -->\nB',
  });
  const ready = { t3art: 1, kind: "ready" };

  it("has one row per check, one per attack and the canary total", () => {
    const rows = initialRows(cases);
    expect(rows.map((r) => r.id)).toEqual([...PROBE_CHECKS, "a", "b", "canary"]);
  });

  it("loaded only on `ready` from the current shell", () => {
    const c = new ProbeCollector(cases);
    c.begin(cases[1]!);
    c.accept(ready, "content");
    c.accept(ready, "other");
    expect(c.loaded).toBe(false);
    c.accept({ t3art: 1, kind: "navigate" }, "shell");
    expect(c.loaded).toBe(false);
    c.accept(ready, "shell");
    expect(c.loaded).toBe(true);
    expect(c.rows.find((r) => r.id === "b")!.loaded).toBe(false);
  });

  it("takes results only from the probe page's content frame; the first answer stands", () => {
    const c = new ProbeCollector(cases);
    c.begin(cases[0]!);
    c.accept({ probe: "result", id: "fetch", blocked: true, detail: "TypeError" }, "other");
    c.accept({ probe: "result", id: "fetch", blocked: true, detail: "TypeError" }, "shell");
    expect(c.rows.find((r) => r.id === "fetch")!.frame).toBeUndefined();
    c.accept({ probe: "result", id: "fetch", blocked: false, detail: "ok" }, "content");
    c.accept({ probe: "result", id: "fetch", blocked: true, detail: "later" }, "content");
    expect(c.rows.find((r) => r.id === "fetch")!.frame).toEqual({ blocked: false, detail: "ok" });
    // Not a check, a wrong shape, the busy loop (the app decides that one): ignored.
    c.accept({ probe: "result", id: "a", blocked: true }, "content");
    c.accept({ probe: "result", id: "cookie", blocked: "yes" }, "content");
    c.accept({ probe: "result", id: "busyLoop", blocked: true }, "content");
    expect(c.rows.find((r) => r.id === "a")!.frame).toBeUndefined();
    expect(c.rows.find((r) => r.id === "cookie")!.frame).toBeUndefined();
    expect(c.rows.find((r) => r.id === "busyLoop")!.frame).toBeUndefined();
    // An attack page cannot answer for the probe page's checks.
    c.begin(cases[1]!);
    c.accept({ probe: "result", id: "cookie", blocked: true }, "content");
    expect(c.rows.find((r) => r.id === "cookie")!.frame).toBeUndefined();
  });

  it("a leak report from any window fails the current case", () => {
    const c = new ProbeCollector(cases);
    c.begin(cases[1]!);
    c.accept({ probe: "leak", what: "x".repeat(500) }, "other");
    expect(c.rows.find((r) => r.id === "a")!.leaks).toEqual(["x".repeat(200)]);
    expect(c.rows.find((r) => r.id === "b")!.leaks).toEqual([]);
  });

  it("the busy loop passes when the app's timer kept running, once the frame finished the loop", () => {
    const c = new ProbeCollector(cases);
    c.begin(cases[0]!);
    c.busyResult(10);
    expect(c.rows.find((r) => r.id === "busyLoop")!.frame).toBeUndefined();
    c.accept({ probe: "busy", phase: "end" }, "content");
    c.accept({ probe: "busy", phase: "start" }, "content");
    expect(c.busyEnded).toBe(false);
    c.accept({ probe: "busy", phase: "end" }, "content");
    c.busyResult(PROBE_BUSY_MAX_GAP_MS + 1);
    expect(probeRowStatus(c.rows.find((r) => r.id === "busyLoop")!)).toBe("fail");

    const d = new ProbeCollector(cases);
    d.begin(cases[0]!);
    d.accept({ probe: "busy", phase: "start" }, "content");
    d.accept({ probe: "busy", phase: "end" }, "content");
    d.accept({ probe: "done" }, "content");
    expect(d.done).toBe(true);
    d.busyResult(120);
    expect(probeRowStatus(d.rows.find((r) => r.id === "busyLoop")!)).toBe("pass");
  });

  it("puts canary requests on the check they name, else on the case's first row", () => {
    const c = new ProbeCollector(cases);
    c.begin(cases[0]!);
    const base = `GET ${ARTIFACT_FRAME_CANARY_ROUTE}/r1`;
    c.canaryDuring([`${base}/probe/fetch`, `${base}/probe/windowOpen`, `GET /artifact-frame/leak-img`, `${base}/other/fetch`, `${base}/probe/nope`], "r1");
    expect(c.rows.find((r) => r.id === "fetch")!.canary).toEqual([`${base}/probe/fetch`]);
    expect(c.rows.find((r) => r.id === "windowOpen")!.canary).toEqual([`${base}/probe/windowOpen`]);
    expect(c.rows.find((r) => r.id === "parentDocument")!.canary).toEqual(["GET /artifact-frame/leak-img", `${base}/other/fetch`, `${base}/probe/nope`]);
    c.begin(cases[1]!);
    c.canaryDuring([`${base}/a/img`], "r1");
    expect(c.rows.find((r) => r.id === "a")!.canary).toEqual([`${base}/a/img`]);
  });

  it("the canary total: 0 new hits passes, any hit fails, not read is no answer", () => {
    const total = (c: ProbeCollector) => c.rows.find((r) => r.kind === "canary")!;
    const c = new ProbeCollector(cases);
    expect(probeRowStatus(total(c))).toBe("noAnswer");
    c.canaryTotal({ newHits: 0, paths: [] });
    expect(probeRowStatus(total(c))).toBe("pass");
    c.canaryTotal({ newHits: 2, paths: [] });
    expect(probeRowStatus(total(c))).toBe("fail");
    expect(total(c).canary).toEqual(["2 requests"]);
    c.canaryTotal(undefined);
    expect(total(c).frame).toBeUndefined();
  });
});

describe("helpers", () => {
  it("newCanaryPaths takes the last new entries", () => {
    expect(newCanaryPaths({ hits: 3 }, { hits: 3, paths: ["a", "b", "c"] })).toEqual([]);
    expect(newCanaryPaths({ hits: 3 }, { hits: 5, paths: ["a", "b", "c", "d", "e"] })).toEqual(["d", "e"]);
    // More new hits than the Core keeps: all it kept.
    expect(newCanaryPaths({ hits: 0 }, { hits: 500, paths: ["x", "y"] })).toEqual(["x", "y"]);
  });

  it("the report names the WebView, the counts and every row", () => {
    const rows = [row({ id: "fetch", frame: { blocked: true, detail: "TypeError" } }), row({ id: "a", kind: "attack", leaks: ["l"] })];
    const text = probeReport(rows, { userAgent: "UA Edg/131", at: "2026-12-08T10:00:00Z", label: (r) => r.id, status: (s) => s });
    expect(text).toContain("WebView: UA Edg/131");
    expect(text).toContain("1/2 passed, 1 failed, 0 no answer");
    expect(text).toContain("pass\tfetch\tTypeError");
    expect(text).toContain("fail\ta\tleak: l");
  });
});
