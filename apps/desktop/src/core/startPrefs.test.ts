import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLastModel, loadLastProject, saveLastModel, saveLastProject, startProjectId } from "./chatPrefs";

const g = globalThis as Record<string, unknown>;
const before = g.localStorage;
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
});
afterEach(() => (g.localStorage = before));

const projects = [{ id: "p1" }, { id: "p2" }];

describe("the project the app starts in", () => {
  it("is the one used last, else the first", () => {
    expect(startProjectId(projects)).toBe("p1");
    saveLastProject("p2");
    expect(startProjectId(projects)).toBe("p2");
    saveLastProject("gone");
    expect(startProjectId(projects)).toBe("p1");
    expect(startProjectId([])).toBeUndefined();
  });
  it("works when storage fails or holds something else", () => {
    store.set("t3.lastProject", "{broken");
    store.set("t3.lastModel", "null");
    expect(startProjectId(projects)).toBe("p1");
    expect(loadLastModel("p1")).toBeUndefined();
    const fail = () => { throw new Error("blocked"); };
    g.localStorage = { getItem: fail, setItem: fail };
    saveLastProject("p2");
    saveLastModel("p1", { accountId: "a" });
    expect(loadLastProject()).toBeUndefined();
    expect(loadLastModel("p1")).toBeUndefined();
  });
  it("App reads it for its first project and writes it on a switch", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "App.tsx"), "utf8");
    expect(src).toMatch(/switchProject\(startProjectId\(projects\)!\)/);
    expect(src).toMatch(/saveLastProject\(id\)/);
  });
});
