import { describe, expect, it, vi } from "vitest";
import { KEYBOARD_MIN, keyboardInset, watchViewport } from "./viewport";

/** A visual viewport and a page root, as far as watchViewport uses them. */
function stage(height: number) {
  const listeners = new Map<string, () => void>();
  const vv = { height, scale: 1, offsetTop: 0, addEventListener: (t: string, cb: () => void) => void listeners.set(t, cb), removeEventListener: (t: string) => void listeners.delete(t) };
  const props = new Map<string, string>();
  const root = { style: { setProperty: (k: string, v: string) => void props.set(k, v), removeProperty: (k: string) => void props.delete(k) }, dataset: {} as Record<string, string | undefined> };
  const w = { visualViewport: vv as unknown as VisualViewport, scrollTo: vi.fn(), scrollY: 0, innerWidth: 393 };
  return { vv, props, root, w, fire: (t: string) => listeners.get(t)?.(), listeners };
}

describe("phone: the app follows the visible part of the screen", () => {
  it("the keyboard is a large drop in height; a URL bar is not", () => {
    expect(keyboardInset(852, 852)).toBe(0);
    expect(keyboardInset(852, 796)).toBeLessThan(KEYBOARD_MIN);
    expect(keyboardInset(852, 516)).toBeGreaterThanOrEqual(KEYBOARD_MIN);
    expect(keyboardInset(500, 852)).toBe(0);
  });

  it("writes the visible height and marks the page while the keyboard is open", () => {
    const s = stage(852);
    const stop = watchViewport(s.w as never, s.root);
    expect(s.props.get("--remote-vvh")).toBe("852px");
    expect(s.root.dataset.keyboard).toBeUndefined();
    s.vv.height = 516;
    s.vv.offsetTop = 120; // iOS moved the page up to show the field
    s.fire("resize");
    expect(s.props.get("--remote-vvh")).toBe("516px");
    expect(s.root.dataset.keyboard).toBe("open");
    expect(s.w.scrollTo).toHaveBeenCalledWith(0, 0);
    s.vv.height = 852;
    s.vv.offsetTop = 0;
    s.fire("resize");
    expect(s.root.dataset.keyboard).toBeUndefined();
    stop();
    expect(s.props.has("--remote-vvh")).toBe(false);
    expect(s.listeners.size).toBe(0);
  });

  it("turning the device is not the keyboard, and pinch zoom changes nothing", () => {
    const s = stage(852);
    watchViewport(s.w as never, s.root);
    s.w.innerWidth = 852;
    s.vv.height = 393;
    s.fire("resize");
    expect(s.root.dataset.keyboard).toBeUndefined();
    expect(s.props.get("--remote-vvh")).toBe("393px");
    s.vv.scale = 2;
    s.vv.height = 196;
    s.fire("resize");
    expect(s.props.get("--remote-vvh")).toBe("393px");
    expect(s.root.dataset.keyboard).toBeUndefined();
  });

  it("does nothing in a browser without a visual viewport", () => {
    const s = stage(600);
    expect(() => watchViewport({ ...s.w, visualViewport: null } as never, s.root)()).not.toThrow();
    expect(s.props.size).toBe(0);
  });
});
