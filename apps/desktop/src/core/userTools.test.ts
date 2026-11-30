import { UserToolInputSchema } from "@t3lab/protocol";
import { describe, expect, it } from "vitest";
import { defToForm, emptyForm, formToInput, linesToRecord, parseObject, recordToLines, splitNames, toToolId } from "./userTools";

describe("Builder tool form", () => {
  it("makes a tool id from the title", () => {
    expect(toToolId("Get exchange rate")).toBe("get_exchange_rate");
    expect(toToolId("Đếm phòng (CSV)")).toBe("dem_phong_csv");
    expect(toToolId("2 rooms -- count!")).toBe("rooms_count");
    expect(toToolId("!!!")).toBe("tool");
    expect(toToolId("a".repeat(60)).length).toBe(40);
  });

  it("reads header and environment lines and key names", () => {
    expect(linesToRecord("Authorization: Bearer {{secret.K}}\nnot a header\nAccept: a:b", ":")).toEqual({ Authorization: "Bearer {{secret.K}}", Accept: "a:b" });
    expect(linesToRecord("UNITS=metric\nX = 1=2", "=")).toEqual({ UNITS: "metric", X: "1=2" });
    expect(recordToLines({ A: "1", B: "2" }, ":")).toBe("A: 1\nB: 2");
    expect(splitNames("api_key, TOKEN\nAPI_KEY")).toEqual(["API_KEY", "TOKEN"]);
    expect(parseObject("[1]").ok).toBe(false);
    expect(parseObject("{ nope").ok).toBe(false);
  });

  it("turns the form into a definition the Core accepts, and back", () => {
    const f = { ...emptyForm("http"), title: "Weather", description: "Weather for a city", url: "https://api.example.com/w?city={{input.city}}", headers: "X-Key: {{secret.API_KEY}}", secrets: "api_key", timeoutS: "2.5", maxKb: "50", method: "POST" as const, body: '{"city": "{{input.city}}"}' };
    const r = formToInput(f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tool).toMatchObject({ kind: "http", id: "weather", secrets: ["API_KEY"], timeoutMs: 2500, maxBytes: 50 * 1024, headers: { "X-Key": "{{secret.API_KEY}}" } });
    const def = UserToolInputSchema.parse(r.tool);
    const back = defToForm(def);
    expect(formToInput(back)).toEqual({ ok: true, tool: { ...r.tool, enabled: true } });
    // A GET sends no body.
    const get = formToInput({ ...f, method: "GET" });
    expect(get.ok && get.tool.kind === "http" && get.tool.body).toBe("");

    const s = formToInput({ ...emptyForm("script"), title: "Count rooms", description: "d", env: "UNITS=metric" });
    expect(s.ok && UserToolInputSchema.safeParse(s.tool).success).toBe(true);
    expect(formToInput({ ...emptyForm("script"), schema: "nope" })).toEqual({ ok: false, error: "schema" });
  });

  it("sizes are KB of 1024 bytes both ways, so the Core's 1 KB minimum and its default fit", () => {
    expect(emptyForm("http").maxKb).toBe("200");
    const form = { ...emptyForm("http"), title: "T", description: "d", url: "https://x.example/" };
    const one = formToInput({ ...form, maxKb: "1" });
    expect(one.ok && one.tool.maxBytes).toBe(1024);
    expect(one.ok && UserToolInputSchema.safeParse(one.tool).success).toBe(true);
    const def = UserToolInputSchema.parse({ ...(one.ok ? one.tool : {}), maxBytes: 200_000 });
    const back = defToForm(def);
    expect(back.maxKb).toBe("195.3125");
    const again = formToInput(back);
    expect(again.ok && again.tool.maxBytes).toBe(200_000);
    const max = formToInput({ ...form, maxKb: "5120" });
    expect(max.ok && UserToolInputSchema.safeParse(max.tool).success).toBe(true);
  });

  it("a script's sandbox starts at the safe defaults (1024 MB, 60 s, no network) and survives a round trip", () => {
    const f = emptyForm("script");
    expect(f).toMatchObject({ memoryMb: "1024", cpuS: "60", network: "none" });
    const r = formToInput({ ...f, title: "Count rooms", description: "d", memoryMb: "256", cpuS: "5", network: "allowed" });
    expect(r.ok && r.tool.kind === "script" && r.tool.sandbox).toEqual({ memoryMb: 256, cpuSeconds: 5, network: "allowed" });
    const def = UserToolInputSchema.parse(r.ok ? r.tool : {});
    expect(defToForm(def)).toMatchObject({ memoryMb: "256", cpuS: "5", network: "allowed" });
    // An empty or unreadable field falls back to the default instead of failing the save.
    const blank = formToInput({ ...f, title: "T", description: "d", memoryMb: "", cpuS: "abc" });
    expect(blank.ok && blank.tool.kind === "script" && blank.tool.sandbox).toEqual({ memoryMb: 1024, cpuSeconds: 60, network: "none" });
  });
});
