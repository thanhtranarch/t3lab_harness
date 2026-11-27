import { describe, expect, it } from "vitest";
import { dataDirFor } from "./cli.js";

describe("dataDirFor", () => {
  it("matches the Core's data folder on each platform", () => {
    expect(dataDirFor({ LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, "win32", "C:\\Users\\a")).toBe("C:\\Users\\a\\AppData\\Local\\T3Lab\\Harness\\data");
    expect(dataDirFor({}, "linux", "/home/a")).toBe("/home/a/.local/share/t3lab-harness/data");
    expect(dataDirFor({ T3_DATA_DIR: "/x" }, "linux", "/home/a")).toBe("/x");
  });
});
