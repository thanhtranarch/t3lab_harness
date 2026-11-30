import { afterEach, expect, it, vi } from "vitest";
import { closeDrawing, loadDrawing } from "./pdf";

const getDocument = vi.hoisted(() => vi.fn());
vi.mock("./pdfEngine", () => ({ getDocument }));

afterEach(() => {
  closeDrawing();
  getDocument.mockReset();
});

it("shares a pending open and ignores a drawing replaced before PDF.js loads", async () => {
  const destroy = vi.fn(async () => {});
  const document = { numPages: 1 };
  getDocument.mockReturnValue({ destroy, promise: Promise.resolve(document) });

  const abandoned = loadDrawing("/first.pdf", {});
  const selected = loadDrawing("/second.pdf", { Authorization: "Bearer test" });
  expect(loadDrawing("/second.pdf", {})).toBe(selected);
  await expect(abandoned).rejects.toMatchObject({ name: "AbortError" });
  await expect(selected).resolves.toBe(document);
  expect(getDocument).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    url: "/second.pdf", httpHeaders: { Authorization: "Bearer test" },
  }));

  closeDrawing();
  expect(destroy).toHaveBeenCalledOnce();
});

it("allows a failed document to be opened again", async () => {
  getDocument.mockImplementationOnce(() => ({ destroy: vi.fn(async () => {}), promise: Promise.reject(new Error("Unreadable")) }));
  await expect(loadDrawing("/sheet.pdf", {})).rejects.toThrow("Unreadable");

  const document = { numPages: 2 };
  getDocument.mockReturnValue({ destroy: vi.fn(async () => {}), promise: Promise.resolve(document) });
  await expect(loadDrawing("/sheet.pdf", {})).resolves.toBe(document);
  expect(getDocument).toHaveBeenCalledTimes(2);
});
