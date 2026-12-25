import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RemoteApp } from "./RemoteApp";

const pc = vi.hoisted(() => ({ offered: false }));
vi.mock("./deviceAuth", () => ({ loadDevice: () => undefined, forgetDevice: () => {}, saveDevice: () => {}, codeFromHash: () => undefined, guessDeviceName: () => "Phone", pairWithCode: async () => ({}), microsoftPairOffered: async () => pc.offered }));
vi.mock("./viewport", () => ({ useTwoPane: () => false, watchViewport: () => () => {} }));
vi.mock("../core/theme", () => ({ loadTheme: () => "dark", resolveTheme: () => "dark", saveTheme: () => {}, applyTheme: () => {} }));

beforeAll(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("location", { hash: "", search: "", origin: "http://pc", host: "pc", pathname: "/" });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
});
afterAll(() => vi.unstubAllGlobals());

async function buttons(offered: boolean) {
  pc.offered = offered;
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => { r = TestRenderer.create(<RemoteApp />); });
  const out = r.root.findAll((n) => n.type === "button" && String(n.props.className).includes("t3-btn"))
    .map((n) => ({ text: n.children.join(""), className: n.props.className as string }));
  act(() => r.unmount());
  return out;
}

describe("phone pairing page: Microsoft first (UI13)", () => {
  it("shows it as the first, bordered button when the PC offers it", async () => {
    expect(await buttons(true)).toEqual([
      { text: "Pair with Microsoft account", className: "t3-btn" },
      { text: "Pair", className: "t3-btn t3-btn--primary" },
    ]);
  });

  it("shows only the code form otherwise", async () => {
    expect((await buttons(false)).map((b) => b.text)).toEqual(["Pair"]);
  });
});
