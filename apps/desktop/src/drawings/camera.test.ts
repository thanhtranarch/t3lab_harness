import { describe, expect, it } from "vitest";
import { bitmapTransform, boxBetween, fitBox, fitPage, frameHighlight, regionScale, toPage, zoomAt } from "./camera";

const view = { w: 1000, h: 600 };

describe("viewer camera", () => {
  it("fits an A1 sheet and centres it", () => {
    const c = fitPage({ w: 2384, h: 1684 }, view);
    expect(c.scale).toBeCloseTo((600 - 48) / 1684);
    expect(c.x + (2384 * c.scale) / 2).toBeCloseTo(500);
    expect(c.y + (1684 * c.scale) / 2).toBeCloseTo(300);
  });

  it("keeps the point under the pointer when zooming", () => {
    const c = { scale: 0.5, x: 10, y: 20 };
    const before = toPage(c, 300, 200);
    const after = toPage(zoomAt(c, 2, 300, 200), 300, 200);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("frames a small highlight without zooming in too far", () => {
    const c = frameHighlight({ x: 400, y: 800, w: 60, h: 12 }, view);
    expect(c.scale).toBeLessThanOrEqual(4);
    expect(c.x + 430 * c.scale).toBeCloseTo(500);
    expect(fitBox({ x: 0, y: 0, w: 100, h: 100 }, view).scale).toBeCloseTo(5.52);
  });

  it("maps the drawn bitmap to the new camera", () => {
    const drawn = { scale: 1, x: 0, y: 0 };
    expect(bitmapTransform(drawn, { scale: 2, x: 10, y: 5 })).toBe("translate(10px, 5px) scale(2)");
    expect(bitmapTransform({ scale: 2, x: 10, y: 0 }, { scale: 2, x: 30, y: 0 })).toBe("translate(20px, 0px) scale(1)");
  });

  it("clips a marked region to the page and picks a render scale", () => {
    expect(boxBetween({ x: 500, y: -20 }, { x: 100, y: 300 }, { w: 400, h: 400 })).toEqual({ x: 100, y: 0, w: 300, h: 300 });
    expect(regionScale({ x: 0, y: 0, w: 784, h: 200 })).toBe(2);
    expect(regionScale({ x: 0, y: 0, w: 20, h: 10 })).toBe(6);
  });
});
