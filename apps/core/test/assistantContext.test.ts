/** BA39 context finder, BA42 who to ask and BA43 supplier specs on a small hotel project folder. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantCard, AssistantSpecMatch, AssistantTaskCard, AssistantWhoToAsk } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import { put, setup, tempFolder } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const rpc = (service: ReturnType<typeof setup>["service"], method: string, params: Record<string, unknown>) => assistantRpc({ assistant: service }, method, params);
const T = Date.parse("2026-12-10T00:00:00.000Z");

function hotel() {
  const root = tempFolder();
  put(root, "04_MEP/L12/M-12-101 Ductwork L12.pdf", "x", T);
  put(root, "04_MEP/L13/M-13-101 Ductwork L13.pdf", "x", T);
  put(root, "03_STR/L12/S-12-201 Beams L12 rev C.pdf", "x", T);
  put(root, "08_RFI/RFI-031 Duct crossing beams L12.pdf", "x", T);
  put(root, "08_RFI/RFI-033 Sprinkler main L13.pdf", "x", T);
  put(root, "01_SPEC/23 33 13 Duct accessories.md", "2.3 Fire dampers: 2 h rating, UL 555\n2.4 Smoke dampers: UL 555S, 24 V actuator\n", T);
  put(root, "01_SPEC/Approved vendors.csv", "vendor,product,model,approved,rating,standard,price\nRuskin,Fire damper,IBD2,yes,2 h,UL 555,USD 99\nCheapco,Fire damper,FD-1,no,1 h,,10\n", T);
  return root;
}

describe("context, who to ask and specs (BA39, BA42, BA43)", () => {
  it("finds the L12 folder and RFI-031 for a duct task, pins and removes, attaches links", async () => {
    const { service, project } = setup({ folder: hotel(), start: "2026-12-14T02:00:00.000Z" });
    await service.scan(project.id);
    const { cardIds } = service.add(project.id, "Re-route the duct at L12 grid C–D, check RFI-031");
    const id = cardIds[0]!;
    const ctx = (await rpc(service, "assistant.context", { id })) as { items: { ref: string; kind: string; why: string[] }[] };
    const top = ctx.items.slice(0, 5).map((x) => x.ref);
    expect(top).toContain("08_RFI/RFI-031 Duct crossing beams L12.pdf");
    expect(top.some((r) => r.startsWith("04_MEP/L12"))).toBe(true);
    expect(ctx.items.every((x) => x.why.length > 0)).toBe(true);
    const pinned = (await rpc(service, "assistant.contextEdit", { id, ref: "04_MEP/L13", action: "pin" })) as { items: { ref: string }[] };
    expect(pinned.items[0]!.ref).toBe("04_MEP/L13");
    const removed = (await rpc(service, "assistant.contextEdit", { id, ref: "08_RFI/RFI-031 Duct crossing beams L12.pdf", action: "remove" })) as { items: { ref: string }[] };
    expect(removed.items.map((x) => x.ref)).not.toContain("08_RFI/RFI-031 Duct crossing beams L12.pdf");
    const card = (await rpc(service, "assistant.attach", { id, items: [{ label: "Ductwork L12", link: "04_MEP/L12/M-12-101 Ductwork L12.pdf" }] })) as AssistantCard;
    expect(card.resources.map((r) => r.label)).toContain("Ductwork L12");
    await expect(rpc(service, "assistant.attach", { id, items: [{ label: "x", link: "javascript:alert(1)" }] })).rejects.toBeTruthy();
  });

  it("asks the person who changed the beams, and writes the answer with its source", async () => {
    const { service, project, clock } = setup({ start: "2026-12-14T02:00:00.000Z" });
    service.ingest([{ input: { projectId: project.id, source: "acc", externalId: "v1", time: "2026-12-13T02:00:00.000Z", author: "Huy", title: "STR rev C: beams at L12 grid C–D", excerpt: "", kind: "change" }, hints: {} }]);
    service.ingest([{ input: { projectId: project.id, source: "outlook", externalId: "m1", time: "2026-12-12T02:00:00.000Z", author: "Lan", title: "RFI-032 corridor ceiling height L12 answered", excerpt: "", kind: "decision" }, hints: {} }]);
    const { cardIds } = service.add(project.id, "Re-route the duct under the beams at L12 grid C–D");
    const id = cardIds.at(-1)!;
    const w = (await rpc(service, "assistant.whoToAsk", { id })) as AssistantWhoToAsk;
    expect(w.missing.kind).toBe("reroute");
    expect(w.missing.needs.map((n) => n.id)).toContain("beam_depth");
    expect(w.people[0]).toMatchObject({ name: "Huy" });
    expect(w.people[0]!.why).toContain("changed");
    expect(w.people[0]!.draft).toContain("Hi Huy");
    clock.t = new Date(2026, 11, 14, 8, 12).getTime();
    const card = (await rpc(service, "assistant.answer", { id, text: "750 mm", person: "Huy" })) as AssistantTaskCard;
    expect(card.timeline.map((l) => l.text).join(" ") + card.summary.map((s) => s.text).join(" ")).toContain("750 mm, Huy, 08:12");
  });

  it("finds the spec clause and the approved vendor only, never a price", async () => {
    const { service, project } = setup({ folder: hotel(), start: "2026-12-14T02:00:00.000Z" });
    await service.scan(project.id);
    const { cardIds } = service.add(project.id, "Fire damper 600×400 at L12 corridor wall, 2 h");
    const r = (await rpc(service, "assistant.specs", { id: cardIds[0]! })) as { matches: AssistantSpecMatch[] };
    expect(r.matches[0]!.clauses[0]).toMatchObject({ section: "23 33 13", clause: "2.3" });
    expect(r.matches[0]!.products.map((p) => p.vendor)).toEqual(["Ruskin"]);
    expect(JSON.stringify(r)).not.toMatch(/USD|price/i);
    expect(r.matches[0]!.draft).toContain("Submittal request");
  });
});
