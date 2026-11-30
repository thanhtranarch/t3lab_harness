import { describe, expect, it } from "vitest";
import { UserToolInputSchema, checkToolInput, checkUrlTemplate, jsonPointer, renderJson, renderUrl, sampleInput, templateRefs, userToolKeyRef, USER_TOOL_ID } from "./userTools.js";

const values = (input: unknown, keys: Record<string, string> = {}) => ({ input, secret: (n: string) => keys[n] });

describe("Builder tool templates", () => {
  it("finds the input fields and keys a template uses", () => {
    expect(templateRefs("{{input.q}} {{ secret.API_KEY }} {{input.a.b}} {{input.q}}")).toEqual({ input: ["q", "a.b"], secret: ["API_KEY"] });
  });

  it("allows only http and https with a host written out", () => {
    expect(checkUrlTemplate("https://api.example.com/v1/{{input.id}}?q={{input.q}}")).toBeUndefined();
    expect(checkUrlTemplate("HTTP://localhost:8080/x")).toBeUndefined();
    expect(checkUrlTemplate("file:///C:/x")).toMatch(/http/);
    expect(checkUrlTemplate("https://{{input.host}}/x")).toMatch(/host/);
    expect(checkUrlTemplate("https://api.{{input.zone}}.com/x")).toMatch(/host/);
  });

  it("percent-encodes URL values so they cannot add a path or a query", () => {
    expect(renderUrl("https://h/a/{{input.p}}?q={{input.q}}&n={{input.n}}", values({ p: "../x?y#z", q: "a b+c", n: 2 }))).toBe("https://h/a/..%2Fx%3Fy%23z?q=a%20b%2Bc&n=2");
    expect(renderUrl("https://h/?k={{secret.K}}", values({}, { K: "a/b" }))).toBe("https://h/?k=a%2Fb");
    expect(() => renderUrl("https://h/?k={{secret.K}}", values({}))).toThrow(/key K is not set/);
  });

  it("fills a JSON body: escaped inside strings, JSON values outside", () => {
    const out = renderJson('{"a": "x {{input.s}} y", "b": {{input.s}}, "c": {{input.o}}, "d": {{input.none}}, "e": "\\"{{input.n}}\\""}', values({ s: 'he said "hi"\n\\', o: { k: [1] }, n: 5 }));
    expect(JSON.parse(out)).toEqual({ a: 'x he said "hi"\n\\ y', b: 'he said "hi"\n\\', c: { k: [1] }, d: null, e: '"5"' });
    expect(() => renderJson('{"a": {{input.s}}', values({ s: 1 }))).toThrow(/not valid JSON/);
  });

  it("reads a JSON pointer", () => {
    const doc = { a: { "b/c": [10, { "~x": 1 }] } };
    expect(jsonPointer(doc, "/a/b~1c/1/~0x")).toBe(1);
    expect(jsonPointer(doc, "")).toBe(doc);
    expect(() => jsonPointer(doc, "/a/zz")).toThrow(/nothing at/);
  });

  it("checks required input and makes a sample", () => {
    const schema = { type: "object", properties: { q: { type: "string" }, n: { type: "integer", default: 3 }, u: { enum: ["m", "ft"] }, ok: { type: "boolean" } }, required: ["q"] };
    expect(checkToolInput(schema, {})).toBe("Missing input: q");
    expect(checkToolInput(schema, [])).toMatch(/object/);
    expect(checkToolInput(schema, { q: "" })).toBeUndefined();
    expect(sampleInput(schema)).toEqual({ q: "", n: 3, u: "m", ok: false });
  });

  it("validates a definition: ids, keys used but not listed, header line breaks", () => {
    const base = { kind: "http" as const, id: "weather", title: "Weather", description: "d", inputSchema: { type: "object" }, method: "GET" as const, url: "https://api.example.com/{{input.city}}" };
    expect(UserToolInputSchema.safeParse(base).success).toBe(true);
    expect(UserToolInputSchema.safeParse({ ...base, headers: { "X-Key": "{{secret.K}}" } }).success).toBe(false);
    expect(UserToolInputSchema.safeParse({ ...base, headers: { "X-Key": "{{secret.K}}" }, secrets: ["K"] }).success).toBe(true);
    expect(UserToolInputSchema.safeParse({ ...base, headers: { "X-Key": "a\nb" } }).success).toBe(false);
    expect(UserToolInputSchema.safeParse({ ...base, inputSchema: { type: "string" } }).success).toBe(false);
    for (const id of ["weather", "get_rate", "a1_b2"]) expect(USER_TOOL_ID.test(id), id).toBe(true);
    for (const id of ["Weather", "1abc", "a__b", "a_", "_a", "a-b", "a".repeat(41)]) expect(USER_TOOL_ID.test(id), id).toBe(false);
    expect(userToolKeyRef("get_rate", "API_KEY")).toBe("T3_TOOL_KEY_GET_RATE__API_KEY");
  });
});

describe("Script tool sandbox settings", () => {
  const base = { kind: "script", id: "calc", title: "Calc", description: "d", runtime: "python", script: "print(1)", inputSchema: { type: "object" } } as const;

  it("defaults to 1024 MB, 60 s of CPU and no network", () => {
    const d = UserToolInputSchema.parse(base);
    expect(d.kind === "script" && d.sandbox).toEqual({ memoryMb: 1024, cpuSeconds: 60, network: "none" });
    const partial = UserToolInputSchema.parse({ ...base, sandbox: { network: "allowed" } });
    expect(partial.kind === "script" && partial.sandbox).toEqual({ memoryMb: 1024, cpuSeconds: 60, network: "allowed" });
  });

  it("refuses limits outside the range and unknown network values", () => {
    expect(UserToolInputSchema.safeParse({ ...base, sandbox: { memoryMb: 32 } }).success).toBe(false);
    expect(UserToolInputSchema.safeParse({ ...base, sandbox: { memoryMb: 20_000 } }).success).toBe(false);
    expect(UserToolInputSchema.safeParse({ ...base, sandbox: { cpuSeconds: 0 } }).success).toBe(false);
    expect(UserToolInputSchema.safeParse({ ...base, sandbox: { cpuSeconds: 1.5 } }).success).toBe(false);
    expect(UserToolInputSchema.safeParse({ ...base, sandbox: { network: "lan" } }).success).toBe(false);
    expect(UserToolInputSchema.safeParse({ ...base, sandbox: { memoryMb: 64, cpuSeconds: 3600 } }).success).toBe(true);
  });
});
